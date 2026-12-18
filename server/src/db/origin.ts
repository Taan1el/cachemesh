import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { OriginEntity } from '../../../shared/types.js';
import type { OriginStore } from '../../../shared/origin-store.js';
import { ORIGIN_SEED_ENTITIES } from '../../../shared/origin-seed.js';
import { findPackageDir } from '../lib/repoPaths.js';

// Resolve against the server/ package directory itself (found by identity,
// not a fixed relative depth; see repoPaths.ts for why) instead of
// process.cwd(), so the database always lands at server/data/origin.db
// regardless of the directory the process was started from, whether it is
// running from source (tsx) or the compiled build.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverDir = findPackageDir(__dirname, '@cachemesh/server');

/** Settings every connection needs. They are per connection in SQLite, so they are applied each time one opens. */
export function applyConnectionSettings(db: DatabaseSync): void {
  // WAL lets readers and the writer work at once; NORMAL syncs at
  // checkpoints, which is safe in WAL mode. The timeout makes a second writer
  // wait for the lock instead of failing at once.
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA foreign_keys = ON;');
}

// Schema changes are numbered steps. The number applied so far is kept in
// SQLite's own `PRAGMA user_version`; each step runs once, in order, inside a
// transaction together with the version bump, so a failed step leaves the
// database as it was. Never edit a step that has shipped: add the next one.
type Migration = (db: DatabaseSync) => void;

/** Version 1 is the table as released up to 1.1.0, which had no version number. IF NOT EXISTS lets an older file pass through unchanged. */
const baseline: Migration = (db) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS origin_entities (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      payload TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
};

export const ORIGIN_MIGRATIONS: readonly Migration[] = [baseline];
export const ORIGIN_SCHEMA_VERSION = ORIGIN_MIGRATIONS.length;

export function originSchemaVersion(db: DatabaseSync): number {
  return (db.prepare('PRAGMA user_version;').get() as { user_version: number }).user_version;
}

/** Brings the origin database up to the current schema. Safe to call on every start. */
export function migrateOrigin(db: DatabaseSync): number {
  const current = originSchemaVersion(db);
  if (current > ORIGIN_SCHEMA_VERSION) {
    throw new Error(
      `The origin database is at schema version ${current}, but this build of CacheMesh only knows up to ${ORIGIN_SCHEMA_VERSION}. Run a newer build, or restore a backup made before the upgrade.`
    );
  }
  for (let version = current + 1; version <= ORIGIN_SCHEMA_VERSION; version += 1) {
    db.exec('BEGIN IMMEDIATE;');
    try {
      ORIGIN_MIGRATIONS[version - 1](db);
      // PRAGMA takes no bound parameters. The number comes from the loop, never from input.
      db.exec(`PRAGMA user_version = ${Math.trunc(version)};`);
      db.exec('COMMIT;');
    } catch (error) {
      db.exec('ROLLBACK;');
      throw error;
    }
  }
  return ORIGIN_SCHEMA_VERSION;
}

export class OriginDatabase implements OriginStore {
  private db: DatabaseSync;

  constructor(dbPath?: string) {
    const finalPath = dbPath || path.resolve(serverDir, 'data', 'origin.db');
    const dir = path.dirname(finalPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new DatabaseSync(finalPath);
    try {
      this.initSchema();
      this.seedDefaults();
    } catch (error) {
      // Leave no open handle behind: the file stays usable by a newer build or a restore.
      this.db.close();
      throw error;
    }
  }

  private initSchema(): void {
    applyConnectionSettings(this.db);
    migrateOrigin(this.db);
  }

  /** Cheap query the readiness probe runs; throws if the database cannot answer. */
  public ping(): void {
    this.db.prepare('SELECT 1').get();
  }

  private seedDefaults(): void {
    const countStmt = this.db.prepare('SELECT COUNT(*) as cnt FROM origin_entities');
    const result = countStmt.get() as { cnt: number };
    if (result.cnt === 0) {
      const insertStmt = this.db.prepare(
        'INSERT INTO origin_entities (id, category, name, payload, updated_at) VALUES (?, ?, ?, ?, ?)'
      );

      const now = new Date().toISOString();
      for (const item of ORIGIN_SEED_ENTITIES) {
        insertStmt.run(item.id, item.category, item.name, JSON.stringify(item.payload), now);
      }
    }
  }

  public async getEntity(id: string, simulatedDelayMs: number = 80): Promise<OriginEntity | null> {
    if (simulatedDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, simulatedDelayMs));
    }

    const stmt = this.db.prepare('SELECT * FROM origin_entities WHERE id = ?');
    const row = stmt.get(id) as { id: string; category: string; name: string; payload: string; updated_at: string } | undefined;
    if (!row) return null;

    return {
      id: row.id,
      category: row.category,
      name: row.name,
      payload: JSON.parse(row.payload),
      updatedAt: row.updated_at,
    };
  }

  public upsertEntity(id: string, category: string, name: string, payload: Record<string, unknown>): OriginEntity {
    const now = new Date().toISOString();
    const payloadStr = JSON.stringify(payload);
    const stmt = this.db.prepare(`
      INSERT INTO origin_entities (id, category, name, payload, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        name = excluded.name,
        payload = excluded.payload,
        updated_at = excluded.updated_at
    `);
    stmt.run(id, category, name, payloadStr, now);
    return { id, category, name, payload, updatedAt: now };
  }

  public getAll(): OriginEntity[] {
    const stmt = this.db.prepare('SELECT * FROM origin_entities ORDER BY id ASC');
    const rows = stmt.all() as Array<{ id: string; category: string; name: string; payload: string; updated_at: string }>;
    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      name: r.name,
      payload: JSON.parse(r.payload),
      updatedAt: r.updated_at,
    }));
  }

  public close(): void {
    this.db.close();
  }
}
