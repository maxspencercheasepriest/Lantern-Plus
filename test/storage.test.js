import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { storageReport, uploadRefs } from '../addon/storage.js';

const put = (dir, rel, bytes, text) => {
  const f = path.join(dir, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, text ?? Buffer.alloc(bytes));
};

test('each account gets its games, PDFs, pictures, vault and modules; shared things are split; it all adds up', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-storage-'));
  try {
    // two games: one GMed by Flick, one by Flick and Ben together; they share a picture
    put(dir, 'rooms/masks.json', 0, JSON.stringify({ id: 'masks', scenes: [{ map: { image: '/uploads/aaa.jpg' } }], x: '/uploads/shared.png' }));
    put(dir, 'rooms/masks.thumb.jpg', 1000);
    put(dir, 'rooms/coop.json', 0, JSON.stringify({ id: 'coop', y: '/uploads/shared.png' }));
    put(dir, 'rooms/nobody.json', 0, JSON.stringify({ id: 'nobody' }));
    put(dir, 'uploads/aaa.jpg', 10_000);
    put(dir, 'uploads/shared.png', 4000);
    put(dir, 'uploads/photo.jpg', 3000);
    put(dir, 'uploads/vaultpic.png', 2000);
    put(dir, 'uploads/stray.png', 500);
    put(dir, 'library/pdf1.pdf', 50_000);
    put(dir, 'library/pdf1.text.json', 5000);
    put(dir, 'library/old.pdf', 7000);
    put(dir, 'modules/m1/v1.json', 0, JSON.stringify({ cover: '/uploads/aaa.jpg' }));
    put(dir, 'backups/2026-12-01/rooms/masks.json', 300);
    const users = {
      flick: { name: 'Flick', avatar: '/uploads/photo.jpg', games: { masks: 'gm', coop: 'gm' } },
      ben: { name: 'Ben', games: { coop: 'gm', masks: 'player' } },
      portia: { name: 'Portia', games: { masks: 'player' } },
    };
    const docs = [{ id: 'pdf1', room: 'masks' }, { id: 'old', share: { coop: 'all' } }];
    const mods = { m1: { id: 'm1', author: 'Ben' } };
    const chars = { Portia: [{ id: 'c1', data: { portrait: '/uploads/vaultpic.png' } }] };
    put(dir, 'vault.json', 0, JSON.stringify({ chars }));
    const r = storageReport({ dataDir: dir, users, docs, mods, chars, titles: { masks: 'Masks', coop: 'Co-op' } });
    const by = Object.fromEntries(r.users.map((u) => [u.name, u]));
    const masks = by.Flick.games.find((g) => g.id === 'masks');
    assert.equal(masks.title, 'Masks');
    assert.equal(masks.pdfs, 55_000);
    assert.ok(by.Flick.account === 3000);
    assert.ok(by.Portia.vault >= 2000);
    assert.ok(by.Ben.modules > 0);
    // the co-op game is split between its two GMs
    const coopF = by.Flick.games.find((g) => g.id === 'coop'), coopB = by.Ben.games.find((g) => g.id === 'coop');
    assert.equal(coopF.bytes, coopB.bytes);
    assert.equal(coopF.gms, 2);
    // nothing is counted twice: people plus unlinked = the whole folder
    const sum = r.users.reduce((a, u) => a + u.bytes, 0) + r.unlinked.reduce((a, x) => a + x.bytes, 0);
    assert.ok(Math.abs(sum - r.total) <= r.users.length + r.unlinked.length + 2, `${sum} vs ${r.total}`);
    const un = Object.fromEntries(r.unlinked.map((x) => [x.key, x.bytes]));
    assert.equal(un.uploads, 500);
    assert.equal(un.backups, 300);
    assert.ok(un.rooms > 0 && r.orphanGames.some((g) => g.id === 'nobody'));
    assert.ok(r.files >= 15);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('upload references are found anywhere in some text', () => {
  assert.deepEqual([...uploadRefs('x "/uploads/ab12.png" y /uploads/c.mp3?x=1 /uploadsz/no')], ['ab12.png', 'c.mp3']);
});
