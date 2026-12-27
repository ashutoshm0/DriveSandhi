import type { ConnectedAccount } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { logger } from '../lib/logger.js';
import {
  ensureRootDriveFolder,
  fetchDriveQuota,
  listDriveFolderChildren,
} from './google-drive.service.js';

export interface SyncAccountResult {
  accountId: string;
  email: string;
  status: 'ok' | 'error';
  filesAdded: number;
  filesUpdated: number;
  filesRemoved: number;
  foldersAdded: number;
  error?: string;
}

export interface SyncSummary {
  accountsSynced: number;
  filesAdded: number;
  filesUpdated: number;
  filesRemoved: number;
  foldersAdded: number;
  results: SyncAccountResult[];
}

const FOLDER_MIME = 'application/vnd.google-apps.folder';

async function getOrCreateVirtualFolder(
  userId: string,
  parentId: string | null,
  name: string,
  cache: Map<string, string>
): Promise<{ id: string; created: boolean }> {
  const key = `${parentId ?? 'ROOT'}::${name.toLowerCase()}`;
  const cached = cache.get(key);
  if (cached) return { id: cached, created: false };

  const siblings = await prisma.folder.findMany({
    where: { userId, parentId },
    select: { id: true, name: true },
  });
  const match = siblings.find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (match) {
    cache.set(key, match.id);
    return { id: match.id, created: false };
  }

  const created = await prisma.folder.create({
    data: { userId, parentId, name: name.slice(0, 191) },
    select: { id: true },
  });
  cache.set(key, created.id);
  return { id: created.id, created: true };
}

export async function syncSingleAccount(account: ConnectedAccount): Promise<SyncAccountResult> {
  const result: SyncAccountResult = {
    accountId: account.id,
    email: account.email,
    status: 'ok',
    filesAdded: 0,
    filesUpdated: 0,
    filesRemoved: 0,
    foldersAdded: 0,
  };

  try {
    await fetchDriveQuota(account);
    const rootDriveFolderId = await ensureRootDriveFolder(account);

    const folderCache = new Map<string, string>();
    const seenDriveIds = new Set<string>();

    // Walk DriveSandhi folder tree iteratively (BFS) with depth guard to prevent runaway recursion
    const queue: Array<{ driveFolderId: string; virtualParentId: string | null; depth: number }> = [
      { driveFolderId: rootDriveFolderId, virtualParentId: null, depth: 0 },
    ];
    const visitedDriveFolders = new Set<string>([rootDriveFolderId]);

    const existingRows = await prisma.fileItem.findMany({
      where: { connectedAccountId: account.id },
      select: {
        id: true,
        driveFileId: true,
        name: true,
        mimeType: true,
        sizeBytes: true,
        webViewLink: true,
        thumbnailLink: true,
        driveModifiedAt: true,
      },
    });
    const existingByDriveId = new Map(existingRows.map((r) => [r.driveFileId, r]));

    while (queue.length > 0) {
      const current = queue.shift()!;
      const children = await listDriveFolderChildren(account, current.driveFolderId);

      for (const item of children) {
        if (item.trashed) continue;

        if (item.mimeType === FOLDER_MIME) {
          if (current.depth < 12 && !visitedDriveFolders.has(item.id)) {
            visitedDriveFolders.add(item.id);
            const virtualFolder = await getOrCreateVirtualFolder(
              account.userId,
              current.virtualParentId,
              item.name,
              folderCache
            );
            if (virtualFolder.created) {
              result.foldersAdded += 1;
            }
            queue.push({
              driveFolderId: item.id,
              virtualParentId: virtualFolder.id,
              depth: current.depth + 1,
            });
          }
          continue;
        }

        seenDriveIds.add(item.id);
        const existing = existingByDriveId.get(item.id);

        if (!existing) {
          await prisma.fileItem.create({
            data: {
              userId: account.userId,
              connectedAccountId: account.id,
              folderId: current.virtualParentId,
              driveFileId: item.id,
              name: item.name.slice(0, 255),
              mimeType: item.mimeType.slice(0, 191),
              sizeBytes: item.sizeBytes,
              webViewLink: item.webViewLink?.slice(0, 1000) ?? null,
              thumbnailLink: item.thumbnailLink?.slice(0, 1000) ?? null,
              driveModifiedAt: item.modifiedTime,
              isGoogleWorkspace: item.isGoogleWorkspace,
            },
          });
          result.filesAdded += 1;
        } else {
          const changed =
            existing.name !== item.name ||
            existing.mimeType !== item.mimeType ||
            existing.sizeBytes !== item.sizeBytes ||
            existing.webViewLink !== (item.webViewLink ?? null) ||
            existing.thumbnailLink !== (item.thumbnailLink ?? null) ||
            (existing.driveModifiedAt?.getTime() ?? null) !== (item.modifiedTime?.getTime() ?? null);

          if (changed) {
            await prisma.fileItem.update({
              where: { id: existing.id },
              data: {
                name: item.name.slice(0, 255),
                mimeType: item.mimeType.slice(0, 191),
                sizeBytes: item.sizeBytes,
                webViewLink: item.webViewLink?.slice(0, 1000) ?? null,
                thumbnailLink: item.thumbnailLink?.slice(0, 1000) ?? null,
                driveModifiedAt: item.modifiedTime,
                isGoogleWorkspace: item.isGoogleWorkspace,
              },
            });
            result.filesUpdated += 1;
          }
        }
      }
    }

    const removedIds = existingRows
      .filter((r) => !seenDriveIds.has(r.driveFileId))
      .map((r) => r.id);

    if (removedIds.length > 0) {
      await prisma.fileItem.deleteMany({
        where: { id: { in: removedIds }, userId: account.userId },
      });
      result.filesRemoved = removedIds.length;
    }

    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: {
        lastSyncedAt: new Date(),
        syncStatus: 'ACTIVE',
        syncError: null,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Sync failed';
    result.status = 'error';
    result.error = message;
    logger.warn('Account sync failed', { accountId: account.id, email: account.email, error: message });

    await prisma.connectedAccount
      .update({
        where: { id: account.id },
        data: {
          syncError: message.slice(0, 500),
          ...(message.toLowerCase().includes('reconnect') ? { syncStatus: 'NEEDS_RECONNECT' } : { syncStatus: 'ERROR' }),
        },
      })
      .catch(() => {});
  }

  return result;
}

export async function syncUserAccounts(
  userId: string,
  accountId?: string
): Promise<SyncSummary> {
  const accounts = await prisma.connectedAccount.findMany({
    where: {
      userId,
      ...(accountId ? { id: accountId } : {}),
    },
    orderBy: { createdAt: 'asc' },
  });

  const summary: SyncSummary = {
    accountsSynced: 0,
    filesAdded: 0,
    filesUpdated: 0,
    filesRemoved: 0,
    foldersAdded: 0,
    results: [],
  };

  for (const account of accounts) {
    const res = await syncSingleAccount(account);
    summary.results.push(res);
    if (res.status === 'ok') {
      summary.accountsSynced += 1;
    }
    summary.filesAdded += res.filesAdded;
    summary.filesUpdated += res.filesUpdated;
    summary.filesRemoved += res.filesRemoved;
    summary.foldersAdded += res.foldersAdded;
  }

  return summary;
}
