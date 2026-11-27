import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Forum, mentionsIn, gameBoard, isGameBoard } from '../addon/forum.js';

test('forum: threads, replies, edits, reactions, pins, deleting, and what’s new for someone', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-forum-'));
  try {
    const f = new Forum(dir);
    assert.throws(() => f.create('general', 'Flick', '', 'x'), /title/);
    const t = f.create('general', 'Flick', 'Welcome', 'Hello all', 1000);
    f.reply(t.id, 'Rick', 'Hi @Flick! And @Kirsty.', 2000);
    const p = f.reply(t.id, 'Kirsty', 'Hello', 3000);
    assert.deepEqual(mentionsIn('Hi @Flick! and @Kirsty. email a@b.com'), ['Flick', 'Kirsty']);
    f.edit(t.id, p.id, 'Hello there', 3500);
    assert.equal(f.post(t.id, p.id).text, 'Hello there');
    assert.deepEqual(f.react(t.id, p.id, 'Flick', '🎲'), { '🎲': ['Flick'] });
    assert.deepEqual(f.react(t.id, p.id, 'Flick', '🎲'), {}, 'reacting again takes it back');
    assert.throws(() => f.react(t.id, p.id, 'Flick', '💩'), /reactions/);
    f.set(t.id, { locked: true });
    assert.throws(() => f.reply(t.id, 'Rick', 'more'), /locked/);
    f.set(t.id, { locked: false, pinned: true });
    assert.equal(f.list('general')[0].pinned, true);
    // what's new: Flick was mentioned by Rick and replied to by Kirsty; Kirsty was mentioned by Rick
    const flick = f.activityFor('Flick', () => true);
    assert.deepEqual(flick.map((a) => [a.kind, a.by]), [['mention', 'Rick'], ['reply', 'Kirsty']]);
    assert.deepEqual(f.activityFor('Kirsty', () => true).map((a) => [a.kind, a.by]), [['mention', 'Rick']]);
    assert.deepEqual(f.activityFor('Flick', () => false), [], 'boards they can’t see don’t count');
    assert.equal(f.boardInfo('general').posts, 3);
    assert.equal(f.postsBy('Rick'), 1);
    assert.equal(f.remove(t.id, p.id), 'post');
    assert.equal(f.remove(t.id, t.posts[0].id), 'thread');
    assert.equal(f.thread(t.id), null);
    assert.equal(gameBoard('masks'), 'game:masks');
    assert.ok(isGameBoard('game:masks') && !isGameBoard('game:../x') && !isGameBoard('general'));
    f.flush();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
