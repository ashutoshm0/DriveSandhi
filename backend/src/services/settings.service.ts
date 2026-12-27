import { prisma } from '../lib/prisma.js';
import { decryptSecret, encryptSecret } from '../lib/crypto.js';
import { getEnv, SYSTEM_SETTINGS_ID } from '../config/env.js';

export interface ResolvedGoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  source: 'database' | 'env';
}

export interface ResolvedRecaptchaConfig {
  enabled: boolean;
  siteKey: string;
  secretKey: string;
  source: 'database' | 'env' | 'none';
}

export interface PublicAuthConfig {
  googleConfigured: boolean;
  recaptchaEnabled: boolean;
  recaptchaSiteKey: string;
  driveFolderName: string;
  setupRequired: boolean;
}

export interface AdminSettingsView {
  googleConfigured: boolean;
  googleSource: 'database' | 'env' | 'none';
  googleClientIdPreview: string;
  googleRedirectUri: string;
  recaptchaEnabled: boolean;
  recaptchaSource: 'database' | 'env' | 'none';
  recaptchaSiteKey: string;
  recaptchaSecretSet: boolean;
  driveFolderName: string;
}

function maskClientId(clientId: string): string {
  if (clientId.length <= 14) return `${clientId.slice(0, 4)}...`;
  return `${clientId.slice(0, 8)}...${clientId.slice(-24)}`;
}

function safeDecrypt(value: string | null | undefined): string {
  if (!value) return '';
  try {
    return decryptSecret(value);
  } catch {
    return '';
  }
}

export async function getSystemSettingsRow() {
  return prisma.systemSettings.findUnique({ where: { id: SYSTEM_SETTINGS_ID } });
}

export async function getGoogleOAuthConfig(): Promise<ResolvedGoogleOAuthConfig | null> {
  const env = getEnv();
  const row = await getSystemSettingsRow();

  if (row?.googleClientIdEncrypted && row.googleClientSecretEncrypted) {
    const clientId = safeDecrypt(row.googleClientIdEncrypted);
    const clientSecret = safeDecrypt(row.googleClientSecretEncrypted);
    if (clientId && clientSecret) {
      return {
        clientId,
        clientSecret,
        redirectUri: row.googleRedirectUri || env.GOOGLE_REDIRECT_URI,
        source: 'database',
      };
    }
  }

  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    return {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: env.GOOGLE_REDIRECT_URI,
      source: 'env',
    };
  }

  return null;
}

export async function getRecaptchaConfig(): Promise<ResolvedRecaptchaConfig> {
  const env = getEnv();
  const row = await getSystemSettingsRow();

  if (row && (row.recaptchaSiteKey || row.recaptchaSecretEncrypted || row.recaptchaEnabled)) {
    const secretKey = safeDecrypt(row.recaptchaSecretEncrypted);
    if (row.recaptchaEnabled && row.recaptchaSiteKey && secretKey) {
      return {
        enabled: true,
        siteKey: row.recaptchaSiteKey,
        secretKey,
        source: 'database',
      };
    }
    return {
      enabled: false,
      siteKey: row.recaptchaSiteKey || '',
      secretKey,
      source: 'database',
    };
  }

  if (env.RECAPTCHA_ENABLED && env.RECAPTCHA_SITE_KEY && env.RECAPTCHA_SECRET_KEY) {
    return {
      enabled: true,
      siteKey: env.RECAPTCHA_SITE_KEY,
      secretKey: env.RECAPTCHA_SECRET_KEY,
      source: 'env',
    };
  }

  return {
    enabled: false,
    siteKey: env.RECAPTCHA_SITE_KEY || '',
    secretKey: env.RECAPTCHA_SECRET_KEY || '',
    source: 'none',
  };
}

export async function getPublicAuthConfig(): Promise<PublicAuthConfig> {
  const [google, recaptcha] = await Promise.all([getGoogleOAuthConfig(), getRecaptchaConfig()]);
  return {
    googleConfigured: Boolean(google),
    recaptchaEnabled: recaptcha.enabled,
    recaptchaSiteKey: recaptcha.enabled ? recaptcha.siteKey : '',
    driveFolderName: getEnv().DRIVE_ROOT_FOLDER_NAME,
    setupRequired: !google,
  };
}

export async function getAdminSettingsView(): Promise<AdminSettingsView> {
  const env = getEnv();
  const [google, recaptcha] = await Promise.all([getGoogleOAuthConfig(), getRecaptchaConfig()]);
  return {
    googleConfigured: Boolean(google),
    googleSource: google ? google.source : 'none',
    googleClientIdPreview: google ? maskClientId(google.clientId) : '',
    googleRedirectUri: google ? google.redirectUri : env.GOOGLE_REDIRECT_URI,
    recaptchaEnabled: recaptcha.enabled,
    recaptchaSource: recaptcha.source,
    recaptchaSiteKey: recaptcha.siteKey,
    recaptchaSecretSet: Boolean(recaptcha.secretKey),
    driveFolderName: env.DRIVE_ROOT_FOLDER_NAME,
  };
}

export interface SaveSystemSettingsInput {
  googleClientId?: string;
  googleClientSecret?: string;
  googleRedirectUri?: string;
  clearGoogleOAuth?: boolean;
  recaptchaEnabled?: boolean;
  recaptchaSiteKey?: string;
  recaptchaSecretKey?: string;
  updatedById?: string;
}

export async function saveSystemSettings(input: SaveSystemSettingsInput): Promise<AdminSettingsView> {
  const existing = await getSystemSettingsRow();
  const data: Record<string, unknown> = {
    updatedById: input.updatedById ?? null,
  };

  if (input.clearGoogleOAuth) {
    data.googleClientIdEncrypted = null;
    data.googleClientSecretEncrypted = null;
    data.googleRedirectUri = null;
  } else {
    if (input.googleClientId && input.googleClientId.trim().length > 0) {
      data.googleClientIdEncrypted = encryptSecret(input.googleClientId.trim());
    }
    if (input.googleClientSecret && input.googleClientSecret.trim().length > 0) {
      data.googleClientSecretEncrypted = encryptSecret(input.googleClientSecret.trim());
    }
    if (input.googleRedirectUri && input.googleRedirectUri.trim().length > 0) {
      data.googleRedirectUri = input.googleRedirectUri.trim();
    }
  }

  if (typeof input.recaptchaEnabled === 'boolean') {
    data.recaptchaEnabled = input.recaptchaEnabled;
  }
  if (typeof input.recaptchaSiteKey === 'string') {
    data.recaptchaSiteKey = input.recaptchaSiteKey.trim() || null;
  }
  if (input.recaptchaSecretKey && input.recaptchaSecretKey.trim().length > 0) {
    data.recaptchaSecretEncrypted = encryptSecret(input.recaptchaSecretKey.trim());
  }

  if (existing) {
    await prisma.systemSettings.update({
      where: { id: SYSTEM_SETTINGS_ID },
      data,
    });
  } else {
    await prisma.systemSettings.create({
      data: {
        id: SYSTEM_SETTINGS_ID,
        ...data,
      },
    });
  }

  return getAdminSettingsView();
}
