import 'dotenv/config';
import { getEnv } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { getSetupCode } from './lib/setupCode.js';
import { createApp } from './app.js';

async function main() {
  const env = getEnv();
  const app = createApp();

  const server = app.listen(env.PORT, () => {
    logger.info('DriveSandhi API started', {
      port: env.PORT,
      env: env.NODE_ENV,
      driveFolder: env.DRIVE_ROOT_FOLDER_NAME,
    });
  });

  prisma.user
    .count()
    .then((userCount) => {
      if (userCount === 0) {
        logger.info('No accounts yet. Open the site and enter this setup code', { setupCode: getSetupCode() });
      }
    })
    .catch((err) => {
      logger.warn('Could not check for existing accounts. Restart to see the setup code if this is a new site', {
        error: err instanceof Error ? err.message : String(err),
      });
    });

  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, shutting down gracefully`);
    server.close(async () => {
      await prisma.$disconnect();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error('Fatal startup error', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
