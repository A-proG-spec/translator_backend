import { describe, it, expect } from 'vitest';
import { mmrSelect } from '../../src/nlp/mmr.js';

describe('mmr', () => {
  it('selects diverse candidates', () => {
    const candidates = [
      { item: 'a', relevance: 0.9, text: 'budget review budget review' },
      { item: 'b', relevance: 0.85, text: 'budget review budget review' }, // duplicate-ish
      { item: 'c', relevance: 0.7, text: 'hiring plan engineers' },
    ];
    const picked = mmrSelect(candidates, 2, 0.5);
    expect(picked).toHaveLength(2);
    // should pick 'a' then 'c' (b is too similar to a)
    expect(picked).toContain('a');
    expect(picked).toContain('c');
  });
});