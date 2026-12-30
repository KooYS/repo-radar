import type { DatabaseSync } from 'node:sqlite';
import { WINDOW } from './db.ts';

export interface Ranked {
  name: string;
  description: string | null;
  language: string | null;
  stars: number;
  gain: number;
  id: string;
}

/** The newest round, or the newest one before `at`. */
export function lastRound(db: DatabaseSync, at = Number.MAX_SAFE_INTEGER): number {
  const row = db.prepare('SELECT max(at) AS at FROM snapshots WHERE at < ?').get(at) as { at: number | null };
  return row.at ?? 0;
}

/** Star gain over `window` for every repo seen in the round at `at`, best first. */
export function rankByGain(db: DatabaseSync, window: number, at = lastRound(db)): Ranked[] {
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
    .all({ at, start, oldest }) as unknown as Ranked[];
}

/** Repos created in the last 30 days, by total stars. Needs no history. */
export function rankRookies(db: DatabaseSync, at = lastRound(db)): Ranked[] {
  return db
    .prepare(
      `SELECT r.id, r.name, r.description, r.language, s.stars, s.stars AS gain
       FROM snapshots s JOIN repos r ON r.id = s.repo_id
       WHERE s.at = ? AND r.created_at > ? ORDER BY s.stars DESC, r.id`,
    )
    .all(at, at - WINDOW) as unknown as Ranked[];
}
