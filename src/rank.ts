import type { DatabaseSync } from 'node:sqlite';
import { DAY } from './db.ts';

/** How many repos get a picture and a summary. */
export const TOP = 10;
/** How many repos the page lists in all. */
export const SHOWN = 110;

export interface Ranked {
  name: string;
  description: string | null;
  language: string | null;
  stars: number;
  gain: number;
  rank: number;
  /** Places climbed since the previous round, 'new' if it was unranked, null if there is nothing to compare with. */
  move: number | 'new' | null;
}

type Row = Omit<Ranked, 'rank' | 'move'> & { id: string };

function roundBefore(db: DatabaseSync, at: number): number | null {
  const row = db.prepare('SELECT max(at) AS at FROM snapshots WHERE at < ?').get(at) as { at: number | null };
  return row.at;
}

/** Star gain over `window` for every repo seen in the round at `at`, best first. */
function gainsAt(db: DatabaseSync, at: number, window: number): Row[] {
  const start = at - window;
  const oldest = at - window * 1.5;
  // Without history only brand-new repos would have a gain, and that partial list would pass for a real ranking.
  const covered = db.prepare('SELECT 1 FROM snapshots WHERE at BETWEEN ? AND ? LIMIT 1').get(oldest, start);
  if (!covered) return [];
  // The baseline is the newest snapshot at least `window` old. One older than 1.5 windows (collector was down)
  // would inflate the gain, so that repo is left out. A repo with no baseline that was created inside the window started from zero.
  return db
    .prepare(
      `SELECT * FROM (
         SELECT r.id, r.name, r.description, r.language, s.stars,
           s.stars - coalesce(
             (SELECT b.stars FROM snapshots b
              WHERE b.repo_id = r.id AND b.at <= :start AND b.at >= :oldest
              ORDER BY b.at DESC LIMIT 1),
             CASE WHEN r.created_at > :start THEN 0 END
           ) AS gain
         FROM snapshots s JOIN repos r ON r.id = s.repo_id
         WHERE s.at = :at
       ) WHERE gain > 0 ORDER BY gain DESC, stars DESC, id`,
    )
    .all({ at, start, oldest }) as unknown as Row[];
}

/** Repos created in the last 30 days, by total stars. Needs no history. */
function rookiesAt(db: DatabaseSync, at: number): Row[] {
  return db
    .prepare(
      `SELECT r.id, r.name, r.description, r.language, s.stars, s.stars AS gain
       FROM snapshots s JOIN repos r ON r.id = s.repo_id
       WHERE s.at = ? AND r.created_at > ? ORDER BY s.stars DESC, r.id`,
    )
    .all(at, at - 30 * DAY) as unknown as Row[];
}

function withMoves(db: DatabaseSync, rowsAt: (at: number) => Row[]): Ranked[] {
  const at = roundBefore(db, Number.MAX_SAFE_INTEGER);
  if (at === null) return [];
  const previousRound = roundBefore(db, at);
  const previous = new Map((previousRound === null ? [] : rowsAt(previousRound)).map((r, i) => [r.id, i + 1]));
  return rowsAt(at).map(({ id, ...row }, i) => {
    const before = previous.get(id);
    const move = previous.size === 0 ? null : before === undefined ? 'new' : before - (i + 1);
    return { ...row, rank: i + 1, move };
  });
}

export const rankByGain = (db: DatabaseSync, window: number): Ranked[] =>
  withMoves(db, (at) => gainsAt(db, at, window));

export const rankRookies = (db: DatabaseSync): Ranked[] => withMoves(db, (at) => rookiesAt(db, at));
