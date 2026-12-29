import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { getEnv, UPLOAD_CHUNK_SIZE_BYTES } from '../config/env.js';
import { AppError, bigIntToSafeNumber, sanitizeFileName } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import { uploadInitRateLimiter } from '../middleware/rateLimit.js';
import {
  ensureRootDriveFolder,
  fetchDriveFileMeta,
  fetchDriveQuota,
  initiateResumableUpload,
} from '../services/google-drive.service.js';
import { reserveUpload } from '../services/quota.service.js';

export const uploadRouter = Router();
uploadRouter.use(requireAuth);

const initUploadSchema = z.object({
  fileName: z.string().trim().min(1, 'File name is required').max(255),
  mimeType: z.string().trim().max(191).optional().default('application/octet-stream'),
  sizeBytes: z.number().int().min(0, 'File size must be non-negative').max(Number.MAX_SAFE_INTEGER),
  folderId: z.string().min(1).nullable().optional(),
});

const completeUploadSchema = z.object({
  driveFileId: z.string().trim().min(1, 'Missing Google Drive file ID').max(128),
});

uploadRouter.post('/init', uploadInitRateLimiter, async (req, res) => {
  const parsed = initUploadSchema.parse(req.body);
  const userId = req.user!.id;
  const safeName = sanitizeFileName(parsed.fileName);
  const mimeType = parsed.mimeType || 'application/octet-stream';
  const sizeBigInt = BigInt(parsed.sizeBytes);

  if (parsed.folderId) {
    const folder = await prisma.folder.findFirst({
      where: { id: parsed.folderId, userId },
      select: { id: true },
    });
    if (!folder) {
      throw new AppError(404, 'Target folder not found.', 'FOLDER_NOT_FOUND');
    }
  }

  const { account: chosenAccount, session } = await reserveUpload(userId, {
    folderId: parsed.folderId ?? null,
    fileName: safeName,
    mimeType,
    sizeBytes: sizeBigInt,
  });

  const origin =
    (typeof req.headers.origin === 'string' && req.headers.origin) || getEnv().APP_ORIGIN;

  let sessionUri: string;
  try {
    sessionUri = await initiateResumableUpload({
      account: chosenAccount,
      driveFolderId: await ensureRootDriveFolder(chosenAccount),
      fileName: safeName,
      mimeType,
      sizeBytes: sizeBigInt,
      origin,
    });
    await prisma.uploadSession.update({ where: { id: session.id }, data: { driveSessionUri: sessionUri } });
  } catch (err) {
    // Release the reserved space
    await prisma.uploadSession.update({ where: { id: session.id }, data: { status: 'CANCELED' } });
    throw err;
  }

  res.status(201).json({
    uploadId: session.id,
    sessionUri,
    chunkSize: UPLOAD_CHUNK_SIZE_BYTES,
    account: {
      id: chosenAccount.id,
      email: chosenAccount.email,
      displayName: chosenAccount.displayName,
      colorIndex: chosenAccount.colorIndex,
    },
  });
});

uploadRouter.post('/:uploadId/complete', async (req, res) => {
  const parsed = completeUploadSchema.parse(req.body);
  const userId = req.user!.id;

  const session = await prisma.uploadSession.findFirst({
    where: { id: req.params.uploadId, userId },
    include: { connectedAccount: true },
  });
  if (!session) {
    throw new AppError(404, 'Upload session not found.', 'UPLOAD_SESSION_NOT_FOUND');
  }
  if (session.status === 'COMPLETED' && session.driveFileId) {
    const existing = await prisma.fileItem.findUnique({
      where: {
        connectedAccountId_driveFileId: {
          connectedAccountId: session.connectedAccountId,
          driveFileId: session.driveFileId,
        },
      },
    });
    if (existing) {
      res.json({
        file: {
          id: existing.id,
          name: existing.name,
          mimeType: existing.mimeType,
          sizeBytes: bigIntToSafeNumber(existing.sizeBytes) ?? 0,
          folderId: existing.folderId,
          accountId: existing.connectedAccountId,
          driveFileId: existing.driveFileId,
          webViewLink: existing.webViewLink,
          thumbnailLink: existing.thumbnailLink,
          isGoogleWorkspace: existing.isGoogleWorkspace,
          createdAt: existing.createdAt.toISOString(),
          updatedAt: existing.updatedAt.toISOString(),
        },
      });
      return;
    }
  }
  if (session.status !== 'PENDING') {
    throw new AppError(409, 'This upload session is no longer active.', 'UPLOAD_SESSION_CLOSED');
  }

  // Verify authoritative file metadata directly from Google Drive API
  const meta = await fetchDriveFileMeta(session.connectedAccount, parsed.driveFileId);
  if (meta.trashed) {
    throw new AppError(400, 'Uploaded file appears to be trashed in Google Drive.', 'DRIVE_FILE_TRASHED');
  }

  if (
    session.connectedAccount.driveFolderId &&
    !meta.parents.includes(session.connectedAccount.driveFolderId)
  ) {
    throw new AppError(
      403,
      `Uploaded file must live inside the ${getEnv().DRIVE_ROOT_FOLDER_NAME} folder.`,
      'INVALID_DRIVE_PARENT'
    );
  }

  const savedFile = await prisma.$transaction(async (tx) => {
    // Same lock as reserveUpload: files finishing together would otherwise deadlock on the account row
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;

    const file = await tx.fileItem.upsert({
      where: {
        connectedAccountId_driveFileId: {
          connectedAccountId: session.connectedAccountId,
          driveFileId: meta.id,
        },
      },
      create: {
        userId,
        connectedAccountId: session.connectedAccountId,
        folderId: session.folderId,
        driveFileId: meta.id,
        name: meta.name.slice(0, 255),
        mimeType: meta.mimeType.slice(0, 191),
        sizeBytes: meta.sizeBytes,
        webViewLink: meta.webViewLink?.slice(0, 1000) ?? null,
        thumbnailLink: meta.thumbnailLink?.slice(0, 1000) ?? null,
        driveModifiedAt: meta.modifiedTime,
        isGoogleWorkspace: meta.isGoogleWorkspace,
      },
      update: {
        folderId: session.folderId,
        name: meta.name.slice(0, 255),
        mimeType: meta.mimeType.slice(0, 191),
        sizeBytes: meta.sizeBytes,
        webViewLink: meta.webViewLink?.slice(0, 1000) ?? null,
        thumbnailLink: meta.thumbnailLink?.slice(0, 1000) ?? null,
        driveModifiedAt: meta.modifiedTime,
        isGoogleWorkspace: meta.isGoogleWorkspace,
      },
      include: {
        connectedAccount: {
          select: { id: true, email: true, displayName: true, colorIndex: true },
        },
      },
    });

    await tx.uploadSession.update({
      where: { id: session.id },
      data: {
        status: 'COMPLETED',
        driveFileId: meta.id,
        driveSessionUri: '',
      },
    });
    // The reservation ends here, so count the file until the live refresh below
    await tx.connectedAccount.update({
      where: { id: session.connectedAccountId },
      data: {
        storageUsed: { increment: meta.sizeBytes },
        storageFree: { decrement: meta.sizeBytes },
      },
    });

    return file;
  });

  // Refresh live quota from Google Drive so storage bar reflects exact usage
  await fetchDriveQuota(session.connectedAccount).catch(() => {});

  res.status(201).json({
    file: {
      id: savedFile.id,
      name: savedFile.name,
      mimeType: savedFile.mimeType,
      sizeBytes: bigIntToSafeNumber(savedFile.sizeBytes) ?? 0,
      folderId: savedFile.folderId,
      accountId: savedFile.connectedAccountId,
      accountEmail: savedFile.connectedAccount.email,
      accountName: savedFile.connectedAccount.displayName,
      accountColorIndex: savedFile.connectedAccount.colorIndex,
      driveFileId: savedFile.driveFileId,
      webViewLink: savedFile.webViewLink,
      thumbnailLink: savedFile.thumbnailLink,
      driveModifiedAt: savedFile.driveModifiedAt?.toISOString() ?? null,
      isGoogleWorkspace: savedFile.isGoogleWorkspace,
      createdAt: savedFile.createdAt.toISOString(),
      updatedAt: savedFile.updatedAt.toISOString(),
    },
  });
});

uploadRouter.post('/:uploadId/cancel', async (req, res) => {
  const session = await prisma.uploadSession.findFirst({
    where: { id: req.params.uploadId, userId: req.user!.id },
  });
  if (!session) {
    throw new AppError(404, 'Upload session not found.', 'UPLOAD_SESSION_NOT_FOUND');
  }
  if (session.status === 'PENDING') {
    await prisma.uploadSession.update({
      where: { id: session.id },
      data: { status: 'CANCELED', driveSessionUri: '' },
    });
  }
  res.json({ ok: true });
});
