import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { paramString } from '../utils/params.js';

function formatSrtTime(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const milli = ms % 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(milli, 3)}`;
}

export async function exportMeeting(req: Request, res: Response, next: NextFunction) {
  try {
    const user = req.user!;
    const meetingId = paramString(req.params.id);
    if (!meetingId) throw new AppError(400, 'invalid_id', 'meeting id required');

    const format = (req.query.format as string | undefined) ?? 'markdown';

    const meeting = await prisma.meeting.findFirst({
      where: { id: meetingId, userId: user.id },
      include: {
        segments: { orderBy: { seq: 'asc' } },
        summary: true,
        actionItems: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!meeting) throw new AppError(404, 'not_found', 'meeting not found');
    if (meeting.status === 'recording') {
      throw new AppError(409, 'invalid_state', 'meeting is still recording');
    }

    const filenameBase = `meeting-${meeting.id}`;

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.json"`);
      res.json(meeting);
      return;
    }

    if (format === 'srt') {
      const lines: string[] = [];
      meeting.segments.forEach((seg, i) => {
        const text = seg.editedText ?? seg.translatedText ?? seg.originalText;
        lines.push(String(i + 1));
        lines.push(`${formatSrtTime(seg.startMs)} --> ${formatSrtTime(seg.endMs)}`);
        lines.push(text);
        lines.push('');
      });
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.srt"`);
      res.send(lines.join('\n'));
      return;
    }

    // markdown (default)
    const md: string[] = [];
    md.push(`# ${meeting.title}`);
    md.push('');
    md.push(`- Date: ${meeting.startedAt.toISOString()}`);
    md.push(`- Languages: ${meeting.sourceLang} → ${meeting.targetLang}`);
    md.push('');

    if (meeting.summary) {
      md.push('## Summary');
      md.push('');
      md.push(meeting.summary.tldr);
      md.push('');
      const kp = meeting.summary.keyPoints as unknown as string[];
      if (Array.isArray(kp) && kp.length) {
        md.push('### Key points');
        for (const p of kp) md.push(`- ${p}`);
        md.push('');
      }
    }

    if (meeting.actionItems.length) {
      md.push('## Action items');
      md.push('');
      for (const a of meeting.actionItems) {
        const owner = a.owner ? ` — ${a.owner}` : '';
        const due = a.dueDate ? ` (due ${a.dueDate.toISOString().slice(0, 10)})` : '';
        md.push(`- [${a.status === 'confirmed' ? 'x' : ' '}] ${a.text}${owner}${due}`);
      }
      md.push('');
    }

    md.push('## Transcript');
    md.push('');
    for (const seg of meeting.segments) {
      const speaker = seg.speaker ? `${seg.speaker}: ` : '';
      const original = seg.editedText ?? seg.originalText;
      md.push(`**[${formatSrtTime(seg.startMs)}] ${speaker}**${original}`);
      if (seg.translatedText && seg.translatedText !== original) {
        md.push('');
        md.push(`_${seg.translatedText}_`);
      }
      md.push('');
    }

    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filenameBase}.md"`);
    res.send(md.join('\n'));
  } catch (err) { next(err); }
}