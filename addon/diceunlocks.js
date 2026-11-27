// Earned dice: the materials in the core's Dice tab unlock as you play on this server, the creator materials as you
// publish modules, update them and get reviews, the game master ones as you run sessions, and each seasonal one by
// playing during its season. Counted from your account, its games and the marketplace. Pure, so the ladder is easy
// to test and change.
import { seasonOf, SEASON_MONTHS, SEASON_NEEDS_MS } from './seasons.js';

/**
 * In order. Each step needs one thing:
 *   games: games you're in (as a player or GM) · hours: time at any table (time as GM counts 1½×)
 *   gmSessions: sessions you've run as GM · season: an hour at a table in that season
 *   library: modules you've added to your library · published: modules you've published here
 *   updates: new versions of your modules · reviews: reviews other people gave your modules
 *   inOthers: other people's libraries holding your modules
 */
export const LADDER = [
  { finish: 'iron', games: 1 },
  { finish: 'oak', games: 3 },
  { finish: 'copper', games: 5 },
  { finish: 'bone', hours: 5 },
  { finish: 'garnet', hours: 10 },
  { finish: 'jade', hours: 15 },
  { finish: 'silver', hours: 20 },
  { finish: 'obsidian', hours: 30 },
  { finish: 'arcane', hours: 40 },
  { finish: 'dragonbone', hours: 50 },
  { finish: 'celestial', hours: 75 },
  { finish: 'eldritch', hours: 100 },
  { finish: 'royal', hours: 150 },
  { finish: 'void', hours: 200 },
  { finish: 'first', hours: 300 },
  // creator materials
  { finish: 'wood', library: 1 },
  { finish: 'stone', published: 1 },
  { finish: 'goldleaf', updates: 1 },
  { finish: 'ivory', reviews: 1 },
  { finish: 'galaxy', published: 3 },
  { finish: 'molten', reviews: 5 },
  { finish: 'runes', inOthers: 10 },
  // game master materials: sessions you've run
  { finish: 'lantern', gmSessions: 1 },
  { finish: 'ink', gmSessions: 10 },
  { finish: 'keeper', gmSessions: 25 },
  // seasonal materials: an hour at a table during that season (and only then)
  { finish: 'frost', season: 'winter' },
  { finish: 'blossom', season: 'spring' },
  { finish: 'sunburst', season: 'summer' },
  { finish: 'harvest', season: 'autumn' },
];
/** Time running a game counts this much towards the hours on the ladder (an hour as GM = an hour and a half). */
export const GM_BONUS = 0.5;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const hoursText = (h) => (h < 10 ? (Math.floor(h * 10) / 10).toString() : Math.floor(h).toString());

/** How to earn a step, in words, with how far along you are. */
function howTo(step, have) {
  if (step.games != null) return step.games === 1 ? 'join your first game' : `be in ${plural(step.games, 'game')} (${have.games} so far)`;
  if (step.hours != null) return `play ${plural(step.hours, 'hour')} (${hoursText(have.hours)} so far)`;
  if (step.library != null) return step.library === 1 ? 'add a module to your library' : `add ${step.library} modules to your library (${have.library} so far)`;
  if (step.published != null) return step.published === 1 ? 'publish a module' : `publish ${step.published} modules (${have.published} so far)`;
  if (step.updates != null) return step.updates === 1 ? 'publish an update to one of your modules' : `publish ${step.updates} updates (${have.updates} so far)`;
  if (step.reviews != null) return step.reviews === 1 ? 'get your first review' : `get ${step.reviews} reviews of your modules (${have.reviews} so far)`;
  if (step.inOthers != null) return `have your modules in ${step.inOthers} people's libraries (${have.inOthers} so far)`;
  if (step.gmSessions != null) return step.gmSessions === 1 ? 'run your first session as GM' : `run ${step.gmSessions} sessions as GM (${have.gmSessions} so far)`;
  if (step.season != null) {
    const now = seasonOf(have.now);
    if (now.season !== step.season) return `only in ${step.season} (${SEASON_MONTHS[step.season]}): play for an hour then`;
    const mins = Math.floor((have.seasonMs?.[now.key] || 0) / 60e3);
    return `play for an hour this ${step.season}, by ${now.last} (${mins} min so far)`;
  }
  return 'keep playing';
}
const KEYS = ['games', 'hours', 'library', 'published', 'updates', 'reviews', 'inOthers', 'gmSessions'];

/**
 * Where someone is: { unlocked: [finish], locked: { finish: 'how to earn it' }, next: { finish, need } | null }.
 * `u` is an account (games, playMs); `creator` is Modules.creatorStats(name) (left out: none of that yet).
 */
export function diceProgress(u, creator = {}, now = Date.now()) {
  const have = {
    games: Object.keys(u?.games || {}).length,
    hours: ((u?.playMs || 0) + (u?.gmMs || 0) * GM_BONUS) / 3600e3,
    library: 0, published: 0, updates: 0, reviews: 0, inOthers: 0, gmSessions: 0,
    ...creator,
  };
  const ctx = { ...have, now, seasonMs: u?.seasonMs || {} };
  // a season's dice are yours once you've played an hour in it, in any year
  const seasons = new Set(Object.entries(u?.seasonMs || {}).filter(([, ms]) => ms >= SEASON_NEEDS_MS).map(([k]) => k.split('-')[1]));
  const unlocked = [], locked = {};
  for (const step of LADDER) {
    const key = KEYS.find((k) => step[k] != null);
    const got = step.season ? seasons.has(step.season) : have[key] >= step[key];
    if (got) unlocked.push(step.finish);
    else locked[step.finish] = howTo(step, ctx);
  }
  // next: the first one you can work towards now (not a season that isn't here yet)
  const inSeason = seasonOf(now).season;
  const n = LADDER.find((s) => !unlocked.includes(s.finish) && (!s.season || s.season === inSeason));
  return { unlocked, locked, ...have, next: n ? { finish: n.finish, need: locked[n.finish] } : null };
}

/** What's newly earned since the account last heard (`seen`), and the list to remember next time. */
export function freshUnlocks(progress, seen) {
  const before = new Set(seen || []);
  return { fresh: progress.unlocked.filter((f) => !before.has(f)), seen: [...new Set([...before, ...progress.unlocked])] };
}
