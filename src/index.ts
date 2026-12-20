import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { logger } from './utils/logger.js';

const app = createApp();
const server = app.listen(env.PORT, () => logger.info(`server listening on :${env.PORT}`));

process.on('SIGTERM', async () => {
    logger.info('shutting down');
    server.close();
    await prisma.$disconnect();
    process.exit(0);
});