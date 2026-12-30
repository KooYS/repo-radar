import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DAY, openDb } from './db.ts';
import { plain } from './github.ts';
import { HIDDEN, listed, usable } from './lines.ts';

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

test('keeps what a README says only in a banner', () => {
  const banner = 'Turns a written brief into a film with coding agents';
  assert.equal(plain(`<p>\n<img src="a.svg"\n alt="${banner}"></p>\n<img alt="Docs" src="b.svg">\n![CI](c.svg)\n# Title\n`).trim(), `${banner}\n# Title`);
});

test('marks what is new, what moved and what dropped out since the round before', () => {
  const db = openDb(':memory:');
  const now = 1_000 * DAY;
  const add = (id: string, age: number, stars: Record<number, number>) => {
    db.prepare('INSERT INTO repos VALUES (?, ?, NULL, NULL, ?, ?)').run(id, id, now - age * DAY, now);
    for (const [ago, n] of Object.entries(stars)) db.prepare('INSERT INTO snapshots VALUES (?, ?, ?, 0)').run(id, now - Number(ago) * DAY, n);
  };
  add('up', 10, { 1: 50, 0: 300 });
  add('down', 10, { 1: 200, 0: 210 });
  add('hidden', 10, { 1: 900, 0: 900 });
  add('fresh', 1, { 0: 100 });
  add('aged', 30.5, { 1: 80, 0: 90 });
  add('deleted', 10, { 1: 70 });
  const lines = { hidden: { what: '', topic: HIDDEN } };
  const { since, new: rookies } = listed(db, lines);
  assert.equal(since, now - DAY);
  assert.deepEqual(rookies.rows.map((r) => [r.name, r.rank, r.move]), [['up', 1, 3], ['down', 2, -1], ['fresh', 3, 'new']]);
  assert.deepEqual(rookies.dropped, [{ name: 'aged', was: 2, why: '생긴 지 30일이 지남' }, { name: 'deleted', was: 3, why: '삭제되거나 비공개로 바뀜' }]);
});

test('compares with nothing on the first day', () => {
  const db = openDb(':memory:');
  db.exec(`INSERT INTO repos VALUES ('a', 'a', NULL, NULL, ${995 * DAY}, 0), ('b', 'b', NULL, NULL, ${960 * DAY}, 0)`);
  db.exec(`INSERT INTO snapshots VALUES ('a', ${1000 * DAY}, 9, 0), ('b', ${970 * DAY}, 5, 0)`);
  const { since, new: rookies } = listed(db, {});
  assert.deepEqual([since, rookies.rows[0]!.move, rookies.dropped], [null, null, []]);
});
