import assert from 'node:assert/strict';
import { test } from 'node:test';
import { usable } from './lines.ts';

test('keeps only lines that fit the page', () => {
  const ok = { what: 'PDF를 읽고 고치는 앱', topic: '앱·생활' };
  const items = [
    { n: 1, ...ok },
    { n: 2, what: 'A PDF reader', topic: '앱·생활' },
    { n: 3, what: '가'.repeat(46), topic: '앱·생활' },
    { n: 4, what: ok.what, topic: 'PDF' },
    { n: 9, ...ok },
  ];
  assert.deepEqual(usable(['a/a', 'b/b', 'c/c', 'd/d'], items), { 'a/a': ok });
});
