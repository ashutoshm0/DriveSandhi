import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError, sanitizeFileName } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';

export const folderRouter = Router();
folderRouter.use(requireAuth);

const createFolderSchema = z.object({
  name: z.string().trim().min(1, 'Folder name is required').max(191),
  parentId: z.string().min(1).nullable().optional(),
});

const updateFolderSchema = z.object({
  name: z.string().trim().min(1).max(191).optional(),
  parentId: z.string().min(1).nullable().optional(),
});

async function assertUniqueSiblingName(
  userId: string,
  parentId: string | null,
  name: string,
  excludeFolderId?: string
): Promise<void> {
  const siblings = await prisma.folder.findMany({
    where: { userId, parentId },
    select: { id: true, name: true },
  });
  const conflict = siblings.find(
    (s) => s.id !== excludeFolderId && s.name.toLowerCase() === name.toLowerCase()
  );
  if (conflict) {
    throw new AppError(409, 'A folder with this name already exists here.', 'FOLDER_NAME_EXISTS');
  }
}

async function isDescendantFolder(
  userId: string,
  candidateParentId: string,
  folderId: string
): Promise<boolean> {
  let currentId: string | null = candidateParentId;
  const visited = new Set<string>();
  while (currentId) {
    if (currentId === folderId) return true;
    if (visited.has(currentId)) break;
    visited.add(currentId);
    const row: { parentId: string | null } | null = await prisma.folder.findFirst({
      where: { id: currentId, userId },
      select: { parentId: true },
    });
    currentId = row?.parentId ?? null;
  }
  return false;
}

folderRouter.get('/', async (req, res) => {
  const folders = await prisma.folder.findMany({
    where: { userId: req.user!.id },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      parentId: true,
      createdAt: true,
      updatedAt: true,
    },
  });
  res.json({
    folders: folders.map((f) => ({
      ...f,
      createdAt: f.createdAt.toISOString(),
      updatedAt: f.updatedAt.toISOString(),
    })),
  });
});

folderRouter.post('/', async (req, res) => {
  const parsed = createFolderSchema.parse(req.body);
  const userId = req.user!.id;
  const safeName = sanitizeFileName(parsed.name).slice(0, 191);
  const parentId = parsed.parentId ?? null;

  if (parentId) {
    const parent = await prisma.folder.findFirst({
      where: { id: parentId, userId },
      select: { id: true },
    });
    if (!parent) {
      throw new AppError(404, 'Parent folder not found.', 'FOLDER_NOT_FOUND');
    }
  }

  await assertUniqueSiblingName(userId, parentId, safeName);

  const created = await prisma.folder.create({
    data: { userId, parentId, name: safeName },
  });

  res.status(201).json({
    folder: {
      id: created.id,
      name: created.name,
      parentId: created.parentId,
      createdAt: created.createdAt.toISOString(),
      updatedAt: created.updatedAt.toISOString(),
    },
  });
});

folderRouter.patch('/:id', async (req, res) => {
  const parsed = updateFolderSchema.parse(req.body);
  const userId = req.user!.id;

  const existing = await prisma.folder.findFirst({
    where: { id: req.params.id, userId },
  });
  if (!existing) {
    throw new AppError(404, 'Folder not found.', 'FOLDER_NOT_FOUND');
  }

  const nextName = parsed.name !== undefined ? sanitizeFileName(parsed.name).slice(0, 191) : existing.name;
  const nextParentId = parsed.parentId !== undefined ? parsed.parentId : existing.parentId;

  if (nextParentId) {
    if (nextParentId === existing.id) {
      throw new AppError(400, 'A folder cannot be moved inside itself.', 'INVALID_FOLDER_MOVE');
    }
    const targetParent = await prisma.folder.findFirst({
      where: { id: nextParentId, userId },
      select: { id: true },
    });
    if (!targetParent) {
      throw new AppError(404, 'Destination folder not found.', 'FOLDER_NOT_FOUND');
    }
    if (await isDescendantFolder(userId, nextParentId, existing.id)) {
      throw new AppError(400, 'A folder cannot be moved inside one of its subfolders.', 'INVALID_FOLDER_MOVE');
    }
  }

  await assertUniqueSiblingName(userId, nextParentId, nextName, existing.id);

  const updated = await prisma.folder.update({
    where: { id: existing.id },
    data: { name: nextName, parentId: nextParentId },
  });

  res.json({
    folder: {
      id: updated.id,
      name: updated.name,
      parentId: updated.parentId,
      createdAt: updated.createdAt.toISOString(),
      updatedAt: updated.updatedAt.toISOString(),
    },
  });
});

folderRouter.delete('/:id', async (req, res) => {
  const userId = req.user!.id;
  const existing = await prisma.folder.findFirst({
    where: { id: req.params.id, userId },
  });
  if (!existing) {
    throw new AppError(404, 'Folder not found.', 'FOLDER_NOT_FOUND');
  }

  // Safely preserve files & child folders by moving them up to the deleted folder's parent
  await prisma.$transaction([
    prisma.fileItem.updateMany({
      where: { userId, folderId: existing.id },
      data: { folderId: existing.parentId },
    }),
    prisma.folder.updateMany({
      where: { userId, parentId: existing.id },
      data: { parentId: existing.parentId },
    }),
    prisma.driveFolderLink.updateMany({
      where: { folderId: existing.id },
      data: { folderId: existing.parentId },
    }),
    prisma.folder.delete({
      where: { id: existing.id },
    }),
  ]);

  res.json({ ok: true, id: existing.id });
});
