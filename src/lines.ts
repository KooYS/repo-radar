import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { check } from './check.ts';
import { DAY, openDb, WINDOW } from './db.ts';
import { askJson } from './gemini.ts';
import { readme } from './github.ts';
import { lastRound, rankByGain, rankRookies, type Ranked } from './rank.ts';

/** How many repos of each ranking get a picture and a summary. */
export const TOP = 10;
/** How many repos each ranking lists. */
const SHOWN = 110;
/** Some more get a line, to make up for the hidden ones. */
const SPARE = 10;
/** Repos per request. */
const BATCH = 20;

export const TOPICS = ['AI 에이전트', 'AI 모델', '영상·디자인', '개발 도구', 'OS·기기', '앱·생활', '게임', '금융', '학습·자료'];
/** Repos with this topic stay off the page. */
export const HIDDEN = '제외';

/** A repo in one Korean line, and the topic it is filtered by. */
export interface Line {
  what: string;
  topic: string;
}

export const readLines = () =>
  (existsSync('lines.json') ? JSON.parse(readFileSync('lines.json', 'utf8')) : {}) as Record<string, Line>;

/** The two rankings: most stars gained in 30 days, and most stars among repos created in 30 days. */
const rankings = (db: DatabaseSync, at = lastRound(db)) => ({ gain: rankByGain(db, WINDOW, at), new: rankRookies(db, at) });

export interface Listed extends Ranked {
  rank: number;
  /** Places climbed since the round before, 'new' if it was not listed then, null if there is no such round. */
  move: number | 'new' | null;
}

export interface Track {
  rows: Listed[];
  /** Listed in the round before, but not any more. */
  dropped: { name: string; was: number; why: string }[];
}

/** What the page shows of each ranking, numbered after the hidden repos are taken out, and what changed since the round before. */
export function listed(db: DatabaseSync, lines: Record<string, Line>): { since: number | null; gain: Track; new: Track } {
  const at = lastRound(db);
  const before = lastRound(db, at);
  // Older rounds can be baselines of a few repos, not a full ranking. Two missed days are still worth comparing.
  const since = before >= at - 3 * DAY ? before : null;
  const today = rankings(db, at);
  const earlier = since === null ? null : rankings(db, since);
  const alive = db.prepare('SELECT 1 FROM snapshots WHERE at = ? AND repo_id = ?');
  const track = (key: 'gain' | 'new'): Track => {
    const show = (rows: Ranked[]) => rows.filter((r) => lines[r.name]?.topic !== HIDDEN).slice(0, SHOWN);
    const was = earlier && show(earlier[key]);
    const place = new Map(was?.map((r, i) => [r.id, i + 1]));
    const rows = show(today[key]).map((r, i): Listed => {
      const old = place.get(r.id);
      return { ...r, rank: i + 1, move: !was ? null : old === undefined ? 'new' : old - (i + 1) };
    });
    const now = new Set(rows.map((r) => r.id));
    const ranked = new Set(today[key].map((r) => r.id));
    const why = (r: Ranked) =>
      !alive.get(at, r.id) ? '삭제되거나 비공개로 바뀜' : key === 'new' && !ranked.has(r.id) ? '생긴 지 30일이 지남' : `${SHOWN}위 밖으로 밀림`;
    return { rows, dropped: (was ?? []).filter((r) => !now.has(r.id)).map((r) => ({ name: r.name, was: place.get(r.id)!, why: why(r) })) };
  };
  return { since, gain: track('gain'), new: track('new') };
}

const SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: { n: { type: 'integer' }, what: { type: 'string' }, topic: { type: 'string', enum: [...TOPICS, HIDDEN] } },
        required: ['n', 'what', 'topic'],
      },
    },
  },
  required: ['items'],
};

/** Keeps the usable entries of a reply. A repo that is left out gets asked about again. */
export function usable(names: string[], items: ({ n: number } & Line)[]): Record<string, Line> {
  const good = items.filter(
    ({ n, what, topic }) => names[n - 1] && /[가-힣]/.test(what) && what.length <= 45 && [...TOPICS, HIDDEN].includes(topic),
  );
  return Object.fromEntries(good.map(({ n, what, topic }) => [names[n - 1]!, { what: what.trim(), topic }]));
}

/** Lines that a second model has compared with the README. `rejected` collects what was wrong with the others. */
async function askAbout(rules: string, repos: Ranked[], rejected: Map<string, string>) {
  // Descriptions alone are often a slogan, and a model then guesses from the name.
  const texts = await Promise.all(repos.map((r) => readme(r.name, 4000)));
  const sources = repos.map((r, i) => `description: ${r.description ?? 'none'}\nreadme: ${texts[i]}`);
  const input = repos
    .map((r, i) => `<repo n="${i + 1}" name="${r.name}" language="${r.language ?? 'none'}">\n${sources[i]}${rejected.has(r.name) ? `\nyour last answer was rejected: ${rejected.get(r.name)}` : ''}\n</repo>`)
    .join('\n');
  const reply = await askJson<{ items: ({ n: number } & Line)[] }>(rules, input, SCHEMA);
  const lines = usable(repos.map((r) => r.name), reply.items);
  // Hidden repos are not described on the page, so there is nothing to compare.
  const claims = repos.flatMap((r, i) => {
    const line = lines[r.name];
    return line && line.topic !== HIDDEN ? [{ repo: r.name, source: sources[i]!, text: line.what }] : [];
  });
  const problems = claims.length ? await check(claims) : [];
  claims.forEach(({ repo, text }, i) => {
    const problem = problems[i];
    if (!problem) return;
    delete lines[repo];
    rejected.set(repo, `"${text}": ${problem}`);
  });
  return lines;
}

async function main() {
  const rules = readFileSync('prompts/lines.md', 'utf8');
  const lines = readLines();
  const top = Object.values(rankings(openDb())).flatMap((rows) => rows.slice(0, SHOWN + SPARE));
  const shown = [...new Map(top.map((r) => [r.name, r])).values()];
  const rejected = new Map<string, string>();
  const missing = () => shown.filter((r) => !lines[r.name]);
  for (let round = 0; round < 3 && missing().length; round++) {
    const todo = missing();
    const batches = Array.from({ length: Math.ceil(todo.length / BATCH) }, (_, i) => todo.slice(i * BATCH, (i + 1) * BATCH));
    for (const result of await Promise.allSettled(batches.map((b) => askAbout(rules, b, rejected)))) {
      if (result.status === 'fulfilled') Object.assign(lines, result.value);
      else console.error(result.reason instanceof Error ? result.reason.message : result.reason);
    }
    writeFileSync('lines.json', `${JSON.stringify(lines, null, 2)}\n`);
  }
  console.log(`${shown.length - missing().length} of ${shown.length} repos have a line`);
  // The page shows these with their own GitHub description. The next run tries again.
  for (const r of missing()) console.log(`${r.name}: no line, ${rejected.get(r.name) ?? 'no answer'}`);
  if (missing().length) process.exitCode = 1;
}

if (process.argv[1]?.endsWith('/lines.ts')) await main();
