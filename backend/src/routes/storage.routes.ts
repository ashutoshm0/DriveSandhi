import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import { fetchDriveQuota } from '../services/google-drive.service.js';
import { getStorageSummary, serializeAccount } from '../services/quota.service.js';
import { getSyncJob, startUserSync } from '../services/sync.service.js';

export const storageRouter = Router();
storageRouter.use(requireAuth);

storageRouter.get('/summary', async (req, res) => {
  const summary = await getStorageSummary(req.user!.id);
  res.json(summary);
});

storageRouter.get('/accounts', async (req, res) => {
  const summary = await getStorageSummary(req.user!.id);
  res.json({ accounts: summary.accounts });
});

storageRouter.post('/accounts/:id/refresh-quota', async (req, res) => {
  const account = await prisma.connectedAccount.findFirst({
    where: { id: req.params.id, userId: req.user!.id },
  });
  if (!account) {
    throw new AppError(404, 'Connected Drive account not found.', 'ACCOUNT_NOT_FOUND');
  }

  await fetchDriveQuota(account);
  const updated = await prisma.connectedAccount.findUnique({ where: { id: account.id } });
  const fileCount = await prisma.fileItem.count({ where: { connectedAccountId: account.id } });
  res.json({ account: serializeAccount(updated!, fileCount) });
});

storageRouter.delete('/accounts/:id', async (req, res) => {
  const account = await prisma.connectedAccount.findFirst({
    where: { id: req.params.id, userId: req.user!.id },
  });
  if (!account) {
    throw new AppError(404, 'Connected Drive account not found.', 'ACCOUNT_NOT_FOUND');
  }

  // Removes the connection and indexed metadata only — never deletes files from Google Drive
  await prisma.connectedAccount.delete({ where: { id: account.id } });
  res.json({ ok: true, id: account.id });
});

const syncBodySchema = z.object({
  accountId: z.string().min(1).optional(),
});

storageRouter.post('/sync', async (req, res) => {
  const parsed = syncBodySchema.parse(req.body ?? {});
  if (parsed.accountId) {
    const owned = await prisma.connectedAccount.findFirst({
      where: { id: parsed.accountId, userId: req.user!.id },
      select: { id: true },
    });
    if (!owned) {
      throw new AppError(404, 'Connected Drive account not found.', 'ACCOUNT_NOT_FOUND');
    }
  }

  startUserSync(req.user!.id, parsed.accountId);
  res.status(202).json({ running: true });
});

storageRouter.get('/sync', async (req, res) => {
  const job = getSyncJob(req.user!.id);
  res.json(job.sync ? { ...job, summary: await getStorageSummary(req.user!.id) } : job);
});
