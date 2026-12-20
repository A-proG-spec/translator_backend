import { describe, it, expect } from 'vitest';
import { prisma } from '../../src/config/prisma.js';

describe('finalize idempotency', () => {
  it('parallel finalize → only one transitions recording→finalizing', async () => {
    const user = await prisma.user.create({
      data: { email: 'fin@example.com', passwordHash: 'x', status: 'active' },
    });
    const meeting = await prisma.meeting.create({
      data: { userId: user.id, title: 'F', sourceLang: 'en', targetLang: 'zh', status: 'recording' },
    });

    const attempts = await Promise.all(
      Array.from({ length: 5 }, () =>
        prisma.meeting.updateMany({
          where: { id: meeting.id, status: 'recording' },
          data: { status: 'finalizing' },
        }),
      ),
    );

    const succeeded = attempts.filter((a) => a.count === 1).length;
    expect(succeeded).toBe(1);

    const after = await prisma.meeting.findUniqueOrThrow({ where: { id: meeting.id } });
    expect(after.status).toBe('finalizing');
  });
});