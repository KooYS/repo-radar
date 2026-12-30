import { DAY, openDb } from './db.ts';
import { rankByGain, rankRookies, type Ranked } from './rank.ts';

const TOP = 15;

const move = ({ move }: Ranked) =>
  move === null || move === 0 ? '-' : move === 'new' ? 'NEW' : move > 0 ? `▲${move}` : `▼${-move}`;

function print(title: string, rows: Ranked[], empty: string) {
  console.log(`\n${title}`);
  if (rows.length === 0) return console.log(`  ${empty}`);
  for (const r of rows.slice(0, TOP))
    console.log(
      `${String(r.rank).padStart(3)} ${move(r).padEnd(5)} +${String(r.gain).padEnd(6)} ★${String(r.stars).padEnd(7)} ${r.name} (${r.language ?? 'n/a'})`,
    );
}

const db = openDb();
print('Today (since yesterday)', rankByGain(db, DAY), 'needs a snapshot from yesterday');
print('This month (last 30 days)', rankByGain(db, 30 * DAY), 'needs a snapshot from 30 days ago');
print('Rookies (created in the last 30 days)', rankRookies(db), 'no snapshots yet');
