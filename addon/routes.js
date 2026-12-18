// Lantern Plus: the HTTP side. Logins, Your games, invites, people, the server edition's admin page,
// bringing campaigns in, and the community features (marketplace, library, character vault, looking for group).
// Mounted by the add-on's setup() with the core's helpers (see core/server.js, the `core` object).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readCookie, sessionCookie, NOTE_KINDS } from './accounts.js';
import { moduleSnapshot, gameFromModule, EXPORT_LIMIT, LANTERN_MIME } from './community.js';
import { backupNow, listBackups, checkForUpdate, downloadUpdate, importCampaignsZip } from './serveredition.js';
import { LADDER } from './diceunlocks.js';
import { ACHIEVEMENTS } from './achievements.js';
import { SERVER_BOARDS, REACTIONS, gameBoard, isGameBoard } from './forum.js';
import { pollScores } from './schedule.js';
import { streakOf } from './seasons.js';
import { EVENTS as SP_EVENTS } from './serverplugins.js';
import { storageCounter } from './storage.js';
import { voteLine, LOOKS, TRIBUTE_KINDS } from './hall.js';
import { infamyLine, INFAMY_LOOKS, GRUDGE_KINDS } from './infamy.js';

const HERE_R = path.dirname(fileURLToPath(import.meta.url));
// the core's dice and token designs (shared/), next to its server.js: app/ in a package, core/ in this repo
const coreShared = (f) => [path.join(HERE_R, '..', '..', 'shared', f), path.join(HERE_R, '..', 'core', 'shared', f)].find((x) => fs.existsSync(x));
const DS = await import(pathToFileURL(coreShared('dicestyle.js')).href);
const TS = await import(pathToFileURL(coreShared('tokenstyle.js')).href);
const TH = await import(pathToFileURL(coreShared('themes.js')).href);
const CARDS = await import(pathToFileURL(coreShared('cards.js')).href);
const SET = await import(pathToFileURL(coreShared('settings.js')).href);
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

export function mountRoutes(core, plus) {
  const {
    app, express, multer, log, VERSION, DATA_DIR, UPLOAD_DIR, ROOMS_DIR, GM_PASSWORD, RULESETS,
    rooms, getRoom, save, persisted, normalPage, sendPage, pageFor, sendLibraryAll, listCampaigns, slugOf, okRoomId, str, safeEqual,
  } = core;
  const { accounts, modules, vault, lfg, forum, schedule, quickTunnel, opts, PLUS_VERSION, announceDice = () => {}, progressOf, achievementsOf, announceAchievements = () => {}, gamesOf, serverPlugins, tell = () => {}, hall, hallLook = () => 'plain', infamy, infamyLook = () => 'plain' } = plus;
  const library = new Proxy({}, { get: (t, k) => { const l = core.library; const v = l[k]; return typeof v === 'function' ? v.bind(l) : v; } });
  const authJson = express.json({ limit: '64kb' });
  // JSON only: a page on another site can't post JSON here with the cookie attached
  const jsonOnly = (req, res, next) => (req.is('application/json') ? next() : res.status(415).json({ error: 'Send JSON' }));
  const body = [jsonOnly, authJson];
  // who's asking: behind a Cloudflare tunnel every request arrives from this machine, so the visitor's own
  // address comes in a header, but only trust that header from this machine (anyone else could make it up)
  const LOCAL = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
  const ipOf = (req) => {
    const direct = req.socket.remoteAddress || '';
    if (!LOCAL.has(direct)) return direct;
    return req.get('cf-connecting-ip') || String(req.get('x-forwarded-for') || '').split(',')[0].trim() || direct;
  };
  const secure = (req) => req.secure || req.get('x-forwarded-proto') === 'https';
  const userOf = (req) => accounts.sessionUser(readCookie(req.get('cookie')));
  const signedIn = (req, res, next) => {
    const u = userOf(req);
    if (!u) return res.status(401).json({ error: 'Log in first' });
    req.user = u;
    next();
  };
  const adminOnly = [signedIn, (req, res, next) => (req.user.admin ? next() : res.status(403).json({ error: 'Admins only' }))];
  const manager = [signedIn, (req, res, next) => (accounts.canManage(req.user.name, req.params.room) ? next() : res.status(403).json({ error: "Only this game's GM can do that" }))];
  const startSession = (req, res, user, remember) => {
    const { token, maxAge } = accounts.startSession(user.name, remember);
    res.set('Set-Cookie', sessionCookie(token, { maxAge: remember ? maxAge : undefined, secure: secure(req) }));
  };
  const fail400 = (res, e) => res.status(400).json({ error: e.message || String(e) });

  // slow down password guessing: 10 misses per address or per name, then a 10-minute wait
  const misses = new Map();
  const LIMIT = 10, WAIT = 10 * 60 * 1000;
  const blocked = (keys) => keys.some((k) => { const m = misses.get(k); return m && m.n >= LIMIT && m.until > Date.now(); });
  const missed = (keys) => {
    for (const k of keys) {
      const m = misses.get(k);
      const fresh = !m || m.until < Date.now();
      misses.set(k, { n: fresh ? 1 : m.n + 1, until: Date.now() + WAIT });
    }
    if (misses.size > 5000) misses.clear();
  };

  // what the "My games" page shows for one game
  function gameSummary(id, user) {
    const role = user.games[id];
    const live = rooms.get(id);
    let d = live;
    const file = path.join(ROOMS_DIR, `${id}.json`);
    if (!d) { try { d = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { d = null; } }
    let played = 0;
    try { played = fs.statSync(file).mtimeMs; } catch { /* not saved yet */ }
    const sheets = Array.isArray(d?.sheets) ? d.sheets : [];
    const scenes = Array.isArray(d?.scenes) ? d.scenes : [];
    const active = scenes.find((x) => x.id === d?.activeScene) || scenes[0];
    return {
      room: id, role, started: !!d, ruleset: d?.settings?.ruleset || '', scene: active?.name || '',
      module: modules?.fromRoom(id) ? { id: modules.fromRoom(id).id, version: modules.fromRoom(id).version, visibility: modules.fromRoom(id).visibility, withdrawn: !!modules.fromRoom(id).withdrawn } : null,
      lfg: lfg?.get(id)?.open ? lfg.requestsFor(id).filter((r) => r.status === 'pending').length : null,
      played, sessions: new Set(Object.values(d?.played || {}).flatMap((x) => x.days || [])).size,
      online: live ? new Set([...live.sockets].map((s) => s.data?.name)).size : 0,
      thumb: fs.existsSync(path.join(ROOMS_DIR, `${id}.thumb.jpg`)),
      characters: sheets.filter((s) => s.owner === user.name).map((s) => ({ id: s.id, name: str(s.data?.name, 60) || 'Unnamed', system: s.system || '' })),
      totalSheets: role === 'gm' ? sheets.length : undefined,
      // from the campaign page
      title: normalPage(d?.page).title, nextSession: normalPage(d?.page).nextSession,
      poll: (() => { const p = schedule.poll(id); return p && !p.closed ? { answered: !!p.answers[user.name], options: p.options.length } : null; })(),
      blurb: normalPage(d?.page).description.replace(/[*_#>`\[\]]/g, '').split(/\n{2,}/)[0].slice(0, 220),
      lastWriteup: normalPage(d?.page).log.at(-1)?.title || '',
    };
  }

  // pages: the table needs a login; the front page is "My games"
  // The table display (a TV) has no login: its link's key is its pass, kept in a cookie so its pictures load too.
  const DISPLAY_COOKIE = 'lantern_display';
  const displayOk = (roomId, key) => {
    if (!roomId || !key || !okRoomId(roomId) || (!rooms.has(roomId) && !fs.existsSync(path.join(ROOMS_DIR, `${roomId}.json`)))) return false;
    const r = getRoom(roomId);
    return !!r.displayKey && safeEqual(String(key), r.displayKey);
  };
  const displayPass = (req) => { const v = readCookie(req.get('cookie'), DISPLAY_COOKIE) || ''; const i = v.indexOf(':'); return i > 0 && displayOk(v.slice(0, i), v.slice(i + 1)); };
  // uploaded files (maps, pictures, music, photos) only for people signed in: a copied link alone doesn't open them
  const needLogin = (req, res, next) => (userOf(req) || displayPass(req) ? next() : res.status(401).type('text').send('Sign in to Lantern to see this.'));
  app.use('/uploads', needLogin);
  app.use('/token-art', needLogin);
  app.get('/', (req, res, next) => {
    if (!req.query.room) return res.redirect('/home.html');
    if (req.query.display && displayOk(String(req.query.room), String(req.query.display))) {
      res.set('Set-Cookie', `${DISPLAY_COOKIE}=${encodeURIComponent(`${req.query.room}:${req.query.display}`)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 365}`);
      return next();
    }
    if (!userOf(req)) return res.redirect(`/home.html?next=${encodeURIComponent(req.originalUrl)}`);
    next();
  });
  app.get('/invite/:code', (req, res) => res.redirect(`/home.html?invite=${encodeURIComponent(req.params.code)}`));

  app.get('/api/auth/status', (req, res) => {
    res.json({ accounts: true, setup: accounts.needsSetup, openSignup: accounts.openSignup, user: accounts.publicUser(userOf(req)), version: VERSION });
  });

  // first run: whoever knows the GM password makes the first admin account
  app.post('/api/auth/setup', ...body, (req, res) => {
    if (!accounts.needsSetup) return res.status(409).json({ error: 'Lantern is already set up — log in instead' });
    const keys = [`ip:${ipOf(req)}`];
    if (blocked(keys)) return res.status(429).json({ error: 'Too many tries — wait 10 minutes' });
    if (!safeEqual(String(req.body?.gmPassword || ''), GM_PASSWORD)) { missed(keys); return res.status(403).json({ error: 'Wrong GM password' }); }
    try {
      const u = accounts.createUser(req.body?.name, req.body?.password, { admin: true });
      startSession(req, res, u, true);
      res.json({ user: accounts.publicUser(u) });
    } catch (e) { fail400(res, e); }
  });

  app.post('/api/auth/login', ...body, (req, res) => {
    const name = String(req.body?.name || '').trim().toLowerCase();
    const keys = [`ip:${ipOf(req)}`, `name:${name}`];
    if (blocked(keys)) return res.status(429).json({ error: 'Too many wrong passwords — wait 10 minutes and try again' });
    const u = accounts.login(name, String(req.body?.password || ''));
    if (!u) { missed(keys); return res.status(401).json({ error: "That name and password don't match" }); }
    for (const k of keys) misses.delete(k);
    startSession(req, res, u, !!req.body?.remember);
    res.json({ user: accounts.publicUser(u) });
  });

  app.post('/api/auth/logout', jsonOnly, (req, res) => {
    accounts.endSession(readCookie(req.get('cookie')));
    res.set('Set-Cookie', sessionCookie('', { maxAge: 0, secure: secure(req) }));
    res.json({ ok: true });
  });

  app.get('/api/auth/invite/:code', (req, res) => {
    const i = accounts.invite(req.params.code);
    if (!i) return res.status(404).json({ error: 'That invite link has expired — ask your GM for a new one' });
    res.json({ room: i.room, role: i.role, by: i.by });
  });

  // a new account: from an invite link (and join that game in one go), or from the login page when an
  // admin has turned on "Let anyone make an account"
  app.post('/api/auth/register', ...body, (req, res) => {
    const keys = [`ip:${ipOf(req)}`];
    if (blocked(keys)) return res.status(429).json({ error: 'Too many tries — wait 10 minutes' });
    const invited = req.body?.invite ? accounts.invite(req.body.invite) : null;
    if (req.body?.invite && !invited) { missed(keys); return res.status(403).json({ error: 'That invite link has expired — ask your GM for a new one' }); }
    // asking to join a game listed in Looking for group makes an account even when sign-up is closed
    const lfgRoom = !invited && typeof req.body?.lfg === 'string' && lfg?.get(req.body.lfg)?.open ? req.body.lfg : '';
    if (!invited && !lfgRoom && !accounts.openSignup) { missed(keys); return res.status(403).json({ error: 'You need an invite link to make an account here. Ask whoever runs this Lantern' }); }
    if (!invited) missed(keys); // a few new accounts from one place is fine; dozens isn't
    try {
      const u = accounts.createUser(req.body?.name, req.body?.password);
      if (invited) accounts.redeem(u.name, req.body.invite);
      if (lfgRoom) lfg.request(lfgRoom, u.name, req.body?.message);
      startSession(req, res, u, !!req.body?.remember);
      res.json({ user: accounts.publicUser(u) });
    } catch (e) { fail400(res, e); }
  });

  app.post('/api/auth/redeem', ...body, signedIn, (req, res) => {
    try { const i = accounts.redeem(req.user.name, req.body?.invite); res.json({ room: i.room, role: accounts.roleIn(req.user.name, i.room) }); } catch (e) { fail400(res, e); }
  });

  app.post('/api/auth/password', ...body, signedIn, (req, res) => {
    if (!accounts.login(req.user.name, String(req.body?.current || ''))) return res.status(403).json({ error: 'Your current password is wrong' });
    try {
      accounts.setPassword(req.user.name, req.body?.password);
      startSession(req, res, req.user, true); // changing it signs out every other device, but not this one
      res.json({ ok: true });
    } catch (e) { fail400(res, e); }
  });

  // ----- my games -----
  app.get('/api/me/games', signedIn, (req, res) => {
    const games = Object.keys(req.user.games).map((id) => gameSummary(id, req.user)).sort((a, b) => b.played - a.played);
    // admins also see every other campaign on the server, and can take one over as GM
    let others;
    if (req.user.admin) {
      const ids = new Set([...listCampaigns(DATA_DIR).map((c) => c.id), ...rooms.keys()]);
      others = [...ids].filter((id) => !req.user.games[id]).map((id) => ({ ...gameSummary(id, req.user), gms: accounts.membersOf(id).filter((m) => m.role === 'gm').map((m) => m.name) }))
        .sort((a, b) => b.played - a.played);
    }
    const d = progressOf(req.user);
    res.json({ user: accounts.publicUser(req.user), games, others, dice: { unlocked: d.unlocked.length, of: LADDER.length, next: d.next }, streak: streakOf(req.user.weekMs) });
  });

  app.get('/api/games/:room/thumb', signedIn, (req, res) => {
    if (!accounts.roleIn(req.user.name, req.params.room) && !req.user.admin) return res.sendStatus(403);
    if (!okRoomId(req.params.room)) return res.sendStatus(404);
    res.sendFile(path.join(ROOMS_DIR, `${req.params.room}.thumb.jpg`), (err) => err && !res.headersSent && res.sendStatus(404));
  });

  // anyone signed in can start a game (they become its GM); a saved campaign nobody's in yet is admin-only
  // a new game can be given a proper title ("Forest of Fear"): its address is made from it (forest-of-fear)
  app.post('/api/games', ...body, signedIn, (req, res) => {
    const title = str(req.body?.title, 80).trim();
    const id = String(req.body?.room || slugOf(title)).trim().toLowerCase();
    if (!okRoomId(id)) return res.status(400).json({ error: 'Give the game a name (letters or numbers)' });
    if (accounts.roleIn(req.user.name, id)) return res.json({ room: id });
    const saved = fs.existsSync(path.join(ROOMS_DIR, `${id}.json`)) || rooms.has(id);
    // an admin can take over (or claim) an existing game by its address; a new game needs a free name
    const takeover = req.user.admin && req.body?.room;
    if ((accounts.roomTaken(id) || saved) && !takeover) return res.status(409).json({ error: 'There’s already a game with that name: pick another' });
    accounts.setRole(req.user.name, id, 'gm');
    const fromModule = typeof req.body?.module === 'string' ? req.body.module : '';
    if (!saved && fromModule) {
      try { startFromModule(fromModule, id, title, req.user); } catch (e) { accounts.setRole(req.user.name, id, null); return fail400(res, e); }
    } else if (!saved) {
      blankGame(id, title, req.body?.ruleset);
    }
    res.json({ room: id });
  });
  function blankGame(id, title, ruleset) {
    const room = getRoom(id);
    if (title) room.page = { ...normalPage(room.page), title };
    // "swade:deadlands" = a game system and a setting on top of it
    const [rs, setting] = String(ruleset || '').split(':');
    if (RULESETS[rs]) {
      room.settings.ruleset = rs;
      if (SET.okSetting(rs, setting)) {
        room.settings.setting = setting;
        if (SET.SETTINGS[setting].theme) room.settings.theme = SET.SETTINGS[setting].theme;
      }
      for (const sc of room.scenes) if (!sc.map.image) Object.assign(sc.map, RULESETS[rs].grid);
    }
    save(room);
    return room;
  }

  // A new game straight from a Roll20 export (the add-on's .lantern.json, or a zip with it inside).
  // The game is made at once; the pictures come down from Roll20 and the maps, characters and
  // handouts appear in it over the next minute or two (core.importRoll20).
  const roll20Upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 200 * 1024 * 1024, files: 1 } });
  app.post('/api/games/roll20', signedIn, (req, res, next) => roll20Upload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'That file is too big (200 MB at most)' : "That file didn't upload" }) : next())), (req, res) => {
    if (typeof core.importRoll20 !== 'function') return res.status(501).json({ error: 'This server needs updating before it can import from Roll20' });
    const data = core.readRoll20File(req.file?.buffer);
    if (!data) return res.status(400).json({ error: 'Choose the .lantern.json file the Roll20 add-on saved, or a zip with it inside' });
    const title = str(req.body?.title, 80).trim() || str(data.campaign?.name, 80).trim();
    const id = slugOf(title);
    if (!okRoomId(id)) return res.status(400).json({ error: 'Give the game a name (letters or numbers)' });
    if (accounts.roomTaken(id) || fs.existsSync(path.join(ROOMS_DIR, `${id}.json`)) || rooms.has(id)) return res.status(409).json({ error: 'There’s already a game with that name: pick another' });
    accounts.setRole(req.user.name, id, 'gm');
    blankGame(id, title, String(req.body?.ruleset || '').startsWith('module:') ? '' : req.body?.ruleset);
    core.importRoll20(id, data).catch(() => {});
    log(`  ${req.user.name} started "${title}" from a Roll20 export`);
    res.json({ room: id, pages: (data.pages || []).length, characters: (data.characters || []).length, handouts: (data.handouts || []).length });
  });

  // ----- marketplace, library, character vault, looking for group (community.js) -----
  const savedRoom = (id) => {
    const live = rooms.get(id);
    if (live) return JSON.parse(JSON.stringify(persisted(live)));
    try { return JSON.parse(fs.readFileSync(path.join(ROOMS_DIR, `${id}.json`), 'utf8')); } catch { return null; }
  };
  const gmsOf = (room, saved) => [...new Set([...accounts.membersOf(room).filter((m) => m.role === 'gm').map((m) => m.name),
    ...Object.entries(saved?.played || {}).filter(([, p]) => p.gm).map(([n]) => n)])];
  const titleOf = (room, saved) => normalPage((saved || savedRoom(room))?.page).title || room;
  function startFromModule(moduleId, id, title, user) {
    const m = modules.get(moduleId);
    if (!m || !modules.canSee(m, user.name) || !modules.inLibrary(user.name, moduleId)) throw new Error('Add that module to your library first');
    if (m.kind === 'plugin') throw new Error('That’s a game plugin: turn it on in one of your games instead');
    if (m.kind === 'connect') throw new Error('That’s a Connect template: add it to one of your games instead');
    const snap = modules.snapshot(moduleId);
    const game = gameFromModule(snap, { id, title, gm: user.name });
    game.page = { ...normalPage(game.page), title: title || game.page.title };
    fs.writeFileSync(path.join(ROOMS_DIR, `${id}.json`), JSON.stringify(game));
    // its Lantern Connect setup (no keys came with it: the new GM types their own)
    if (snap.connect && core.importConnect) { try { core.importConnect(id, snap.connect, user.name); } catch (e) { log(`  ${id}: its Connect setup wasn't added: ${e.message}`); } }
    // its Traveller market catalogue (server-wide; only admins add one, anyone can use one that's here)
    if (snap.market && core.importMarket) { try { core.importMarket(id, snap.market, user.name); } catch (e) { log(`  ${id}: its market catalogue wasn't added: ${e.message}`); } }
    // the module's PDFs: shared with this game's players as the author had them
    for (const p of m.pdfs || []) {
      if (!library.get(p.id)) continue;
      library.addRoom?.(p.id, id, user.name); // PDFs belong to games and their GM: this new game (and its GM) gets the module's
      if (p.share === 'all') library.update(p.id, id, { share: 'all' });
    }
    modules.seen(user.name, moduleId);
  }
  // Convention runs are independent copies; the source campaign is never reset.
  app.post('/api/games/:room/convention', ...body, ...manager, (req,res)=>{
    try {
      const source=savedRoom(req.params.room);
      if(!source) throw Error('Save the source campaign first');
      const id='con-'+crypto.randomBytes(8).toString('hex');
      const title=clip(req.body?.title,80)||titleOf(req.params.room,source);
      const snap=moduleSnapshot(source,{gms:gmsOf(req.params.room,source)});
      const game=gameFromModule(snap,{id,title,gm:req.user.name});
      fs.writeFileSync(path.join(ROOMS_DIR,id+'.json'),JSON.stringify(game),{flag:'wx'});
      library.copyShares?.(req.params.room,id); // the source game's PDFs (and who could see them) come too
      for(const d of library.docs||[]) if(library.gamesOf?.(d).includes(id)) library.addRoom(d.id,id,req.user.name); // and they're this GM's there
      accounts.setRole(req.user.name,id,'gm');
      const invite=accounts.createInvite(id,'player',req.user.name);
      res.json({room:id,invite:invite.code,expires:invite.expires});
    }catch(e){fail400(res,e)}
  });
  // a Private module is only its author's: to anyone else it isn't there
  const mod = (req, res) => { const m = modules.get(req.params.id); if (!m || !modules.canSee(m, userOf(req)?.name)) { res.status(404).json({ error: "That module isn't here any more" }); return null; } return m; };
  const mine = (req, m) => m.author === req.user.name || m.importedBy === req.user.name || req.user.admin;

  app.get('/api/modules', signedIn, (req, res) => res.json({ modules: modules.market(req.user.name) }));
  app.get('/api/modules/:id', signedIn, (req, res) => {
    const d = modules.detail(req.params.id, req.user.name);
    if (!d) return res.status(404).json({ error: "That module isn't here any more" });
    if (d.withdrawn && !d.inLibrary && !mine(req, d)) return res.status(404).json({ error: "That module isn't offered any more" });
    res.json({ module: { ...d, canEdit: mine(req, d), canExport: d.visibility === 'public' && (d.inLibrary || mine(req, d)) } });
  });
  app.get('/api/my-library', signedIn, (req, res) => res.json({ modules: modules.libraryOf(req.user.name) }));
  app.post('/api/modules/:id/library', ...body, signedIn, (req, res) => {
    const m = mod(req, res); if (!m) return;
    try {
      if (req.body?.on === false) modules.removeFromLibrary(req.user.name, m.id); else modules.addToLibrary(req.user.name, m.id);
      res.json({ inLibrary: modules.inLibrary(req.user.name, m.id) });
      announceDice(req.user.name); announceDice(m.author); // dice: a library add counts for both
      announceAchievements(m.author);
    } catch (e) { fail400(res, e); }
  });
  app.post('/api/modules/:id/seen', ...body, signedIn, (req, res) => { modules.seen(req.user.name, req.params.id); res.json({ ok: true }); });
  app.post('/api/modules/:id/review', ...body, signedIn, (req, res) => {
    const m = mod(req, res); if (!m) return;
    try {
      if (req.body?.remove) modules.deleteReview(m.id, req.user.admin && req.body.by ? String(req.body.by) : req.user.name);
      else modules.review(m.id, req.user.name, req.body?.stars, req.body?.text);
      res.json({ module: modules.detail(m.id, req.user.name) });
      if (!req.body?.remove) { announceDice(m.author); announceAchievements(m.author); announceAchievements(req.user.name); } // reviews count for the author (and Critic for the reviewer)
    } catch (e) { fail400(res, e); }
  });
  app.post('/api/modules/:id/withdraw', ...body, signedIn, (req, res) => {
    const m = mod(req, res); if (!m) return;
    if (!mine(req, m)) return res.status(403).json({ error: 'Only whoever published it can do that' });
    res.json({ module: modules.withdraw(m.id, req.body?.on !== false) });
  });
  app.post('/api/modules/:id/takedown', ...body, ...adminOnly, (req, res) => {
    const m = mod(req, res); if (!m) return;
    modules.remove(m.id);
    log(`  ${req.user.name} took down the module "${m.title}"`);
    res.json({ ok: true });
  });
  // what publishing this game would include, and its module if it's been published already
  app.get('/api/games/:room/publish', ...manager, (req, res) => {
    const room = req.params.room;
    const saved = savedRoom(room);
    if (!saved) return res.status(404).json({ error: 'Open the game once first' });
    const snap = moduleSnapshot(saved, { gms: gmsOf(room, saved) });
    const m = modules.fromRoom(room);
    res.json({
      title: titleOf(room, saved), description: normalPage(saved.page).description, ruleset: saved.settings?.ruleset || '',
      contents: { scenes: snap.scenes.length, notes: snap.notes.length, handouts: snap.handouts.length, npcs: snap.sheets.length, tracks: snap.audio?.tracks?.length || 0, tables: (snap.tables?.length || 0) + (snap.npcs?.length || 0), connect: (saved.connect?.requests?.length || 0) + (saved.connect?.hooks?.length || 0) },
      pdfs: library.docs.filter((d) => (!library.inGame || library.inGame(d, room)) && (!library.owns || library.owns(d, req.user))).map((d) => ({ id: d.id, title: d.title, size: d.size, shared: d.share?.[room] !== undefined })),
      module: m ? modules.card(m, req.user.name) : null,
    });
  });
  app.post('/api/games/:room/publish', ...body, ...manager, (req, res) => {
    const room = req.params.room;
    const saved = savedRoom(room);
    if (!saved) return res.status(404).json({ error: 'Open the game once first' });
    const existing = modules.fromRoom(room);
    if (existing && existing.author !== req.user.name && !req.user.admin) return res.status(403).json({ error: `${existing.author} published this game: ask them to update it` });
    const p = req.body || {};
    const include = {};
    for (const k of ['scenes', 'notes', 'handouts', 'sheets', 'audio', 'tables']) include[k] = p.include?.[k] !== false;
    try {
      const snapshot = moduleSnapshot(saved, { gms: gmsOf(room, saved), include });
      // Lantern Connect only when asked (its addresses may be the GM's own house), and never its keys
      if (p.include?.connect === true && core.connectBundle) {
        const b = core.connectBundle(room, { name: titleOf(room, saved) });
        if (p.hideAddresses !== false) for (const c of b.connections) c.url = PLACEHOLDER_URL[c.kind] || c.url;
        if (b.connections.length || b.hooks.length) snapshot.connect = b;
      }
      // the cover: the picture asked for, or the game's own thumbnail
      let cover = typeof p.cover === 'string' ? p.cover : '';
      const thumb = path.join(ROOMS_DIR, `${room}.thumb.jpg`);
      if (!cover && fs.existsSync(thumb)) {
        cover = `/uploads/${crypto.randomBytes(12).toString('hex')}.jpg`;
        fs.copyFileSync(thumb, path.join(UPLOAD_DIR, path.basename(cover)));
      }
      const pdfs = (Array.isArray(p.pdfs) ? p.pdfs : []).map((id) => library.get(String(id))).filter((d) => d && (!library.inGame || library.inGame(d, room)) && (!library.owns || library.owns(d, req.user)))
        .map((d) => ({ id: d.id, title: d.title, share: d.share?.[room] === 'all' ? 'all' : 'none' }));
      const m = modules.publish({
        room, author: existing?.author || req.user.name, title: p.title, description: p.description, ruleset: saved.settings?.ruleset || '',
        visibility: p.visibility, shareOk: !!p.shareOk, cover, pdfs, snapshot,
      });
      log(`  ${req.user.name} published "${m.title}" (version ${m.version}, ${m.visibility})`);
      res.json({ module: modules.card(m, req.user.name) });
      if (m.visibility === 'public' && m.version === 1) tell('module', { id: m.id, title: m.title, author: m.author });
      announceDice(m.author); announceAchievements(m.author); // dice and achievements: publishing and updates count
    } catch (e) { fail400(res, e); }
  });
  // ----- game plugins in the marketplace: publish one from a table's Library ▸ Plugins; turn one on in your game -----
  const gamesYouRun = (u) => Object.entries(u.games || {}).filter(([, role]) => role === 'gm').map(([room]) => ({ room, title: titleOf(room) }));
  app.post('/api/plugins/publish', ...body, signedIn, (req, res) => {
    try {
      if (!gamesYouRun(req.user).length) throw new Error('Only GMs can publish plugins');
      const gp = core.gamePlugins;
      const p = gp?.get(String(req.body?.key || ''));
      if (!p) throw new Error('That plugin isn’t on this server');
      const other = Object.values(modules.mods).find((m) => m.kind === 'plugin' && m.plugin?.id === p.manifest.id && m.author !== req.user.name && !m.origin && !m.withdrawn);
      if (other) throw new Error(`${other.author} has already published a plugin called “${p.manifest.id}”: change the id in its plugin.json`);
      const m = modules.publishPlugin({ author: req.user.name, manifest: p.manifest, zip: gp.zip(p.key), description: req.body?.description, visibility: req.body?.visibility, shareOk: !!req.body?.shareOk });
      log(`  ${req.user.name} published the plugin "${m.title}" (version ${m.version}, ${m.visibility})`);
      if (m.visibility === 'public' && m.version === 1) tell('module', { id: m.id, title: m.title, author: m.author });
      res.json({ module: modules.card(m, req.user.name) });
      announceDice(m.author); announceAchievements(m.author);
    } catch (e) { fail400(res, e); }
  });
  // ----- Lantern Connect templates: publish from a table's Scene ▸ Connect…; add one to a game you run -----
  const PLACEHOLDER_URL = { ha: 'http://homeassistant.local:8123', web: 'https://example.com', mqtt: 'mqtts://broker.example.com:8883' };
  app.post('/api/connect-templates/publish', ...body, signedIn, (req, res) => {
    try {
      if (!core.cleanConnectBundle) throw new Error('This server’s Lantern is too old for Connect templates');
      if (!gamesYouRun(req.user).length) throw new Error('Only GMs can publish Connect templates');
      const raw = req.body?.bundle;
      if (!raw || typeof raw !== 'object') throw new Error('Nothing to publish');
      const b = core.cleanConnectBundle({ ...raw, name: String(req.body?.title || raw.name || '').slice(0, 80) });
      if (!b.requests.length && !b.hooks.length) throw new Error('Add a request or a webhook first: a template of connections alone does nothing');
      if (req.body?.hideAddresses !== false) for (const c of b.connections) c.url = PLACEHOLDER_URL[c.kind] || c.url;
      const other = Object.values(modules.mods).find((m) => m.kind === 'connect' && m.title.toLowerCase() === b.name.toLowerCase() && m.author !== req.user.name && !m.origin && !m.withdrawn);
      if (other) throw new Error(`${other.author} has already published one called “${b.name}”: give yours another name`);
      // keep the file in the shape the core reads back (connection refs, no ids)
      const file = { lantern: 'connect', version: 1, name: b.name, about: b.about,
        connections: b.connections.map(({ id, by, ...c }) => ({ ref: id, ...c })), requests: b.requests.map(({ id, ...r }) => r), hooks: b.hooks };
      const m = modules.publishConnect({ author: req.user.name, bundle: file, summary: core.connectSummary(b), description: req.body?.description, visibility: req.body?.visibility, shareOk: !!req.body?.shareOk });
      log(`  ${req.user.name} published the Connect template "${m.title}" (version ${m.version}, ${m.visibility})`);
      if (m.visibility === 'public' && m.version === 1) tell('module', { id: m.id, title: m.title, author: m.author });
      res.json({ module: modules.card(m, req.user.name) });
      announceDice(m.author); announceAchievements(m.author);
    } catch (e) { fail400(res, e); }
  });
  app.get('/api/modules/:id/use', signedIn, (req, res) => res.set('Cache-Control', 'no-cache').json({ games: gamesYouRun(req.user) }));
  app.post('/api/modules/:id/use', ...body, signedIn, (req, res) => {
    const m = mod(req, res); if (!m) return;
    try {
      if (m.kind !== 'plugin' && m.kind !== 'connect') throw new Error('That isn’t a plugin');
      if (!modules.inLibrary(req.user.name, m.id) && !mine(req, m)) throw new Error('Add it to your library first');
      const room = String(req.body?.room || '');
      if (accounts.roleIn(req.user.name, room) !== 'gm') throw new Error('Pick one of the games you run');
      if (m.kind === 'connect') {
        const r = core.importConnect(room, modules.connectBundle(m), req.user.name);
        modules.seen(req.user.name, m.id);
        return res.json({ title: titleOf(room), added: r.summary, needKeys: r.needKeys });
      }
      const p = core.gamePlugins.install(fs.readFileSync(modules.pluginPath(m)), req.user.name);
      core.gamePlugins.enable(room, p.key);
      modules.seen(req.user.name, m.id);
      res.json({ key: p.key, ruleset: p.manifest.system ? `p:${p.key}` : null, title: titleOf(room) });
    } catch (e) { fail400(res, e); }
  });

  // export: a .lantern file to give to another Lantern server
  app.get('/api/modules/:id/export', signedIn, async (req, res) => {
    const m = mod(req, res); if (!m) return;
    if (m.visibility !== 'public') return res.status(403).json({ error: 'Private modules stay on this server' });
    if (!modules.inLibrary(req.user.name, m.id) && !mine(req, m)) return res.status(403).json({ error: 'Add it to your library first' });
    if (m.kind === 'connect') { // a Connect template goes out as a .lantern-connect file (Scene ▸ Connect… ▸ Open a Connect file…)
      return res.set('Content-Disposition', `attachment; filename="${m.title.replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 60) || 'connect'}.lantern-connect"`).type('application/json').sendFile(modules.connectPath(m));
    }
    if (m.kind === 'plugin') { // a plugin goes out as its own .zip, to open at any Lantern's Library ▸ Plugins
      return res.set('Content-Disposition', `attachment; filename="${(m.plugin?.id || 'plugin').replace(/[^\w-]/g, '')}-${String(m.plugin?.version || m.version).replace(/[^\w.-]/g, '')}.zip"`).type('application/zip').sendFile(modules.pluginPath(m));
    }
    const tmpDir = path.join(DATA_DIR, 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const out = path.join(tmpDir, `export-${m.id}-${Date.now()}.lantern`);
    try {
      await modules.exportTo(m.id, out);
      const name = `${m.title.replace(/[^\w ().,'-]+/g, '').trim().slice(0, 60) || 'module'}.lantern`;
      res.download(out, name, { headers: { 'Content-Type': LANTERN_MIME } }, () => fs.rm(out, { force: true }, () => {}));
    } catch (e) { fs.rm(out, { force: true }, () => {}); fail400(res, e); }
  });
  const moduleUpload = multer({ dest: path.join(DATA_DIR, 'tmp'), limits: { fileSize: EXPORT_LIMIT + 64 * 1024 * 1024, files: 1 } });
  app.post('/api/modules/import', (req, res, next) => (req.get('content-type') || '').startsWith('multipart/') ? next() : res.status(415).json({ error: 'Send a file' }),
    signedIn, moduleUpload.single('file'), async (req, res) => {
      if (!req.file) return res.status(400).json({ error: 'Choose a .lantern file' });
      try {
        const r = await modules.importFrom(req.file.path, { user: req.user.name });
        sendLibraryAll();
        log(`  ${req.user.name} brought in the module "${r.module.title}"`);
        res.json({ module: modules.card(r.module, req.user.name), uploads: r.uploads, pdfs: r.pdfs });
      } catch (e) { fail400(res, e); } finally { fs.rm(req.file.path, { force: true }, () => {}); }
    });

  // ----- character vault -----
  app.get('/api/vault', signedIn, (req, res) => res.json({ characters: vault.list(req.user.name).map(({ data, ...c }) => ({ ...c, portrait: typeof data?.portrait === 'string' && /^\/uploads\//.test(data.portrait) ? data.portrait : '', card: typeof data?.card?.image === 'string' && /^\/uploads\//.test(data.card.image) ? data.card.image : '' })) }));
  app.post('/api/vault/:id/delete', ...body, signedIn, (req, res) => res.json({ ok: vault.remove(req.user.name, req.params.id) }));
  app.post('/api/vault/:id/rename', ...body, signedIn, (req, res) => { try { res.json({ character: vault.rename(req.user.name, req.params.id, req.body?.name) }); } catch (e) { fail400(res, e); } });

  // ----- looking for group: listings anyone can see, requests from people with accounts -----
  const listingCard = (l, who = null) => {
    const saved = savedRoom(l.room);
    if (!saved) return null;
    const page = normalPage(saved.page);
    const players = accounts.membersOf(l.room).filter((m) => m.role === 'player').length;
    const mine = who ? lfg.requestsFor(l.room).find((r) => r.name === who.name && r.status !== 'withdrawn') : null;
    return {
      room: l.room, title: page.title || l.room, ruleset: saved.settings?.ruleset || '', blurb: l.blurb || page.description.slice(0, 2000),
      schedule: l.schedule, howWePlay: l.howWePlay, seats: l.seats, seatsLeft: Math.max(0, l.seats - players), newPlayers: l.newPlayers,
      gm: l.gm, nextSession: page.nextSession, updated: l.updated, thumb: fs.existsSync(path.join(ROOMS_DIR, `${l.room}.thumb.jpg`)),
      ...(who ? { member: !!accounts.roleIn(who.name, l.room), request: mine ? { id: mine.id, status: mine.status, at: mine.at } : null } : {}),
    };
  };
  app.get('/api/lfg', (req, res) => {
    const who = userOf(req);
    res.json({ listings: lfg.open().map((l) => listingCard(l, who)).filter(Boolean).sort((a, b) => b.updated - a.updated), signedIn: !!who, openSignup: accounts.openSignup });
  });
  app.get('/api/lfg/:room/thumb', (req, res) => {
    if (!lfg.get(req.params.room)?.open) return res.status(404).end();
    const f = path.join(ROOMS_DIR, `${req.params.room}.thumb.jpg`);
    if (!fs.existsSync(f)) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=300').sendFile(f);
  });
  app.post('/api/lfg/:room/request', ...body, signedIn, (req, res) => {
    if (accounts.roleIn(req.user.name, req.params.room)) return res.status(400).json({ error: "You're already in that game" });
    try { const r = lfg.request(req.params.room, req.user.name, req.body?.message); res.json({ request: { id: r.id, status: r.status } }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/lfg/requests/:id/withdraw', ...body, signedIn, (req, res) => {
    const r = lfg.getRequest(req.params.id);
    if (!r || r.name !== req.user.name) return res.status(404).json({ error: 'No such request' });
    lfg.decide(r.id, 'withdrawn');
    res.json({ ok: true });
  });
  app.get('/api/games/:room/lfg', ...manager, (req, res) => {
    const room = req.params.room;
    const saved = savedRoom(room);
    res.json({ listing: lfg.get(room), defaults: { blurb: normalPage(saved?.page).description.slice(0, 2000) }, requests: lfg.requestsFor(room).filter((r) => r.status !== 'withdrawn').map((r) => {
      // the asker's details from their account page, so the GM knows a little about them
      const u = accounts.user(r.name);
      return { ...r, avatar: u?.avatar || null, profile: u?.profile || null, card: u?.card ? { image: u.card.image, name: u.card.name || '' } : null };
    }) });
  });
  app.post('/api/games/:room/lfg', ...body, ...manager, (req, res) => {
    const room = req.params.room;
    if (!savedRoom(room)) return res.status(404).json({ error: 'Open the game once first' });
    const l = lfg.set(room, req.body || {}, lfg.get(room)?.gm || req.user.name);
    const live = rooms.get(room);
    if (live) { live.page = { ...normalPage(live.page), lookingForPlayers: l.open }; sendPage(live); save(live); }
    res.json({ listing: l });
  });
  app.post('/api/games/:room/lfg/requests/:id', ...body, ...manager, (req, res) => {
    const r = lfg.getRequest(req.params.id);
    if (!r || r.room !== req.params.room) return res.status(404).json({ error: 'No such request' });
    try {
      lfg.decide(r.id, req.body?.accept ? 'accepted' : 'declined');
      if (req.body?.accept) accounts.setRole(r.name, r.room, 'player');
      res.json({ requests: lfg.requestsFor(r.room).filter((x) => x.status !== 'withdrawn') });
    } catch (e) { fail400(res, e); }
  });

  // ----- bring campaigns in: a .zip of the desktop app's campaigns folder (rooms/, uploads/, library/) -----
  const bringIn = multer({ dest: path.join(DATA_DIR, 'tmp'), limits: { fileSize: 8 * 1024 * 1024 * 1024, files: 1 } });
  app.post('/api/admin/bring-in', (req, res, next) => (req.get('content-type') || '').startsWith('multipart/') ? next() : res.status(415).json({ error: 'Send a file' }),
    signedIn, (req, res, next) => (req.user.admin ? next() : res.status(403).json({ error: 'Admins only' })), bringIn.single('file'), async (req, res) => {
      if (!req.file) return res.status(400).json({ error: 'Choose the .zip of your campaigns folder' });
      try {
        const r = await importCampaignsZip(req.file.path, { dataDir: DATA_DIR, taken: (id) => rooms.has(id) || accounts.roomTaken(id) || fs.existsSync(path.join(ROOMS_DIR, `${id}.json`)), library, log });
        for (const c of r.campaigns) accounts.setRole(req.user.name, c.id, 'gm');
        sendLibraryAll();
        res.json(r);
      } catch (e) { fail400(res, e); } finally { fs.rm(req.file.path, { force: true }, () => {}); }
    });

  // ---------- notifications: games coming up, updates, dice unlocked, reviews, join requests and answers ----------
  const DICE_LABEL = { iron: 'Iron', oak: 'Oak', copper: 'Copper', bone: 'Bone', garnet: 'Garnet', jade: 'Jade', silver: 'Silver', obsidian: 'Obsidian', arcane: 'Arcane', dragonbone: 'Dragonbone', celestial: 'Celestial', eldritch: 'Eldritch', royal: 'Royal', void: 'Void', first: 'The First Dice', wood: 'Wood', stone: 'Stone', goldleaf: 'Gold leaf', ivory: 'Ivory', galaxy: 'Galaxy', molten: 'Molten', runes: 'Runes', lantern: 'Lantern', ink: 'Ink and quill', keeper: 'Keeper’s seal', frost: 'Frost', blossom: 'Blossom', sunburst: 'Sunburst', harvest: 'Harvest' };
  function notesFor(user) {
    const now = Date.now(), items = [];
    progressOf(user); // logs any dice earned since last time
    const fresh = accounts.user(user.name) || user;
    // sessions in the next two weeks (they count as new from two days before)
    for (const room of Object.keys(fresh.games)) {
      const g = gameSummary(room, fresh);
      const when = Date.parse(g.nextSession || '');
      if (!(when > now - 3 * 3600e3 && when < now + 14 * 86400e3)) continue;
      items.push({ kind: 'game', at: when - 2 * 86400e3, when: g.nextSession, title: g.title || room, room });
    }
    // new versions of modules in your library
    for (const m of modules.libraryOf(fresh.name)) {
      if (m.update) items.push({ kind: 'update', at: m.updated || m.published || now, title: m.title, module: m.id, version: m.version });
    }
    // dice you've earned
    for (const d of fresh.diceLog || []) items.push({ kind: 'dice', at: d.at, title: DICE_LABEL[d.finish] || d.finish, finish: d.finish });
    // date polls in your games you haven't answered, and events you've signed up for (or are running) soon
    for (const room of Object.keys(fresh.games || {})) {
      const p = schedule.poll(room);
      if (p && !p.closed && !p.answers[fresh.name] && p.by !== fresh.name) items.push({ kind: 'poll', at: p.created, title: gameSummary(room, fresh).title || room, room, by: p.by });
    }
    for (const e of schedule.upcoming()) {
      const t = Date.parse(e.at);
      const mine = e.by === fresh.name ? 'host' : e.signups.includes(fresh.name) ? 'seat' : e.waiting.includes(fresh.name) ? 'waiting' : null;
      if (mine && t > now && t < now + 14 * 86400e3) items.push({ kind: 'event', at: t - 2 * 86400e3, when: e.at, title: e.title, event: e.id, role: mine });
      // a new event in a game system you like
      else if (!mine && e.by !== fresh.name && (fresh.profile?.systems || []).includes(e.ruleset) && t > now) items.push({ kind: 'newevent', at: e.created, title: e.title, event: e.id, by: e.by, when: e.at });
    }
    // the forum: replies in threads you've posted in (one line per thread) and posts that @mention you
    const perThread = new Map();
    for (const a of forum.activityFor(fresh.name, (b) => canSee(fresh, b))) {
      if (a.kind === 'mention') { items.push({ ...a, boardName: boardName(a.board, fresh) }); continue; }
      const had = perThread.get(a.thread);
      if (!had || a.at > had.at) perThread.set(a.thread, { ...a, count: (had?.count || 0) + 1, boardName: boardName(a.board, fresh) });
      else had.count++;
    }
    items.push(...perThread.values());
    // achievements earned
    achievementsOf(accounts.user(fresh.name) || fresh);
    for (const a of (accounts.user(fresh.name) || fresh).achLog || []) {
      const def = ACHIEVEMENTS.find((x) => x.id === a.id);
      if (def) items.push({ kind: 'achievement', at: a.at, title: def.name, icon: def.icon, text: def.text });
    }
    // reviews of your modules
    for (const m of Object.values(modules.mods)) {
      if (m.author !== fresh.name || m.origin) continue;
      for (const r of m.reviews || []) if (r.by !== fresh.name) items.push({ kind: 'review', at: r.at, title: m.title, module: m.id, by: r.by, stars: r.stars, text: String(r.text || '').slice(0, 140) });
    }
    // new followers, and what the people you follow have been up to since you followed them
    for (const f of accounts.followersOf(fresh.name)) items.push({ kind: 'follower', at: f.at, by: f.name });
    for (const [who, since] of Object.entries(fresh.follows || {})) {
      for (const m of Object.values(modules.mods)) {
        if (m.author !== who || m.origin || m.withdrawn || !modules.canSee(m, fresh.name)) continue;
        if (m.published > since) items.push({ kind: 'following', what: 'module', at: m.published, by: who, title: m.title, module: m.id });
        if (m.version > 1 && m.updated > since && m.updated > m.published + 60e3 && !modules.libraryOf(fresh.name).some((x) => x.id === m.id)) {
          items.push({ kind: 'following', what: 'version', at: m.updated, by: who, title: m.title, module: m.id, version: m.version });
        }
      }
      for (const e of schedule.upcoming()) if (e.by === who && e.created > since) items.push({ kind: 'following', what: 'event', at: e.created, by: who, title: e.title, event: e.id, when: e.at });
      for (const l of lfg.open()) if (l.gm === who && l.created > since && !fresh.games[l.room]) items.push({ kind: 'following', what: 'lfg', at: l.created, by: who, title: gameSummary(l.room, fresh).title || l.room, room: l.room });
    }
    // people asking to join games you run, and answers to your own requests
    for (const [room, role] of Object.entries(fresh.games)) {
      if (role !== 'gm') continue;
      for (const r of lfg.requestsFor(room)) if (r.status === 'pending') items.push({ kind: 'request', at: r.at, title: gameSummary(room, fresh).title || room, room, by: r.name });
    }
    for (const r of lfg.requestsBy(fresh.name)) {
      if (r.decided && (r.status === 'accepted' || r.status === 'declined')) items.push({ kind: 'answer', at: r.decided, title: gameSummary(r.room, fresh).title || r.room, room: r.room, status: r.status });
    }
    // the Hall of Heroes: characters inducted from your games (and your own), and tributes to your characters
    for (const e of hall?.all() || []) {
      const mine = e.player === fresh.name;
      if (e.status === 'inducted' && (mine || fresh.games?.[e.room])) items.push({ kind: 'hall', at: e.vote?.at || e.diedAt, title: e.name, entry: e.id, game: e.gameTitle, mine });
      if (mine) for (const t of e.tributes) if (t.by !== fresh.name) items.push({ kind: 'tribute', at: t.at, title: e.name, entry: e.id, by: t.by, text: t.text.slice(0, 140) });
    }
    // the Hall of Infamy: villains from your games voted in
    for (const e of infamy?.all() || []) {
      if (e.status === 'inducted' && fresh.games?.[e.room]) items.push({ kind: 'infamy', at: e.vote?.at || e.diedAt, title: e.name, entry: e.id, game: e.gameTitle });
    }
    const read = fresh.notesRead || 0;
    const soon = (i) => i.kind === 'game' || i.kind === 'event';
    const recent = items.filter((i) => !soon(i)).sort((a, b) => b.at - a.at).slice(0, 40);
    const games = items.filter(soon).sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
    const want = (i) => fresh.notePrefs?.[i.kind] !== false;
    const all = [...games, ...recent].filter(want).map((i) => ({ ...i, unread: i.at > read && i.at <= now }));
    return { items: all, unread: all.filter((i) => i.unread).length };
  }
  // ---------- scheduling polls: the GM offers dates, players answer, the GM picks the next session ----------
  const member = [signedIn, (req, res, next) => (req.user.games?.[req.params.room] || req.user.admin ? next() : res.status(404).json({ error: "That game isn't yours" }))];
  const pollFor = (room, name) => {
    const p = schedule.poll(room);
    if (!p) return null;
    const av = accounts.avatars();
    return { ...p, scores: pollScores(p), mine: p.answers[name] || {}, people: accounts.membersOf(room).map((m) => ({ name: m.name, role: m.role, avatar: av[m.name] || null, answered: !!p.answers[m.name] })) };
  };
  // delete a game: everyone's membership, its invites, listing and date poll, then its files (into deleted/)
  app.post('/api/games/:room/delete', ...body, ...manager, (req, res) => {
    const room = req.params.room;
    if (String(req.body?.confirm || '') !== room) return res.status(400).json({ error: 'Type the game’s short name to confirm' });
    if (!core.deleteRoom) return res.status(400).json({ error: 'This server is too old for that' });
    try {
      for (const m of accounts.membersOf(room)) accounts.setRole(m.name, room, null);
      for (const i of accounts.invitesFor(room)) accounts.revokeInvite(i.code);
      try { lfg.remove(room); } catch { /* not listed */ }
      try { schedule.closePoll(room); } catch { /* none */ }
      let folder = null;
      try { folder = core.deleteRoom(room); } catch (e) { if (!/no campaign/i.test(e.message)) throw e; } // never opened: nothing on disk
      log(`${req.user.name} deleted the game ${room}${folder ? ` (files in ${folder})` : ''}`);
      res.json({ ok: true, folder });
    } catch (e) { fail400(res, e); }
  });

  // the game's campaign page, to read from Your games without going in (core 0.48.0's pageFor)
  app.get('/api/games/:room/page', ...member, (req, res) => {
    if (!pageFor) return res.status(404).json({ error: 'This server is too old for that' });
    const room = getRoom(req.params.room);
    const page = pageFor(room);
    res.set('Cache-Control', 'no-cache').json({ page, banner: page.banner || (page.thumb ? `/api/games/${encodeURIComponent(req.params.room)}/thumb` : '') });
  });
  app.get('/api/games/:room/poll', ...member, (req, res) => res.set('Cache-Control', 'no-cache').json({ poll: pollFor(req.params.room, req.user.name) }));
  app.post('/api/games/:room/poll', ...body, ...manager, (req, res) => {
    try { schedule.openPoll(req.params.room, req.user.name, req.body?.dates, req.body?.note); res.json({ poll: pollFor(req.params.room, req.user.name) }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/games/:room/poll/answer', ...body, ...member, (req, res) => {
    try { schedule.answer(req.params.room, req.user.name, req.body?.answers || {}); res.json({ poll: pollFor(req.params.room, req.user.name) }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/games/:room/poll/choose', ...body, ...manager, (req, res) => {
    try {
      const p = schedule.choose(req.params.room, String(req.body?.option || ''));
      // the chosen date becomes the game's next session (on its campaign page, and everyone's Your games)
      const room = getRoom(req.params.room);
      room.page = { ...normalPage(room.page), nextSession: p.chosen };
      sendPage(room); save(room);
      tell('nextSession', { room: req.params.room, title: titleOf(req.params.room), at: p.chosen });
      res.json({ poll: pollFor(req.params.room, req.user.name), nextSession: p.chosen });
    } catch (e) { fail400(res, e); }
  });
  app.post('/api/games/:room/poll/close', jsonOnly, ...manager, (req, res) => { schedule.closePoll(req.params.room); res.json({ ok: true }); });

  // ---------- events: one-off nights for the whole server, with seats to sign up for ----------
  const eventOut = (e, name) => {
    const av = accounts.avatars();
    const face = (n) => ({ name: n, avatar: av[n] || null });
    return { ...e, host: face(e.by), signups: e.signups.map(face), waiting: e.waiting.map(face), mine: e.by === name, seat: e.signups.includes(name) ? 'seat' : e.waiting.includes(name) ? 'waiting' : null, free: Math.max(0, e.seats - e.signups.length) };
  };
  const eventOk = (req, res) => {
    const e = schedule.event(String(req.params.id || ''));
    if (!e || e.cancelled) { res.status(404).json({ error: 'That event has gone' }); return null; }
    return e;
  };
  app.get('/api/events', signedIn, (req, res) => res.set('Cache-Control', 'no-cache').json({ events: schedule.upcoming().map((e) => eventOut(e, req.user.name)) }));
  app.post('/api/events', ...body, signedIn, (req, res) => {
    try {
      const e = schedule.createEvent(req.user.name, req.body || {});
      tell('event', { id: e.id, title: e.title, at: e.at, by: e.by, seats: e.seats });
      res.json({ event: eventOut(e, req.user.name) });
    } catch (e) { fail400(res, e); }
  });
  app.post('/api/events/:id', ...body, signedIn, (req, res) => {
    const e = eventOk(req, res); if (!e) return;
    if (e.by !== req.user.name && !req.user.admin) return res.status(403).json({ error: 'Only whoever’s running it can change it' });
    try { res.json({ event: eventOut(schedule.updateEvent(e.id, req.body || {}), req.user.name) }); } catch (er) { fail400(res, er); }
  });
  app.post('/api/events/:id/signup', ...body, signedIn, (req, res) => {
    const e = eventOk(req, res); if (!e) return;
    try {
      if (req.body?.on === false) schedule.withdraw(e.id, req.user.name); else schedule.signUp(e.id, req.user.name);
      res.json({ event: eventOut(schedule.event(e.id), req.user.name) });
    } catch (er) { fail400(res, er); }
  });
  app.post('/api/events/:id/cancel', jsonOnly, signedIn, (req, res) => {
    const e = eventOk(req, res); if (!e) return;
    if (e.by !== req.user.name && !req.user.admin) return res.status(403).json({ error: 'Only whoever’s running it can cancel it' });
    schedule.cancel(e.id); res.json({ ok: true });
  });
  /** Turn an event into a game: its host is the GM, everyone with a seat is a player, the date is the next session. */
  app.post('/api/events/:id/game', jsonOnly, signedIn, (req, res) => {
    const e = eventOk(req, res); if (!e) return;
    if (e.by !== req.user.name) return res.status(403).json({ error: 'Only whoever’s running it can do that' });
    if (e.room && (rooms.has(e.room) || fs.existsSync(path.join(ROOMS_DIR, `${e.room}.json`)))) return res.json({ room: e.room });
    let id = slugOf(e.title) || 'one-shot';
    for (let i = 2; accounts.roomTaken(id) || rooms.has(id) || fs.existsSync(path.join(ROOMS_DIR, `${id}.json`)); i++) id = `${slugOf(e.title) || 'one-shot'}-${i}`.slice(0, 40);
    accounts.setRole(req.user.name, id, 'gm');
    for (const n of e.signups) if (accounts.user(n)) accounts.setRole(n, id, 'player');
    const room = getRoom(id);
    room.page = { ...normalPage(room.page), title: e.title, description: e.about, nextSession: e.at };
    if (RULESETS[e.ruleset]) {
      room.settings.ruleset = e.ruleset;
      for (const sc of room.scenes) if (!sc.map.image) Object.assign(sc.map, RULESETS[e.ruleset].grid);
    }
    save(room);
    schedule.setRoom(e.id, id);
    res.json({ room: id });
  });

  // ---------- the forum: server boards (and one per game system) for everyone, a board per game for its players ----------
  const systemBoards = () => Object.entries(RULESETS).filter(([id]) => id !== 'generic').map(([id, r]) => ({ id: `sys:${id}`, name: r.name, about: `Talk about ${r.name}`, system: id }));
  const roomOf = (board) => (isGameBoard(board) ? board.slice(5) : null);
  const canSee = (u, board) => {
    const room = roomOf(board);
    if (room) return !!u.admin || !!u.games?.[room];
    return SERVER_BOARDS.some((b) => b.id === board) || systemBoards().some((b) => b.id === board);
  };
  const canMod = (u, board) => !!u.admin || (roomOf(board) && u.games?.[roomOf(board)] === 'gm');
  const boardName = (board, u) => {
    const room = roomOf(board);
    if (room) return gameSummary(room, u).title || room;
    return [...SERVER_BOARDS, ...systemBoards()].find((b) => b.id === board)?.name || board;
  };
  const who = () => { const av = accounts.avatars(); return (name) => ({ name, avatar: av[name] || null, title: (() => { const t = accounts.user(name)?.title; const a = t && ACHIEVEMENTS.find((x) => x.id === t); return a ? `${a.icon} ${a.name}` : ''; })() }); };
  const boardOk = (req, res) => {
    const board = String(req.params.board || '');
    if (!canSee(req.user, board)) { res.status(404).json({ error: "That board isn't here, or isn't yours to see" }); return null; }
    return board;
  };
  const threadOk = (req, res) => {
    const t = forum.thread(String(req.params.id || ''));
    if (!t || !canSee(req.user, t.board)) { res.status(404).json({ error: 'That thread has gone' }); return null; }
    return t;
  };
  app.get('/api/forum', signedIn, (req, res) => {
    const games = Object.keys(req.user.games || {}).map((room) => ({ id: gameBoard(room), name: gameSummary(room, req.user).title || room, about: 'Your game’s own board: only its players see it', game: room }));
    const add = (b) => ({ ...b, ...forum.boardInfo(b.id) });
    res.set('Cache-Control', 'no-cache').json({ server: SERVER_BOARDS.map(add), systems: systemBoards().map(add), games: games.map(add), reactions: REACTIONS });
  });
  app.get('/api/forum/b/:board', signedIn, (req, res) => {
    const board = boardOk(req, res); if (!board) return;
    const w = who();
    res.set('Cache-Control', 'no-cache').json({ board, name: boardName(board, req.user), mod: canMod(req.user, board), threads: forum.list(board).map((t) => ({ ...t, author: w(t.by) })) });
  });
  app.post('/api/forum/b/:board', ...body, signedIn, (req, res) => {
    const board = boardOk(req, res); if (!board) return;
    try {
      const t = forum.create(board, req.user.name, req.body?.title, req.body?.text);
      if (!String(board).startsWith('game:')) tell('thread', { id: t.id, board, title: t.title, by: req.user.name }); // games' own boards stay private
      res.json({ thread: t.id });
    } catch (e) { fail400(res, e); }
  });
  app.get('/api/forum/t/:id', signedIn, (req, res) => {
    const t = threadOk(req, res); if (!t) return;
    const w = who();
    res.set('Cache-Control', 'no-cache').json({
      ...forum.summary(t), boardName: boardName(t.board, req.user), mod: canMod(req.user, t.board), reactions: REACTIONS,
      posts: t.posts.map((p) => ({ ...p, author: w(p.by), mine: p.by === req.user.name })),
    });
  });
  app.post('/api/forum/t/:id/reply', ...body, signedIn, (req, res) => {
    const t = threadOk(req, res); if (!t) return;
    try { res.json({ post: forum.reply(t.id, req.user.name, req.body?.text).id }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/forum/t/:id/:post/edit', ...body, signedIn, (req, res) => {
    const t = threadOk(req, res); if (!t) return;
    const p = forum.post(t.id, req.params.post);
    if (!p) return res.status(404).json({ error: 'That post has gone' });
    if (p.by !== req.user.name) return res.status(403).json({ error: 'You can only change your own posts' });
    try { forum.edit(t.id, p.id, req.body?.text); res.json({ ok: true }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/forum/t/:id/:post/delete', jsonOnly, signedIn, (req, res) => {
    const t = threadOk(req, res); if (!t) return;
    const p = forum.post(t.id, req.params.post);
    if (!p) return res.status(404).json({ error: 'That post has gone' });
    if (p.by !== req.user.name && !canMod(req.user, t.board)) return res.status(403).json({ error: 'You can only delete your own posts' });
    try { res.json({ removed: forum.remove(t.id, p.id) }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/forum/t/:id/:post/react', ...body, signedIn, (req, res) => {
    const t = threadOk(req, res); if (!t) return;
    try { res.json({ reactions: forum.react(t.id, req.params.post, req.user.name, String(req.body?.emoji || '')) }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/forum/t/:id/settings', ...body, signedIn, (req, res) => {
    const t = threadOk(req, res); if (!t) return;
    if (!canMod(req.user, t.board)) return res.status(403).json({ error: 'Only admins (or the game’s GM) can do that' });
    try { forum.set(t.id, { pinned: req.body?.pinned, locked: req.body?.locked }); res.json({ ok: true }); } catch (e) { fail400(res, e); }
  });

  // ---------- people's profiles: who they are, what they've played, earned and made ----------
  app.get('/api/people/:name', signedIn, (req, res) => {
    const u = accounts.user(String(req.params.name || ''));
    if (!u) return res.status(404).json({ error: "There's nobody here by that name" });
    const { ids } = achievementsOf(u);
    const when = Object.fromEntries((u.achLog || []).map((a) => [a.id, a.at]));
    const st = u.stats || {};
    const games = gamesOf(u);
    const shared = Object.keys(u.games || {}).filter((g) => req.user.games[g]); // games you're both in
    const dice = progressOf(u);
    res.set('Cache-Control', 'no-cache').json({
      name: u.name, avatar: u.avatar || null, admin: !!u.admin, since: u.created || null, lastPlayed: u.lastPlayed || null,
      title: u.title && ids.includes(u.title) ? ACHIEVEMENTS.find((a) => a.id === u.title) : null,
      profile: { bio: '', contact: '', timezone: '', systems: [], ...(u.profile || {}) },
      hours: (u.playMs || 0) / 3600e3,
      games: games.length, sessions: games.reduce((a, g) => a + g.sessions, 0), gmSessions: games.filter((g) => g.gm).reduce((a, g) => a + g.sessions, 0),
      together: shared.map((g) => gameSummary(g, req.user).title || g),
      stats: { rolls: st.rolls || 0, d20: st.d20 || 0, average: st.d20 ? Math.round((st.d20Sum / st.d20) * 10) / 10 : null, nat20: st.nat20 || 0, nat1: st.nat1 || 0 },
      dice: { unlocked: dice.unlocked, of: LADDER.length },
      kudos: Object.entries(u.kudos || {}).sort((a, b) => b[1] - a[1]).map(([tag, n]) => ({ tag, n })), mvp: u.mvp || 0,
      achievements: ACHIEVEMENTS.map(({ id, icon, name, text }) => ({ id, icon, name, text, at: when[id] || null, earned: ids.includes(id) })),
      modules: modules.market(req.user.name).filter((m) => m.author === u.name && !m.origin),
      streak: streakOf(u.weekMs),
      followers: accounts.followersOf(u.name).length, following: Object.keys(u.follows || {}).length,
      youFollow: !!req.user.follows?.[u.name],
      card: u.card ? { image: u.card.image, name: u.card.name || '', system: u.card.system || '' } : null,
      hall: hall ? hall.inducted().filter((e) => e.player === u.name).map((e) => ({ id: e.id, name: e.name, system: e.system, gameTitle: e.gameTitle, portrait: e.portrait })) : [],
      you: u.name === req.user.name,
    });
  });
  app.post('/api/people/:name/follow', ...body, signedIn, (req, res) => {
    try {
      const on = req.body?.on !== false;
      accounts.follow(req.user.name, String(req.params.name || ''), on);
      const them = accounts.user(String(req.params.name));
      if (on) announceAchievements(them.name); // ten followers is an achievement
      res.json({ following: on, followers: accounts.followersOf(them.name).length });
    } catch (e) { fail400(res, e); }
  });
  app.post('/api/me/title', ...body, signedIn, (req, res) => {
    try { accounts.setTitle(req.user.name, req.body?.id ? String(req.body.id) : null); res.json({ ok: true }); } catch (e) { fail400(res, e); }
  });

  // ---------- your account: details, notifications wanted, devices, and leaving ----------
  app.get('/api/me/account', signedIn, (req, res) => res.json({ user: accounts.publicUser(req.user), devices: accounts.sessionsOf(req.user.name) }));
  app.post('/api/me/profile', ...body, signedIn, (req, res) => {
    try { res.json({ profile: accounts.setProfile(req.user.name, req.body || {}) }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/me/notification-settings', ...body, signedIn, (req, res) => {
    try { res.json({ notePrefs: accounts.setNotePrefs(req.user.name, req.body || {}) }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/me/logout-others', jsonOnly, signedIn, (req, res) => {
    accounts.endOtherSessions(req.user.name, readCookie(req.get('cookie')));
    res.json({ devices: accounts.sessionsOf(req.user.name) });
  });
  app.post('/api/me/delete', ...body, signedIn, (req, res) => {
    if (!accounts.login(req.user.name, String(req.body?.password || ''))) return res.status(403).json({ error: 'That password is wrong' });
    if (req.user.admin && accounts.listUsers().filter((u) => u.admin).length === 1 && accounts.listUsers().length > 1) {
      return res.status(400).json({ error: "You're the only admin: make someone else an admin first (People)" });
    }
    const photo = req.user.avatar;
    try { accounts.deleteUser(req.user.name); dropOldPhoto(photo); } catch (e) { return fail400(res, e); }
    res.set('Set-Cookie', sessionCookie('', { maxAge: 0, secure: secure(req) }));
    res.json({ ok: true });
  });

  // ---------- the Hall of Heroes: inducted characters for everyone signed in, the Fallen archive for each game ----------
  // An entry inducted into the Hall can be read by anyone signed in on the server; one that wasn't (the Fallen archive)
  // by that game's members, its player and admins. Tributes come from that game's members and the player.
  const inGame = (u, e) => !!(u.admin || u.games?.[e.room] || e.player === u.name);
  const canSeeEntry = (u, e) => e.status === 'inducted' || inGame(u, e);
  const canModEntry = (u, e) => !!(u.admin || u.games?.[e.room] === 'gm');
  const hallCard = (e, u) => ({
    id: e.id, room: e.room, gameTitle: e.gameTitle || e.room, name: e.name, system: e.system, portrait: e.portrait, card: e.card, facts: e.facts,
    player: e.player, years: e.years, sessions: e.sessions, epitaph: e.epitaph, remembered: e.remembered, diedAt: e.diedAt,
    status: e.status, vote: e.vote, voteLine: voteLine(e), look: hallLook(e.room), tributes: e.tributes.length, yours: inGame(u, e),
  });
  const pokeTable = (room) => { const r = rooms.get(room); if (r) for (const s of r.sockets) s.emit('plus:hall', { changed: true }); };
  app.get('/api/hall', signedIn, (req, res) => {
    const u = req.user;
    const inducted = hall.inducted().map((e) => hallCard(e, u));
    const archive = hall.all().filter((e) => e.status !== 'inducted' && inGame(u, e)).sort((a, b) => b.diedAt - a.diedAt).map((e) => hallCard(e, u));
    res.set('Cache-Control', 'no-cache').json({ inducted, archive, looks: LOOKS, avatars: accounts.avatars() });
  });
  app.get('/api/hall/:id', signedIn, (req, res) => {
    const e = hall.get(String(req.params.id));
    if (!e || !canSeeEntry(req.user, e)) return res.status(404).json({ error: 'There’s no such entry in the Hall' });
    const av = accounts.avatars();
    res.set('Cache-Control', 'no-cache').json({
      entry: { ...hallCard(e, req.user), tributes: e.tributes.map((t) => ({ ...t, avatar: av[t.by] || null, mine: t.by === req.user.name })) },
      canTribute: inGame(req.user, e), canMod: canModEntry(req.user, e), kinds: TRIBUTE_KINDS, playerAvatar: av[e.player] || null,
    });
  });
  app.post('/api/hall/:id/tribute', ...body, signedIn, (req, res) => {
    const e = hall.get(String(req.params.id));
    if (!e || !canSeeEntry(req.user, e)) return res.status(404).json({ error: 'There’s no such entry in the Hall' });
    if (!inGame(req.user, e)) return res.status(403).json({ error: 'Only people from that game can leave a tribute' });
    try { const t = hall.addTribute(e.id, req.user.name, req.body || {}); pokeTable(e.room); res.json({ tribute: t }); } catch (er) { fail400(res, er); }
  });
  app.post('/api/hall/:id/tribute/:tid/edit', ...body, signedIn, (req, res) => {
    const e = hall.get(String(req.params.id));
    if (!e || !canSeeEntry(req.user, e)) return res.status(404).json({ error: 'There’s no such entry in the Hall' });
    try { const t = hall.editTribute(e.id, String(req.params.tid), req.user.name, req.body || {}); pokeTable(e.room); res.json({ tribute: t }); } catch (er) { fail400(res, er); }
  });
  app.post('/api/hall/:id/tribute/:tid/delete', jsonOnly, signedIn, (req, res) => {
    const e = hall.get(String(req.params.id));
    if (!e || !canSeeEntry(req.user, e)) return res.status(404).json({ error: 'There’s no such entry in the Hall' });
    try { hall.deleteTribute(e.id, String(req.params.tid), req.user.name, canModEntry(req.user, e)); pokeTable(e.room); res.json({ ok: true }); } catch (er) { fail400(res, er); }
  });

  // ---------- the Hall of Infamy: the same rules for villains (Rogues' gallery = that game's members) ----------
  const infamyCard = (e, u) => ({
    id: e.id, room: e.room, gameTitle: e.gameTitle || e.room, name: e.name, system: e.system, portrait: e.portrait, card: e.card, facts: e.facts,
    player: e.player, epitaph: e.epitaph, remembered: e.remembered, fate: e.fate || '', foe: e.foe || '', defeats: e.defeats || 1, returned: e.returned || null,
    diedAt: e.diedAt, status: e.status, vote: e.vote, voteLine: infamyLine(e), look: infamyLook(e.room), tributes: e.tributes.length, yours: inGame(u, e), villain: true,
  });
  const pokeInfamy = (room) => { const r = rooms.get(room); if (r) for (const s of r.sockets) s.emit('plus:infamy', { changed: true }); };
  const villainFor = (req, res) => {
    const e = infamy.get(String(req.params.id));
    if (!e || !canSeeEntry(req.user, e)) { res.status(404).json({ error: 'There’s no such villain in the Hall' }); return null; }
    return e;
  };
  app.get('/api/infamy', signedIn, (req, res) => {
    const u = req.user;
    const inducted = infamy.inducted().map((e) => infamyCard(e, u));
    const archive = infamy.all().filter((e) => e.status !== 'inducted' && inGame(u, e)).sort((a, b) => b.diedAt - a.diedAt).map((e) => infamyCard(e, u));
    res.set('Cache-Control', 'no-cache').json({ inducted, archive, looks: INFAMY_LOOKS, avatars: accounts.avatars() });
  });
  app.get('/api/infamy/:id', signedIn, (req, res) => {
    const e = villainFor(req, res);
    if (!e) return;
    const av = accounts.avatars();
    res.set('Cache-Control', 'no-cache').json({
      entry: { ...infamyCard(e, req.user), tributes: e.tributes.map((t) => ({ ...t, avatar: av[t.by] || null, mine: t.by === req.user.name })) },
      canTribute: inGame(req.user, e), canMod: canModEntry(req.user, e), kinds: GRUDGE_KINDS, playerAvatar: av[e.player] || null,
    });
  });
  app.post('/api/infamy/:id/tribute', ...body, signedIn, (req, res) => {
    const e = villainFor(req, res);
    if (!e) return;
    if (!inGame(req.user, e)) return res.status(403).json({ error: 'Only people from that game can leave a grudge' });
    try { const t = infamy.addTribute(e.id, req.user.name, req.body || {}); pokeInfamy(e.room); res.json({ tribute: t }); } catch (er) { fail400(res, er); }
  });
  app.post('/api/infamy/:id/tribute/:tid/edit', ...body, signedIn, (req, res) => {
    const e = villainFor(req, res);
    if (!e) return;
    try { const t = infamy.editTribute(e.id, String(req.params.tid), req.user.name, req.body || {}); pokeInfamy(e.room); res.json({ tribute: t }); } catch (er) { fail400(res, er); }
  });
  app.post('/api/infamy/:id/tribute/:tid/delete', jsonOnly, signedIn, (req, res) => {
    const e = villainFor(req, res);
    if (!e) return;
    try { infamy.deleteTribute(e.id, String(req.params.tid), req.user.name, canModEntry(req.user, e)); pokeInfamy(e.room); res.json({ ok: true }); } catch (er) { fail400(res, er); }
  });

  app.get('/api/me/notifications', signedIn, (req, res) => res.set('Cache-Control', 'no-cache').json(notesFor(req.user)));
  app.post('/api/me/notifications/read', jsonOnly, signedIn, (req, res) => { accounts.markNotesRead(req.user.name); res.json({ ok: true }); });

  // ---------- profile photos ----------
  // The browser crops and shrinks the photo first (and that drops a phone photo's location), so they're small.
  const avatarUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });
  const photoKind = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png'
    : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null);
  const dropOldPhoto = (url) => { if (url) fs.rm(path.join(UPLOAD_DIR, path.basename(url)), { force: true }, () => {}); };
  app.post('/api/me/avatar', signedIn, (req, res, next) => avatarUpload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'That photo is too big — try a smaller one' : "That photo didn't upload" }) : next())), (req, res) => {
    const kind = req.file && photoKind(req.file.buffer);
    if (!kind) return res.status(400).json({ error: 'Choose a photo (JPEG, PNG or WebP)' });
    const name = `${crypto.randomBytes(12).toString('hex')}.${kind}`;
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(path.join(UPLOAD_DIR, name), req.file.buffer);
    try { dropOldPhoto(accounts.setAvatar(req.user.name, `/uploads/${name}`)); } catch (e) { return fail400(res, e); }
    res.json({ avatar: `/uploads/${name}` });
  });
  app.post('/api/me/avatar/delete', jsonOnly, signedIn, (req, res) => {
    dropOldPhoto(accounts.setAvatar(req.user.name, null));
    res.json({ ok: true });
  });
  // ---------- the designers on your account: your dice everywhere, dice sets, tokens ----------
  const designUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
  app.post('/api/me/upload', signedIn, (req, res, next) => designUpload.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'That picture is too big (10 MB at most)' : "That picture didn't upload" }) : next())), (req, res) => {
    const kind = req.file && photoKind(req.file.buffer);
    if (!kind) return res.status(400).json({ error: 'Choose a picture (JPEG, PNG or WebP)' });
    const name = `${crypto.randomBytes(12).toString('hex')}.${kind}`;
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    fs.writeFileSync(path.join(UPLOAD_DIR, name), req.file.buffer);
    res.json({ url: `/uploads/${name}` });
  });
  const lockedFor = (u) => (progressOf ? progressOf(u).locked : {});
  app.get('/api/me/designs', signedIn, (req, res) => {
    const u = req.user;
    res.set('Cache-Control', 'no-cache').json({
      dice: DS.cleanDiceStyle(u.diceDefault) || null, sets: DS.cleanDiceSets(u.diceSets), tokens: TS.cleanTokenLib(u.tokens), locked: lockedFor(u),
    });
  });
  // the core's token art library (pictures the admins added), for the token designer on your account
  app.get('/api/me/token-art', signedIn, (req, res) => {
    const idx = core.tokenArt?.index() || { collections: [], items: [] };
    res.set('Cache-Control', 'no-cache').json({ ...idx, canManage: false });
  });
  app.post('/api/me/dice', ...body, signedIn, (req, res) => {
    const style = req.body?.style == null ? null : DS.cleanDiceStyle(req.body.style);
    if (req.body?.style != null && !style) return res.status(400).json({ error: "Those dice don't look right — pick a colour and try again" });
    const locked = lockedFor(req.user);
    const m = style && DS.materialsIn(style).find((k) => locked[k]);
    if (m) return res.status(400).json({ error: `${DS.FINISHES[m].label} isn't unlocked yet: ${locked[m]}` });
    accounts.setDiceDefault(req.user.name, style);
    res.json({ style });
  });
  app.post('/api/me/dice-sets', ...body, signedIn, (req, res) => {
    const sets = DS.cleanDiceSets(req.body?.sets);
    accounts.setDiceSets(req.user.name, sets);
    res.json({ sets });
  });
  app.post('/api/me/theme', ...body, signedIn, (req, res) => {
    const theme = String(req.body?.theme || 'none');
    if (!TH.THEME_IDS.includes(theme)) return res.status(400).json({ error: 'Pick one of the themes' });
    accounts.setTheme(req.user.name, theme);
    res.json({ theme });
  });
  app.post('/api/me/tokens', ...body, signedIn, (req, res) => {
    const tokens = TS.cleanTokenLib(req.body?.tokens);
    accounts.setTokens(req.user.name, tokens);
    res.json({ tokens });
  });

  // ----- character cards (the core's card designer, on the Character cards page) -----
  const CARD_PIC = /^\/uploads\/[a-f0-9]{16,40}\.png$/;
  /** A card from the browser, made safe: { image, design }, or null if the picture isn't one of ours. */
  const cleanCard = (x) => {
    const image = typeof x?.image === 'string' && CARD_PIC.test(x.image) && fs.existsSync(path.join(UPLOAD_DIR, path.basename(x.image))) ? x.image : null;
    return image ? { image, design: CARDS.cleanCardDesign(x.design) } : null;
  };
  // your vault characters with their sheets, for the designer
  app.get('/api/vault/full', signedIn, (req, res) => res.set('Cache-Control', 'no-cache').json({ characters: vault.list(req.user.name), card: req.user.card || null }));
  app.post('/api/vault/:id/card', ...body, signedIn, (req, res) => {
    const card = req.body?.clear ? null : cleanCard(req.body);
    if (!card && !req.body?.clear) return res.status(400).json({ error: "That card didn't save — try again" });
    try {
      const c = vault.setCard(req.user.name, req.params.id, card);
      if (req.user.card?.character === c.id && card) accounts.setCard(req.user.name, { ...req.user.card, ...card, name: c.name, system: c.system });
      res.json({ ok: true });
    } catch (e) { fail400(res, e); }
  });
  // the card on your profile and your requests to join games
  app.post('/api/me/card', ...body, signedIn, (req, res) => {
    if (req.body?.clear) { accounts.setCard(req.user.name, null); return res.json({ card: null }); }
    const card = cleanCard(req.body);
    if (!card) return res.status(400).json({ error: "That card didn't save — try again" });
    const c = req.body?.character ? vault.get(req.user.name, String(req.body.character)) : null;
    const full = { ...card, name: clip(c?.name, 80), system: clip(c?.system, 20), character: c?.id || null, at: Date.now() };
    accounts.setCard(req.user.name, full);
    res.json({ card: full });
  });

  // ----- server plugins (serverplugins.js): admins only, since they run on the server -----
  if (serverPlugins) {
    const pluginZip = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
    const pluginList = () => ({ plugins: serverPlugins.list(), events: SP_EVENTS });
    app.get('/api/admin/plugins', ...adminOnly, (req, res) => res.set('Cache-Control', 'no-cache').json(pluginList()));
    app.post('/api/admin/plugins', ...adminOnly, (req, res, next) => pluginZip.single('file')(req, res, (err) => (err ? res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'That plugin is too big (limit 5 MB)' : "That plugin didn't upload" }) : next())), async (req, res) => {
      if (!req.file) return res.status(400).json({ error: 'Choose a plugin (.zip)' });
      try { const m = await serverPlugins.install(req.file.buffer); log(`  ${req.user.name} installed the server plugin ${m.id} ${m.version}`); res.json({ installed: m.name, ...pluginList() }); } catch (e) { fail400(res, e); }
    });
    app.post('/api/admin/plugins/:id', ...body, ...adminOnly, async (req, res) => {
      try {
        if (req.body && 'settings' in req.body) await serverPlugins.setSettings(req.params.id, req.body.settings || {});
        if (req.body && 'enabled' in req.body) await serverPlugins.setEnabled(req.params.id, !!req.body.enabled);
        res.json(pluginList());
      } catch (e) { fail400(res, e); }
    });
    app.post('/api/admin/plugins/:id/test', jsonOnly, ...adminOnly, async (req, res) => {
      if (!serverPlugins.loaded.has(req.params.id)) return res.status(400).json({ error: 'Switch it on first' });
      try { const n = await serverPlugins.emit('test', {}, req.params.id); res.json({ ok: true, handled: n }); } catch (e) { res.status(400).json({ error: e.message || String(e) }); }
    });
    app.post('/api/admin/plugins/:id/remove', jsonOnly, ...adminOnly, async (req, res) => {
      try { await serverPlugins.remove(req.params.id); res.json(pluginList()); } catch (e) { fail400(res, e); }
    });
  }

  app.get('/api/avatars', signedIn, (req, res) => res.set('Cache-Control', 'no-cache').json({ avatars: accounts.avatars() }));

  app.get('/api/games/:room', ...manager, (req, res) => {
    res.json({ members: accounts.membersOf(req.params.room), invites: accounts.invitesFor(req.params.room) });
  });

  app.post('/api/games/:room/invites', ...body, ...manager, (req, res) => {
    try { res.json(accounts.createInvite(req.params.room, req.body?.role === 'gm' ? 'gm' : 'player', req.user.name)); } catch (e) { fail400(res, e); }
  });

  app.post('/api/games/:room/invites/:code/revoke', jsonOnly, ...manager, (req, res) => {
    if (accounts.invite(req.params.code)?.room === req.params.room) accounts.revokeInvite(req.params.code);
    res.json({ ok: true });
  });

  // add someone who already has an account, change their role, or take them out of the game (role: null)
  app.post('/api/games/:room/members', ...body, ...manager, (req, res) => {
    const role = req.body?.role ?? null;
    try {
      if (!accounts.user(req.body?.name)) throw new Error('No one has that name — send them an invite link instead');
      accounts.setRole(req.body.name, req.params.room, role);
      res.json({ members: accounts.membersOf(req.params.room) });
    } catch (e) { fail400(res, e); }
  });

  // ----- admin: the server edition's own page (version, updates, backups) -----
  const SE = opts.serverEdition;
  // write any campaign that's waiting to be saved, then exit: the service starts us again
  const flushAndExit = (code) => {
    for (const room of rooms.values()) {
      if (!room.saveTimer) continue;
      clearTimeout(room.saveTimer);
      try { fs.writeFileSync(path.join(ROOMS_DIR, `${room.id}.json`), JSON.stringify(persisted(room))); } catch { /* keep going */ }
    }
    process.exit(code);
  };
  if (SE) {
    let lastCheck = null, updating = null;
    const started = Date.now();
    app.get('/api/admin/server', ...adminOnly, (req, res) => {
      res.json({ version: PLUS_VERSION, core: VERSION, platform: SE.platform, started, dataDir: DATA_DIR, backups: listBackups(DATA_DIR).slice(0, 14), lastCheck, updating, tunnel: quickTunnel ? quickTunnel.state : null });
    });
    app.post('/api/admin/server/check', jsonOnly, ...adminOnly, async (req, res) => {
      try { lastCheck = { at: Date.now(), ...(await checkForUpdate({ repo: SE.repo, current: PLUS_VERSION, platform: SE.platform, token: SE.token })) }; res.json(lastCheck); } catch (e) { fail400(res, e); }
    });
    app.post('/api/admin/server/update', jsonOnly, ...adminOnly, async (req, res) => {
      if (updating) return res.status(409).json({ error: 'Already updating' });
      try {
        const check = lastCheck?.newer && lastCheck.url ? lastCheck : await checkForUpdate({ repo: SE.repo, current: PLUS_VERSION, platform: SE.platform, token: SE.token });
        if (!check.newer || !check.url) return res.status(400).json({ error: check.message || `You're on the latest version (${PLUS_VERSION})` });
        updating = { version: check.latest, at: Date.now() };
        log(`  Downloading Lantern ${check.latest}…`);
        // back up first, then download; the service restarts us and start.mjs swaps the new version in
        backupNow(DATA_DIR, { keep: SE.backupDays ?? 14 });
        const got = await downloadUpdate({ url: check.url, root: SE.root, token: SE.token });
        res.json({ ok: true, version: got.version, restarting: true });
        log(`  Restarting into ${got.version}…`);
        setTimeout(() => flushAndExit(3), 800).unref?.();
      } catch (e) { updating = null; fail400(res, e); }
    });
    app.post('/api/admin/server/backup', jsonOnly, ...adminOnly, (req, res) => {
      try { const r = backupNow(DATA_DIR, { keep: SE.backupDays ?? 14 }); res.json({ ok: true, files: r.files, backups: listBackups(DATA_DIR).slice(0, 14) }); } catch (e) { fail400(res, e); }
    });
    app.post('/api/admin/server/restart', jsonOnly, ...adminOnly, (req, res) => {
      res.json({ ok: true });
      setTimeout(() => flushAndExit(3), 500).unref?.();
    });
  }

  // ----- admin -----
  app.get('/api/admin/users', ...adminOnly, (req, res) => {
    res.json({ users: accounts.listUsers(), campaigns: listCampaigns(DATA_DIR).map((c) => c.id), openSignup: accounts.openSignup });
  });
  // disk space: how much each account uses, and how full the drive is (storage.js)
  const storage = storageCounter(() => ({
    dataDir: DATA_DIR,
    users: accounts.data.users,
    docs: (() => { try { return library.docs || []; } catch { return []; } })(),
    mods: modules.mods,
    chars: vault.store.data.chars,
    titles: Object.fromEntries(listCampaigns(DATA_DIR).map((c) => [c.id, c.title || c.name || c.id])),
  }));
  app.get('/api/admin/storage', ...adminOnly, (req, res) => {
    try { res.set('Cache-Control', 'no-cache').json(storage(req.query.fresh === '1')); } catch (e) { fail400(res, e); }
  });
  app.get('/api/me/storage', signedIn, (req, res) => {
    try {
      const r = storage();
      const mine = r.users.find((u) => u.name.toLowerCase() === req.user.name.toLowerCase()) || { name: req.user.name, bytes: 0, account: 0, vault: 0, modules: 0, pdfs: 0, games: [] };
      res.set('Cache-Control', 'no-cache').json({ at: r.at, drive: r.drive, total: r.total, me: mine });
    } catch (e) { fail400(res, e); }
  });
  app.post('/api/admin/settings', ...body, ...adminOnly, (req, res) => {
    if ('openSignup' in (req.body || {})) accounts.setOpenSignup(!!req.body.openSignup);
    res.json({ openSignup: accounts.openSignup });
  });
  app.post('/api/admin/users', ...body, ...adminOnly, (req, res) => {
    try { const u = accounts.createUser(req.body?.name, req.body?.password, { admin: !!req.body?.admin }); res.json({ user: accounts.publicUser(u) }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/admin/users/:name/password', ...body, ...adminOnly, (req, res) => {
    try { accounts.setPassword(req.params.name, req.body?.password); res.json({ ok: true }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/admin/users/:name/admin', ...body, ...adminOnly, (req, res) => {
    try { accounts.setAdmin(req.params.name, !!req.body?.admin); res.json({ ok: true }); } catch (e) { fail400(res, e); }
  });
  app.post('/api/admin/users/:name/delete', jsonOnly, ...adminOnly, (req, res) => {
    if (req.params.name.toLowerCase() === req.user.name.toLowerCase()) return res.status(400).json({ error: "You can't delete yourself" });
    const photo = accounts.user(req.params.name)?.avatar;
    try { accounts.deleteUser(req.params.name); dropOldPhoto(photo); res.json({ ok: true }); } catch (e) { fail400(res, e); }
  });
}
