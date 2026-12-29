import { Router } from 'express';
import { validateBody } from '../middleware/validate.js';
import { requireAuth } from '../middleware/auth.js';
import {
  loginLimiter,
  registerLimiter,
  verifyOtpLimiter,
  resendOtpLimiter,
  forgotPasswordLimiter,
  resetPasswordLimiter,
} from '../middleware/rateLimit.js';
import {
  RegisterSchema,
  LoginSchema,
  VerifyOtpSchema,
  ResendOtpSchema,
  ForgotPasswordSchema,
  ResetPasswordSchema,
} from '../controllers/authSchemas.js';
import * as authController from '../controllers/authController.js';

export const authRouter = Router();

authRouter.post('/register', registerLimiter, validateBody(RegisterSchema), authController.register);
authRouter.post('/verify-otp', verifyOtpLimiter, validateBody(VerifyOtpSchema), authController.verifyOtp);
authRouter.post('/resend-otp', resendOtpLimiter, validateBody(ResendOtpSchema), authController.resendOtp);
authRouter.post('/login', loginLimiter, validateBody(LoginSchema), authController.login);
authRouter.post('/refresh', authController.refresh);
authRouter.post('/logout', authController.logout);
authRouter.get('/me', requireAuth, authController.me);
authRouter.post('/forgot-password', forgotPasswordLimiter, validateBody(ForgotPasswordSchema), authController.forgotPassword);
authRouter.post('/reset-password', resetPasswordLimiter, validateBody(ResetPasswordSchema), authController.resetPassword);