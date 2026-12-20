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

async function seedMeeting(userId: string) {
  const startedAt = new Date(Date.now() - 60_000);
  const endedAt = new Date();
  const meeting = await prisma.meeting.create({
    data: {
      userId,
      title: 'Export Test',
      sourceLang: 'en',
      targetLang: 'zh',
      status: 'completed',
      startedAt,
      endedAt,
    },
  });
  await prisma.segment.createMany({
    data: [
      { meetingId: meeting.id, seq: 0, startMs: 0, endMs: 2000, speaker: 'Alice', originalText: 'Hello world', translatedText: '你好世界' },
      { meetingId: meeting.id, seq: 1, startMs: 2000, endMs: 4000, speaker: 'Bob', originalText: 'Send report by Friday', translatedText: '周五前发送报告' },
    ],
  });
  await prisma.summary.create({
    data: { meetingId: meeting.id, tldr: 'Brief summary.', keyPoints: ['point one', 'point two'], keywords: ['report'] },
  });
  await prisma.actionItem.create({
    data: { meetingId: meeting.id, text: 'Send report by Friday', owner: 'Bob', dedupKey: 'send report by friday', status: 'confirmed', confidence: 0.9 },
  });
  return meeting.id;
}

describe('export', () => {
  it('exports markdown with title, summary, action items, transcript', async () => {
    const { accessToken, userId } = await activeUser('e1@example.com');
    const id = await seedMeeting(userId);

    const res = await request(app)
      .get(`/export/${id}?format=markdown`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(res.headers['content-type']).toMatch(/text\/markdown/);
    expect(res.headers['content-disposition']).toContain(`meeting-${id}.md`);
    expect(res.text).toContain('# Export Test');
    expect(res.text).toContain('## Summary');
    expect(res.text).toContain('Hello world');
    expect(res.text).toContain('你好世界');
    expect(res.text).toContain('[x] Send report by Friday');
  });

  it('exports SRT with numbered cues and timestamps', async () => {
    const { accessToken, userId } = await activeUser('e2@example.com');
    const id = await seedMeeting(userId);

    const res = await request(app)
      .get(`/export/${id}?format=srt`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(res.headers['content-type']).toMatch(/text\/plain/);
    expect(res.text).toContain('00:00:00,000 --> 00:00:02,000');
    expect(res.text).toContain('00:00:02,000 --> 00:00:04,000');
    expect(res.text).toMatch(/^1\n/);
  });

  it('exports JSON', async () => {
    const { accessToken, userId } = await activeUser('e3@example.com');
    const id = await seedMeeting(userId);

    const res = await request(app)
      .get(`/export/${id}?format=json`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body.id).toBe(id);
    expect(res.body.segments).toHaveLength(2);
  });

  it('rejects export while meeting is still recording', async () => {
    const { accessToken, userId } = await activeUser('e4@example.com');
    const meeting = await prisma.meeting.create({
      data: { userId, title: 'Recording', sourceLang: 'en', targetLang: 'zh', status: 'recording' },
    });
    await request(app)
      .get(`/export/${meeting.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(409);
  });

  it('user B cannot export user A meeting', async () => {
    const a = await activeUser('ea@example.com');
    const b = await activeUser('eb@example.com');
    const id = await seedMeeting(a.userId);
    await request(app).get(`/export/${id}`).set('Authorization', `Bearer ${b.accessToken}`).expect(404);
  });

  it('requires auth', async () => {
    await request(app).get('/export/00000000-0000-0000-0000-000000000000').expect(401);
  });
});