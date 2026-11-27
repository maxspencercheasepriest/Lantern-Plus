import test from 'node:test';
import assert from 'node:assert/strict';
import { ACHIEVEMENTS, achievementInput, earned, rollStats } from '../addon/achievements.js';

const d20 = (...vals) => ({ parts: [{ type: 'dice', sides: 20, dice: vals.map((v) => (typeof v === 'object' ? v : { sides: 20, value: v, chain: [v], kept: true })) }] });
const pct = (n) => ({ parts: [{ type: 'pct', sides: 100, dice: [], subtotal: n }] });

test('roll stats: natural 20s and 1s, runs of 1s, dropped dice and percentiles', () => {
  let s = rollStats(undefined, d20(20));
  assert.deepEqual([s.rolls, s.d20, s.nat20, s.d20Sum], [1, 1, 1, 20]);
  s = rollStats(s, d20(1)); s = rollStats(s, d20(1)); s = rollStats(s, d20(1));
  assert.deepEqual([s.nat1, s.run, s.worstRun], [3, 3, 3]);
  s = rollStats(s, d20(12));
  assert.deepEqual([s.run, s.worstRun], [0, 3], 'a run ends, the worst is remembered');
  s = rollStats(s, d20(15, { sides: 20, value: 20, chain: [20], kept: false }));
  assert.equal(s.nat20, 1, "advantage's dropped die doesn't count");
  s = rollStats(s, pct(1)); s = rollStats(s, pct(100));
  s = rollStats(s, { parts: [{ type: 'dice', sides: 100, dice: [{ sides: 100, value: 1, chain: [1] }] }] });
  assert.deepEqual([s.pct01, s.pct100], [2, 1]);
});

test('achievements: earned from rolls, sessions, games run, modules and dice', () => {
  assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, ACHIEVEMENTS.length, 'ids are unique');
  assert.deepEqual(earned(achievementInput()), []);
  const games = [
    { ruleset: 'coc7', sessions: 12, gm: true, players: 5 },
    { ruleset: 'dnd5e', sessions: 3, gm: false, players: 4 },
    { ruleset: 'cpr', sessions: 1, gm: false, players: 3 },
    { ruleset: 'swade', sessions: 0, gm: false, players: 2 },
  ];
  const got = earned(achievementInput({ stats: { rolls: 5, nat20: 1, nat1: 2, worstRun: 3 }, hours: 40, games, creator: { published: 1, acclaimed: 1, reviewed: 3 }, dice: { unlocked: 10, total: 22 } }));
  for (const id of ['first-roll', 'nat20', 'nat1', 'cursed', 'first-session', 'regular', 'tourist', 'storyteller', 'full-table', 'author', 'acclaimed', 'critic', 'collector']) assert.ok(got.includes(id), id);
  for (const id of ['twenty-twenties', 'old-hands', 'polyglot', 'maestro', 'marathon', 'completionist', 'thousand', 'extreme', 'doom']) assert.ok(!got.includes(id), id);
  assert.ok(earned(achievementInput({ dice: { unlocked: 22, total: 22 } })).includes('completionist'));
});
