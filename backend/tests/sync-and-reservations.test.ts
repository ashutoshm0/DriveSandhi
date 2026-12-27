import { beforeEach, describe, expect, it, vi } from 'vitest';
import { google } from 'googleapis';
import request from 'supertest';

const db = vi.hoisted(() => ({ prisma: {} as Record<string, any> }));
vi.mock('../src/lib/prisma.js', () => db);

import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { encryptSecret } from '../src/lib/crypto.js';
import { signAccessToken } from '../src/lib/tokens.js';
import { reserveUpload } from '../src/services/quota.service.js';
import { getSyncJob, startUserSync, syncSingleAccount } from '../src/services/sync.service.js';

const FOLDER = 'application/vnd.google-apps.folder';
const MB = 1024n * 1024n;

beforeEach(() => {
  vi.restoreAllMocks();
  Object.assign(process.env, {
    DATABASE_URL: 'mysql://test:test@localhost:3306/test',
    JWT_SECRET: 'a'.repeat(64),
    ENCRYPTION_KEY: 'b'.repeat(64),
    GOOGLE_CLIENT_ID: 'id',
    GOOGLE_CLIENT_SECRET: 'secret',
  });
  resetEnvCache();
});

describe('sync', () => {
  let folders: Array<{ id: string; name: string; parentId: string | null }>;
  let links: Array<{ driveFolderId: string; folderId: string | null }>;
  let files: Array<Record<string, any>>;
  let drive: Record<string, Array<Record<string, any>>>;
  let refreshes: number;

  const account = () =>
    ({ id: 'a', userId: 'u', email: 'e', driveFolderId: 'root', refreshTokenEncrypted: encryptSecret('r'), tokenExpiresAt: new Date(0) }) as any;

  beforeEach(() => {
    folders = [];
    links = [];
    files = [];
    refreshes = 0;
    drive = {
      root: [{ id: 'd1', name: 'Work', mimeType: FOLDER }],
      d1: [{ id: 'f1', name: 'one.txt', mimeType: 'text/plain', size: '3', thumbnailLink: 't1' }],
    };
    vi.spyOn(google, 'drive').mockReturnValue({
      about: { get: async () => ({ data: { storageQuota: { usage: '1', limit: '100' } } }) },
      files: {
        get: async () => ({ data: { id: 'root', mimeType: FOLDER } }),
        list: async ({ q }: { q: string }) => ({ data: { files: drive[q.split("'")[1]] ?? [] } }),
      },
    } as any);
    vi.spyOn(google.auth.OAuth2.prototype as any, 'refreshAccessToken').mockImplementation(async () => {
      refreshes += 1;
      return { credentials: { access_token: 'token', expiry_date: Date.now() + 3_600_000 } };
    });
    db.prisma = Object.assign(db.prisma, {
      systemSettings: { findUnique: async () => null },
      connectedAccount: { update: async () => ({}), findMany: async () => [account()] },
      folder: {
        findMany: async ({ where }: any) => folders.filter((f) => f.parentId === where.parentId),
        create: async ({ data }: any) => {
          const row = { id: `v${folders.length + 1}`, name: data.name, parentId: data.parentId };
          folders.push(row);
          return row;
        },
      },
      driveFolderLink: {
        findMany: async () => links,
        create: async ({ data }: any) => links.push(data),
      },
      fileItem: {
        findMany: async () => files,
        createMany: async ({ data }: any) => {
          files.push(...data.map((d: any) => ({ id: d.driveFileId, ...d })));
          return { count: data.length };
        },
        update: async () => ({}),
        deleteMany: async () => ({}),
      },
    });
  });

  it('keeps a folder that was renamed or moved in the app', async () => {
    expect(await syncSingleAccount(account())).toMatchObject({ status: 'ok', foldersAdded: 1, filesAdded: 1 });
    folders[0].name = 'Clients';
    folders[0].parentId = 'elsewhere';
    drive.d1.push({ id: 'f2', name: 'two.txt', mimeType: 'text/plain' });

    expect(await syncSingleAccount(account())).toMatchObject({ status: 'ok', foldersAdded: 0, filesAdded: 1 });
    expect(folders).toHaveLength(1);
    expect(files[1].folderId).toBe('v1');
  });

  it('does not bring back a folder deleted in the app', async () => {
    await syncSingleAccount(account());
    const moveRows = (rows: any[], key: string) => async ({ where, data }: any) => {
      rows.filter((r) => r[key] === where[key]).forEach((r) => Object.assign(r, data));
    };
    db.prisma.folder.findFirst = async ({ where }: any) => folders.find((f) => f.id === where.id);
    db.prisma.folder.updateMany = moveRows(folders, 'parentId');
    db.prisma.folder.delete = async ({ where }: any) => {
      folders = folders.filter((f) => f.id !== where.id);
    };
    db.prisma.fileItem.updateMany = moveRows(files, 'folderId');
    db.prisma.driveFolderLink.updateMany = moveRows(links, 'folderId');
    db.prisma.$transaction = (steps: Promise<unknown>[]) => Promise.all(steps);

    const token = signAccessToken({ sub: 'u', email: 'e', role: 'USER', sid: 's' });
    const res = await request(createApp()).delete('/api/folders/v1').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    drive.d1.push({ id: 'f2', name: 'two.txt', mimeType: 'text/plain' });

    expect(await syncSingleAccount(account())).toMatchObject({ status: 'ok', foldersAdded: 0, filesAdded: 1 });
    expect(folders).toHaveLength(0);
    expect(files.map((f) => f.folderId)).toEqual([null, null]);
  });

  it('does not mark files as updated when only the thumbnail link rotates', async () => {
    await syncSingleAccount(account());
    files = files.map((f) => ({ ...f, driveModifiedAt: null, webViewLink: null }));
    drive.d1[0].thumbnailLink = 't2';
    expect(await syncSingleAccount(account())).toMatchObject({ filesUpdated: 0 });
  });

  it('refreshes an expired token once per sync', async () => {
    await syncSingleAccount(account());
    expect(refreshes).toBe(1);
  });

  it('runs one background sync per user', async () => {
    startUserSync('u');
    expect(getSyncJob('u').running).toBe(true);
    expect(() => startUserSync('u')).toThrow('already running');
    await vi.waitFor(() => expect(getSyncJob('u').running).toBe(false));
    expect(getSyncJob('u').sync?.filesAdded).toBe(1);
  });
});

describe('reserveUpload', () => {
  let sessions: Array<Record<string, any>>;
  const acc = (id: string, free: bigint) => ({
    id, userId: 'u', syncStatus: 'ACTIVE', storageLimit: 100n * MB, storageFree: free, storageUsed: 0n, quotaSyncedAt: new Date(),
  });
  const reserve = (sizeBytes: bigint) =>
    reserveUpload('u', { folderId: null, fileName: 'f', mimeType: 'm', sizeBytes });

  beforeEach(() => {
    sessions = [];
    db.prisma.connectedAccount = { findMany: async () => [acc('a', 10n * MB), acc('b', 9n * MB)] };
    db.prisma.uploadSession = {
      groupBy: async () =>
        ['a', 'b'].map((id) => ({
          connectedAccountId: id,
          _sum: { expectedSize: sessions.filter((s) => s.connectedAccountId === id).reduce((n, s) => n + s.expectedSize, 0n) },
        })),
      create: async ({ data }: any) => (sessions.push(data), data),
    };
    db.prisma.$queryRaw = async () => [];
    db.prisma.$transaction = (fn: any) => fn(db.prisma);
  });

  it('spreads uploads by counting space held by unfinished ones', async () => {
    expect((await reserve(6n * MB)).account.id).toBe('a');
    expect((await reserve(6n * MB)).account.id).toBe('b');
    await expect(reserve(6n * MB)).rejects.toMatchObject({ code: 'STORAGE_RESERVED' });
    await expect(reserve(50n * MB)).rejects.toMatchObject({ code: 'INSUFFICIENT_STORAGE' });
  });

  it('holds space longer for bigger files', async () => {
    db.prisma.connectedAccount.findMany = async () => [acc('a', 20_000n * MB)];
    const minutes = async (size: bigint) =>
      ((await reserve(size)).session.expiresAt.getTime() - Date.now()) / 60_000;
    expect(await minutes(1n)).toBeCloseTo(60, 0);
    expect(await minutes(15_000n * MB)).toBeGreaterThan(240);
  });
});
