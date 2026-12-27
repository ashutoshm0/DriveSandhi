import { beforeAll, describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  generatePkcePair,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from '../src/lib/crypto.js';
import { resetEnvCache } from '../src/config/env.js';

beforeAll(() => {
  process.env.DATABASE_URL = 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET = 'a'.repeat(64);
  process.env.ENCRYPTION_KEY = 'b'.repeat(64);
  process.env.APP_ORIGIN = 'http://localhost:5173';
  process.env.FRONTEND_URL = 'http://localhost:5173';
  resetEnvCache();
});

describe('crypto helpers', () => {
  it('encrypts and decrypts secrets with AES-256-GCM using random IVs', () => {
    const first = encryptSecret('google-client-secret-123');
    const second = encryptSecret('google-client-secret-123');
    expect(first).not.toBe(second);
    expect(first.startsWith('v1:')).toBe(true);
    expect(decryptSecret(first)).toBe('google-client-secret-123');
    expect(decryptSecret(second)).toBe('google-client-secret-123');
  });

  it('rejects tampered ciphertexts', () => {
    const encrypted = encryptSecret('sensitive-refresh-token');
    const parts = encrypted.split(':');
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith('00') ? 'ff' : '00');
    expect(() => decryptSecret(parts.join(':'))).toThrow();
  });

  it('hashes and verifies passwords with scrypt', async () => {
    const hash = await hashPassword('StrongPassword123!');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('StrongPassword123!', hash)).toBe(true);
    expect(await verifyPassword('WrongPassword!', hash)).toBe(false);
  });

  it('generates valid PKCE pairs and deterministic SHA-256 hex digests', () => {
    const { codeVerifier, codeChallenge } = generatePkcePair();
    expect(codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(codeChallenge).not.toBe(codeVerifier);
    expect(sha256Hex('abc')).toBe(sha256Hex('abc'));
    expect(sha256Hex('abc')).toHaveLength(64);
  });
});
