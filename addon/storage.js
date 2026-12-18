// How much of the server's disk each account is using (People ▸ Disk space, and your own on the Account page).
//
// Everything under DATA_DIR is counted once. A file belongs to whatever uses it:
//   rooms/<game>.*              that game (its save, thumbnail)
//   library/<pdf>.*             the game it was added in (core 0.50.0 records it), else the games it's shared in
//   modules/<id>/…              the module's author
//   uploads/<file>              everything that mentions /uploads/<file>: games (their save), accounts (photo,
//                               cards, dice and token designs), vault characters, published modules
// A game's share goes to its GMs (split if there are several); a file used by several things is split between
// them, so the totals add up to what's on the disk. Whatever nobody uses is listed apart (backups, the bin,
// token art, pictures no game uses any more).
import fs from 'node:fs';
import path from 'node:path';

const UPLOAD_REF = /\/uploads\/([A-Za-z0-9][\w.-]{0,120})/g;

/** The /uploads/ file names mentioned anywhere in some text. */
export function uploadRefs(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(UPLOAD_REF)) out.add(m[1]);
  return out;
}

/** Every file under `dir`, as { rel (with /), size }. Links aren't followed. */
export function walkFiles(dir) {
  const out = [];
  const go = (abs, rel) => {
    let list;
    try { list = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const a = path.join(abs, e.name), r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) go(a, r);
      else if (e.isFile()) { try { out.push({ rel: r, size: fs.statSync(a).size }); } catch { /* gone */ } }
    }
  };
  go(dir, '');
  return out;
}

/** The drive DATA_DIR is on: { total, free } in bytes, or null where Node can't tell. */
export function driveOf(dir) {
  try {
    const s = fs.statfsSync(dir);
    return { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch { return null; }
}

const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
const readJson = (f, fallback) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; } };
const UNLINKED = { uploads: 'Pictures and sounds no game uses', 'token-art': 'Token art library', backups: 'Backups', deleted: 'Deleted games (the bin)', library: 'PDFs not linked to a game', modules: 'Modules by deleted accounts', rooms: 'Games with no GM' };

/**
 * The report. users: accounts.json's users ({ key: { name, games: { room: role } } });
 * docs: the PDF library's documents; mods: modules.json's modules; chars: vault.json's characters by user;
 * titles: { room: title }.
 */
export function storageReport({ dataDir, users = {}, docs = [], mods = {}, chars = {}, titles = {}, files = null, now = Date.now() }) {
  files ||= walkFiles(dataDir);
  const sizes = new Map(files.map((f) => [f.rel, f.size]));
  const holders = new Map(); // file → Set of 'game:<id>' | 'user:<name>' | 'vault:<name>' | 'module:<id>'
  const hold = (rel, h) => { if (!sizes.has(rel)) return; if (!holders.has(rel)) holders.set(rel, new Set()); holders.get(rel).add(h); };
  const uploadsOf = (text, h) => { for (const n of uploadRefs(text)) hold(`uploads/${n}`, h); };

  // games: their files in rooms/, and the uploads their saves mention
  const games = new Set();
  for (const { rel } of files) {
    const m = /^rooms\/([^/.]+)\./.exec(rel);
    if (!m) continue;
    games.add(m[1]);
    hold(rel, `game:${m[1]}`);
    if (rel === `rooms/${m[1]}.json`) uploadsOf(readText(path.join(dataDir, rel)), `game:${m[1]}`);
  }
  // PDFs: where they were added, else where they're shared
  const libFiles = new Map();
  for (const { rel } of files) {
    const m = /^library\/([^/.]+)\./.exec(rel);
    if (m) { if (!libFiles.has(m[1])) libFiles.set(m[1], []); libFiles.get(m[1]).push(rel); }
  }
  for (const d of docs) {
    if (!d?.id) continue;
    const where = d.room ? [d.room, ...(d.rooms || [])] : (d.rooms || Object.keys(d.share || {}));
    const hs = where.length ? where.map((r) => `game:${r}`) : d.by ? [`user:${d.by}`] : [];
    for (const rel of libFiles.get(d.id) || []) for (const h of hs) hold(rel, h);
  }
  // modules: their folder, and the uploads their snapshots mention
  for (const { rel } of files) {
    const m = /^modules\/([^/]+)\//.exec(rel);
    if (!m || !mods[m[1]]) continue;
    hold(rel, `module:${m[1]}`);
    if (rel.endsWith('.json')) uploadsOf(readText(path.join(dataDir, rel)), `module:${m[1]}`);
  }
  // accounts and vaults
  for (const u of Object.values(users)) if (u?.name) uploadsOf(JSON.stringify(u), `user:${u.name}`);
  const vaultBytes = {};
  for (const [name, list] of Object.entries(chars)) {
    const text = JSON.stringify(list || []);
    uploadsOf(text, `vault:${name}`);
    vaultBytes[name] = Buffer.byteLength(text);
  }

  // who each holder belongs to
  const byKey = new Map(Object.values(users).filter((u) => u?.name).map((u) => [u.name.toLowerCase(), u.name]));
  const gmsOf = (room) => Object.values(users).filter((u) => u?.games?.[room] === 'gm').map((u) => u.name).sort();
  const ownersOf = (h) => {
    const [kind, id] = [h.slice(0, h.indexOf(':')), h.slice(h.indexOf(':') + 1)];
    if (kind === 'game') return gmsOf(id);
    if (kind === 'module') { const a = mods[id]?.author; return a && byKey.has(a.toLowerCase()) ? [byKey.get(a.toLowerCase())] : []; }
    return byKey.has(id.toLowerCase()) ? [byKey.get(id.toLowerCase())] : [];
  };

  const people = new Map();
  const person = (name) => {
    if (!people.has(name)) people.set(name, { name, bytes: 0, account: 0, vault: 0, modules: 0, pdfs: 0, games: new Map() });
    return people.get(name);
  };
  for (const u of Object.values(users)) if (u?.name) person(u.name);
  const unlinked = {};
  const orphanGames = new Map();
  let total = 0;
  for (const { rel, size } of files) {
    total += size;
    const hs = [...(holders.get(rel) || [])];
    const top = rel.split('/')[0];
    if (!hs.length) {
      const k = rel === 'vault.json' ? 'vault' : UNLINKED[top] ? top : 'lantern';
      unlinked[k] = (unlinked[k] || 0) + size;
      continue;
    }
    const each = size / hs.length;
    for (const h of hs) {
      const owners = ownersOf(h);
      if (!owners.length) {
        const k = h.startsWith('game:') ? 'rooms' : h.startsWith('module:') ? 'modules' : top;
        unlinked[k] = (unlinked[k] || 0) + each;
        if (h.startsWith('game:')) orphanGames.set(h.slice(5), (orphanGames.get(h.slice(5)) || 0) + each);
        continue;
      }
      const part = each / owners.length;
      for (const o of owners) {
        const p = person(o);
        p.bytes += part;
        if (h.startsWith('game:')) {
          const id = h.slice(5);
          const g = p.games.get(id) || { id, title: titles[id] || id, bytes: 0, pdfs: 0, gms: gmsOf(id).length };
          g.bytes += part;
          if (top === 'library') { g.pdfs += part; p.pdfs += part; }
          p.games.set(id, g);
        } else if (h.startsWith('module:')) p.modules += part;
        else if (h.startsWith('vault:')) p.vault += part;
        else { p.account += part; if (top === 'library') p.pdfs += part; }
      }
    }
  }
  // vault.json itself, shared out by how much of it is each person's
  if (unlinked.vault) {
    const all = Object.values(vaultBytes).reduce((a, b) => a + b, 0);
    if (all) {
      for (const [name, b] of Object.entries(vaultBytes)) {
        const real = byKey.get(name.toLowerCase());
        if (!real) continue;
        const share = (unlinked.vault * b) / all;
        const p = person(real); p.vault += share; p.bytes += share;
        unlinked.vault -= share;
      }
    }
    if (unlinked.vault < 1) delete unlinked.vault;
  }
  const round = (n) => Math.round(n);
  const usersOut = [...people.values()].map((p) => ({
    name: p.name, bytes: round(p.bytes), account: round(p.account), vault: round(p.vault), modules: round(p.modules), pdfs: round(p.pdfs),
    games: [...p.games.values()].map((g) => ({ ...g, bytes: round(g.bytes), pdfs: round(g.pdfs) })).sort((a, b) => b.bytes - a.bytes),
  })).sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
  return {
    at: now,
    drive: driveOf(dataDir),
    total,
    files: files.length,
    users: usersOut,
    unlinked: Object.entries(unlinked).map(([k, b]) => ({ key: k, label: UNLINKED[k] || (k === 'vault' ? 'Character vault' : 'Lantern itself (accounts, forum, settings)'), bytes: round(b) }))
      .filter((x) => x.bytes > 0).sort((a, b) => b.bytes - a.bytes),
    orphanGames: [...orphanGames].map(([id, b]) => ({ id, title: titles[id] || id, bytes: round(b) })).sort((a, b) => b.bytes - a.bytes),
  };
}

/** A report kept for a couple of minutes: walking a big data folder isn't free. */
export function storageCounter(load, { ttl = 120_000 } = {}) {
  let last = null;
  return (fresh = false) => {
    if (!fresh && last && Date.now() - last.at < ttl) return last;
    last = storageReport(load());
    return last;
  };
}
