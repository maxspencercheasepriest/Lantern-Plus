// Player accounts for an always-on Lantern server: logins, which games each person is in, and invite links.
//
// Off unless the server is started with ACCOUNTS=1 (or startServer({ accounts: true })). The desktop app's
// Host/Join flow doesn't use it. Everything lives in DATA_DIR/accounts.json:
//   users:    { [lowercase name]: { name, salt, hash, admin, games: { [room]: 'gm' | 'player' }, created } }
//   sessions: { [sha256 of token]: { user, expires } }       (the token itself is only ever in the cookie)
//   invites:  { [code]: { room, role, by, created, expires } }
// A person's account name is the name they appear as in games, so character sheets owned by that name
// (including ones made before accounts were switched on) are theirs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { rollStats } from './achievements.js';
import { seasonOf, weekOf, trimWeeks } from './seasons.js';

export const SESSION_SHORT = 12 * 3600 * 1000;      // "remember me" off
export const SESSION_LONG = 60 * 24 * 3600 * 1000;  // "remember me" on: 60 days
export const INVITE_LIFE = 14 * 24 * 3600 * 1000;
const ROLES = ['gm', 'player'];

const key = (name) => String(name || '').trim().toLowerCase();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export function cleanAccountName(n) {
  const s = String(n ?? '').replace(/\s+/g, ' ').trim();
  if (s.length < 2 || s.length > 32) return null;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} '._-]*$/u.test(s)) return null;
  return s;
}
export const NOTE_KINDS = ['game', 'event', 'poll', 'newevent', 'update', 'dice', 'achievement', 'review', 'request', 'answer', 'reply', 'mention', 'follower', 'following', 'hall', 'tribute', 'infamy'];
const AVATAR = /^\/uploads\/[a-f0-9]{16,40}\.(png|jpe?g|webp)$/;
export const okRoom = (r) => typeof r === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(r);

export function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  return { salt, hash };
}
function passwordMatches(user, password) {
  const { hash } = hashPassword(password, user.salt);
  const a = Buffer.from(hash, 'hex'), b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export function checkPasswordStrength(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Passwords need at least 8 characters';
  if (pw.length > 200) return 'That password is too long';
  return null;
}

export class Accounts {
  constructor(dataDir, { now = () => Date.now() } = {}) {
    this.file = path.join(dataDir, 'accounts.json');
    this.now = now;
    this.data = { users: {}, sessions: {}, invites: {} };
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* first run */ }
    this.prune();
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
    fs.renameSync(tmp, this.file);
  }

  prune() {
    const t = this.now();
    for (const [k, s] of Object.entries(this.data.sessions)) if (s.expires < t || !this.data.users[s.user]) delete this.data.sessions[k];
    for (const [k, i] of Object.entries(this.data.invites)) if (i.expires < t) delete this.data.invites[k];
  }

  get needsSetup() { return Object.keys(this.data.users).length === 0; }
  /** Can people make their own account from the login page (without an invite)? Off unless an admin turns it on. */
  get openSignup() { return !!this.data.settings?.openSignup; }
  setOpenSignup(on) { this.data.settings = { ...(this.data.settings || {}), openSignup: !!on }; this.save(); }
  user(name) { return this.data.users[key(name)] || null; }
  publicUser(u) {
    return u && { name: u.name, admin: !!u.admin, avatar: u.avatar || null, profile: { bio: '', contact: '', timezone: '', systems: [], ...(u.profile || {}) }, notePrefs: Object.fromEntries(NOTE_KINDS.map((k) => [k, u.notePrefs?.[k] !== false])), games: { ...u.games }, created: u.created || null, playMs: u.playMs || 0, gameMs: { ...(u.gameMs || {}) }, lastPlayed: u.lastPlayed || null, theme: u.theme || 'none' };
  }
  /** A profile photo: an /uploads/ picture, or null to go back to the letter. Returns the photo it replaced. */
  setAvatar(name, url) {
    const u = this.user(name);
    if (!u) throw new Error('No such person');
    if (url !== null && !AVATAR.test(url)) throw new Error("That photo didn't save — try another");
    const old = u.avatar || null;
    if (url) u.avatar = url; else delete u.avatar;
    this.save();
    return old;
  }
  /** Dice materials newly earned, with when: for the notifications list. Returns the ones added. */
  logDice(name, finishes) {
    const u = this.user(name);
    if (!u) return [];
    u.diceLog ||= [];
    const have = new Set(u.diceLog.map((d) => d.finish));
    const add = finishes.filter((f) => !have.has(f));
    if (!add.length) return [];
    const at = this.now();
    for (const f of add) u.diceLog.push({ finish: f, at });
    this.save();
    return add;
  }
  /**
   * Your details: a short about-me, a contact handle (Discord, say), your time zone and the games you like.
   * Shown to GMs when you ask to join their game, and to your fellow players.
   */
  setProfile(name, p = {}) {
    const u = this.user(name);
    if (!u) throw new Error('No such person');
    const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
    const prof = { ...(u.profile || {}) };
    if ('bio' in p) prof.bio = clip(p.bio, 500);
    if ('contact' in p) prof.contact = clip(p.contact, 80);
    if ('timezone' in p) prof.timezone = /^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){0,2}$/.test(String(p.timezone || '')) ? String(p.timezone) : '';
    if ('systems' in p) prof.systems = (Array.isArray(p.systems) ? p.systems : []).map((x) => String(x)).filter((x) => /^[a-z0-9]{2,12}$/.test(x)).slice(0, 12);
    u.profile = prof;
    this.save();
    return prof;
  }
  /** Which kinds of notification someone wants (all, unless they've turned some off). */
  setNotePrefs(name, prefs = {}) {
    const u = this.user(name);
    if (!u) throw new Error('No such person');
    u.notePrefs = Object.fromEntries(NOTE_KINDS.map((k) => [k, prefs[k] !== false]));
    this.save();
    return u.notePrefs;
  }
  /** Devices someone is logged in on (sessions), and logging all but this one out. */
  sessionsOf(name) { return Object.values(this.data.sessions).filter((s) => s.user === key(name)).length; }
  endOtherSessions(name, token) {
    const keep = typeof token === 'string' ? sha(token) : '';
    for (const [k, s] of Object.entries(this.data.sessions)) if (s.user === key(name) && k !== keep) delete this.data.sessions[k];
    this.save();
  }
  /** A roll at the table, into someone's dice stats (see achievements.js `rollStats`). Saved at most every 30 s. */
  addRoll(name, result) {
    const u = this.user(name);
    if (!u) return null;
    u.stats = rollStats(u.stats, result);
    if (!this.rollSave) this.rollSave = setTimeout(() => { this.rollSave = null; this.save(); }, 30e3);
    this.rollSave.unref?.();
    return u.stats;
  }
  /** A session's wrap-up: kudos received and given, and MVP wins (shown on profiles, and for achievements). */
  recordWrapup({ kudos = [], mvp = [] }) {
    for (const k of kudos) {
      const to = this.user(k.to), from = this.user(k.from);
      if (to) { to.kudos ||= {}; to.kudos[k.tag] = (to.kudos[k.tag] || 0) + 1; }
      if (from) from.kudosGiven = (from.kudosGiven || 0) + 1;
    }
    for (const name of mvp) { const u = this.user(name); if (u) u.mvp = (u.mvp || 0) + 1; }
    this.save();
  }
  /** Achievements newly earned, with when. Returns the ones added. */
  logAchievements(name, ids) {
    const u = this.user(name);
    if (!u) return [];
    u.achLog ||= [];
    const have = new Set(u.achLog.map((a) => a.id));
    const add = ids.filter((id) => !have.has(id));
    if (!add.length) return [];
    const at = this.now();
    for (const id of add) u.achLog.push({ id, at });
    this.save();
    return add;
  }
  /** The achievement someone shows as their title (one they've earned), or none. */
  setTitle(name, id) {
    const u = this.user(name);
    if (!u) throw new Error('No such person');
    if (id && !(u.achLog || []).some((a) => a.id === id)) throw new Error("You haven't earned that one yet");
    if (id) u.title = id; else delete u.title;
    this.save();
  }
  /** Notifications: everything older than this has been seen. */
  markNotesRead(name) { const u = this.user(name); if (!u) return; u.notesRead = this.now(); this.save(); }
  /** The dice materials someone has been told about (so each unlock is announced once). */
  setDiceSeen(name, list) { const u = this.user(name); if (!u) return; u.diceSeen = list; this.save(); }
  /** Your saved dice sets (the core's dice designer cleans them before they get here). */
  setDiceSets(name, list) { const u = this.user(name); if (!u) return; u.diceSets = Array.isArray(list) ? list.slice(0, 12) : []; this.save(); }
  /** Your dice in any game where you haven't picked some there (from the dice designer on your account). */
  setDiceDefault(name, style) { const u = this.user(name); if (!u) return; if (style) u.diceDefault = style; else delete u.diceDefault; this.save(); }
  /** The look of Your games: artwork either side of the page (public/js/themes.js). */
  setTheme(name, theme) { const u = this.user(name); if (!u) return; if (theme && theme !== 'none') u.theme = theme; else delete u.theme; this.save(); }
  /** The character card on your profile ({ image, design, name, system }, checked by routes.js), or null for none. */
  setCard(name, card) { const u = this.user(name); if (!u) return; if (card) u.card = card; else delete u.card; this.save(); }
  /** Your tokens from the token designer (cleaned by the core's tokenstyle.js before they get here). */
  setTokens(name, list) { const u = this.user(name); if (!u) return; u.tokens = Array.isArray(list) ? list.slice(0, 40) : []; this.save(); }
  /** Everyone's photo, by name: for the table and the people lists. */
  avatars() {
    return Object.fromEntries(Object.values(this.data.users).filter((u) => u.avatar).map((u) => [u.name, u.avatar]));
  }
  /** Time someone spent at a game's table (counted by the server while they're joined). */
  addPlayTime(name, room, ms) {
    const u = this.user(name);
    if (!u || !(ms > 0)) return;
    const now = this.now();
    u.playMs = (u.playMs || 0) + ms;
    u.gameMs = u.gameMs || {};
    if (okRoom(room)) u.gameMs[room] = (u.gameMs[room] || 0) + ms;
    // time running a game (it counts extra towards the dice), each week (streaks) and each season (seasonal dice)
    if (okRoom(room) && u.games?.[room] === 'gm') u.gmMs = (u.gmMs || 0) + ms;
    const wk = weekOf(now);
    u.weekMs = trimWeeks({ ...(u.weekMs || {}), [wk]: (u.weekMs?.[wk] || 0) + ms });
    const se = seasonOf(now).key;
    u.seasonMs = { ...(u.seasonMs || {}), [se]: (u.seasonMs?.[se] || 0) + ms };
    u.lastPlayed = now;
    this.save();
  }
  /** Follow someone (or stop): you hear when they publish a module, post an event or look for players. */
  follow(name, other, on = true) {
    const u = this.user(name), o = this.user(other);
    if (!u || !o) throw new Error("There's nobody here by that name");
    if (u === o) throw new Error("You can't follow yourself");
    u.follows = { ...(u.follows || {}) };
    if (on) u.follows[o.name] ||= this.now(); else delete u.follows[o.name];
    this.save();
    return Object.keys(u.follows);
  }
  /** Who follows someone: [{ name, at }], newest first. */
  followersOf(name) {
    const n = this.user(name)?.name;
    if (!n) return [];
    return Object.values(this.data.users).filter((u) => u.follows?.[n]).map((u) => ({ name: u.name, at: u.follows[n] })).sort((a, b) => b.at - a.at);
  }
  listUsers() {
    return Object.values(this.data.users).map((u) => this.publicUser(u)).sort((a, b) => a.name.localeCompare(b.name));
  }

  createUser(name, password, { admin = false } = {}) {
    const clean = cleanAccountName(name);
    if (!clean) throw new Error('Names are 2–32 letters, numbers or spaces');
    if (this.user(clean)) throw new Error('That name is already taken');
    const weak = checkPasswordStrength(password);
    if (weak) throw new Error(weak);
    const u = { name: clean, ...hashPassword(password), admin: !!admin, games: {}, created: this.now() };
    this.data.users[key(clean)] = u;
    this.save();
    return u;
  }

  setPassword(name, password) {
    const u = this.user(name);
    if (!u) throw new Error('No such person');
    const weak = checkPasswordStrength(password);
    if (weak) throw new Error(weak);
    Object.assign(u, hashPassword(password));
    // a new password signs that person out everywhere
    for (const [k, s] of Object.entries(this.data.sessions)) if (s.user === key(name)) delete this.data.sessions[k];
    this.save();
  }

  deleteUser(name) {
    const gone = this.user(name);
    if (!gone) throw new Error('No such person');
    delete this.data.users[key(name)];
    for (const u of Object.values(this.data.users)) if (u.follows?.[gone.name]) delete u.follows[gone.name];
    this.prune();
    this.save();
  }

  setAdmin(name, admin) {
    const u = this.user(name);
    if (!u) throw new Error('No such person');
    if (!admin && u.admin && this.listUsers().filter((x) => x.admin).length === 1) throw new Error("There has to be at least one admin");
    u.admin = !!admin;
    this.save();
  }

  setRole(name, room, role) {
    const u = this.user(name);
    if (!u) throw new Error('No such person');
    if (!okRoom(room)) throw new Error('Game names: lowercase letters, numbers and dashes');
    if (role === null || role === undefined || role === '') delete u.games[room];
    else if (ROLES.includes(role)) u.games[room] = role;
    else throw new Error('Role is gm or player');
    this.save();
  }

  roleIn(name, room) { return this.user(name)?.games?.[room] || null; }
  canManage(name, room) { const u = this.user(name); return !!u && (u.admin || u.games[room] === 'gm'); }
  membersOf(room) {
    return Object.values(this.data.users).filter((u) => u.games[room]).map((u) => ({ name: u.name, role: u.games[room], avatar: u.avatar || null }))
      .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === 'gm' ? -1 : 1));
  }
  // a game nobody is in yet can be claimed by whoever creates it
  roomTaken(room) { return Object.values(this.data.users).some((u) => u.games[room]); }

  // ----- logging in -----
  login(name, password) {
    const u = this.user(name);
    // same work whether or not the name exists, so timing doesn't reveal who has an account
    if (!u) { hashPassword(password); return null; }
    return passwordMatches(u, password) ? u : null;
  }

  startSession(name, remember) {
    const token = crypto.randomBytes(32).toString('base64url');
    const life = remember ? SESSION_LONG : SESSION_SHORT;
    this.data.sessions[sha(token)] = { user: key(name), expires: this.now() + life, remember: !!remember };
    this.prune();
    this.save();
    return { token, maxAge: life };
  }

  sessionUser(token) {
    if (typeof token !== 'string' || !token) return null;
    const s = this.data.sessions[sha(token)];
    if (!s || s.expires < this.now()) return null;
    return this.data.users[s.user] || null;
  }

  endSession(token) {
    if (typeof token !== 'string') return;
    if (delete this.data.sessions[sha(token)]) this.save();
  }

  // ----- invites -----
  createInvite(room, role, by) {
    if (!okRoom(room)) throw new Error('Game names: lowercase letters, numbers and dashes');
    if (!ROLES.includes(role)) throw new Error('Role is gm or player');
    const code = crypto.randomBytes(9).toString('base64url');
    this.data.invites[code] = { room, role, by: by || '', created: this.now(), expires: this.now() + INVITE_LIFE };
    this.save();
    return { code, ...this.data.invites[code] };
  }
  invite(code) {
    if (typeof code !== 'string') return null;
    const i = this.data.invites[code];
    return i && i.expires >= this.now() ? i : null;
  }
  invitesFor(room) {
    this.prune();
    return Object.entries(this.data.invites).filter(([, i]) => i.room === room).map(([code, i]) => ({ code, ...i }));
  }
  revokeInvite(code) { if (delete this.data.invites[code]) this.save(); }

  // joining by invite never demotes: a GM who opens a player link stays GM
  redeem(name, code) {
    const i = this.invite(code);
    if (!i) throw new Error('That invite link has expired — ask your GM for a new one');
    const u = this.user(name);
    if (!u) throw new Error('No such person');
    if (u.games[i.room] !== 'gm') u.games[i.room] = i.role;
    this.save();
    return i;
  }
}

// ----- cookies (no dependency needed for one cookie) -----
export const COOKIE = 'lantern_session';
export function readCookie(header, name = COOKIE) {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}
export function sessionCookie(token, { maxAge, secure }) {
  const bits = [`${COOKIE}=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (maxAge === 0) bits.push('Max-Age=0');
  else if (maxAge) bits.push(`Max-Age=${Math.floor(maxAge / 1000)}`);
  if (secure) bits.push('Secure');
  return bits.join('; ');
}
