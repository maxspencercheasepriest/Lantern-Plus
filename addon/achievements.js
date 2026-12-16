// Achievements: badges for playing, rolling, running games and making modules. Pure: give it what someone has done
// (their account's roll stats and play time, their sessions from the games' records, their marketplace numbers) and
// it says which they've earned. Anyone can show one as their title under their name.

/** In the order a profile shows them. `test(x)` gets the numbers from `achievementInput`. */
export const ACHIEVEMENTS = [
  // rolling
  { id: 'first-roll', icon: '🎲', name: 'First roll', text: 'Roll the dice for the first time', test: (x) => x.rolls >= 1 },
  { id: 'nat20', icon: '⭐', name: 'Natural 20', text: 'Roll a natural 20', test: (x) => x.nat20 >= 1 },
  { id: 'twenty-twenties', icon: '🌟', name: 'Twenty twenties', text: 'Roll 20 natural 20s', test: (x) => x.nat20 >= 20 },
  { id: 'nat1', icon: '💥', name: 'Critical fumble', text: 'Roll a natural 1', test: (x) => x.nat1 >= 1 },
  { id: 'cursed', icon: '🕯️', name: 'Cursed', text: 'Roll three natural 1s in a row', test: (x) => x.worstRun >= 3 },
  { id: 'extreme', icon: '🍀', name: 'Against the odds', text: 'Roll 01 on percentile dice', test: (x) => x.pct01 >= 1 },
  { id: 'doom', icon: '☠️', name: 'Doom', text: 'Roll 100 on percentile dice', test: (x) => x.pct100 >= 1 },
  { id: 'thousand', icon: '🧮', name: 'A thousand rolls', text: 'Roll 1,000 times', test: (x) => x.rolls >= 1000 },
  // playing
  { id: 'first-session', icon: '🪑', name: 'Pull up a chair', text: 'Play your first session', test: (x) => x.sessions >= 1 },
  { id: 'regular', icon: '🍻', name: 'Regular', text: 'Play 10 sessions of the same game', test: (x) => x.bestGame >= 10 },
  { id: 'old-hands', icon: '🏰', name: 'Old hands', text: 'Play 25 sessions of the same game', test: (x) => x.bestGame >= 25 },
  { id: 'tourist', icon: '🧭', name: 'Tourist', text: 'Play 3 different game systems', test: (x) => x.systems >= 3 },
  { id: 'polyglot', icon: '📚', name: 'Polyglot', text: 'Play 5 different game systems', test: (x) => x.systems >= 5 },
  { id: 'marathon', icon: '⏳', name: 'Marathon', text: 'Spend 100 hours at the table', test: (x) => x.hours >= 100 },
  // running games
  { id: 'storyteller', icon: '📜', name: 'Storyteller', text: 'Run 5 sessions as GM', test: (x) => x.gmSessions >= 5 },
  { id: 'maestro', icon: '🎭', name: 'Maestro', text: 'Run 25 sessions as GM', test: (x) => x.gmSessions >= 25 },
  { id: 'full-table', icon: '👥', name: 'Full table', text: 'Run a game with 5 or more players', test: (x) => x.biggestTable >= 5 },
  // the table
  { id: 'mvp', icon: '🥇', name: 'MVP', text: 'Be voted the session’s MVP', test: (x) => x.mvp >= 1 },
  { id: 'appreciated', icon: '💐', name: 'Appreciated', text: 'Receive 10 kudos', test: (x) => x.kudosReceived >= 10 },
  { id: 'remembered', icon: '🏛️', name: 'Remembered', text: 'Have a character inducted into the Hall of Fallen Heroes', test: (x) => x.inducted >= 1 },
  { id: 'generous', icon: '🤝', name: 'Generous', text: 'Give 10 kudos', test: (x) => x.kudosGiven >= 10 },
  // keeping at it
  { id: 'streak-4', icon: '🔥', name: 'On a roll', text: 'Play 4 weeks in a row', test: (x) => x.streak >= 4 },
  { id: 'streak-12', icon: '📅', name: 'Every week', text: 'Play 12 weeks in a row', test: (x) => x.streak >= 12 },
  { id: 'streak-52', icon: '🗓️', name: 'A year and a day', text: 'Play 52 weeks in a row', test: (x) => x.streak >= 52 },
  { id: 'four-seasons', icon: '🍂', name: 'All seasons', text: 'Earn all four seasonal dice', test: (x) => x.seasons >= 4 },
  { id: 'following', icon: '📣', name: 'A following', text: 'Have 10 followers', test: (x) => x.followers >= 10 },
  // making
  { id: 'author', icon: '✒️', name: 'Author', text: 'Publish a module', test: (x) => x.published >= 1 },
  { id: 'acclaimed', icon: '🏆', name: 'Acclaimed', text: 'Have a module rated 4★ or more by at least 3 people', test: (x) => x.acclaimed >= 1 },
  { id: 'critic', icon: '🧐', name: 'Critic', text: 'Review 3 modules', test: (x) => x.reviewed >= 3 },
  // collecting
  { id: 'collector', icon: '💎', name: 'Collector', text: 'Unlock 10 dice materials', test: (x) => x.diceUnlocked >= 10 },
  { id: 'completionist', icon: '👑', name: 'Completionist', text: 'Unlock every dice material', test: (x) => x.diceUnlocked > 0 && x.diceUnlocked >= x.diceTotal },
];
export const ACHIEVEMENT_IDS = ACHIEVEMENTS.map((a) => a.id);

/**
 * The numbers the tests look at, from: `stats` (an account's roll stats, `rollStats`), `hours`, `games`
 * ([{ ruleset, sessions, gm, players }] for each game they're in), `creator` (marketplace numbers), `dice` and `table`
 * (wrap-ups: mvp wins, kudos received and given), `streak` (the best run of weeks played), `seasons` (seasonal dice
 * earned), `followers` and `inducted` (their characters in the Hall of Fallen Heroes).
 */
export function achievementInput({ stats = {}, hours = 0, games = [], creator = {}, dice = {}, table = {}, streak = 0, seasons = 0, followers = 0, inducted = 0 } = {}) {
  const played = games.filter((g) => g.sessions > 0);
  return {
    rolls: stats.rolls || 0, nat20: stats.nat20 || 0, nat1: stats.nat1 || 0, worstRun: stats.worstRun || 0,
    pct01: stats.pct01 || 0, pct100: stats.pct100 || 0,
    sessions: played.reduce((a, g) => a + g.sessions, 0),
    bestGame: Math.max(0, ...played.map((g) => g.sessions)),
    systems: new Set(played.map((g) => g.ruleset).filter(Boolean)).size,
    hours,
    gmSessions: played.filter((g) => g.gm).reduce((a, g) => a + g.sessions, 0),
    biggestTable: Math.max(0, ...games.filter((g) => g.gm).map((g) => g.players || 0)),
    published: creator.published || 0, acclaimed: creator.acclaimed || 0, reviewed: creator.reviewed || 0,
    diceUnlocked: dice.unlocked || 0, diceTotal: dice.total || 0,
    mvp: table.mvp || 0, kudosReceived: table.kudosReceived || 0, kudosGiven: table.kudosGiven || 0,
    streak, seasons, followers, inducted,
  };
}

/** Which achievements those numbers earn, in list order. */
export function earned(input) { return ACHIEVEMENTS.filter((a) => a.test(input)).map((a) => a.id); }

/**
 * A roll, added to someone's stats: { rolls, d20, d20Sum, nat20, nat1, run (natural 1s in a row now), worstRun,
 * pct01, pct100 }. `result` is the core's roll result (parts → dice); only the first roll of an exploding die counts,
 * and a d20 dropped by advantage or disadvantage doesn't.
 */
export function rollStats(stats = {}, result) {
  const s = { rolls: 0, d20: 0, d20Sum: 0, nat20: 0, nat1: 0, run: 0, worstRun: 0, pct01: 0, pct100: 0, ...stats };
  s.rolls++;
  for (const p of result?.parts || []) {
    if (p.type === 'pct') {
      const total = Number(p.subtotal);
      if (total === 1) s.pct01++;
      if (total === 100) s.pct100++;
    }
    for (const d of p.dice || []) {
      const v = Array.isArray(d.chain) && d.chain.length ? d.chain[0] : d.value;
      if (d.sides === 100 && p.type !== 'pct') { if (v === 1) s.pct01++; if (v === 100) s.pct100++; }
      if (d.sides !== 20 || d.kept === false) continue; // only dice that count (not the dropped one of advantage)
      s.d20++; s.d20Sum += v;
      if (v === 20) { s.nat20++; s.run = 0; }
      else if (v === 1) { s.nat1++; s.run++; s.worstRun = Math.max(s.worstRun, s.run); }
      else s.run = 0;
    }
  }
  return s;
}
