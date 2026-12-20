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
  const code = '123456';
  await prisma.otpCode.create({
    data: { userId: user.id, codeHash: hashOtp(code), purpose: 'register', expiresAt: new Date(Date.now() + 600_000) },
  });
  await request(app).post('/auth/verify-otp').send({ email, code }).expect(200);
  const login = await request(app).post('/auth/login').send({ email, password: 'password123' }).expect(200);
  return { accessToken: login.body.accessToken as string, userId: user.id };
}

describe('meetings', () => {
  it('create → list → get → update → delete', async () => {
    const { accessToken } = await createActiveUserAndLogin('m1@example.com');

    const created = await request(app)
      .post('/meetings')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ title: 'Q3 Planning', sourceLang: 'en', targetLang: 'zh' })
      .expect(201);
    const meetingId = created.body.meeting.id as string;

    const list = await request(app)
      .get('/meetings')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].id).toBe(meetingId);

    const got = await request(app)
      .get(`/meetings/${meetingId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(got.body.meeting.title).toBe('Q3 Planning');

    const updated = await request(app)
      .patch(`/meetings/${meetingId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ title: 'Q3 Planning v2' })
      .expect(200);
    expect(updated.body.meeting.title).toBe('Q3 Planning v2');

    await request(app)
      .delete(`/meetings/${meetingId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(204);

    await request(app)
      .get(`/meetings/${meetingId}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(404);
  });

  it('user B cannot read/update/delete user A meeting', async () => {
    const a = await createActiveUserAndLogin('a@example.com');
    const b = await createActiveUserAndLogin('b@example.com');

    const created = await request(app)
      .post('/meetings')
      .set('Authorization', `Bearer ${a.accessToken}`)
      .send({ title: 'A secret', sourceLang: 'en', targetLang: 'zh' })
      .expect(201);
    const id = created.body.meeting.id as string;

    await request(app).get(`/meetings/${id}`).set('Authorization', `Bearer ${b.accessToken}`).expect(404);
    await request(app).patch(`/meetings/${id}`).set('Authorization', `Bearer ${b.accessToken}`).send({ title: 'hacked' }).expect(404);
    await request(app).delete(`/meetings/${id}`).set('Authorization', `Bearer ${b.accessToken}`).expect(404);
  });

  it('requires auth', async () => {
    await request(app).get('/meetings').expect(401);
    await request(app).post('/meetings').send({ title: 'x', sourceLang: 'en', targetLang: 'zh' }).expect(401);
  });

  it('rejects invalid language codes and unknown fields', async () => {
    const { accessToken } = await createActiveUserAndLogin('v@example.com');
    await request(app)
      .post('/meetings')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ title: 'x', sourceLang: 'ENGLISH', targetLang: 'zh' })
      .expect(400);
    await request(app)
      .post('/meetings')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ title: 'x', sourceLang: 'en', targetLang: 'zh', evil: true })
      .expect(400);
  });

  it('finalize is idempotent and guarded by state', async () => {
    const { accessToken } = await createActiveUserAndLogin('f@example.com');
    const created = await request(app)
      .post('/meetings')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ title: 'F', sourceLang: 'en', targetLang: 'zh' })
      .expect(201);
    const id = created.body.meeting.id as string;

    // first finalize: recording → finalizing
    await request(app).post(`/meetings/${id}/finalize`).set('Authorization', `Bearer ${accessToken}`).expect(200);

    // second finalize: status is now finalizing, not recording → 409
    await request(app).post(`/meetings/${id}/finalize`).set('Authorization', `Bearer ${accessToken}`).expect(409);
  });

  it('update segment and action item (ownership enforced)', async () => {
    const { accessToken, userId } = await createActiveUserAndLogin('s@example.com');
    const created = await request(app)
      .post('/meetings')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ title: 'S', sourceLang: 'en', targetLang: 'zh' })
      .expect(201);
    const meetingId = created.body.meeting.id as string;

    const seg = await prisma.segment.create({
      data: { meetingId, seq: 0, startMs: 0, endMs: 1000, originalText: 'hello world' },
    });
    const ai = await prisma.actionItem.create({
      data: { meetingId, segmentId: seg.id, text: 'send report', dedupKey: 'send report', status: 'suggested', confidence: 0.8 },
    });

    const segRes = await request(app)
      .patch(`/meetings/${meetingId}/segments/${seg.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ editedText: 'hello world (edited)', speaker: 'Alice' })
      .expect(200);
    expect(segRes.body.segment.editedText).toBe('hello world (edited)');
    expect(segRes.body.segment.isEdited).toBe(true);

    const aiRes = await request(app)
      .patch(`/meetings/${meetingId}/action-items/${ai.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ status: 'confirmed', owner: 'Alice' })
      .expect(200);
    expect(aiRes.body.actionItem.status).toBe('confirmed');

    // confirming again → 409 (already decided)
    await request(app)
      .patch(`/meetings/${meetingId}/action-items/${ai.id}`)
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ status: 'dismissed' })
      .expect(409);

    // ensure userId used (avoid unused var lint)
    expect(userId).toBeTruthy();
  });
});