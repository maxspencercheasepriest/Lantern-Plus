// Server plugins (addon/serverplugins.js) and the built-in Discord one, against a pretend Discord.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { zipSync, strToU8 } from 'fflate';
import { ServerPlugins, cleanServerManifest, cleanSettings } from '../addon/serverplugins.js';

const DISCORD = path.join(import.meta.dirname, '..', 'addon', 'server-plugins', 'discord');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A pretend Discord webhook: remembers what it was sent. */
async function fakeDiscord() {
  const got = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => { got.push(JSON.parse(body)); res.writeHead(204).end(); });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { got, url: `http://127.0.0.1:${srv.address().port}/api/webhooks/1/x`, close: () => srv.close() };
}

test('what a server plugin.json must have, and settings made safe', () => {
  assert.throws(() => cleanServerManifest({ id: 'x', name: 'X' }), /kind": "server"/);
  assert.throws(() => cleanServerManifest({ kind: 'server', id: 'Bad Id', name: 'X' }), /needs an "id"/);
  const m = cleanServerManifest(JSON.parse(fs.readFileSync(path.join(DISCORD, 'plugin.json'), 'utf8')));
  assert.equal(m.id, 'discord');
  const s = cleanSettings(m.settings, { webhook: '', address: 'javascript:alert(1)', rolls: 'yes', tables: 0 }, { webhook: 'https://discord.com/api/webhooks/old', address: 'https://lanternrpg.party' });
  assert.equal(s.webhook, 'https://discord.com/api/webhooks/old', 'a blank secret keeps the saved one');
  assert.equal(s.address, 'https://lanternrpg.party', 'only web addresses');
  assert.deepEqual([s.rolls, s.tables], [true, false]);
});

test('Discord: off until switched on; then tables opening, big rolls, dates, awards and a test, in order', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-sp-'));
  const d = await fakeDiscord();
  const sp = new ServerPlugins({ dataDir: dir, builtins: [DISCORD], log: () => {} });
  try {
    await sp.start();
    sp.emit('join', { name: 'Flick', room: 'masks', title: 'Masks', isGM: true });
    await wait(50);
    assert.equal(d.got.length, 0, 'nothing until it is switched on');
    await sp.setSettings('discord', { webhook: d.url, address: 'https://lanternrpg.party/', tables: true, sessions: true, awards: true, rolls: true });
    await sp.setEnabled('discord', true);
    assert.equal(sp.list()[0].values.webhook, '••••••', 'the webhook never goes back to the browser');
    await sp.emit('test', {}, 'discord');
    sp.emit('join', { name: 'Portia', room: 'thaw', title: 'Thaw', isGM: false }); // a table opening
    sp.emit('join', { name: 'Ben', room: 'thaw', title: 'Thaw', isGM: false });    // already open: quiet
    sp.emit('roll', { name: 'Ben', room: 'thaw', title: 'Thaw', label: 'Attack', total: 20, flags: ['nat20'] });
    sp.emit('roll', { name: 'Ben', room: 'thaw', title: 'Thaw', label: 'Damage', total: 7, flags: [] }); // ordinary: quiet
    sp.emit('nextSession', { room: 'masks', title: 'Masks', at: '2026-12-05T19:30:00.000Z' });
    sp.emit('wrapup', { room: 'thaw', title: 'Thaw', text: '🥇 MVP: Portia' });
    sp.emit('achievement', { name: 'Ben', icon: '🎯', title: 'Natural 20', text: 'Roll a natural 20' }); // off by default
    await wait(6000);
    const said = d.got.map((m) => m.content);
    assert.equal(said.length, 5, said.join('\n'));
    assert.match(said[0], /connected/);
    assert.match(said[1], /Portia is at the table for \*\*Thaw\*\*.*https:\/\/lanternrpg\.party\/\?room=thaw/);
    assert.match(said[2], /natural 20 for Ben in \*\*Thaw\*\* \(Attack\) — 20/);
    assert.match(said[3], /Next session of \*\*Masks\*\*: <t:1796499000:F>/);
    assert.match(said[4], /Session awards/);
    assert.equal(d.got[4].embeds[0].description, '🥇 MVP: Portia');
    assert.deepEqual(d.got[0].allowed_mentions, { parse: [] }, 'nobody gets pinged by a name in a message');
    assert.ok(sp.list()[0].status.lastAt);
  } finally { await sp.stop(); d.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('installing your own: events reach it, a broken one says why without bothering anyone else', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-sp-'));
  const sp = new ServerPlugins({ dataDir: dir, builtins: [DISCORD], log: () => {} });
  const out = path.join(dir, 'seen.json');
  const pluginZip = (code, extra = {}) => Buffer.from(zipSync({ 'logger/plugin.json': strToU8(JSON.stringify({ kind: 'server', id: 'logger', name: 'Logger', settings: [{ key: 'file', type: 'text' }], ...extra })), 'logger/server.mjs': strToU8(code) }));
  try {
    await assert.rejects(sp.install(Buffer.from(zipSync({ 'plugin.json': strToU8(JSON.stringify({ kind: 'server', id: 'discord', name: 'Mine' })), 'server.mjs': strToU8('') }))), /built in/);
    await assert.rejects(sp.install(Buffer.from(zipSync({ 'plugin.json': strToU8(JSON.stringify({ kind: 'server', id: 'x', name: 'X' })) }))), /needs a server.mjs/);
    const m = await sp.install(pluginZip(`import fs from 'node:fs';
      export default (l) => { l.on('join', (d) => fs.appendFileSync(l.settings.file, JSON.stringify(d) + '\\n')); l.on('roll', () => { throw new Error('dice hate me'); }); }`));
    assert.equal(m.id, 'logger');
    await sp.setSettings('logger', { file: out });
    await sp.setEnabled('logger', true);
    sp.emit('join', { name: 'Flick', room: 'masks', title: 'Masks', isGM: true });
    sp.emit('roll', { name: 'Flick', room: 'masks', total: 3, flags: [] });
    await wait(100);
    assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).name, 'Flick');
    assert.match(sp.list().find((p) => p.id === 'logger').status.lastError, /roll: dice hate me/);
    // an update replaces it, and the new code runs
    await sp.install(pluginZip(`export default (l) => { l.on('test', () => { throw new Error('version two'); }); }`, { version: '2' }));
    await assert.rejects(sp.emit('test', {}, 'logger'), /version two/);
    // one that can't start says so
    await sp.install(pluginZip('export default () => { throw new Error("no thanks"); }'));
    assert.match(sp.list().find((p) => p.id === 'logger').status.error, /no thanks/);
    await sp.remove('logger');
    assert.equal(sp.find('logger'), null);
    await assert.rejects(sp.remove('discord'), /switched off, not removed/);
  } finally { await sp.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
