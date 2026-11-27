import test from 'node:test';
import assert from 'node:assert/strict';
import { LADDER, diceProgress, freshUnlocks } from '../addon/diceunlocks.js';

const H = 3600e3;
const acct = (games, hours) => ({ games: Object.fromEntries(Array.from({ length: games }, (_, i) => [`g${i}`, 'player'])), playMs: hours * H });

test('dice ladder: games and hours unlock the materials in order', () => {
  assert.deepEqual(LADDER.map((s) => s.finish), ['stone', 'wood', 'bone', 'gold', 'galaxy', 'molten', 'eldritch']);
  let p = diceProgress(acct(0, 0));
  assert.deepEqual(p.unlocked, []);
  assert.equal(p.locked.stone, 'join your first game');
  assert.deepEqual(p.next, { finish: 'stone', need: 'join your first game' });
  p = diceProgress(acct(2, 3.27));
  assert.deepEqual(p.unlocked, ['stone']);
  assert.equal(p.locked.wood, 'be in 5 games (2 so far)');
  assert.equal(p.locked.bone, 'play 5 hours (3.2 so far)');
  p = diceProgress(acct(1, 12));
  assert.deepEqual(p.unlocked, ['stone', 'bone', 'gold'], 'hours and games count separately');
  assert.equal(p.next.finish, 'wood');
  assert.equal(p.locked.galaxy, 'play 25 hours (12 so far)');
  p = diceProgress(acct(5, 100));
  assert.deepEqual(p.locked, {});
  assert.equal(p.next, null);
});

test('dice ladder: each unlock is announced once', () => {
  let r = freshUnlocks(diceProgress(acct(1, 0)), undefined);
  assert.deepEqual(r.fresh, ['stone']);
  r = freshUnlocks(diceProgress(acct(1, 6)), r.seen);
  assert.deepEqual(r.fresh, ['bone']);
  assert.deepEqual(freshUnlocks(diceProgress(acct(1, 6)), r.seen).fresh, []);
});
