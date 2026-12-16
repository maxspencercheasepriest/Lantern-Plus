// Lantern Plus: the add-on that turns the free Lantern core into Lantern Server.
//   import { startServer } from '<core>/server.js';
//   import { lanternPlus } from '<plus>/addon/index.js';
//   startServer({ port, dataDir, addon: lanternPlus({ serverEdition }) });
// The core calls the hooks below (see the `addon` notes in core/server.js): setup() mounts routes and pages,
// join() says who someone is from their login, socket() adds the vault's socket events, playTime() counts
// time at the table onto accounts, stop() shuts the backups and the temporary address down.
import { ServerPlugins } from './serverplugins.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Accounts, readCookie } from './accounts.js';
import { Modules, Vault, Lfg } from './community.js';
import { Forum } from './forum.js';
import { Schedule } from './schedule.js';
import { startBackups, keepQuickTunnel } from './serveredition.js';
import { mountRoutes } from './routes.js';
import { diceProgress, freshUnlocks, LADDER } from './diceunlocks.js';
import { streakOf } from './seasons.js';
import { ACHIEVEMENTS, achievementInput, earned } from './achievements.js';
import { KUDOS, sessionDice, cleanVote, tally, resultsText } from './wrapup.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, '..', 'public');
/**
 * The core's tunnel.js (Cloudflare quick tunnels): next to the core's server.js, which is app/ in a Lantern Server
 * package (we're in app/plus/addon) and core/ in this repo. Loaded when the tunnel starts.
 */
function coreTunnel() {
  const file = [path.join(HERE, '..', '..', 'tunnel.js'), path.join(HERE, '..', 'core', 'tunnel.js')].find((f) => fs.existsSync(f));
  if (!file) throw new Error("Can't find the core's tunnel.js");
  return () => import(pathToFileURL(file).href);
}

export const PLUS_VERSION = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'package.json'), 'utf8')).version;

/**
 * opts.serverEdition: { root, platform, backupDays, repo, token, quickTunnel } when running as Lantern Server
 * (start.mjs); left out for a plain `npm start` with logins.
 */
export function lanternPlus(opts = {}) {
  let accounts, modules, vault, lfg, forum, schedule, stopBackups, quickTunnel, coreRef, serverPlugins;
  /** A game's name for messages: its campaign page title, or its id. */
  const titleOf = (room) => {
    let r = coreRef?.rooms?.get(room);
    if (!r) { try { r = JSON.parse(fs.readFileSync(path.join(coreRef.ROOMS_DIR, `${room}.json`), 'utf8')); } catch { r = null; } }
    return (r && coreRef.normalPage(r.page).title) || room;
  };
  /** Tell the server plugins (Discord…) something happened. */
  const tell = (event, data) => { try { serverPlugins?.emit(event, data); } catch { /* never the table's problem */ } };
  const wrapups = new Map(); // room → the open end-of-session vote
  /** Someone's place on the dice ladder: games and hours from their account, the rest from the marketplace. */
  const progressOf = (u) => {
    const gmSessions = gamesOf(u).filter((g) => g.gm).reduce((a, g) => a + g.sessions, 0);
    const p = diceProgress(u, { ...(modules?.creatorStats(u.name) || {}), gmSessions });
    accounts?.logDice(u.name, p.unlocked); // when each was earned, for the notifications list
    return p;
  };
  /** Tell someone at a table straight away when they've earned new dice (otherwise they hear when they next join). */
  const announceDice = (name) => {
    const u = accounts?.user(name);
    if (!u) return;
    const atTable = [...(coreRef?.io?.sockets?.sockets?.values?.() || [])].filter((s) => s.data?.name === name);
    if (!atTable.length) return;
    const p = progressOf(u);
    const { fresh, seen } = freshUnlocks(p, u.diceSeen);
    if (!fresh.length) return;
    accounts.setDiceSeen(name, seen);
    for (const s of atTable) s.emit('dice:unlocks', { locked: p.locked, next: p.next, fresh });
    tell('dice', { name, finishes: fresh });
  };
  /**
   * Someone's games as achievements see them: [{ room, ruleset, sessions, gm, players }], from each game's record of
   * who played on which days (the core's room.played) and the account's roles. Cached for a minute (rolls check often).
   */
  const gamesCache = new Map();
  const gamesOf = (u) => {
    const hit = gamesCache.get(u.name);
    if (hit && Date.now() - hit.at < 60e3) return hit.games;
    const games = Object.entries(u.games || {}).map(([room, role]) => {
      let r = coreRef?.rooms?.get(room);
      if (!r) { try { r = JSON.parse(fs.readFileSync(path.join(coreRef.ROOMS_DIR, `${room}.json`), 'utf8')); } catch { r = null; } }
      const mine = r?.played?.[u.name];
      return {
        room, ruleset: r?.settings?.ruleset || '', sessions: mine?.days?.length || 0, gm: role === 'gm',
        players: accounts.membersOf(room).filter((m) => m.role === 'player').length,
      };
    });
    gamesCache.set(u.name, { at: Date.now(), games });
    return games;
  };
  /** Which achievements someone has, logging any new ones; returns { ids, input, fresh }. */
  const achievementsOf = (u) => {
    const dice = progressOf(u);
    const input = achievementInput({
      stats: u.stats, hours: (u.playMs || 0) / 3600e3, games: gamesOf(u), creator: modules?.creatorStats(u.name) || {},
      dice: { unlocked: dice.unlocked.length, total: LADDER.length },
      table: { mvp: u.mvp || 0, kudosReceived: Object.values(u.kudos || {}).reduce((a, n) => a + n, 0), kudosGiven: u.kudosGiven || 0 },
      streak: streakOf(u.weekMs).best,
      seasons: ['frost', 'blossom', 'sunburst', 'harvest'].filter((f) => dice.unlocked.includes(f)).length,
      followers: accounts.followersOf(u.name).length,
    });
    const ids = earned(input);
    const fresh = accounts.logAchievements(u.name, ids);
    return { ids, input, fresh };
  };
  /** New achievements: a message at the table straight away (and they're in Notifications either way). */
  const announceAchievements = (name) => {
    const u = accounts?.user(name);
    if (!u) return;
    const { fresh } = achievementsOf(u);
    if (!fresh.length) return;
    const list = fresh.map((id) => ACHIEVEMENTS.find((a) => a.id === id)).map(({ id, icon, name: n, text }) => ({ id, icon, name: n, text }));
    for (const a of list) tell('achievement', { name, icon: a.icon, title: a.name, text: a.text });
    for (const s of coreRef?.io?.sockets?.sockets?.values?.() || []) if (s.data?.name === name) s.emit('plus:achievement', list);
  };

  return {
    home: true, // "/" without a game goes to Your games
    propMaker: true,
    clientScripts: ['/plus/js/plus.js'],

    setup(core) {
      const { app, express, DATA_DIR, UPLOAD_DIR, log } = core;
      coreRef = core;
      // the PDF library is made a little later in the core: reach it when it's needed
      const library = new Proxy({}, { get: (t, k) => { const l = core.library; const v = l[k]; return typeof v === 'function' ? v.bind(l) : v; } });
      accounts = new Accounts(DATA_DIR);
      modules = new Modules(path.join(DATA_DIR, 'modules'), { uploadsDir: UPLOAD_DIR, library });
      vault = new Vault(DATA_DIR);
      lfg = new Lfg(DATA_DIR);
      forum = new Forum(DATA_DIR);
      schedule = new Schedule(DATA_DIR);
      // server plugins (Discord…): admins install and switch them on in the People window
      serverPlugins = new ServerPlugins({ dataDir: DATA_DIR, builtins: [path.join(HERE, 'server-plugins', 'discord')], log, version: PLUS_VERSION });
      serverPlugins.start().catch((e) => log('Server plugins:', e.message));
      const SE = opts.serverEdition;
      if (SE && SE.backupDays !== 0) stopBackups = startBackups(DATA_DIR, { keep: SE.backupDays ?? 14, log });
      if (SE?.quickTunnel) quickTunnel = keepQuickTunnel({ port: core.PORT, dataDir: DATA_DIR, log, tunnel: coreTunnel() });

      // our pages and browser files
      app.use('/plus', express.static(PUBLIC, { setHeaders: (res) => res.set('Cache-Control', 'no-cache') })); // re-checked, so updates never mix old and new scripts
      // and under the core's per-start address, which the pages are pointed at (an older core without it: as before)
      core.versioned?.('/plus', PUBLIC);
      for (const page of ['home.html', 'lfg.html']) {
        app.get(`/${page}`, (req, res) => {
          const html = fs.readFileSync(path.join(PUBLIC, page), 'utf8');
          res.type('html').set('Cache-Control', 'no-cache').send(core.stampPage ? core.stampPage(html) : html);
        });
      }
      mountRoutes(core, { accounts, modules, vault, lfg, forum, schedule, quickTunnel, opts, PLUS_VERSION, announceDice, progressOf, achievementsOf, announceAchievements, gamesOf, serverPlugins, tell, titleOf });
    },

    /** Who's joining: from their login, and only into a game that's theirs. */
    join({ socket, payload, room }) {
      const u = accounts.sessionUser(readCookie(socket.handshake.headers.cookie) || payload.session);
      if (!u) return { error: 'Log in first' };
      const role = accounts.roleIn(u.name, room);
      if (!role) return { error: "You're not in that game — ask its GM for an invite link" };
      tell('join', { name: u.name, room, title: titleOf(room), isGM: role === 'gm' });
      return { name: u.name, isGM: role === 'gm' };
    },

    /** Time at the table, onto the account; crossing a line on the dice ladder tells them at the table. */
    playTime(name, room, ms) {
      accounts?.addPlayTime(name, room, ms);
      gamesCache.delete(name);
      announceDice(name);
      announceAchievements(name);
    },

    /** Every roll at the table: into the roller's dice stats, then any achievements it earns (a first natural 20…). */
    rolled({ name, room, result, label, secret }) {
      if (result && !secret) tell('roll', { name, room, title: titleOf(room), label: label || '', expr: result.expr, total: result.total, flags: result.flags || [] });
      if (!accounts?.user(name) || !result) return;
      accounts.addRoll(name, result);
      announceAchievements(name);
    },

    /** Dice materials still to earn (the core's Dice tab), and any earned since they last joined a table. */
    // the core's token art library: only admins add or remove packs (everyone signed in can use them)
    canManageArt(name) { return !!accounts?.user(name)?.admin; },
    // Lantern Connect: every GM may send requests to addresses on the internet; only admins may reach this server's
    // own network (the house the server sits in: its router, NAS, Home Assistant).
    connectPolicy(name) { return { use: true, local: !!accounts?.user(name)?.admin }; },
    diceUnlocks(name, { joining } = {}) {
      const u = accounts?.user(name);
      if (!u) return null;
      const p = progressOf(u);
      const out = { locked: p.locked, next: p.next, fresh: [] };
      if (joining) {
        const { fresh, seen } = freshUnlocks(p, u.diceSeen);
        if (fresh.length) { accounts.setDiceSeen(name, seen); out.fresh = fresh; }
      }
      return out;
    },

    /** Saved sets from the core's dice designer, kept with your login so they follow you (the core cleans them). */
    diceSets: {
      get: (name) => accounts?.user(name)?.diceSets || [],
      set: (name, list) => accounts?.setDiceSets(name, list),
    },
    /** Tokens from the core's token designer, kept with your login. */
    tokens: {
      get: (name) => accounts?.user(name)?.tokens || [],
      set: (name, list) => accounts?.setTokens(name, list),
    },
    /** The dice you chose on your account: used in any game where you haven't picked dice there. */
    defaultDice: (name) => accounts?.user(name)?.diceDefault || null,

    /** The character vault's socket events, and the end-of-session wrap-up. */
    socket({ socket, guard, ok, me, room, core }) {
      // ----- end of session: kudos, MVP, best moment and best death, tonight's dice -----
      const people = (r) => [...new Set([...r.sockets].map((s) => s.data?.name).filter((n) => n && accounts.user(n)))];
      const finish = (r) => {
        const w = wrapups.get(r.id);
        if (!w || w.done) return;
        w.done = true;
        clearTimeout(w.timer);
        wrapups.delete(r.id);
        const res = tally(w.votes);
        const dice = sessionDice(r.chat, w.since);
        accounts.recordWrapup(res);
        // into the campaign log, where the session write-ups live
        const page = (r.page = core.normalPage(r.page));
        const d = new Date();
        const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        if (res.voters && page.log.length < 500) {
          page.log.push({ id: core.uid(), title: `Session awards · ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`, date: day, text: resultsText(res, dice), by: w.by, at: Date.now(), replies: [] });
          core.sendPage(r); core.save(r);
        }
        for (const s of r.sockets) s.emit('plus:wrapup:result', { id: w.id, ...res, dice });
        if (res.voters) tell('wrapup', { room: r.id, title: titleOf(r.id), text: resultsText(res, dice) });
        for (const n of new Set([...w.players, ...res.kudos.map((k) => k.to)])) announceAchievements(n);
      };
      socket.on('plus:wrapup:start', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can end the session');
        const r = room();
        if (wrapups.has(r.id)) throw new Error('The wrap-up is already open');
        const players = people(r);
        if (players.length < 2) throw new Error('A wrap-up needs at least two people at the table');
        const since = Date.now() - 6 * 3600e3; // tonight: the last six hours of rolls
        const w = { id: core.uid(), by: me().name, players, votes: new Map(), since, done: false };
        w.timer = setTimeout(() => finish(r), 15 * 60e3); // closes by itself after a quarter of an hour
        w.timer.unref?.();
        wrapups.set(r.id, w);
        const dice = sessionDice(r.chat, since);
        for (const s of r.sockets) s.emit('plus:wrapup', { id: w.id, players, kudos: KUDOS, dice, gm: w.by });
        ok(ack, { id: w.id });
      }));
      socket.on('plus:wrapup:vote', guard((p, ack) => {
        const r = room(), w = wrapups.get(r.id);
        if (!w || w.id !== p.id) throw new Error('Voting has closed');
        if (!w.players.includes(me().name)) throw new Error('Only people at the table when it started can vote');
        w.votes.set(me().name, cleanVote(p, me().name, w.players));
        for (const s of r.sockets) if (s.data?.isGM) s.emit('plus:wrapup:progress', { voted: w.votes.size, of: w.players.length });
        ok(ack);
        if (w.votes.size >= w.players.length) finish(r);
      }));
      socket.on('plus:wrapup:finish', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can close the voting');
        const r = room();
        if (!wrapups.has(r.id)) throw new Error('Voting has closed');
        finish(r);
        ok(ack);
      }));

      socket.on('vault:list', guard((p, ack) => {
        ok(ack, { characters: vault.list(me().name).map(({ data, ...c }) => c) });
      }));
      socket.on('vault:save', guard((p, ack) => {
        const r = room();
        const s = r.sheets.find((x) => x.id === p.id);
        if (!s) throw new Error('No such sheet');
        if (!core.canEditSheet(s, me())) throw new Error('You can only save your own characters');
        const c = vault.save(me().name, s, { room: r.id, roomTitle: core.normalPage(r.page).title || r.id });
        ok(ack, { id: c.id, name: c.name });
      }));
      socket.on('vault:add', guard((p, ack) => {
        const r = room();
        const c = vault.get(me().name, String(p.id || ''));
        if (!c) throw new Error("That character isn't in your vault");
        const sheet = { id: core.uid(), owner: me().name, shared: false, system: c.system, data: core.cleanSheetData(c.data || {}), updated: Date.now() };
        r.sheets.push(sheet);
        core.sendSheets(r); core.save(r); ok(ack, { id: sheet.id });
      }));
    },

    stop() { stopBackups?.(); quickTunnel?.stop(); forum?.flush(); serverPlugins?.stop(); },
  };
}
