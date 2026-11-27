// Earned dice: the materials in the core's Dice tab (stone, wood, bone…) unlock as you play on this server.
// Counted from your account: games you're in and hours at the table. Pure, so the ladder is easy to test and change.

/** In order. `games`: games you're in (as a player or GM); `hours`: time at any table. */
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
];

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const hoursText = (h) => (h < 10 ? (Math.floor(h * 10) / 10).toString() : Math.floor(h).toString());

/**
 * Where someone is: { unlocked: [finish], locked: { finish: 'how to earn it' }, next: { finish, need } | null }.
 * `u` is an account (games, playMs).
 */
export function diceProgress(u) {
  const games = Object.keys(u?.games || {}).length;
  const hours = (u?.playMs || 0) / 3600e3;
  const unlocked = [], locked = {};
  for (const step of LADDER) {
    if (step.games != null) {
      if (games >= step.games) unlocked.push(step.finish);
      else locked[step.finish] = step.games === 1 ? 'join your first game' : `be in ${plural(step.games, 'game')} (${games} so far)`;
    } else if (hours >= step.hours) unlocked.push(step.finish);
    else locked[step.finish] = `play ${plural(step.hours, 'hour')} (${hoursText(hours)} so far)`;
  }
  const n = LADDER.find((s) => !unlocked.includes(s.finish));
  return { unlocked, locked, games, hours, next: n ? { finish: n.finish, need: locked[n.finish] } : null };
}

/** What's newly earned since the account last heard (`seen`), and the list to remember next time. */
export function freshUnlocks(progress, seen) {
  const before = new Set(seen || []);
  return { fresh: progress.unlocked.filter((f) => !before.has(f)), seen: [...new Set([...before, ...progress.unlocked])] };
}
