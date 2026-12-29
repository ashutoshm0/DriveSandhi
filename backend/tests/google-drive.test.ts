import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { google } from 'googleapis';

const db = vi.hoisted(() => ({ prisma: {} as Record<string, any> }));
vi.mock('../src/lib/prisma.js', () => db);

import { createApp } from '../src/app.js';
import { GOOGLE_DRIVE_SCOPES, resetEnvCache } from '../src/config/env.js';
import { encryptSecret } from '../src/lib/crypto.js';
import { signAccessToken } from '../src/lib/tokens.js';
import { handleGoogleOAuthCallback } from '../src/services/auth.service.js';
import { ensureRootDriveFolder, exchangeCodeForTokens } from '../src/services/google-drive.service.js';
import { pickBestAccountForUpload } from '../src/services/quota.service.js';

const FOLDER = 'application/vnd.google-apps.folder';
const googleError = (code: number) => Object.assign(new Error('Google error'), { code });

let row: Record<string, any>;
const account = () => ({ ...row }) as any;

beforeEach(() => {
  Object.assign(process.env, {
    DATABASE_URL: 'mysql://test:test@localhost:3306/test',
    JWT_SECRET: 'a'.repeat(64),
    ENCRYPTION_KEY: 'b'.repeat(64),
    GOOGLE_CLIENT_ID: 'id',
    GOOGLE_CLIENT_SECRET: 'secret',
  });
  resetEnvCache();
  row = {
    id: 'a', userId: 'u', email: 'a@example.com', syncStatus: 'ACTIVE', driveFolderId: 'old',
    accessTokenEncrypted: encryptSecret('token'), tokenExpiresAt: new Date(Date.now() + 3_600_000),
  };
  db.prisma.systemSettings = { findUnique: async () => null };
  db.prisma.connectedAccount = {
    findUnique: async () => ({ ...row }),
    update: async ({ data }: any) => Object.assign(row, data),
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('main folder check', () => {
  let made: string[];
  const givenFolder = (get: () => Promise<unknown>) => {
    made = [];
    vi.spyOn(google, 'drive').mockReturnValue({
      files: {
        get,
        // Google's search can lag behind, so a new folder is not found right away
        list: async () => ({ data: { files: [] } }),
        create: async () => {
          made.push(`new${made.length + 1}`);
          return { data: { id: made.at(-1) } };
        },
      },
    } as any);
  };
  const trashed = async () => ({ data: { id: 'old', mimeType: FOLDER, trashed: true } });

  it.each([500, 403, 429])('keeps the folder when Google answers %i', async (code) => {
    givenFolder(() => Promise.reject(googleError(code)));
    await expect(ensureRootDriveFolder(account())).rejects.toMatchObject({ code: 'DRIVE_FOLDER_CHECK_FAILED' });
    expect(made).toEqual([]);
    expect(row.driveFolderId).toBe('old');
  });

  it('makes a new folder when the old one is gone', async () => {
    givenFolder(() => Promise.reject(googleError(404)));
    expect(await ensureRootDriveFolder(account())).toBe('new1');
    expect(row.driveFolderId).toBe('new1');
  });

  it('makes one folder for uploads that start together or with an old copy of the account', async () => {
    givenFolder(trashed);
    const oldCopy = account();
    const together = await Promise.all([1, 2, 3].map(() => ensureRootDriveFolder(account())));
    expect([...together, await ensureRootDriveFolder(oldCopy)]).toEqual(['new1', 'new1', 'new1', 'new1']);
    expect(made).toEqual(['new1']);
  });

  it('checks again after a failure', async () => {
    givenFolder(() => Promise.reject(googleError(500)));
    await expect(ensureRootDriveFolder(account())).rejects.toThrow();
    givenFolder(async () => ({ data: { id: 'old', mimeType: FOLDER } }));
    expect(await ensureRootDriveFolder(account())).toBe('old');
  });
});

describe('connecting a Drive', () => {
  const givenConsent = (scope: string) => {
    const client = google.auth.OAuth2.prototype as any;
    vi.spyOn(client, 'getToken').mockResolvedValue({ tokens: { access_token: 'a', scope } });
    vi.spyOn(google, 'oauth2').mockReturnValue({
      userinfo: { get: async () => ({ data: { id: 'g1', email: 'a@example.com', verified_email: true } }) },
    } as any);
  };

  it('refuses when Drive access was not ticked', async () => {
    givenConsent('openid email https://www.googleapis.com/auth/drive.file');
    await expect(exchangeCodeForTokens('code', 'verifier')).rejects.toMatchObject({ code: 'DRIVE_ACCESS_NOT_GRANTED' });
    givenConsent(GOOGLE_DRIVE_SCOPES.join(' '));
    expect((await exchangeCodeForTokens('code', 'verifier')).profile.sub).toBe('g1');
  });

  it('marks a Drive it cannot read and never uploads to it', async () => {
    givenConsent(GOOGLE_DRIVE_SCOPES.join(' '));
    vi.spyOn(google, 'drive').mockReturnValue({ files: { get: () => Promise.reject(googleError(500)) } } as any);
    db.prisma.oAuthState = {
      findUnique: async () => ({
        id: 'o', mode: 'CONNECT', userId: 'u', returnTo: '/', usedAt: null,
        expiresAt: new Date(Date.now() + 60_000), codeVerifierEncrypted: encryptSecret('v'),
      }),
      updateMany: async () => ({ count: 1 }),
    };
    db.prisma.user = { findUnique: async () => ({ id: 'u' }) };
    await handleGoogleOAuthCallback({ code: 'c', state: 's', sessionUserId: 'u' });
    expect(row.syncStatus).toBe('ERROR');

    const unread = { ...account(), id: 'unread', syncStatus: 'ACTIVE', storageLimit: null, storageFree: null, storageUsed: 0n, quotaSyncedAt: null };
    const healthy = { ...unread, id: 'healthy', storageLimit: 100n, storageFree: 90n, quotaSyncedAt: new Date() };
    expect(pickBestAccountForUpload([unread, healthy], 5n)?.id).toBe('healthy');
    expect(pickBestAccountForUpload([unread], 5n)).toBeNull();
  });
});

describe('downloads', () => {
  // Google sends part of the file, or nothing after the headers, and then drops the connection
  it.each([
    { sizeKnown: false, sent: 200_000 },
    { sizeKnown: true, sent: 200_000 },
    { sizeKnown: true, sent: 0 },
  ])('fail visibly when Google cuts them short (%j)', async ({ sizeKnown, sent }) => {
    const upstream = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/zip', ...(sizeKnown ? { 'Content-Length': 900_000 } : {}) });
      res.flushHeaders();
      if (sent) res.write(Buffer.alloc(sent));
      setTimeout(() => res.destroy(), 50);
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const realFetch = fetch;
    vi.stubGlobal('fetch', (_url: string, options: RequestInit) =>
      realFetch(`http://127.0.0.1:${(upstream.address() as AddressInfo).port}/`, options)
    );
    db.prisma.fileItem = {
      findFirst: async () => ({ id: 'f', name: 'a.zip', mimeType: 'application/zip', driveFileId: 'd', connectedAccount: account() }),
    };
    const server = createApp().listen(0);
    const token = signAccessToken({ sub: 'u', email: 'e', role: 'USER', sid: 's' });

    const outcome = await new Promise((resolve) => {
      const req = http.get(
        { port: (server.address() as AddressInfo).port, path: '/api/files/f/download', headers: { Cookie: `ds_access=${token}` } },
        (res) => res.resume().on('end', () => resolve('looks complete')).on('error', () => resolve('failed'))
      );
      req.on('error', () => resolve('failed'));
      req.setTimeout(2000, () => {
        resolve('hangs');
        req.destroy();
      });
    });
    server.closeAllConnections();
    server.close();
    upstream.close();
    expect(outcome).toBe('failed');
  });
});
