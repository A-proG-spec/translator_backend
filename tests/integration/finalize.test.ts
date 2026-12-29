import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';
import { hashOtp } from '../../src/utils/otp.js';

let failSummary = false;
vi.mock('../../src/services/summaryService.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/services/summaryService.js')>();
  return {
    ...actual,
    generateSummaryForMeeting: (meetingId: string) => {
      if (failSummary) throw new Error('summary generation forced failure');
      return actual.generateSummaryForMeeting(meetingId);
    },
  };
});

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

async function seedMeeting(userId: string, title: string) {
  return prisma.meeting.create({
    data: { userId, title, sourceLang: 'en', targetLang: 'zh', status: 'recording' },
  });
}

const SEGMENTS = [
  'The team discussed the quarterly roadmap and budget priorities.',
  'Alice will send the report by Friday.',
  'We need to review the deployment checklist before the release.',
  'Bob will send the report by Friday.',
  'The team agreed on the release timeline and customer communication plan.',
];

async function seedSegments(meetingId: string, texts: string[]) {
  for (const [i, text] of texts.entries()) {
    await prisma.segment.create({
      data: { meetingId, seq: i, startMs: i * 1000, endMs: (i + 1) * 1000, originalText: text },
    });
  }
}

describe('finalize', () => {
  it('generates summary + action items, sets completed and endedAt', async () => {
    const { accessToken, userId } = await createActiveUserAndLogin('fin1@example.com');
    const meeting = await seedMeeting(userId, 'Planning');
    await seedSegments(meeting.id, SEGMENTS);

    const res = await request(app)
      .post(`/meetings/${meeting.id}/finalize`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body.meeting.status).toBe('completed');
    expect(res.body.meeting.endedAt).toBeTruthy();
    expect(res.body.meeting.segments).toHaveLength(SEGMENTS.length);
    expect(res.body.meeting.summary).toBeTruthy();
    expect(typeof res.body.meeting.summary.tldr).toBe('string');
    expect(res.body.meeting.summary.tldr.length).toBeGreaterThan(0);
    // MMR picks 3 for TLDR, so keyPoints require >3 sentences.
    expect(res.body.meeting.summary.keyPoints.length).toBeGreaterThan(0);
    expect(res.body.meeting.summary.keywords.length).toBeGreaterThan(0);

    // Two "send the report" variants + one "need to review" cue → 3 unique dedupKeys.
    expect(res.body.meeting.actionItems).toHaveLength(3);
    expect(res.body.meeting.actionItems.every((a: { status: string }) => a.status === 'suggested')).toBe(true);
    const assigned = res.body.meeting.actionItems.find((a: { text: string }) => a.text.startsWith('Alice will'));
    expect(assigned.owner).toBe('Alice');
    expect(assigned.dueDate).toBeTruthy();
    expect(Number(assigned.confidence)).toBeGreaterThan(0);

    const dbMeeting = await prisma.meeting.findUniqueOrThrow({
      where: { id: meeting.id },
      include: { summary: true, actionItems: true },
    });
    expect(dbMeeting.status).toBe('completed');
    expect(dbMeeting.endedAt).toBeInstanceOf(Date);
    expect(dbMeeting.summary?.tldr).toBe(res.body.meeting.summary.tldr);
    expect(dbMeeting.actionItems).toHaveLength(3);

    // Second finalize is rejected; no duplicate action items.
    await request(app)
      .post(`/meetings/${meeting.id}/finalize`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(409);
    expect(await prisma.actionItem.count({ where: { meetingId: meeting.id } })).toBe(3);
  });

  it('does not allow finalizing another user meeting', async () => {
    const a = await createActiveUserAndLogin('fina@example.com');
    const b = await createActiveUserAndLogin('finb@example.com');
    const meeting = await seedMeeting(a.userId, 'A private meeting');

    await request(app)
      .post(`/meetings/${meeting.id}/finalize`)
      .set('Authorization', `Bearer ${b.accessToken}`)
      .expect(404);
  });

  it('concurrent finalize → exactly one 200 and one 409, no duplicate action items', async () => {
    const { accessToken, userId } = await createActiveUserAndLogin('finrace@example.com');
    const meeting = await seedMeeting(userId, 'Race');
    await seedSegments(meeting.id, SEGMENTS);

    const results = await Promise.all([
      request(app).post(`/meetings/${meeting.id}/finalize`).set('Authorization', `Bearer ${accessToken}`),
      request(app).post(`/meetings/${meeting.id}/finalize`).set('Authorization', `Bearer ${accessToken}`),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const winner = results.find((r) => r.status === 200)!;
    expect(winner.body.meeting.status).toBe('completed');
    expect(winner.body.meeting.summary).toBeTruthy();
    expect(winner.body.meeting.actionItems).toHaveLength(3);

    const after = await prisma.meeting.findUniqueOrThrow({ where: { id: meeting.id } });
    expect(after.status).toBe('completed');
    expect(after.endedAt).toBeInstanceOf(Date);
    expect(await prisma.actionItem.count({ where: { meetingId: meeting.id } })).toBe(3);
    expect(await prisma.summary.count({ where: { meetingId: meeting.id } })).toBe(1);
  });

  it('completes even if summary generation fails (no stuck finalizing)', async () => {
    const { accessToken, userId } = await createActiveUserAndLogin('finerr@example.com');
    const meeting = await seedMeeting(userId, 'Failure path');
    failSummary = true;
    try {
      const res = await request(app)
        .post(`/meetings/${meeting.id}/finalize`)
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200);
      expect(res.body.meeting.status).toBe('completed');
      expect(res.body.meeting.summary).toBeNull();
      expect(res.body.meeting.endedAt).toBeTruthy();
    } finally {
      failSummary = false;
    }
  });
});
