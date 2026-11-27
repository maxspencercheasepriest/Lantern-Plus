import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Schedule, pollScores } from '../addon/schedule.js';

const DAY = 86400e3, NOW = Date.parse('2026-12-01T12:00:00Z');
const at = (d) => new Date(NOW + d * DAY).toISOString();

test('date polls: offer dates, answer, the best first, choose one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-sched-'));
  try {
    const s = new Schedule(dir, { now: () => NOW });
    assert.throws(() => s.openPoll('masks', 'Flick', [at(2)]), /at least two/);
    const p = s.openPoll('masks', 'Flick', [at(3), at(2), at(2), at(-5), 'nonsense', at(4)]);
    assert.equal(p.options.length, 3, 'past dates, repeats and nonsense are dropped');
    const [a, b, c] = p.options;
    s.answer('masks', 'Rick', { [a.id]: 'yes', [b.id]: 'maybe', [c.id]: 'no' });
    s.answer('masks', 'Kirsty', { [a.id]: 'no', [b.id]: 'yes', [c.id]: 'banana' });
    const sc = pollScores(s.poll('masks'));
    assert.equal(sc[0].id, b.id, 'yes + maybe beats yes + no');
    assert.deepEqual([sc[0].yes, sc[0].maybe, sc[0].no], [1, 1, 0]);
    assert.equal(s.poll('masks').answers.Kirsty[c.id], undefined, 'odd answers are ignored');
    const done = s.choose('masks', b.id);
    assert.equal(done.chosen, b.at);
    assert.throws(() => s.answer('masks', 'Rick', {}), /closed/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('events: seats, the waiting list moving up, more seats, cancelling', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-sched-'));
  try {
    const s = new Schedule(dir, { now: () => NOW });
    assert.throws(() => s.createEvent('Flick', { title: 'Old', at: at(-1) }), /hasn’t happened/);
    const e = s.createEvent('Flick', { title: 'Halloween one-shot', at: at(10), seats: 2, ruleset: 'coc7' });
    assert.throws(() => s.signUp(e.id, 'Flick'), /running it/);
    assert.equal(s.signUp(e.id, 'Rick'), 'seat');
    assert.equal(s.signUp(e.id, 'Kirsty'), 'seat');
    assert.equal(s.signUp(e.id, 'Ada'), 'waiting');
    assert.equal(s.signUp(e.id, 'Bob'), 'waiting');
    assert.equal(s.withdraw(e.id, 'Rick'), 'Ada', 'the first on the waiting list moves up');
    assert.deepEqual(s.event(e.id).signups, ['Kirsty', 'Ada']);
    s.updateEvent(e.id, { seats: 3 });
    assert.deepEqual([s.event(e.id).signups, s.event(e.id).waiting], [['Kirsty', 'Ada', 'Bob'], []], 'more seats: the list moves up');
    assert.equal(s.upcoming().length, 1);
    s.cancel(e.id);
    assert.equal(s.upcoming().length, 0);
    assert.throws(() => s.signUp(e.id, 'Zed'), /gone/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
