import { google, type drive_v3 } from 'googleapis';
import type { ConnectedAccount } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import { AppError, escapeDriveQueryString } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { getEnv, GOOGLE_DRIVE_SCOPE, GOOGLE_DRIVE_SCOPES } from '../config/env.js';
import { getGoogleOAuthConfig } from './settings.service.js';

export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture: string | null;
}

export interface DriveQuota {
  limit: bigint | null;
  used: bigint;
  free: bigint | null;
}

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: bigint;
  parents: string[];
  webViewLink: string | null;
  thumbnailLink: string | null;
  modifiedTime: Date | null;
  trashed: boolean;
  isGoogleWorkspace: boolean;
}

const GOOGLE_WORKSPACE_EXPORT_MAP: Record<string, { mimeType: string; ext: string }> = {
  'application/vnd.google-apps.document': { mimeType: 'application/pdf', ext: '.pdf' },
  'application/vnd.google-apps.spreadsheet': { mimeType: 'application/pdf', ext: '.pdf' },
  'application/vnd.google-apps.presentation': { mimeType: 'application/pdf', ext: '.pdf' },
  'application/vnd.google-apps.drawing': { mimeType: 'image/png', ext: '.png' },
};

const GOOGLE_WORKSPACE_DOWNLOAD_MAP: Record<string, { mimeType: string; ext: string }> = {
  'application/vnd.google-apps.document': {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ext: '.docx',
  },
  'application/vnd.google-apps.spreadsheet': {
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: '.xlsx',
  },
  'application/vnd.google-apps.presentation': {
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ext: '.pptx',
  },
  'application/vnd.google-apps.drawing': { mimeType: 'image/png', ext: '.png' },
};

export function isGoogleWorkspaceMime(mimeType: string): boolean {
  return mimeType.startsWith('application/vnd.google-apps.');
}

export async function createOAuthClient() {
  const config = await getGoogleOAuthConfig();
  if (!config) {
    throw new AppError(
      503,
      'Google OAuth is not configured yet. Add your Google Client ID and Secret in Setup.',
      'GOOGLE_OAUTH_NOT_CONFIGURED'
    );
  }
  return new google.auth.OAuth2(config.clientId, config.clientSecret, config.redirectUri);
}

export async function buildGoogleAuthUrl(state: string, codeChallenge: string): Promise<string> {
  const client = await createOAuthClient();
  return client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: true,
    scope: GOOGLE_DRIVE_SCOPES,
    state,
    code_challenge: codeChallenge,
    // @ts-expect-error google-auth-library accepts 'S256' string literal
    code_challenge_method: 'S256',
  });
}

export async function exchangeCodeForTokens(code: string, codeVerifier: string) {
  const client = await createOAuthClient();
  const { tokens } = await client.getToken({ code, codeVerifier });
  // Google lets people untick Drive access on its consent screen
  if (!tokens.scope?.split(' ').includes(GOOGLE_DRIVE_SCOPE)) {
    throw new AppError(
      403,
      'Google Drive access was not allowed. Please try again and tick the Google Drive box.',
      'DRIVE_ACCESS_NOT_GRANTED'
    );
  }
  client.setCredentials(tokens);

  const oauth2 = google.oauth2({ version: 'v2', auth: client });
  const { data } = await oauth2.userinfo.get();
  if (!data.id || !data.email) {
    throw new AppError(400, 'Google did not return an account email.', 'GOOGLE_PROFILE_INCOMPLETE');
  }

  const profile: GoogleProfile = {
    sub: data.id,
    email: data.email.toLowerCase(),
    emailVerified: Boolean(data.verified_email),
    name: data.name || data.email.split('@')[0] || 'Google User',
    picture: data.picture ?? null,
  };

  return { tokens, profile };
}

function isInvalidGrantError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return msg.includes('invalid_grant') || msg.includes('token has been expired or revoked');
}

export async function getValidAccessToken(account: ConnectedAccount): Promise<string> {
  const now = Date.now();
  const bufferMs = 2 * 60 * 1000;

  if (
    account.accessTokenEncrypted &&
    account.tokenExpiresAt &&
    account.tokenExpiresAt.getTime() > now + bufferMs
  ) {
    try {
      return decryptSecret(account.accessTokenEncrypted);
    } catch {
      // Fall through to refresh
    }
  }

  if (!account.refreshTokenEncrypted) {
    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: {
        syncStatus: 'NEEDS_RECONNECT',
        syncError: 'Missing refresh token. Please reconnect this Google Drive account.',
      },
    });
    throw new AppError(
      401,
      `Please reconnect ${account.email} to continue.`,
      'DRIVE_NEEDS_RECONNECT'
    );
  }

  let refreshToken: string;
  try {
    refreshToken = decryptSecret(account.refreshTokenEncrypted);
  } catch {
    throw new AppError(
      500,
      'Could not decrypt Drive credentials. Check ENCRYPTION_KEY.',
      'DECRYPT_ERROR'
    );
  }

  const client = await createOAuthClient();
  client.setCredentials({ refresh_token: refreshToken });

  try {
    const { credentials } = await client.refreshAccessToken();
    if (!credentials.access_token) {
      throw new Error('Google returned no access token on refresh');
    }

    const expiresAt = credentials.expiry_date
      ? new Date(credentials.expiry_date)
      : new Date(now + 55 * 60 * 1000);

    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: {
        accessTokenEncrypted: encryptSecret(credentials.access_token),
        ...(credentials.refresh_token
          ? { refreshTokenEncrypted: encryptSecret(credentials.refresh_token) }
          : {}),
        tokenExpiresAt: expiresAt,
        syncStatus: 'ACTIVE',
        syncError: null,
      },
    });
    // Callers reuse this object across many requests; without this each one would refresh again
    account.accessTokenEncrypted = encryptSecret(credentials.access_token);
    account.tokenExpiresAt = expiresAt;

    return credentials.access_token;
  } catch (err) {
    logger.warn('Failed to refresh Google Drive access token', {
      accountId: account.id,
      email: account.email,
      error: err instanceof Error ? err.message : String(err),
    });

    if (isInvalidGrantError(err)) {
      await prisma.connectedAccount.update({
        where: { id: account.id },
        data: {
          syncStatus: 'NEEDS_RECONNECT',
          syncError: 'Access expired or was revoked in Google. Please reconnect.',
        },
      });
      throw new AppError(
        401,
        `Google access for ${account.email} expired. Please reconnect it.`,
        'DRIVE_NEEDS_RECONNECT'
      );
    }

    throw new AppError(
      502,
      `Could not reach Google Drive for ${account.email}.`,
      'GOOGLE_REFRESH_FAILED'
    );
  }
}

export async function getDriveClient(account: ConnectedAccount): Promise<{
  drive: drive_v3.Drive;
  accessToken: string;
}> {
  const accessToken = await getValidAccessToken(account);
  const client = await createOAuthClient();
  client.setCredentials({ access_token: accessToken });
  return {
    drive: google.drive({ version: 'v3', auth: client }),
    accessToken,
  };
}

export async function fetchDriveQuota(account: ConnectedAccount): Promise<DriveQuota> {
  const { drive } = await getDriveClient(account);
  const res = await drive.about.get({ fields: 'storageQuota' });
  const quota = res.data.storageQuota;

  const used = quota?.usage ? BigInt(quota.usage) : BigInt(0);
  const limit = quota?.limit ? BigInt(quota.limit) : null;
  const free = limit !== null ? (limit > used ? limit - used : BigInt(0)) : null;

  await prisma.connectedAccount.update({
    where: { id: account.id },
    data: {
      storageLimit: limit,
      storageUsed: used,
      storageFree: free,
      quotaSyncedAt: new Date(),
      syncStatus: 'ACTIVE',
      syncError: null,
    },
  });

  return { limit, used, free };
}

export function isGoogleNotFound(err: unknown): boolean {
  const { code, status } = (err ?? {}) as { code?: number; status?: number };
  return (code ?? status) === 404;
}

// shortcut: shared within this process only, use a row lock when running more than one backend instance
const rootFolderChecks = new Map<string, Promise<string>>();

// Uploads starting together share one check, so they cannot each create a main folder
export function ensureRootDriveFolder(account: ConnectedAccount): Promise<string> {
  let check = rootFolderChecks.get(account.id);
  if (!check) {
    check = findOrCreateRootFolder(account).finally(() => rootFolderChecks.delete(account.id));
    rootFolderChecks.set(account.id, check);
  }
  return check;
}

async function findOrCreateRootFolder(account: ConnectedAccount): Promise<string> {
  const { drive } = await getDriveClient(account);
  const folderName = getEnv().DRIVE_ROOT_FOLDER_NAME;

  if (account.driveFolderId) {
    try {
      const existing = await drive.files.get({
        fileId: account.driveFolderId,
        fields: 'id,name,mimeType,trashed',
      });
      if (
        existing.data.id &&
        !existing.data.trashed &&
        existing.data.mimeType === 'application/vnd.google-apps.folder'
      ) {
        return existing.data.id;
      }
    } catch (err) {
      // Only a missing folder may be replaced: Sync drops every file that is not in the current one
      if (!isGoogleNotFound(err)) {
        throw new AppError(
          502,
          `Could not reach Google Drive for ${account.email}. Please try again.`,
          'DRIVE_FOLDER_CHECK_FAILED'
        );
      }
    }
  }

  // Our copy of the account may be older than a folder that another upload just made
  const latest = await prisma.connectedAccount.findUnique({
    where: { id: account.id },
    select: { driveFolderId: true },
  });
  if (latest?.driveFolderId && latest.driveFolderId !== account.driveFolderId) {
    return latest.driveFolderId;
  }

  const escaped = escapeDriveQueryString(folderName);
  const search = await drive.files.list({
    q: `name = '${escaped}' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false`,
    fields: 'files(id,name)',
    pageSize: 5,
    spaces: 'drive',
  });

  const foundId = search.data.files?.[0]?.id;
  if (foundId) {
    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: { driveFolderId: foundId },
    });
    return foundId;
  }

  const created = await drive.files.create({
    requestBody: {
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: ['root'],
    },
    fields: 'id',
  });

  if (!created.data.id) {
    throw new AppError(502, `Could not create the ${folderName} folder in Google Drive.`, 'DRIVE_FOLDER_CREATE_FAILED');
  }

  await prisma.connectedAccount.update({
    where: { id: account.id },
    data: { driveFolderId: created.data.id },
  });

  return created.data.id;
}

export async function initiateResumableUpload(params: {
  account: ConnectedAccount;
  driveFolderId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: bigint;
  origin: string;
}): Promise<string> {
  const accessToken = await getValidAccessToken(params.account);
  const url =
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size,parents,webViewLink,thumbnailLink,modifiedTime';

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': params.mimeType,
      'X-Upload-Content-Length': params.sizeBytes.toString(),
      // Forwarding the browser Origin is required so Google attaches CORS headers to the upload session URI
      Origin: params.origin,
    },
    body: JSON.stringify({
      name: params.fileName,
      mimeType: params.mimeType,
      parents: [params.driveFolderId],
    }),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    logger.warn('Failed to initiate Google resumable upload', {
      accountId: params.account.id,
      status: response.status,
      body: bodyText.slice(0, 300),
    });
    throw new AppError(
      502,
      'Google Drive rejected the upload session. Please try again.',
      'DRIVE_UPLOAD_INIT_FAILED'
    );
  }

  const sessionUri = response.headers.get('location');
  if (!sessionUri || !sessionUri.startsWith('https://www.googleapis.com/')) {
    throw new AppError(502, 'Google Drive did not return a valid upload session URL.', 'DRIVE_NO_SESSION_URI');
  }
  return sessionUri;
}

export async function fetchDriveFileMeta(
  account: ConnectedAccount,
  driveFileId: string
): Promise<DriveFileMeta> {
  const { drive } = await getDriveClient(account);
  const res = await drive.files.get({
    fileId: driveFileId,
    fields: 'id,name,mimeType,size,parents,webViewLink,thumbnailLink,modifiedTime,trashed',
  });
  const f = res.data;
  if (!f.id || !f.name || !f.mimeType) {
    throw new AppError(404, 'File was not found in Google Drive.', 'DRIVE_FILE_NOT_FOUND');
  }
  return {
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    sizeBytes: f.size ? BigInt(f.size) : BigInt(0),
    parents: f.parents ?? [],
    webViewLink: f.webViewLink ?? null,
    thumbnailLink: f.thumbnailLink ?? null,
    modifiedTime: f.modifiedTime ? new Date(f.modifiedTime) : null,
    trashed: Boolean(f.trashed),
    isGoogleWorkspace: isGoogleWorkspaceMime(f.mimeType),
  };
}

export async function listDriveFolderChildren(
  account: ConnectedAccount,
  parentDriveFolderId: string
): Promise<DriveFileMeta[]> {
  const { drive } = await getDriveClient(account);
  const results: DriveFileMeta[] = [];
  let pageToken: string | undefined;

  do {
    const res = await drive.files.list({
      q: `'${escapeDriveQueryString(parentDriveFolderId)}' in parents and trashed = false`,
      fields:
        'nextPageToken,files(id,name,mimeType,size,parents,webViewLink,thumbnailLink,modifiedTime,trashed)',
      pageSize: 100,
      pageToken,
      spaces: 'drive',
    });

    for (const f of res.data.files ?? []) {
      if (!f.id || !f.name || !f.mimeType) continue;
      results.push({
        id: f.id,
        name: f.name,
        mimeType: f.mimeType,
        sizeBytes: f.size ? BigInt(f.size) : BigInt(0),
        parents: f.parents ?? [],
        webViewLink: f.webViewLink ?? null,
        thumbnailLink: f.thumbnailLink ?? null,
        modifiedTime: f.modifiedTime ? new Date(f.modifiedTime) : null,
        trashed: Boolean(f.trashed),
        isGoogleWorkspace: isGoogleWorkspaceMime(f.mimeType),
      });
    }

    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);

  return results;
}

export async function renameDriveFile(
  account: ConnectedAccount,
  driveFileId: string,
  newName: string
): Promise<void> {
  const { drive } = await getDriveClient(account);
  await drive.files.update({
    fileId: driveFileId,
    requestBody: { name: newName },
    fields: 'id,name',
  });
}

export async function deleteDriveFile(
  account: ConnectedAccount,
  driveFileId: string,
  permanent = false
): Promise<void> {
  const { drive } = await getDriveClient(account);
  if (permanent) {
    await drive.files.delete({ fileId: driveFileId });
  } else {
    await drive.files.update({
      fileId: driveFileId,
      requestBody: { trashed: true },
      fields: 'id,trashed',
    });
  }
}

export async function streamDriveFileResponse(params: {
  account: ConnectedAccount;
  driveFileId: string;
  mimeType: string;
  fileName: string;
  mode: 'preview' | 'download';
  rangeHeader?: string;
}): Promise<{
  response: Response;
  contentType: string;
  fileName: string;
}> {
  const accessToken = await getValidAccessToken(params.account);
  const isWorkspace = isGoogleWorkspaceMime(params.mimeType);

  let url: string;
  let contentType = params.mimeType;
  let fileName = params.fileName;
  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };

  if (isWorkspace) {
    const map = params.mode === 'preview' ? GOOGLE_WORKSPACE_EXPORT_MAP : GOOGLE_WORKSPACE_DOWNLOAD_MAP;
    const exportTarget = map[params.mimeType] ?? { mimeType: 'application/pdf', ext: '.pdf' };
    url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      params.driveFileId
    )}/export?mimeType=${encodeURIComponent(exportTarget.mimeType)}`;
    contentType = exportTarget.mimeType;
    if (!fileName.toLowerCase().endsWith(exportTarget.ext)) {
      fileName = `${fileName}${exportTarget.ext}`;
    }
  } else {
    url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
      params.driveFileId
    )}?alt=media`;
    if (params.rangeHeader && params.mode === 'preview') {
      headers.Range = params.rangeHeader;
    }
  }

  const upstream = await fetch(url, { headers });
  if (!upstream.ok && upstream.status !== 206) {
    throw new AppError(
      upstream.status === 404 ? 404 : 502,
      upstream.status === 404
        ? 'This file is no longer available in Google Drive. Try clicking Sync.'
        : 'Could not read this file from Google Drive.',
      'DRIVE_STREAM_FAILED'
    );
  }

  return {
    response: upstream,
    contentType: upstream.headers.get('content-type') || contentType,
    fileName,
  };
}
