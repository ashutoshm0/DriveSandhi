import type { User } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import {
  decryptSecret,
  encryptSecret,
  generatePkcePair,
  hashPassword,
  randomToken,
  sha256Hex,
  verifyPassword,
} from '../lib/crypto.js';
import { AppError, sanitizeReturnTo } from '../lib/errors.js';
import { assertSetupCode } from '../lib/setupCode.js';
import { signAccessToken } from '../lib/tokens.js';
import {
  ACCOUNT_COLORS_COUNT,
  OAUTH_STATE_TTL_MS,
  REFRESH_TOKEN_TTL_MS,
} from '../config/env.js';
import {
  buildGoogleAuthUrl,
  ensureRootDriveFolder,
  exchangeCodeForTokens,
  fetchDriveQuota,
} from './google-drive.service.js';
import { logger } from '../lib/logger.js';

export interface SafeUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  role: 'USER' | 'ADMIN';
  hasPassword: boolean;
  createdAt: string;
}

export function serializeUser(user: User): SafeUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    avatarUrl: user.avatarUrl,
    role: user.role,
    hasPassword: Boolean(user.passwordHash),
    createdAt: user.createdAt.toISOString(),
  };
}

export async function createSessionTokens(user: User, userAgent?: string) {
  const rawRefreshToken = randomToken(48);
  const tokenHash = sha256Hex(rawRefreshToken);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

  const session = await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash,
      userAgent: userAgent?.slice(0, 255) ?? null,
      expiresAt,
    },
  });

  const accessToken = signAccessToken({
    sub: user.id,
    email: user.email,
    role: user.role,
    sid: session.id,
  });

  return { accessToken, refreshToken: rawRefreshToken, session };
}

export async function rotateRefreshToken(rawRefreshToken: string, userAgent?: string) {
  const tokenHash = sha256Hex(rawRefreshToken);
  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
    throw new AppError(401, 'Your session has expired. Please sign in again.', 'SESSION_INVALID');
  }

  // Remove the old token atomically so replay fails, and so renewals do not pile up rows
  const removed = await prisma.session.deleteMany({ where: { id: session.id, revokedAt: null } });
  if (removed.count === 0) {
    throw new AppError(401, 'Your session has expired. Please sign in again.', 'SESSION_REUSED');
  }

  const next = await createSessionTokens(session.user, userAgent);
  return { user: session.user, ...next };
}

export async function revokeRefreshToken(rawRefreshToken: string | undefined): Promise<void> {
  if (!rawRefreshToken) return;
  const tokenHash = sha256Hex(rawRefreshToken);
  await prisma.session.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function registerUser(input: {
  email: string;
  password: string;
  name: string;
  setupCode?: string;
}): Promise<User> {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw new AppError(409, 'An account with this email already exists.', 'EMAIL_IN_USE');
  }

  const userCount = await prisma.user.count();
  if (userCount === 0) assertSetupCode(input.setupCode);
  const passwordHash = await hashPassword(input.password);

  return prisma.user.create({
    data: {
      email,
      passwordHash,
      name: input.name.trim(),
      role: userCount === 0 ? 'ADMIN' : 'USER',
    },
  });
}

export async function loginWithPassword(emailRaw: string, password: string): Promise<User> {
  const email = emailRaw.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.passwordHash) {
    throw new AppError(401, 'Incorrect email or password.', 'INVALID_CREDENTIALS');
  }
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) {
    throw new AppError(401, 'Incorrect email or password.', 'INVALID_CREDENTIALS');
  }
  return user;
}

export async function startGoogleOAuth(params: {
  mode: 'LOGIN' | 'CONNECT';
  userId?: string;
  returnTo?: string;
}): Promise<{ url: string; state: string }> {
  const state = randomToken(32);
  const { codeVerifier, codeChallenge } = generatePkcePair();

  await prisma.oAuthState.create({
    data: {
      stateHash: sha256Hex(state),
      codeVerifierEncrypted: encryptSecret(codeVerifier),
      mode: params.mode,
      userId: params.mode === 'CONNECT' ? params.userId ?? null : null,
      returnTo: sanitizeReturnTo(params.returnTo, params.mode === 'CONNECT' ? '/accounts' : '/'),
      expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS),
    },
  });

  // Periodically prune expired states opportunistically
  await prisma.oAuthState
    .deleteMany({ where: { expiresAt: { lt: new Date() } } })
    .catch(() => {});

  return { url: await buildGoogleAuthUrl(state, codeChallenge), state };
}

async function upsertConnectedDriveAccount(params: {
  userId: string;
  googleSub: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
  accessToken: string | null | undefined;
  refreshToken: string | null | undefined;
  expiryDate: number | null | undefined;
}) {
  const existing = await prisma.connectedAccount.findUnique({
    where: {
      userId_googleSub: {
        userId: params.userId,
        googleSub: params.googleSub,
      },
    },
  });

  const tokenExpiresAt = params.expiryDate
    ? new Date(params.expiryDate)
    : params.accessToken
      ? new Date(Date.now() + 55 * 60 * 1000)
      : null;

  let account;
  if (existing) {
    account = await prisma.connectedAccount.update({
      where: { id: existing.id },
      data: {
        email: params.email,
        displayName: params.displayName,
        avatarUrl: params.avatarUrl,
        ...(params.accessToken ? { accessTokenEncrypted: encryptSecret(params.accessToken) } : {}),
        ...(params.refreshToken ? { refreshTokenEncrypted: encryptSecret(params.refreshToken) } : {}),
        ...(tokenExpiresAt ? { tokenExpiresAt } : {}),
        syncStatus: 'ACTIVE',
        syncError: null,
      },
    });
  } else {
    const count = await prisma.connectedAccount.count({ where: { userId: params.userId } });
    account = await prisma.connectedAccount.create({
      data: {
        userId: params.userId,
        googleSub: params.googleSub,
        email: params.email,
        displayName: params.displayName,
        avatarUrl: params.avatarUrl,
        accessTokenEncrypted: params.accessToken ? encryptSecret(params.accessToken) : null,
        refreshTokenEncrypted: params.refreshToken ? encryptSecret(params.refreshToken) : null,
        tokenExpiresAt,
        colorIndex: count % ACCOUNT_COLORS_COUNT,
        syncStatus: 'ACTIVE',
      },
    });
  }

  try {
    await ensureRootDriveFolder(account);
    await fetchDriveQuota(account);
  } catch (err) {
    logger.warn('Post-connect Drive initialization warning', {
      accountId: account.id,
      email: account.email,
      error: err instanceof Error ? err.message : String(err),
    });
    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: {
        syncStatus: 'ERROR',
        syncError: 'Could not read this Drive yet. Press Sync to try again.',
      },
    });
  }

  return account;
}

export async function handleGoogleOAuthCallback(params: {
  code: string;
  state: string;
  sessionUserId?: string;
  setupCode?: string;
}): Promise<{
  mode: 'LOGIN' | 'CONNECT';
  user: User;
  returnTo: string;
}> {
  const stateHash = sha256Hex(params.state);
  const stateRecord = await prisma.oAuthState.findUnique({ where: { stateHash } });

  if (!stateRecord || stateRecord.usedAt || stateRecord.expiresAt.getTime() <= Date.now()) {
    throw new AppError(400, 'Sign-in link expired or already used. Please try again.', 'OAUTH_STATE_INVALID');
  }

  // Mark state consumed atomically to prevent replay attacks
  const consumed = await prisma.oAuthState.updateMany({
    where: { id: stateRecord.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (consumed.count === 0) {
    throw new AppError(400, 'Sign-in link was already used. Please try again.', 'OAUTH_STATE_REUSED');
  }

  const codeVerifier = decryptSecret(stateRecord.codeVerifierEncrypted);
  const { tokens, profile } = await exchangeCodeForTokens(params.code, codeVerifier);

  if (stateRecord.mode === 'CONNECT') {
    if (!stateRecord.userId) {
      throw new AppError(400, 'Missing account owner for Drive connection.', 'OAUTH_CONNECT_NO_USER');
    }
    if (params.sessionUserId && params.sessionUserId !== stateRecord.userId) {
      throw new AppError(403, 'Session mismatch while connecting Google Drive.', 'OAUTH_USER_MISMATCH');
    }
    const user = await prisma.user.findUnique({ where: { id: stateRecord.userId } });
    if (!user) {
      throw new AppError(404, 'User account not found.', 'USER_NOT_FOUND');
    }

    await upsertConnectedDriveAccount({
      userId: user.id,
      googleSub: profile.sub,
      email: profile.email,
      displayName: profile.name,
      avatarUrl: profile.picture,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      expiryDate: tokens.expiry_date,
    });

    return {
      mode: 'CONNECT',
      user,
      returnTo: sanitizeReturnTo(stateRecord.returnTo, '/accounts'),
    };
  }

  // LOGIN mode: find or create user AND automatically connect their first Google Drive
  let user = await prisma.user.findUnique({ where: { googleSub: profile.sub } });

  if (user) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        avatarUrl: user.avatarUrl ?? profile.picture,
      },
    });
  } else {
    // Never join accounts by email: password sign-up does not prove who owns the address
    if (await prisma.user.findUnique({ where: { email: profile.email } })) {
      throw new AppError(
        409,
        'An account with this email already exists. Sign in with your password, then connect Google Drive from Accounts.',
        'EMAIL_IN_USE'
      );
    }
    const userCount = await prisma.user.count();
    if (userCount === 0) assertSetupCode(params.setupCode);
    user = await prisma.user.create({
      data: {
        email: profile.email,
        name: profile.name,
        avatarUrl: profile.picture,
        googleSub: profile.sub,
        role: userCount === 0 ? 'ADMIN' : 'USER',
      },
    });
  }

  await upsertConnectedDriveAccount({
    userId: user.id,
    googleSub: profile.sub,
    email: profile.email,
    displayName: profile.name,
    avatarUrl: profile.picture,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiryDate: tokens.expiry_date,
  });

  return {
    mode: 'LOGIN',
    user,
    returnTo: sanitizeReturnTo(stateRecord.returnTo, '/'),
  };
}
