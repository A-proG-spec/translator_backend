import { WebSocketServer, type WebSocket } from 'ws';
import type { Server } from 'node:http';
import { verifyAccessToken } from '../utils/jwt.js';
import { prisma } from '../config/prisma.js';
import {
  createSession,
  removeSession,
  handleFinalSegment,
  type MeetingSession,
} from './sessionManager.js';
import { createTranscriber, type StreamingTranscriber } from '../services/transcriptionAdapter.js';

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

      const transcriber: StreamingTranscriber = createTranscriber();
      transcriber.start({ language: meeting.sourceLang });

      transcriber.onPartial((text) => {
        ws.send(JSON.stringify({ type: 'partial', text }));
      });

      transcriber.onFinal((seg) => {
        void handleFinalSegment(session, {
          seq: seg.seq,
          startMs: seg.startMs,
          endMs: seg.endMs,
          text: seg.text,
          speaker: seg.speaker,
        }).catch((err) => {
          ws.send(JSON.stringify({ type: 'error', message: (err as Error).message }));
        });
      });

      transcriber.onError((err) => {
        ws.send(JSON.stringify({ type: 'error', message: err.message }));
      });

      ws.send(JSON.stringify({ type: 'ready', meetingId: meeting.id }));

      ws.on('message', async (raw, isBinary) => {
        try {
          if (isBinary) {
            const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw as ArrayBuffer);
            transcriber.pushAudio?.(buf);
            return;
          }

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
        transcriber.stop();
        removeSession(meetingId);
      });
    } catch {
      ws.close(1011, 'internal error');
    }
  });

  return wss;
}