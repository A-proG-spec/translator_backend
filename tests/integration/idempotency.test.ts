import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import { hashOtp } from '../../src/utils/otp.js';

const app = createApp();

async function createActiveUserAndLogin(email: string) {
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

describe('Idempotency-Key on meeting writes', () => {
  it('POST /meetings: replays cached response for same key and executes for different/missing keys', async () => {
    const { accessToken, userId } = await createActiveUserAndLogin('idem-create@example.com');
    const auth = { Authorization: `Bearer ${accessToken}` };
    const body = { title: 'Idempotent meeting', sourceLang: 'en', targetLang: 'zh' };

    const first = await request(app).post('/meetings').set(auth).set('Idempotency-Key', 'create-key-001').send(body).expect(201);
    const replay = await request(app).post('/meetings').set(auth).set('Idempotency-Key', 'create-key-001').send(body).expect(201);
    expect(replay.body).toEqual(first.body);
    expect(await prisma.meeting.count({ where: { userId } })).toBe(1);

    const different = await request(app).post('/meetings').set(auth).set('Idempotency-Key', 'create-key-002').send(body).expect(201);
    expect(different.body.meeting.id).not.toBe(first.body.meeting.id);
    expect(await prisma.meeting.count({ where: { userId } })).toBe(2);

    await request(app).post('/meetings').set(auth).send(body).expect(201);
    await request(app).post('/meetings').set(auth).send(body).expect(201);
    expect(await prisma.meeting.count({ where: { userId } })).toBe(4);
  });

  it('POST /meetings/:id/finalize: replays cached response for same key and executes for different/missing keys', async () => {
    const { accessToken, userId } = await createActiveUserAndLogin('idem-finalize@example.com');
    const auth = { Authorization: `Bearer ${accessToken}` };
    const create = () =>
      request(app).post('/meetings').set(auth).send({ title: 'Finalize me', sourceLang: 'en', targetLang: 'zh' }).expect(201);

    const m1 = (await create()).body.meeting.id as string;
    const first = await request(app)
      .post(`/meetings/${m1}/finalize`)
      .set(auth)
      .set('Idempotency-Key', 'finalize-key-001')
      .expect(200);
    expect(first.body.meeting.status).toBe('completed');

    // Without replay this would be a 409 (not in recording state).
    const replay = await request(app)
      .post(`/meetings/${m1}/finalize`)
      .set(auth)
      .set('Idempotency-Key', 'finalize-key-001')
      .expect(200);
    expect(replay.body).toEqual(first.body);

    // Missing key keeps the normal guarded behavior.
    await request(app).post(`/meetings/${m1}/finalize`).set(auth).expect(409);

    // Same key on another endpoint is a new execution (no cross-meeting cache hit).
    const m2 = (await create()).body.meeting.id as string;
    const other = await request(app)
      .post(`/meetings/${m2}/finalize`)
      .set(auth)
      .set('Idempotency-Key', 'finalize-key-002')
      .expect(200);
    expect(other.body.meeting.id).toBe(m2);

    expect(await prisma.meeting.count({ where: { userId, status: 'completed' } })).toBe(2);
  });

  it('rejects malformed Idempotency-Key values', async () => {
    const { accessToken } = await createActiveUserAndLogin('idem-invalid@example.com');
    await request(app)
      .post('/meetings')
      .set('Authorization', `Bearer ${accessToken}`)
      .set('Idempotency-Key', 'short')
      .send({ title: 'x', sourceLang: 'en', targetLang: 'zh' })
      .expect(400);
  });
});
