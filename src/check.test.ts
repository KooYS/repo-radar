import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { check } from './check.ts';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; delete process.env.GEMINI_API_KEY; });

test('only a claim the checker calls ok gets through', async () => {
  process.env.GEMINI_API_KEY = 'test';
  const items = [
    { n: 1, main: 'A PDF reader.', verdict: 'ok', reason: '' },
    { n: 2, main: 'It rewrites code.', verdict: 'partial', reason: 'Leaves out rewriting.' },
  ];
  globalThis.fetch = async () =>
    Response.json({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ items }) }] }] });
  const claims = ['a/a', 'b/b', 'c/c'].map((repo) => ({ repo, source: '', text: '' }));
  assert.deepEqual(await check(claims), [null, 'Leaves out rewriting. The repo: It rewrites code.', 'it was not checked']);
});
