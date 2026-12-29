import jwt from 'jsonwebtoken';
import type { CookieOptions, Response } from 'express';
import {
  ACCESS_COOKIE_NAME,
  ACCESS_TOKEN_TTL_SECONDS,
  OAUTH_STATE_COOKIE_NAME,
  OAUTH_STATE_TTL_MS,
  REFRESH_COOKIE_NAME,
  REFRESH_TOKEN_TTL_MS,
  SETUP_COOKIE_NAME,
  getEnv,
} from '../config/env.js';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: 'USER' | 'ADMIN';
  sid: string;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, getEnv().JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: ACCESS_TOKEN_TTL_SECONDS,
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, getEnv().JWT_SECRET, { algorithms: ['HS256'] });
  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    typeof decoded.sub !== 'string' ||
    typeof decoded.email !== 'string' ||
    (decoded.role !== 'USER' && decoded.role !== 'ADMIN') ||
    typeof decoded.sid !== 'string'
  ) {
    throw new Error('Invalid access token claims');
  }
  return {
    sub: decoded.sub,
    email: decoded.email,
    role: decoded.role,
    sid: decoded.sid,
  };
}

function baseCookieOptions(): CookieOptions {
  const env = getEnv();
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.COOKIE_SECURE ?? env.APP_ORIGIN.startsWith('https://'),
    path: '/',
  };
}

export function setAuthCookies(res: Response, accessToken: string, refreshToken: string): void {
  const opts = baseCookieOptions();
  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    ...opts,
    maxAge: ACCESS_TOKEN_TTL_SECONDS * 1000,
  });
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...opts,
    maxAge: REFRESH_TOKEN_TTL_MS,
    path: '/api/auth',
  });
}

// Ties the Google round trip to the browser that started it
export function setOAuthStateCookie(res: Response, state: string): void {
  res.cookie(OAUTH_STATE_COOKIE_NAME, state, {
    ...baseCookieOptions(),
    maxAge: OAUTH_STATE_TTL_MS,
    path: '/api/auth/google',
  });
}

export function clearOAuthStateCookie(res: Response): void {
  res.clearCookie(OAUTH_STATE_COOKIE_NAME, { ...baseCookieOptions(), path: '/api/auth/google' });
}

export function setSetupCookie(res: Response, code: string): void {
  res.cookie(SETUP_COOKIE_NAME, code, {
    ...baseCookieOptions(),
    maxAge: 24 * 60 * 60 * 1000,
    path: '/api',
  });
}

export function clearAuthCookies(res: Response): void {
  const opts = baseCookieOptions();
  res.clearCookie(ACCESS_COOKIE_NAME, opts);
  res.clearCookie(REFRESH_COOKIE_NAME, { ...opts, path: '/api/auth' });
}
