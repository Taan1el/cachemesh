import { describe, it, expect } from 'vitest';
import { matchesGlob, LRUCache } from '../../shared/lru.js';
import { LFUCache } from '../../shared/lfu.js';

describe('matchesGlob', () => {
  it.each([
    ['user:*', 'user:1', true],
    ['user:*', 'user:', true],
    ['user:*', 'product:1', false],
    ['*', '', true],
    ['', '', true],
    ['', 'a', false],
    ['?', 'a', true],
    ['?', '', false],
    ['a?c', 'abc', true],
    ['a?c', 'ac', false],
    ['*:9?', 'product:99', true],
    ['**x', 'abx', true],
    ['a*b*c', 'axxbyyc', true],
    ['a*b*c', 'axxbyy', false],
    ['v1.2.*', 'v1X2Y3', false],
    ['user:(*', 'user:(vip)', true],
    ['[a]', '[a]', true],
    ['[a]', 'a', false],
  ])('pattern %j against %j is %s', (pattern, key, expected) => {
    expect(matchesGlob(pattern, key)).toBe(expected);
  });

  it('stays fast on patterns with many stars that would make a regular expression backtrack', () => {
    const key = 'a'.repeat(256);
    const pattern = `${'*a'.repeat(12)}*b`;
    const started = performance.now();
    expect(matchesGlob(pattern, key)).toBe(false);
    expect(performance.now() - started).toBeLessThan(50);
  });

  it('purges with the same rules in the LRU and LFU engines', () => {
    for (const cache of [new LRUCache<string>(10), new LFUCache<string>(10)]) {
      cache.set('a'.repeat(200), 'long');
      cache.set('session:1', 'one');
      const started = performance.now();
      expect(cache.purgePattern(`${'*a'.repeat(8)}*b`)).toEqual([]);
      expect(performance.now() - started).toBeLessThan(50);
      expect(cache.purgePattern('session:?')).toEqual(['session:1']);
    }
  });
});
