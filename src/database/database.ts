import { Inject, Logger } from '@nestjs/common';
import Sqlite from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { copyFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.js';

export type Database = BetterSQLite3Database<typeof schema>;

export const SQLITE = Symbol('SQLITE');
export const DATABASE = Symbol('DATABASE');
export const InjectDatabase = () => Inject(DATABASE);

/** `drizzle/` sits next to `src/` and `dist/`, so the same relative path works for both. */
const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));

const PROBE = 'SELECT count(*) FROM sqlite_master';
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

function openKeyed(file: string, key: string): Sqlite.Database {
  const sqlite = new Sqlite(file);
  try {
    // The cipher and key must be set before any other statement touches the file.
    sqlite.pragma("cipher = 'chacha20'");
    sqlite.pragma(`key = ${quote(key)}`);
    sqlite.prepare(PROBE).get();
    return sqlite;
  } catch (error) {
    sqlite.close();
    throw error;
  }
}

/** Encrypts a legacy plaintext database in place; false when the file is not readable plaintext. */
function encryptPlaintext(file: string, key: string): boolean {
  const plain = new Sqlite(file);
  try {
    plain.prepare(PROBE).get();
  } catch {
    plain.close();
    return false;
  }
  // rekey is unsupported in WAL mode, so fold the WAL in and switch to a rollback journal first.
  plain.pragma('wal_checkpoint(TRUNCATE)');
  plain.pragma('journal_mode = DELETE');
  const backup = `${file}.pre-encryption`;
  copyFileSync(file, backup);
  plain.pragma("cipher = 'chacha20'");
  plain.pragma(`rekey = ${quote(key)}`);
  plain.close();
  openKeyed(file, key).close();
  unlinkSync(backup);
  new Logger('Database').warn('Encrypted the existing plaintext database');
  return true;
}

const wrongKeyError = (cause?: unknown) =>
  new Error('Cannot open the database: wrong NOTIFLY_DATABASE_KEY or not a notifly database', {
    cause,
  });

function openIntactKeyed(file: string, key: string): Sqlite.Database | undefined {
  let sqlite: Sqlite.Database;
  try {
    sqlite = openKeyed(file, key);
  } catch {
    return undefined;
  }
  try {
    if (sqlite.pragma('quick_check', { simple: true }) === 'ok') return sqlite;
  } catch {
    // fall through: treated as not intact
  }
  sqlite.close();
  return undefined;
}

/** A leftover plaintext copy means a prior encryption was interrupted: drop it, or stop for manual recovery. */
function settlePreEncryptionCopy(file: string, key: string, backup: string): Sqlite.Database {
  const intact = openIntactKeyed(file, key);
  if (intact) {
    try {
      unlinkSync(backup);
    } catch (cause) {
      intact.close();
      throw new Error(
        `Cannot remove the plaintext pre-encryption copy at ${backup}; delete it manually`,
        { cause },
      );
    }
    new Logger('Database').warn('Removed a leftover plaintext pre-encryption copy');
    return intact;
  }
  // Interrupted before the rekey started: the main file is still plaintext, so migrate it again.
  if (encryptPlaintext(file, key)) return openKeyed(file, key);
  // A wrong key looks the same as a torn rekey, so never overwrite the main file automatically.
  throw new Error(
    `Cannot open the database with this NOTIFLY_DATABASE_KEY. A plaintext copy from an interrupted ` +
      `encryption exists at ${backup}; if the key is correct, stop the server and replace the ` +
      `database with that copy to retry`,
  );
}

export function openSqlite(file: string, key?: string): Sqlite.Database {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  let sqlite: Sqlite.Database;
  if (file === ':memory:') {
    sqlite = new Sqlite(file);
  } else {
    if (!key) throw new Error('A database key is required to open an encrypted database');
    const backup = `${file}.pre-encryption`;
    if (existsSync(backup)) {
      sqlite = settlePreEncryptionCopy(file, key, backup);
    } else {
      try {
        sqlite = openKeyed(file, key);
      } catch (error) {
        if ((error as { code?: string }).code !== 'SQLITE_NOTADB') throw error;
        if (!encryptPlaintext(file, key)) throw wrongKeyError(error);
        sqlite = openKeyed(file, key);
      }
    }
  }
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
 * Transactions that read before they write pass `{ behavior: 'immediate' }`: the admin CLI writes
 * from another process, and SQLite refuses to upgrade a read that a commit has made stale.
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
