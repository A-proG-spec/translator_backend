import { describe, it, expect } from 'vitest';
import { normalizeEmail } from '../../src/utils/email.js';

describe('normalizeEmail', () => {
  it('lowercases', () => {
    expect(normalizeEmail('Alice@Example.COM')).toBe('alice@example.com');
  });
  it('trims whitespace', () => {
    expect(normalizeEmail('  alice@example.com  ')).toBe('alice@example.com');
  });
  it('handles both', () => {
    expect(normalizeEmail('  Alice@Example.COM ')).toBe('alice@example.com');
  });
});