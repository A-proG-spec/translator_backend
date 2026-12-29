import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';

const TTL_MS = 24 * 60 * 60 * 1000;

export type IdempotentResponse = { status: number; body: Prisma.InputJsonValue | Prisma.NullableJsonNullValueInput };

export async function withIdempotency(
  key: string,
  userId: string,
  endpoint: string,
  fn: () => Promise<IdempotentResponse>,
): Promise<{ cached: boolean } & IdempotentResponse> {
  const existing = await prisma.idempotencyKey.findUnique({ where: { key } });
  if (existing && existing.userId === userId && existing.endpoint === endpoint) {
    if (existing.expiresAt > new Date()) {
      return {
        cached: true,
        status: existing.responseStatus ?? 200,
        body: (existing.responseBody ?? null) as Prisma.InputJsonValue,
      };
    }
  }

  const response = await fn();

  // Cache successful responses only, so clients can retry after failures.
  if (response.status >= 200 && response.status < 300) {
    const expiresAt = new Date(Date.now() + TTL_MS);
    await prisma.idempotencyKey.upsert({
      where: { key },
      create: {
        key,
        userId,
        endpoint,
        responseStatus: response.status,
        responseBody: response.body,
        expiresAt,
      },
      update: {
        userId,
        endpoint,
        responseStatus: response.status,
        responseBody: response.body,
        expiresAt,
      },
    });
  }

  return { cached: false, ...response };
}
