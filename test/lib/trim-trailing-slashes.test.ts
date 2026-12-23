import { describe, expect, it } from 'vitest';
import { trimTrailingSlashes } from '../../src/lib/trim-trailing-slashes';

describe('trimTrailingSlashes', () => {
  it('removes only trailing slashes and keeps the rest of the value intact', () => {
    expect(trimTrailingSlashes('https://example.test/api///')).toBe('https://example.test/api');
    expect(trimTrailingSlashes('https://example.test/')).toBe('https://example.test');
    expect(trimTrailingSlashes('https://example.test')).toBe('https://example.test');
    expect(trimTrailingSlashes('///')).toBe('');
    expect(trimTrailingSlashes('')).toBe('');
  });

  it('handles long slash runs without catastrophic regex backtracking', () => {
    const value = `https://example.test/${'/'.repeat(200_000)}`;
    expect(trimTrailingSlashes(value)).toBe('https://example.test');
  });
});
