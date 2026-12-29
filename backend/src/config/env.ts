import { z } from 'zod';

// Published example values must never be usable as real keys
const secretSchema = (name: string) =>
  z
    .string()
    .min(32, `${name} must be at least 32 characters (64 random hex chars recommended)`)
    .refine((v) => !v.startsWith('replace-'), `${name} is still the example value. Generate a random one`);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  APP_ORIGIN: z.string().url().default('http://localhost:5173'),
  FRONTEND_URL: z.string().url().default('http://localhost:5173'),
  COOKIE_SECURE: z
    .enum(['true', 'false', ''])
    .optional()
    .transform((v) => (v ? v === 'true' : undefined)),
  JWT_SECRET: secretSchema('JWT_SECRET'),
  ENCRYPTION_KEY: secretSchema('ENCRYPTION_KEY'),
  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(''),
  GOOGLE_REDIRECT_URI: z.string().url().optional().default('http://localhost:4000/api/auth/google/callback'),
  DRIVE_ROOT_FOLDER_NAME: z.string().trim().min(1).max(80).default('DriveSandhi'),
  RECAPTCHA_ENABLED: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  RECAPTCHA_SITE_KEY: z.string().optional().default(''),
  RECAPTCHA_SECRET_KEY: z.string().optional().default(''),
});

export type Env = z.infer<typeof envSchema>;

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}

export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
export const GOOGLE_DRIVE_SCOPES = [
  'openid',
  'email',
  'profile',
  GOOGLE_DRIVE_SCOPE,
];

export const ACCESS_COOKIE_NAME = 'ds_access';
export const REFRESH_COOKIE_NAME = 'ds_refresh';
export const OAUTH_STATE_COOKIE_NAME = 'ds_oauth';
export const SETUP_COOKIE_NAME = 'ds_setup';
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60; // 15 minutes
export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const UPLOAD_SESSION_TTL_MS = 60 * 60 * 1000; // 1 hour, plus the time below for the file itself
export const UPLOAD_MIN_BYTES_PER_MS = 1024; // About 8 Mbit/s; slower uploads may outlive their reservation
export const UPLOAD_CHUNK_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB (multiple of 256 KB per Google spec)
export const QUOTA_STALE_MS = 5 * 60 * 1000; // 5 minutes
export const ACCOUNT_COLORS_COUNT = 6;
export const SYSTEM_SETTINGS_ID = 'default';
