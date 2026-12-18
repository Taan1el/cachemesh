import { Router } from 'express';
import { CacheController } from '../controllers/cache.controller.js';
import { CacheService } from '../../../shared/cache.service.js';
import { DEFAULT_RATE_LIMITS, type RateLimitConfig } from '../config.js';
import { ipRateLimit, SlidingWindowLimiter } from '../middleware/rate-limit.js';

export interface ApiRouterOptions {
  /** 'api-key' when writes need the shared key, 'open' otherwise. */
  writeAccess?: 'open' | 'api-key';
  rateLimit?: RateLimitConfig;
  limiter?: SlidingWindowLimiter;
}

export function createApiRouter(cacheService: CacheService, options: ApiRouterOptions = {}): Router {
  const router = Router();
  const controller = new CacheController(cacheService);
  const limits = options.rateLimit ?? DEFAULT_RATE_LIMITS;
  const limiter = options.limiter ?? new SlidingWindowLimiter();
  // Purge and clear walk every key; the stampede simulation fires up to 200
  // origin reads. These share the tighter bucket.
  const bulk = ipRateLimit(limiter, 'bulk', limits.bulkRpm);
  const write = ipRateLimit(limiter, 'write', limits.writeRpm);

  // Health
  router.get('/health', (_req, res) => {
    const stats = cacheService.getStats();
    res.json({
      status: 'ok',
      service: 'CacheMesh',
      writeAccess: options.writeAccess ?? 'open',
      activeKeys: stats.keyCount,
      hitRatio: stats.hitRatio,
      policy: stats.activePolicy,
    });
  });

  // Cache Operations
  router.get('/cache/stats', controller.getStats);
  router.get('/cache/entries', controller.getEntries);
  router.get('/cache/item/:key', controller.getItem);
  router.post('/cache/item', write, controller.setItem);
  router.delete('/cache/item/:key', write, controller.deleteItem);
  router.post('/cache/clear', bulk, controller.clearAll);
  router.post('/cache/purge', bulk, controller.purgePattern);
  router.post('/cache/config', write, controller.updateConfig);

  // Thundering Herd Stampede Simulation
  router.post('/cache/stampede-demo', bulk, controller.stampedeDemo);

  // Origin DB
  router.get('/origin/entities', controller.getOriginEntities);
  router.post('/origin/entities', write, controller.upsertOriginEntity);

  return router;
}
