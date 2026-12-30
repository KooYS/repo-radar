import { DAY, openDb } from './db.ts';
import { rankByGain, rankRookies, type Ranked } from './rank.ts';

const TOP = 15;

function print(title: string, rows: Ranked[], empty: string) {
  console.log(`\n${title}`);
  if (rows.length === 0) return console.log(`  ${empty}`);
  for (const [i, r] of rows.slice(0, TOP).entries())
    console.log(
      `${String(i + 1).padStart(3)} +${String(r.gain).padEnd(6)} ★${String(r.stars).padEnd(7)} ${r.name} (${r.language ?? 'n/a'})`,
    );
}

const db = openDb();
print('Today (since yesterday)', rankByGain(db, DAY), 'needs a snapshot from yesterday');
print('This month (last 30 days)', rankByGain(db, 30 * DAY), 'needs a snapshot from 30 days ago');
print('Rookies (created in the last 30 days)', rankRookies(db), 'no snapshots yet');
