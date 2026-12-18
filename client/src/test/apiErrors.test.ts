import { describe, it, expect, vi, afterEach } from 'vitest';
import { clearAll, errorFrom, fetchStats, purgePattern, setItem } from '../services/api.js';
import { getItem as demoGetItem, purgePattern as demoPurge, setItem as demoSetItem, updateConfig as demoUpdateConfig, resetDemoData } from '../services/demoApi.js';
import { LIMITS } from '../../../shared/limits.js';

function problem(status: number, body: Record<string, unknown>, contentType = 'application/problem+json') {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': contentType } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('API error messages', () => {
  it('reads the error text from an application/problem+json body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () =>
      problem(400, { type: 'urn:cachemesh:problem:invalid-request', title: 'Bad Request', status: 400, detail: 'Field "key" must be at most 256 characters', success: false, error: 'Field "key" must be at most 256 characters' })
    ));
    await expect(setItem('k'.repeat(300), 1)).rejects.toThrow('Field "key" must be at most 256 characters');
  });

  it('shows how long to wait when the server rate limits a bulk action', async () => {
    const detail = 'Too many requests of this kind from this address (limit 30 per minute). Wait 12 seconds, then try again.';
    vi.stubGlobal('fetch', vi.fn(async () => problem(429, { status: 429, detail, error: detail, success: false })));
    await expect(purgePattern('user:*')).rejects.toThrow('Wait 12 seconds');
    await expect(clearAll()).rejects.toThrow('Wait 12 seconds');
  });

  it('falls back to detail, then to a plain message with the status when the body is not JSON', async () => {
    expect((await errorFrom(problem(503, { detail: 'Only detail here.' }), 'x')).message).toBe('Only detail here.');
    const html = new Response('<html>Bad gateway</html>', { status: 502, statusText: 'Bad Gateway', headers: { 'Content-Type': 'text/html' } });
    expect((await errorFrom(html, 'Could not load the cache stats')).message).toBe('Could not load the cache stats (HTTP 502 Bad Gateway).');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    await expect(fetchStats()).rejects.toThrow('Could not load the cache stats (HTTP 500');
  });
});

describe('demo adapter limits match the server', () => {
  it('refuses what the API refuses, with the same messages', async () => {
    localStorage.clear();
    resetDemoData();
    await expect(demoSetItem('k'.repeat(LIMITS.keyLength + 1), 1)).rejects.toThrow(`at most ${LIMITS.keyLength} characters`);
    await expect(demoSetItem('a', 1, LIMITS.maxTtlSeconds + 1)).rejects.toThrow(`at most ${LIMITS.maxTtlSeconds}`);
    await expect(demoGetItem('k'.repeat(LIMITS.keyLength + 1))).rejects.toThrow('Key must be at most');
    await expect(demoPurge('*'.repeat(LIMITS.patternLength + 1))).rejects.toThrow('Field "pattern" must be at most');
    await expect(demoUpdateConfig({ capacity: LIMITS.maxCapacity + 1 })).rejects.toThrow(`at most ${LIMITS.maxCapacity}`);
    await expect(demoSetItem('k'.repeat(LIMITS.keyLength), 1)).resolves.toBeUndefined();
  });
});
