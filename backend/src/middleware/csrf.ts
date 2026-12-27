import type { Request, Response, NextFunction } from 'express';
import { getEnv } from '../config/env.js';
import { AppError } from '../lib/errors.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function csrfOriginCheck(req: Request, _res: Response, next: NextFunction): void {
  if (!MUTATING_METHODS.has(req.method)) {
    next();
    return;
  }
  const origin = req.headers.origin;
  if (!origin) {
    // Allow non-browser clients (e.g. curl/tests without Origin) when no cross-site Origin header is sent
    next();
    return;
  }
  const allowedOrigin = new URL(getEnv().APP_ORIGIN).origin;
  const frontendOrigin = new URL(getEnv().FRONTEND_URL).origin;
  if (origin === allowedOrigin || origin === frontendOrigin) {
    next();
    return;
  }
  next(new AppError(403, 'Cross-origin request blocked.', 'CSRF_ORIGIN_MISMATCH'));
}
