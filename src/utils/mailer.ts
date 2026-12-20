import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_PORT === 465,
  auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
});

export async function sendOtpEmail(to: string, code: string): Promise<void> {
  if (env.NODE_ENV !== 'production') {
    logger.info({ to, code }, 'OTP (dev — not emailed)');
    return;
  }
  await transporter.sendMail({
    from: env.MAIL_FROM,
    to,
    subject: 'Your verification code',
    text: `Your verification code is ${code}. It expires in 10 minutes.`,
    html: `<p>Your verification code is <b>${code}</b>.</p><p>It expires in 10 minutes.</p>`,
  });
}