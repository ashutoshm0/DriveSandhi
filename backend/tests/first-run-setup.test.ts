import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const mocks = vi.hoisted(() => ({
  prisma: {
    user: { count: vi.fn(), create: vi.fn(), findUnique: vi.fn() },
    systemSettings: { findUnique: vi.fn(), create: vi.fn() },
    session: { create: vi.fn() },
    oAuthState: { findUnique: vi.fn(), updateMany: vi.fn() },
    connectedAccount: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn() },
  },
}));
vi.mock('../src/lib/prisma.js', () => mocks);
vi.mock('../src/services/google-drive.service.js', () => ({
  exchangeCodeForTokens: async () => ({
    tokens: { access_token: 'access', refresh_token: 'refresh' },
    profile: { sub: 'g1', email: 'owner@example.com', emailVerified: true, name: 'O', picture: null },
  }),
  ensureRootDriveFolder: async () => 'folder',
  fetchDriveQuota: async () => ({}),
}));

import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { encryptSecret } from '../src/lib/crypto.js';
import { getSetupCode } from '../src/lib/setupCode.js';

const { prisma } = mocks;
const signUp = { name: 'Owner', email: 'owner@example.com', password: 'Passw0rd!x' };

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(process.env, {
    DATABASE_URL: 'mysql://test:test@localhost:3306/test',
    JWT_SECRET: 'a'.repeat(64),
    ENCRYPTION_KEY: 'b'.repeat(64),
  });
  resetEnvCache();
  prisma.user.count.mockResolvedValue(0);
  prisma.user.findUnique.mockResolvedValue(null);
  prisma.user.create.mockImplementation(async ({ data }) => ({ id: 'u1', createdAt: new Date(), ...data }));
  prisma.session.create.mockResolvedValue({ id: 's1' });
  prisma.connectedAccount.count.mockResolvedValue(0);
  prisma.connectedAccount.create.mockImplementation(async ({ data }) => data);
});

async function setupCookie(): Promise<string> {
  const res = await request(createApp()).post('/api/auth/setup-code').send({ code: ` ${getSetupCode()} ` });
  expect(res.status).toBe(200);
  expect(res.headers['set-cookie'][0]).toContain('HttpOnly');
  return res.headers['set-cookie'][0].split(';')[0];
}

const googleCallback = (cookies: string[]) => {
  prisma.oAuthState.findUnique.mockResolvedValue({
    id: 'o1', mode: 'LOGIN', userId: null, returnTo: '/', usedAt: null,
    expiresAt: new Date(Date.now() + 60_000), codeVerifierEncrypted: encryptSecret('verifier'),
  });
  prisma.oAuthState.updateMany.mockResolvedValue({ count: 1 });
  return request(createApp())
    .get('/api/auth/google/callback?code=c&state=good')
    .set('Cookie', ['ds_oauth=good', ...cookies].join('; '));
};

describe('a site without accounts', () => {
  it('refuses strangers without the setup code', async () => {
    const app = createApp();
    for (const cookie of ['', 'ds_setup=0123456789abcdef']) {
      expect((await request(app).get('/api/settings').set('Cookie', cookie)).status).toBe(403);
      const save = await request(app).put('/api/settings').set('Cookie', cookie).send({ googleClientId: 'evil' });
      expect(save.status).toBe(403);
      const res = await request(app).post('/api/auth/register').set('Cookie', cookie).send(signUp);
      expect(res.body.code).toBe('SETUP_CODE_REQUIRED');
    }
    const google = await googleCallback([]);
    expect(decodeURIComponent(google.headers.location)).toContain('setup code');
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.systemSettings.create).not.toHaveBeenCalled();
  });

  it('rejects a wrong setup code', async () => {
    const res = await request(createApp()).post('/api/auth/setup-code').send({ code: 'nope' });
    expect(res.status).toBe(403);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('lets the owner set up and become admin', async () => {
    const cookie = await setupCookie();
    expect((await request(createApp()).get('/api/settings').set('Cookie', cookie)).status).toBe(200);
    const res = await request(createApp()).post('/api/auth/register').set('Cookie', cookie).send(signUp);
    expect(res.body.user.role).toBe('ADMIN');
  });

  it('lets the owner become admin with Google', async () => {
    const res = await googleCallback([await setupCookie()]);
    expect(res.headers.location).not.toContain('authError');
    expect(prisma.user.create.mock.calls[0][0].data.role).toBe('ADMIN');
  });

  it('tells the page when to ask for the code', async () => {
    const needsCode = async (cookie: string) =>
      (await request(createApp()).get('/api/auth/config').set('Cookie', cookie)).body.setupCodeRequired;
    expect(await needsCode('')).toBe(true);
    expect(await needsCode(await setupCookie())).toBe(false);
    prisma.user.count.mockResolvedValue(1);
    expect(await needsCode('')).toBe(false);
  });
});

it('needs no setup code once an account exists', async () => {
  prisma.user.count.mockResolvedValue(1);
  const res = await request(createApp()).post('/api/auth/register').send(signUp);
  expect(res.status).toBe(201);
  expect(res.body.user.role).toBe('USER');
  expect((await request(createApp()).get('/api/settings')).status).toBe(401);
});
