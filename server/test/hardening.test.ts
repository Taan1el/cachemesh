import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { captureLogger, makeApp, testConfig } from './helpers.js';
import { JSON_BODY_LIMIT } from '../src/app.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { createShutdown } from '../src/lifecycle.js';
import { SlidingWindowLimiter } from '../src/middleware/rate-limit.js';
import { requestId } from '../src/middleware/request-context.js';
import { OriginDatabase, ORIGIN_SCHEMA_VERSION, originSchemaVersion } from '../src/db/origin.js';
import { CacheController } from '../src/controllers/cache.controller.js';

describe('security headers', () => {
  it('sends the hardened header set on API responses and never caches them', async () => {
    const { app } = makeApp();
    const res = await request(app).get('/api/cache/stats');

    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it('echoes a valid X-Request-Id and replaces one that could carry a line break', async () => {
    const { app } = makeApp();
    const kept = await request(app).get('/livez').set('X-Request-Id', 'abc-12345678');
    expect(kept.headers['x-request-id']).toBe('abc-12345678');

    expect(requestId('bad\nid-123456')).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestId('x'.repeat(65))).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('request bodies', () => {
  it('refuses a body over the limit with 413 problem details', async () => {
    const { app } = makeApp();
    const res = await request(app)
      .post('/api/cache/item')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ key: 'big', value: 'x'.repeat(70 * 1024) }));

    expect(res.status).toBe(413);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ status: 413, type: 'urn:cachemesh:problem:payload-too-large', success: false });
    expect(res.body.detail).toContain(JSON_BODY_LIMIT);
  });

  it('refuses a non-JSON body with 415 and compressed bodies too', async () => {
    const { app } = makeApp();
    const text = await request(app).post('/api/cache/purge').set('Content-Type', 'text/plain').send('pattern=*');
    expect(text.status).toBe(415);
    expect(text.body.type).toBe('urn:cachemesh:problem:unsupported-media-type');

    const gzip = await request(app)
      .post('/api/cache/purge')
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'gzip')
      .send(Buffer.from([0x1f, 0x8b, 0x08, 0x00]));
    expect(gzip.status).toBe(415);
  });

  it('answers malformed JSON with a 400 that names the problem', async () => {
    const { app } = makeApp();
    const res = await request(app).post('/api/cache/item').set('Content-Type', 'application/json').send('{"key": ');
    expect(res.status).toBe(400);
    expect(res.body.type).toBe('urn:cachemesh:problem:invalid-json');
  });

  it('still lets a POST with no body through, as the dashboard sends for clear', async () => {
    const { app } = makeApp();
    expect((await request(app).post('/api/cache/clear')).status).toBe(200);
  });
});

describe('errors', () => {
  it('answers an unexpected failure with a generic 500 that carries the request id, not the error text', async () => {
    const { app, service, logger } = makeApp();
    vi.spyOn(service, 'getStats').mockImplementation(() => {
      throw new Error('SQLITE_CORRUPT at /srv/app/server/data/origin.db');
    });
    const warnings = vi.spyOn(logger, 'child');

    const res = await request(app).get('/api/cache/stats').set('X-Request-Id', 'req-00000042');
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({
      status: 500,
      title: 'Internal Server Error',
      error: 'Internal server error',
      success: false,
      instance: 'urn:cachemesh:request:req-00000042',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/SQLITE|origin\.db|\/srv|at Object/);
    expect(warnings).toHaveBeenCalled();
  });

  it('answers unknown API routes with a 404 problem', async () => {
    const { app } = makeApp();
    const res = await request(app).get('/api/nothing-here');
    expect(res.status).toBe(404);
    expect(res.body.type).toBe('urn:cachemesh:problem:not-found');
  });

  it('keeps the old error text on a missing key so the dashboard message does not change', async () => {
    const { app } = makeApp();
    const res = await request(app).get('/api/cache/item/missing:1');
    expect(res.status).toBe(404);
    expect(res.body.error).toBe("Key 'missing:1' not found in cache or origin");
    expect(res.body.detail).toBe(res.body.error);
  });
});

describe('validation', () => {
  it.each([
    ['/api/cache/item', { key: 'a', value: 1, extra: true }, /Unknown field "extra"/],
    ['/api/cache/item', { key: 'k'.repeat(257), value: 1 }, /at most 256 characters/],
    ['/api/cache/item', { key: 'a', value: 1, ttlSeconds: 40_000_000 }, /at most 31536000/],
    ['/api/cache/item', [1, 2], /JSON object/],
    ['/api/cache/purge', { pattern: '*'.repeat(257) }, /at most 256 characters/],
    ['/api/cache/purge', { pattern: 'a*', limit: 5 }, /Unknown field "limit"/],
    ['/api/cache/config', { capacity: 1_000_001 }, /at most 100000/],
    ['/api/cache/config', { capacity: 10, colour: 'red' }, /Unknown field "colour"/],
    ['/api/cache/stampede-demo', { key: 'a', concurrentRequests: 5, useSingleflight: 'yes' }, /true or false/],
    ['/api/cache/clear', { everything: true }, /Unknown field "everything"/],
    ['/api/origin/entities', { id: 'a', category: 'c'.repeat(65), name: 'n' }, /"category" must be at most 64/],
    ['/api/origin/entities', { id: 'a', category: 'c', name: 'n', payload: [] }, /"payload" must be an object/],
  ])('POST %s with %j is refused', async (url, body, message) => {
    const { app } = makeApp();
    const res = await request(app).post(url).send(body as object);
    expect(res.status).toBe(400);
    expect(res.body.type).toBe('urn:cachemesh:problem:invalid-request');
    expect(res.body.error).toMatch(message);
  });

  it('checks the key path and query parameters on reads', async () => {
    const { app } = makeApp();
    expect((await request(app).get(`/api/cache/item/${'k'.repeat(257)}`)).status).toBe(400);
    expect((await request(app).get('/api/cache/item/user:101?debug=1')).body.error).toMatch(/Unknown query parameter "debug"/);
    expect((await request(app).get('/api/cache/item/user:101?singleflight=maybe')).status).toBe(400);
    expect((await request(app).get('/api/cache/item/user:101?delay=1&delay=2')).body.error).toMatch(/must appear once/);
    expect((await request(app).get('/api/cache/item/user:101?delay=0&singleflight=false')).status).toBe(200);
  });

  it('keeps every SQL statement parameterized', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../src/db/origin.ts'), 'utf8');
    const statements = [...source.matchAll(/prepare\(\s*(`[^`]*`|'[^']*')/g)].map((match) => match[1]);
    expect(statements.length).toBeGreaterThan(3);
    for (const statement of statements) expect(statement).not.toContain('${');
  });
});

describe('rate limits', () => {
  it('limits bulk routes per address with a 429 problem and Retry-After', async () => {
    const { app } = makeApp({ config: testConfig({ rateLimit: { bulkRpm: 2, writeRpm: 100 } }) });
    expect((await request(app).post('/api/cache/purge').send({ pattern: 'a*' })).status).toBe(200);
    expect((await request(app).post('/api/cache/clear')).status).toBe(200);

    const limited = await request(app).post('/api/cache/stampede-demo').send({ key: 'user:1', concurrentRequests: 2 });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(limited.body).toMatchObject({ status: 429, type: 'urn:cachemesh:problem:rate-limited', success: false });

    // Single writes have their own bucket and still go through.
    expect((await request(app).post('/api/cache/item').send({ key: 'a', value: 1 })).status).toBe(200);
    // Reads are not limited.
    expect((await request(app).get('/api/cache/stats')).status).toBe(200);
  });

  it('counts the socket address and ignores X-Forwarded-For unless TRUST_PROXY names a hop count', async () => {
    const { app } = makeApp({ config: testConfig({ rateLimit: { bulkRpm: 1, writeRpm: 100 } }) });
    expect((await request(app).post('/api/cache/clear').set('X-Forwarded-For', '203.0.113.1')).status).toBe(200);
    expect((await request(app).post('/api/cache/clear').set('X-Forwarded-For', '203.0.113.2')).status).toBe(429);

    const proxied = makeApp({ config: testConfig({ trustProxyHops: 1, rateLimit: { bulkRpm: 1, writeRpm: 100 } }) });
    expect((await request(proxied.app).post('/api/cache/clear').set('X-Forwarded-For', '203.0.113.1')).status).toBe(200);
    expect((await request(proxied.app).post('/api/cache/clear').set('X-Forwarded-For', '203.0.113.2')).status).toBe(200);
  });

  it('frees the window after a minute and forgets idle addresses', () => {
    let now = 1_000_000;
    const limiter = new SlidingWindowLimiter(() => now);
    expect(limiter.check('a', 1).allowed).toBe(true);
    const refused = limiter.check('a', 1);
    expect(refused).toEqual({ allowed: false, retryAfterSeconds: 60 });
    now += 60_001;
    expect(limiter.check('a', 1).allowed).toBe(true);
    now += 120_000;
    limiter.sweep();
    expect(limiter.size).toBe(0);
  });
});

describe('configuration', () => {
  it('reads hop counts and limits as whole numbers and refuses anything else', () => {
    expect(loadConfig({ TRUST_PROXY: '2', RATE_LIMIT_BULK_RPM: '5' })).toMatchObject({ trustProxyHops: 2, rateLimit: { bulkRpm: 5 } });
    expect(() => loadConfig({ TRUST_PROXY: 'true' })).toThrow(ConfigError);
    expect(() => loadConfig({ LOG_LEVEL: 'loud' })).toThrow(ConfigError);
    expect(loadConfig({ VITEST: 'true' }).logLevel).toBe('silent');
  });
});

describe('health and shutdown', () => {
  it('reports alive and ready, keeps /api/health, and turns not ready during shutdown', async () => {
    const { app, readiness } = makeApp();
    expect((await request(app).get('/livez')).body).toEqual({ status: 'alive' });
    const ready = await request(app).get('/readyz');
    expect(ready.status).toBe(200);
    expect(ready.headers['cache-control']).toBe('no-store');
    expect((await request(app).get('/api/health')).body.status).toBe('ok');

    readiness.shuttingDown = true;
    expect((await request(app).get('/readyz')).status).toBe(503);
    expect((await request(app).get('/livez')).status).toBe(200);
  });

  it('reports not ready when the origin database cannot answer', async () => {
    const { app, origin } = makeApp();
    origin.close();
    expect((await request(app).get('/readyz')).body).toEqual({ status: 'unavailable' });
  });

  it('stops taking connections, releases the database and exits once, with a forced exit after the timeout', () => {
    vi.useFakeTimers();
    const { logger, lines } = captureLogger();
    let closeCallback: ((error?: Error) => void) | undefined;
    const server = {
      close: vi.fn((callback: (error?: Error) => void) => {
        closeCallback = callback;
        return server;
      }),
      closeIdleConnections: vi.fn(),
      closeAllConnections: vi.fn(),
    };
    const release = vi.fn();
    const exit = vi.fn();
    const readiness = { shuttingDown: false };
    const shutdown = createShutdown({ server: server as never, release, logger, readiness, timeoutMs: 10_000, exit });

    shutdown('SIGTERM');
    shutdown('SIGINT');
    expect(readiness.shuttingDown).toBe(true);
    expect(server.close).toHaveBeenCalledTimes(1);
    expect(server.closeIdleConnections).toHaveBeenCalled();
    closeCallback?.();
    expect(release).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    expect(lines.map((line) => line.event)).toEqual(['shutdown.started', 'shutdown.completed']);

    const stuck = { ...server, close: vi.fn(() => stuck), closeAllConnections: vi.fn() };
    const exitStuck = vi.fn();
    createShutdown({ server: stuck as never, release, logger, readiness: { shuttingDown: false }, timeoutMs: 10_000, exit: exitStuck })('SIGTERM');
    vi.advanceTimersByTime(10_000);
    expect(stuck.closeAllConnections).toHaveBeenCalled();
    expect(exitStuck).toHaveBeenCalledWith(1);
    vi.useRealTimers();
  });
});

describe('logging', () => {
  it('writes one JSON line per request with the request id and never the key or query string', async () => {
    const { logger, lines } = captureLogger();
    const { app } = makeApp({ logger, apiKey: 'secret-key-123' });

    await request(app).get('/api/cache/item/user:101?delay=0').set('X-Request-Id', 'req-11111111');
    await request(app).post('/api/cache/item').set('Authorization', 'Bearer wrong-key-456').send({ key: 'a', value: 1 });

    const completed = lines.filter((line) => line.event === 'request.completed');
    expect(completed[0]).toMatchObject({ request_id: 'req-11111111', method: 'GET', path: '/api/cache/item/user:101', status: 200, service: 'cachemesh' });
    expect(lines.some((line) => line.event === 'auth.failed' && line.reason === 'invalid_key')).toBe(true);
    const text = JSON.stringify(lines);
    expect(text).not.toContain('wrong-key-456');
    expect(text).not.toContain('secret-key-123');
    expect(text).not.toContain('delay=0');
  });

  it('redacts secrets even when a whole header set is logged', () => {
    const { logger, lines } = captureLogger();
    logger.info({ req: { headers: { authorization: 'Bearer abc', 'x-api-key': 'k1' } }, note: 'sent Bearer xyz' });
    expect(JSON.stringify(lines)).not.toMatch(/abc|k1|xyz/);
  });

  it('logs the cause of a 500 on the server', async () => {
    const { logger, lines } = captureLogger();
    const { service } = makeApp();
    const controller = new CacheController(service);
    vi.spyOn(service, 'getAllEntries').mockImplementation(() => {
      throw new Error('boom');
    });
    const res = { status: vi.fn().mockReturnThis(), setHeader: vi.fn(), send: vi.fn() };
    await controller.getEntries({ log: logger, id: 'r-1' } as never, res as never);
    expect(res.status).toHaveBeenCalledWith(500);
    expect(lines.find((line) => line.event === 'request.failed')).toMatchObject({ operation: 'getEntries', err: { message: 'boom' } });
  });
});

describe('origin database schema', () => {
  it('sets the connection pragmas and records the schema version', () => {
    const origin = new OriginDatabase(':memory:');
    const db = (origin as unknown as { db: DatabaseSync }).db;
    expect(db.prepare('PRAGMA busy_timeout').get()).toEqual({ timeout: 5000 });
    expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
    expect(originSchemaVersion(db)).toBe(ORIGIN_SCHEMA_VERSION);
    origin.close();
  });

  it('opens a file made by 1.1.0, keeps its rows and does not seed over them', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cachemesh-origin-'));
    const file = path.join(dir, 'origin.db');
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE origin_entities (id TEXT PRIMARY KEY, category TEXT NOT NULL, name TEXT NOT NULL, payload TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO origin_entities VALUES ('mine:1', 'mine', 'Kept row', '{"a":1}', '2026-11-01T00:00:00.000Z');
    `);
    old.close();

    const origin = new OriginDatabase(file);
    expect(origin.getAll().map((entity) => entity.id)).toEqual(['mine:1']);
    expect(originSchemaVersion((origin as unknown as { db: DatabaseSync }).db)).toBe(ORIGIN_SCHEMA_VERSION);
    origin.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('refuses a database from a newer build instead of guessing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cachemesh-origin-'));
    const file = path.join(dir, 'origin.db');
    const newer = new DatabaseSync(file);
    newer.exec(`PRAGMA user_version = ${ORIGIN_SCHEMA_VERSION + 1};`);
    newer.close();
    expect(() => new OriginDatabase(file)).toThrow(/only knows up to/);
    // The failed open must not leave the file locked.
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
