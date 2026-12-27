import { Router } from 'express';
import { z } from 'zod';
import { getEnv, OAUTH_STATE_COOKIE_NAME, REFRESH_COOKIE_NAME } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { verifyRecaptchaToken } from '../lib/recaptcha.js';
import {
  clearAuthCookies,
  clearOAuthStateCookie,
  setAuthCookies,
  setOAuthStateCookie,
} from '../lib/tokens.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import { authRateLimiter } from '../middleware/rateLimit.js';
import {
  createSessionTokens,
  handleGoogleOAuthCallback,
  loginWithPassword,
  registerUser,
  revokeRefreshToken,
  rotateRefreshToken,
  serializeUser,
  startGoogleOAuth,
} from '../services/auth.service.js';
import { getPublicAuthConfig, getRecaptchaConfig } from '../services/settings.service.js';

export const authRouter = Router();

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  email: z.string().trim().email('Enter a valid email address').max(191),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  recaptchaToken: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(191),
  password: z.string().min(1, 'Enter your password').max(128),
  recaptchaToken: z.string().optional(),
});

authRouter.get('/config', async (_req, res) => {
  const config = await getPublicAuthConfig();
  res.json(config);
});

authRouter.post('/register', authRateLimiter, async (req, res) => {
  const parsed = registerSchema.parse(req.body);
  const recaptcha = await getRecaptchaConfig();
  if (recaptcha.enabled) {
    await verifyRecaptchaToken(parsed.recaptchaToken, recaptcha.secretKey, req.ip);
  }

  const user = await registerUser({
    name: parsed.name,
    email: parsed.email,
    password: parsed.password,
  });
  const tokens = await createSessionTokens(user, req.headers['user-agent']);
  setAuthCookies(res, tokens.accessToken, tokens.refreshToken);

  res.status(201).json({ user: serializeUser(user) });
});

authRouter.post('/login', authRateLimiter, async (req, res) => {
  const parsed = loginSchema.parse(req.body);
  const recaptcha = await getRecaptchaConfig();
  if (recaptcha.enabled) {
    await verifyRecaptchaToken(parsed.recaptchaToken, recaptcha.secretKey, req.ip);
  }

  const user = await loginWithPassword(parsed.email, parsed.password);
  const tokens = await createSessionTokens(user, req.headers['user-agent']);
  setAuthCookies(res, tokens.accessToken, tokens.refreshToken);

  res.json({ user: serializeUser(user) });
});

authRouter.post('/refresh', authRateLimiter, async (req, res) => {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME];
  if (typeof rawToken !== 'string' || rawToken.length === 0) {
    clearAuthCookies(res);
    throw new AppError(401, 'Please sign in to continue.', 'NO_REFRESH_TOKEN');
  }

  try {
    const rotated = await rotateRefreshToken(rawToken, req.headers['user-agent']);
    setAuthCookies(res, rotated.accessToken, rotated.refreshToken);
    res.json({ user: serializeUser(rotated.user) });
  } catch (err) {
    clearAuthCookies(res);
    throw err;
  }
});

authRouter.post('/logout', async (req, res) => {
  const rawToken = req.cookies?.[REFRESH_COOKIE_NAME];
  await revokeRefreshToken(typeof rawToken === 'string' ? rawToken : undefined);
  clearAuthCookies(res);
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user) {
    clearAuthCookies(res);
    throw new AppError(401, 'User not found.', 'USER_NOT_FOUND');
  }
  res.json({ user: serializeUser(user) });
});

authRouter.get('/google', authRateLimiter, async (req, res) => {
  const returnTo = typeof req.query.returnTo === 'string' ? req.query.returnTo : '/';
  const { url, state } = await startGoogleOAuth({ mode: 'LOGIN', returnTo });
  setOAuthStateCookie(res, state);
  res.redirect(url);
});

authRouter.get('/google/connect', authRateLimiter, requireAuth, async (req, res) => {
  const returnTo = typeof req.query.returnTo === 'string' ? req.query.returnTo : '/accounts';
  const { url, state } = await startGoogleOAuth({
    mode: 'CONNECT',
    userId: req.user!.id,
    returnTo,
  });
  setOAuthStateCookie(res, state);
  res.json({ url });
});

authRouter.get('/google/callback', optionalAuth, async (req, res) => {
  const frontendUrl = getEnv().FRONTEND_URL.replace(/\/$/, '');
  const oauthError = typeof req.query.error === 'string' ? req.query.error : null;

  if (oauthError) {
    res.redirect(`${frontendUrl}/?authError=${encodeURIComponent('Google sign-in was canceled.')}`);
    return;
  }

  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';

  if (!code || !state) {
    res.redirect(`${frontendUrl}/?authError=${encodeURIComponent('Missing Google sign-in parameters.')}`);
    return;
  }

  if (req.cookies?.[OAUTH_STATE_COOKIE_NAME] !== state) {
    res.redirect(
      `${frontendUrl}/?authError=${encodeURIComponent('This Google link was started in another browser or tab. Please try again.')}`
    );
    return;
  }
  clearOAuthStateCookie(res);

  try {
    const result = await handleGoogleOAuthCallback({
      code,
      state,
      sessionUserId: req.user?.id,
    });

    if (result.mode === 'LOGIN') {
      const tokens = await createSessionTokens(result.user, req.headers['user-agent']);
      setAuthCookies(res, tokens.accessToken, tokens.refreshToken);
      res.redirect(`${frontendUrl}${result.returnTo}`);
      return;
    }

    const separator = result.returnTo.includes('?') ? '&' : '?';
    res.redirect(`${frontendUrl}${result.returnTo}${separator}connected=1`);
  } catch (err) {
    const message = err instanceof AppError ? err.message : 'Could not complete Google sign-in.';
    res.redirect(`${frontendUrl}/?authError=${encodeURIComponent(message)}`);
  }
});
