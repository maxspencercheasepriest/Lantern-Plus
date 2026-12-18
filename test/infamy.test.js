import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Infamy, infamyLookFor, infamyLine, cleanDefeat } from '../addon/infamy.js';
import { Hall } from '../addon/hall.js';

test('the Hall of Infamy: looks, lines and cleaning', () => {
  assert.equal(infamyLookFor({ ruleset: 'traveller' }), 'bounty');
  assert.equal(infamyLookFor({ ruleset: 'coc7' }), 'casefile');
  assert.equal(infamyLookFor({ ruleset: 'dnd5e' }), 'wanted');
  assert.equal(infamyLookFor({ ruleset: 'coc7', theme: 'western' }), 'wanted');
  assert.equal(infamyLookFor({ ruleset: 'coc7', chosen: 'bounty' }), 'bounty');
  assert.equal(infamyLookFor({ ruleset: 'coc7', chosen: 'monument' }), 'casefile', 'a hero look isn’t a villain look');
  assert.deepEqual(cleanDefeat({ fate: 'Off the\ncliff', foe: 'x'.repeat(200) }), { fate: 'Off the cliff', foe: 'x'.repeat(80) });
  assert.equal(infamyLine({ status: 'inducted', vote: { yes: 3, no: 1 } }), 'Voted infamous (3 to 1)');
  assert.equal(infamyLine({ status: 'notInducted', vote: { yes: 1, no: 2 } }), 'Not infamous enough (1 to 2)');
  assert.equal(infamyLine({ status: 'fallen', wantVote: false }), 'In the Rogues’ gallery');
});

test('the Hall of Infamy store: its own file, defeat, return, defeat again, grudges', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'infamy-'));
  const inf = new Infamy(dir);
  const snap = { room: 'g', gameTitle: 'Game', sheetId: 's1', name: 'Mora', system: 'traveller' };
  const e = inf.defeat(snap, { fate: 'Spaced', foe: 'Ada' }, 'GM', { now: 1000 });
  assert.equal(e.defeats, 1);
  assert.equal(e.kind, 'villain');
  assert.throws(() => inf.defeat(snap, {}, 'GM'), /already in the Rogues/);
  inf.setReturned(e.id, true, 'A clone');
  const e2 = inf.defeat(snap, { foe: 'Bo' }, 'GM', { now: 2000 });
  assert.equal(e2.id, e.id);
  assert.equal(e2.defeats, 2);
  assert.equal(e2.fate, 'Spaced', 'kept when not given again');
  assert.equal(e2.foe, 'Bo');
  assert.equal(inf.addTribute(e.id, 'Ada', { kind: 'grudge', text: 'Owes me a ship' }).kind, 'grudge');
  assert.equal(inf.addTribute(e.id, 'Ada', { kind: 'tribute', text: 'x' }).kind, 'grudge', 'only villain kinds');
  assert.throws(() => inf.setLook('g', 'monument'), /Pick one/);
  inf.setLook('g', 'wanted');
  inf.flush();
  assert.ok(fs.existsSync(path.join(dir, 'infamy.json')));
  assert.ok(!fs.existsSync(path.join(dir, 'hall.json')), 'heroes keep their own file');
  assert.equal(new Hall(dir).all().length, 0);
  assert.equal(new Infamy(dir).get(e.id).defeats, 2);
});
