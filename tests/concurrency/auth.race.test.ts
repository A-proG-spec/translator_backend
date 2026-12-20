import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { prisma } from '../../src/config/prisma.js';

const app = createApp();

describe('auth concurrency', () => {
  it('parallel register with same email → one user, both 200', async () => {
    const email = 'race@example.com';
    const [r1, r2, r3] = await Promise.all([
      request(app).post('/auth/register').send({ email, password: 'password123' }),
      request(app).post('/auth/register').send({ email, password: 'password123' }),
      request(app).post('/auth/register').send({ email, password: 'password123' }),
    ]);
    expect([r1.status, r2.status, r3.status].every((s) => s === 200)).toBe(true);
    const count = await prisma.user.count({ where: { email } });
    expect(count).toBe(1);
  });
});