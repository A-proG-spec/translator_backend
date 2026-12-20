import { prisma } from '../config/prisma.js';
import { translator } from '../services/translationAdapter.js';
import { extractActionItems, actionDedupKey } from '../nlp/actionExtractor.js';
import type { WebSocket } from 'ws';

export interface MeetingSession {
  meetingId: string;
  userId: string;
  sourceLang: string;
  targetLang: string;
  ws: WebSocket;
  lastSeq: number;
}

const sessions = new Map<string, MeetingSession>();

export function createSession(s: MeetingSession): void {
  sessions.set(s.meetingId, s);
}

export function getSession(meetingId: string): MeetingSession | undefined {
  return sessions.get(meetingId);
}

export function removeSession(meetingId: string): void {
  sessions.delete(meetingId);
}

export function allSessions(): MeetingSession[] {
  return Array.from(sessions.values());
}

/**
 * Persist a finalized segment idempotently + translate + emit live action items.
 * Uses UNIQUE(meeting_id, seq) to survive reconnect/replay.
 */
export async function handleFinalSegment(
  session: MeetingSession,
  input: { seq: number; startMs: number; endMs: number; text: string; speaker?: string | null },
): Promise<void> {
  if (input.seq <= session.lastSeq) return; // duplicate/out-of-order
  session.lastSeq = input.seq;

  const translated = await translateSafe(input.text, session.sourceLang, session.targetLang);

  const segment = await prisma.segment.upsert({
    where: { meetingId_seq: { meetingId: session.meetingId, seq: input.seq } },
    create: {
      meetingId: session.meetingId,
      seq: input.seq,
      startMs: input.startMs,
      endMs: input.endMs,
      speaker: input.speaker ?? null,
      originalText: input.text,
      translatedText: translated,
    },
    update: {}, // already persisted — idempotent
  });

  session.ws.send(JSON.stringify({
    type: 'final',
    segment: {
      seq: segment.seq,
      startMs: segment.startMs,
      endMs: segment.endMs,
      speaker: segment.speaker,
      originalText: segment.originalText,
      translatedText: segment.translatedText,
    },
  }));

  // live action item detection (on finalized segments only)
  const items = extractActionItems(input.text, { speaker: input.speaker, segmentId: segment.id });
  for (const item of items) {
    const dedupKey = actionDedupKey(item.text);
    try {
      const ai = await prisma.actionItem.create({
        data: {
          meetingId: session.meetingId,
          segmentId: segment.id,
          text: item.text,
          owner: item.owner ?? null,
          dueDate: item.dueDate ? new Date(`${item.dueDate}T00:00:00Z`) : null,
          dedupKey,
          confidence: item.confidence,
          status: 'suggested',
        },
      });
      session.ws.send(JSON.stringify({
        type: 'action',
        actionItem: {
          id: ai.id,
          text: ai.text,
          owner: ai.owner,
          dueDate: ai.dueDate?.toISOString().slice(0, 10) ?? null,
          confidence: Number(ai.confidence ?? 0),
          status: ai.status,
        },
      }));
    } catch (err) {
      // unique violation → already exists (replay) — ignore
      if ((err as { code?: string }).code !== 'P2002') throw err;
    }
  }
}

async function translateSafe(text: string, from: string, to: string): Promise<string | null> {
  if (from === to) return text;
  try {
    return await translator.translate(text, from, to);
  } catch {
    return null; // translation failure shouldn't drop the segment
  }
}