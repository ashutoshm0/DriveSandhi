import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Common, google } from 'googleapis';

const db = vi.hoisted(() => ({ prisma: {} as Record<string, any> }));
vi.mock('../src/lib/prisma.js', () => db);

import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { encryptSecret } from '../src/lib/crypto.js';
import { signAccessToken } from '../src/lib/tokens.js';

const get = (path: string) => request(createApp()).get(path).set('Authorization', `Bearer ${token}`);
let token: string;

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
  token = signAccessToken({ sub: 'u', email: 'e', role: 'USER', sid: 's' });
});

describe('file list', () => {
  let query: Record<string, any>;
  beforeEach(() => {
    const now = new Date();
    db.prisma.folder = { findMany: async () => [] };
    db.prisma.fileItem = {
      findMany: async (q: Record<string, any>) => {
        query = q;
        return Array.from({ length: Math.min(q.take, 450) }, (_, i) => ({
          id: `f${i}`, name: `f${i}`, sizeBytes: 1n, createdAt: now, updatedAt: now, connectedAccount: {},
        }));
      },
    };
  });

  it.each([
    ['', 200, true],
    ['?limit=400', 400, true],
    ['?limit=450', 450, false],
    ['?limit=600', 450, false],
    ['?limit=0', 200, true],
    ['?limit=-5', 200, true],
    ['?limit=abc', 200, true],
  ])('returns a page for "%s"', async (search, files, hasMore) => {
    const { body } = await get(`/api/files${search}`);
    expect([body.files.length, body.hasMore]).toEqual([files, hasMore]);
    expect(query.take).toBeLessThanOrEqual(601);
  });

  it('sorts newest first by the date it shows', async () => {
    await get('/api/files');
    expect(query.orderBy).toEqual([{ driveModifiedAt: 'desc' }, { id: 'asc' }]);
    await get('/api/files?sort=name&order=asc');
    expect(query.orderBy).toEqual([{ name: 'asc' }, { id: 'asc' }]);
  });
});

describe('Google errors', () => {
  it.each([
    [401, 403, 'reconnect'],
    [403, 403, 'did not allow'],
    [404, 404, 'no longer in Google Drive'],
    [429, 429, 'busy'],
    [500, 502, 'not responding'],
    [undefined, 502, 'not responding'],
  ])('explains a %s from Google', async (googleStatus, status, message) => {
    const response = googleStatus ? ({ status: googleStatus, data: {}, headers: {}, config: {} } as any) : undefined;
    vi.spyOn(google, 'drive').mockReturnValue({
      files: { update: () => Promise.reject(new Common.GaxiosError('raw text from Google', {} as any, response)) },
    } as any);
    db.prisma.systemSettings = { findUnique: async () => null };
    db.prisma.fileItem = {
      findFirst: async () => ({
        id: 'f', name: 'old', driveFileId: 'd',
        connectedAccount: { accessTokenEncrypted: encryptSecret('t'), tokenExpiresAt: new Date(Date.now() + 3_600_000) },
      }),
    };
    const res = await request(createApp()).patch('/api/files/f').set('Authorization', `Bearer ${token}`).send({ name: 'new' });
    expect(res.status).toBe(status);
    expect(res.body.error).toContain(message);
    expect(res.body.error).not.toContain('raw text');
  });
});
