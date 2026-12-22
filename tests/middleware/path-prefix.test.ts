import { describe, expect, it } from 'vitest';

import { pathMatchesPrefix } from '../../src/middleware/path-prefix.js';

describe('pathMatchesPrefix', () => {
  it('matches the prefix itself and paths below it, not siblings sharing the string', () => {
    expect(pathMatchesPrefix('/cart', '/cart')).toBe(true);
    expect(pathMatchesPrefix('/cart/1', '/cart')).toBe(true);
    expect(pathMatchesPrefix('/cartoons', '/cart')).toBe(false);
    expect(pathMatchesPrefix('/car', '/cart')).toBe(false);
  });

  it('treats a trailing-slash prefix as "below this segment"', () => {
    expect(pathMatchesPrefix('/cart/1', '/cart/')).toBe(true);
    expect(pathMatchesPrefix('/cart/', '/cart/')).toBe(true);
    expect(pathMatchesPrefix('/cart', '/cart/')).toBe(false);
    expect(pathMatchesPrefix('/cartoons', '/cart/')).toBe(false);
  });
});
