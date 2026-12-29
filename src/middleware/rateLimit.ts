import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/env.js';

export const globalLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX,
  standardHeaders: true,
  legacyHeaders: false,
});

const keyIpEmail = (req: { ip?: string; body?: { email?: string } }) =>
  `${ipKeyGenerator(req.ip ?? '')}:${String(req.body?.email ?? '').trim().toLowerCase()}`;

export const loginLimiter = rateLimit({
  windowMs: 15 * 60_000, max: 5, standardHeaders: true, legacyHeaders: false,
  keyGenerator: keyIpEmail, message: { error: 'too_many_attempts' },
});

export const registerLimiter = rateLimit({
  windowMs: 60 * 60_000, max: 10, standardHeaders: true, legacyHeaders: false,
  message: { error: 'too_many_attempts' },
});

export const verifyOtpLimiter = rateLimit({
  windowMs: 15 * 60_000, max: 10, standardHeaders: true, legacyHeaders: false,
  keyGenerator: keyIpEmail, message: { error: 'too_many_attempts' },
});

export const resendOtpLimiter = rateLimit({
  windowMs: 60 * 60_000, max: 5, standardHeaders: true, legacyHeaders: false,
  keyGenerator: keyIpEmail, message: { error: 'too_many_attempts' },
});

export const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60_000, max: 3, standardHeaders: true, legacyHeaders: false,
  keyGenerator: keyIpEmail, message: { error: 'too_many_attempts' },
});

const keyIpToken = (req: { ip?: string; body?: { token?: string } }) =>
  `${ipKeyGenerator(req.ip ?? '')}:${String(req.body?.token ?? '').slice(0, 64)}`;

export const resetPasswordLimiter = rateLimit({
  windowMs: 60 * 60_000, max: 5, standardHeaders: true, legacyHeaders: false,
  keyGenerator: keyIpToken, message: { error: 'too_many_attempts' },
});

export const meetingsWriteLimiter = rateLimit({
  windowMs: 60 * 60_000, max: 60, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req: { ip?: string; user?: { id: string } }) =>
    req.user?.id ?? ipKeyGenerator(req.ip ?? ''),
  message: { error: 'too_many_requests' },
});