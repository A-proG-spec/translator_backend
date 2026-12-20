import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import { hashOtp } from '../../src/utils/otp.js';

const app = createApp();

async function activeUser(email: string) {
  await request(app).post('/auth/register').send({ email, password: 'password123' }).expect(200);
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  await prisma.otpCode.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
  await prisma.otpCode.create({
    data: { userId: user.id, codeHash: hashOtp('123456'), purpose: 'register', expiresAt: new Date(Date.now() + 600_000) },
  });
  await request(app).post('/auth/verify-otp').send({ email, code: '123456' }).expect(200);
  const login = await request(app).post('/auth/login').send({ email, password: 'password123' }).expect(200);
  return { accessToken: login.body.accessToken as string, userId: user.id };
}

describe('search', () => {
  it('finds segments by text, scoped to the user', async () => {
    const a = await activeUser('sa@example.com');
    const b = await activeUser('sb@example.com');

    const m1 = await prisma.meeting.create({
      data: { userId: a.userId, title: 'A meeting', sourceLang: 'en', targetLang: 'zh' },
    });
    await prisma.segment.create({
      data: { meetingId: m1.id, seq: 0, startMs: 0, endMs: 1000, originalText: 'budget review is important' },
    });

    const m2 = await prisma.meeting.create({
      data: { userId: b.userId, title: 'B meeting', sourceLang: 'en', targetLang: 'zh' },
    });
    await prisma.segment.create({
      data: { meetingId: m2.id, seq: 0, startMs: 0, endMs: 1000, originalText: 'budget review secret' },
    });

    const resA = await request(app)
      .get('/search?q=budget')
      .set('Authorization', `Bearer ${a.accessToken}`)
      .expect(200);
    expect(resA.body.results).toHaveLength(1);
    expect(resA.body.results[0].meeting_id).toBe(m1.id);

    const resB = await request(app)
      .get('/search?q=budget')
      .set('Authorization', `Bearer ${b.accessToken}`)
      .expect(200);
    expect(resB.body.results).toHaveLength(1);
    expect(resB.body.results[0].meeting_id).toBe(m2.id);
  });

  it('rejects empty / overlong query', async () => {
    const { accessToken } = await activeUser('sq@example.com');
    await request(app).get('/search?q=').set('Authorization', `Bearer ${accessToken}`).expect(400);
    await request(app).get(`/search?q=${'a'.repeat(201)}`).set('Authorization', `Bearer ${accessToken}`).expect(400);
  });

  it('requires auth', async () => {
    await request(app).get('/search?q=budget').expect(401);
  });
});