import type { Request, Response } from 'express';
import { CacheService } from '../../../shared/cache.service.js';
import { sendInvalid, sendProblem } from '../utils/problem.js';
import { checkBodyShape, checkQueryShape, checkText, isFiniteNumber, isRecord, LIMITS } from '../utils/validation.js';

// Logs the real error for operators and returns a generic message to the
// client. Internal error text (stack traces, file paths, SQL) must never
// reach the caller.
function sendServerError(req: Request, res: Response, context: string, err: unknown): void {
  req.log.error({ event: 'request.failed', operation: context, err }, 'request failed');
  sendProblem(req, res, 500, {
    code: 'internal',
    detail: 'The server could not complete the request. Try again; if it keeps failing, check the server log for this request id.',
    error: 'Internal server error',
  });
}

function keyParam(req: Request): string {
  const rawKey = req.params.key;
  return Array.isArray(rawKey) ? String(rawKey[0]) : String(rawKey);
}

/** Runs the checks in order and sends a 400 for the first one that fails. Returns true when the request may go on. */
function passes(req: Request, res: Response, ...checks: Array<string | undefined>): boolean {
  const problem = checks.find((check) => check !== undefined);
  if (problem === undefined) return true;
  sendInvalid(req, res, problem);
  return false;
}

export class CacheController {
  constructor(private cacheService: CacheService) {}

  public getStats = async (req: Request, res: Response) => {
    try {
      const stats = this.cacheService.getStats();
      res.json({ success: true, data: stats });
    } catch (err) {
      sendServerError(req, res, 'getStats', err);
    }
  };

  public getEntries = async (req: Request, res: Response) => {
    try {
      const entries = this.cacheService.getAllEntries();
      res.json({ success: true, data: entries });
    } catch (err) {
      sendServerError(req, res, 'getEntries', err);
    }
  };

  public getItem = async (req: Request, res: Response) => {
    try {
      const key = keyParam(req);
      if (!passes(req, res, checkQueryShape(req.query, ['delay', 'singleflight']), checkText(key, 'Key', LIMITS.keyLength))) return;

      let delay: number | undefined;
      if (req.query.delay !== undefined) {
        const parsed = Number(req.query.delay);
        if (req.query.delay === '' || !Number.isFinite(parsed) || parsed < 0) {
          sendInvalid(req, res, 'Query param "delay" must be a non-negative number');
          return;
        }
        delay = Math.min(parsed, 5000);
      }
      const singleflightParam = req.query.singleflight;
      if (singleflightParam !== undefined && singleflightParam !== 'true' && singleflightParam !== 'false') {
        sendInvalid(req, res, 'Query param "singleflight" must be "true" or "false"');
        return;
      }
      const singleflight = singleflightParam !== 'false';

      const result = await this.cacheService.get(key, {
        simulatedOriginDelayMs: delay,
        useSingleflight: singleflight,
      });

      if (result.value === null || result.value === undefined) {
        sendProblem(req, res, 404, { code: 'not-found', detail: `Key '${key}' not found in cache or origin` });
        return;
      }

      res.json({
        success: true,
        data: result.value,
        source: result.source,
        coalesced: result.coalesced,
        latencyMs: result.latencyMs,
        metadata: result.metadata,
      });
    } catch (err) {
      sendServerError(req, res, 'getItem', err);
    }
  };

  public setItem = async (req: Request, res: Response) => {
    try {
      if (!passes(req, res, checkBodyShape(req.body, ['key', 'value', 'ttlSeconds']))) return;
      const { key, value, ttlSeconds } = req.body ?? {};
      if (!passes(req, res, checkText(key, 'Field "key"', LIMITS.keyLength))) return;
      if (ttlSeconds !== undefined && (!isFiniteNumber(ttlSeconds) || ttlSeconds < 0 || ttlSeconds > LIMITS.maxTtlSeconds)) {
        sendInvalid(req, res, `Field "ttlSeconds" must be a non-negative number of at most ${LIMITS.maxTtlSeconds}`);
        return;
      }

      const result = this.cacheService.set(key, value, ttlSeconds);
      res.json({ success: true, data: { key, evicted: result.evicted } });
    } catch (err) {
      sendServerError(req, res, 'setItem', err);
    }
  };

  public deleteItem = async (req: Request, res: Response) => {
    try {
      const key = keyParam(req);
      if (!passes(req, res, checkQueryShape(req.query, []), checkText(key, 'Key', LIMITS.keyLength))) return;
      const deleted = this.cacheService.delete(key);
      res.json({ success: true, data: { key, deleted } });
    } catch (err) {
      sendServerError(req, res, 'deleteItem', err);
    }
  };

  public clearAll = async (req: Request, res: Response) => {
    try {
      if (!passes(req, res, checkBodyShape(req.body, []))) return;
      this.cacheService.clear();
      res.json({ success: true, message: 'Cache successfully cleared' });
    } catch (err) {
      sendServerError(req, res, 'clearAll', err);
    }
  };

  public purgePattern = async (req: Request, res: Response) => {
    try {
      if (!passes(req, res, checkBodyShape(req.body, ['pattern']))) return;
      const { pattern } = req.body ?? {};
      if (!passes(req, res, checkText(pattern, 'Field "pattern"', LIMITS.patternLength))) return;
      const result = this.cacheService.purgePattern(pattern);
      res.json({ success: true, data: result });
    } catch (err) {
      sendServerError(req, res, 'purgePattern', err);
    }
  };

  public stampedeDemo = async (req: Request, res: Response) => {
    try {
      if (!passes(req, res, checkBodyShape(req.body, ['key', 'concurrentRequests', 'simulatedOriginDelayMs', 'useSingleflight']))) return;
      const { key, concurrentRequests, simulatedOriginDelayMs, useSingleflight } = req.body ?? {};
      if (!passes(req, res, checkText(key, 'Field "key"', LIMITS.keyLength))) return;

      const requestedCount = Number(concurrentRequests);
      if (!Number.isFinite(requestedCount) || requestedCount < 1) {
        sendInvalid(req, res, 'Field "concurrentRequests" must be a positive number');
        return;
      }
      const count = Math.min(Math.max(1, Math.round(requestedCount)), 200);

      let delay = 90;
      if (simulatedOriginDelayMs !== undefined) {
        const parsedDelay = Number(simulatedOriginDelayMs);
        if (!Number.isFinite(parsedDelay) || parsedDelay < 0) {
          sendInvalid(req, res, 'Field "simulatedOriginDelayMs" must be a non-negative number');
          return;
        }
        delay = Math.min(parsedDelay, 5000);
      }
      if (useSingleflight !== undefined && typeof useSingleflight !== 'boolean') {
        sendInvalid(req, res, 'Field "useSingleflight" must be true or false');
        return;
      }

      const result = await this.cacheService.runStampedeDemo({
        key,
        concurrentRequests: count,
        simulatedOriginDelayMs: delay,
        useSingleflight: useSingleflight !== false,
      });

      res.json({ success: true, data: result });
    } catch (err) {
      sendServerError(req, res, 'stampedeDemo', err);
    }
  };

  public updateConfig = async (req: Request, res: Response) => {
    try {
      if (!passes(req, res, checkBodyShape(req.body, ['capacity', 'defaultTtlSeconds', 'policy']))) return;
      const { capacity, defaultTtlSeconds, policy } = req.body ?? {};

      if (
        capacity !== undefined &&
        (!isFiniteNumber(capacity) || capacity < 1 || !Number.isInteger(capacity) || capacity > LIMITS.maxCapacity)
      ) {
        sendInvalid(req, res, `Field "capacity" must be a positive integer of at most ${LIMITS.maxCapacity}`);
        return;
      }
      if (
        defaultTtlSeconds !== undefined &&
        (!isFiniteNumber(defaultTtlSeconds) || defaultTtlSeconds < 0 || defaultTtlSeconds > LIMITS.maxTtlSeconds)
      ) {
        sendInvalid(req, res, `Field "defaultTtlSeconds" must be a non-negative number of at most ${LIMITS.maxTtlSeconds}`);
        return;
      }
      if (policy !== undefined && policy !== 'LRU' && policy !== 'LFU') {
        sendInvalid(req, res, 'Field "policy" must be "LRU" or "LFU"');
        return;
      }

      const updated = this.cacheService.updateConfig({ capacity, defaultTtlSeconds, policy });
      res.json({ success: true, data: updated });
    } catch (err) {
      sendServerError(req, res, 'updateConfig', err);
    }
  };

  public getOriginEntities = async (req: Request, res: Response) => {
    try {
      const entities = this.cacheService.getOriginEntities();
      res.json({ success: true, data: entities });
    } catch (err) {
      sendServerError(req, res, 'getOriginEntities', err);
    }
  };

  public upsertOriginEntity = async (req: Request, res: Response) => {
    try {
      if (!passes(req, res, checkBodyShape(req.body, ['id', 'category', 'name', 'payload']))) return;
      const { id, category, name, payload } = req.body ?? {};
      if (
        !passes(
          req,
          res,
          checkText(id, 'Field "id"', LIMITS.keyLength),
          checkText(category, 'Field "category"', LIMITS.categoryLength),
          checkText(name, 'Field "name"', LIMITS.nameLength)
        )
      ) {
        return;
      }
      if (payload !== undefined && !isRecord(payload)) {
        sendInvalid(req, res, 'Field "payload" must be an object');
        return;
      }
      const created = this.cacheService.upsertOriginEntity(id, category, name, payload || {});
      res.json({ success: true, data: created });
    } catch (err) {
      sendServerError(req, res, 'upsertOriginEntity', err);
    }
  };
}
