import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { svgProblem } from './card.ts';

const wrap = (inner: string) => `<svg viewBox="0 0 200 200" aria-hidden="true">${inner}</svg>`;

test('accepts every picture already in use', () => {
  for (const f of readdirSync('art')) assert.equal(svgProblem(readFileSync(`art/${f}`, 'utf8')), null, f);
});

test('rejects anything that could run or load something', () => {
  for (const bad of [
    '<script>alert(1)</script>',
    '<path d="M0 0" onload="alert(1)"/>',
    '<image href="https://x.test/a.png"/>',
    '<a href="javascript:alert(1)"><path d="M0 0"/></a>',
    '<path fill="url(https://x.test/a)" d="M0 0"/>',
    '<path style="fill:red" d="M0 0"/>',
    '<g><path d="M0 0"/>',
    '</svg><script>alert(1)</script><svg>',
    'text',
  ]) assert.notEqual(svgProblem(wrap(bad)), null, bad);
});
