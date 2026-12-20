import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { normalizeEmail } from '../utils/email.js';
import { hashPassword, verifyPassword, DUMMY_HASH } from '../utils/password.js';
import { generateOtp, hashOtp, verifyOtpHash } from '../utils/otp.js';
import { sendOtpEmail } from '../utils/mailer.js';
import { issueTokens, rotateRefreshToken, revokeRefreshToken } from './tokenService.js';


const OTP_TTL_MS = 10 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

async function issueRegistrationOtp(userId: string, email: string): Promise<void> {
  const code = generateOtp();
  const codeHash = hashOtp(code);

  await prisma.$transaction(async (tx) => {
    await tx.otpCode.updateMany({
      where: { userId, purpose: 'register', usedAt: null },
      data: { usedAt: new Date() },
    });
    await tx.otpCode.create({
      data: {
        userId,
        codeHash,
        purpose: 'register',
        expiresAt: new Date(Date.now() + OTP_TTL_MS),
      },
    });
  });

  await sendOtpEmail(email, code);
}

export async function register(rawEmail: string, password: string): Promise<void> {
  const email = normalizeEmail(rawEmail);

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.status === 'pending') {
      await issueRegistrationOtp(existing.id, email);
    }
    // active/suspended/deleted → silent success (no enumeration)
    return;
  }

  const passwordHash = await hashPassword(password);
  let user;
  try {
    user = await prisma.user.create({
      data: { email, passwordHash, status: 'pending' },
    });
  } catch (err) {
    if ((err as { code?: string }).code === 'P2002') return; // race → silent
    throw err;
  }

  await issueRegistrationOtp(user.id, email);
}

export async function verifyRegistrationOtp(rawEmail: string, code: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw new AppError(400, 'invalid_code', 'invalid or expired code');

  const otp = await prisma.otpCode.findFirst({
    where: { userId: user.id, purpose: 'register', usedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  if (!otp) throw new AppError(400, 'invalid_code', 'invalid or expired code');

  if (otp.expiresAt < new Date()) {
    throw new AppError(400, 'invalid_code', 'invalid or expired code');
  }
  if (otp.attempts >= MAX_OTP_ATTEMPTS) {
    throw new AppError(429, 'too_many_attempts', 'too many attempts');
  }

  if (!verifyOtpHash(code, otp.codeHash)) {
    await prisma.otpCode.update({
      where: { id: otp.id },
      data: { attempts: { increment: 1 } },
    });
    throw new AppError(400, 'invalid_code', 'invalid or expired code');
  }

  await prisma.$transaction(async (tx) => {
    const marked = await tx.otpCode.updateMany({
      where: { id: otp.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (marked.count === 0) {
      throw new AppError(400, 'invalid_code', 'invalid or expired code');
    }
    await tx.user.update({
      where: { id: user.id },
      data: { status: 'active' },
    });
  });
}

export async function resendRegistrationOtp(rawEmail: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || user.status !== 'pending') return; // silent
  await issueRegistrationOtp(user.id, email);
}

export async function login(rawEmail: string, password: string) {
  const email = normalizeEmail(rawEmail);
  const user = await prisma.user.findUnique({ where: { email } });

  const ok = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) {
    throw new AppError(401, 'invalid_credentials', 'email or password is incorrect');
  }
  if (user.status === 'pending') {
    throw new AppError(403, 'email_not_verified', 'verify your email first');
  }
  if (user.status !== 'active') {
    throw new AppError(401, 'invalid_credentials', 'email or password is incorrect');
  }

  const tokens = await issueTokens(user);
  return { ...tokens, user: { id: user.id, email: user.email } };
}

export async function refresh(presented: string) {
  return rotateRefreshToken(presented);
}

export async function logout(presented: string): Promise<void> {
  await revokeRefreshToken(presented);
}