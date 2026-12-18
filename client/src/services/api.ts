import type {
  CacheStats,
  CacheItemMetadata,
  StampedeDemoRequest,
  StampedeDemoResult,
  InvalidationPatternResult,
  CacheConfig,
  OriginEntity,
  OriginEntityInput,
  WriteAccess,
} from '../../../shared/types.js';
import { getApiKey } from './apiKey.js';

const API_BASE = '/api';

// Headers for requests that change state. The key is only attached when the
// user has entered one; an open server ignores the header.
function writeHeaders(withJsonBody: boolean): Record<string, string> {
  const headers: Record<string, string> = {};
  if (withJsonBody) headers['Content-Type'] = 'application/json';
  const key = getApiKey();
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

/**
 * Builds an Error from a failed response. The server answers errors as
 * application/problem+json (with the older `error` field kept); `error` is
 * preferred because it is the short form, `detail` is the fallback. A body
 * that is not JSON falls back to the given text and the status.
 */
export async function errorFrom(res: Response, fallback: string): Promise<Error> {
  const body: unknown = await res.json().catch(() => undefined);
  if (body && typeof body === 'object') {
    const { error, detail } = body as { error?: unknown; detail?: unknown };
    if (typeof error === 'string' && error) return new Error(error);
    if (typeof detail === 'string' && detail) return new Error(detail);
  }
  return new Error(`${fallback} (HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''}).`);
}

// A 401 needs a different message from any other failure: the fix is on this
// page (enter the key), not on the server.
async function throwIfUnauthorized(res: Response): Promise<void> {
  if (res.status !== 401) return;
  const body = await res.json().catch(() => ({ error: '' }));
  const reason = typeof body.error === 'string' && body.error ? body.error : 'Unauthorized.';
  throw new Error(`${reason} Enter the key under "API key" at the top of the page.`);
}

export async function fetchWriteAccess(): Promise<WriteAccess> {
  const res = await fetch(`${API_BASE}/health`);
  if (!res.ok) return 'open';
  const json = await res.json();
  return json.writeAccess === 'api-key' ? 'api-key' : 'open';
}

export async function fetchStats(): Promise<CacheStats> {
  const res = await fetch(`${API_BASE}/cache/stats`);
  if (!res.ok) throw await errorFrom(res, 'Could not load the cache stats');
  const json = await res.json();
  return json.data;
}

export async function fetchEntries(): Promise<CacheItemMetadata[]> {
  const res = await fetch(`${API_BASE}/cache/entries`);
  if (!res.ok) throw await errorFrom(res, 'Could not load the cache entries');
  const json = await res.json();
  return json.data;
}

export async function getItem(
  key: string,
  options?: { delay?: number; singleflight?: boolean }
): Promise<{
  data: unknown;
  source: 'cache' | 'origin';
  coalesced: boolean;
  latencyMs: number;
  metadata?: CacheItemMetadata;
}> {
  const params = new URLSearchParams();
  if (options?.delay !== undefined) params.append('delay', String(options.delay));
  if (options?.singleflight !== undefined) params.append('singleflight', String(options.singleflight));

  const url = `${API_BASE}/cache/item/${encodeURIComponent(key)}?${params.toString()}`;
  const res = await fetch(url);
  if (!res.ok) throw await errorFrom(res, 'Could not read the key');
  return res.json();
}

export async function setItem(key: string, value: unknown, ttlSeconds?: number): Promise<void> {
  const res = await fetch(`${API_BASE}/cache/item`, {
    method: 'POST',
    headers: writeHeaders(true),
    body: JSON.stringify({ key, value, ttlSeconds }),
  });
  await throwIfUnauthorized(res);
  if (!res.ok) throw await errorFrom(res, 'Could not store the key');
}

export async function deleteItem(key: string): Promise<void> {
  const res = await fetch(`${API_BASE}/cache/item/${encodeURIComponent(key)}`, {
    method: 'DELETE',
    headers: writeHeaders(false),
  });
  await throwIfUnauthorized(res);
  if (!res.ok) throw await errorFrom(res, 'Could not delete the key');
}

export async function clearAll(): Promise<void> {
  const res = await fetch(`${API_BASE}/cache/clear`, { method: 'POST', headers: writeHeaders(false) });
  await throwIfUnauthorized(res);
  if (!res.ok) throw await errorFrom(res, 'Could not clear the cache');
}

export async function purgePattern(pattern: string): Promise<InvalidationPatternResult> {
  const res = await fetch(`${API_BASE}/cache/purge`, {
    method: 'POST',
    headers: writeHeaders(true),
    body: JSON.stringify({ pattern }),
  });
  await throwIfUnauthorized(res);
  if (!res.ok) throw await errorFrom(res, 'Could not purge the pattern');
  const json = await res.json();
  return json.data;
}

export async function runStampedeDemo(req: StampedeDemoRequest): Promise<StampedeDemoResult> {
  const res = await fetch(`${API_BASE}/cache/stampede-demo`, {
    method: 'POST',
    headers: writeHeaders(true),
    body: JSON.stringify(req),
  });
  await throwIfUnauthorized(res);
  if (!res.ok) throw await errorFrom(res, 'The stampede simulation did not run');
  const json = await res.json();
  return json.data;
}

export async function updateConfig(config: Partial<CacheConfig>): Promise<CacheConfig> {
  const res = await fetch(`${API_BASE}/cache/config`, {
    method: 'POST',
    headers: writeHeaders(true),
    body: JSON.stringify(config),
  });
  await throwIfUnauthorized(res);
  if (!res.ok) throw await errorFrom(res, 'Could not save the settings');
  const json = await res.json();
  return json.data;
}

export async function fetchOriginEntities(): Promise<OriginEntity[]> {
  const res = await fetch(`${API_BASE}/origin/entities`);
  if (!res.ok) throw await errorFrom(res, 'Could not load the origin records');
  const json = await res.json();
  return json.data;
}

export async function saveOriginEntity(entity: OriginEntityInput): Promise<OriginEntity> {
  const res = await fetch(`${API_BASE}/origin/entities`, {
    method: 'POST',
    headers: writeHeaders(true),
    body: JSON.stringify(entity),
  });
  await throwIfUnauthorized(res);
  if (!res.ok) throw await errorFrom(res, 'Could not save the origin record');
  const json = await res.json();
  return json.data;
}
