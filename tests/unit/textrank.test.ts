import { describe, it, expect } from 'vitest';
import { extractKeywords, tokenize } from '../../src/nlp/textrank.js';

describe('textrank', () => {
  it('tokenize removes stopwords and lowercases', () => {
    expect(tokenize('The QUICK brown fox and the lazy dog')).toEqual(['quick', 'brown', 'fox', 'lazy', 'dog']);
  });

  it('extracts keywords from a short text', () => {
    const text = 'The budget review is important. The budget needs review by Friday. We will review the budget.';
    const kws = extractKeywords(text, 5);
    expect(kws.length).toBeGreaterThan(0);
    // budget and review are tied in frequency — top-2 should contain both
    const top2 = kws.slice(0, 2).map((k) => k.word);
    expect(top2).toContain('budget');
    expect(top2).toContain('review');
  });

  it('returns empty for empty input', () => {
    expect(extractKeywords('', 5)).toEqual([]);
  });
});