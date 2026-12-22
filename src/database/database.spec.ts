import Sqlite from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, openSqlite } from './database.js';

const PLAIN_HEADER = 'SQLite format 3\0';
const header = (file: string) => readFileSync(file).subarray(0, 16).toString('latin1');

const writePlain = (path: string) => {
  const plain = new Sqlite(path);
  plain.exec('CREATE TABLE t(x)');
  plain.prepare('INSERT INTO t VALUES (?)').run('[TEST] legacy');
  plain.close();
};

describe('openSqlite', () => {
  let dir: string;
  let file: string;
  const open: Sqlite.Database[] = [];
  const track = (db: Sqlite.Database) => (open.push(db), db);

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'notifly-db-'));
    file = join(dir, 'notifly.db');
  });

  afterEach(() => {
    for (const db of open.splice(0)) if (db.open) db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it.each([['k'.repeat(40)], [`[TEST]'quoted'${'k'.repeat(30)}`]])(
    'encrypts a new file and reopens it with the same key',
    (key) => {
      const sqlite = track(openSqlite(file, key));
      createDatabase(sqlite);
      sqlite.exec('CREATE TABLE t(x)');
      sqlite.prepare('INSERT INTO t VALUES (?)').run('[TEST] row');
      sqlite.close();

      expect(header(file)).not.toBe(PLAIN_HEADER);

      const again = track(openSqlite(file, key));
      expect(again.prepare('SELECT x FROM t').get()).toEqual({ x: '[TEST] row' });
    },
  );

  it('rejects a wrong key without leaking the key', () => {
    const key = 'k'.repeat(40);
    const wrong = 'w'.repeat(40);
    openSqlite(file, key).close();

    let message = '';
    try {
      track(openSqlite(file, wrong));
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('NOTIFLY_DATABASE_KEY');
    expect(message).not.toContain(key);
    expect(message).not.toContain(wrong);
  });

  it('requires a key for a file database', () => {
    expect(() => openSqlite(file)).toThrow('A database key is required');
  });

  it('encrypts a legacy plaintext database in place', () => {
    const key = 'k'.repeat(40);
    const plain = track(new Sqlite(file));
    plain.pragma('journal_mode = WAL');
    plain.exec('CREATE TABLE t(x)');
    plain.prepare('INSERT INTO t VALUES (?)').run('[TEST] legacy');
    // Snapshot while connected so the row still lives only in the WAL, as after a crash.
    const snapshot = join(dir, 'snapshot.db');
    copyFileSync(file, snapshot);
    copyFileSync(`${file}-wal`, `${snapshot}-wal`);
    plain.close();

    const sqlite = track(openSqlite(snapshot, key));
    expect(sqlite.prepare('SELECT x FROM t').get()).toEqual({ x: '[TEST] legacy' });
    sqlite.close();

    expect(header(snapshot)).not.toBe(PLAIN_HEADER);
    expect(existsSync(`${snapshot}.pre-encryption`)).toBe(false);
  });

  it('removes a leftover plaintext copy once the keyed database is intact', () => {
    const key = 'k'.repeat(40);
    writePlain(file);
    openSqlite(file, key).close();
    const backup = `${file}.pre-encryption`;
    writePlain(backup);
    expect(header(backup)).toBe(PLAIN_HEADER);

    const sqlite = track(openSqlite(file, key));
    expect(sqlite.prepare('SELECT x FROM t').get()).toEqual({ x: '[TEST] legacy' });
    sqlite.close();

    expect(existsSync(backup)).toBe(false);
    expect(header(file)).not.toBe(PLAIN_HEADER);
  });

  it('re-encrypts when interrupted before the rekey started', () => {
    const key = 'k'.repeat(40);
    const backup = `${file}.pre-encryption`;
    writePlain(file);
    copyFileSync(file, backup);

    const sqlite = track(openSqlite(file, key));
    expect(sqlite.prepare('SELECT x FROM t').get()).toEqual({ x: '[TEST] legacy' });
    sqlite.close();

    expect(existsSync(backup)).toBe(false);
    expect(header(file)).not.toBe(PLAIN_HEADER);
  });

  it('keeps both files when the main database is unreadable and a plaintext copy exists', () => {
    const key = 'k'.repeat(40);
    const backup = `${file}.pre-encryption`;
    writePlain(backup);
    const torn = Buffer.alloc(4096, 0xab);
    writeFileSync(file, torn);

    expect(() => openSqlite(file, key)).toThrow('plaintext copy from an interrupted encryption');
    expect(readFileSync(file).equals(torn)).toBe(true);
    expect(header(backup)).toBe(PLAIN_HEADER);
  });

  it('refuses a garbage database without a copy and deletes nothing', () => {
    const garbage = Buffer.alloc(4096, 0xab);
    writeFileSync(file, garbage);

    expect(() => openSqlite(file, 'k'.repeat(40))).toThrow('NOTIFLY_DATABASE_KEY');

    expect(readFileSync(file).equals(garbage)).toBe(true);
    expect(existsSync(`${file}.pre-encryption`)).toBe(false);
  });

  it('adds households and two-way sync to a populated 0.1.0 database without touching its data', () => {
    const old = join(dir, 'drizzle');
    cpSync('drizzle', old, { recursive: true });
    const journalFile = join(old, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(journalFile, 'utf8')) as { entries: unknown[] };
    writeFileSync(
      journalFile,
      JSON.stringify({ ...journal, entries: journal.entries.slice(0, 2) }),
    );
    const sqlite = track(openSqlite(file, 'k'.repeat(40)));
    migrate(drizzle(sqlite), { migrationsFolder: old });
    sqlite.exec(`
      INSERT INTO devices (id, name, app_version, token_hash, created_at) VALUES ('d1', '[TEST]', '1', 'h', 1);
      INSERT INTO device_approvals VALUES ('d1', 1);
      INSERT INTO server_meta VALUES ('primary_device_id', 'd1');
      INSERT INTO transactions VALUES ('d1', 1, 1, '[TEST]', 9007199254740991, 'PHP', 'EXPENSE', 'Food', 1, 0, NULL, 1, 1);
    `);
    const columns = 'id, name, app_version, token_hash, created_at, revoked_at';
    const devicesBefore = sqlite.prepare(`SELECT ${columns} FROM devices`).all();
    const before = ['server_meta', 'transactions'].map((t) =>
      sqlite.prepare(`SELECT * FROM ${t}`).all(),
    );

    createDatabase(sqlite);

    expect(
      ['server_meta', 'transactions'].map((t) => sqlite.prepare(`SELECT * FROM ${t}`).all()),
    ).toEqual(before);
    expect(sqlite.prepare(`SELECT ${columns} FROM devices`).all()).toEqual(devicesBefore);
    expect(sqlite.prepare('SELECT * FROM device_approvals').all()).toEqual([
      { device_id: 'd1', approved_at: 1, access: 'LEDGER' },
    ]);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  });

  it('opens :memory: without a key', () => {
    const sqlite = track(openSqlite(':memory:'));
    createDatabase(sqlite);
    expect(sqlite.prepare('SELECT 1 AS n').get()).toEqual({ n: 1 });
  });
});
