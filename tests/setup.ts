import 'dotenv/config';

if (process.env.NODE_ENV === 'test' && process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

import { beforeAll, beforeEach, afterAll } from 'vitest';
import { prisma } from '../src/config/prisma.js';

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
});

beforeEach(async ({ task }) => {
  // pure unit tests don't touch the DB — skip cleanup
  if (task.file.name.includes('/tests/unit/')) return;
  await prisma.$transaction([
    prisma.idempotencyKey.deleteMany(),
    prisma.actionItem.deleteMany(),
    prisma.summary.deleteMany(),
    prisma.segment.deleteMany(),
    prisma.meeting.deleteMany(),
    prisma.otpCode.deleteMany(),
    prisma.passwordReset.deleteMany(),
    prisma.refreshToken.deleteMany(),
    prisma.user.deleteMany(),
  ]);
});

afterAll(async () => {
  await prisma.$disconnect();
});