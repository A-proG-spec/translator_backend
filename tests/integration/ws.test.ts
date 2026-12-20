import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import WebSocket from 'ws';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { attachWebSocketServer } from '../../src/ws/stream.js';
import { prisma } from '../../src/config/prisma.js';
import { hashOtp } from '../../src/utils/otp.js';

const app = createApp();
let httpServer: Server;
let port: number;

beforeAll(async () => {
  httpServer = createServer(app);
  attachWebSocketServer(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, () => resolve()));
  const addr = httpServer.address();
  port = typeof addr === 'object' && addr ? addr.port : 0;
});

afterAll(async () => {
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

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

describe('ws stream', () => {
  it('connects with token and accepts a final text message', async () => {
    const { accessToken, userId } = await activeUser('ws1@example.com');
    const meeting = await prisma.meeting.create({
      data: { userId, title: 'WS Test', sourceLang: 'en', targetLang: 'zh' },
    });

    const ws = new WebSocket(`ws://localhost:${port}/ws?token=${accessToken}&meetingId=${meeting.id}`);

    const messages: unknown[] = [];
    await new Promise<void>((resolve, reject) => {
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        messages.push(msg);
        if (msg.type === 'ready') resolve();
      });
      ws.on('error', reject);
      ws.on('close', (code) => { if (code !== 1000) reject(new Error(`closed ${code}`)); });
    });

    expect(messages.some((m) => (m as { type: string }).type === 'ready')).toBe(true);

    ws.send(JSON.stringify({ type: 'final', seq: 0, startMs: 0, endMs: 1000, text: 'Hello world' }));

    // wait for the final broadcast
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout waiting for final')), 5000);
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'final') { clearTimeout(t); resolve(); }
      });
    });

    const segments = await prisma.segment.findMany({ where: { meetingId: meeting.id } });
    expect(segments).toHaveLength(1);
    expect(segments[0]!.originalText).toBe('Hello world');

    ws.close();
  });

  it('rejects connection without token', async () => {
    const ws = new WebSocket(`ws://localhost:${port}/ws?meetingId=00000000-0000-0000-0000-000000000000`);
    const code = await new Promise<number>((resolve) => {
      ws.on('close', (c) => resolve(c));
    });
    expect(code).toBe(4401);
  });

  it('rejects connection to a meeting owned by another user', async () => {
    const a = await activeUser('wsa@example.com');
    const b = await activeUser('wsb@example.com');
    const meeting = await prisma.meeting.create({
      data: { userId: a.userId, title: 'A', sourceLang: 'en', targetLang: 'zh' },
    });
    const ws = new WebSocket(`ws://localhost:${port}/ws?token=${b.accessToken}&meetingId=${meeting.id}`);
    const code = await new Promise<number>((resolve) => ws.on('close', (c) => resolve(c)));
    expect(code).toBe(4404);
  });
});