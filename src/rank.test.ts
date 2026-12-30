import assert from 'node:assert/strict';
import { test } from 'node:test';
import { save } from './collect.ts';
import { DAY, openDb, WINDOW } from './db.ts';
import { rankByGain, rankRookies } from './rank.ts';

const NOW = 1_000 * DAY;

/** repos: name -> [age in days, { daysAgo: stars }] */
function seed(repos: Record<string, [number, Record<number, number>]>) {
  const db = openDb(':memory:');
  for (const [name, [age, points]] of Object.entries(repos)) {
    db.prepare('INSERT INTO repos VALUES (?, ?, NULL, NULL, ?, ?)').run(name, name, NOW - age * DAY, NOW);
    for (const [ago, stars] of Object.entries(points))
      db.prepare('INSERT INTO snapshots VALUES (?, ?, ?, 0)').run(name, NOW - Number(ago) * DAY, stars);
  }
  return db;
}

const brief = (rows: ReturnType<typeof rankByGain>) => rows.map((r) => [r.name, r.gain, r.move]);

test('ranks by gain in the window, not by total stars', () => {
  const db = seed({ big: [900, { 1: 90_000, 0: 90_005 }], hot: [90, { 1: 100, 0: 180 }] });
  assert.deepEqual(brief(rankByGain(db, DAY)), [['hot', 80, null], ['big', 5, null]]);
});

test('reports places climbed and new entries against the previous round', () => {
  const db = seed({
    a: [90, { 2: 0, 1: 50, 0: 60 }],
    b: [90, { 2: 0, 1: 20, 0: 60 }],
    c: [90, { 2: 7, 1: 7, 0: 12 }],
  });
  assert.deepEqual(brief(rankByGain(db, DAY)), [['b', 40, 1], ['a', 10, -1], ['c', 5, 'new']]);
});

test('leaves out repos without a usable baseline', () => {
  const db = seed({
    justTracked: [90, { 0: 5_000 }],
    collectorWasDown: [90, { 5: 100, 0: 900 }],
    losingStars: [90, { 1: 100, 0: 90 }],
    ok: [90, { 1: 1, 0: 2 }],
  });
  assert.deepEqual(brief(rankByGain(db, DAY)), [['ok', 1, null]]);
});

test('counts every star of a repo created inside the window', () => {
  const db = seed({ newborn: [0.5, { 0: 300 }], old: [90, { 1: 10, 0: 11 }] });
  assert.deepEqual(brief(rankByGain(db, DAY)), [['newborn', 300, null], ['old', 1, null]]);
});

test('prefers a real baseline over assuming a new repo started from zero', () => {
  // Slots are dated midnight, so a repo created later that day can already have a snapshot in it.
  const db = seed({ sameDay: [0.5, { 1: 290, 0: 300 }] });
  assert.deepEqual(brief(rankByGain(db, DAY)), [['sameDay', 10, null]]);
});

test('ranks nothing until history covers the window', () => {
  const db = seed({ newborn: [0.5, { 0: 300 }], old: [90, { 1: 10, 0: 11 }] });
  assert.deepEqual(rankByGain(db, 30 * DAY), []);
});

test('ignores repos missing from the latest round', () => {
  const db = seed({ gone: [5, { 2: 0, 1: 900 }], here: [5, { 2: 0, 1: 1, 0: 2 }] });
  assert.deepEqual(brief(rankByGain(db, DAY)), [['here', 1, 1]]);
  assert.deepEqual(rankRookies(db).map((r) => r.name), ['here']);
});

test('rookies are repos under 30 days old, by total stars', () => {
  const db = seed({ old: [31, { 0: 99_999 }], x: [29, { 0: 10 }], y: [1, { 0: 20 }] });
  assert.deepEqual(rankRookies(db).map((r) => r.name), ['y', 'x']);
});

test('ranks by the public star count until our own history covers the window', () => {
  const db = openDb(':memory:');
  const repo = (id: string, age: number, stargazerCount: number) => ({
    id, nameWithOwner: id, description: null, createdAt: new Date(NOW - age * DAY).toISOString(), stargazerCount, forkCount: 0, primaryLanguage: null,
  });
  // `tracked` was seen 30 days ago with 40 stars, so the public count of 90 is ignored. `purged` lost its fake stars since.
  save(db, NOW - WINDOW, [], [repo('tracked', 60, 40)], []);
  const surging = [[repo('old', 900, 5_000), 700], [repo('fresh', 5, 300), 280], [repo('tracked', 90, 100), 90], [repo('purged', 90, 20), 8_000]] as const;
  save(db, NOW, surging.map(([r, gain]) => ({ repo: r, gain })), [], []);
  assert.deepEqual(rankByGain(db, WINDOW).map((r) => [r.name, r.gain]), [['old', 700], ['fresh', 300], ['tracked', 60], ['purged', 20]]);
});

test('an empty database ranks nothing', () => {
  assert.deepEqual(rankByGain(openDb(':memory:'), DAY), []);
});
