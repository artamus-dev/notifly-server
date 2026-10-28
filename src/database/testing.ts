import { createDatabase, openSqlite, type Database } from './database.js';

/** A migrated in-memory database for unit tests. */
export function createTestDatabase(): Database {
  return createDatabase(openSqlite(':memory:'));
}
