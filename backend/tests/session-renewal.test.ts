import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

const db = vi.hoisted(() => ({ prisma: {} as Record<string, any> }));
vi.mock('../src/lib/prisma.js', () => db);

import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import { sha256Hex } from '../src/lib/crypto.js';

const MINUTE = 60_000;

beforeEach(() => {
  Object.assign(process.env, {
    DATABASE_URL: 'mysql://test:test@localhost:3306/test',
    JWT_SECRET: 'a'.repeat(64),
    ENCRYPTION_KEY: 'b'.repeat(64),
    APP_ORIGIN: 'http://localhost:5173',
  });
  resetEnvCache();
  db.prisma.session = { findUnique: async () => null };
  db.prisma.systemSettings = { findUnique: async () => null };
  db.prisma.user = { findUnique: async () => null };
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('server', () => {
  it('leaves cookies alone when a renewal fails, because another tab may have replaced them', async () => {
    const res = await request(createApp()).post('/api/auth/refresh').set('Cookie', 'ds_refresh=already-used');
    expect(res.status).toBe(401);
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('accepts each token once and keeps one row per signed-in browser', async () => {
    const user = { id: 'u', email: 'a@example.com', name: 'A', role: 'USER', createdAt: new Date() };
    let rows = [{ id: 's0', tokenHash: sha256Hex('first'), revokedAt: null, expiresAt: new Date(Date.now() + 60 * MINUTE), user }];
    db.prisma.session = {
      findUnique: async ({ where }: any) => rows.find((r) => r.tokenHash === where.tokenHash) ?? null,
      deleteMany: async ({ where }: any) => {
        const before = rows.length;
        rows = rows.filter((r) => r.id !== where.id);
        return { count: before - rows.length };
      },
      create: async ({ data }: any) => {
        const row = { id: `s${data.tokenHash}`, revokedAt: null, user, ...data };
        rows.push(row);
        return row;
      },
    };
    const renew = (cookie: string) => request(createApp()).post('/api/auth/refresh').set('Cookie', cookie);

    const together = await Promise.all([renew('ds_refresh=first'), renew('ds_refresh=first')]);
    expect(together.map((r) => r.status).sort()).toEqual([200, 401]);
    const cookies = together.find((r) => r.status === 200)!.headers['set-cookie'] as unknown as string[];
    expect((await renew(cookies.find((c) => c.startsWith('ds_refresh='))!.split(';')[0])).status).toBe(200);
    expect((await renew('ds_refresh=first')).status).toBe(401);
    expect(rows).toHaveLength(1);
  });

  const allowedLogins = async (forwardedFor: (i: number) => string) => {
    const app = createApp();
    let allowed = 0;
    for (let i = 0; i < 45; i++) {
      const res = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', forwardedFor(i))
        .send({ email: 'a@example.com', password: 'wrong' });
      if (res.status === 401) allowed += 1;
    }
    return allowed;
  };

  it.each([
    ['https://drive.example.com', '203.0.113.200', ', 172.18.0.9'],
    ['http://drive.example.com', '203.0.113.201', ''],
  ])('limits sign-ins per visitor at %s, and not by an address the visitor made up', async (origin, visitor, innerProxy) => {
    // Each proxy adds the address it saw; the nginx connection itself is the last hop
    process.env.APP_ORIGIN = origin;
    resetEnvCache();
    expect(await allowedLogins((i) => `203.0.113.${i}${innerProxy}`)).toBe(45);
    expect(await allowedLogins((i) => `198.51.100.${i}, ${visitor}${innerProxy}`)).toBe(40);
  });

  it('does not count renewals as sign-in attempts', async () => {
    const app = createApp();
    const statuses = new Set<number>();
    for (let i = 0; i < 45; i++) statuses.add((await request(app).post('/api/auth/refresh').set('X-Forwarded-For', '192.0.2.77')).status);
    expect([...statuses]).toEqual([401]);
  });
});

describe('browser', () => {
  let token: number;
  let refreshes: number;
  let store: Map<string, string>;
  let accessValid: boolean;

  // Each tab is its own copy of the client; cookies, storage and locks are shared like in a browser
  const openTab = async () => {
    vi.resetModules();
    return import('../../frontend/src/api/client.js');
  };

  beforeEach(() => {
    token = 1;
    refreshes = 0;
    accessValid = false;
    store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    let queue: Promise<unknown> = Promise.resolve();
    vi.stubGlobal('navigator', {
      locks: { request: (_name: string, work: () => Promise<unknown>) => (queue = queue.then(work, work)) },
    });
    vi.stubGlobal('fetch', async (path: string) => {
      const sent = token;
      await Promise.resolve();
      if (path !== '/api/auth/refresh') return new Response('{"user":{}}', { status: accessValid ? 200 : 401 });
      refreshes += 1;
      if (sent !== token) return new Response('{}', { status: 401 });
      token += 1;
      accessValid = true;
      return new Response('{}', { status: 200 });
    });
  });

  it('keeps both tabs signed in when they renew together', async () => {
    const [first, second] = [await openTab(), await openTab()];
    const results = await Promise.allSettled([first.api.auth.me(), second.api.auth.me()]);
    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
  });

  it('renews every 10 minutes, once for all tabs', async () => {
    vi.useFakeTimers();
    const [first, second] = [await openTab(), await openTab()];
    const tick = async (minutes: number) => {
      await vi.advanceTimersByTimeAsync(minutes * MINUTE);
      first.renewSessionIfDue();
      await vi.advanceTimersByTimeAsync(1);
      second.renewSessionIfDue();
      await vi.advanceTimersByTimeAsync(1);
      return refreshes;
    };
    expect(await tick(0)).toBe(1);
    expect(await tick(9)).toBe(1);
    expect(await tick(1)).toBe(2);
  });

  it('renews an expired sign-in on the Settings page too', async () => {
    const { api } = await openTab();
    await expect(api.settings.get()).resolves.toBeDefined();
  });
});
