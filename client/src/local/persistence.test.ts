import { beforeEach, describe, expect, it, vi } from 'vitest';
import { persistenceMessage, requestPersistence, resetPersistenceRequest } from './persistence';

beforeEach(() => resetPersistenceRequest());

describe('storage persistence', () => {
  it('asks the browser once and keeps the first answer', async () => {
    const persist = vi.fn(async () => true);
    expect(await requestPersistence({ persist })).toBe('granted');
    expect(await requestPersistence({ persist })).toBe('granted');
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('reports a refusal, a thrown error and a missing API in plain words', async () => {
    expect(await requestPersistence({ persist: async () => false })).toBe('denied');
    resetPersistenceRequest();
    expect(await requestPersistence({ persist: async () => { throw new Error('blocked'); } })).toBe('denied');
    resetPersistenceRequest();
    expect(await requestPersistence(undefined as never)).toBe('unsupported');
    expect(persistenceMessage('granted')).toMatch(/will keep the workspace/);
    expect(persistenceMessage('denied')).toMatch(/may remove the workspace.*Export a backup/);
    expect(persistenceMessage('unsupported')).toMatch(/cannot promise.*Export a backup/);
  });
});
