import { describe, expect, it } from 'vitest';
import type { ConnectedAccount } from '@prisma/client';
import { pickBestAccountForUpload } from '../src/services/quota.service.js';
import {
  bigIntToSafeNumber,
  escapeDriveQueryString,
  sanitizeFileName,
  sanitizeReturnTo,
} from '../src/lib/errors.js';

function makeAccount(overrides: Partial<ConnectedAccount>): ConnectedAccount {
  return {
    id: 'acc-1',
    userId: 'user-1',
    googleSub: 'sub-1',
    email: 'a@example.com',
    displayName: 'Account A',
    avatarUrl: null,
    accessTokenEncrypted: null,
    refreshTokenEncrypted: null,
    tokenExpiresAt: null,
    driveFolderId: 'folder-1',
    storageLimit: BigInt(15_000_000_000),
    storageUsed: BigInt(5_000_000_000),
    storageFree: BigInt(10_000_000_000),
    quotaSyncedAt: new Date(),
    lastSyncedAt: new Date(),
    syncStatus: 'ACTIVE',
    syncError: null,
    colorIndex: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('pickBestAccountForUpload', () => {
  it('picks the active account with the most free space that fits', () => {
    const a = makeAccount({ id: 'a', storageFree: BigInt(4_000) });
    const b = makeAccount({ id: 'b', storageFree: BigInt(12_000) });
    const c = makeAccount({ id: 'c', storageFree: BigInt(8_000) });
    expect(pickBestAccountForUpload([a, b, c], BigInt(5_000))?.id).toBe('b');
  });

  it('skips accounts that need reconnect or have errors', () => {
    const stale = makeAccount({ id: 'stale', storageFree: BigInt(50_000), syncStatus: 'NEEDS_RECONNECT' });
    const active = makeAccount({ id: 'active', storageFree: BigInt(2_000), syncStatus: 'ACTIVE' });
    expect(pickBestAccountForUpload([stale, active], BigInt(1_000))?.id).toBe('active');
  });

  it('returns null when no active account has enough free space', () => {
    const a = makeAccount({ id: 'a', storageFree: BigInt(1_000) });
    const b = makeAccount({ id: 'b', storageFree: BigInt(2_000) });
    expect(pickBestAccountForUpload([a, b], BigInt(2_001))).toBeNull();
  });

  it('accepts exact free-space boundary and 0-byte uploads', () => {
    const a = makeAccount({ id: 'a', storageFree: BigInt(100) });
    expect(pickBestAccountForUpload([a], BigInt(100))?.id).toBe('a');
    expect(pickBestAccountForUpload([a], BigInt(0))?.id).toBe('a');
  });

  it('prefers unlimited accounts (storageLimit = null) with lowest usage', () => {
    const limited = makeAccount({ id: 'lim', storageFree: BigInt(999_999) });
    const unlimHigh = makeAccount({
      id: 'unlim-high',
      storageLimit: null,
      storageFree: null,
      storageUsed: BigInt(500),
    });
    const unlimLow = makeAccount({
      id: 'unlim-low',
      storageLimit: null,
      storageFree: null,
      storageUsed: BigInt(100),
    });
    expect(pickBestAccountForUpload([limited, unlimHigh, unlimLow], BigInt(10_000))?.id).toBe('unlim-low');
  });
});

describe('input sanitizers', () => {
  it('sanitizes filenames against slashes and control characters', () => {
    expect(sanitizeFileName('folder/../../secret.txt')).toBe('folder_.._.._secret.txt');
    expect(sanitizeFileName('  \u0000  ')).toBe('Untitled');
  });

  it('blocks open redirects in returnTo', () => {
    expect(sanitizeReturnTo('/accounts')).toBe('/accounts');
    expect(sanitizeReturnTo('//evil.com')).toBe('/');
    expect(sanitizeReturnTo('https://evil.com')).toBe('/');
    expect(sanitizeReturnTo('/\\evil')).toBe('/');
  });

  it('escapes quotes and backslashes for Drive query strings', () => {
    expect(escapeDriveQueryString("O'Brien\\Drive")).toBe("O\\'Brien\\\\Drive");
  });

  it('converts BigInt cleanly to safe numbers', () => {
    expect(bigIntToSafeNumber(BigInt(15_000_000_000))).toBe(15_000_000_000);
    expect(bigIntToSafeNumber(null)).toBeNull();
  });
});
