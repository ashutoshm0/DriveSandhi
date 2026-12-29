import type { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { Common } from 'googleapis';
import { Prisma } from '@prisma/client';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

// Not 401 for the first one: the app would take that as its own sign-in having expired
const GOOGLE_ERRORS: Record<number, [status: number, message: string]> = {
  401: [403, 'Google no longer accepts our access to this Drive. Please reconnect it under Connected Drives.'],
  403: [403, 'Google Drive did not allow this. Check your access to the file, or try again in a minute.'],
  404: [404, 'This is no longer in Google Drive. Press Sync to update your list.'],
  429: [429, 'Google Drive is busy. Please try again in a minute.'],
};

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  if (res.headersSent) {
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Please check your input fields.',
      code: 'VALIDATION_ERROR',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
    return;
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      res.status(409).json({ error: 'A record with those details already exists.', code: 'CONFLICT' });
      return;
    }
    if (err.code === 'P2025') {
      res.status(404).json({ error: 'The requested item was not found.', code: 'NOT_FOUND' });
      return;
    }
  }

  if (err instanceof Common.GaxiosError) {
    const [status, message] = GOOGLE_ERRORS[err.status ?? 0] ?? [
      502,
      'Google Drive is not responding. Please try again.',
    ];
    logger.warn('Google Drive request failed', { path: req.path, status: err.status, error: err.message });
    res.status(status).json({ error: message, code: 'GOOGLE_DRIVE_ERROR' });
    return;
  }

  logger.error('Unhandled request error', {
    method: req.method,
    path: req.path,
    error: err instanceof Error ? err.message : String(err),
    stack: process.env.NODE_ENV !== 'production' && err instanceof Error ? err.stack : undefined,
  });

  res.status(500).json({
    error: 'Something went wrong on our side. Please try again.',
    code: 'INTERNAL_ERROR',
  });
}

export function notFoundHandler(_req: Request, res: Response): void {
  res.status(404).json({ error: 'Endpoint not found.', code: 'NOT_FOUND' });
}
