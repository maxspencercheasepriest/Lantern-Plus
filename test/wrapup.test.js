import test from 'node:test';
import assert from 'node:assert/strict';
import { KUDOS, sessionDice, cleanVote, tally, resultsText } from '../addon/wrapup.js';

const roll = (from, vals, ts = 5000, visibility = 'all') => ({ kind: 'roll', from, ts, visibility, result: { parts: [{ type: 'dice', dice: vals.map((v) => ({ sides: 20, value: v, chain: [v], kept: true })) }] } });

test('wrap-up: tonight’s dice, safe votes, and the tally', () => {
  const chat = [roll('Rick', [20, 18, 15]), roll('Kirsty', [1, 2, 9]), roll('Flick', [20]), roll('Rick', [1], 100), roll('Ada', [20, 20, 20], 6000, 'gm')];
  const d = sessionDice(chat, 1000);
  assert.equal(d.luckiest.name, 'Rick');
  assert.equal(d.luckiest.avg, 17.7);
  assert.equal(d.unluckiest.name, 'Kirsty');
  assert.ok(!d.all.some((s) => s.name === 'Ada'), 'secret rolls stay secret');
  assert.equal(d.all.find((s) => s.name === 'Flick').d20, 1, 'one roll is too few for luckiest, but still counted');

  const players = ['Flick', 'Rick', 'Kirsty'];
  assert.deepEqual(cleanVote({ kudos: { to: 'Flick', tag: 'Rules guru' }, mvp: 'Flick' }, 'Flick', players), { kudos: null, mvp: null, moment: '', death: '' }, 'not yourself');
  assert.equal(cleanVote({ kudos: { to: 'Rick', tag: 'You were rubbish' } }, 'Flick', players).kudos, null, 'kudos are positive only');
  assert.equal(cleanVote({ mvp: 'Mallory' }, 'Flick', players).mvp, null, 'only people at the table');
  const votes = new Map([
    ['Flick', cleanVote({ kudos: { to: 'Rick', tag: KUDOS[0] }, mvp: 'Rick', moment: 'Rick talking the cultist down' }, 'Flick', players)],
    ['Kirsty', cleanVote({ kudos: { to: 'Rick', tag: 'Made me laugh' }, mvp: 'Rick', death: 'Professor Lynch' }, 'Kirsty', players)],
    ['Rick', cleanVote({ mvp: 'Kirsty' }, 'Rick', players)],
  ]);
  const r = tally(votes);
  assert.deepEqual([r.voters, r.mvp, r.mvpVotes], [3, ['Rick'], 2]);
  assert.equal(r.kudos.length, 2);
  const text = resultsText(r, d);
  assert.match(text, /\*\*MVP:\*\* Rick \(2 votes\)/);
  assert.match(text, /Professor Lynch \(Kirsty\)/);
  assert.match(text, /Luckiest dice:\*\* Rick/);
  assert.deepEqual(tally(new Map([['A', { mvp: 'B' }], ['B', { mvp: 'A' }]])).mvp, ['A', 'B'], 'a tie shares it');
});
