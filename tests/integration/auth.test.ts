import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import { generateOtp, hashOtp } from '../../src/utils/otp.js';

const app = createApp();

async function registerAndGetOtp(email: string, password = 'password123'): Promise<string> {
  await request(app).post('/auth/register').send({ email, password }).expect(200);
  const user = await prisma.user.findUniqueOrThrow({ where: { email: email.toLowerCase() } });
  const otp = await prisma.otpCode.findFirstOrThrow({
    where: { userId: user.id, purpose: 'register', usedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  // We can't read the plaintext OTP from DB (it's hashed). For tests, override:
  // easiest: re-issue a known code by inserting directly. See helper below.
  return otp.codeHash;
}

describe('auth', () => {
  it('register → pending user + OTP row', async () => {
    await request(app).post('/auth/register').send({ email: 'a@example.com', password: 'password123' }).expect(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'a@example.com' } });
    expect(user.status).toBe('pending');
    const otpCount = await prisma.otpCode.count({ where: { userId: user.id, purpose: 'register' } });
    expect(otpCount).toBe(1);
  });

  it('login before verification → 403', async () => {
    await request(app).post('/auth/register').send({ email: 'b@example.com', password: 'password123' }).expect(200);
    await request(app).post('/auth/login').send({ email: 'b@example.com', password: 'password123' }).expect(403);
  });

  it('verify with wrong code → 400, then correct code activates', async () => {
    await request(app).post('/auth/register').send({ email: 'c@example.com', password: 'password123' }).expect(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'c@example.com' } });

    // wrong code
    await request(app).post('/auth/verify-otp').send({ email: 'c@example.com', code: '000000' }).expect(400);

    // insert a known OTP code (bypass email) — mark old one used first
    await prisma.otpCode.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    const known = '123456';
    await prisma.otpCode.create({
      data: { userId: user.id, codeHash: hashOtp(known), purpose: 'register', expiresAt: new Date(Date.now() + 600_000) },
    });

    await request(app).post('/auth/verify-otp').send({ email: 'c@example.com', code: known }).expect(200);
    const activated = await prisma.user.findUniqueOrThrow({ where: { email: 'c@example.com' } });
    expect(activated.status).toBe('active');
  });

  it('login works after verification and returns access token + refresh cookie', async () => {
    await request(app).post('/auth/register').send({ email: 'd@example.com', password: 'password123' }).expect(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'd@example.com' } });
    await prisma.otpCode.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    const known = '654321';
    await prisma.otpCode.create({
      data: { userId: user.id, codeHash: hashOtp(known), purpose: 'register', expiresAt: new Date(Date.now() + 600_000) },
    });
    await request(app).post('/auth/verify-otp').send({ email: 'd@example.com', code: known }).expect(200);

    const res = await request(app).post('/auth/login').send({ email: 'd@example.com', password: 'password123' }).expect(200);
    expect(typeof res.body.accessToken).toBe('string');
    const cookies = res.headers['set-cookie'] as unknown as string[] | undefined;
    expect(cookies?.some((c) => c.startsWith('refreshToken='))).toBe(true);

    // /me works with access token
    const me = await request(app).get('/auth/me').set('Authorization', `Bearer ${res.body.accessToken}`).expect(200);
    expect(me.body.user.email).toBe('d@example.com');
  });

  it('refresh rotation + reuse detection', async () => {
    await request(app).post('/auth/register').send({ email: 'e@example.com', password: 'password123' }).expect(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'e@example.com' } });
    await prisma.otpCode.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    const known = '111222';
    await prisma.otpCode.create({
      data: { userId: user.id, codeHash: hashOtp(known), purpose: 'register', expiresAt: new Date(Date.now() + 600_000) },
    });
    await request(app).post('/auth/verify-otp').send({ email: 'e@example.com', code: known }).expect(200);

    const loginRes = await request(app).post('/auth/login').send({ email: 'e@example.com', password: 'password123' }).expect(200);
    const cookie = (loginRes.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refreshToken='))!;
    const refreshToken = cookie.split(';')[0]!.split('=')[1]!;

    // first refresh → new token
    const r1 = await request(app).post('/auth/refresh').set('Cookie', `refreshToken=${refreshToken}`).expect(200);
    expect(typeof r1.body.accessToken).toBe('string');

    // reuse old token → 401 + family revoked
    await request(app).post('/auth/refresh').set('Cookie', `refreshToken=${refreshToken}`).expect(401);
  });

  it('duplicate register race → one user, both 200', async () => {
    const [r1, r2] = await Promise.all([
      request(app).post('/auth/register').send({ email: 'race@example.com', password: 'password123' }),
      request(app).post('/auth/register').send({ email: 'race@example.com', password: 'password123' }),
    ]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const count = await prisma.user.count({ where: { email: 'race@example.com' } });
    expect(count).toBe(1);
  });

  it('login with uppercase/whitespace email works', async () => {
    await request(app).post('/auth/register').send({ email: 'Case@Test.com', password: 'password123' }).expect(200);
    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'case@test.com' } });
    await prisma.otpCode.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    await prisma.otpCode.create({
      data: { userId: user.id, codeHash: hashOtp('999888'), purpose: 'register', expiresAt: new Date(Date.now() + 600_000) },
    });
    await request(app).post('/auth/verify-otp').send({ email: '  CASE@TEST.COM  ', code: '999888' }).expect(200);
    await request(app).post('/auth/login').send({ email: '  CASE@TEST.COM  ', password: 'password123' }).expect(200);
  });
});