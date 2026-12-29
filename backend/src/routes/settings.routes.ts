import { Router, type Request } from 'express';
import { z } from 'zod';
import { SETUP_COOKIE_NAME } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { assertSetupCode } from '../lib/setupCode.js';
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

// Before any user exists, require the setup code from the server log; once a user exists, require ADMIN
async function assertCanManageSettings(req: Request) {
  const userCount = await prisma.user.count();
  if (userCount === 0) {
    assertSetupCode(req.cookies?.[SETUP_COOKIE_NAME]);
    return;
  }
  if (!req.user) {
    throw new AppError(401, 'Please sign in as an admin to change settings.', 'UNAUTHORIZED');
  }
  if (req.user.role !== 'ADMIN') {
    throw new AppError(403, 'Only the workspace admin can change OAuth and reCAPTCHA settings.', 'FORBIDDEN');
  }
}

settingsRouter.get('/', optionalAuth, async (req, res) => {
  await assertCanManageSettings(req);
  const view = await getAdminSettingsView();
  res.json(view);
});

settingsRouter.put('/', optionalAuth, async (req, res) => {
  await assertCanManageSettings(req);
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
