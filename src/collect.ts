import type { DatabaseSync } from 'node:sqlite';
import { DAY, openDb } from './db.ts';
import { fetchByIds, findCandidates, type Repo } from './github.ts';

const KST = DAY * (9 / 24);
/** Keep watching a repo this long after it stops being a candidate, so the 30-day ranking has a baseline. */
const KEEP = 30 * DAY;
/** The oldest baseline the 30-day ranking accepts. Anything older only makes the committed database bigger. */
const PRUNE = 46 * DAY;

function save(db: DatabaseSync, at: number, candidates: Repo[], others: Repo[]) {
  const upsert = db.prepare(
    `INSERT INTO repos VALUES (:id, :name, :description, :language, :created, :at)
     ON CONFLICT(id) DO UPDATE SET name = :name, description = :description, language = :language,
       last_candidate_at = CASE WHEN :candidate THEN :at ELSE last_candidate_at END`,
  );
  const snapshot = db.prepare('INSERT OR REPLACE INTO snapshots VALUES (?, ?, ?, ?)');
  const write = (r: Repo, candidate: number) => {
    upsert.run({
      id: r.id,
      name: r.nameWithOwner,
      description: r.description,
      language: r.primaryLanguage?.name ?? null,
      created: Date.parse(r.createdAt),
      at,
      candidate,
    });
    snapshot.run(r.id, at, r.stargazerCount, r.forkCount);
  };
  // One transaction per round: a half-written round would look like repos dropping out of the ranking.
  db.exec('BEGIN');
  try {
    for (const r of candidates) write(r, 1);
    for (const r of others) write(r, 0);
    db.prepare('DELETE FROM snapshots WHERE at < ?').run(at - PRUNE);
    db.exec('DELETE FROM repos WHERE id NOT IN (SELECT repo_id FROM snapshots)');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Usage: collect.ts, once a day. Running it again on the same day replaces that day's snapshot.
const started = Date.now();
// ponytail: one slot per Korean calendar day, so a "day" is only as even as the time the job runs at.
const at = Math.floor((started + KST) / DAY) * DAY - KST;
const db = openDb();
const candidates = await findCandidates(started);
const seen = new Set(candidates.map((r) => r.id));
const known = db.prepare('SELECT id FROM repos WHERE last_candidate_at > ?').all(at - KEEP) as { id: string }[];
const others = await fetchByIds(known.map((r) => r.id).filter((id) => !seen.has(id)));
save(db, at, candidates, others);
const day = new Date(at + KST).toISOString().slice(0, 10);
console.log(`${day} saved ${candidates.length} candidates + ${others.length} others in ${((Date.now() - started) / 1000).toFixed(1)}s`);
