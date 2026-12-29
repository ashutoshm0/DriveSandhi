import crypto from 'node:crypto';
import { getEnv } from '../config/env.js';
import { AppError } from './errors.js';

// Printed in the server log, so only someone with access to the server can create the first (admin) account.
// Derived from JWT_SECRET: it survives restarts and needs no storage.
export function getSetupCode(): string {
  return crypto
    .createHmac('sha256', getEnv().JWT_SECRET)
    .update('drivesandhi-first-run-setup')
    .digest('hex')
    .slice(0, 16);
}

export function isSetupCode(value: unknown): boolean {
  const expected = Buffer.from(getSetupCode());
  const actual = Buffer.from(typeof value === 'string' ? value : '');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function assertSetupCode(value: unknown): void {
  if (!isSetupCode(value)) {
    throw new AppError(
      403,
      'A valid setup code is needed to set up this site. You can find it in the server log.',
      'SETUP_CODE_REQUIRED'
    );
  }
}
