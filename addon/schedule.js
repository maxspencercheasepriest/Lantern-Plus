// Getting a game on the calendar. Polls: a game's GM offers some dates, the players say yes / maybe / no to each,
// and the GM picks one (it becomes the game's next session). Events: one-off nights for the whole server (a
// one-shot, a convention slot) with a number of seats people sign up for. Saved in DATA_DIR/schedule.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ANSWERS = ['yes', 'maybe', 'no'];
const newId = () => crypto.randomBytes(6).toString('hex');
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
const when = (v) => { const t = Date.parse(String(v || '')); return Number.isNaN(t) ? null : new Date(t).toISOString(); };

/** How each date in a poll is doing: yes counts 1, maybe a half. Best first. */
export function pollScores(poll) {
  return poll.options.map((o) => {
    const a = Object.values(poll.answers || {}).map((x) => x[o.id]);
    const yes = a.filter((x) => x === 'yes').length, maybe = a.filter((x) => x === 'maybe').length, no = a.filter((x) => x === 'no').length;
    return { id: o.id, at: o.at, yes, maybe, no, score: yes + maybe / 2 };
  }).sort((a, b) => b.score - a.score || a.no - b.no || Date.parse(a.at) - Date.parse(b.at));
}

export class Schedule {
  constructor(dataDir, { now = () => Date.now() } = {}) {
    this.file = path.join(dataDir, 'schedule.json');
    this.now = now;
    this.data = { polls: {}, events: {} };
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* none yet */ }
  }
  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  // ----- polls: one open poll per game -----
  poll(room) { return this.data.polls[room] || null; }
  openPoll(room, by, dates, note = '') {
    const options = [...new Set((Array.isArray(dates) ? dates : []).map(when).filter(Boolean))]
      .filter((d) => Date.parse(d) > this.now() - 3600e3).sort().slice(0, 8).map((at) => ({ id: newId(), at }));
    if (options.length < 2) throw new Error('Offer at least two dates (up to eight)');
    const p = { room, by, note: clip(note, 300), options, answers: {}, created: this.now(), closed: false, chosen: null };
    this.data.polls[room] = p;
    this.save();
    return p;
  }
  answer(room, name, answers = {}) {
    const p = this.poll(room);
    if (!p || p.closed) throw new Error('That poll has closed');
    const mine = {};
    for (const o of p.options) if (ANSWERS.includes(answers[o.id])) mine[o.id] = answers[o.id];
    p.answers[name] = mine;
    this.save();
    return p;
  }
  choose(room, optionId) {
    const p = this.poll(room);
    if (!p || p.closed) throw new Error('That poll has closed');
    const o = p.options.find((x) => x.id === optionId);
    if (!o) throw new Error('Pick one of the dates');
    Object.assign(p, { closed: true, chosen: o.at, closedAt: this.now() });
    this.save();
    return p;
  }
  closePoll(room) {
    const p = this.poll(room);
    if (p) { delete this.data.polls[room]; this.save(); }
  }

  // ----- events -----
  event(id) { return Object.hasOwn(this.data.events, id) ? this.data.events[id] : null; }
  /** Events still to come (and ones from the last day), soonest first. */
  upcoming() {
    const cut = this.now() - 24 * 3600e3;
    return Object.values(this.data.events).filter((e) => !e.cancelled && Date.parse(e.at) > cut).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  }
  createEvent(by, p = {}) {
    const title = clip(p.title, 100);
    if (!title) throw new Error('Give it a title');
    const at = when(p.at);
    if (!at || Date.parse(at) < this.now()) throw new Error('Pick a date and time that hasn’t happened yet');
    const seats = Math.max(1, Math.min(20, Math.round(Number(p.seats) || 4)));
    const e = {
      id: newId(), by, title, at, seats, about: clip(p.about, 2000), ruleset: clip(p.ruleset, 20), length: clip(p.length, 40),
      newPlayers: p.newPlayers !== false, signups: [], waiting: [], created: this.now(), cancelled: false, room: null,
    };
    this.data.events[e.id] = e;
    this.save();
    return e;
  }
  updateEvent(id, p = {}) {
    const e = this.event(id);
    if (!e) throw new Error('That event has gone');
    if ('title' in p) e.title = clip(p.title, 100) || e.title;
    if ('about' in p) e.about = clip(p.about, 2000);
    if ('at' in p) { const at = when(p.at); if (at) e.at = at; }
    if ('seats' in p) e.seats = Math.max(1, Math.min(20, Math.round(Number(p.seats) || e.seats)));
    if ('length' in p) e.length = clip(p.length, 40);
    if ('ruleset' in p) e.ruleset = clip(p.ruleset, 20);
    // more seats: the waiting list moves up
    while (e.signups.length < e.seats && e.waiting.length) e.signups.push(e.waiting.shift());
    this.save();
    return e;
  }
  /** Sign up: a seat if there's one, otherwise the waiting list. Returns 'seat' or 'waiting'. */
  signUp(id, name) {
    const e = this.event(id);
    if (!e || e.cancelled) throw new Error('That event has gone');
    if (Date.parse(e.at) < this.now()) throw new Error('That event has started');
    if (e.by === name) throw new Error('You’re running it');
    if (e.signups.includes(name)) return 'seat';
    if (e.waiting.includes(name)) return 'waiting';
    const where = e.signups.length < e.seats ? 'seat' : 'waiting';
    (where === 'seat' ? e.signups : e.waiting).push(name);
    this.save();
    return where;
  }
  /** Drop out: someone on the waiting list gets the seat. Returns who moved up, if anyone. */
  withdraw(id, name) {
    const e = this.event(id);
    if (!e) throw new Error('That event has gone');
    const had = e.signups.includes(name);
    e.signups = e.signups.filter((n) => n !== name);
    e.waiting = e.waiting.filter((n) => n !== name);
    let moved = null;
    if (had && e.waiting.length) { moved = e.waiting.shift(); e.signups.push(moved); }
    this.save();
    return moved;
  }
  cancel(id) {
    const e = this.event(id);
    if (!e) throw new Error('That event has gone');
    e.cancelled = true;
    this.save();
    return e;
  }
  /** The game made for it (so the button turns into a link). */
  setRoom(id, room) { const e = this.event(id); if (e) { e.room = room; this.save(); } }
}
