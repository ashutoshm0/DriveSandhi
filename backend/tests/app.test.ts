import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';

let app: ReturnType<typeof createApp>;

beforeAll(() => {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET = 'c'.repeat(64);
  process.env.ENCRYPTION_KEY = 'd'.repeat(64);
  process.env.APP_ORIGIN = 'http://localhost:5173';
  process.env.FRONTEND_URL = 'http://localhost:5173';
  resetEnvCache();
  app = createApp();
});

describe('Express app security & routing baseline', () => {
  it('returns healthy status from GET /api/health', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', service: 'drivesandhi-api' });
  });

  it('blocks unauthenticated access to protected endpoints', async () => {
    const summaryRes = await request(app).get('/api/storage/summary');
    expect(summaryRes.status).toBe(401);

    const filesRes = await request(app).get('/api/files');
    expect(filesRes.status).toBe(401);

    const uploadRes = await request(app)
      .post('/api/uploads/init')
      .send({ fileName: 'test.txt', sizeBytes: 10 });
    expect(uploadRes.status).toBe(401);
  });

  it('rejects cross-origin mutating requests via CSRF origin check', async () => {
    const res = await request(app)
      .post('/api/auth/logout')
      .set('Origin', 'https://attacker.example');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CSRF_ORIGIN_MISMATCH');
  });

  it('returns 404 JSON for unknown routes', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });
});
