import { Inject } from '@nestjs/common';
import Sqlite from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.js';

export type Database = BetterSQLite3Database<typeof schema>;

export const SQLITE = Symbol('SQLITE');
export const DATABASE = Symbol('DATABASE');
export const InjectDatabase = () => Inject(DATABASE);

/** `drizzle/` sits next to `src/` and `dist/`, so the same relative path works for both. */
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

export function openSqlite(file: string): Sqlite.Database {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const sqlite = new Sqlite(file);
  // WAL lets the admin CLI write while the server is running; busy_timeout waits for locks.
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  return sqlite;
}

/**
 * Wraps the connection and applies pending migrations.
 *
 * better-sqlite3 is synchronous, so `db.transaction(fn)` runs to completion without yielding:
 * concurrent requests cannot interleave statements inside another request's transaction.
 * Keep transaction callbacks synchronous (`.run()`, `.get()`, `.all()`, never `await`).
 */
export function createDatabase(sqlite: Sqlite.Database): Database {
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return db;
}
