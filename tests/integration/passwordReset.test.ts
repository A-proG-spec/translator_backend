import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import { hashOtp } from '../../src/utils/otp.js';
import { generatePasswordResetToken, hashPasswordResetToken } from '../../src/utils/passwordReset.js';

const app = createApp();

const GENERIC_MESSAGE = 'If the email is valid, a password reset link has been sent.';

async function activeUser(email: string) {
  await request(app).post('/auth/register').send({ email, password: 'password123' }).expect(200);
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  await prisma.otpCode.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
  await prisma.otpCode.create({
    data: { userId: user.id, codeHash: hashOtp('123456'), purpose: 'register', expiresAt: new Date(Date.now() + 600_000) },
  });
  await request(app).post('/auth/verify-otp').send({ email, code: '123456' }).expect(200);
  const login = await request(app).post('/auth/login').send({ email, password: 'password123' }).expect(200);
  const cookie = (login.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refreshToken='))!;
  return {
    accessToken: login.body.accessToken as string,
    refreshCookie: cookie.split(';')[0]!,
    userId: user.id,
  };
}

/** Simulates delivering the emailed reset link by inserting a known token hash. */
async function insertKnownResetToken(userId: string, opts: { rawToken?: string; expiresAt?: Date } = {}) {
  const rawToken = opts.rawToken ?? generatePasswordResetToken();
  await prisma.passwordReset.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
  await prisma.passwordReset.create({
    data: {
      userId,
      tokenHash: hashPasswordResetToken(rawToken),
      expiresAt: opts.expiresAt ?? new Date(Date.now() + 30 * 60_000),
    },
  });
  return rawToken;
}

describe('password reset', () => {
  it('forgot → hashed token created; reset changes password and invalidates existing sessions', async () => {
    const { accessToken, refreshCookie, userId } = await activeUser('reset@example.com');

    const forgot = await request(app).post('/auth/forgot-password').send({ email: 'RESET@example.com' }).expect(200);
    expect(forgot.body.message).toBe(GENERIC_MESSAGE);

    const rows = await prisma.passwordReset.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0]!.usedAt).toBeNull();
    expect(rows[0]!.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);

    // A second request invalidates previous unused tokens.
    await request(app).post('/auth/forgot-password').send({ email: 'reset@example.com' }).expect(200);
    const afterSecond = await prisma.passwordReset.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
    expect(afterSecond).toHaveLength(2);
    expect(afterSecond[0]!.usedAt).toBeInstanceOf(Date);
    expect(afterSecond[1]!.usedAt).toBeNull();

    const token = await insertKnownResetToken(userId);
    const reset = await request(app)
      .post('/auth/reset-password')
      .send({ token, password: 'brand-new-password' })
      .expect(200);
    expect(reset.body.message).toBeTruthy();

    const dbUser = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(dbUser.tokenVersion).toBe(1);
    const resetRow = await prisma.passwordReset.findUniqueOrThrow({ where: { tokenHash: hashPasswordResetToken(token) } });
    expect(resetRow.usedAt).toBeInstanceOf(Date);
    expect(await prisma.passwordReset.count({ where: { userId, usedAt: null } })).toBe(0);

    await request(app).post('/auth/login').send({ email: 'reset@example.com', password: 'brand-new-password' }).expect(200);
    await request(app).post('/auth/login').send({ email: 'reset@example.com', password: 'password123' }).expect(401);
    await request(app).post('/auth/refresh').set('Cookie', refreshCookie).expect(401);
    await request(app).get('/auth/me').set('Authorization', `Bearer ${accessToken}`).expect(401);
  });

  it('forgot for unknown or pending email returns the same generic response and creates no row', async () => {
    const unknown = await request(app).post('/auth/forgot-password').send({ email: 'nobody@example.com' }).expect(200);
    expect(unknown.body.message).toBe(GENERIC_MESSAGE);
    expect(await prisma.user.count({ where: { email: 'nobody@example.com' } })).toBe(0);

    await request(app).post('/auth/register').send({ email: 'pending@example.com', password: 'password123' }).expect(200);
    const pendingUser = await prisma.user.findUniqueOrThrow({ where: { email: 'pending@example.com' } });
    const pending = await request(app).post('/auth/forgot-password').send({ email: 'pending@example.com' }).expect(200);
    expect(pending.body.message).toBe(GENERIC_MESSAGE);
    expect(await prisma.passwordReset.count({ where: { userId: pendingUser.id } })).toBe(0);
  });

  it('rejects invalid, expired and already-used tokens', async () => {
    const { userId } = await activeUser('invalid@example.com');
    const invalid = await request(app)
      .post('/auth/reset-password')
      .send({ token: 'f'.repeat(64), password: 'newpassword123' })
      .expect(400);
    expect(invalid.body.error).toBe('invalid_token');

    const expiredToken = await insertKnownResetToken(userId, { expiresAt: new Date(Date.now() - 1000) });
    const expired = await request(app)
      .post('/auth/reset-password')
      .send({ token: expiredToken, password: 'newpassword123' })
      .expect(400);
    expect(expired.body.error).toBe('invalid_token');

    const usedToken = await insertKnownResetToken(userId);
    await prisma.passwordReset.update({
      where: { tokenHash: hashPasswordResetToken(usedToken) },
      data: { usedAt: new Date() },
    });
    const used = await request(app)
      .post('/auth/reset-password')
      .send({ token: usedToken, password: 'newpassword123' })
      .expect(400);
    expect(used.body.error).toBe('invalid_token');
  });

  it('concurrent reset with the same token → exactly one 200 and one 400', async () => {
    const { userId } = await activeUser('racereset@example.com');
    const token = await insertKnownResetToken(userId);
    const passwords = ['winner-password-1', 'winner-password-2'];

    const results = await Promise.all(
      passwords.map((password) =>
        request(app).post('/auth/reset-password').send({ token, password }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    const winner = results.findIndex((r) => r.status === 200);
    const loser = 1 - winner;

    await request(app)
      .post('/auth/login')
      .send({ email: 'racereset@example.com', password: passwords[winner] })
      .expect(200);
    await request(app)
      .post('/auth/login')
      .send({ email: 'racereset@example.com', password: passwords[loser] })
      .expect(401);
  });

  it('validates strict request bodies', async () => {
    await request(app)
      .post('/auth/forgot-password')
      .send({ email: 'valid@example.com', extra: true })
      .expect(400);
    await request(app)
      .post('/auth/forgot-password')
      .send({ email: 'not-an-email' })
      .expect(400);
    await request(app)
      .post('/auth/reset-password')
      .send({ token: 'short', password: 'newpassword123' })
      .expect(400);
    await request(app)
      .post('/auth/reset-password')
      .send({ token: 'a'.repeat(64), password: 'newpassword123', extra: true })
      .expect(400);
  });

  it('rate limits forgot-password after 3 requests per ip+email', async () => {
    for (let i = 0; i < 3; i++) {
      await request(app).post('/auth/forgot-password').send({ email: 'limit@example.com' }).expect(200);
    }
    const limited = await request(app)
      .post('/auth/forgot-password')
      .send({ email: 'limit@example.com' })
      .expect(429);
    expect(limited.body.error).toBe('too_many_attempts');
  });
});
