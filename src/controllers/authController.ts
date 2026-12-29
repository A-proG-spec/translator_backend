import type { Request, Response, NextFunction } from 'express';
import * as authService from '../services/authService.js';
import * as passwordResetService from '../services/passwordResetService.js';
import { env } from '../config/env.js';

const REFRESH_COOKIE = 'refreshToken';

const refreshCookieOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production',
  sameSite: 'strict' as const,
  path: '/auth/refresh',
  maxAge: 7 * 24 * 60 * 60 * 1000,
};

export async function register(req: Request, res: Response, next: NextFunction) {
  try {
    const { email, password } = req.body as { email: string; password: string };
    await authService.register(email, password);
    res.status(200).json({ message: 'If the email is valid, a verification code has been sent.' });
  } catch (err) { next(err); }
}

export async function verifyOtp(req: Request, res: Response, next: NextFunction) {
  try {
    const { email, code } = req.body as { email: string; code: string };
    await authService.verifyRegistrationOtp(email, code);
    res.status(200).json({ message: 'Email verified. You can now log in.' });
  } catch (err) { next(err); }
}

export async function resendOtp(req: Request, res: Response, next: NextFunction) {
  try {
    const { email } = req.body as { email: string };
    await authService.resendRegistrationOtp(email);
    res.status(200).json({ message: 'If the email is valid, a verification code has been sent.' });
  } catch (err) { next(err); }
}

export async function login(req: Request, res: Response, next: NextFunction) {
  try {
    const { email, password } = req.body as { email: string; password: string };
    const result = await authService.login(email, password);
    res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOptions);
    res.json({ accessToken: result.accessToken, user: result.user });
  } catch (err) { next(err); }
}

export async function refresh(req: Request, res: Response, next: NextFunction) {
  try {
    const presented = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (!presented) {
      res.status(401).json({ error: 'invalid_refresh' });
      return;
    }
    const result = await authService.refresh(presented);
    res.cookie(REFRESH_COOKIE, result.refreshToken, refreshCookieOptions);
    res.json({ accessToken: result.accessToken });
  } catch (err) { next(err); }
}

export async function logout(req: Request, res: Response, next: NextFunction) {
  try {
    const presented = req.cookies?.[REFRESH_COOKIE] as string | undefined;
    if (presented) await authService.logout(presented);
    res.clearCookie(REFRESH_COOKIE, { path: '/auth/refresh' });
    res.status(204).end();
  } catch (err) { next(err); }
}

export async function me(req: Request, res: Response) {
  res.json({ user: req.user });
}

export async function forgotPassword(req: Request, res: Response, next: NextFunction) {
  try {
    const { email } = req.body as { email: string };
    await passwordResetService.requestPasswordReset(email);
    res.status(200).json({ message: 'If the email is valid, a password reset link has been sent.' });
  } catch (err) { next(err); }
}

export async function resetPassword(req: Request, res: Response, next: NextFunction) {
  try {
    const { token, password } = req.body as { token: string; password: string };
    await passwordResetService.resetPassword(token, password);
    res.status(200).json({ message: 'Password has been reset.' });
  } catch (err) { next(err); }
}