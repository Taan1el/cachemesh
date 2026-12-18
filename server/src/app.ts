import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApiRouter } from './routes/api.routes.js';
import { CacheService } from '../../shared/cache.service.js';
import { OriginDatabase } from './db/origin.js';
import { findPackageDir } from './lib/repoPaths.js';
import { normalizeApiKey, requireApiKeyForWrites } from './middleware/api-key.js';
import { loadConfig, type AppConfig } from './config.js';
import { createLogger, type Logger } from './logger.js';
import { requestContext } from './middleware/request-context.js';
import { noStore, securityHeaders } from './middleware/security.js';
import { requireJsonBody } from './middleware/content-type.js';
import { SlidingWindowLimiter } from './middleware/rate-limit.js';
import { sendProblem } from './utils/problem.js';
import type { ReadinessState } from './lifecycle.js';

// Resolve against the repo root itself (found by identity, not a fixed
// relative depth; see repoPaths.ts for why) instead of process.cwd(), so
// the server finds the client build the same way whether it is started
// from source (tsx) or the compiled build, from the server/ workspace
// directory, the repo root, or a Docker WORKDIR.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRootDir = findPackageDir(__dirname, 'cachemesh');

/**
 * Largest request body the API reads. Cache values are arbitrary JSON; 64 kB
 * holds any value the dashboard can enter with room to spare, and keeps one
 * request from filling the cache's memory.
 */
export const JSON_BODY_LIMIT = '64kb';

export interface AppOptions {
  /**
   * Shared key required on every write request. Defaults to the
   * CACHEMESH_API_KEY environment variable; blank means no key.
   */
  apiKey?: string;
  config?: AppConfig;
  logger?: Logger;
  /** The origin database the readiness probe checks. Created when no cache service is given. */
  origin?: OriginDatabase;
}

export interface AppContext {
  app: Express;
  cacheService: CacheService;
  config: AppConfig;
  logger: Logger;
  readiness: ReadinessState;
  origin?: OriginDatabase;
}

export function createApp(cacheService?: CacheService, options?: AppOptions): AppContext {
  const config = options?.config ?? loadConfig();
  const logger = options?.logger ?? createLogger({ level: config.logLevel });
  const readiness: ReadinessState = { shuttingDown: false };
  let origin = options?.origin;
  if (!cacheService && !origin) origin = new OriginDatabase();
  const service = cacheService ?? new CacheService(origin!);
  const apiKey = normalizeApiKey(options ? options.apiKey : process.env.CACHEMESH_API_KEY);

  const app = express();
  app.disable('x-powered-by');
  // A hop count from TRUST_PROXY, or off. Never `true`: that would let any
  // caller pick the address the rate limits count against.
  app.set('trust proxy', config.trustProxyHops > 0 ? config.trustProxyHops : false);

  // No CORS: the dashboard is served by this same server, and the dev server
  // proxies /api, so no other origin needs to call the API from a browser.
  app.use(requestContext(logger));
  app.use(...securityHeaders());

  // Liveness is cheap and touches nothing. Readiness asks the origin
  // database, and turns to 503 as soon as shutdown starts so a load balancer
  // stops sending traffic.
  app.get('/livez', noStore, (_req, res) => {
    res.json({ status: 'alive' });
  });
  app.get('/readyz', noStore, (req, res) => {
    if (readiness.shuttingDown) {
      res.status(503).json({ status: 'shutting_down' });
      return;
    }
    try {
      origin?.ping();
      res.json({ status: 'ready' });
    } catch (err) {
      req.log.error({ event: 'readiness.failed', err }, 'origin database check failed');
      res.status(503).json({ status: 'unavailable' });
    }
  });

  app.use('/api', noStore);
  // The guard runs before body parsing so an unauthenticated write is
  // rejected without its payload ever being read.
  app.use('/api', requireApiKeyForWrites(apiKey));
  app.use('/api', requireJsonBody);
  // Compressed request bodies are refused (415): no client sends one, and a
  // small compressed body can expand far past the limit while it is read.
  app.use('/api', express.json({ limit: JSON_BODY_LIMIT, inflate: false }));

  app.use(
    '/api',
    createApiRouter(service, {
      writeAccess: apiKey ? 'api-key' : 'open',
      rateLimit: config.rateLimit,
      limiter: new SlidingWindowLimiter(),
    })
  );

  // Unknown API paths answer in the same problem format as every other error.
  app.use('/api', (req, res) => {
    sendProblem(req, res, 404, { code: 'not-found', detail: 'There is no such API route. Check the method and path against the API reference.' });
  });

  // Serve static client build if present.
  const clientDistPath = path.resolve(repoRootDir, 'client', 'dist');
  if (fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(clientDistPath, 'index.html'));
    });
  }

  // The one error handler. Errors are logged on the server only; the client
  // never sees raw error text, a stack trace, SQL or a file path.
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);

    // Errors from the body parser carry a status and a type; everything else is a 500.
    const parsed = err as { status?: number; statusCode?: number; type?: string };
    const status = parsed.status ?? parsed.statusCode;
    if (parsed.type === 'entity.too.large') {
      return sendProblem(req, res, 413, {
        code: 'payload-too-large',
        detail: `The request body is larger than the ${JSON_BODY_LIMIT} this API accepts. Store a smaller value.`,
      });
    }
    if (parsed.type === 'entity.parse.failed') {
      return sendProblem(req, res, 400, {
        code: 'invalid-json',
        detail: 'The request body is not valid JSON. Check for a missing quote, comma or bracket.',
      });
    }
    if (parsed.type === 'charset.unsupported' || parsed.type === 'encoding.unsupported') {
      return sendProblem(req, res, 415, {
        code: 'unsupported-media-type',
        detail: 'Send the request body as UTF-8 JSON without compression.',
      });
    }
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return sendProblem(req, res, status, { code: 'invalid-request', detail: 'The request could not be processed. Check it and try again.' });
    }

    req.log.error({ event: 'request.failed', err }, 'unhandled server error');
    sendProblem(req, res, 500, {
      code: 'internal',
      detail: 'The server could not complete the request. Try again; if it keeps failing, check the server log for this request id.',
      error: 'Internal server error',
    });
  });

  return { app, cacheService: service, config, logger, readiness, origin };
}
