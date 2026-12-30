import { readFileSync } from 'node:fs';
import { askJson } from './gemini.ts';

/** Not the model that writes, so the two are less likely to share a mistake. */
const CHECKER = 'gemini-4-hydrogen';

const SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: { type: 'integer' },
          main: { type: 'string' },
          verdict: { type: 'string', enum: ['ok', 'partial', 'wrong'] },
          reason: { type: 'string' },
        },
        required: ['n', 'main', 'verdict', 'reason'],
      },
    },
  },
  required: ['items'],
};

export interface Claim {
  repo: string;
  /** What the writer had to go on. */
  source: string;
  text: string;
}

/** For each claim, null if it matches its source, otherwise what is wrong with it. */
export async function check(claims: Claim[]): Promise<(string | null)[]> {
  const input = claims
    .map((c, i) => `<repo n="${i + 1}" name="${c.repo}">\n<source>\n${c.source}\n</source>\n<korean>${c.text}</korean>\n</repo>`)
    .join('\n');
  const { items } = await askJson<{ items: { n: number; main: string; verdict: string; reason: string }[] }>(
    readFileSync('prompts/check.md', 'utf8'), input, SCHEMA, { model: CHECKER },
  );
  return claims.map((_, i) => {
    const found = items.find((v) => v.n === i + 1);
    if (found?.verdict === 'ok') return null;
    return found ? `${found.reason} The repo: ${found.main}` : 'it was not checked';
  });
}
