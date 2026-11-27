import test from 'node:test';
import assert from 'node:assert/strict';
import { LADDER, diceProgress, freshUnlocks } from '../addon/diceunlocks.js';

const H = 3600e3;
const acct = (games, hours) => ({ games: Object.fromEntries(Array.from({ length: games }, (_, i) => [`g${i}`, 'player'])), playMs: hours * H });

test('dice ladder: games and hours unlock the materials in order', () => {
  assert.deepEqual(LADDER.map((s) => s.finish), ['iron', 'oak', 'copper', 'bone', 'garnet', 'jade', 'silver', 'obsidian', 'arcane', 'dragonbone', 'celestial', 'eldritch', 'royal', 'void', 'first',
    'wood', 'stone', 'goldleaf', 'ivory', 'galaxy', 'molten', 'runes', 'lantern', 'ink', 'keeper', 'frost', 'blossom', 'sunburst', 'harvest']);
  let p = diceProgress(acct(0, 0));
  assert.deepEqual(p.unlocked, []);
  assert.equal(p.locked.iron, 'join your first game');
  assert.deepEqual(p.next, { finish: 'iron', need: 'join your first game' });
  p = diceProgress(acct(2, 3.27));
  assert.deepEqual(p.unlocked, ['iron']);
  assert.equal(p.locked.oak, 'be in 3 games (2 so far)');
  assert.equal(p.locked.bone, 'play 5 hours (3.2 so far)');
  p = diceProgress(acct(1, 12));
  assert.deepEqual(p.unlocked, ['iron', 'bone', 'garnet'], 'hours and games count separately');
  assert.equal(p.next.finish, 'oak');
  assert.equal(p.locked.jade, 'play 15 hours (12 so far)');
  assert.equal(p.locked.first, 'play 300 hours (12 so far)');
  p = diceProgress(acct(5, 300));
  assert.deepEqual(Object.keys(p.locked).slice(0, 7), ['wood', 'stone', 'goldleaf', 'ivory', 'galaxy', 'molten', 'runes'], 'playing alone never unlocks the creator dice');
  assert.equal(p.next.finish, 'wood');
});

test('dice ladder: each unlock is announced once', () => {
  let r = freshUnlocks(diceProgress(acct(1, 0)), undefined);
  assert.deepEqual(r.fresh, ['iron']);
  r = freshUnlocks(diceProgress(acct(1, 6)), r.seen);
  assert.deepEqual(r.fresh, ['bone']);
  assert.deepEqual(freshUnlocks(diceProgress(acct(1, 6)), r.seen).fresh, []);
});

test('dice ladder: the creator materials come from publishing, updating, libraries and reviews', () => {
  let p = diceProgress(acct(0, 0), { library: 1 });
  assert.deepEqual(p.unlocked, ['wood']);
  assert.equal(p.locked.stone, 'publish a module');
  assert.equal(p.locked.goldleaf, 'publish an update to one of your modules');
  assert.equal(p.locked.ivory, 'get your first review');
  p = diceProgress(acct(0, 0), { published: 2, updates: 1, reviews: 3, library: 0, inOthers: 4 });
  assert.deepEqual(p.unlocked, ['stone', 'goldleaf', 'ivory']);
  assert.equal(p.locked.galaxy, 'publish 3 modules (2 so far)');
  assert.equal(p.locked.molten, 'get 5 reviews of your modules (3 so far)');
  assert.equal(p.locked.runes, "have your modules in 10 people's libraries (4 so far)");
  p = diceProgress(acct(5, 300), { published: 3, updates: 1, reviews: 5, library: 1, inOthers: 10 });
  assert.deepEqual(Object.keys(p.locked), ['lantern', 'ink', 'keeper', 'frost', 'blossom', 'sunburst', 'harvest']);
  const all = { ...acct(5, 300), seasonMs: { '2025-winter': H, '2026-spring': H, '2026-summer': 2 * H, '2026-autumn': H } };
  p = diceProgress(all, { published: 3, updates: 1, reviews: 5, library: 1, inOthers: 10, gmSessions: 25 });
  assert.deepEqual(p.locked, {});
  assert.equal(p.next, null);
});

test('dice ladder: running games earns the game master dice, and GM time counts 1½ times', () => {
  let p = diceProgress(acct(1, 0), { gmSessions: 1 });
  assert.ok(p.unlocked.includes('lantern'));
  assert.equal(p.locked.ink, 'run 10 sessions as GM (1 so far)');
  assert.equal(diceProgress(acct(1, 0)).locked.lantern, 'run your first session as GM');
  p = diceProgress({ ...acct(1, 4), gmMs: 2 * H }); // 4 hours, 2 of them running the game: 5 on the ladder
  assert.equal(p.hours, 5);
  assert.ok(p.unlocked.includes('bone'));
});

test('dice ladder: seasonal dice only in their season, an hour of play earns them for good', () => {
  const nov = new Date(2026, 10, 27, 20).getTime(), jan = new Date(2027, 0, 10, 20).getTime();
  let p = diceProgress({ ...acct(1, 1), seasonMs: { '2026-autumn': 20 * 60e3 } }, {}, nov);
  assert.equal(p.locked.harvest, 'play for an hour this autumn, by 30 November (20 min so far)');
  assert.equal(p.locked.frost, 'only in winter (December to February): play for an hour then');
  assert.equal(p.locked.sunburst, 'only in summer (June to August): play for an hour then');
  p = diceProgress({ ...acct(1, 2), seasonMs: { '2026-autumn': 70 * 60e3 } }, {}, jan);
  assert.ok(p.unlocked.includes('harvest'), 'kept after autumn');
  assert.equal(p.locked.frost, 'play for an hour this winter, by 28 February (0 min so far)');
  // next is never a season that isn't here yet
  p = diceProgress({ ...acct(5, 300), gmMs: 0 }, { published: 3, updates: 1, reviews: 5, library: 1, inOthers: 10, gmSessions: 25 }, nov);
  assert.equal(p.next.finish, 'harvest');
});
