import { AppError } from './errors.js';
import { logger } from './logger.js';

interface RecaptchaVerifyResponse {
  success?: boolean;
  'error-codes'?: string[];
}

export async function verifyRecaptchaToken(
  token: string | undefined,
  secretKey: string,
  remoteIp?: string
): Promise<void> {
  if (!token || token.trim().length === 0) {
    throw new AppError(400, 'Please complete the reCAPTCHA check.', 'RECAPTCHA_REQUIRED');
  }

  const params = new URLSearchParams({
    secret: secretKey,
    response: token.trim(),
  });
  if (remoteIp) {
    params.set('remoteip', remoteIp);
  }

  let data: RecaptchaVerifyResponse;
  try {
    const response = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    data = (await response.json()) as RecaptchaVerifyResponse;
  } catch (err) {
    logger.error('reCAPTCHA verification request failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    throw new AppError(502, 'Could not verify reCAPTCHA right now. Please try again.', 'RECAPTCHA_UNAVAILABLE');
  }

  if (!data.success) {
    throw new AppError(400, 'reCAPTCHA verification failed. Please try again.', 'RECAPTCHA_INVALID');
  }
}
