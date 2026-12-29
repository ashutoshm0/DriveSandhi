import { pipeline, Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError, bigIntToSafeNumber, sanitizeFileName } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import {
  deleteDriveFile,
  fetchDriveQuota,
  isGoogleNotFound,
  renameDriveFile,
  streamDriveFileResponse,
} from '../services/google-drive.service.js';

export const fileRouter = Router();
fileRouter.use(requireAuth);

const FILES_PAGE_SIZE = 200;

const SAFE_INLINE_PREVIEW_PREFIXES = ['image/', 'video/', 'audio/'];
const SAFE_INLINE_PREVIEW_EXACT = new Set([
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/json',
]);

function canPreviewInline(mimeType: string): boolean {
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  if (normalized === 'image/svg+xml') return false; // Prevent inline SVG script execution
  if (SAFE_INLINE_PREVIEW_EXACT.has(normalized)) return true;
  return SAFE_INLINE_PREVIEW_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

function encodeContentDispositionFilename(filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename);
  return `filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

async function buildBreadcrumbs(userId: string, folderId: string | null) {
  const crumbs: Array<{ id: string; name: string }> = [];
  let currentId = folderId;
  const visited = new Set<string>();
  while (currentId) {
    if (visited.has(currentId)) break;
    visited.add(currentId);
    const folder: { id: string; name: string; parentId: string | null } | null =
      await prisma.folder.findFirst({
        where: { id: currentId, userId },
        select: { id: true, name: true, parentId: true },
      });
    if (!folder) break;
    crumbs.unshift({ id: folder.id, name: folder.name });
    currentId = folder.parentId;
  }
  return crumbs;
}

fileRouter.get('/', async (req, res) => {
  const userId = req.user!.id;
  const folderIdRaw = typeof req.query.folderId === 'string' ? req.query.folderId.trim() : '';
  const folderId = folderIdRaw && folderIdRaw !== 'root' ? folderIdRaw : null;
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const accountId = typeof req.query.accountId === 'string' ? req.query.accountId.trim() : '';
  const sort = typeof req.query.sort === 'string' ? req.query.sort : 'modified';
  const order = req.query.order === 'asc' ? 'asc' : 'desc';
  const limit = z.coerce.number().int().min(1).max(100_000).catch(FILES_PAGE_SIZE).parse(req.query.limit);

  if (folderId) {
    const owned = await prisma.folder.findFirst({
      where: { id: folderId, userId },
      select: { id: true },
    });
    if (!owned) {
      throw new AppError(404, 'Folder not found.', 'FOLDER_NOT_FOUND');
    }
  }

  const fileOrderBy =
    sort === 'name'
      ? { name: order as 'asc' | 'desc' }
      : sort === 'size'
        ? { sizeBytes: order as 'asc' | 'desc' }
        : { driveModifiedAt: order as 'asc' | 'desc' };

  const [folders, foundFiles, breadcrumbs] = await Promise.all([
    search
      ? prisma.folder.findMany({
          where: { userId, name: { contains: search } },
          orderBy: { name: 'asc' },
        })
      : prisma.folder.findMany({
          where: { userId, parentId: folderId },
          orderBy: { name: 'asc' },
        }),
    prisma.fileItem.findMany({
      where: {
        userId,
        ...(search ? { name: { contains: search } } : { folderId }),
        ...(accountId ? { connectedAccountId: accountId } : {}),
      },
      include: {
        connectedAccount: {
          select: { id: true, email: true, displayName: true, colorIndex: true },
        },
      },
      // id settles ties, so files cannot jump between pages
      orderBy: [fileOrderBy, { id: 'asc' }],
      take: limit + 1,
    }),
    buildBreadcrumbs(userId, folderId),
  ]);
  const files = foundFiles.slice(0, limit);

  res.json({
    folderId,
    breadcrumbs,
    hasMore: foundFiles.length > limit,
    folders: folders.map((f) => ({
      id: f.id,
      name: f.name,
      parentId: f.parentId,
      createdAt: f.createdAt.toISOString(),
      updatedAt: f.updatedAt.toISOString(),
    })),
    files: files.map((f) => ({
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      sizeBytes: bigIntToSafeNumber(f.sizeBytes) ?? 0,
      folderId: f.folderId,
      accountId: f.connectedAccountId,
      accountEmail: f.connectedAccount.email,
      accountName: f.connectedAccount.displayName,
      accountColorIndex: f.connectedAccount.colorIndex,
      driveFileId: f.driveFileId,
      webViewLink: f.webViewLink,
      thumbnailLink: f.thumbnailLink,
      driveModifiedAt: f.driveModifiedAt?.toISOString() ?? null,
      isGoogleWorkspace: f.isGoogleWorkspace,
      createdAt: f.createdAt.toISOString(),
      updatedAt: f.updatedAt.toISOString(),
    })),
  });
});

async function handleStream(
  mode: 'preview' | 'download',
  fileId: string,
  userId: string,
  rangeHeader: string | undefined,
  res: Parameters<Parameters<typeof fileRouter.get>[1]>[1]
) {
  const file = await prisma.fileItem.findFirst({
    where: { id: fileId, userId },
    include: { connectedAccount: true },
  });
  if (!file) {
    throw new AppError(404, 'File not found.', 'FILE_NOT_FOUND');
  }

  const streamResult = await streamDriveFileResponse({
    account: file.connectedAccount,
    driveFileId: file.driveFileId,
    mimeType: file.mimeType,
    fileName: file.name,
    mode,
    rangeHeader,
  });

  const safeInline = mode === 'preview' && canPreviewInline(streamResult.contentType);
  res.status(streamResult.response.status);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', safeInline ? streamResult.contentType : 'application/octet-stream');
  res.setHeader(
    'Content-Disposition',
    `${safeInline ? 'inline' : 'attachment'}; ${encodeContentDispositionFilename(streamResult.fileName)}`
  );

  const contentLength = streamResult.response.headers.get('content-length');
  if (contentLength) res.setHeader('Content-Length', contentLength);
  const contentRange = streamResult.response.headers.get('content-range');
  if (contentRange) res.setHeader('Content-Range', contentRange);
  const acceptRanges = streamResult.response.headers.get('accept-ranges');
  if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);

  if (!streamResult.response.body) {
    res.end();
    return;
  }

  const nodeStream = Readable.fromWeb(streamResult.response.body as unknown as NodeReadableStream);
  // If Google cuts the file short, pipeline drops the connection so the browser reports a failed download
  pipeline(nodeStream, res, () => {});
}

fileRouter.get('/:id/preview', async (req, res) => {
  await handleStream('preview', req.params.id, req.user!.id, req.headers.range, res);
});

fileRouter.get('/:id/download', async (req, res) => {
  await handleStream('download', req.params.id, req.user!.id, undefined, res);
});

const patchFileSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  folderId: z.string().min(1).nullable().optional(),
});

fileRouter.patch('/:id', async (req, res) => {
  const parsed = patchFileSchema.parse(req.body);
  const userId = req.user!.id;

  const existing = await prisma.fileItem.findFirst({
    where: { id: req.params.id, userId },
    include: { connectedAccount: true },
  });
  if (!existing) {
    throw new AppError(404, 'File not found.', 'FILE_NOT_FOUND');
  }

  const data: Record<string, unknown> = {};

  if (parsed.name !== undefined) {
    const safeName = sanitizeFileName(parsed.name);
    if (safeName !== existing.name) {
      await renameDriveFile(existing.connectedAccount, existing.driveFileId, safeName);
      data.name = safeName;
    }
  }

  if (parsed.folderId !== undefined) {
    if (parsed.folderId !== null) {
      const folder = await prisma.folder.findFirst({
        where: { id: parsed.folderId, userId },
        select: { id: true },
      });
      if (!folder) {
        throw new AppError(404, 'Destination folder not found.', 'FOLDER_NOT_FOUND');
      }
    }
    data.folderId = parsed.folderId;
  }

  const updated =
    Object.keys(data).length > 0
      ? await prisma.fileItem.update({
          where: { id: existing.id },
          data,
          include: {
            connectedAccount: {
              select: { id: true, email: true, displayName: true, colorIndex: true },
            },
          },
        })
      : existing;

  res.json({
    file: {
      id: updated.id,
      name: updated.name,
      mimeType: updated.mimeType,
      sizeBytes: bigIntToSafeNumber(updated.sizeBytes) ?? 0,
      folderId: updated.folderId,
      accountId: updated.connectedAccountId,
      accountEmail: updated.connectedAccount.email,
      accountName: updated.connectedAccount.displayName,
      accountColorIndex: updated.connectedAccount.colorIndex,
      driveFileId: updated.driveFileId,
      webViewLink: updated.webViewLink,
      thumbnailLink: updated.thumbnailLink,
      driveModifiedAt: updated.driveModifiedAt?.toISOString() ?? null,
      isGoogleWorkspace: updated.isGoogleWorkspace,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    },
  });
});

fileRouter.delete('/:id', async (req, res) => {
  const userId = req.user!.id;
  const permanent = req.query.permanent === 'true';

  const existing = await prisma.fileItem.findFirst({
    where: { id: req.params.id, userId },
    include: { connectedAccount: true },
  });
  if (!existing) {
    throw new AppError(404, 'File not found.', 'FILE_NOT_FOUND');
  }

  try {
    await deleteDriveFile(existing.connectedAccount, existing.driveFileId, permanent);
  } catch (err) {
    // If already missing in Google Drive, still clean up our MySQL index
    if (!isGoogleNotFound(err)) {
      throw err;
    }
  }

  await prisma.fileItem.delete({ where: { id: existing.id } });
  await fetchDriveQuota(existing.connectedAccount).catch(() => {});

  res.json({ ok: true, id: existing.id });
});
