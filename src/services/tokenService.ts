import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { env } from '../config/env.js';
import { signAccessToken } from '../utils/jwt.js';
import { AppError } from '../middleware/errorHandler.js';

function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function parseTtlToMs(ttl: string): number {
  const match = /^(\d+)([smhd])$/.exec(ttl);
  if (!match) throw new Error(`invalid ttl: ${ttl}`);
  const n = Number(match[1]);
  const unit = match[2];
  const mult = unit === 's' ? 1000 : unit === 'm' ? 60_000 : unit === 'h' ? 3_600_000 : 86_400_000;
  return n * mult;
}

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
}

export async function issueTokens(user: { id: string; tokenVersion: number }): Promise<IssuedTokens> {
  const accessToken = signAccessToken(user.id, user.tokenVersion);
  const refreshToken = randomBytes(32).toString('hex');
  const familyId = randomUUID();
  const expiresAt = new Date(Date.now() + parseTtlToMs(env.REFRESH_TOKEN_TTL));

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashRefreshToken(refreshToken),
      familyId,
      expiresAt,
    },
  });

  return { accessToken, refreshToken };
}

/**
 * Rotate a refresh token. If the presented token was already revoked,
 * that's reuse — revoke the whole family.
 */
export async function rotateRefreshToken(presented: string): Promise<IssuedTokens> {
  const tokenHash = hashRefreshToken(presented);
  const existing = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: { select: { id: true, tokenVersion: true, status: true } } },
  });

  if (!existing) throw new AppError(401, 'invalid_refresh', 'invalid refresh token');

  if (existing.revokedAt) {
    // replay detected — revoke family
    await prisma.refreshToken.updateMany({
      where: { familyId: existing.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw new AppError(401, 'invalid_refresh', 'refresh token reuse detected');
  }

  if (existing.expiresAt < new Date()) {
    throw new AppError(401, 'invalid_refresh', 'refresh token expired');
  }

  if (!existing.user || existing.user.status !== 'active') {
    throw new AppError(401, 'invalid_refresh', 'invalid refresh token');
  }

  const newToken = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + parseTtlToMs(env.REFRESH_TOKEN_TTL));

  await prisma.$transaction(async (tx) => {
    const revoked = await tx.refreshToken.updateMany({
      where: { id: existing.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (revoked.count === 0) {
      // lost the race — someone else rotated it; treat as reuse
      throw new AppError(401, 'invalid_refresh', 'refresh token reuse detected');
    }
    await tx.refreshToken.create({
      data: {
        userId: existing.userId,
        tokenHash: hashRefreshToken(newToken),
        familyId: existing.familyId,
        expiresAt,
      },
    });
  });

  const accessToken = signAccessToken(existing.user.id, existing.user.tokenVersion);
  return { accessToken, refreshToken: newToken };
}

export async function revokeRefreshToken(presented: string): Promise<void> {
  const tokenHash = hashRefreshToken(presented);
  await prisma.refreshToken.updateMany({
    where: { tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllForUser(userId: string): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}