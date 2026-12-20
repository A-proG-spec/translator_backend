import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/utils/password.js';

describe('password hashing', () => {
  it('hash then verify succeeds', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(await verifyPassword('correct horse battery staple', hash)).toBe(true);
  });
  it('wrong password fails', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(await verifyPassword('wrong', hash)).toBe(false);
  });
  it('hashes differ for same password (salt)', async () => {
    const a = await hashPassword('same');
    const b = await hashPassword('same');
    expect(a).not.toBe(b);
  });
});