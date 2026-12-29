import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import jwt from 'jsonwebtoken';
import WebSocket from 'ws';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { attachWebSocketServer } from '../../src/ws/stream.js';
import { getSession } from '../../src/ws/sessionManager.js';
import { createTranscriber, PassthroughTranscriber } from '../../src/services/transcriptionAdapter.js';
import { env } from '../../src/config/env.js';
import { prisma } from '../../src/config/prisma.js';
import { hashOtp } from '../../src/utils/otp.js';

interface WsMessage {
  type: string;
  [key: string]: unknown;
}

const app = createApp();
let httpServer: Server;
let port: number;
const sockets = new Set<WebSocket>();

const WAIT_TIMEOUT_MS = 5000;

function waitForMessage(ws: WebSocket, match: (msg: WsMessage) => boolean): Promise<WsMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error('timeout waiting for ws message'));
    }, WAIT_TIMEOUT_MS);
    function onMessage(data: WebSocket.RawData) {
      const msg = JSON.parse(data.toString()) as WsMessage;
      if (match(msg)) {
        clearTimeout(timer);
        ws.off('message', onMessage);
        resolve(msg);
      }
    }
    ws.on('message', onMessage);
  });
}

function connect(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    sockets.add(ws);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

async function expectCloseCode(url: string, expected: number): Promise<void> {
  const code = await new Promise<number>((resolve, reject) => {
    const ws = new WebSocket(url);
    sockets.add(ws);
    const timer = setTimeout(() => reject(new Error('timeout waiting for ws close')), WAIT_TIMEOUT_MS);
    ws.once('close', (c) => { clearTimeout(timer); resolve(c); });
    ws.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
  expect(code).toBe(expected);
}

function closeWs(ws: WebSocket): Promise<void> {
  return new Promise((resolve) => {
    if (ws.readyState === WebSocket.CLOSED) { resolve(); return; }
    ws.once('close', () => resolve());
    ws.close();
  });
}

async function waitUntil(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + WAIT_TIMEOUT_MS;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timeout waiting for condition');
    await new Promise((r) => setTimeout(r, 25));
  }
}

beforeAll(async () => {
  httpServer = createServer(app);
  attachWebSocketServer(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, () => resolve()));
  const addr = httpServer.address();
  port = typeof addr === 'object' && addr ? addr.port : 0;
});

afterAll(async () => {
  await Promise.all(Array.from(sockets, (ws) => closeWs(ws)));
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

async function connectReady(accessToken: string, meetingId: string): Promise<WebSocket> {
  const ws = await connect(
    `ws://localhost:${port}/ws?token=${encodeURIComponent(accessToken)}&meetingId=${meetingId}`,
  );
  const ready = await waitForMessage(ws, (m) => m.type === 'ready');
  expect(ready.meetingId).toBe(meetingId);
  return ws;
}

describe('ws stream', () => {
  it('uses PassthroughTranscriber in test env', () => {
    expect(createTranscriber()).toBeInstanceOf(PassthroughTranscriber);
  });

  it('connects with token and accepts a final text message (transcriber → handleFinalSegment path)', async () => {
    const { accessToken, userId } = await activeUser('ws1@example.com');
    const meeting = await prisma.meeting.create({
      data: { userId, title: 'WS Test', sourceLang: 'en', targetLang: 'zh' },
    });

    const ws = await connectReady(accessToken, meeting.id);
    ws.send(JSON.stringify({ type: 'final', seq: 0, startMs: 0, endMs: 1000, text: 'Hello world' }));

    const final = await waitForMessage(ws, (m) => m.type === 'final');
    const segment = final.segment as { seq: number; originalText: string; translatedText: string | null };
    expect(segment.seq).toBe(0);
    expect(segment.originalText).toBe('Hello world');
    expect(segment.translatedText).toBe('[zh] Hello world');

    const segments = await prisma.segment.findMany({ where: { meetingId: meeting.id } });
    expect(segments).toHaveLength(1);
    expect(segments[0]!.originalText).toBe('Hello world');
    expect(segments[0]!.translatedText).toBe('[zh] Hello world');

    await closeWs(ws);
  });

  it('rejects connection without token (4401)', async () => {
    await expectCloseCode(`ws://localhost:${port}/ws?meetingId=00000000-0000-0000-0000-000000000000`, 4401);
  });

  it('rejects connection with an invalid or expired token (4401)', async () => {
    const { userId } = await activeUser('wsinv@example.com');
    const meeting = await prisma.meeting.create({
      data: { userId, title: 'Invalid token', sourceLang: 'en', targetLang: 'zh' },
    });

    const badSignature = jwt.sign({ sub: userId, tv: 0 }, 'wrong-secret-at-least-32-chars-long');
    await expectCloseCode(
      `ws://localhost:${port}/ws?token=${encodeURIComponent(badSignature)}&meetingId=${meeting.id}`,
      4401,
    );

    const expired = jwt.sign({ sub: userId, tv: 0 }, env.JWT_ACCESS_SECRET, { expiresIn: -10 });
    await expectCloseCode(
      `ws://localhost:${port}/ws?token=${encodeURIComponent(expired)}&meetingId=${meeting.id}`,
      4401,
    );
  });

  it('rejects connection to a meeting owned by another user (4404)', async () => {
    const a = await activeUser('wsa@example.com');
    const b = await activeUser('wsb@example.com');
    const meeting = await prisma.meeting.create({
      data: { userId: a.userId, title: 'A', sourceLang: 'en', targetLang: 'zh' },
    });
    await expectCloseCode(
      `ws://localhost:${port}/ws?token=${encodeURIComponent(b.accessToken)}&meetingId=${meeting.id}`,
      4404,
    );
  });

  it('ignores duplicate final seq without error or duplicate rows', async () => {
    const { accessToken, userId } = await activeUser('wsdup@example.com');
    const meeting = await prisma.meeting.create({
      data: { userId, title: 'Dup', sourceLang: 'en', targetLang: 'zh' },
    });

    const ws = await connectReady(accessToken, meeting.id);
    const payload = { type: 'final', seq: 0, startMs: 0, endMs: 1000, text: 'Hello world' };
    ws.send(JSON.stringify(payload));
    await waitForMessage(ws, (m) => m.type === 'final');
    ws.send(JSON.stringify(payload));
    ws.send(JSON.stringify({ type: 'ping' }));
    const pong = await waitForMessage(ws, (m) => m.type === 'pong');
    expect(pong.type).toBe('pong');

    expect(await prisma.segment.count({ where: { meetingId: meeting.id } })).toBe(1);
    await closeWs(ws);
  });

  it('ignores out-of-order final seq (<= lastSeq)', async () => {
    const { accessToken, userId } = await activeUser('wsord@example.com');
    const meeting = await prisma.meeting.create({
      data: { userId, title: 'Order', sourceLang: 'en', targetLang: 'zh' },
    });

    const ws = await connectReady(accessToken, meeting.id);
    ws.send(JSON.stringify({ type: 'final', seq: 1, startMs: 1000, endMs: 2000, text: 'Second' }));
    const final = await waitForMessage(ws, (m) => m.type === 'final');
    expect((final.segment as { seq: number }).seq).toBe(1);

    ws.send(JSON.stringify({ type: 'final', seq: 0, startMs: 0, endMs: 1000, text: 'First' }));
    ws.send(JSON.stringify({ type: 'ping' }));
    await waitForMessage(ws, (m) => m.type === 'pong');

    const segments = await prisma.segment.findMany({ where: { meetingId: meeting.id }, orderBy: { seq: 'asc' } });
    expect(segments.map((s) => s.seq)).toEqual([1]);
    await closeWs(ws);
  });

  it('responds to ping with pong', async () => {
    const { accessToken, userId } = await activeUser('wsping@example.com');
    const meeting = await prisma.meeting.create({
      data: { userId, title: 'Ping', sourceLang: 'en', targetLang: 'zh' },
    });

    const ws = await connectReady(accessToken, meeting.id);
    ws.send(JSON.stringify({ type: 'ping' }));
    expect((await waitForMessage(ws, (m) => m.type === 'pong')).type).toBe('pong');
    await closeWs(ws);
  });

  it('removes the session when the socket closes', async () => {
    const { accessToken, userId } = await activeUser('wsclose@example.com');
    const meeting = await prisma.meeting.create({
      data: { userId, title: 'Close', sourceLang: 'en', targetLang: 'zh' },
    });

    const ws = await connectReady(accessToken, meeting.id);
    expect(getSession(meeting.id)).toBeDefined();
    await closeWs(ws);
    await waitUntil(() => getSession(meeting.id) === undefined);
    expect(getSession(meeting.id)).toBeUndefined();
  });

  it('broadcasts a live action item and persists it', async () => {
    const { accessToken, userId } = await activeUser('wsaction@example.com');
    const meeting = await prisma.meeting.create({
      data: { userId, title: 'Actions', sourceLang: 'en', targetLang: 'zh' },
    });

    const ws = await connectReady(accessToken, meeting.id);
    ws.send(JSON.stringify({
      type: 'final',
      seq: 0,
      startMs: 0,
      endMs: 1000,
      text: 'Alice will send the report by Friday.',
      speaker: 'Alice',
    }));

    const action = await waitForMessage(ws, (m) => m.type === 'action');
    const item = action.actionItem as { text: string; owner: string | null; status: string };
    expect(item.text).toBe('Alice will send the report by Friday.');
    expect(item.owner).toBe('Alice');
    expect(item.status).toBe('suggested');

    const rows = await prisma.actionItem.findMany({ where: { meetingId: meeting.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.text).toBe(item.text);
    expect(rows[0]!.owner).toBe('Alice');
    await closeWs(ws);
  });
});
