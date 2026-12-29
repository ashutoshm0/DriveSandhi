import type { ConnectedAccount } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { AppError, bigIntToSafeNumber } from '../lib/errors.js';
import { QUOTA_STALE_MS } from '../config/env.js';
import { fetchDriveQuota } from './google-drive.service.js';

export interface AccountSummary {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  storageLimit: number | null;
  storageUsed: number;
  storageFree: number | null;
  isUnlimited: boolean;
  driveFolderId: string | null;
  quotaSyncedAt: string | null;
  lastSyncedAt: string | null;
  syncStatus: string;
  syncError: string | null;
  colorIndex: number;
  fileCount: number;
}

export interface StorageSummary {
  totalLimit: number | null;
  totalUsed: number;
  totalFree: number | null;
  hasUnlimitedAccount: boolean;
  accountCount: number;
  activeAccountCount: number;
  fileCount: number;
  folderCount: number;
  accounts: AccountSummary[];
}

export function serializeAccount(account: ConnectedAccount, fileCount = 0): AccountSummary {
  const isUnlimited = account.storageLimit === null;
  return {
    id: account.id,
    email: account.email,
    displayName: account.displayName,
    avatarUrl: account.avatarUrl,
    storageLimit: bigIntToSafeNumber(account.storageLimit),
    storageUsed: bigIntToSafeNumber(account.storageUsed) ?? 0,
    storageFree: bigIntToSafeNumber(account.storageFree),
    isUnlimited,
    driveFolderId: account.driveFolderId,
    quotaSyncedAt: account.quotaSyncedAt?.toISOString() ?? null,
    lastSyncedAt: account.lastSyncedAt?.toISOString() ?? null,
    syncStatus: account.syncStatus,
    syncError: account.syncError,
    colorIndex: account.colorIndex,
    fileCount,
  };
}

export async function getStorageSummary(userId: string): Promise<StorageSummary> {
  const [accounts, fileCount, folderCount, groupedCounts] = await Promise.all([
    prisma.connectedAccount.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.fileItem.count({ where: { userId } }),
    prisma.folder.count({ where: { userId } }),
    prisma.fileItem.groupBy({
      by: ['connectedAccountId'],
      where: { userId },
      _count: { id: true },
    }),
  ]);

  const countMap = new Map(groupedCounts.map((g) => [g.connectedAccountId, g._count.id]));

  let totalUsed = BigInt(0);
  let totalLimit = BigInt(0);
  let totalFree = BigInt(0);
  let hasUnlimitedAccount = false;
  let activeAccountCount = 0;

  for (const acc of accounts) {
    if (acc.syncStatus === 'ACTIVE') {
      activeAccountCount += 1;
    }
    totalUsed += acc.storageUsed;
    if (acc.storageLimit === null) {
      hasUnlimitedAccount = true;
    } else {
      totalLimit += acc.storageLimit;
      totalFree += acc.storageFree ?? BigInt(0);
    }
  }

  return {
    totalLimit: accounts.length === 0 || hasUnlimitedAccount ? null : bigIntToSafeNumber(totalLimit),
    totalUsed: bigIntToSafeNumber(totalUsed) ?? 0,
    totalFree: accounts.length === 0 || hasUnlimitedAccount ? null : bigIntToSafeNumber(totalFree),
    hasUnlimitedAccount,
    accountCount: accounts.length,
    activeAccountCount,
    fileCount,
    folderCount,
    accounts: accounts.map((acc) => serializeAccount(acc, countMap.get(acc.id) ?? 0)),
  };
}

export function pickBestAccountForUpload(
  accounts: ConnectedAccount[],
  sizeBytes: bigint
): ConnectedAccount | null {
  // Without a quota reading, a missing storage limit does not mean unlimited
  const active = accounts.filter((a) => a.syncStatus === 'ACTIVE' && a.quotaSyncedAt);
  if (active.length === 0) return null;

  // Prefer unlimited accounts first (most headroom), otherwise highest free space >= sizeBytes
  const unlimited = active.filter((a) => a.storageLimit === null);
  if (unlimited.length > 0) {
    return unlimited.sort((a, b) => Number(a.storageUsed - b.storageUsed))[0];
  }

  const eligible = active.filter((a) => (a.storageFree ?? BigInt(0)) >= sizeBytes);
  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    const freeA = a.storageFree ?? BigInt(0);
    const freeB = b.storageFree ?? BigInt(0);
    if (freeB > freeA) return 1;
    if (freeB < freeA) return -1;
    return 0;
  });

  return eligible[0];
}

export async function selectAccountForUpload(
  userId: string,
  sizeBytes: bigint
): Promise<ConnectedAccount> {
  const accounts = await prisma.connectedAccount.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
  });

  if (accounts.length === 0) {
    throw new AppError(
      400,
      'Connect at least one Google Drive account before uploading.',
      'NO_CONNECTED_ACCOUNTS'
    );
  }

  const now = Date.now();
  const refreshedAccounts: ConnectedAccount[] = [];
  for (const acc of accounts) {
    if (
      acc.syncStatus === 'ACTIVE' &&
      (!acc.quotaSyncedAt || now - acc.quotaSyncedAt.getTime() > QUOTA_STALE_MS)
    ) {
      try {
        await fetchDriveQuota(acc);
        const latest = await prisma.connectedAccount.findUnique({ where: { id: acc.id } });
        if (latest) {
          refreshedAccounts.push(latest);
          continue;
        }
      } catch {
        // Keep last known quota if live refresh fails transiently
      }
    }
    refreshedAccounts.push(acc);
  }

  const chosen = pickBestAccountForUpload(refreshedAccounts, sizeBytes);
  if (!chosen) {
    const activeCount = refreshedAccounts.filter((a) => a.syncStatus === 'ACTIVE').length;
    if (activeCount === 0) {
      throw new AppError(
        400,
        'Your connected Drive accounts need to be reconnected before uploading.',
        'ALL_ACCOUNTS_INACTIVE'
      );
    }
    throw new AppError(
      507,
      'None of your connected Google Drives have enough free space for this file. Connect another Drive to expand storage.',
      'INSUFFICIENT_STORAGE'
    );
  }

  return chosen;
}
