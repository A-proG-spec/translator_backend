import { describe, it, expect } from 'vitest';
import { prisma } from '../../src/config/prisma.js';

describe('segment idempotency', () => {
  it('UNIQUE(meeting_id, seq) rejects duplicate insert', async () => {
    const user = await prisma.user.create({
      data: { email: 'seg@example.com', passwordHash: 'x', status: 'active' },
    });
    const meeting = await prisma.meeting.create({
      data: { userId: user.id, title: 'M', sourceLang: 'en', targetLang: 'zh' },
    });

    await prisma.segment.create({
      data: { meetingId: meeting.id, seq: 0, startMs: 0, endMs: 1000, originalText: 'first' },
    });

    await expect(
      prisma.segment.create({
        data: { meetingId: meeting.id, seq: 0, startMs: 0, endMs: 1000, originalText: 'duplicate' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });

    const count = await prisma.segment.count({ where: { meetingId: meeting.id } });
    expect(count).toBe(1);
  });

  it('upsert on (meeting_id, seq) is idempotent', async () => {
    const user = await prisma.user.create({
      data: { email: 'seg2@example.com', passwordHash: 'x', status: 'active' },
    });
    const meeting = await prisma.meeting.create({
      data: { userId: user.id, title: 'M2', sourceLang: 'en', targetLang: 'zh' },
    });

    const args = {
      where: { meetingId_seq: { meetingId: meeting.id, seq: 0 } },
      create: { meetingId: meeting.id, seq: 0, startMs: 0, endMs: 1000, originalText: 'x' },
      update: {},
    };
    await prisma.segment.upsert(args);
    await prisma.segment.upsert(args);
    expect(await prisma.segment.count({ where: { meetingId: meeting.id } })).toBe(1);
  });
});