// The forum: boards for the whole server (General, Looking for players, Show your module, one per game system) and
// one board per game for its players (between-session chat, in-character letters, theories). Threads of posts with
// reactions and @mentions. Saved in DATA_DIR/forum.json. Who may see and post where is decided by the caller
// (routes.js), which knows the accounts; this file only keeps the posts in order.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const REACTIONS = ['👍', '❤️', '😂', '🎲', '😱', '🐙'];
export const SERVER_BOARDS = [
  { id: 'general', name: 'General', about: 'Anything and everything' },
  { id: 'lfg', name: 'Looking for players', about: 'Find a game, or players for yours' },
  { id: 'showcase', name: 'Show your module', about: 'Modules you’ve published, and what you’re making' },
  { id: 'help', name: 'Help and ideas', about: 'Questions about Lantern, and ideas for it' },
];
const newId = () => crypto.randomBytes(6).toString('hex');
const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
/** A game's own board. */
export const gameBoard = (room) => `game:${room}`;
export const isGameBoard = (b) => /^game:[a-z0-9][a-z0-9-]{0,39}$/.test(b);
/** Names someone @mentioned in a post (letters, numbers, spaces aren't allowed in a mention, so "@Flick" not "@Flick Smith"). */
export const mentionsIn = (text) => [...new Set([...String(text).matchAll(/(?:^|[^\w@])@([\p{L}\p{N}_.-]{2,32})/gu)].map((m) => m[1].replace(/[.]+$/, '')))];

export class Forum {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'forum.json');
    this.data = { threads: {} };
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* none yet */ }
    this.timer = null;
  }
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    }, 300);
    this.timer.unref?.();
  }
  flush() { if (this.timer) { clearTimeout(this.timer); this.timer = null; fs.writeFileSync(this.file, JSON.stringify(this.data)); } }

  thread(id) { return Object.hasOwn(this.data.threads, id) ? this.data.threads[id] : null; }
  threadsIn(board) { return Object.values(this.data.threads).filter((t) => t.board === board); }
  /** A board's threads, pinned first, then the most recently active. */
  list(board) {
    return this.threadsIn(board).map((t) => this.summary(t)).sort((a, b) => (b.pinned - a.pinned) || b.last.at - a.last.at);
  }
  summary(t) {
    const last = t.posts.at(-1);
    return { id: t.id, board: t.board, title: t.title, by: t.by, at: t.at, pinned: !!t.pinned, locked: !!t.locked, replies: t.posts.length - 1, last: { by: last.by, at: last.at } };
  }
  /** How busy a board is: threads, posts and its latest post. */
  boardInfo(board) {
    const ts = this.threadsIn(board);
    let last = null;
    for (const t of ts) { const p = t.posts.at(-1); if (!last || p.at > last.at) last = { by: p.by, at: p.at, thread: t.id, title: t.title }; }
    return { threads: ts.length, posts: ts.reduce((a, t) => a + t.posts.length, 0), last };
  }

  create(board, by, title, text, now = Date.now()) {
    title = clip(title, 120); text = clip(text, 8000);
    if (!title) throw new Error('Give it a title');
    if (!text) throw new Error('Write something first');
    const t = { id: newId(), board, title, by, at: now, pinned: false, locked: false, posts: [{ id: newId(), by, at: now, text, reactions: {} }] };
    this.data.threads[t.id] = t;
    this.save();
    return t;
  }
  reply(id, by, text, now = Date.now()) {
    const t = this.thread(id);
    if (!t) throw new Error('That thread has gone');
    if (t.locked) throw new Error('This thread is locked');
    text = clip(text, 8000);
    if (!text) throw new Error('Write something first');
    if (t.posts.length >= 2000) throw new Error('This thread is full: start a new one');
    const p = { id: newId(), by, at: now, text, reactions: {} };
    t.posts.push(p);
    this.save();
    return p;
  }
  post(id, postId) { return this.thread(id)?.posts.find((p) => p.id === postId) || null; }
  edit(id, postId, text, now = Date.now()) {
    const p = this.post(id, postId);
    if (!p) throw new Error('That post has gone');
    text = clip(text, 8000);
    if (!text) throw new Error('Write something first');
    Object.assign(p, { text, edited: now });
    this.save();
    return p;
  }
  /** Removing the first post removes the whole thread. Returns 'thread' or 'post'. */
  remove(id, postId) {
    const t = this.thread(id);
    if (!t) throw new Error('That thread has gone');
    if (t.posts[0].id === postId) { delete this.data.threads[id]; this.save(); return 'thread'; }
    const before = t.posts.length;
    t.posts = t.posts.filter((p) => p.id !== postId);
    if (t.posts.length === before) throw new Error('That post has gone');
    this.save();
    return 'post';
  }
  react(id, postId, by, emoji) {
    if (!REACTIONS.includes(emoji)) throw new Error('Pick one of the reactions');
    const p = this.post(id, postId);
    if (!p) throw new Error('That post has gone');
    const who = new Set(p.reactions[emoji] || []);
    if (who.has(by)) who.delete(by); else who.add(by);
    if (who.size) p.reactions[emoji] = [...who]; else delete p.reactions[emoji];
    this.save();
    return p.reactions;
  }
  set(id, { pinned, locked }) {
    const t = this.thread(id);
    if (!t) throw new Error('That thread has gone');
    if (pinned != null) t.pinned = !!pinned;
    if (locked != null) t.locked = !!locked;
    this.save();
    return t;
  }
  /** A game's board goes with the game (when it's deleted). */
  dropBoard(board) {
    for (const t of this.threadsIn(board)) delete this.data.threads[t.id];
    this.save();
  }

  /**
   * What's new for someone, for notifications: replies in threads they've posted in (after their last post there),
   * and posts that @mention them. `canSee(board)` says which boards they can read.
   */
  activityFor(name, canSee) {
    const out = [];
    const lower = name.toLowerCase();
    for (const t of Object.values(this.data.threads)) {
      if (!canSee(t.board)) continue;
      const mineAt = t.posts.filter((p) => p.by === name).map((p) => p.at);
      const firstMine = mineAt.length ? Math.min(...mineAt) : Infinity;
      for (const p of t.posts) {
        if (p.by === name) continue;
        if (mentionsIn(p.text).some((m) => m.toLowerCase() === lower)) out.push({ kind: 'mention', at: p.at, thread: t.id, title: t.title, by: p.by, board: t.board, text: p.text.slice(0, 140) });
        else if (p.at > firstMine) out.push({ kind: 'reply', at: p.at, thread: t.id, title: t.title, by: p.by, board: t.board, text: p.text.slice(0, 140) });
      }
    }
    return out;
  }
  /** How many posts someone has written (for achievements). */
  postsBy(name) { return Object.values(this.data.threads).reduce((a, t) => a + t.posts.filter((p) => p.by === name).length, 0); }
}
