import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';

interface SearchRow {
  meeting_id: string;
  meeting_title: string;
  segment_id: string;
  seq: number;
  original_text: string;
  translated_text: string | null;
  edited_text: string | null;
  speaker: string | null;
  start_ms: number;
  end_ms: number;
}

export async function search(req: Request, res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const q = (req as Request & { validQuery: { q: string; limit: number; offset: number } }).validQuery;

    // Parameterized FTS query, scoped to the current user.
    const rows = await prisma.$queryRaw<SearchRow[]>`
      SELECT
        m.id            AS meeting_id,
        m.title         AS meeting_title,
        s.id            AS segment_id,
        s.seq           AS seq,
        s.original_text AS original_text,
        s.translated_text AS translated_text,
        s.edited_text   AS edited_text,
        s.speaker       AS speaker,
        s.start_ms      AS start_ms,
        s.end_ms        AS end_ms
      FROM segments s
      JOIN meetings m ON m.id = s.meeting_id
      WHERE m.user_id = ${user.id}::uuid
        AND s.search_vector @@ plainto_tsquery('simple', ${q.q})
      ORDER BY s.created_at DESC
      LIMIT ${q.limit} OFFSET ${q.offset}
    `;

    res.json({ results: rows, limit: q.limit, offset: q.offset });
  } catch (err) { next(err); }
}