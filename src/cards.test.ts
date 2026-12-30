import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { artPath, cardProblem, type Card, type Note } from './card.ts';
import { makeCard } from './cards.ts';
import { askGemini } from './gemini.ts';

const notes = JSON.parse(readFileSync('notes.json', 'utf8')) as Record<string, Note>;
const cards = Object.entries(notes).map(([name, note]): Card => ({ note, svg: readFileSync(artPath(name), 'utf8') }));
const good = cards[0]!;
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete process.env.GEMINI_API_KEY; });

test('every card in use passes', () => {
  // Colors are compared only for new cards: two of the hand-picked greens are closer than the limit.
  for (const c of cards) assert.equal(cardProblem(c, []), null, c.note.what);
});

test('rejects near-identical colors, page classes and broken notes', () => {
  assert.match(cardProblem({ ...good, note: { ...good.note, color: '#b0249a' } }, ['#c2189f'])!, /too close/);
  assert.notEqual(cardProblem({ ...good, note: { ...good.note, color: 'red;}' } }, []), null);
  assert.notEqual(cardProblem({ ...good, note: { ...good.note, parts: [] } }, []), null);
  assert.notEqual(cardProblem({ ...good, svg: good.svg.replace('class="sway"', 'class="close"') }, []), null);
});

test('tells the model what was wrong, then gives up after three tries', async () => {
  const seen: string[] = [];
  const bad = { ...good, svg: '<svg/>' };
  const card = await makeCard('facts', [], async (input) => (seen.push(input), seen.length < 2 ? bad : good), async () => null);
  assert.equal(card, good);
  assert.match(seen[1]!, /rejected: not a single/);
  await assert.rejects(makeCard('facts', [], async () => bad, async () => null), /not a single/);
  await assert.rejects(makeCard('facts', [], async () => good, async () => 'names another purpose'), /another purpose/);
});

test('reads the Gemini reply and waits out a rate limit', async () => {
  process.env.GEMINI_API_KEY = 'test';
  const { idea, color, ...note } = good.note;
  const replies = [
    new Response('slow down', { status: 429 }),
    Response.json({ status: 'completed', steps: [
      { type: 'user_input', content: [{ type: 'text', text: 'ignored' }] },
      { type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ idea, color: `Invalid? No, ${color}`, note, svg: good.svg }) }] },
    ] }),
  ];
  globalThis.fetch = async () => replies.shift()!;
  assert.deepEqual(await askGemini('rules', 'input', 0), good);
  globalThis.fetch = async () => new Response('bad key', { status: 401 });
  await assert.rejects(askGemini('rules', 'input', 0), /401/);
});
