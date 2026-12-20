import { prisma } from '../config/prisma.js';

const TTL_MS = 24 * 60 * 60 * 1000;

export async function withIdempotency<T>(
  key: string,
  userId: string,
  endpoint: string,
  fn: () => Promise<T>,
): Promise<{ cached: boolean; status?: number; body?: unknown; result?: T }> {
  const existing = await prisma.idempotencyKey.findUnique({ where: { key } });
  if (existing && existing.userId === userId && existing.endpoint === endpoint) {
    if (existing.expiresAt > new Date()) {
      return { cached: true, status: existing.responseStatus ?? undefined, body: existing.responseBody };
    }
  }

  const result = await fn();

  await prisma.idempotencyKey.upsert({
    where: { key },
    create: {
      key,
      userId,
      endpoint,
      expiresAt: new Date(Date.now() + TTL_MS),
    },
    update: { expiresAt: new Date(Date.now() + TTL_MS) },
  });

  return { cached: false, result };
}