export type PersistenceStatus = 'granted' | 'denied' | 'unsupported';

let asked: Promise<PersistenceStatus> | undefined;

/**
 * Asks the browser once to keep this site's data when space runs low.
 * Later calls return the first answer instead of asking again.
 */
export function requestPersistence(storage: Pick<StorageManager, 'persist'> | undefined = typeof navigator === 'undefined' ? undefined : navigator.storage): Promise<PersistenceStatus> {
  asked ??= (async (): Promise<PersistenceStatus> => {
    if (!storage || typeof storage.persist !== 'function') return 'unsupported';
    try {
      return (await storage.persist()) ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  })();
  return asked;
}

export function persistenceMessage(status: PersistenceStatus): string {
  if (status === 'granted') return 'This browser will keep the workspace unless you clear site data.';
  if (status === 'denied') return 'This browser may remove the workspace when it needs space. Export a backup to keep a copy.';
  return 'This browser cannot promise to keep the workspace. Export a backup to keep a copy.';
}

/** For tests: forget the earlier answer. */
export function resetPersistenceRequest(): void {
  asked = undefined;
}
