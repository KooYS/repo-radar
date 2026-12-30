import { readFileSync, writeFileSync } from 'node:fs';
import { artPath, cardProblem, type Card, type Note } from './card.ts';
import { check } from './check.ts';
import { openDb } from './db.ts';
import { askGemini } from './gemini.ts';
import { describe } from './github.ts';
import { listed, readLines, TOP } from './lines.ts';

/** Makes one card, telling the model what was wrong up to twice. `verify` compares the text with the facts. */
export async function makeCard(
  facts: string,
  inUse: Note[],
  ask: (input: string) => Promise<Card>,
  verify: (note: Note) => Promise<string | null>,
): Promise<Card> {
  const colors = inUse.map((n) => n.color);
  const base = `Colors in use: ${colors.join(' ')}\nIdeas in use: ${inUse.map((n) => n.idea).join('; ')}\n\n<extract>\n${facts}\n</extract>`;
  let problem = '';
  for (let i = 0; i < 3; i++) {
    const card = await ask(problem ? `${base}\n\nYour last reply was rejected: ${problem}. Make the card again.` : base);
    const found = cardProblem(card, colors) ?? (await verify(card.note));
    if (!found) return card;
    problem = found;
  }
  throw new Error(problem);
}

/** The part of a note that says something about the repo. */
export const claimsOf = ({ what, why, parts, flow, good, bad }: Note) => JSON.stringify({ what, why, parts, flow, good, bad });

/** Fills in the repos on the page that have no card yet. One failure leaves that repo with a plain card. */
async function main() {
  const rules = readFileSync('prompts/card.md', 'utf8');
  const notes = JSON.parse(readFileSync('notes.json', 'utf8')) as Record<string, Note>;
  const { gain, new: rookies } = listed(openDb(), readLines());
  const names = [...new Set([gain, rookies].flatMap((t) => t.rows.slice(0, TOP).map((r) => r.name)))];
  // One at a time, so each card knows the colors and ideas of the one before it.
  for (const name of names.filter((n) => !notes[n])) {
    try {
      const inUse = names.flatMap((n) => notes[n] ?? []);
      const facts = await describe(name);
      const verify = async (note: Note) => (await check([{ repo: name, source: facts, text: claimsOf(note) }]))[0]!;
      const { note, svg } = await makeCard(facts, inUse, (input) => askGemini(rules, input), verify);
      writeFileSync(artPath(name), `${svg.trim()}\n`);
      notes[name] = note;
      writeFileSync('notes.json', `${JSON.stringify(notes, null, 2)}\n`);
      console.log(`${name}: ${note.idea}`);
    } catch (e) {
      console.error(`${name}: no card, ${e instanceof Error ? e.message : e}`);
      process.exitCode = 1;
    }
  }
}

if (process.argv[1]?.endsWith('/cards.ts')) await main();
