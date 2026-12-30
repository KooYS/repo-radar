import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export const DAY = 24 * 60 * 60_000;
/** Both rankings on the page look back this far. */
export const WINDOW = 30 * DAY;

// All timestamps are epoch milliseconds.
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS repos (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    language TEXT,
    created_at INTEGER NOT NULL,
    last_candidate_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS snapshots (
    repo_id TEXT NOT NULL REFERENCES repos(id),
    at INTEGER NOT NULL,
    stars INTEGER NOT NULL,
    forks INTEGER NOT NULL,
    PRIMARY KEY (repo_id, at)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS snapshots_at ON snapshots(at);
`;

export function openDb(path = 'data/radar.db'): DatabaseSync {
  if (path !== ':memory:') mkdirSync('data', { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}
