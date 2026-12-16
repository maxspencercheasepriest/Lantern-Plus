import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hall, voteResult, cleanBallot, cleanMemorial, cleanTribute, lookFor, voteLine } from '../addon/hall.js';

test('the memorial vote: a simple majority of the votes cast', () => {
  assert.deepEqual(voteResult({ yes: 3, no: 2 }), { inducted: true, unanimous: false });
  assert.deepEqual(voteResult({ yes: 2, no: 2 }), { inducted: false, unanimous: false }, 'a tie isn’t a pass');
  assert.deepEqual(voteResult({ yes: 1, no: 0, abstain: 4 }), { inducted: true, unanimous: false }, 'abstentions don’t count');
  assert.deepEqual(voteResult({ yes: 4 }), { inducted: true, unanimous: true });
  assert.deepEqual(voteResult({ abstain: 3 }), { inducted: false, unanimous: false }, 'nobody for it: not inducted');
  assert.deepEqual(cleanBallot({ a: 'yes', b: 'nope', c: 'no', x: 'yes' }, ['a', 'b', 'c']), { a: 'yes', b: 'abstain', c: 'no' });
});

test('cleaning what the GM and players type, and picking a look', () => {
  const m = cleanMemorial({ epitaph: 'He opened the door\nso nobody else had to.', remembered: 'x'.repeat(2000), years: '1924–1927', sessions: '18' });
  assert.equal(m.epitaph, 'He opened the door so nobody else had to.');
  assert.equal(m.remembered.length, 1000);
  assert.equal(m.sessions, 18);
  assert.equal(cleanMemorial({ sessions: '' }).sessions, 0);
  assert.equal(cleanMemorial({ sessions: 'lots' }).sessions, null);
  assert.throws(() => cleanTribute({ text: '   ' }), /Write something/);
  assert.deepEqual(cleanTribute({ kind: 'odd', text: 'Terrible at Latin.' }), { kind: 'tribute', text: 'Terrible at Latin.' });
  assert.equal(lookFor({ ruleset: 'coc7' }), 'book');
  assert.equal(lookFor({ ruleset: 'traveller' }), 'wall');
  assert.equal(lookFor({ ruleset: 'dnd5e' }), 'monument');
  assert.equal(lookFor({ ruleset: 'coc7', theme: 'cyberpunk' }), 'wall', 'the theme wins over the system');
  assert.equal(lookFor({ ruleset: 'coc7', chosen: 'plain' }), 'plain', 'the GM’s choice wins');
  assert.equal(lookFor({ ruleset: 'generic' }), 'plain');
});

test('Hall store: deaths, votes (totals only), tributes, and it all survives a restart', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-hall-'));
  try {
    const h = new Hall(dir);
    const snap = { room: 'masks', gameTitle: 'Masks', sheetId: 's1', name: 'Arthur Blackwood', system: 'coc7', portrait: '/uploads/0123456789abcdef0123.png', player: 'Portia', sessions: 18 };
    const e = h.fall(snap, { epitaph: 'He opened the door so nobody else had to.', sessions: '' }, 'Flick', { now: 1000 });
    assert.equal(e.sessions, 0, 'the GM typed 0');
    const e2 = h.fall({ ...snap, sheetId: 's2', name: 'Lydia' }, {}, 'Flick', { now: 2000 });
    assert.equal(e2.sessions, 18, 'left blank: worked out from the days played');
    assert.throws(() => h.fall(snap, {}, 'Flick'), /already in the Fallen archive/);
    assert.deepEqual(h.awaitingVote('masks').map((x) => x.id).sort(), [e.id, e2.id].sort());
    h.openVote([e.id, e2.id]);
    assert.equal(h.get(e.id).status, 'voting');
    assert.throws(() => h.openVote([e.id]), /isn’t waiting/);
    h.closeVote(e.id, { yes: 3 }, 5000);
    h.closeVote(e2.id, { yes: 1, no: 2 }, 5000);
    assert.equal(h.get(e.id).status, 'inducted');
    assert.equal(voteLine(h.get(e.id)), 'Inducted unanimously');
    assert.equal(h.get(e2.id).status, 'notInducted');
    assert.equal(voteLine(h.get(e2.id)), 'Not inducted (1 to 2)');
    assert.deepEqual(Object.keys(h.get(e.id).vote).sort(), ['abstain', 'at', 'no', 'unanimous', 'voters', 'yes'], 'only totals, no names');
    // one more round, then no more
    h.openVote([e2.id]); h.closeVote(e2.id, { no: 1 });
    assert.throws(() => h.openVote([e2.id]), /2 votes already/);
    // tributes: your own to change; the GM can take any down
    const t = h.addTribute(e.id, 'Rick', { kind: 'quote', text: 'Terrible at Latin. Remarkably good at dying.' });
    assert.throws(() => h.editTribute(e.id, t.id, 'Portia', { text: 'mine now' }), /your own/);
    h.editTribute(e.id, t.id, 'Rick', { text: 'Terrible at Latin.' });
    assert.throws(() => h.deleteTribute(e.id, t.id, 'Portia'), /your own/);
    h.addTribute(e.id, 'Portia', { text: 'Miss you, Arthur' });
    h.flush();
    // a vote cut short by a restart goes back to waiting
    h.data.entries[e2.id].status = 'voting'; h.flush();
    const again = new Hall(dir);
    assert.equal(again.get(e.id).tributes.length, 2);
    assert.equal(again.get(e.id).tributes[0].text, 'Terrible at Latin.');
    assert.equal(again.get(e2.id).status, 'notInducted');
    assert.deepEqual(again.inducted().map((x) => x.id), [e.id]);
    again.deleteTribute(e.id, t.id, 'Flick', true);
    assert.equal(again.get(e.id).tributes.length, 1);
    again.setLook('masks', 'wall');
    assert.equal(again.chosenLook('masks'), 'wall');
    assert.throws(() => again.setLook('masks', 'castle'), /Pick one/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
