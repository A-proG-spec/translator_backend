import { WebSocketServer, type WebSocket } from 'ws';
import type { Server } from 'node:http';
import { verifyAccessToken } from '../utils/jwt.js';
import { prisma } from '../config/prisma.js';
import {
  createSession,
  getSession,
  removeSession,
  handleFinalSegment,
  type MeetingSession,
} from './sessionManager.js';

export function attachWebSocketServer(httpServer: Server): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', async (ws: WebSocket, req) => {
    try {
      const url = new URL(req.url ?? '', 'http://localhost');
      const token = url.searchParams.get('token');
      const meetingId = url.searchParams.get('meetingId');
      if (!token || !meetingId) {
        ws.close(4401, 'missing token or meetingId');
        return;
      }

      let userId: string;
      try {
        userId = verifyAccessToken(token).sub;
      } catch {
        ws.close(4401, 'invalid token');
        return;
      }

      const meeting = await prisma.meeting.findFirst({
        where: { id: meetingId, userId },
        select: { id: true, userId: true, sourceLang: true, targetLang: true, status: true },
      });
      if (!meeting) {
        ws.close(4404, 'meeting not found');
        return;
      }

      const session: MeetingSession = {
        meetingId: meeting.id,
        userId: meeting.userId,
        sourceLang: meeting.sourceLang,
        targetLang: meeting.targetLang,
        ws,
        lastSeq: -1,
      };
      createSession(session);

      ws.send(JSON.stringify({ type: 'ready', meetingId: meeting.id }));

      ws.on('message', async (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as
            | { type: 'partial'; text: string }
            | { type: 'final'; seq: number; startMs: number; endMs: number; text: string; speaker?: string | null }
            | { type: 'ping' };

          if (msg.type === 'ping') {
            ws.send(JSON.stringify({ type: 'pong' }));
            return;
          }
          if (msg.type === 'partial') {
            ws.send(JSON.stringify({ type: 'partial', text: msg.text }));
            return;
          }
          if (msg.type === 'final') {
            await handleFinalSegment(session, msg);
          }
        } catch (err) {
          ws.send(JSON.stringify({ type: 'error', message: (err as Error).message }));
        }
      });

      ws.on('close', () => {
        removeSession(meetingId);
      });
    } catch (err) {
      ws.close(1011, 'internal error');
    }
  });

  return wss;
}