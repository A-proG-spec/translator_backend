import { describe, it, expect } from 'vitest';
import { extractActionItems, actionDedupKey } from '../../src/nlp/actionExtractor.js';

describe('actionExtractor', () => {
  it('detects an action item with cue word', () => {
    const items = extractActionItems('Alice will send the report by Friday.', { now: new Date('2026-12-20T00:00:00Z') });
    expect(items).toHaveLength(1);
    expect(items[0]!.owner).toBe('Alice');
    expect(items[0]!.dueDate).toBeDefined();
    expect(items[0]!.confidence).toBeGreaterThan(0.4);
  });

  it('detects I will with speaker as owner', () => {
    const items = extractActionItems("I'll check the logs tomorrow.", { speaker: 'Bob' });
    expect(items[0]!.owner).toBe('Bob');
  });

  it('returns none for plain statements', () => {
    expect(extractActionItems('The sky is blue.')).toEqual([]);
  });

  it('dedup key is normalized', () => {
    expect(actionDedupKey('Send  the REPORT!')).toBe('send the report');
  });
});