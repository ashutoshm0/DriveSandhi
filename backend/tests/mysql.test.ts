import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

// Locks and deadlocks only show up on a real database
const url = vi.hoisted(() => {
  if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  return process.env.TEST_DATABASE_URL;
});
vi.mock('../src/services/google-drive.service.js', () => ({
  ensureRootDriveFolder: async () => 'root',
  fetchDriveQuota: async () => ({}),
  initiateResumableUpload: async () => 'https://upload.test',
  fetchDriveFileMeta: async (_account: unknown, id: string) => ({
    id, name: id, mimeType: 'text/plain', sizeBytes: 3n, parents: ['root'], webViewLink: null,
    thumbnailLink: null, modifiedTime: null, trashed: false, isGoogleWorkspace: false,
  }),
}));

import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import { signAccessToken } from '../src/lib/tokens.js';

describe.skipIf(!url)('uploads on real MySQL', () => {
  const FILES = 60;
  let userId: string;
  let accountId: string;

  beforeAll(async () => {
    Object.assign(process.env, { JWT_SECRET: 'a'.repeat(64), ENCRYPTION_KEY: 'b'.repeat(64) });
    resetEnvCache();
    const user = await prisma.user.create({ data: { email: `test-${Date.now()}@example.com`, name: 'Test' } });
    userId = user.id;
    const account = await prisma.connectedAccount.create({
      data: {
        userId, googleSub: 'g', email: 'g@example.com', displayName: 'g', driveFolderId: 'root',
        storageLimit: 1000n, storageFree: 1000n, quotaSyncedAt: new Date(),
      },
    });
    accountId = account.id;
  });
  afterAll(async () => {
    if (userId) await prisma.user.delete({ where: { id: userId } });
    await prisma.$disconnect();
  });

  it('saves every file when several finish and start at the same time', async () => {
    const app = createApp();
    const token = signAccessToken({ sub: userId, email: 'e', role: 'USER', sid: 's' });
    const post = (path: string, body: object) =>
      request(app).post(`/api/uploads/${path}`).set('Authorization', `Bearer ${token}`).send(body);
    const sessions = await Promise.all(
      Array.from({ length: FILES }, (_, i) =>
        prisma.uploadSession.create({
          data: {
            userId, connectedAccountId: accountId, fileName: `f${i}`, mimeType: 'text/plain', expectedSize: 3n,
            driveSessionUri: 'x', expiresAt: new Date(Date.now() + 60_000),
          },
        })
      )
    );

    const statuses: number[] = [];
    const finishFiles = async () => {
      for (let s = sessions.pop(); s; s = sessions.pop()) {
        statuses.push((await post(`${s.id}/complete`, { driveFileId: s.fileName })).status);
      }
    };
    const startFiles = async () => {
      for (let i = 0; i < 20; i++) statuses.push((await post('init', { fileName: `n${i}`, sizeBytes: 1 })).status);
    };
    await Promise.all([finishFiles(), finishFiles(), finishFiles(), startFiles()]);

    expect(statuses.filter((s) => s !== 201)).toEqual([]);
    expect(await prisma.fileItem.count({ where: { userId } })).toBe(FILES);
    const account = await prisma.connectedAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(account.storageFree).toBe(1000n - BigInt(FILES) * 3n);
  }, 30_000);
});
