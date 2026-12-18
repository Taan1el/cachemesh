import { Writable } from 'node:stream';
import { CacheService } from '../../shared/cache.service.js';
import { OriginDatabase } from '../src/db/origin.js';
import { createApp, type AppOptions } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { createLogger } from '../src/logger.js';

/** A logger that writes JSON lines into an array the test can read. */
export function captureLogger(level = 'info') {
  const lines: Array<Record<string, unknown>> = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      for (const line of String(chunk).split('\n')) if (line.trim()) lines.push(JSON.parse(line));
      done();
    },
  });
  return { logger: createLogger({ level }, stream), lines };
}

export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return { ...loadConfig({ NODE_ENV: 'test' }), ...overrides };
}

/** An app on an in-memory origin database with writes open unless `apiKey` is given. */
export function makeApp(options: AppOptions = {}) {
  const origin = new OriginDatabase(':memory:');
  const service = new CacheService(origin, 10);
  const context = createApp(service, { config: testConfig(), origin, ...options });
  return { ...context, origin, service };
}
