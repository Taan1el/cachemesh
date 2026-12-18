import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { StorageWriteError, clearWorkspace, loadMode, loadWorkspaceSnapshot, saveMode, saveWorkspace } from './workspace';

describe('browser workspace transactions', () => {
  it('round trips, separates mode, rejects stale writers, and retains revisions after clearing', async () => {
    const first = await loadWorkspaceSnapshot();
    const revision = await saveWorkspace({ events: ['synthetic'] }, { expectedRevision: first.revision });
    await saveMode('sample');
    expect(await loadMode()).toBe('sample');
    expect((await loadWorkspaceSnapshot()).data).toEqual({ events: ['synthetic'] });
    await expect(saveWorkspace({ lost: true }, { expectedRevision: first.revision })).rejects.toThrow('another tab');
    expect((await loadWorkspaceSnapshot()).revision).toBe(revision);
    await clearWorkspace();
    expect((await loadWorkspaceSnapshot()).data).toBeNull();
    await expect(saveWorkspace({}, { expectedRevision: revision })).rejects.toThrow('another tab');
    await saveMode('workspace');
    expect(await loadMode()).toBe('workspace');
  });
});


describe('storage failures', () => {
  it('turns a full browser store into a message about backups and keeps the saved workspace', async () => {
    const before = await loadWorkspaceSnapshot();
    const saved = await saveWorkspace({ kept: true }, { expectedRevision: before.revision });
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    });
    const failure = await saveWorkspace({ lost: true }, { expectedRevision: saved }).catch((error: unknown) => error);
    put.mockRestore();
    expect(failure).toBeInstanceOf(StorageWriteError);
    expect((failure as StorageWriteError).quota).toBe(true);
    expect((failure as Error).message).toMatch(/no space left/);
    expect((failure as Error).message).toMatch(/Export a backup/);
    const after = await loadWorkspaceSnapshot();
    expect(after.data).toEqual({ kept: true });
    expect(after.revision).toBe(saved);
  });

  it('explains any other refused write the same way, for the workspace and the mode', async () => {
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('The object could not be cloned.', 'DataCloneError');
    });
    await expect(saveWorkspace({ a: 1 })).rejects.toThrow('could not save your workspace');
    await expect(saveMode('workspace')).rejects.toThrow(/Export a backup/);
    put.mockRestore();
    await expect(saveMode('sample')).resolves.toBeUndefined();
  });

  it('leaves its own messages alone', async () => {
    await expect(saveWorkspace({}, { expectedRevision: -1 })).rejects.toThrow('non-negative safe integer');
  });
});

describe('connection events', () => {
  it('closes its connection when another tab upgrades the database, so the upgrade is not blocked', async () => {
    await indexedDB.deleteDatabase('cachemesh-local');
    await loadWorkspaceSnapshot();
    const blocked = vi.fn();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('cachemesh-local', 2);
      request.onblocked = blocked;
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(); };
    });
    expect(blocked).not.toHaveBeenCalled();
    await new Promise<void>((resolve) => { const request = indexedDB.deleteDatabase('cachemesh-local'); request.onsuccess = () => resolve(); });
  });

  it('tells the person to close other tabs when the upgrade is blocked', async () => {
    vi.resetModules();
    const fresh = await import('./workspace');
    const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      const request = {} as IDBOpenDBRequest;
      queueMicrotask(() => (request.onblocked as (() => void) | null)?.());
      return request;
    });
    await expect(fresh.loadWorkspaceSnapshot()).rejects.toThrow('Close other CacheMesh tabs');
    open.mockRestore();
  });
});
