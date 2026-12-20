import 'dotenv/config';

if (process.env.NODE_ENV === 'test' && process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

const { beforeAll, afterAll } = await import('vitest');
const { prisma } = await import('../src/config/prisma.js');

beforeAll(async () => {
  await prisma.$queryRaw`SELECT 1`;
  // clean once at start, not before every test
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