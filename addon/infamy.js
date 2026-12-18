// The Hall of Infamy: the villains a table brought down, remembered across every game on the server.
// It works like the Hall of Heroes (hall.js), in its own file (DATA_DIR/infamy.json): the GM marks a villain as
// defeated, the entry goes into that game's Rogues' gallery for good, and at the end of the session the table votes
// anonymously (a simple majority of the votes cast) on whether they enter the Hall of Infamy, which every member of
// the server can see. Players leave signed grudges, memories and last words. Unlike heroes, villains come back:
// the GM marks one as Returned! (the entry stays, with the date), and a returned villain can be defeated again.
// The statuses are the Hall's own ('fallen' = defeated, 'inducted' = infamous), so the vote code is the same.
import { Hall, lookFor } from './hall.js';

export const INFAMY_LOOKS = {
  wanted: 'Wanted poster',
  casefile: 'Case file',
  bounty: 'Bounty board',
  plain: 'Plain',
};
export const GRUDGE_KINDS = { grudge: 'Grudge', memory: 'Memory', quote: 'Last words' };

// the villains' look follows the heroes' one for the same game: a monument game gets a wanted poster, a book of
// obituaries a case file, a remembrance wall a bounty board (and westerns a wanted poster whatever the hero look)
const FROM_HERO_LOOK = { monument: 'wanted', book: 'casefile', wall: 'bounty', plain: 'plain' };
/** The look for a game's villains: the GM's choice, else from its theme, else its system, else plain. */
export function infamyLookFor({ chosen, theme, ruleset } = {}) {
  if (Object.hasOwn(INFAMY_LOOKS, chosen)) return chosen;
  if (theme === 'western' || theme === 'pirate') return 'wanted';
  return FROM_HERO_LOOK[lookFor({ theme, ruleset })] || 'plain';
}

const line = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

/** How they were brought down and by whom, made safe. */
export function cleanDefeat(x = {}) {
  return { fate: line(x.fate, 200), foe: line(x.foe, 80) };
}

/** The line under a villain: "Infamous, by unanimous vote", "Voted infamous (4 to 1)", "Not infamous enough (2 to 3)". */
export function infamyLine(e) {
  const v = e.vote;
  if (e.status === 'voting') return 'The table is voting';
  if (e.status === 'inducted') return !v ? 'Infamous' : v.unanimous ? 'Infamous, by unanimous vote' : `Voted infamous (${v.yes} to ${v.no})`;
  if (e.status === 'notInducted' && v) return `Not infamous enough (${v.yes} to ${v.no})`;
  return e.wantVote ? 'Waiting for the table’s vote' : 'In the Rogues’ gallery';
}

export class Infamy extends Hall {
  constructor(dataDir) {
    super(dataDir, 'infamy.json');
    this.kinds = GRUDGE_KINDS;
  }
  setLook(room, look) {
    if (look === 'auto') delete this.data.looks[room];
    else if (Object.hasOwn(INFAMY_LOOKS, look)) this.data.looks[room] = look;
    else throw new Error('Pick one of the looks');
    this.save();
  }
  /**
   * A villain brought down. Same snapshot as a hero's death (Hall.fall), plus `fate` and `foe`. A villain who had
   * come back (Returned!) can be defeated again: the same entry, one more defeat, what's new written over the old.
   */
  defeat(snap, input = {}, by, { wantVote = true, now = Date.now() } = {}) {
    const old = this.forSheet(snap.room, snap.sheetId);
    if (old) {
      if (!old.returned) throw new Error('That villain is already in the Rogues’ gallery');
      const d = cleanDefeat(input);
      Object.assign(old, { fate: d.fate || old.fate, foe: d.foe || old.foe, defeats: (old.defeats || 1) + 1, defeatedAt: now, returned: null });
      if (input.epitaph) old.epitaph = line(input.epitaph, 200);
      this.save();
      return old;
    }
    const e = this.fall(snap, input, by, { wantVote, now });
    Object.assign(e, cleanDefeat(input), { defeats: 1, defeatedAt: now, returned: null, kind: 'villain' });
    this.save();
    return e;
  }
  edit(id, input) {
    const e = super.edit(id, input);
    Object.assign(e, cleanDefeat({ ...e, ...input }));
    this.save();
    return e;
  }
  /** They're back. The entry stays where it is (in the Hall too), marked Returned! with the date and a note. */
  setReturned(id, on, note = '', now = Date.now()) {
    const e = this.get(id);
    if (!e) throw new Error('No such entry');
    e.returned = on ? { at: now, note: line(note, 200) } : null;
    this.save();
    return e;
  }
}
