// The community side of Lantern Server (logins on): the marketplace of modules, each person's library and
// character vault, and looking-for-group listings. Everything is kept as JSON in DATA_DIR; the pictures, music
// and PDFs a module uses stay where they already are (uploads/ and library/) and are only copied on export.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const newId = () => crypto.randomBytes(6).toString('hex');
const clone = (x) => JSON.parse(JSON.stringify(x ?? null));
const clip = (s, n) => String(s ?? '').replace(/\r/g, '').trim().slice(0, n);
export const EXPORT_LIMIT = 2 * 1024 ** 3; // 2 GB: a module with its PDFs

/** A JSON file with a fresh shape, written atomically. */
class JsonFile {
  constructor(file, fresh) {
    this.file = file;
    this.fresh = fresh;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try { this.data = { ...fresh(), ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { this.data = fresh(); }
  }
  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }
}

// ---------- modules: a campaign or scenario, ready to start again and again ----------

/** Every uploaded file a saved game (or module) points at: maps, tokens, handouts, music. */
export function assetsOf(obj) {
  const out = new Set();
  const re = /\/uploads\/([\w-]{8,64}\.[a-z0-9]{2,5})/gi;
  let m;
  const s = JSON.stringify(obj ?? null);
  while ((m = re.exec(s))) out.add(m[1]);
  return [...out];
}

/**
 * What a module keeps of a prepared game: everything the GM set up, nothing the group did. `gms` are the game's
 * GMs (their sheets are the NPCs); `include` can leave whole parts out.
 */
export function moduleSnapshot(saved, { gms = [], include = {} } = {}) {
  const inc = { scenes: true, notes: true, handouts: true, sheets: true, audio: true, ...include };
  const t = clone(saved) || {};
  const npc = (o) => !o || gms.includes(o);
  const sheets = inc.sheets ? (Array.isArray(t.sheets) ? t.sheets : []).filter((sh) => npc(sh.owner))
    .map((sh) => ({ ...sh, owner: '', shared: false })) : [];
  const keep = new Set(sheets.map((sh) => sh.id));
  const scenes = inc.scenes ? (Array.isArray(t.scenes) ? t.scenes : []).map((sc) => ({
    ...sc,
    tokens: (sc.tokens || []).filter((tk) => !tk.sheetId || keep.has(tk.sheetId)).map((tk) => { const o = { ...tk, owners: [] }; delete o.fallen; return o; }),
    walls: (sc.walls || []).map((w) => (w.secret ? { ...w, found: false, open: false } : w)),
    fog: sc.fog ? { ...sc.fog, ops: [], explored: null } : sc.fog,
    devices: (sc.devices || []).map((d) => { const o = { ...d }; delete o.looped; delete o.slaved; delete o.triggered; return o; }),
    drawings: (sc.drawings || []).filter((d) => d.gmOnly || npc(d.author)),
  })) : [];
  const page = t.page && typeof t.page === 'object' ? t.page : {};
  return {
    scenes,
    activeScene: scenes.some((sc) => sc.id === t.activeScene) ? t.activeScene : scenes[0]?.id,
    sheets,
    settings: { ...(t.settings || {}) },
    notes: inc.notes ? (Array.isArray(t.notes) ? t.notes : []).filter((n) => !n.owner).map((n) => ({ ...n, share: 'none' })) : [],
    audio: inc.audio && t.audio ? { ...t.audio, ambience: [], music: { ...(t.audio.music || {}), playing: false, startedAt: 0, offset: 0 } } : undefined,
    handouts: inc.handouts ? (Array.isArray(t.handouts) ? t.handouts : []).map((h) => ({ ...h, shown: false })) : [],
    page: { title: page.title || '', description: page.description || '', banner: page.banner || '' },
  };
}

/** A new game from a module: the new GM owns its NPCs; no chat, players, write-ups or history. */
export function gameFromModule(snap, { id, title = '', gm = '' } = {}) {
  const t = clone(snap) || {};
  return {
    id,
    scenes: t.scenes || [],
    activeScene: t.activeScene,
    sheets: (t.sheets || []).map((sh) => ({ ...sh, owner: gm })),
    chat: [],
    settings: t.settings || {},
    notes: t.notes || [],
    audio: t.audio,
    propState: {},
    propShares: {},
    handouts: t.handouts || [],
    page: { ...(t.page || {}), title: title || t.page?.title || '', log: [], nextSession: null, lookingForPlayers: false },
    played: {},
  };
}

// ---------- the .lantern file format ----------
// A file type of its own (not a zip, so browsers and Finder leave it alone):
//   "LANTERN1"                                   8 bytes: the signature
//   then records, one after another:
//     kind     1 byte   'H' the module (JSON: { format, meta, snapshot, docs }), 'F' a file, 'E' the end
//     nameLen  2 bytes  big-endian, then the name in UTF-8 (a file's path: uploads/<file> or pdfs/<id>.pdf)
//     size     8 bytes  big-endian, then that many bytes
// Pictures, music and PDFs are already compressed, so they're stored as they are; the JSON is gzipped ('H' is
// gzip of the JSON). Older .lantern files were zips: importFrom still reads those.
export const LANTERN_MAGIC = Buffer.from('LANTERN1');
export const LANTERN_MIME = 'application/x-lantern-module';
const recordHead = (kind, name, size) => {
  const n = Buffer.from(name, 'utf8');
  const b = Buffer.alloc(1 + 2 + n.length + 8);
  b.write(kind, 0, 'latin1');
  b.writeUInt16BE(n.length, 1);
  n.copy(b, 3);
  b.writeBigUInt64BE(BigInt(size), 3 + n.length);
  return b;
};

/** Write a .lantern file: head (an object) and files [{ name, file }]. */
export async function writeLantern(outPath, head, files) {
  const fh = await fs.promises.open(outPath, 'w');
  try {
    await fh.write(LANTERN_MAGIC);
    const json = zlib.gzipSync(Buffer.from(JSON.stringify(head)));
    await fh.write(recordHead('H', 'lantern-module.json', json.length));
    await fh.write(json);
    const buf = Buffer.alloc(1 << 20);
    for (const f of files) {
      const src = await fs.promises.open(f.file, 'r');
      try {
        const { size } = await src.stat();
        await fh.write(recordHead('F', f.name, size));
        let left = size;
        while (left > 0) {
          const { bytesRead } = await src.read(buf, 0, Math.min(buf.length, left), null);
          if (!bytesRead) throw new Error(`${f.name} got shorter while it was being exported`);
          await fh.write(buf.subarray(0, bytesRead));
          left -= bytesRead;
        }
      } finally { await src.close(); }
    }
    await fh.write(recordHead('E', '', 0));
  } finally { await fh.close(); }
}

// ---------- reading zips (older .lantern files) from their table of contents ----------
/** The entries of a zip file: [{ name, dir, method, size, csize, offset }]. Handles zip64. */
export async function zipEntries(file) {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size: fileSize } = await fh.stat();
    const tail = Math.min(fileSize, 65557 + 20);
    const end = Buffer.alloc(tail);
    await fh.read(end, 0, tail, fileSize - tail);
    let at = -1;
    for (let i = tail - 22; i >= 0; i--) if (end.readUInt32LE(i) === 0x06054b50) { at = i; break; }
    if (at < 0) throw new Error("it isn't a zip");
    let count = end.readUInt16LE(at + 10), cdSize = end.readUInt32LE(at + 12), cdOff = end.readUInt32LE(at + 16);
    if (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) {
      // zip64: the locator sits just before the end record
      if (at < 20 || end.readUInt32LE(at - 20) !== 0x07064b50) throw new Error('the zip is damaged');
      const z64 = Number(end.readBigUInt64LE(at - 12));
      const r = Buffer.alloc(56);
      await fh.read(r, 0, 56, z64);
      if (r.readUInt32LE(0) !== 0x06064b50) throw new Error('the zip is damaged');
      count = Number(r.readBigUInt64LE(32)); cdSize = Number(r.readBigUInt64LE(40)); cdOff = Number(r.readBigUInt64LE(48));
    }
    if (cdSize > 256 * 1024 * 1024) throw new Error('the zip lists too many files');
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOff);
    const out = [];
    let p = 0;
    for (let n = 0; n < count; n++) {
      if (cd.readUInt32LE(p) !== 0x02014b50) throw new Error('the zip is damaged');
      const flags = cd.readUInt16LE(p + 8), method = cd.readUInt16LE(p + 10);
      let csize = cd.readUInt32LE(p + 20), size = cd.readUInt32LE(p + 24);
      const nl = cd.readUInt16LE(p + 28), xl = cd.readUInt16LE(p + 30), cl = cd.readUInt16LE(p + 32);
      let offset = cd.readUInt32LE(p + 42);
      const raw = cd.subarray(p + 46, p + 46 + nl);
      const name = (flags & 0x800 ? raw.toString('utf8') : raw.toString('latin1')).replace(/\\/g, '/');
      // zip64 sizes and offset live in an extra field
      let x = p + 46 + nl;
      const xe = x + xl;
      while (x + 4 <= xe) {
        const id = cd.readUInt16LE(x), len = cd.readUInt16LE(x + 2);
        if (id === 0x0001) {
          let q = x + 4;
          if (size === 0xffffffff) { size = Number(cd.readBigUInt64LE(q)); q += 8; }
          if (csize === 0xffffffff) { csize = Number(cd.readBigUInt64LE(q)); q += 8; }
          if (offset === 0xffffffff) { offset = Number(cd.readBigUInt64LE(q)); }
        }
        x += 4 + len;
      }
      out.push({ name, dir: name.endsWith('/'), method, size, csize, offset, encrypted: !!(flags & 1) });
      p = xe + cl;
    }
    return out;
  } finally { await fh.close(); }
}

/** One entry's contents: written to `to` if given, otherwise returned as a Buffer. */
export async function zipRead(file, e, to = null) {
  if (e.encrypted) throw new Error('it has a password');
  if (e.method !== 0 && e.method !== 8) throw new Error('it uses a kind of compression Lantern can\'t read');
  const fh = await fs.promises.open(file, 'r');
  let start;
  try {
    const h = Buffer.alloc(30);
    await fh.read(h, 0, 30, e.offset);
    if (h.readUInt32LE(0) !== 0x04034b50) throw new Error('the zip is damaged');
    start = e.offset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
  } finally { await fh.close(); }
  const { pipeline } = await import('node:stream/promises');
  const src = e.csize ? fs.createReadStream(file, { start, end: start + e.csize - 1 }) : (await import('node:stream')).Readable.from([]);
  const steps = [src];
  if (e.method === 8) steps.push(zlib.createInflateRaw());
  if (to) { await pipeline(...steps, fs.createWriteStream(to)); return null; }
  const parts = [];
  await pipeline(...steps, async function* (s) { for await (const c of s) parts.push(c); });
  return Buffer.concat(parts);
}

/** Is this file in the new format (rather than an older zip)? */
export function isLanternFile(file) {
  const b = Buffer.alloc(8);
  const fd = fs.openSync(file, 'r');
  try { return fs.readSync(fd, b, 0, 8, 0) === 8 && b.equals(LANTERN_MAGIC); } finally { fs.closeSync(fd); }
}

/**
 * Read a .lantern file: the module comes back as { head }, and each file is handed to where(name), which
 * returns a path to write it to (or null to skip it).
 */
export async function readLantern(file, where) {
  const fh = await fs.promises.open(file, 'r');
  let pos = 8, head = null;
  const read = async (n) => {
    const b = Buffer.alloc(n);
    const { bytesRead } = await fh.read(b, 0, n, pos);
    if (bytesRead !== n) throw new Error('the file stops part-way through');
    pos += n;
    return b;
  };
  try {
    const magic = Buffer.alloc(8);
    await fh.read(magic, 0, 8, 0);
    if (!magic.equals(LANTERN_MAGIC)) throw new Error("it isn't a Lantern module");
    const buf = Buffer.alloc(1 << 20);
    for (;;) {
      const kind = (await read(1)).toString('latin1');
      const nameLen = (await read(2)).readUInt16BE(0);
      const name = (await read(nameLen)).toString('utf8');
      const size = Number((await read(8)).readBigUInt64BE(0));
      if (kind === 'E') break;
      if (kind === 'H') {
        if (size > 200 * 1024 * 1024) throw new Error('the module part is too big');
        head = JSON.parse(zlib.gunzipSync(await read(size)).toString('utf8'));
        continue;
      }
      if (kind !== 'F') throw new Error('the file is damaged');
      const dest = where(name);
      if (!dest) { pos += size; continue; }
      const out = await fs.promises.open(`${dest}.part`, 'w');
      try {
        let left = size;
        while (left > 0) {
          const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, left), pos);
          if (!bytesRead) throw new Error('the file stops part-way through');
          await out.write(buf.subarray(0, bytesRead));
          pos += bytesRead; left -= bytesRead;
        }
      } finally { await out.close(); }
      await fs.promises.rename(`${dest}.part`, dest);
    }
  } finally { await fh.close(); }
  return { head };
}

const VIS = ['public', 'private'];
const counts = (snap) => ({
  scenes: snap.scenes?.length || 0, notes: snap.notes?.length || 0, handouts: snap.handouts?.length || 0,
  npcs: snap.sheets?.length || 0, tracks: snap.audio?.tracks?.length || 0,
});

export class Modules {
  /** dir: DATA_DIR/modules; uploadsDir: where /uploads/ files live; library: the PDF Library (optional). */
  constructor(dir, { uploadsDir, library = null } = {}) {
    this.dir = dir;
    this.uploadsDir = uploadsDir;
    this.library = library;
    this.store = new JsonFile(path.join(dir, 'modules.json'), () => ({ modules: {}, libraries: {} }));
  }
  get mods() { return this.store.data.modules; }
  get libs() { return this.store.data.libraries; }
  get(id) { return Object.hasOwn(this.mods, id) ? this.mods[id] : null; }
  snapPath(m) { return path.join(this.dir, m.id, `v${m.version}.json`); }
  snapshot(id) {
    const m = this.get(id);
    if (!m) throw new Error("That module isn't on this server any more");
    return JSON.parse(fs.readFileSync(this.snapPath(m), 'utf8'));
  }
  /** The module published from this game, if there is one. */
  fromRoom(room) { return Object.values(this.mods).find((m) => m.room === room && !m.origin) || null; }

  rating(m) {
    const r = m.reviews || [];
    return { stars: r.length ? Math.round((r.reduce((a, x) => a + x.stars, 0) / r.length) * 10) / 10 : 0, reviews: r.length };
  }
  /** How a module is listed: everything but the reviews themselves. */
  card(m, user = '') {
    const lib = user ? this.libs[user]?.[m.id] : null;
    const { reviews, ...rest } = m;
    return { ...rest, ...this.rating(m), inLibrary: !!lib, update: !!lib && lib.seen < m.version };
  }
  /** The marketplace: everything published and not withdrawn, newest first. */
  market(user = '') {
    return Object.values(this.mods).filter((m) => !m.withdrawn).sort((a, b) => b.updated - a.updated).map((m) => this.card(m, user));
  }
  detail(id, user = '') {
    const m = this.get(id);
    if (!m) return null;
    return { ...this.card(m, user), reviews: [...(m.reviews || [])].sort((a, b) => b.at - a.at) };
  }

  sizeOf(snap, pdfs) {
    let n = 0;
    for (const f of assetsOf(snap)) { try { n += fs.statSync(path.join(this.uploadsDir, f)).size; } catch { /* gone */ } }
    for (const p of pdfs) { try { n += fs.statSync(this.library.pdfPath(p)).size; } catch { /* gone */ } }
    return n;
  }

  /**
   * Publish a game as a module, or a new version of the module it was already published as.
   * pdfs: [{id, title, share}] from the PDF library. cover: an /uploads/ picture.
   */
  publish({ room, author, title, description = '', ruleset = '', visibility = 'private', shareOk = false, cover = '', pdfs = [], snapshot }) {
    if (!clip(title, 80)) throw new Error('Give it a title');
    if (!VIS.includes(visibility)) throw new Error('Pick public or private');
    if (visibility === 'public' && !shareOk) throw new Error('Tick the box to say this is yours to share, or publish it as private');
    let m = this.fromRoom(room);
    const now = Date.now();
    if (m) {
      try { fs.rmSync(this.snapPath(m), { force: true }); } catch { /* already gone */ }
      m.version += 1;
    } else {
      m = { id: newId(), room, author, published: now, version: 1, reviews: [] };
      this.mods[m.id] = m;
    }
    const docs = pdfs.filter((p) => p && typeof p.id === 'string').slice(0, 50)
      .map((p) => ({ id: p.id, title: clip(p.title, 120), share: p.share === 'all' ? 'all' : 'none' }));
    Object.assign(m, {
      title: clip(title, 80), description: clip(description, 4000), ruleset: clip(ruleset, 20), visibility,
      shareOk: visibility === 'public' && !!shareOk, cover: /^\/uploads\/[\w-]+\.(png|jpe?g|webp|gif)$/i.test(cover) ? cover : (m.cover || ''),
      pdfs: docs, contents: counts(snapshot), size: this.sizeOf(snapshot, docs), updated: now, withdrawn: false,
    });
    fs.mkdirSync(path.dirname(this.snapPath(m)), { recursive: true });
    fs.writeFileSync(this.snapPath(m), JSON.stringify(snapshot));
    // the author always has their own module in their library
    this.addToLibrary(author, m.id);
    this.store.save();
    return m;
  }
  /** Stop offering it; anyone who added it keeps it in their library. */
  withdraw(id, on = true) {
    const m = this.get(id);
    if (!m) throw new Error('No such module');
    m.withdrawn = !!on;
    this.store.save();
    return m;
  }
  /** Taken down by an admin: gone from the marketplace and everyone's library. Games already started keep theirs. */
  remove(id) {
    const m = this.get(id);
    if (!m) return false;
    delete this.mods[id];
    for (const lib of Object.values(this.libs)) delete lib[id];
    fs.rmSync(path.join(this.dir, id), { recursive: true, force: true });
    this.store.save();
    return true;
  }

  addToLibrary(user, id) {
    const m = this.get(id);
    if (!m) throw new Error('No such module');
    if (m.withdrawn && m.author !== user) throw new Error("That module isn't offered any more");
    (this.libs[user] ||= {})[id] = { added: this.libs[user]?.[id]?.added || Date.now(), seen: m.version };
    this.store.save();
  }
  removeFromLibrary(user, id) {
    if (this.libs[user]) delete this.libs[user][id];
    this.store.save();
  }
  inLibrary(user, id) { return !!this.libs[user]?.[id]; }
  libraryOf(user) {
    return Object.entries(this.libs[user] || {}).map(([id, e]) => {
      const m = this.get(id);
      return m && { ...this.card(m, user), added: e.added };
    }).filter(Boolean).sort((a, b) => (b.update - a.update) || a.title.localeCompare(b.title));
  }
  /** Seen the latest version: the "update" note goes away. */
  seen(user, id) {
    const e = this.libs[user]?.[id];
    const m = this.get(id);
    if (e && m) { e.seen = m.version; this.store.save(); }
  }

  review(id, by, stars, text = '') {
    const m = this.get(id);
    if (!m) throw new Error('No such module');
    if (m.author === by && !m.origin) throw new Error("You can't review your own module");
    const s = Math.round(Number(stars));
    if (!(s >= 1 && s <= 5)) throw new Error('Give it between 1 and 5 stars');
    m.reviews = (m.reviews || []).filter((r) => r.by !== by);
    m.reviews.push({ by, stars: s, text: clip(text, 1500), at: Date.now(), version: m.version });
    this.store.save();
  }
  deleteReview(id, by) {
    const m = this.get(id);
    if (!m) return;
    m.reviews = (m.reviews || []).filter((r) => r.by !== by);
    this.store.save();
  }

  // ---------- export and import: one .lantern file (see the format above) ----------
  /** Write a module to a .lantern file: the module, its pictures and music, and its PDFs. Public modules only. */
  async exportTo(id, outPath) {
    const m = this.get(id);
    if (!m) throw new Error('No such module');
    if (m.visibility !== 'public') throw new Error('Only public modules can be exported');
    const snap = this.snapshot(id);
    const files = assetsOf(snap).map((f) => ({ name: `uploads/${f}`, file: path.join(this.uploadsDir, f) }));
    const docs = [];
    for (const p of m.pdfs || []) {
      const doc = this.library?.get(p.id);
      if (!doc || !fs.existsSync(this.library.pdfPath(doc))) continue;
      files.push({ name: `pdfs/${doc.id}.pdf`, file: this.library.pdfPath(doc) });
      docs.push({ id: doc.id, title: doc.title, pages: doc.pages, size: doc.size });
    }
    let total = 0;
    for (const f of files) { try { total += fs.statSync(f.file).size; } catch { f.missing = true; } }
    if (total > EXPORT_LIMIT) throw new Error(`That module is ${(total / 1024 ** 3).toFixed(1)} GB: the limit is 2 GB. Leave a PDF out and publish it again`);
    const { reviews, room, ...meta } = m;
    const head = { format: 1, meta: { ...meta, exported: Date.now() }, snapshot: snap, docs };
    await writeLantern(outPath, head, files.filter((f) => !f.missing));
    return { size: fs.statSync(outPath).size };
  }

  /** Bring a .lantern file in: a new module on this server, in the importer's library. */
  async importFrom(file, { user, server = '' }) {
    if (isLanternFile(file)) return this.importLantern(file, { user, server });
    return this.importZip(file, { user, server }); // an older .lantern (a zip), or one a Mac unpacked and zipped again
  }
  async importLantern(file, { user, server }) {
    const tmp = path.join(this.dir, 'tmp', `import-${Date.now()}-${newId()}`);
    fs.mkdirSync(tmp, { recursive: true });
    const added = { uploads: 0, pdfs: 0 };
    const pending = [];
    try {
      const { head } = await readLantern(file, (name) => {
        let m = /^uploads\/([\w-]{8,64}\.[a-z0-9]{2,5})$/i.exec(name);
        if (m) {
          const dest = path.join(this.uploadsDir, m[1]);
          if (fs.existsSync(dest)) return null;
          added.uploads++;
          return dest;
        }
        if ((m = /^pdfs\/([a-f0-9]{8,32})\.pdf$/.exec(name)) && this.library) { pending.push(m[1]); return path.join(tmp, `${m[1]}.pdf`); }
        return null;
      }).catch((e) => { throw new Error(`That file couldn't be read (${e.message}). Export it again and retry`); });
      if (!head || head.format !== 1 || !head.meta || !head.snapshot) throw new Error("That isn't a Lantern module (.lantern) file");
      return this.adoptImport(head, tmp, pending, { user, server, added });
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  /**
   * An older .lantern (a zip), or a .lantern that a Mac unpacked and someone zipped back up (Finder's Compress, a
   * zip tool…): read from the zip's own table of contents, so any ordinary zip works, and the module can sit any
   * number of folders down.
   */
  async importZip(zipPath, { user, server = '' }) {
    const tmp = path.join(this.dir, 'tmp', `import-${Date.now()}-${newId()}`);
    fs.mkdirSync(tmp, { recursive: true });
    const added = { uploads: 0, pdfs: 0 };
    const pending = [];
    try {
      let entries;
      try { entries = await zipEntries(zipPath); } catch (e) { throw new Error(`That file couldn't be unpacked (${e.message}). Export it again and retry`); }
      entries = entries.filter((e) => !e.dir && !/(^|\/)(__MACOSX|\.)/.test(e.name));
      // where the module sits: the folder holding lantern-module.json
      const json = entries.filter((e) => /(^|\/)lantern-module\.json$/.test(e.name)).sort((a, b) => a.name.length - b.name.length)[0];
      if (!json) throw new Error("That isn't a Lantern module (.lantern) file");
      const top = json.name.slice(0, -'lantern-module.json'.length);
      let head;
      try {
        if (json.size > 200 * 1024 * 1024) throw new Error('the module part is too big');
        head = JSON.parse((await zipRead(zipPath, json)).toString('utf8'));
      } catch (e) { throw new Error(`That file couldn't be unpacked (${e.message}). Export it again and retry`); }
      if (!head || head.format !== 1 || !head.meta || !head.snapshot) throw new Error("That isn't a Lantern module (.lantern) file");
      for (const e of entries) {
        if (!e.name.startsWith(top)) continue;
        const name = e.name.slice(top.length);
        let dest, m = /^uploads\/([\w-]{8,64}\.[a-z0-9]{2,5})$/i.exec(name);
        if (m) {
          dest = path.join(this.uploadsDir, m[1]);
          if (fs.existsSync(dest)) continue;
          added.uploads++;
        } else if ((m = /^pdfs\/([a-f0-9]{8,32})\.pdf$/.exec(name)) && this.library) {
          dest = path.join(tmp, `${m[1]}.pdf`);
          pending.push(m[1]);
        } else continue;
        try { await zipRead(zipPath, e, `${dest}.part`); } catch (err) { throw new Error(`That file couldn't be unpacked (${err.message}). Export it again and retry`); }
        fs.renameSync(`${dest}.part`, dest);
      }
      return this.adoptImport(head, tmp, pending, { user, server, added });
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }
  adoptImport(head, tmp, pending, { user, server, added }) {
    const meta = head.meta;
    // PDFs: keep their ids (so the module's list still points at them); one that's already here is used as is
    if (this.library) {
      const docs = [];
      for (const id of pending) {
        const info = (head.docs || []).find((d) => d.id === id) || {};
        if (this.library.get(id)) continue;
        const dest = path.join(this.library.dir, `${id}.pdf`);
        fs.copyFileSync(path.join(tmp, `${id}.pdf`), dest);
        docs.push({ id, title: clip(info.title, 120) || 'PDF', pages: info.pages, size: fs.statSync(dest).size, uploadedAt: Date.now(), share: {} });
        added.pdfs++;
      }
      this.library.adopt(docs);
    }
    const id = newId();
    const now = Date.now();
    const m = {
      id, room: null, author: clip(meta.author, 32) || 'someone', published: now, updated: now, version: 1, reviews: [],
      title: clip(meta.title, 80) || 'Imported module', description: clip(meta.description, 4000), ruleset: clip(meta.ruleset, 20),
      // a file can arrive marked private (made for one server, e.g. from the owner's own copy of a published book):
      // it stays private here too, so it can't be passed on again
      visibility: meta.visibility === 'private' ? 'private' : 'public', shareOk: meta.visibility !== 'private', cover: /^\/uploads\/[\w-]+\.(png|jpe?g|webp|gif)$/i.test(meta.cover || '') ? meta.cover : '',
      pdfs: (meta.pdfs || []).filter((p) => p && /^[a-f0-9]{8,32}$/.test(p.id)).map((p) => ({ id: p.id, title: clip(p.title, 120), share: p.share === 'all' ? 'all' : 'none' })),
      contents: counts(head.snapshot), importedBy: user,
      origin: { author: clip(meta.author, 32), server: clip(meta.server || server, 120), version: Number(meta.version) || 1, exported: Number(meta.exported) || 0 },
    };
    m.size = this.sizeOf(head.snapshot, m.pdfs);
    this.mods[id] = m;
    fs.mkdirSync(path.dirname(this.snapPath(m)), { recursive: true });
    fs.writeFileSync(this.snapPath(m), JSON.stringify(head.snapshot));
    this.addToLibrary(user, id);
    this.store.save();
    return { module: m, ...added };
  }
}

// ---------- character vault: your characters, kept with your account ----------
export class Vault {
  constructor(dataDir) { this.store = new JsonFile(path.join(dataDir, 'vault.json'), () => ({ chars: {} })); }
  list(user) { return [...(this.store.data.chars[user] || [])].sort((a, b) => b.saved - a.saved); }
  get(user, id) { return (this.store.data.chars[user] || []).find((c) => c.id === id) || null; }
  /** Save (or re-save) a character from a game. Saving the same sheet again updates its vault copy. */
  save(user, sheet, { room = '', roomTitle = '' } = {}) {
    const list = (this.store.data.chars[user] ||= []);
    let c = list.find((x) => x.from?.room === room && x.from?.sheet === sheet.id);
    if (!c) {
      if (list.length >= 200) throw new Error('Your vault is full (200 characters): delete some first');
      c = { id: newId(), created: Date.now() };
      list.push(c);
    }
    Object.assign(c, {
      name: clip(sheet.data?.name, 80) || 'Unnamed', system: clip(sheet.system, 20) || 'generic',
      data: clone(sheet.data || {}), saved: Date.now(), from: { room, title: clip(roomTitle, 80), sheet: sheet.id },
    });
    this.store.save();
    return c;
  }
  remove(user, id) {
    const list = this.store.data.chars[user] || [];
    const i = list.findIndex((c) => c.id === id);
    if (i < 0) return false;
    list.splice(i, 1);
    this.store.save();
    return true;
  }
  rename(user, id, name) {
    const c = this.get(user, id);
    if (!c) throw new Error('No such character');
    c.name = clip(name, 80) || c.name;
    if (c.data && typeof c.data === 'object') c.data.name = c.name;
    this.store.save();
    return c;
  }
}

// ---------- looking for group ----------
export class Lfg {
  constructor(dataDir) { this.store = new JsonFile(path.join(dataDir, 'lfg.json'), () => ({ listings: {}, requests: [] })); }
  get(room) { return this.store.data.listings[room] || null; }
  open() { return Object.values(this.store.data.listings).filter((l) => l.open); }
  set(room, p, gm) {
    const now = Date.now();
    const l = (this.store.data.listings[room] ||= { room, created: now });
    Object.assign(l, {
      open: !!p.open, gm,
      blurb: clip(p.blurb, 2000), schedule: clip(p.schedule, 120), howWePlay: clip(p.howWePlay, 120),
      seats: Math.max(1, Math.min(12, Math.round(Number(p.seats) || 4))), newPlayers: !!p.newPlayers, updated: now,
    });
    this.store.save();
    return l;
  }
  remove(room) {
    delete this.store.data.listings[room];
    this.store.data.requests = this.store.data.requests.filter((r) => r.room !== room);
    this.store.save();
  }
  /** Ask to join (again): one open request per person per game. */
  request(room, name, message = '') {
    const l = this.get(room);
    if (!l?.open) throw new Error("That game isn't looking for players any more");
    let r = this.store.data.requests.find((x) => x.room === room && x.name === name && x.status === 'pending');
    if (!r) {
      if (this.store.data.requests.filter((x) => x.name === name && x.status === 'pending').length >= 10) throw new Error("You've asked to join ten games already: wait for an answer");
      r = { id: newId(), room, name, status: 'pending' };
      this.store.data.requests.push(r);
    }
    Object.assign(r, { message: clip(message, 1000), at: Date.now() });
    this.store.save();
    return r;
  }
  requestsFor(room) { return this.store.data.requests.filter((r) => r.room === room).sort((a, b) => b.at - a.at); }
  requestsBy(name) { return this.store.data.requests.filter((r) => r.name === name); }
  getRequest(id) { return this.store.data.requests.find((r) => r.id === id) || null; }
  decide(id, status) {
    const r = this.getRequest(id);
    if (!r) throw new Error('No such request');
    if (!['accepted', 'declined', 'withdrawn'].includes(status)) throw new Error('Accept or decline it');
    r.status = status;
    r.decided = Date.now();
    this.store.save();
    return r;
  }
}
