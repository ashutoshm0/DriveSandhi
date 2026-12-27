import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Response } from 'express';

const mocks = vi.hoisted(() => ({
  prisma: {
    user: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    oAuthState: { create: vi.fn(), deleteMany: vi.fn(), findUnique: vi.fn(), updateMany: vi.fn() },
    connectedAccount: { findUnique: vi.fn(), count: vi.fn(), create: vi.fn() },
    session: { create: vi.fn() },
  },
}));
vi.mock('../src/lib/prisma.js', () => mocks);
vi.mock('../src/services/google-drive.service.js', () => ({
  buildGoogleAuthUrl: async (state: string) => `https://accounts.google.test/?state=${state}`,
  exchangeCodeForTokens: async () => ({
    tokens: { access_token: 'access', refresh_token: 'refresh' },
    profile: { sub: 'g1', email: 'victim@example.com', emailVerified: true, name: 'V', picture: null },
  }),
  ensureRootDriveFolder: async () => 'folder',
  fetchDriveQuota: async () => ({}),
}));

import { createApp } from '../src/app.js';
import { getEnv, resetEnvCache } from '../src/config/env.js';
import { encryptSecret } from '../src/lib/crypto.js';
import { setAuthCookies, signAccessToken } from '../src/lib/tokens.js';

const { prisma } = mocks;
const user = { id: 'u1', email: 'victim@example.com', name: 'V', role: 'USER', passwordHash: null, googleSub: 'g1', avatarUrl: null };

function givenState(mode: 'LOGIN' | 'CONNECT', userId: string | null) {
  prisma.oAuthState.findUnique.mockResolvedValue({
    id: 's1', mode, userId, returnTo: '/', usedAt: null,
    expiresAt: new Date(Date.now() + 60_000),
    codeVerifierEncrypted: encryptSecret('verifier'),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: 'mysql://test:test@localhost:3306/test',
    JWT_SECRET: 'a'.repeat(64),
    ENCRYPTION_KEY: 'b'.repeat(64),
    APP_ORIGIN: 'http://localhost:5173',
    FRONTEND_URL: 'http://localhost:5173',
  });
  delete process.env.COOKIE_SECURE;
  resetEnvCache();
  prisma.oAuthState.deleteMany.mockResolvedValue({ count: 0 });
  prisma.oAuthState.updateMany.mockResolvedValue({ count: 1 });
  prisma.connectedAccount.count.mockResolvedValue(0);
  prisma.connectedAccount.create.mockImplementation(async ({ data }) => data);
  prisma.session.create.mockResolvedValue({ id: 'session' });
  prisma.user.update.mockResolvedValue(user);
});

const callback = (cookie?: string) => {
  const req = request(createApp()).get('/api/auth/google/callback?code=c&state=good');
  return cookie ? req.set('Cookie', cookie) : req;
};

describe('Google OAuth', () => {
  it.each([undefined, 'ds_oauth=other'])('rejects a callback in a browser that did not start it (%s)', async (cookie) => {
    givenState('CONNECT', 'attacker');
    const res = await callback(cookie);
    expect(res.headers.location).toContain('authError=');
    expect(prisma.oAuthState.updateMany).not.toHaveBeenCalled();
    expect(prisma.connectedAccount.create).not.toHaveBeenCalled();
  });

  it('never joins a password account that has the same email', async () => {
    givenState('LOGIN', null);
    prisma.user.findUnique.mockImplementation(async ({ where }) =>
      where.email ? { ...user, googleSub: null, passwordHash: 'attacker' } : null
    );
    const res = await callback('ds_oauth=good');
    expect(decodeURIComponent(res.headers.location)).toContain('already exists');
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(prisma.connectedAccount.create).not.toHaveBeenCalled();
    expect(prisma.session.create).not.toHaveBeenCalled();
  });

  it('signs in a returning Google user', async () => {
    givenState('LOGIN', null);
    prisma.user.findUnique.mockImplementation(async ({ where }) => (where.googleSub === 'g1' ? user : null));
    const res = await callback('ds_oauth=good');
    expect(res.headers.location).toBe('http://localhost:5173/');
    expect(String(res.headers['set-cookie'])).toContain('ds_access=');
  });

  it('creates a new Google user', async () => {
    givenState('LOGIN', null);
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.count.mockResolvedValue(1);
    prisma.user.create.mockResolvedValue(user);
    const res = await callback('ds_oauth=good');
    expect(res.headers.location).toBe('http://localhost:5173/');
    expect(prisma.user.create.mock.calls[0][0].data.role).toBe('USER');
  });

  it('completes connect in the browser that started it', async () => {
    const app = createApp();
    const token = signAccessToken({ sub: 'u1', email: user.email, role: 'USER', sid: 's' });
    const start = await request(app).get('/api/auth/google/connect').set('Cookie', `ds_access=${token}`);
    const state = new URL(start.body.url).searchParams.get('state');
    const cookie = start.headers['set-cookie'][0];
    expect(cookie).toContain(`ds_oauth=${state}`);
    expect(cookie).toContain('HttpOnly');

    givenState('CONNECT', 'u1');
    prisma.user.findUnique.mockResolvedValue(user);
    const res = await request(app)
      .get(`/api/auth/google/callback?code=c&state=${state}`)
      .set('Cookie', cookie.split(';')[0]);
    expect(res.headers.location).toContain('connected=1');
    expect(prisma.connectedAccount.create.mock.calls[0][0].data.userId).toBe('u1');
  });

  it('sets the state cookie when Google sign-in starts', async () => {
    const res = await request(createApp()).get('/api/auth/google');
    const state = new URL(res.headers.location).searchParams.get('state');
    expect(res.headers['set-cookie'][0]).toContain(`ds_oauth=${state}`);
  });
});

describe('secrets and cookies', () => {
  it.each(['JWT_SECRET', 'ENCRYPTION_KEY'])('refuses the published example %s', (name) => {
    process.env[name] = 'replace-this-with-a-random-64-hex-character-secret-before-deploying';
    resetEnvCache();
    expect(() => getEnv()).toThrow(name);
  });

  it.each([
    ['https://drive.example.com', undefined, true],
    ['https://drive.example.com', '', true],
    ['http://localhost:8080', undefined, false],
    ['http://localhost:8080', 'true', true],
    ['https://drive.example.com', 'false', false],
  ])('origin %s with COOKIE_SECURE=%s gives secure=%s', (origin, setting, secure) => {
    process.env.APP_ORIGIN = origin;
    if (setting !== undefined) process.env.COOKIE_SECURE = setting;
    resetEnvCache();
    const cookie = vi.fn();
    setAuthCookies({ cookie } as unknown as Response, 'a', 'r');
    expect(cookie.mock.calls.map((c) => c[2].secure)).toEqual([secure, secure]);
  });
});
