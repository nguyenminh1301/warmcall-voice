import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { migrate } from './schema.js';

export type Database = BetterSqlite3.Database;

/**
 * Opens (and creates, with its parent directory) the SQLite database, enables
 * WAL and foreign keys, and applies pending migrations. Pass `:memory:` for tests.
 */
export function openDatabase(path: string): Database {
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true });
  }
  const db = new BetterSqlite3(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}
