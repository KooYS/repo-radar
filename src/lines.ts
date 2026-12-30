import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import { openDb, WINDOW } from './db.ts';
import { askJson } from './gemini.ts';
import { readme } from './github.ts';
import { rankByGain, rankRookies, type Ranked } from './rank.ts';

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
const rankings = (db: DatabaseSync) => ({ gain: rankByGain(db, WINDOW), new: rankRookies(db) });

/** What the page shows of each ranking, numbered after the hidden repos are taken out. */
export function listed(db: DatabaseSync, lines: Record<string, Line>) {
  const show = (rows: Ranked[]) =>
    rows.filter((r) => lines[r.name]?.topic !== HIDDEN).slice(0, SHOWN).map((r, i) => ({ ...r, rank: i + 1 }));
  const { gain, new: rookies } = rankings(db);
  return { gain: show(gain), new: show(rookies) };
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

async function askAbout(rules: string, repos: Ranked[]) {
  // Descriptions alone are often a slogan, and a model then guesses from the name.
  const texts = await Promise.all(repos.map((r) => readme(r.name, 2000)));
  const input = repos
    .map((r, i) => `<repo n="${i + 1}" name="${r.name}" language="${r.language ?? 'none'}">\ndescription: ${r.description ?? 'none'}\nreadme: ${texts[i]}\n</repo>`)
    .join('\n');
  const reply = await askJson<{ items: ({ n: number } & Line)[] }>(rules, input, SCHEMA);
  return usable(repos.map((r) => r.name), reply.items);
}

async function main() {
  const rules = readFileSync('prompts/lines.md', 'utf8');
  const lines = readLines();
  const top = Object.values(rankings(openDb())).flatMap((rows) => rows.slice(0, SHOWN + SPARE));
  const shown = [...new Map(top.map((r) => [r.name, r])).values()];
  const missing = () => shown.filter((r) => !lines[r.name]);
  for (let round = 0; round < 2 && missing().length; round++) {
    const todo = missing();
    const batches = Array.from({ length: Math.ceil(todo.length / BATCH) }, (_, i) => todo.slice(i * BATCH, (i + 1) * BATCH));
    for (const result of await Promise.allSettled(batches.map((b) => askAbout(rules, b)))) {
      if (result.status === 'fulfilled') Object.assign(lines, result.value);
      else console.error(result.reason instanceof Error ? result.reason.message : result.reason);
    }
    writeFileSync('lines.json', `${JSON.stringify(lines, null, 2)}\n`);
  }
  console.log(`${shown.length - missing().length} of ${shown.length} repos have a line`);
  if (missing().length) process.exitCode = 1;
}

if (process.argv[1]?.endsWith('/lines.ts')) await main();
