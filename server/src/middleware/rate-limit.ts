import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { sendProblem } from '../utils/problem.js';

const WINDOW_MS = 60_000;

export interface RateLimitDecision {
  allowed: boolean;
  /** Seconds until the oldest counted request leaves the window. */
  retryAfterSeconds: number;
}

/**
 * Sliding one-minute window per key. Keys that are never seen again (one per
 * client address) are swept once a window so the map cannot grow without end.
 */
export class SlidingWindowLimiter {
  private windows = new Map<string, number[]>();
  private lastSweep = 0;

  constructor(private now: () => number = Date.now) {}

  check(key: string, limitPerMinute: number): RateLimitDecision {
    const now = this.now();
    if (now - this.lastSweep >= WINDOW_MS) this.sweep(now);
    const recent = (this.windows.get(key) ?? []).filter((time) => time > now - WINDOW_MS);
    if (recent.length >= limitPerMinute) {
      this.windows.set(key, recent);
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((recent[0] + WINDOW_MS - now) / 1000)) };
    }
    recent.push(now);
    this.windows.set(key, recent);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  sweep(now = this.now()): void {
    this.lastSweep = now;
    for (const [key, times] of this.windows) {
      if (times.length === 0 || times[times.length - 1] <= now - WINDOW_MS) this.windows.delete(key);
    }
  }

  get size(): number {
    return this.windows.size;
  }
}

/**
 * Limits how often one client address may call a group of routes. The address
 * is `req.ip`, which only follows X-Forwarded-For for as many proxies as
 * TRUST_PROXY names.
 */
export function ipRateLimit(limiter: SlidingWindowLimiter, bucket: string, limitPerMinute: number): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const decision = limiter.check(`${bucket}:${req.ip ?? 'unknown'}`, limitPerMinute);
    if (decision.allowed) return next();

    req.log.warn(
      { event: 'rate_limit.exceeded', bucket, limit_per_minute: limitPerMinute, retry_after_seconds: decision.retryAfterSeconds },
      'client address rate limit exceeded'
    );
    sendProblem(req, res, 429, {
      code: 'rate-limited',
      detail: `Too many requests of this kind from this address (limit ${limitPerMinute} per minute). Wait ${decision.retryAfterSeconds} seconds, then try again.`,
      headers: { 'Retry-After': String(decision.retryAfterSeconds) },
    });
  };
}
