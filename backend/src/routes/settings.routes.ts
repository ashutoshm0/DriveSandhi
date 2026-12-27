import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { optionalAuth } from '../middleware/auth.js';
import { getAdminSettingsView, saveSystemSettings } from '../services/settings.service.js';

export const settingsRouter = Router();

const updateSettingsSchema = z.object({
  googleClientId: z.string().trim().max(255).optional(),
  googleClientSecret: z.string().trim().max(255).optional(),
  googleRedirectUri: z.string().trim().url('Enter a valid redirect URI').max(500).optional().or(z.literal('')),
  clearGoogleOAuth: z.boolean().optional(),
  recaptchaEnabled: z.boolean().optional(),
  recaptchaSiteKey: z.string().trim().max(255).optional(),
  recaptchaSecretKey: z.string().trim().max(255).optional(),
});

// Before any user exists, allow initial first-run setup; once a user exists, require ADMIN
async function assertCanManageSettings(userId: string | undefined, role: 'USER' | 'ADMIN' | undefined) {
  const userCount = await prisma.user.count();
  if (userCount === 0) {
    return;
  }
  if (!userId) {
    throw new AppError(401, 'Please sign in as an admin to change settings.', 'UNAUTHORIZED');
  }
  if (role !== 'ADMIN') {
    throw new AppError(403, 'Only the workspace admin can change OAuth and reCAPTCHA settings.', 'FORBIDDEN');
  }
}

settingsRouter.get('/', optionalAuth, async (req, res) => {
  await assertCanManageSettings(req.user?.id, req.user?.role);
  const view = await getAdminSettingsView();
  res.json(view);
});

settingsRouter.put('/', optionalAuth, async (req, res) => {
  await assertCanManageSettings(req.user?.id, req.user?.role);
  const parsed = updateSettingsSchema.parse(req.body);

  if (parsed.recaptchaEnabled) {
    const existing = await getAdminSettingsView();
    const hasSiteKey = Boolean(parsed.recaptchaSiteKey?.trim() || existing.recaptchaSiteKey);
    const hasSecretKey = Boolean(parsed.recaptchaSecretKey?.trim() || existing.recaptchaSecretSet);
    if (!hasSiteKey || !hasSecretKey) {
      throw new AppError(
        400,
        'Enter both a reCAPTCHA site key and secret key before enabling reCAPTCHA.',
        'VALIDATION_ERROR'
      );
    }
  }

  const updated = await saveSystemSettings({
    googleClientId: parsed.googleClientId,
    googleClientSecret: parsed.googleClientSecret,
    googleRedirectUri: parsed.googleRedirectUri || undefined,
    clearGoogleOAuth: parsed.clearGoogleOAuth,
    recaptchaEnabled: parsed.recaptchaEnabled,
    recaptchaSiteKey: parsed.recaptchaSiteKey,
    recaptchaSecretKey: parsed.recaptchaSecretKey,
    updatedById: req.user?.id,
  });

  res.json(updated);
});
