import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { normalizeEmail } from '../utils/email.js';
import { hashPassword } from '../utils/password.js';
import {
  generatePasswordResetToken,
  hashPasswordResetToken,
  timingSafeEqualHex,
} from '../utils/passwordReset.js';
import { sendPasswordResetEmail } from '../utils/mailer.js';

const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;
const INVALID_TOKEN = 'invalid or expired reset token';

export async function requestPasswordReset(rawEmail: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, status: true },
  });
  // No enumeration: unknown or non-active users get the same generic success.
  if (!user || user.status !== 'active') return;

  const rawToken = generatePasswordResetToken();
  const tokenHash = hashPasswordResetToken(rawToken);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.passwordReset.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: now },
    });
    await tx.passwordReset.create({
      data: {
        userId: user.id,
        tokenHash,
        expiresAt: new Date(now.getTime() + RESET_TOKEN_TTL_MS),
      },
    });
  });

  await sendPasswordResetEmail(email, rawToken);
}

export async function resetPassword(rawToken: string, newPassword: string): Promise<void> {
  const tokenHash = hashPasswordResetToken(rawToken);
  const existing = await prisma.passwordReset.findUnique({ where: { tokenHash } });
  if (
    !existing ||
    existing.usedAt ||
    existing.expiresAt < new Date() ||
    !timingSafeEqualHex(tokenHash, existing.tokenHash)
  ) {
    throw new AppError(400, 'invalid_token', INVALID_TOKEN);
  }

  const passwordHash = await hashPassword(newPassword);
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.passwordReset.updateMany({
      where: { id: existing.id, usedAt: null },
      data: { usedAt: now },
    });
    if (claimed.count === 0) {
      throw new AppError(400, 'invalid_token', INVALID_TOKEN);
    }
    // Single-use: invalidate any sibling reset tokens issued for this user.
    await tx.passwordReset.updateMany({
      where: { userId: existing.userId, usedAt: null },
      data: { usedAt: now },
    });
    await tx.user.update({
      where: { id: existing.userId },
      data: { passwordHash, tokenVersion: { increment: 1 } },
    });
    await tx.refreshToken.updateMany({
      where: { userId: existing.userId, revokedAt: null },
      data: { revokedAt: now },
    });
  });
}
