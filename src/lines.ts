import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { openDb } from './db.ts';
import { askJson } from './gemini.ts';
import { describe } from './github.ts';
import { rankRookies, SHOWN, type Ranked } from './rank.ts';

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
  const facts = await Promise.all(repos.map(async (r) => r.description || (await describe(r.name)).slice(0, 1500)));
  const input = repos.map((r, i) => `${i + 1}. ${r.name} (${r.language ?? 'no code'}): ${facts[i]!.replace(/\s+/g, ' ')}`).join('\n');
  const reply = await askJson<{ items: ({ n: number } & Line)[] }>(rules, input, SCHEMA);
  return usable(repos.map((r) => r.name), reply.items);
}

async function main() {
  const rules = readFileSync('prompts/lines.md', 'utf8');
  const lines = readLines();
  const shown = rankRookies(openDb()).slice(0, SHOWN);
  const missing = () => shown.filter((r) => !lines[r.name]);
  for (let round = 0; round < 2 && missing().length; round++) {
    const todo = missing();
    const batches = Array.from({ length: Math.ceil(todo.length / 40) }, (_, i) => todo.slice(i * 40, i * 40 + 40));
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
