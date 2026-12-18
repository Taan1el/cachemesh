// Server settings, read once from the environment and checked at start so a
// bad value stops the process with a clear message instead of being ignored.

export interface RateLimitConfig {
  /** Requests per minute per client address on routes that touch every key or run many origin reads: purge, clear, stampede simulation. */
  bulkRpm: number;
  /** Requests per minute per client address on the other routes that change state. */
  writeRpm: number;
}

export interface AppConfig {
  port: number;
  /** Number of reverse proxies in front of the server whose X-Forwarded-For entries are believed. 0 means none. */
  trustProxyHops: number;
  logLevel: string;
  rateLimit: RateLimitConfig;
  shutdownTimeoutMs: number;
}

export class ConfigError extends Error {}

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];

function integer(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const message = `${name} must be a whole number between ${min} and ${max}, got "${raw}".`;
  if (!/^\d+$/.test(raw.trim())) throw new ConfigError(message);
  const value = Number(raw);
  if (value < min || value > max) throw new ConfigError(message);
  return value;
}

export const DEFAULT_RATE_LIMITS: RateLimitConfig = { bulkRpm: 30, writeRpm: 600 };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const underTest = env.NODE_ENV === 'test' || env.VITEST !== undefined;
  const logLevel = (env.LOG_LEVEL ?? (underTest ? 'silent' : 'info')).trim().toLowerCase();
  if (!LOG_LEVELS.includes(logLevel)) {
    throw new ConfigError(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}, got "${env.LOG_LEVEL}".`);
  }

  return {
    port: integer(env, 'PORT', 4002, 1, 65535),
    // A hop count, never "true": trusting every X-Forwarded-For entry lets any
    // caller choose the address the rate limits count against.
    trustProxyHops: integer(env, 'TRUST_PROXY', 0, 0, 10),
    logLevel,
    rateLimit: {
      bulkRpm: integer(env, 'RATE_LIMIT_BULK_RPM', DEFAULT_RATE_LIMITS.bulkRpm, 1, 100000),
      writeRpm: integer(env, 'RATE_LIMIT_WRITE_RPM', DEFAULT_RATE_LIMITS.writeRpm, 1, 100000),
    },
    shutdownTimeoutMs: integer(env, 'SHUTDOWN_TIMEOUT_MS', 10000, 100, 120000),
  };
}
