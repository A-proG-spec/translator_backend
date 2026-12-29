import { z } from 'zod';

export const RegisterSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(8).max(128),
}).strict();

export const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(128),
}).strict();

export const VerifyOtpSchema = z.object({
  email: z.string().trim().email(),
  code: z.string().regex(/^\d{6}$/, 'code must be 6 digits'),
}).strict();

export const ResendOtpSchema = z.object({
  email: z.string().trim().email(),
}).strict();

export const ForgotPasswordSchema = z.object({
  email: z.string().trim().email(),
}).strict();

export const ResetPasswordSchema = z.object({
  token: z.string().min(32),
  password: z.string().min(8).max(128),
}).strict();