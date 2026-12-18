// Logins (Lantern Plus): the Accounts store, then the real server over HTTP and sockets.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { io } from 'socket.io-client';
import { Accounts, readCookie, sessionCookie, cleanAccountName } from '../addon/accounts.js';

test('Accounts store: users, sessions, roles and invites', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-acc-'));
  try {
    let t = 1_000_000;
    const a = new Accounts(dir, { now: () => t });
    assert.ok(a.needsSetup);
    assert.throws(() => a.createUser('x', 'longenough'), /2–32/);
    assert.throws(() => a.createUser('Flick', 'short'), /8 characters/);
    a.createUser('Flick', 'correct horse', { admin: true });
    assert.throws(() => a.createUser('flick', 'another one'), /taken/);
    assert.equal(a.login('FLICK', 'correct horse').name, 'Flick');
    assert.equal(a.login('Flick', 'wrong'), null);
    assert.equal(a.login('nobody', 'whatever'), null);

    const { token } = a.startSession('Flick', false);
    assert.equal(a.sessionUser(token).name, 'Flick');
    assert.equal(a.sessionUser('made-up'), null);
    t += 13 * 3600 * 1000; // short sessions last 12 hours
    assert.equal(a.sessionUser(token), null);

    // stored on disk, without the token itself
    const remembered = a.startSession('Flick', true).token;
    const raw = fs.readFileSync(path.join(dir, 'accounts.json'), 'utf8');
    assert.ok(!raw.includes(remembered) && !raw.includes('correct horse'));
    assert.equal(new Accounts(dir, { now: () => t }).sessionUser(remembered).name, 'Flick');

    a.setRole('Flick', 'thaw', 'gm');
    const inv = a.createInvite('thaw', 'player', 'Flick');
    a.createUser('Portia', 'portia-pass');
    a.redeem('Portia', inv.code);
    assert.equal(a.roleIn('Portia', 'thaw'), 'player');
    a.redeem('Flick', inv.code); // a GM opening a player link stays GM
    assert.equal(a.roleIn('Flick', 'thaw'), 'gm');
    assert.deepEqual(a.membersOf('thaw').map((m) => m.name), ['Flick', 'Portia']);
    assert.ok(a.canManage('Flick', 'thaw') && !a.canManage('Portia', 'thaw'));
    t += 15 * 24 * 3600 * 1000; // invites expire after two weeks
    assert.throws(() => a.redeem('Portia', inv.code), /expired/);

    // a new password signs that person out everywhere
    const s2 = a.startSession('Portia', true).token;
    a.setPassword('Portia', 'brand new pass');
    assert.equal(a.sessionUser(s2), null);
    assert.ok(a.login('Portia', 'brand new pass'));
    assert.throws(() => a.setAdmin('Flick', false), /at least one admin/);
    a.deleteUser('Portia');
    assert.equal(a.user('Portia'), null);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('names and cookies', () => {
  assert.equal(cleanAccountName('  Ben   S '), 'Ben S');
  assert.equal(cleanAccountName("O'Neil"), "O'Neil");
  assert.equal(cleanAccountName('<script>'), null);
  assert.equal(readCookie('a=1; lantern_session=abc%2Fd; b=2'), 'abc/d');
  assert.equal(readCookie('a=1'), null);
  const c = sessionCookie('tok', { maxAge: 60_000, secure: true });
  assert.match(c, /HttpOnly/);
  assert.match(c, /SameSite=Lax/);
  assert.match(c, /Max-Age=60/);
  assert.match(c, /Secure/);
});

// ---------- the real server: the core with the Lantern Plus add-on ----------
const PORT = 3996;
const URL = `http://localhost:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lantern-acc-srv-'));
let proc;
before(async () => {
  // an old campaign saved before logins existed
  fs.mkdirSync(path.join(dataDir, 'rooms'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'rooms', 'oldgame.json'), JSON.stringify({ id: 'oldgame', sheets: [{ id: 's1', owner: 'Portia', system: 'generic', data: { name: 'Mags' } }] }));
  proc = spawn(process.execPath, ['start-dev.js'], { cwd: path.join(import.meta.dirname, '..'), env: { ...process.env, PORT, GM_PASSWORD: 'secret', DATA_DIR: dataDir }, stdio: 'pipe' });
  await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => d.toString().includes('running') && resolve());
    proc.on('exit', reject);
  });
});
after(() => { proc.kill(); fs.rmSync(dataDir, { recursive: true, force: true }); });

// a tiny browser: remembers its cookie
// (ip: as if through a Cloudflare tunnel from that address, so the password-guessing limit counts it apart)
function browser(ip) {
  let cookie = '';
  const req = async (url, body) => {
    const r = await fetch(URL + url, {
      method: body === undefined ? 'GET' : 'POST', redirect: 'manual',
      headers: { ...(cookie ? { cookie } : {}), ...(ip ? { 'cf-connecting-ip': ip } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    let data = null;
    try { data = await r.json(); } catch { /* redirects and pages */ }
    return { status: r.status, data, location: r.headers.get('location') };
  };
  const socket = () => io(URL, { transports: ['websocket'], forceNew: true, extraHeaders: cookie ? { cookie } : {} });
  return { req, socket, get cookie() { return cookie; } };
}
const emit = (s, evt, p) => new Promise((r) => s.emit(evt, p, r));

test('ACCOUNTS=1: setup, invites, games list and joining by login', async () => {
  const gm = browser(), pl = browser(), stranger = browser();

  // pages: the front page is My games; the table wants a login
  assert.equal((await gm.req('/')).location, '/home.html');
  assert.match((await gm.req('/?room=thaw')).location, /^\/home\.html\?next=/);
  assert.equal((await gm.req('/invite/abc')).location, '/home.html?invite=abc');

  let st = (await gm.req('/api/auth/status')).data;
  assert.ok(st.accounts && st.setup && !st.user);

  // first admin needs the GM password
  assert.equal((await gm.req('/api/auth/setup', { gmPassword: 'nope', name: 'Flick', password: 'lantern-gm' })).status, 403);
  assert.equal((await gm.req('/api/auth/setup', { gmPassword: 'secret', name: 'Flick', password: 'lantern-gm' })).status, 200);
  assert.ok(gm.cookie.startsWith('lantern_session='));
  assert.equal((await stranger.req('/api/auth/setup', { gmPassword: 'secret', name: 'Mallory', password: 'mallory-pw' })).status, 409);
  st = (await gm.req('/api/auth/status')).data;
  assert.equal(st.user.name, 'Flick');
  assert.ok(st.user.admin);

  // must be JSON (so other websites can't post forms here with the cookie)
  const form = await fetch(`${URL}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=Flick&password=lantern-gm' });
  assert.equal(form.status, 415);

  // start a game, make an invite, a new player signs up through it
  assert.equal((await gm.req('/api/games', { room: 'thaw' })).data.room, 'thaw');
  const inv = (await gm.req('/api/games/thaw/invites', { role: 'player' })).data;
  assert.ok(inv.code);
  assert.equal((await pl.req(`/api/auth/invite/${inv.code}`)).data.room, 'thaw');
  assert.equal((await pl.req('/api/auth/register', { invite: 'bogus', name: 'Portia', password: 'portia-pw' })).status, 403);
  const reg = await pl.req('/api/auth/register', { invite: inv.code, name: 'Portia', password: 'portia-pw', remember: true });
  assert.equal(reg.status, 200);
  assert.equal(reg.data.user.games.thaw, 'player');
  assert.equal((await pl.req('/api/games/thaw/invites', { role: 'player' })).status, 403); // players can't invite

  // joining: identity comes from the login, not the form
  const gs = gm.socket(), ps = pl.socket(), ss = stranger.socket();
  try {
    assert.equal((await emit(ss, 'join', { room: 'thaw', name: 'Flick', gmPassword: 'secret' })).error, 'Log in first');
    const gj = await emit(gs, 'join', { room: 'thaw' });
    assert.ok(gj.ok && gj.isGM && gj.name === 'Flick' && gj.accounts);
    const pj = await emit(ps, 'join', { room: 'thaw', name: 'Flick', gmPassword: 'secret' });
    assert.ok(pj.ok && !pj.isGM);
    assert.equal(pj.name, 'Portia');
    assert.match((await emit(ps, 'join', { room: 'oldgame' })).error, /not in that game/);
    // her character shows up on her games list
    assert.ok((await emit(ps, 'sheet:create', { system: 'generic', data: { name: 'Jax' } })).id);
    await new Promise((r) => setTimeout(r, 50));
    const mine = (await pl.req('/api/me/games')).data.games.find((g) => g.room === 'thaw');
    assert.deepEqual(mine.characters.map((c) => c.name), ['Jax']);
    assert.equal(mine.online, 2);
  } finally { gs.close(); ps.close(); ss.close(); }

  // the old campaign: only an admin can claim it; then Portia's sheet from before is hers
  assert.equal((await pl.req('/api/games', { room: 'oldgame' })).status, 409);
  assert.equal((await gm.req('/api/admin/users')).data.campaigns.includes('oldgame'), true);
  assert.equal((await pl.req('/api/admin/users')).status, 403);
  await gm.req('/api/games', { room: 'oldgame' });
  await gm.req('/api/games/oldgame/members', { name: 'Portia', role: 'player' });
  const old = (await pl.req('/api/me/games')).data.games.find((g) => g.room === 'oldgame');
  assert.deepEqual(old.characters.map((c) => c.name), ['Mags']);

  // wrong passwords run out after 10 tries
  for (let i = 0; i < 10; i++) await stranger.req('/api/auth/login', { name: 'Portia', password: 'guess' + i });
  assert.equal((await stranger.req('/api/auth/login', { name: 'Portia', password: 'portia-pw' })).status, 429);

  // logging out ends the session
  await pl.req('/api/auth/logout', {});
  assert.equal((await pl.req('/api/me/games')).status, 401);
});

test('ACCOUNTS=1: signing up, every campaign for admins, new games with a name, bringing campaigns in', async () => {
  const { zipSync } = await import('fflate');
  const gm = browser('203.0.113.7'), newb = browser('203.0.113.8');
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200, 'another address isn’t blocked by the guesses above');

  // without an invite, only once an admin lets anyone sign up
  assert.equal((await newb.req('/api/auth/register', { name: 'Kirsty', password: 'kirsty-pw' })).status, 403);
  assert.ok(!(await newb.req('/api/auth/status')).data.openSignup);
  assert.equal((await newb.req('/api/admin/settings', { openSignup: true })).status, 401);
  assert.ok((await gm.req('/api/admin/settings', { openSignup: true })).data.openSignup);
  assert.ok((await newb.req('/api/auth/status')).data.openSignup);
  assert.equal((await newb.req('/api/auth/register', { name: 'Kirsty', password: 'kirsty-pw', remember: true })).status, 200);

  // anyone can start a game with a proper name and pick the system: they're its GM
  const g = await newb.req('/api/games', { title: 'Forest of Fear: Flight into Darkness', ruleset: 'swade' });
  assert.equal(g.data.room, 'forest-of-fear-flight-into-darkness');
  const mine = (await newb.req('/api/me/games')).data;
  const game = mine.games.find((x) => x.room === g.data.room);
  assert.deepEqual([game.title, game.ruleset, game.role], ['Forest of Fear: Flight into Darkness', 'swade', 'gm']);
  assert.equal(mine.others, undefined, 'only admins see everyone else’s');
  assert.equal((await newb.req('/api/games', { title: 'Forest of Fear: Flight into Darkness' })).data.room, g.data.room, 'asking again just opens it');
  assert.equal((await newb.req('/api/games', { title: '!!!' })).status, 400);

  // an admin sees it among the other campaigns, with its GM, and can run it too
  let all = (await gm.req('/api/me/games')).data;
  assert.deepEqual(all.others.find((x) => x.room === g.data.room).gms, ['Kirsty']);
  await gm.req('/api/games', { room: g.data.room });
  all = (await gm.req('/api/me/games')).data;
  assert.equal(all.games.find((x) => x.room === g.data.room).role, 'gm');

  // bringing campaigns in from the desktop app's folder
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
  const pdf = fs.readFileSync(path.join(import.meta.dirname, '..', 'core', 'test', 'fixtures', 'handouts.pdf'));
  const docId = '0123456789abcdef';
  const zip = zipSync({
    'campaigns/rooms/forest-of-fear-flight-into-darkness.json': new TextEncoder().encode(JSON.stringify({ id: 'forest-of-fear-flight-into-darkness', scenes: [{ id: 'a', name: 'Crash site', map: { image: '/uploads/abc123.png' } }] })),
    'campaigns/rooms/masks.json': new TextEncoder().encode(JSON.stringify({ id: 'masks', scenes: [], settings: { ruleset: 'coc7' }, page: { title: 'Masks of Nyarlathotep' } })),
    'campaigns/rooms/masks.thumb.jpg': jpeg,
    'campaigns/rooms/notes.txt': new TextEncoder().encode('not a campaign'),
    'campaigns/uploads/abc123.png': png,
    'campaigns/library/library.json': new TextEncoder().encode(JSON.stringify({ docs: [{ id: docId, title: 'Old book', status: 'ready', pages: 2, share: {} }] })),
    [`campaigns/library/${docId}.pdf`]: new Uint8Array(pdf),
    [`campaigns/library/${docId}.text.json`]: new TextEncoder().encode(JSON.stringify({ pages: ['one', 'two'] })),
    'campaigns/accounts.json': new TextEncoder().encode('{"users":{}}'),
    '__MACOSX/campaigns/rooms/._masks.json': new Uint8Array([0, 5, 22, 7]),
  });
  const send = (who) => {
    const fd = new FormData();
    fd.append('file', new Blob([zip], { type: 'application/zip' }), 'campaigns.zip');
    return fetch(`${URL}/api/admin/bring-in`, { method: 'POST', body: fd, headers: { cookie: who.cookie, 'cf-connecting-ip': '203.0.113.7' } });
  };
  assert.equal((await send(newb)).status, 403, 'admins only');
  const res = await send(gm);
  assert.equal(res.status, 200);
  const r = await res.json();
  assert.deepEqual(r.campaigns.map((c) => [c.from, c.id]).sort(), [['forest-of-fear-flight-into-darkness', 'forest-of-fear-flight-into-darkness-2'], ['masks', 'masks']]);
  assert.equal(r.uploads, 1); assert.equal(r.pdfs, 1);
  assert.equal((await fetch(`${URL}/uploads/abc123.png`, { headers: { cookie: gm.cookie } })).status, 200);
  all = (await gm.req('/api/me/games')).data;
  const masks = all.games.find((x) => x.room === 'masks');
  assert.deepEqual([masks.role, masks.title, masks.ruleset, masks.thumb], ['gm', 'Masks of Nyarlathotep', 'coc7', true]);
  assert.ok(JSON.parse(fs.readFileSync(path.join(dataDir, 'library', 'library.json'), 'utf8')).docs.some((d) => d.id === docId), 'the PDF is in the library');
  assert.equal((await newb.req('/api/auth/login', { name: 'Kirsty', password: 'kirsty-pw' })).status, 200, 'accounts weren’t touched');
  // time at the table is counted onto the account, overall and per game
  const ks = newb.socket();
  try {
    assert.ok((await emit(ks, 'join', { room: g.data.room })).ok);
    await new Promise((r) => setTimeout(r, 1300));
  } finally { ks.close(); }
  await new Promise((r) => setTimeout(r, 300));
  const me = (await newb.req('/api/auth/status')).data.user;
  assert.ok(me.playMs >= 1000 && me.gameMs[g.data.room] >= 1000, 'played time counted');
  assert.ok(me.created > Date.now() - 600e3, 'sign-up date kept');
  assert.ok((await gm.req('/api/admin/users')).data.users.find((u) => u.name === 'Kirsty').playMs >= 1000, 'admins see it');
  await gm.req('/api/admin/settings', { openSignup: false });
});

test('ACCOUNTS=1: profile photos — real pictures only, shown to signed-in people, replaced and removed', async () => {
  const gm = browser('198.51.100.23'), stranger = browser('198.51.100.24'); // their own addresses: logins are rate-limited
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  const send = (who, bytes, type = 'image/jpeg') => {
    const fd = new FormData();
    fd.append('file', new Blob([bytes], { type }), 'photo.jpg');
    return fetch(`${URL}/api/me/avatar`, { method: 'POST', body: fd, headers: who.cookie ? { cookie: who.cookie } : {} });
  };
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
  assert.equal((await send(stranger, jpeg)).status, 401, 'log in first');
  assert.equal((await send(gm, Buffer.from('<svg onload=alert(1)>'), 'image/svg+xml')).status, 400, 'not a photo');
  assert.equal((await send(gm, Buffer.alloc(3 * 1024 * 1024, 1))).status, 400, 'too big');
  const first = await (await send(gm, jpeg)).json();
  assert.match(first.avatar, /^\/uploads\/[a-f0-9]{24}\.jpg$/);
  assert.equal((await fetch(`${URL}${first.avatar}`, { headers: { cookie: gm.cookie } })).status, 200);
  const got = await fetch(`${URL}${first.avatar}`, { headers: { cookie: gm.cookie } });
  assert.match(got.headers.get('cache-control'), /^private/, 'no shared cache keeps it');
  assert.equal((await fetch(`${URL}${first.avatar}`)).status, 401, 'uploads need a login');
  assert.equal((await gm.req('/api/auth/status')).data.user.avatar, first.avatar);
  assert.equal((await gm.req('/api/avatars')).data.avatars.Flick, first.avatar);
  assert.equal((await stranger.req('/api/avatars')).status, 401);
  // a new photo replaces the old one, and the old file goes
  const second = await (await send(gm, jpeg)).json();
  assert.notEqual(second.avatar, first.avatar);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await fetch(`${URL}${first.avatar}`, { headers: { cookie: gm.cookie } })).status, 404);
  assert.equal((await gm.req('/api/me/avatar/delete', {})).status, 200);
  assert.equal((await gm.req('/api/auth/status')).data.user.avatar, null);
  assert.deepEqual((await gm.req('/api/avatars')).data.avatars, {});
});

test('ACCOUNTS=1: a new game from a Roll20 export (plain or zipped)', async () => {
  const { zipSync, strToU8 } = await import('fflate');
  const gm = browser('198.51.100.27'), stranger = browser('198.51.100.28');
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  const exp = { format: 'lantern-roll20', version: 1, campaign: { name: 'Old Campaign' },
    pages: [{ id: 'p1', name: 'Starport', width: 10, height: 8, graphics: [], paths: [], doors: [] }],
    characters: [{ id: 'c1', name: 'Vass Hades', bio: '%3Cp%3EA%20marine%3C%2Fp%3E', attribs: [] }], handouts: [{ id: 'h1', name: 'Clue', notes: 'Look' }] };
  const send = (who, bytes, fields) => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    fd.append('file', new Blob([bytes]), 'export.zip');
    return fetch(`${URL}/api/games/roll20`, { method: 'POST', body: fd, headers: who.cookie ? { cookie: who.cookie } : {} });
  };
  const zip = zipSync({ 'roll20/old.lantern.json': strToU8(JSON.stringify(exp)) });
  assert.equal((await send(stranger, zip, { title: 'Nope' })).status, 401, 'log in first');
  assert.equal((await send(gm, strToU8('{"format":"other"}'), { title: 'Nope' })).status, 400, 'not an export');
  const r = await send(gm, zip, { title: 'From Roll20', ruleset: 'traveller' });
  const d = await r.json();
  assert.equal(r.status, 200, d.error);
  assert.equal(d.room, 'from-roll20');
  assert.equal(d.characters, 1);
  assert.equal((await send(gm, strToU8(JSON.stringify(exp)), { title: 'From Roll20' })).status, 409, 'the name is taken now');
  const s = gm.socket();
  try {
    const sheets = new Promise((res) => s.on('sheets', (list) => { if (list.some((x) => x.data?.name === 'Vass Hades')) res(list); }));
    const j = await emit(s, 'join', { room: 'from-roll20' });
    assert.ok(j.ok, j.error);
    const list = await sheets;
    const vass = list.find((x) => x.data.name === 'Vass Hades');
    assert.equal(vass.system, 'traveller');
    assert.match(vass.data.notes, /A marine/);
  } finally { s.close(); }
});

test('ACCOUNTS=1: earned dice — the first game unlocks iron, the rest stay locked until played for', async () => {
  const gm = browser('198.51.100.31');
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  const before = (await gm.req('/api/me/games')).data.dice;
  assert.equal(before.of, 29);
  const s = gm.socket();
  try {
    const unlocks = new Promise((r) => s.once('dice:unlocks', r));
    const j = await emit(s, 'join', { room: 'thaw' });
    assert.ok(j.ok, j.error);
    const u = await unlocks;
    assert.ok(u.locked.first, 'The First Dice takes 300 hours');
    assert.ok(!u.locked.iron, 'in a game, so iron is earned');
    const locked = await emit(s, 'dice:style', { style: { body: '#10241a', finish: 'eldritch' } });
    assert.match(locked.error, /Eldritch isn't unlocked yet: play 100 hours/);
    assert.equal((await emit(s, 'dice:style', { style: { body: '#8a8a86', finish: 'iron' } })).style.finish, 'iron');
    assert.equal((await emit(s, 'dice:style', { style: { body: '#8a8a86', finish: 'pearl' } })).style.finish, 'pearl', 'the everyday finishes are always there');
    // the dice designer: every material in a set has to be unlocked, painted over or round the rims too
    assert.match((await emit(s, 'dice:style', { style: { body: '#8a8a86', finish: 'iron', overlay: 'void' } })).error, /Void isn't unlocked yet/);
    assert.match((await emit(s, 'dice:style', { style: { body: '#8a8a86', finish: 'iron', dice: { d20: { body: '#000000', finish: 'first' } } } })).error, /The First Dice isn't unlocked yet/);
    // saved sets go with the login
    assert.deepEqual((await emit(s, 'dice:sets', {})).sets, []);
    const saved = await emit(s, 'dice:sets:save', { sets: [{ id: 'lucky123', name: 'Lucky', style: { body: '#8a8a86', finish: 'iron', dice: { d20: { body: '#ffffff' } } } }] });
    assert.equal(saved.sets[0].style.dice.d20.body, '#ffffff');
  } finally { s.close(); }
  // the second time in, nothing new to announce
  const s2 = gm.socket();
  try {
    const again = new Promise((r) => s2.once('dice:unlocks', r));
    await emit(s2, 'join', { room: 'thaw' });
    assert.deepEqual((await again).fresh, []);
    assert.equal((await emit(s2, 'dice:sets', {})).sets[0].name, 'Lucky', 'and come back next time');
  } finally { s2.close(); }
});

test('ACCOUNTS=1: notifications — games coming up, dice unlocked, and read marks them seen', async () => {
  const gm = browser('198.51.100.41');
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  assert.equal((await browser('198.51.100.42').req('/api/me/notifications')).status, 401);
  // schedule the next session of a game Flick runs for tomorrow
  const s = gm.socket();
  try {
    assert.ok((await emit(s, 'join', { room: 'thaw' })).ok);
    const tomorrow = new Date(Date.now() + 26 * 3600e3).toISOString();
    assert.ok((await emit(s, 'page:update', { title: 'Thaw', nextSession: tomorrow })).ok);
  } finally { s.close(); }
  await new Promise((r) => setTimeout(r, 1300)); // the game saves
  let n = (await gm.req('/api/me/notifications')).data;
  const game = n.items.find((i) => i.kind === 'game' && i.room === 'thaw');
  assert.ok(game, 'the session tomorrow is listed');
  assert.equal(game.unread, true, 'within two days, so it counts as new');
  assert.ok(n.items.some((i) => i.kind === 'dice' && i.finish === 'iron'), 'dice earned are listed');
  assert.ok(n.unread >= 2);
  assert.equal((await gm.req('/api/me/notifications/read', {})).status, 200);
  n = (await gm.req('/api/me/notifications')).data;
  assert.equal(n.unread, 0, 'read: nothing new');
  assert.ok(n.items.length >= 2, 'still listed');
});

test('ACCOUNTS=1: the account page — details, notification choices, other devices, deleting yourself', async () => {
  const a = browser('198.51.100.51'), b = browser('198.51.100.52');
  assert.equal((await a.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  assert.equal((await b.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  let acct = (await a.req('/api/me/account')).data;
  assert.ok(acct.devices >= 2);
  const p = (await a.req('/api/me/profile', { bio: 'Keeper of Masks', contact: 'flick#1234', timezone: 'Europe/London', systems: ['coc7', 'cpr', '<script>'] })).data.profile;
  assert.deepEqual(p, { bio: 'Keeper of Masks', contact: 'flick#1234', timezone: 'Europe/London', systems: ['coc7', 'cpr'] });
  assert.equal((await a.req('/api/me/profile', { timezone: 'Not/A Zone!' })).data.profile.timezone, '', 'odd time zones are dropped');
  // notifications: turn dice off
  await a.req('/api/me/notification-settings', { dice: false });
  assert.ok(!(await a.req('/api/me/notifications')).data.items.some((i) => i.kind === 'dice'));
  await a.req('/api/me/notification-settings', {});
  // log the other device out
  assert.equal((await a.req('/api/me/logout-others', {})).data.devices, 1);
  assert.equal((await b.req('/api/me/account')).status, 401, 'the other device is logged out');
  // deleting: needs the password; the only admin can't leave others without one
  const kid = browser('198.51.100.53');
  await a.req('/api/admin/settings', { openSignup: true });
  assert.equal((await kid.req('/api/auth/register', { name: 'Shortlived', password: 'shortlived-pw', remember: false })).status, 200);
  assert.equal((await kid.req('/api/me/delete', { password: 'wrong' })).status, 403);
  assert.equal((await kid.req('/api/me/delete', { password: 'shortlived-pw' })).status, 200);
  assert.equal((await kid.req('/api/me/account')).status, 401);
  assert.ok(!(await a.req('/api/admin/users')).data.users.some((u) => u.name === 'Shortlived'));
  const admins = (await a.req('/api/admin/users')).data.users.filter((u) => u.admin);
  if (admins.length === 1) assert.match((await a.req('/api/me/delete', { password: 'lantern-gm' })).data.error, /only admin/);
  await a.req('/api/admin/settings', { openSignup: false });
});

test('ACCOUNTS=1: rolls count towards dice stats and achievements, and profiles show them', async () => {
  const gm = browser('198.51.100.61');
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  const s = gm.socket();
  try {
    const got = new Promise((r) => s.on('plus:achievement', r));
    assert.ok((await emit(s, 'join', { room: 'thaw' })).ok);
    const r = await emit(s, 'roll:digital', { expr: '1d20', label: 'Test' });
    assert.ok(r.ok, r.error);
    const list = await got;
    assert.ok(list.some((a) => a.id === 'first-roll'), 'First roll, straight away at the table');
  } finally { s.close(); }
  const p = (await gm.req('/api/people/Flick')).data;
  assert.equal(p.name, 'Flick');
  assert.ok(p.stats.rolls >= 1 && p.stats.d20 >= 1);
  assert.ok(p.achievements.find((a) => a.id === 'first-roll').earned);
  assert.equal(p.you, true);
  assert.equal((await gm.req('/api/people/Nobody')).status, 404);
  // a title: only one you've earned
  assert.equal((await gm.req('/api/me/title', { id: 'maestro' })).status, 400);
  assert.equal((await gm.req('/api/me/title', { id: 'first-roll' })).status, 200);
  assert.equal((await gm.req('/api/people/Flick')).data.title.id, 'first-roll');
  assert.ok((await gm.req('/api/me/notifications')).data.items.some((i) => i.kind === 'achievement'));
});

test('ACCOUNTS=1: the forum — server boards for everyone, game boards for players, mentions in notifications', async () => {
  const gm = browser('198.51.100.71'), out = browser('198.51.100.72');
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  await gm.req('/api/admin/settings', { openSignup: true });
  assert.equal((await out.req('/api/auth/register', { name: 'Outsider', password: 'outsider-pw', remember: false })).status, 200);
  const boards = (await gm.req('/api/forum')).data;
  assert.ok(boards.server.some((b) => b.id === 'general'));
  assert.ok(boards.systems.some((b) => b.id === 'sys:coc7'));
  assert.ok(boards.games.some((b) => b.id === 'game:thaw'), 'Flick sees his game’s board');
  assert.ok(!(await out.req('/api/forum')).data.games.length, 'the outsider has no game boards');
  // the game's board is for its players only
  assert.equal((await out.req('/api/forum/b/game%3Athaw')).status, 404);
  assert.equal((await out.req('/api/forum/b/game%3Athaw', { title: 'Hi', text: 'Let me in' })).status, 404);
  const t = (await gm.req('/api/forum/b/game%3Athaw', { title: 'Next session', text: 'Bring snacks' })).data.thread;
  assert.ok(t);
  assert.equal((await out.req(`/api/forum/t/${t}`)).status, 404);
  // a server board: anyone can post, and @mentions reach people
  const g = (await out.req('/api/forum/b/general', { title: 'Hello', text: 'New here, hi @Flick' })).data.thread;
  const n = (await gm.req('/api/me/notifications')).data;
  assert.ok(n.items.some((i) => i.kind === 'mention' && i.thread === g && i.by === 'Outsider'));
  // only your own posts, unless you're an admin
  const th = (await gm.req(`/api/forum/t/${g}`)).data;
  assert.equal((await gm.req(`/api/forum/t/${g}/${th.posts[0].id}/edit`, { text: 'nope' })).status, 403);
  assert.equal(th.mod, true, 'admins moderate');
  assert.equal((await out.req(`/api/forum/t/${g}/settings`, { pinned: true })).status, 403);
  assert.equal((await gm.req(`/api/forum/t/${g}/${th.posts[0].id}/delete`, {})).data.removed, 'thread');
  await gm.req('/api/admin/settings', { openSignup: false });
});

test('ACCOUNTS=1: ending a session — votes, kudos onto profiles, awards into the campaign log', async () => {
  const gm = browser('198.51.100.81'), pl = browser('198.51.100.82');
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  await gm.req('/api/admin/settings', { openSignup: true });
  assert.equal((await pl.req('/api/auth/register', { name: 'Wrapper', password: 'wrapper-pw', remember: false })).status, 200);
  assert.equal((await gm.req('/api/games/thaw/members', { name: 'Wrapper', role: 'player' })).status, 200);
  const gs = gm.socket(), ps = pl.socket();
  try {
    assert.ok((await emit(gs, 'join', { room: 'thaw' })).ok);
    assert.ok((await emit(ps, 'join', { room: 'thaw' })).ok);
    assert.match((await emit(ps, 'plus:wrapup:start', {})).error, /Only the GM/);
    const opened = new Promise((r) => ps.once('plus:wrapup', r));
    const started = await emit(gs, 'plus:wrapup:start', {});
    assert.ok(started.ok, started.error);
    const w = await opened;
    assert.deepEqual(w.players.sort(), ['Flick', 'Wrapper']);
    const result = new Promise((r) => gs.once('plus:wrapup:result', r));
    assert.ok((await emit(ps, 'plus:wrapup:vote', { id: w.id, kudos: { to: 'Flick', tag: 'Great ideas' }, mvp: 'Flick', moment: 'The lighthouse' })).ok);
    assert.ok((await emit(gs, 'plus:wrapup:vote', { id: w.id, kudos: { to: 'Wrapper', tag: 'Brave choice' }, mvp: 'Wrapper' })).ok);
    const r = await result;
    assert.deepEqual(r.mvp, ['Flick', 'Wrapper'], 'one vote each: they share it');
    assert.equal(r.kudos.length, 2);
    // into the campaign log
    const page = await new Promise((res) => { gs.once('page', res); gs.emit('page:update', { lookingForPlayers: false }, () => {}); });
    assert.ok(page.log.some((e) => /Session awards/.test(e.title) && /The lighthouse/.test(e.text)));
  } finally { gs.close(); ps.close(); }
  const prof = (await gm.req('/api/people/Wrapper')).data;
  assert.deepEqual(prof.kudos, [{ tag: 'Brave choice', n: 1 }]);
  assert.equal(prof.mvp, 1);
  assert.ok(prof.achievements.find((a) => a.id === 'mvp').earned);
  await gm.req('/api/admin/settings', { openSignup: false });
});

test('ACCOUNTS=1: the Hall of Heroes — a death, an anonymous vote, the Hall for everyone, tributes from the game', async () => {
  const gm = browser('198.51.100.85'), pl = browser('198.51.100.86'), out = browser('198.51.100.87');
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  assert.equal((await pl.req('/api/auth/login', { name: 'Wrapper', password: 'wrapper-pw' })).status, 200);
  await gm.req('/api/admin/settings', { openSignup: true });
  assert.equal((await out.req('/api/auth/register', { name: 'Mourner', password: 'mourner-pw', remember: false })).status, 200);
  await gm.req('/api/admin/settings', { openSignup: false });
  const gs = gm.socket(), ps = pl.socket();
  let arthur, lydia;
  try {
    assert.ok((await emit(gs, 'join', { room: 'thaw' })).ok);
    assert.ok((await emit(ps, 'join', { room: 'thaw' })).ok);
    const s1 = (await emit(ps, 'sheet:create', { system: 'coc7', data: { name: 'Arthur Blackwood', occupation: 'Antiquarian' } })).id;
    const s2 = (await emit(ps, 'sheet:create', { system: 'coc7', data: { name: 'Lydia Hale' } })).id;
    assert.match((await emit(ps, 'hall:fall', { sheetId: s1 })).error, /Only the GM/);
    const chat = new Promise((r) => ps.on('chat', (m) => m.from === 'Hall of Heroes' && r(m)));
    const f1 = await emit(gs, 'hall:fall', { sheetId: s1, epitaph: 'He opened the door so nobody else had to.', remembered: 'Sacrificing himself beneath the abbey.', years: '1924–1927' });
    assert.ok(f1.ok, f1.error);
    assert.match((await chat).text, /Arthur Blackwood has fallen/);
    assert.ok((await emit(gs, 'hall:fall', { sheetId: s2, announce: false })).ok);
    assert.match((await emit(gs, 'hall:fall', { sheetId: s1 })).error, /already/);
    const list = await emit(ps, 'hall:list', {});
    assert.equal(list.entries.length, 2);
    assert.ok(list.look in list.looks);
    assert.match((await emit(ps, 'hall:look', { look: 'book' })).error, /Only the GM/);
    assert.equal((await emit(gs, 'hall:look', { look: 'book' })).look, 'book');
    arthur = list.entries.find((e) => e.name === 'Arthur Blackwood');
    lydia = list.entries.find((e) => e.name === 'Lydia Hale');
    assert.equal(arthur.player, 'Wrapper');
    assert.match(arthur.facts.subtitle, /Antiquarian/);
    // End session opens the memorial vote too
    const opened = new Promise((r) => ps.once('plus:hall:vote', r));
    assert.ok((await emit(gs, 'plus:wrapup:start', {})).ok);
    const v = await opened;
    assert.equal(v.entries.length, 2);
    assert.match((await emit(ps, 'hall:vote:cast', { id: v.id, choices: {} })).ok ? '' : 'x', /^$/);
    assert.match((await emit(ps, 'hall:vote:cast', { id: v.id, choices: {} })).error, /already voted/);
    const result = new Promise((r) => gs.once('plus:hall:result', r));
    assert.ok((await emit(gs, 'hall:vote:cast', { id: v.id, choices: { [arthur.id]: 'yes', [lydia.id]: 'no' } })).ok);
    const r = await result;
    assert.equal(r.entries.find((e) => e.id === arthur.id).status, 'inducted', 'one yes, one abstain: a majority of votes cast');
    assert.equal(r.entries.find((e) => e.id === lydia.id).status, 'notInducted');
    assert.ok((await emit(gs, 'plus:wrapup:finish', {})).ok);
    const page = await new Promise((res) => { gs.once('page', res); gs.emit('page:update', { lookingForPlayers: false }, () => {}); });
    assert.ok(page.log.some((e) => /In memoriam/.test(e.title) && /Arthur Blackwood/.test(e.text)));
  } finally { gs.close(); ps.close(); }
  // the Hall: inducted characters for anyone signed in; the archive for the game's people only
  const outHall = (await out.req('/api/hall')).data;
  assert.ok(outHall.inducted.some((e) => e.id === arthur.id));
  assert.ok(!outHall.archive.length, 'outsiders don’t see the Fallen archive');
  assert.equal((await out.req(`/api/hall/${lydia.id}`)).status, 404);
  const plHall = (await pl.req('/api/hall')).data;
  assert.ok(plHall.archive.some((e) => e.id === lydia.id));
  assert.equal((await out.req(`/api/hall/${arthur.id}/tribute`, { text: 'Never met him' })).status, 403);
  const tr = await gm.req(`/api/hall/${arthur.id}/tribute`, { kind: 'quote', text: 'Terrible at Latin. Remarkably good at dying.' });
  assert.equal(tr.status, 200);
  const detail = (await out.req(`/api/hall/${arthur.id}`)).data;
  assert.equal(detail.entry.tributes[0].by, 'Flick');
  assert.equal(detail.entry.voteLine, 'Inducted (1 to 0)');
  assert.equal(detail.canTribute, false);
  assert.equal((await pl.req(`/api/hall/${arthur.id}/tribute/${tr.data.tribute.id}/delete`, {})).status, 400, 'not your tribute');
  const notes = (await pl.req('/api/me/notifications')).data.items;
  assert.ok(notes.some((i) => i.kind === 'hall' && i.entry === arthur.id && i.mine));
  assert.ok(notes.some((i) => i.kind === 'tribute' && i.by === 'Flick'));
  const prof = (await out.req('/api/people/Wrapper')).data;
  assert.ok(prof.hall.some((e) => e.name === 'Arthur Blackwood'));
  assert.ok(prof.achievements.find((a) => a.id === 'remembered').earned);
});

test('ACCOUNTS=1: the Hall of Infamy — a villain defeated, the vote, Returned!, defeated again, grudges', async () => {
  const gm = browser('198.51.100.88'), pl = browser('198.51.100.89'), out = browser('198.51.100.90');
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  assert.equal((await pl.req('/api/auth/login', { name: 'Wrapper', password: 'wrapper-pw' })).status, 200);
  assert.equal((await out.req('/api/auth/login', { name: 'Mourner', password: 'mourner-pw' })).status, 200);
  const gs = gm.socket(), ps = pl.socket();
  let mora;
  try {
    assert.ok((await emit(gs, 'join', { room: 'thaw' })).ok);
    assert.ok((await emit(ps, 'join', { room: 'thaw' })).ok);
    const sid = (await emit(gs, 'sheet:create', { system: 'traveller', data: { name: 'Captain Mora Vex' } })).id;
    assert.match((await emit(ps, 'infamy:defeat', { sheetId: sid })).error, /Only the GM/);
    const chat = new Promise((r) => ps.on('chat', (m) => m.from === 'Hall of Infamy' && /defeated/.test(m.text) && r(m)));
    const d1 = await emit(gs, 'infamy:defeat', { sheetId: sid, fate: 'Spaced from her own airlock', foe: 'Wrapper', epitaph: 'You’ll never find the cargo.' });
    assert.ok(d1.ok, d1.error);
    assert.match((await chat).text, /Captain Mora Vex has been defeated: Spaced from her own airlock, by Wrapper/);
    assert.match((await emit(gs, 'infamy:defeat', { sheetId: sid })).error, /already/);
    const list = await emit(ps, 'infamy:list', {});
    assert.equal(list.entries.length, 1);
    mora = list.entries[0];
    assert.ok(list.look in list.looks);
    assert.equal(mora.voteLine, 'Waiting for the table’s vote');
    // heroes aren't touched: she isn't in the Fallen archive
    assert.ok(!(await emit(ps, 'hall:list', {})).entries.some((e) => e.name === 'Captain Mora Vex'));
    const opened = new Promise((r) => ps.once('plus:infamy:vote', r));
    assert.ok((await emit(gs, 'infamy:vote:start', {})).ok);
    const v = await opened;
    assert.equal(v.entries[0].fate, 'Spaced from her own airlock');
    const result = new Promise((r) => gs.once('plus:infamy:result', r));
    assert.ok((await emit(ps, 'infamy:vote:cast', { id: v.id, choices: { [mora.id]: 'yes' } })).ok);
    assert.ok((await emit(gs, 'infamy:vote:cast', { id: v.id, choices: { [mora.id]: 'yes' } })).ok);
    assert.equal((await result).entries[0].status, 'inducted');
    // she comes back, and is beaten again: the same entry, still in the Hall
    assert.match((await emit(ps, 'infamy:returned', { id: mora.id })).error, /Only the GM/);
    assert.ok((await emit(gs, 'infamy:returned', { id: mora.id, note: 'A clone in the vault', announce: false })).ok);
    assert.equal((await emit(gs, 'infamy:list', {})).entries[0].returned.note, 'A clone in the vault');
    const d2 = await emit(gs, 'infamy:defeat', { sheetId: sid, fate: 'Shot down over Regina', announce: false });
    assert.ok(d2.again);
    const again = (await emit(gs, 'infamy:list', {})).entries[0];
    assert.equal(again.defeats, 2);
    assert.equal(again.returned, null);
    assert.equal(again.status, 'inducted');
  } finally { gs.close(); ps.close(); }
  const outHall = (await out.req('/api/infamy')).data;
  assert.ok(outHall.inducted.some((e) => e.id === mora.id && e.villain));
  assert.ok(!(await out.req('/api/hall')).data.inducted.some((e) => e.name === 'Captain Mora Vex'));
  assert.equal((await out.req(`/api/infamy/${mora.id}/tribute`, { text: 'Never met her' })).status, 403);
  const g = await pl.req(`/api/infamy/${mora.id}/tribute`, { kind: 'grudge', text: 'She sold my ship for scrap.' });
  assert.equal(g.status, 200);
  assert.equal(g.data.tribute.kind, 'grudge');
  const detail = (await out.req(`/api/infamy/${mora.id}`)).data;
  assert.equal(detail.entry.voteLine, 'Infamous, by unanimous vote');
  assert.equal(detail.kinds.grudge, 'Grudge');
  const notes = (await gm.req('/api/me/notifications')).data.items;
  assert.ok(notes.some((i) => i.kind === 'infamy' && i.entry === mora.id));
});

test('ACCOUNTS=1: date polls set the next session; events become games with everyone in them', async () => {
  const gm = browser('198.51.100.91'), pl = browser('198.51.100.92');
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  assert.equal((await pl.req('/api/auth/login', { name: 'Wrapper', password: 'wrapper-pw' })).status, 200);
  const soon = (d) => new Date(Date.now() + d * 86400e3).toISOString();
  // a poll in thaw (Wrapper is a player there)
  assert.equal((await pl.req('/api/games/thaw/poll', { dates: [soon(3), soon(4)] })).status, 403, 'only the GM offers dates');
  const p = (await gm.req('/api/games/thaw/poll', { dates: [soon(3), soon(4)], note: 'Session 2' })).data.poll;
  assert.equal(p.options.length, 2);
  assert.ok((await pl.req('/api/me/notifications')).data.items.some((i) => i.kind === 'poll' && i.room === 'thaw'), 'players are asked');
  assert.ok((await pl.req('/api/me/games')).data.games.find((g) => g.room === 'thaw').poll, 'and see it on their card');
  await pl.req('/api/games/thaw/poll/answer', { answers: { [p.options[1].id]: 'yes', [p.options[0].id]: 'no' } });
  const best = (await gm.req('/api/games/thaw/poll')).data.poll.scores[0];
  assert.equal(best.id, p.options[1].id);
  const chosen = (await gm.req('/api/games/thaw/poll/choose', { option: best.id })).data;
  assert.equal(chosen.nextSession, p.options[1].at);
  assert.equal((await gm.req('/api/me/games')).data.games.find((g) => g.room === 'thaw').nextSession, p.options[1].at, 'it’s the next session now');
  // an event: Wrapper takes a seat, Flick makes it a game
  const ev = (await gm.req('/api/events', { title: 'Spooky one-shot', at: soon(9), seats: 3, ruleset: 'coc7' })).data.event;
  assert.equal((await pl.req(`/api/events/${ev.id}/signup`, {})).data.event.seat, 'seat');
  assert.equal((await pl.req(`/api/events/${ev.id}/game`, {})).status, 403);
  const room = (await gm.req(`/api/events/${ev.id}/game`, {})).data.room;
  assert.equal(room, 'spooky-one-shot');
  const g = (await pl.req('/api/me/games')).data.games.find((x) => x.room === room);
  assert.equal(g.role, 'player', 'everyone with a seat is in the game');
  assert.equal(g.nextSession, ev.at);
  assert.ok((await pl.req('/api/me/notifications')).data.items.some((i) => i.kind === 'event' && i.event === ev.id));
});

test('ACCOUNTS=1: following someone — their profile, a notification for them, and their new events for you', async () => {
  const a = browser('198.51.100.93'), b = browser('198.51.100.94');
  assert.equal((await a.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  assert.equal((await b.req('/api/auth/login', { name: 'Wrapper', password: 'wrapper-pw' })).status, 200);
  assert.equal((await b.req('/api/people/Wrapper/follow', {})).status, 400, "you can't follow yourself");
  assert.equal((await b.req('/api/people/Nobody/follow', {})).status, 400);
  const f = (await b.req('/api/people/Flick/follow', {})).data;
  assert.deepEqual(f, { following: true, followers: 1 });
  const prof = (await b.req('/api/people/Flick')).data;
  assert.equal(prof.youFollow, true);
  assert.equal(prof.followers, 1);
  assert.deepEqual(Object.keys(prof.streak).sort(), ['best', 'current', 'thisWeek']);
  assert.equal((await b.req('/api/people/Wrapper')).data.following, 1);
  assert.ok((await a.req('/api/me/notifications')).data.items.some((i) => i.kind === 'follower' && i.by === 'Wrapper'), 'Flick hears about the new follower');
  const ev = (await a.req('/api/events', { title: 'Follow-up night', at: new Date(Date.now() + 20 * 86400e3).toISOString(), seats: 4 })).data.event;
  const n = (await b.req('/api/me/notifications')).data.items.find((i) => i.kind === 'following' && i.event === ev.id);
  assert.equal(n?.what, 'event', 'followers hear about new events');
  assert.equal((await b.req('/api/people/Flick/follow', { on: false })).data.followers, 0);
  assert.ok(!(await b.req('/api/me/notifications')).data.items.some((i) => i.kind === 'following'), 'and stop hearing when they unfollow');
  assert.ok('streak' in (await a.req('/api/me/games')).data);
});

test('ACCOUNTS=1: the designers on your account — your dice everywhere, sets and tokens, locked materials refused', async () => {
  const a = browser('198.51.100.95');
  assert.equal((await a.req('/api/auth/login', { name: 'Wrapper', password: 'wrapper-pw' })).status, 200);
  const d0 = (await a.req('/api/me/designs')).data;
  assert.equal(d0.dice, null);
  assert.ok(d0.locked.void, 'what you still have to earn');
  assert.match((await a.req('/api/me/dice', { style: { body: '#000000', finish: 'pearl', overlay: 'void' } })).data.error, /Void isn't unlocked yet/);
  assert.equal((await a.req('/api/me/dice', { style: { body: '#3355aa', finish: 'pearl' } })).data.style.finish, 'pearl');
  assert.equal((await a.req('/api/me/dice-sets', { sets: [{ id: 'every123', name: 'Everyday', style: { body: '#3355aa' } }] })).data.sets.length, 1);
  const pic = '/uploads/0123456789abcdef0123.png';
  assert.equal((await a.req('/api/me/tokens', { tokens: [{ id: 'tok12345', name: 'Me', image: pic, design: { rim: 'metal' } }, { id: 'bad', image: 'x' }] })).data.tokens.length, 1);
  const d1 = (await a.req('/api/me/designs')).data;
  assert.deepEqual([d1.dice.finish, d1.sets[0].name, d1.tokens[0].name], ['pearl', 'Everyday', 'Me']);
  // at a table where you haven't picked dice, they're your account's
  const s = a.socket();
  try {
    const style = new Promise((r) => s.once('dice:style', r));
    assert.ok((await emit(s, 'join', { room: 'thaw' })).ok);
    assert.equal((await style)?.finish, 'pearl');
    assert.equal((await emit(s, 'tokens:get', {})).tokens[0].name, 'Me', 'and your tokens are at the table too');
  } finally { s.close(); }
});

test('ACCOUNTS=1: character cards — one on your profile and your join requests, one kept with a vault character', async () => {
  const a = browser('198.51.100.96');
  assert.equal((await a.req('/api/auth/login', { name: 'Wrapper', password: 'wrapper-pw' })).status, 200);
  const s = a.socket();
  let vid;
  try {
    assert.ok((await emit(s, 'join', { room: 'thaw' })).ok);
    const sheet = (await emit(s, 'sheet:create', { system: 'coc7', data: { name: 'Harvey Walters', occupation: 'Journalist' } })).id;
    vid = (await emit(s, 'vault:save', { id: sheet })).id;
  } finally { s.close(); }
  const full = (await a.req('/api/vault/full')).data;
  assert.equal(full.characters.find((c) => c.id === vid).data.occupation, 'Journalist', 'the designer gets the whole sheet');
  const image = '/uploads/00112233445566778899.png';
  assert.equal((await a.req('/api/me/card', { image, design: {} })).status, 400, "a picture that isn't on the server");
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'uploads', '00112233445566778899.png'), Buffer.from('89504e470d0a1a0a', 'hex'));
  const card = (await a.req('/api/me/card', { image, design: { theme: 'altar', layout: 'nope', tagline: 'Hi' }, character: vid })).data.card;
  assert.deepEqual([card.name, card.system, card.design.theme, card.design.layout], ['Harvey Walters', 'coc7', 'altar', 'classic']);
  assert.ok((await a.req(`/api/vault/${vid}/card`, { image, design: { theme: 'altar' } })).data.ok);
  assert.equal((await a.req('/api/vault')).data.characters.find((c) => c.id === vid).card, image, 'the vault shows the card');
  assert.equal((await a.req('/api/vault/nope/card', { image, design: {} })).status, 400);
  const other = browser('198.51.100.97');
  assert.equal((await other.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  assert.deepEqual((await other.req('/api/people/Wrapper')).data.card, { image, name: 'Harvey Walters', system: 'coc7' }, 'others see it on the profile');
  assert.equal((await a.req('/api/me/card', { clear: true })).data.card, null);
  assert.equal((await other.req('/api/people/Wrapper')).data.card, null);
});

test('ACCOUNTS=1: game plugins in the marketplace — publish from a table, turn on in another game, download', async () => {
  const a = browser('198.51.100.98');
  assert.equal((await a.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  assert.equal((await a.req('/api/games', { room: 'plugged-two' })).status, 200);
  const s = a.socket();
  let key;
  try {
    const j = await emit(s, 'join', { room: 'thaw' });
    const zip = await (await fetch(`${URL}/api/plugins/example.zip`)).arrayBuffer();
    const fd = new FormData();
    fd.append('file', new Blob([zip], { type: 'application/zip' }), 'hearth.zip');
    key = (await (await fetch(`${URL}/api/plugins`, { method: 'POST', body: fd, headers: { 'x-upload-token': j.uploadToken } })).json()).key;
  } finally { s.close(); }
  assert.match((await a.req('/api/plugins/publish', { key, visibility: 'public' })).data.error, /yours to share/);
  const m = (await a.req('/api/plugins/publish', { key, visibility: 'public', shareOk: true })).data.module;
  assert.deepEqual([m.kind, m.title, m.plugin.id, m.plugin.has.system], ['plugin', 'Hearth & Hazard', 'hearth', true]);
  assert.equal((await a.req('/api/plugins/publish', { key, visibility: 'public', shareOk: true })).data.module.version, 2, 'publishing again is a new version');
  assert.ok((await a.req('/api/modules/' + m.id + '/use')).data.games.some((g) => g.room === 'plugged-two'));
  const used = (await a.req(`/api/modules/${m.id}/use`, { room: 'plugged-two' })).data;
  assert.equal(used.key, key);
  assert.match(used.ruleset, /^p:/);
  assert.match((await a.req(`/api/modules/${m.id}/use`, { room: 'nope' })).data.error, /games you run/);
  const dl = await a.req(`/api/modules/${m.id}/export`);
  assert.equal(dl.status, 200);
  // someone else can't take the id
  const b = browser('198.51.100.99');
  assert.equal((await b.req('/api/auth/login', { name: 'Wrapper', password: 'wrapper-pw' })).status, 200);
  assert.ok((await b.req('/api/plugins/publish', { key, visibility: 'private' })).data.error);
});

test('ACCOUNTS=1: Connect templates in the marketplace — published without keys or addresses, added to another game', async () => {
  const a = browser('198.51.100.88');
  assert.equal((await a.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  assert.equal((await a.req('/api/games', { room: 'wired-two' })).status, 200);
  const s = a.socket();
  let bundle;
  try {
    await emit(s, 'join', { room: 'thaw' });
    const c = await emit(s, 'connect:connection:save', { connection: { kind: 'ha', name: 'My house', url: 'https://myhouse.example.com' }, secret: 'house-token' });
    assert.ok(c.ok, c.error);
    assert.ok((await emit(s, 'connect:request:save', { request: { name: 'Crit lights', connection: c.id, path: '/api/services/light/turn_on', body: '{ "entity_id": "light.x" }', on: [{ type: 'roll', field: 'roll.crit', op: 'yes' }] } })).ok);
    bundle = (await emit(s, 'connect:export', {})).bundle;
  } finally { s.close(); }
  assert.match((await a.req('/api/connect-templates/publish', { bundle, title: 'Crit lights', visibility: 'public' })).data.error, /yours to share/);
  const m = (await a.req('/api/connect-templates/publish', { bundle, title: 'Crit lights', visibility: 'public', shareOk: true })).data.module;
  assert.deepEqual([m.kind, m.title, m.connect.requests], ['connect', 'Crit lights', 1]);
  const file = await a.req(`/api/modules/${m.id}/export`);
  assert.equal(file.status, 200);
  const text = JSON.stringify(file.data);
  assert.ok(!text.includes('house-token') && !text.includes('myhouse'), 'no keys, and the address was left out');
  assert.equal((await a.req('/api/connect-templates/publish', { bundle, title: 'Crit lights', visibility: 'public', shareOk: true })).data.module.version, 2);
  const used = (await a.req(`/api/modules/${m.id}/use`, { room: 'wired-two' })).data;
  assert.deepEqual(used.needKeys, ['My house']);
  const s2 = a.socket();
  try {
    await emit(s2, 'join', { room: 'wired-two' });
    const got = await emit(s2, 'connect:get', {});
    assert.equal(got.requests[0].name, 'Crit lights');
    assert.equal(got.connections[0].url, 'http://homeassistant.local:8123');
    assert.equal(got.connections[0].hasSecret, false);
  } finally { s2.close(); }
});

test('ACCOUNTS=1: a game’s campaign page from Your games, the table display without a login, deleting a game', async () => {
  const gm = browser('10.9.0.1'), pl = browser('10.9.0.2'), tvb = browser('10.9.0.3');
  assert.equal((await gm.req('/api/auth/login', { name: 'Flick', password: 'lantern-gm' })).status, 200);
  assert.equal((await gm.req('/api/games', { room: 'hallow' })).data.room, 'hallow');
  const inv = (await gm.req('/api/games/hallow/invites', { role: 'player' })).data;
  assert.equal((await pl.req('/api/auth/register', { invite: inv.code, name: 'Wren', password: 'wren-pass-1' })).status, 200);
  const gs = gm.socket(), ps = pl.socket(), tv = tvb.socket();
  try {
    await emit(gs, 'join', { room: 'hallow' });
    await emit(ps, 'join', { room: 'hallow' });
    for (let i = 0; i < 5; i++) await emit(ps, 'chat:send', { text: `Wren says something long enough to remember, number ${i}` });
    const { day } = await emit(gs, 'recap:days', {});
    assert.ok((await emit(gs, 'recap:save', { day, text: 'Previously: the hallway.', publish: true })).ok);
    await new Promise((r) => setTimeout(r, 100));
    // the page, from Your games
    const pg = await pl.req('/api/games/hallow/page');
    assert.equal(pg.data.page.recap.text, 'Previously: the hallway.');
    assert.equal((await tvb.req('/api/games/hallow/page')).status, 401);
    // the table display joins with its key, no login needed
    const { path: link } = await emit(gs, 'display:link', {});
    const key = new globalThis.URL(link, 'http://x').searchParams.get('display');
    assert.ok((await emit(tv, 'join', { room: 'hallow', display: key })).display);
    // its page opens without a login, and the pass it gets lets its pictures load (a stranger's fetch doesn't)
    const tvPage = await fetch(`${URL}${link}`, { redirect: 'manual' });
    assert.equal(tvPage.status, 200);
    const pass = tvPage.headers.get('set-cookie').split(';')[0];
    assert.match(pass, /^lantern_display=/);
    assert.equal((await fetch(`${URL}/uploads/none.jpg`)).status, 401);
    assert.equal((await fetch(`${URL}/uploads/none.jpg`, { headers: { cookie: pass } })).status, 404);
    assert.equal((await fetch(`${URL}/uploads/none.jpg`, { headers: { cookie: 'lantern_display=hallow%3Awrong' } })).status, 401);
    // deleting: GMs only, with the name typed
    assert.equal((await pl.req('/api/games/hallow/delete', { confirm: 'hallow' })).status, 403);
    assert.equal((await gm.req('/api/games/hallow/delete', { confirm: 'nope' })).status, 400);
    assert.match((await emit(gs, 'room:delete', { confirm: 'hallow' })).error, /Your games/);
    const r = await gm.req('/api/games/hallow/delete', { confirm: 'hallow' });
    assert.equal(r.status, 200);
    assert.ok(!(await pl.req('/api/me/games')).data.games.some((g) => g.room === 'hallow'));
    assert.equal((await gm.req('/api/games/hallow/page')).status === 200 && !(await gm.req('/api/me/games')).data.games.some((g) => g.room === 'hallow'), true);
  } finally { gs.close(); ps.close(); tv.close(); }
});
