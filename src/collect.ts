import type { DatabaseSync } from 'node:sqlite';
import { DAY, openDb, WINDOW } from './db.ts';
import { fetchByIds, findRookies, findSurging, type Repo, type Surging } from './github.ts';

const KST = DAY * (9 / 24);
/** Keep watching a repo this long after it stops being a candidate, so the 30-day ranking has a baseline. */
const KEEP = 30 * DAY;
/** The oldest baseline the 30-day ranking accepts. Anything older only makes the committed database bigger. */
const PRUNE = 46 * DAY;

export function save(db: DatabaseSync, at: number, surging: Surging[], rookies: Repo[], others: Repo[]) {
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
  // What the repo had when the window opened. Our own snapshot of that day is exact, so it wins once there is one.
  const baseline = db.prepare('INSERT OR IGNORE INTO snapshots VALUES (?, ?, ?, 0)');
  // One transaction per round: a half-written round would look like repos dropping out of the ranking.
  db.exec('BEGIN');
  try {
    for (const { repo: r, gain } of surging) {
      write(r, 1);
      // A repo created later than this started from zero, which the ranking already knows.
      if (Date.parse(r.createdAt) <= at - WINDOW) baseline.run(r.id, at - WINDOW, Math.max(0, r.stargazerCount - gain));
    }
    for (const r of rookies) write(r, 1);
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
async function main() {
  const started = Date.now();
  // ponytail: one slot per Korean calendar day, so a "day" is only as even as the time the job runs at.
  const at = Math.floor((started + KST) / DAY) * DAY - KST;
  const db = openDb();
  const [surging, rookies] = await Promise.all([
    // Without it the repos we already follow still get ranked, from earlier baselines.
    findSurging(started - WINDOW).catch((e: unknown) => {
      console.log(`::warning::No new surging repos today: ${e instanceof Error ? e.message : e}`);
      return [];
    }),
    findRookies(started - WINDOW),
  ]);
  const seen = new Set([...surging.map((s) => s.repo.id), ...rookies.map((r) => r.id)]);
  const known = db.prepare('SELECT id FROM repos WHERE last_candidate_at > ?').all(at - KEEP) as { id: string }[];
  const others = await fetchByIds(known.map((r) => r.id).filter((id) => !seen.has(id)));
  save(db, at, surging, rookies, others);
  const day = new Date(at + KST).toISOString().slice(0, 10);
  const took = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`${day} saved ${surging.length} surging + ${rookies.length} new + ${others.length} others in ${took}s`);
}

if (process.argv[1]?.endsWith('/collect.ts')) await main();
