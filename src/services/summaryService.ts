import { prisma } from '../config/prisma.js';
import { extractKeywords } from '../nlp/textrank.js';
import { scoreSentences, type Sentence } from '../nlp/sentenceScorer.js';
import { mmrSelect } from '../nlp/mmr.js';
import { extractActionItems, actionDedupKey } from '../nlp/actionExtractor.js';

export interface SummaryResult {
  tldr: string;
  keyPoints: string[];
  keywords: string[];
}

export function buildSummary(sentences: Sentence[]): SummaryResult {
  if (sentences.length === 0) return { tldr: '', keyPoints: [], keywords: [] };

  const fullText = sentences.map((s) => s.text).join(' ');
  const keywords = extractKeywords(fullText, 8).map((k) => k.word);
  const scored = scoreSentences(sentences);

  const candidates = scored.map(({ sentence, score }) => ({
    item: sentence.text,
    relevance: score,
    text: sentence.text,
  }));

  // top 3 for TLDR (MMR for diversity)
  const tldrPicks = mmrSelect(candidates, 3, 0.7);
  const tldr = tldrPicks.join(' ');

  // next 5 for key points (exclude ones used in TLDR)
  const rest = candidates.filter((c) => !tldrPicks.includes(c.item));
  const keyPoints = mmrSelect(rest, 5, 0.7);

  return { tldr, keyPoints, keywords };
}

export async function generateSummaryForMeeting(meetingId: string): Promise<SummaryResult> {
  const segments = await prisma.segment.findMany({
    where: { meetingId },
    orderBy: { seq: 'asc' },
  });
  const sentences: Sentence[] = segments.map((s) => ({
    id: s.seq,
    text: s.editedText ?? s.originalText,
    startMs: s.startMs,
    endMs: s.endMs,
    speaker: s.speaker,
  }));
  const summary = buildSummary(sentences);

  await prisma.$transaction(async (tx) => {
    await tx.summary.upsert({
      where: { meetingId },
      create: {
        meetingId,
        tldr: summary.tldr,
        keyPoints: summary.keyPoints as unknown as object,
        keywords: summary.keywords as unknown as object,
      },
      update: {
        tldr: summary.tldr,
        keyPoints: summary.keyPoints as unknown as object,
        keywords: summary.keywords as unknown as object,
        generatedAt: new Date(),
      },
    });

    // action items: extract from segments, dedup by key
    for (const seg of segments) {
      const items = extractActionItems(seg.editedText ?? seg.originalText, {
        speaker: seg.speaker,
        segmentId: seg.id,
      });
      for (const item of items) {
        const dedupKey = actionDedupKey(item.text);
        await tx.actionItem.upsert({
          where: { meetingId_dedupKey: { meetingId, dedupKey } },
          create: {
            meetingId,
            segmentId: seg.id,
            text: item.text,
            owner: item.owner ?? null,
            dueDate: item.dueDate ? new Date(`${item.dueDate}T00:00:00Z`) : null,
            dedupKey,
            confidence: item.confidence,
            status: 'suggested',
          },
          update: {},
        });
      }
    }
  });

  return summary;
}