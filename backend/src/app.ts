import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { getEnv } from './config/env.js';
import { csrfOriginCheck } from './middleware/csrf.js';
import { apiRateLimiter } from './middleware/rateLimit.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { authRouter } from './routes/auth.routes.js';
import { settingsRouter } from './routes/settings.routes.js';
import { storageRouter } from './routes/storage.routes.js';
import { uploadRouter } from './routes/upload.routes.js';
import { folderRouter } from './routes/folder.routes.js';
import { fileRouter } from './routes/file.routes.js';

export function createApp() {
  const env = getEnv();
  const app = express();

  // Proxies in front of us: the built-in nginx, plus one more when the site is served over HTTPS.
  // Too few and all visitors share one rate limit; too many and visitors can fake their address.
  app.set('trust proxy', env.APP_ORIGIN.startsWith('https://') ? 2 : 1);

  const allowedOrigins = new Set([
    new URL(env.APP_ORIGIN).origin,
    new URL(env.FRONTEND_URL).origin,
  ]);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'same-site' },
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(csrfOriginCheck);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'drivesandhi-api' });
  });

  app.use('/api', apiRateLimiter);
  app.use('/api/auth', authRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/storage', storageRouter);
  app.use('/api/uploads', uploadRouter);
  app.use('/api/folders', folderRouter);
  app.use('/api/files', fileRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
