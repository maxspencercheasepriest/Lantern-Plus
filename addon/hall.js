// The Hall of Heroes: characters who died at the table, remembered across every game on the server.
// The GM marks a character as fallen; the entry goes into that game's Fallen archive for good, whatever happens next.
// At the end of the session the table votes anonymously; a simple majority of the votes cast inducts the character
// into the Hall of Fallen Heroes, a page every member of the server can see. Anyone in the game can leave tributes,
// memories and quotes. Kept in DATA_DIR/hall.json, outside the game saves, so entries outlive a deleted sheet or game.
// The pure parts (cleaning, the vote's result, which look a game gets) are exported for the tests.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const LOOKS = {
  monument: 'Monument (stone, candles and ivy)',
  book: 'Book of obituaries',
  wall: 'Remembrance wall',
  plain: 'Plain',
};
export const TRIBUTE_KINDS = { tribute: 'Tribute', memory: 'Memory', quote: 'Quote' };
export const STATUSES = ['fallen', 'voting', 'inducted', 'notInducted'];
export const LIMITS = { tributes: 100, perRoom: 500, rounds: 2 };

// which look a game gets by itself: its theme first, then its game system
const LOOK_BY_THEME = {
  fantasy: 'monument', altar: 'monument', mythic: 'monument', gothic: 'monument', folklore: 'monument', pirate: 'monument',
  twenties: 'book', academia: 'book', ww2: 'book', western: 'book',
  cyberpunk: 'wall', scifi: 'wall', eighties: 'wall', wasteland: 'wall', dieselpunk: 'wall',
};
const LOOK_BY_RULESET = {
  dnd5e: 'monument', swade: 'monument', fitd: 'monument', honeyheist: 'monument', risus: 'monument',
  coc7: 'book', tftl: 'book', yze: 'book',
  traveller: 'wall', cpr: 'wall', lasers: 'wall', '2d20': 'wall',
};
/** The look for a game: the GM's choice, else from its theme, else its system, else plain. */
export function lookFor({ chosen, theme, ruleset } = {}) {
  if (Object.hasOwn(LOOKS, chosen)) return chosen;
  return LOOK_BY_THEME[theme] || LOOK_BY_RULESET[ruleset] || 'plain';
}

const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
const line = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const PIC = /^\/uploads\/[a-f0-9]{16,40}\.(png|jpe?g|webp|gif)$/;
const newId = () => crypto.randomBytes(6).toString('hex');

/** What the GM types when marking a death (or editing it), made safe. */
export function cleanMemorial(x = {}) {
  const sessions = Math.round(Number(x.sessions));
  return {
    epitaph: line(x.epitaph, 200),
    remembered: clip(x.remembered, 1000),
    years: line(x.years, 40),
    sessions: Number.isFinite(sessions) && sessions >= 0 ? Math.min(sessions, 9999) : null,
  };
}

/** A tribute, memory or quote. Throws with what to fix. */
export function cleanTribute(x = {}, kinds = TRIBUTE_KINDS) {
  const kind = Object.hasOwn(kinds, x.kind) ? x.kind : Object.keys(kinds)[0];
  const text = clip(x.text, 500);
  if (!text) throw new Error('Write something first');
  return { kind, text };
}

/**
 * A vote's result from its totals. Inducted when Induct has more than half of the votes cast: abstentions don't
 * count, and a tie isn't a pass. Unanimous when everyone who voted said Induct.
 */
export function voteResult({ yes = 0, no = 0, abstain = 0 } = {}) {
  const inducted = yes > no;
  return { inducted, unanimous: inducted && no === 0 && abstain === 0 };
}

/** One person's ballot, made safe: { entryId: 'yes' | 'no' | 'abstain' } for the entries on this vote only. */
export function cleanBallot(choices = {}, ids = []) {
  const out = {};
  for (const id of ids) {
    const c = choices?.[id];
    out[id] = c === 'yes' || c === 'no' ? c : 'abstain';
  }
  return out;
}

/** The line under an entry: "Inducted unanimously", "Inducted (4 to 1)", "Not inducted (2 to 3)". */
export function voteLine(e) {
  const v = e.vote;
  if (e.status === 'voting') return 'The table is voting';
  if (!v) return e.status === 'inducted' ? 'Inducted' : 'In the Fallen archive';
  if (e.status === 'inducted') return v.unanimous ? 'Inducted unanimously' : `Inducted (${v.yes} to ${v.no})`;
  return `Not inducted (${v.yes} to ${v.no})`;
}

export class Hall {
  constructor(dataDir, file = 'hall.json') {
    this.file = path.join(dataDir, file);
    this.kinds = TRIBUTE_KINDS;
    this.data = { entries: {}, looks: {} };
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* none yet */ }
    // a vote is kept in memory while it's open: one cut short by a restart goes back to waiting for its vote
    for (const e of Object.values(this.data.entries)) if (e.status === 'voting') e.status = e.vote ? 'notInducted' : 'fallen';
    this.timer = null;
  }
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
    this.timer.unref?.();
  }
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  get(id) { return Object.hasOwn(this.data.entries, id) ? this.data.entries[id] : null; }
  all() { return Object.values(this.data.entries); }
  inRoom(room) { return this.all().filter((e) => e.room === room).sort((a, b) => b.diedAt - a.diedAt); }
  inducted() { return this.all().filter((e) => e.status === 'inducted').sort((a, b) => (b.vote?.at || b.diedAt) - (a.vote?.at || a.diedAt)); }
  /** Deaths in a game still waiting for their vote. */
  awaitingVote(room) { return this.inRoom(room).filter((e) => e.status === 'fallen' && e.wantVote); }
  /** Is this sheet already in the archive? (a sheet dies once; a death marked by mistake is deleted instead) */
  forSheet(room, sheetId) { return this.all().find((e) => e.room === room && e.sheetId === sheetId) || null; }

  chosenLook(room) { return this.data.looks[room] || 'auto'; }
  setLook(room, look) {
    if (look === 'auto') delete this.data.looks[room];
    else if (Object.hasOwn(LOOKS, look)) this.data.looks[room] = look;
    else throw new Error('Pick one of the looks');
    this.save();
  }

  /**
   * A death: a snapshot of the character, so the entry outlives the sheet. `snap` = { room, gameTitle, sheetId,
   * name, system, portrait, card, facts, player, ruleset }, `input` = what the GM typed (cleanMemorial).
   */
  fall(snap, input, by, { wantVote = true, now = Date.now() } = {}) {
    if (this.forSheet(snap.room, snap.sheetId)) throw new Error('That character is already in the Fallen archive');
    if (this.inRoom(snap.room).length >= LIMITS.perRoom) throw new Error('This game’s archive is full');
    const m = cleanMemorial(input);
    const e = {
      id: newId(), room: snap.room, gameTitle: line(snap.gameTitle, 80), sheetId: String(snap.sheetId || ''),
      name: line(snap.name, 60) || 'Unnamed', system: line(snap.system, 20), portrait: PIC.test(snap.portrait || '') ? snap.portrait : '',
      card: snap.card?.image && PIC.test(snap.card.image) ? { image: snap.card.image, design: snap.card.design || null } : null,
      facts: snap.facts || null, player: line(snap.player, 32), by, diedAt: now,
      ...m, sessions: m.sessions ?? (snap.sessions || 0),
      status: 'fallen', wantVote: !!wantVote, vote: null, round: 0, tributes: [],
    };
    this.data.entries[e.id] = e;
    this.save();
    return e;
  }
  edit(id, input) {
    const e = this.get(id);
    if (!e) throw new Error('No such entry');
    const m = cleanMemorial({ ...e, ...input });
    Object.assign(e, m, { sessions: m.sessions ?? e.sessions });
    this.save();
    return e;
  }
  remove(id) {
    if (!this.get(id)) throw new Error('No such entry');
    delete this.data.entries[id];
    this.save();
  }
  /** Keep the game's name on its entries current (it's shown in the Hall even after the game is deleted). */
  retitle(room, title) {
    let changed = false;
    for (const e of this.inRoom(room)) if (title && e.gameTitle !== title) { e.gameTitle = line(title, 80); changed = true; }
    if (changed) this.save();
  }

  /** The vote opens on these entries (deaths waiting for a vote, or one more round for a character not inducted). */
  openVote(ids) {
    const list = ids.map((id) => this.get(id)).filter(Boolean);
    for (const e of list) {
      if (e.status === 'inducted' || e.status === 'voting') throw new Error(`${e.name} isn’t waiting for a vote`);
      if (e.round >= LIMITS.rounds) throw new Error(`${e.name} has had ${LIMITS.rounds} votes already`);
    }
    for (const e of list) e.status = 'voting';
    this.save();
    return list;
  }
  /** The vote's totals for one entry are in: inducted or not. Only the totals are kept, never who voted which way. */
  closeVote(id, totals, now = Date.now()) {
    const e = this.get(id);
    if (!e) return null;
    const t = { yes: totals?.yes || 0, no: totals?.no || 0, abstain: totals?.abstain || 0 };
    const r = voteResult(t);
    e.vote = { ...t, voters: t.yes + t.no + t.abstain, unanimous: r.unanimous, at: now };
    e.round = (e.round || 0) + 1;
    e.status = r.inducted ? 'inducted' : 'notInducted';
    e.wantVote = false;
    this.save();
    return e;
  }

  addTribute(id, by, input, now = Date.now()) {
    const e = this.get(id);
    if (!e) throw new Error('No such entry');
    if (e.tributes.length >= LIMITS.tributes) throw new Error('This entry has as many tributes as it can hold');
    const t = { id: newId(), by, ...cleanTribute(input, this.kinds), at: now };
    e.tributes.push(t);
    this.save();
    return t;
  }
  /** Change your own tribute. */
  editTribute(id, tid, by, input) {
    const t = this.get(id)?.tributes.find((x) => x.id === tid);
    if (!t) throw new Error('No such tribute');
    if (t.by !== by) throw new Error('You can only change your own tributes');
    Object.assign(t, cleanTribute(input, this.kinds), { edited: Date.now() });
    this.save();
    return t;
  }
  /** Take a tribute down: your own, or any if `mod` (the game's GM, or an admin). */
  deleteTribute(id, tid, by, mod = false) {
    const e = this.get(id);
    const t = e?.tributes.find((x) => x.id === tid);
    if (!t) throw new Error('No such tribute');
    if (t.by !== by && !mod) throw new Error('You can only remove your own tributes');
    e.tributes = e.tributes.filter((x) => x.id !== tid);
    this.save();
  }
}
