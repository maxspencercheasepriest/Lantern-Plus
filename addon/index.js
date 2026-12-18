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
import { Hall, cleanBallot, lookFor, LOOKS } from './hall.js';
import { Infamy, infamyLookFor, infamyLine, INFAMY_LOOKS } from './infamy.js';

// the core's character card facts (app/shared in a package, core/shared here)
const HERE0 = path.dirname(fileURLToPath(import.meta.url));
const sharedFile = (f) => [path.join(HERE0, '..', '..', 'shared', f), path.join(HERE0, '..', 'core', 'shared', f)].find((x) => fs.existsSync(x));
const CARDS = await import(pathToFileURL(sharedFile('cards.js')).href);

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
  let accounts, modules, vault, lfg, forum, schedule, hall, infamy, stopBackups, quickTunnel, coreRef, serverPlugins;
  /** A game's name for messages: its campaign page title, or its id. */
  const titleOf = (room) => {
    let r = coreRef?.rooms?.get(room);
    if (!r) { try { r = JSON.parse(fs.readFileSync(path.join(coreRef.ROOMS_DIR, `${room}.json`), 'utf8')); } catch { r = null; } }
    return (r && coreRef.normalPage(r.page).title) || room;
  };
  /** A game's save, whether it's open or not (null if it's gone). */
  const roomData = (room) => {
    const r = coreRef?.rooms?.get(room);
    if (r) return r;
    try { return JSON.parse(fs.readFileSync(path.join(coreRef.ROOMS_DIR, `${room}.json`), 'utf8')); } catch { return null; }
  };
  /** The Hall of Heroes look a game's memorial has: the GM's pick, else from its theme or game system. */
  const hallLook = (room) => { const r = roomData(room); return lookFor({ chosen: hall?.chosenLook(room), theme: r?.settings?.theme, ruleset: r?.settings?.ruleset }); };
  /** The Hall of Infamy look a game's villains have. */
  const infamyLook = (room) => { const r = roomData(room); return infamyLookFor({ chosen: infamy?.chosenLook(room), theme: r?.settings?.theme, ruleset: r?.settings?.ruleset }); };
  /** Tell the server plugins (Discord…) something happened. */
  const tell = (event, data) => { try { serverPlugins?.emit(event, data); } catch { /* never the table's problem */ } };
  const wrapups = new Map(); // room → the open end-of-session vote
  const memorials = new Map(); // room → the open memorial vote (who has voted, and the totals; never who voted what)
  const infamyVotes = new Map(); // room → the open Hall of Infamy vote (the same: totals only)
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
      inducted: hall ? hall.inducted().filter((e) => e.player === u.name).length : 0,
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
    ownUploads: true, // props and PDFs a GM adds are theirs alone (Flick, 18 Dec 2026)
    privateFiles: true, // /uploads and /token-art need a login (routes.js), so no shared cache may keep them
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
      hall = new Hall(DATA_DIR);
      infamy = new Infamy(DATA_DIR);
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
      mountRoutes(core, { accounts, modules, vault, lfg, forum, schedule, quickTunnel, opts, PLUS_VERSION, announceDice, progressOf, achievementsOf, announceAchievements, gamesOf, serverPlugins, tell, titleOf, hall, hallLook, infamy, infamyLook });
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
        // anyone who fell tonight comes first: the memorial vote opens alongside the wrap-up
        let memorial = null;
        try { if (!memorials.has(r.id)) memorial = startMemorial(r, null, me().name); } catch { /* nobody to vote */ }
        // and villains brought down tonight: the Hall of Infamy vote opens too
        try { if (!infamyVotes.has(r.id)) memorial = startInfamyVote(r, null, me().name) || memorial; } catch { /* nobody to vote */ }
        if (wrapups.has(r.id)) throw new Error('The wrap-up is already open');
        const players = people(r);
        if (players.length < 2) {
          if (memorial) return ok(ack, { memorial: memorial.id }); // the memorial vote still happens
          throw new Error('A wrap-up needs at least two people at the table');
        }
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

      // ----- the Hall of Heroes: deaths, the memorial vote (anonymous: only totals are kept) -----
      const postChat = (r, msg) => { // like the core's postMessage: into the chat, to everyone, saved
        const m = { id: core.uid(), ts: Date.now(), visibility: 'all', to: [], ...msg };
        r.chat.push(m);
        if (r.chat.length > 500) r.chat.splice(0, r.chat.length - 500);
        for (const s of r.sockets) s.emit('chat', m);
        core.save(r);
      };
      const hallMsg = (text) => ({ kind: 'text', from: 'Hall of Heroes', color: '#b9a27a', isGM: true, text });
      const ballotEntry = (e) => ({ id: e.id, name: e.name, epitaph: e.epitaph, remembered: e.remembered, portrait: e.portrait, card: e.card, facts: e.facts, system: e.system, player: e.player, years: e.years, sessions: e.sessions, round: e.round });
      const voteState = (r) => {
        const v = memorials.get(r.id);
        return v ? { id: v.id, entries: v.ids.map((id) => hall.get(id)).filter(Boolean).map(ballotEntry), voted: v.voted.size, of: v.players.length, players: v.players } : null;
      };
      const sendHall = (r) => { for (const s of r.sockets) s.emit('plus:hall', { changed: true }); };
      const closeMemorial = (r) => {
        const v = memorials.get(r.id);
        if (!v || v.done) return;
        v.done = true;
        clearTimeout(v.timer);
        memorials.delete(r.id);
        const results = v.ids.map((id) => hall.closeVote(id, v.totals[id])).filter(Boolean);
        const lines = results.map((e) => `- **${e.name}**: ${e.status === 'inducted' ? (e.vote.unanimous ? 'inducted unanimously' : `inducted (${e.vote.yes} to ${e.vote.no})`) : `not inducted this time (${e.vote.yes} to ${e.vote.no}); they stay in the Fallen archive`}`);
        if (results.length) {
          postChat(r, hallMsg(`🏛️ The memorial vote is in:\n${lines.join('\n').replace(/\*\*/g, '')}`));
          const page = (r.page = core.normalPage(r.page));
          const d = new Date();
          const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          if (page.log.length < 500) {
            page.log.push({ id: core.uid(), title: `In memoriam · ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`, date: day, text: results.map((e) => `**${e.name}**${e.epitaph ? ` — “${e.epitaph}”` : ''}\n${lines[results.indexOf(e)].replace(/^- \*\*.*?\*\*: /, '')}`).join('\n\n'), by: v.by, at: Date.now(), replies: [] });
            core.sendPage(r); core.save(r);
          }
        }
        for (const s of r.sockets) s.emit('plus:hall:result', { id: v.id, entries: results.map((e) => ({ ...ballotEntry(e), status: e.status, vote: e.vote })) });
        sendHall(r);
        for (const e of results) {
          if (e.status !== 'inducted') continue;
          tell('memorial', { id: e.id, name: e.name, player: e.player, room: r.id, title: titleOf(r.id), epitaph: e.epitaph, unanimous: e.vote.unanimous });
          if (e.player) announceAchievements(e.player);
        }
      };
      /** Open the memorial vote on `ids` (default: this game's deaths waiting for one). Returns the vote, or null. */
      const startMemorial = (r, ids, by) => {
        if (memorials.has(r.id)) throw new Error('The memorial vote is already open');
        const list = ids?.length ? ids : hall.awaitingVote(r.id).map((e) => e.id);
        if (!list.length) return null;
        if (list.some((id) => hall.get(id)?.room !== r.id)) throw new Error('That character isn’t from this game');
        const players = people(r);
        if (!players.length) throw new Error('Nobody signed in is at the table to vote');
        const entries = hall.openVote(list);
        const v = { id: core.uid(), by, ids: entries.map((e) => e.id), players, voted: new Set(), totals: Object.fromEntries(entries.map((e) => [e.id, { yes: 0, no: 0, abstain: 0 }])), done: false };
        v.timer = setTimeout(() => closeMemorial(r), 15 * 60e3);
        v.timer.unref?.();
        memorials.set(r.id, v);
        const state = voteState(r);
        for (const s of r.sockets) s.emit('plus:hall:vote', state);
        sendHall(r);
        return v;
      };
      socket.on('hall:list', guard((p, ack) => {
        const r = room();
        hall.retitle(r.id, core.normalPage(r.page).title);
        ok(ack, { entries: hall.inRoom(r.id), look: hallLook(r.id), chosen: hall.chosenLook(r.id), looks: LOOKS, vote: voteState(r), voted: !!memorials.get(r.id)?.voted.has(me().name) });
      }));
      socket.on('hall:fall', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can mark a character as fallen');
        const r = room();
        const sheet = r.sheets.find((x) => x.id === p.sheetId);
        if (!sheet) throw new Error('No such sheet');
        const d = sheet.data || {};
        let facts = null;
        try { const f = CARDS.cardFacts(sheet.system, d); facts = { subtitle: f.subtitle || '', stats: (f.stats || []).slice(0, 12), extras: (f.extras || []).slice(0, 6) }; } catch { /* a plugin's sheet we can't read */ }
        const e = hall.fall({
          room: r.id, gameTitle: core.normalPage(r.page).title || r.id, sheetId: sheet.id, name: d.name, system: sheet.system,
          portrait: d.portrait, card: d.card, facts, player: sheet.owner, sessions: r.played?.[sheet.owner]?.days?.length || 0,
        }, p, me().name, { wantVote: p.vote !== false });
        if (p.announce !== false) {
          if (e.card) postChat(r, { kind: 'card', from: 'Hall of Heroes', color: '#b9a27a', isGM: true, image: e.card.image, caption: `In memory of ${e.name}`, width: 600, height: 840 });
          postChat(r, hallMsg(`☠️ ${e.name} has fallen.${e.epitaph ? ` “${e.epitaph}”` : ''}${e.wantVote ? ' The table votes at the end of the session on whether they enter the Hall of Heroes.' : ''}`));
        }
        sendHall(r);
        // tell the logic editor (core 0.65.0+): its "Character goes down" trigger, event "dies"
        try { core.logicFire?.(r, 'down', { who: sheet.owner || '', gm: false, npc: false, event: 'dies', sheet: { id: sheet.id, name: d.name || '' } }); } catch { /* an older core */ }
        ok(ack, { id: e.id });
      }));
      socket.on('hall:edit', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can change an entry');
        const e = hall.get(String(p.id || ''));
        if (!e || e.room !== room().id) throw new Error('No such entry');
        hall.edit(e.id, p);
        sendHall(room()); ok(ack);
      }));
      socket.on('hall:delete', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can delete an entry');
        const e = hall.get(String(p.id || ''));
        if (!e || e.room !== room().id) throw new Error('No such entry');
        if (e.status === 'voting') throw new Error('Wait until the vote has closed');
        hall.remove(e.id);
        sendHall(room()); ok(ack);
      }));
      socket.on('hall:look', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can change the look');
        hall.setLook(room().id, String(p.look || 'auto'));
        sendHall(room()); ok(ack, { look: hallLook(room().id) });
      }));
      socket.on('hall:vote:start', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can start the memorial vote');
        const ids = Array.isArray(p.ids) ? p.ids.map(String).slice(0, 20) : null;
        const v = startMemorial(room(), ids, me().name);
        if (!v) throw new Error('Nobody is waiting for a memorial vote');
        ok(ack, { id: v.id });
      }));
      socket.on('hall:vote:cast', guard((p, ack) => {
        const r = room(), v = memorials.get(r.id);
        if (!v || v.id !== p.id) throw new Error('The memorial vote has closed');
        if (!v.players.includes(me().name)) throw new Error('Only people at the table when it started can vote');
        if (v.voted.has(me().name)) throw new Error('You’ve already voted');
        const ballot = cleanBallot(p.choices, v.ids);
        v.voted.add(me().name); // that you voted, so nobody votes twice; your choices only go into the totals
        for (const [id, c] of Object.entries(ballot)) v.totals[id][c]++;
        for (const s of r.sockets) s.emit('plus:hall:progress', { voted: v.voted.size, of: v.players.length });
        ok(ack);
        if (v.voted.size >= v.players.length) closeMemorial(r);
      }));
      socket.on('hall:vote:close', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can close the vote');
        if (!memorials.has(room().id)) throw new Error('The memorial vote has closed');
        closeMemorial(room());
        ok(ack);
      }));

      // ----- the Hall of Infamy: villains brought down, and the table's vote (anonymous: only totals are kept) -----
      const infamyMsg = (text) => ({ kind: 'text', from: 'Hall of Infamy', color: '#a0473c', isGM: true, text });
      const villainEntry = (e) => ({ ...ballotEntry(e), fate: e.fate || '', foe: e.foe || '', defeats: e.defeats || 1, returned: e.returned || null });
      const infamyState = (r) => {
        const v = infamyVotes.get(r.id);
        return v ? { id: v.id, entries: v.ids.map((id) => infamy.get(id)).filter(Boolean).map(villainEntry), voted: v.voted.size, of: v.players.length, players: v.players } : null;
      };
      const sendInfamy = (r) => { for (const s of r.sockets) s.emit('plus:infamy', { changed: true }); };
      const closeInfamyVote = (r) => {
        const v = infamyVotes.get(r.id);
        if (!v || v.done) return;
        v.done = true;
        clearTimeout(v.timer);
        infamyVotes.delete(r.id);
        const results = v.ids.map((id) => infamy.closeVote(id, v.totals[id])).filter(Boolean);
        const lines = results.map((e) => `- ${e.name}: ${e.status === 'inducted' ? (e.vote.unanimous ? 'into the Hall of Infamy, by unanimous vote' : `into the Hall of Infamy (${e.vote.yes} to ${e.vote.no})`) : `not infamous enough this time (${e.vote.yes} to ${e.vote.no}); they stay in the Rogues’ gallery`}`);
        if (results.length) {
          postChat(r, infamyMsg(`💀 The Hall of Infamy vote is in:\n${lines.join('\n')}`));
          const page = (r.page = core.normalPage(r.page));
          const d = new Date();
          const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          if (page.log.length < 500) {
            page.log.push({ id: core.uid(), title: `Hall of Infamy · ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`, date: day, text: results.map((e, i) => `**${e.name}**${e.fate ? ` (${e.fate})` : ''}\n${lines[i].replace(/^- .*?: /, '')}`).join('\n\n'), by: v.by, at: Date.now(), replies: [] });
            core.sendPage(r); core.save(r);
          }
        }
        for (const s of r.sockets) s.emit('plus:infamy:result', { id: v.id, entries: results.map((e) => ({ ...villainEntry(e), status: e.status, vote: e.vote })) });
        sendInfamy(r);
        for (const e of results) if (e.status === 'inducted') tell('infamy', { id: e.id, name: e.name, room: r.id, title: titleOf(r.id), fate: e.fate, foe: e.foe, unanimous: e.vote.unanimous });
      };
      /** Open the Hall of Infamy vote on `ids` (default: this game's villains waiting for one). Returns the vote, or null. */
      const startInfamyVote = (r, ids, by) => {
        if (infamyVotes.has(r.id)) throw new Error('The Hall of Infamy vote is already open');
        const list = ids?.length ? ids : infamy.awaitingVote(r.id).map((e) => e.id);
        if (!list.length) return null;
        if (list.some((id) => infamy.get(id)?.room !== r.id)) throw new Error('That villain isn’t from this game');
        const players = people(r);
        if (!players.length) throw new Error('Nobody signed in is at the table to vote');
        const entries = infamy.openVote(list);
        const v = { id: core.uid(), by, ids: entries.map((e) => e.id), players, voted: new Set(), totals: Object.fromEntries(entries.map((e) => [e.id, { yes: 0, no: 0, abstain: 0 }])), done: false };
        v.timer = setTimeout(() => closeInfamyVote(r), 15 * 60e3);
        v.timer.unref?.();
        infamyVotes.set(r.id, v);
        const state = infamyState(r);
        for (const s of r.sockets) s.emit('plus:infamy:vote', state);
        sendInfamy(r);
        return v;
      };
      const villainOf = (p) => {
        const e = infamy.get(String(p.id || ''));
        if (!e || e.room !== room().id) throw new Error('No such entry');
        return e;
      };
      socket.on('infamy:list', guard((p, ack) => {
        const r = room();
        infamy.retitle(r.id, core.normalPage(r.page).title);
        ok(ack, { entries: infamy.inRoom(r.id).map((e) => ({ ...e, voteLine: infamyLine(e) })), look: infamyLook(r.id), chosen: infamy.chosenLook(r.id), looks: INFAMY_LOOKS, vote: infamyState(r), voted: !!infamyVotes.get(r.id)?.voted.has(me().name) });
      }));
      socket.on('infamy:defeat', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can mark a villain as defeated');
        const r = room();
        const sheet = r.sheets.find((x) => x.id === p.sheetId);
        if (!sheet) throw new Error('No such sheet');
        const d = sheet.data || {};
        let facts = null;
        try { const f = CARDS.cardFacts(sheet.system, d); facts = { subtitle: f.subtitle || '', stats: (f.stats || []).slice(0, 12), extras: (f.extras || []).slice(0, 6) }; } catch { /* a plugin's sheet we can't read */ }
        const again = !!infamy.forSheet(r.id, sheet.id)?.returned;
        const e = infamy.defeat({
          room: r.id, gameTitle: core.normalPage(r.page).title || r.id, sheetId: sheet.id, name: d.name, system: sheet.system,
          portrait: d.portrait, card: d.card, facts, player: sheet.owner, sessions: 0,
        }, p, me().name, { wantVote: p.vote !== false });
        if (p.announce !== false) {
          const how = [e.fate, e.foe ? `by ${e.foe}` : ''].filter(Boolean).join(', ');
          postChat(r, infamyMsg(`💀 ${e.name} has been defeated${again ? ` again (defeat number ${e.defeats})` : ''}${how ? `: ${how}` : ''}.${e.epitaph ? ` Last words: “${e.epitaph}”` : ''}${!again && e.wantVote ? ' The table votes at the end of the session on whether they enter the Hall of Infamy.' : ''}`));
        }
        sendInfamy(r);
        ok(ack, { id: e.id, again });
      }));
      socket.on('infamy:edit', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can change an entry');
        infamy.edit(villainOf(p).id, p);
        sendInfamy(room()); ok(ack);
      }));
      socket.on('infamy:delete', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can delete an entry');
        const e = villainOf(p);
        if (e.status === 'voting') throw new Error('Wait until the vote has closed');
        infamy.remove(e.id);
        sendInfamy(room()); ok(ack);
      }));
      socket.on('infamy:returned', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can say a villain is back');
        const e = infamy.setReturned(villainOf(p).id, p.on !== false, p.note);
        if (e.returned && p.announce !== false) postChat(room(), infamyMsg(`😈 ${e.name} has returned!${e.returned.note ? ` ${e.returned.note}` : ''}`));
        sendInfamy(room()); ok(ack);
      }));
      socket.on('infamy:look', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can change the look');
        infamy.setLook(room().id, String(p.look || 'auto'));
        sendInfamy(room()); ok(ack, { look: infamyLook(room().id) });
      }));
      socket.on('infamy:vote:start', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can start the Hall of Infamy vote');
        const ids = Array.isArray(p.ids) ? p.ids.map(String).slice(0, 20) : null;
        const v = startInfamyVote(room(), ids, me().name);
        if (!v) throw new Error('No villain is waiting for a vote');
        ok(ack, { id: v.id });
      }));
      socket.on('infamy:vote:cast', guard((p, ack) => {
        const r = room(), v = infamyVotes.get(r.id);
        if (!v || v.id !== p.id) throw new Error('The Hall of Infamy vote has closed');
        if (!v.players.includes(me().name)) throw new Error('Only people at the table when it started can vote');
        if (v.voted.has(me().name)) throw new Error('You’ve already voted');
        const ballot = cleanBallot(p.choices, v.ids);
        v.voted.add(me().name); // that you voted, so nobody votes twice; your choices only go into the totals
        for (const [id, c] of Object.entries(ballot)) v.totals[id][c]++;
        for (const s of r.sockets) s.emit('plus:infamy:progress', { voted: v.voted.size, of: v.players.length });
        ok(ack);
        if (v.voted.size >= v.players.length) closeInfamyVote(r);
      }));
      socket.on('infamy:vote:close', guard((p, ack) => {
        if (!me().isGM) throw new Error('Only the GM can close the vote');
        if (!infamyVotes.has(room().id)) throw new Error('The Hall of Infamy vote has closed');
        closeInfamyVote(room());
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

    stop() { stopBackups?.(); quickTunnel?.stop(); forum?.flush(); hall?.flush(); infamy?.flush(); serverPlugins?.stop(); },
  };
}
