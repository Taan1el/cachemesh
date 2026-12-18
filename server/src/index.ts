import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createLogger } from './logger.js';
import { createShutdown } from './lifecycle.js';
import { normalizeApiKey } from './middleware/api-key.js';

const config = loadConfig();
const logger = createLogger({ level: config.logLevel });
const { app, cacheService, readiness, origin } = createApp(undefined, { config, logger, apiKey: process.env.CACHEMESH_API_KEY });
cacheService.startExpirySweep();

const server = app.listen(config.port, () => {
  logger.info(
    {
      event: 'startup',
      port: config.port,
      node: process.version,
      write_access: normalizeApiKey(process.env.CACHEMESH_API_KEY) ? 'api-key' : 'open',
      trust_proxy_hops: config.trustProxyHops,
      log_level: config.logLevel,
    },
    `CacheMesh gateway listening on http://localhost:${config.port}`
  );
  if (!normalizeApiKey(process.env.CACHEMESH_API_KEY)) {
    logger.warn({ event: 'startup.open_writes' }, 'No API key set: write requests are open. Set CACHEMESH_API_KEY to require one.');
  }
});

const shutdown = createShutdown({
  server,
  release: () => {
    cacheService.stopExpirySweep();
    origin?.close();
  },
  logger,
  readiness,
  timeoutMs: config.shutdownTimeoutMs,
});
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('uncaughtException', (err) => {
  logger.fatal({ event: 'process.uncaught_exception', err }, 'uncaught exception');
  shutdown('uncaughtException');
});
process.on('unhandledRejection', (reason) => {
  logger.error({ event: 'process.unhandled_rejection', err: reason }, 'unhandled promise rejection');
});
