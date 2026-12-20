import { extractKeywords, tokenize } from './textrank.js';

export interface Sentence {
  id: number;
  text: string;
  startMs: number;
  endMs: number;
  speaker?: string | null;
}

const CUE_WORDS = [
  'decided', 'decision', 'action item', 'todo', 'to-do', 'follow up', 'follow-up',
  'will send', 'will do', 'will check', 'will prepare', 'by friday', 'by monday',
  'assign', 'assigned', 'let us', "let's", 'next step', 'next steps', 'deadline',
  'due', 'need to', 'needs to', 'should', 'must', 'agree', 'agreed',
];

function containsCue(text: string): boolean {
  const lower = text.toLowerCase();
  return CUE_WORDS.some((c) => lower.includes(c));
}

/**
 * Score a sentence relative to a keyword set.
 * Higher = more representative of the transcript.
 */
export function scoreSentence(
  sentence: Sentence,
  keywords: Map<string, number>,
  index: number,
  total: number,
): number {
  const tokens = tokenize(sentence.text);
  if (tokens.length === 0) return 0;

  // keyword overlap
  let kwScore = 0;
  for (const t of tokens) kwScore += keywords.get(t) ?? 0;
  const kwNorm = kwScore / Math.max(tokens.length, 1);

  // position: early sentences slightly favored
  const posScore = 1 - index / Math.max(total, 1);

  // length: too short or too long penalized
  const len = sentence.text.length;
  const lenScore = len < 20 ? 0.3 : len > 400 ? 0.4 : 1;

  // cue words boost
  const cueScore = containsCue(sentence.text) ? 1 : 0;

  return 0.45 * kwNorm + 0.15 * posScore + 0.1 * lenScore + 0.3 * cueScore;
}

export function scoreSentences(sentences: Sentence[]): Array<{ sentence: Sentence; score: number }> {
  const fullText = sentences.map((s) => s.text).join(' ');
  const kws = extractKeywords(fullText, 50);
  const keywordMap = new Map(kws.map((k) => [k.word, k.score]));

  return sentences
    .map((sentence, i) => ({ sentence, score: scoreSentence(sentence, keywordMap, i, sentences.length) }))
    .sort((a, b) => b.score - a.score);
}