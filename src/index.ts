import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma } from './config/prisma.js';
import { logger } from './utils/logger.js';
import { attachWebSocketServer } from './ws/stream.js';

async function main() {
  // 1. verify DB connectivity before accepting traffic
  try {
    await prisma.$queryRaw`SELECT 1`;
    logger.info('database connected');
  } catch (err) {
    logger.error({ err }, 'database connection failed');
    process.exit(1);
  }

  // 2. start HTTP server
  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info(`server listening on :${env.PORT} (${env.NODE_ENV})`);
  });

  // 3. attach WebSocket server
  const wss = attachWebSocketServer(server);

  // 4. graceful shutdown
  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutting down');
    for (const client of wss.clients) {
      client.terminate();
    }
    wss.close();
    server.close();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error({ err }, 'fatal startup error');
  process.exit(1);
});