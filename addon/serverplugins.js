// Server plugins: small add-ons an admin installs on this Lantern Server to connect it to other things (a Discord
// channel, a calendar, a log). Unlike game plugins (the core's plugin.json, which only *describe* a game), these
// are code that runs inside the server, so only admins can install them, and the People window says so.
//
// A server plugin is a folder (zipped to install) with:
//   plugin.json   { "kind": "server", "id": "discord", "name": "Discord", "version": "1.0", "about": "…",
//                   "settings": [ { "key": "webhook", "label": "Webhook address", "type": "secret" | "text" | "url" | "check" | "select", "options": […], "help": "…", "default": … } ] }
//   server.mjs    export default function setup(lantern) {
//                   lantern.on('join', ({ name, room, title }) => …);      // see EVENTS for what each carries
//                   return { stop() {} };                                   // optional
//                 }
// `lantern` = { on(event, fn), settings (this plugin's), log(text), fetch (with a 10 s limit), server: { version, name } }.
// A handler may be async; each gets 10 seconds, and a failure is shown in the People window, never at the table.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { unzipSync } from 'fflate';

/** What a plugin can listen for, and what each event carries. */
export const EVENTS = {
  join: 'someone joins a game: { name, room, title, isGM, first } — first: nobody had been at that table for 3 hours',
  roll: 'a roll anyone could see: { name, room, title, label, expr, total, flags } — flags like nat20, nat1, crit, fumble',
  achievement: 'someone earns an achievement: { name, icon, title, text }',
  dice: 'someone unlocks dice: { name, finishes }',
  wrapup: 'a session\'s awards are in: { room, title, text }',
  nextSession: 'a game\'s next session is set from a date poll: { room, title, at }',
  event: 'a new event to sign up for: { id, title, at, by, seats }',
  module: 'a module is published to the marketplace: { id, title, author }',
  thread: 'a new forum thread on a public board: { id, board, title, by }',
  memorial: 'a character is inducted into the Hall of Fallen Heroes: { id, name, player, room, title, epitaph, unanimous }',
  infamy: 'a villain is voted into the Hall of Infamy: { id, name, room, title, fate, foe, unanimous }',
  test: 'the Send a test button in the People window: {}',
};
const SETTING_TYPES = ['text', 'secret', 'url', 'check', 'select'];
const QUIET = 3 * 3600e3; // a table nobody's been at for this long counts as a new session starting
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

/** A server plugin's plugin.json, made safe (throws with what to fix). */
export function cleanServerManifest(m) {
  if (!m || typeof m !== 'object' || m.kind !== 'server') throw new Error('That isn’t a server plugin (its plugin.json needs "kind": "server"). Game plugins go in Library ▸ Plugins at a table.');
  const id = String(m.id || '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(id)) throw new Error('plugin.json needs an "id": lower-case letters, numbers and dashes');
  const name = clip(m.name, 60);
  if (!name) throw new Error('plugin.json needs a "name"');
  return {
    kind: 'server', id, name, version: clip(m.version, 20) || '1', author: clip(m.author, 60), about: clip(m.about, 600),
    settings: (Array.isArray(m.settings) ? m.settings : []).slice(0, 30).map((s) => {
      if (!s || !/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/.test(s.key)) return null;
      const type = SETTING_TYPES.includes(s.type) ? s.type : 'text';
      const out = { key: s.key, label: clip(s.label, 60) || s.key, type, help: clip(s.help, 200) };
      if (type === 'select') out.options = (Array.isArray(s.options) ? s.options : []).slice(0, 20).map((o) => clip(o, 40)).filter(Boolean);
      if ('default' in s) out.default = type === 'check' ? !!s.default : clip(s.default, 300);
      return out;
    }).filter(Boolean),
  };
}

/** Settings from the People window, against the plugin's list (secrets left blank keep what was there). */
export function cleanSettings(schema, input = {}, old = {}) {
  const out = {};
  for (const s of schema) {
    const v = input[s.key];
    if (s.type === 'check') out[s.key] = !!v;
    else if (s.type === 'secret' && (v === undefined || v === '')) out[s.key] = old[s.key] ?? '';
    else if (s.type === 'select') out[s.key] = s.options.includes(v) ? v : s.options[0] || '';
    else if (s.type === 'url') { const u = clip(v, 500); out[s.key] = !u || /^https?:\/\/[^\s]+$/i.test(u) ? u : old[s.key] ?? ''; }
    else out[s.key] = clip(v, 500);
  }
  return out;
}

export class ServerPlugins {
  /** builtins: folders shipped with Lantern Plus (each has plugin.json + server.mjs). */
  constructor({ dataDir, builtins = [], log = console.log, version = '' }) {
    this.dir = path.join(dataDir, 'server-plugins');
    this.file = path.join(dataDir, 'server-plugins.json');
    this.builtins = builtins;
    this.log = log;
    this.version = version;
    this.loaded = new Map(); // id → { handlers: Map(event → [fn]), stop }
    this.status = new Map(); // id → { error, lastError, lastAt, sent }
    this.lastSeen = new Map(); // room → when someone was last at it (for join.first)
    try { this.state = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.state = {}; }
    this.state.enabled ||= {};
    this.state.settings ||= {};
  }

  save() { fs.writeFileSync(this.file, JSON.stringify(this.state, null, 1)); }

  /** Every plugin on the server: [{ dir, manifest, builtin }]. */
  all() {
    const out = [];
    const read = (dir, builtin) => {
      try { out.push({ dir, builtin, manifest: cleanServerManifest(JSON.parse(fs.readFileSync(path.join(dir, 'plugin.json'), 'utf8'))) }); } catch { /* not a plugin */ }
    };
    for (const b of this.builtins) read(b, true);
    try { for (const d of fs.readdirSync(this.dir)) if (!this.builtins.some((b) => path.basename(b) === d) && !out.some((p) => p.manifest.id === d)) read(path.join(this.dir, d), false); } catch { /* none installed */ }
    return out;
  }
  find(id) { return this.all().find((p) => p.manifest.id === id) || null; }

  /** For the People window: each plugin with its settings (secrets shown only as set or not) and how it's doing. */
  list() {
    return this.all().map(({ manifest: m, builtin }) => {
      const values = this.state.settings[m.id] || {};
      return {
        ...m, builtin, enabled: !!this.state.enabled[m.id], running: this.loaded.has(m.id),
        values: Object.fromEntries(m.settings.map((s) => [s.key, s.type === 'secret' ? (values[s.key] ? '••••••' : '') : values[s.key] ?? s.default ?? (s.type === 'check' ? false : '')])),
        status: this.status.get(m.id) || {},
      };
    });
  }

  /** Start every plugin that's switched on. */
  async start() { for (const p of this.all()) if (this.state.enabled[p.manifest.id]) await this.load(p); }

  async load(p) {
    const id = p.manifest.id;
    await this.unload(id);
    const st = { sent: 0 };
    this.status.set(id, st);
    const handlers = new Map();
    const settings = { ...Object.fromEntries(p.manifest.settings.map((s) => [s.key, s.default ?? (s.type === 'check' ? false : '')])), ...(this.state.settings[id] || {}) };
    const api = {
      on: (event, fn) => { if (EVENTS[event] && typeof fn === 'function') handlers.set(event, [...(handlers.get(event) || []), fn]); },
      settings,
      log: (...a) => this.log(`  [${id}] ${a.join(' ')}`),
      fetch: (url, o = {}) => fetch(url, { ...o, signal: AbortSignal.timeout(10_000) }),
      server: { version: this.version },
    };
    try {
      const file = path.join(p.dir, 'server.mjs');
      const mod = await import(`${pathToFileURL(file).href}?v=${fs.statSync(file).mtimeMs}`); // a fresh copy after an update
      const out = typeof mod.default === 'function' ? await mod.default(api) : null;
      this.loaded.set(id, { handlers, stop: typeof out?.stop === 'function' ? out.stop : null });
    } catch (e) {
      st.error = `It didn’t start: ${e.message || e}`;
      this.log(`  Server plugin ${id} didn't start: ${e.message || e}`);
    }
  }

  async unload(id) {
    const p = this.loaded.get(id);
    this.loaded.delete(id);
    try { await p?.stop?.(); } catch { /* it's going anyway */ }
  }

  async stop() { for (const id of [...this.loaded.keys()]) await this.unload(id); }

  async setEnabled(id, on) {
    const p = this.find(id);
    if (!p) throw new Error('No such plugin');
    if (on) this.state.enabled[id] = true; else delete this.state.enabled[id];
    this.save();
    if (on) await this.load(p); else { await this.unload(id); this.status.delete(id); }
  }

  async setSettings(id, input) {
    const p = this.find(id);
    if (!p) throw new Error('No such plugin');
    this.state.settings[id] = cleanSettings(p.manifest.settings, input, this.state.settings[id] || {});
    this.save();
    if (this.state.enabled[id]) await this.load(p);
  }

  /** Install (or update) from a .zip with plugin.json and server.mjs at its top, or one folder down. */
  async install(buf) {
    let unz;
    try { unz = unzipSync(new Uint8Array(buf), { filter: (f) => !f.name.endsWith('/') && !/(^|\/)(__MACOSX|\.DS_Store)(\/|$)/.test(f.name) }); } catch { throw new Error('That isn’t a .zip Lantern can open'); }
    const names = Object.keys(unz);
    const top = names.find((n) => /(^|\/)plugin\.json$/.test(n) && n.split('/').length <= 2);
    if (!top) throw new Error('No plugin.json in that zip');
    const prefix = top.slice(0, -'plugin.json'.length);
    let manifest;
    try { manifest = cleanServerManifest(JSON.parse(Buffer.from(unz[top]).toString('utf8'))); } catch (e) { throw new Error(e instanceof SyntaxError ? `plugin.json has a mistake in it: ${e.message}` : e.message); }
    if (!unz[`${prefix}server.mjs`]) throw new Error('A server plugin needs a server.mjs next to its plugin.json');
    if (this.builtins.some((b) => path.basename(b) === manifest.id)) throw new Error(`“${manifest.id}” is built in: give yours another id`);
    const root = path.join(this.dir, manifest.id), tmp = `${root}.tmp`;
    fs.rmSync(tmp, { recursive: true, force: true });
    let bytes = 0;
    for (const n of names) {
      if (!n.startsWith(prefix)) continue;
      const rel = n.slice(prefix.length).split('/').filter((x) => x && x !== '.' && x !== '..').join('/');
      if (!rel) continue;
      bytes += unz[n].length;
      if (bytes > 5 * 1024 * 1024) { fs.rmSync(tmp, { recursive: true, force: true }); throw new Error('That plugin is too big (limit 5 MB)'); }
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      fs.writeFileSync(path.join(tmp, rel), unz[n]);
    }
    await this.unload(manifest.id);
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    fs.renameSync(tmp, root);
    if (this.state.enabled[manifest.id]) await this.load(this.find(manifest.id));
    return manifest;
  }

  async remove(id) {
    const p = this.find(id);
    if (!p) throw new Error('No such plugin');
    if (p.builtin) throw new Error('Built-in plugins can be switched off, not removed');
    await this.unload(id);
    delete this.state.enabled[id];
    delete this.state.settings[id];
    this.save();
    this.status.delete(id);
    fs.rmSync(p.dir, { recursive: true, force: true });
  }

  /**
   * Tell the plugins something happened. Never throws and never waits: the table doesn't slow down for Discord.
   * `only` sends to one plugin (the test button); it resolves when that's done, with any error.
   */
  emit(event, data = {}, only = null) {
    if (event === 'join') {
      const last = this.lastSeen.get(data.room) || 0;
      data = { ...data, first: Date.now() - last > QUIET };
    }
    if (event === 'join' || event === 'roll') this.lastSeen.set(data.room, Date.now());
    const runs = [];
    for (const [id, p] of this.loaded) {
      if (only && id !== only) continue;
      for (const fn of p.handlers.get(event) || []) {
        const st = this.status.get(id) || {};
        runs.push(Promise.race([
          Promise.resolve().then(() => fn(structuredClone(data))),
          new Promise((_, no) => setTimeout(() => no(new Error('took longer than 10 seconds')), 10_000).unref?.()),
        ]).then(() => { st.lastAt = Date.now(); st.sent = (st.sent || 0) + 1; st.lastError = null; },
          (e) => { st.lastError = `${event}: ${e?.message || e}`; st.lastErrorAt = Date.now(); throw e; }));
      }
    }
    const all = Promise.allSettled(runs);
    return only ? all.then((r) => { const bad = r.find((x) => x.status === 'rejected'); if (bad) throw bad.reason; return r.length; }) : (all.catch(() => {}), undefined);
  }
}
