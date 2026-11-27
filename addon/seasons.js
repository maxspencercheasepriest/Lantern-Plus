// Time on the calendar, for rewards: which season it is (seasonal dice can only be earned in their season) and play
// streaks (weeks in a row with at least half an hour at a table). Pure. Seasons are the northern hemisphere's
// meteorological ones (winter is December to February), in the server's own time zone.

export const SEASONS = ['winter', 'spring', 'summer', 'autumn'];
const SEASON_NAMES = { winter: 'winter', spring: 'spring', summer: 'summer', autumn: 'autumn' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** The months each season runs, in words. */
export const SEASON_MONTHS = { winter: 'December to February', spring: 'March to May', summer: 'June to August', autumn: 'September to November' };
/** Time in a season that earns its dice. */
export const SEASON_NEEDS_MS = 3600e3;
/** Time in a week that keeps a streak going. */
export const WEEK_NEEDS_MS = 30 * 60e3;

/**
 * The season at `ts`: { season, key, last } — key is unique per season per year ('2026-winter' runs from December
 * 2026 to February 2027); last is the season's final day, in words ("28 February").
 */
export function seasonOf(ts = Date.now()) {
  const d = new Date(ts), m = d.getMonth(), y = d.getFullYear();
  const season = SEASONS[Math.floor(((m + 1) % 12) / 3)];
  const year = m === 0 || m === 1 ? y - 1 : y; // January and February belong to the winter that began in December
  const endMonth = { winter: 1, spring: 4, summer: 7, autumn: 10 }[season];
  const endYear = season === 'winter' ? year + 1 : year;
  const lastDay = new Date(endYear, endMonth + 1, 0).getDate();
  return { season, key: `${year}-${season}`, last: `${lastDay} ${MONTHS[endMonth]}`, name: SEASON_NAMES[season] };
}

/** The Monday a week starts on, as YYYY-MM-DD (the server's local date). */
export function weekOf(ts = Date.now()) {
  const d = new Date(ts);
  d.setHours(12, 0, 0, 0); // midday: no trouble with clocks going back or forward
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const weekBefore = (key) => { const [y, m, d] = key.split('-').map(Number); return weekOf(new Date(y, m - 1, d - 7, 12).getTime()); };

/**
 * Play streaks from time per week ({ 'YYYY-MM-DD' (a Monday): ms }): { current, best }. The current streak is still
 * alive this week if last week counted (you've got until Sunday night to play).
 */
export function streakOf(weekMs = {}, now = Date.now()) {
  const counts = new Set(Object.entries(weekMs || {}).filter(([, ms]) => ms >= WEEK_NEEDS_MS).map(([k]) => k));
  let best = 0;
  for (const k of counts) {
    if (counts.has(weekBefore(k))) continue; // not the start of a run
    let n = 0, w = k;
    while (counts.has(w)) { n++; const [y, m, d] = w.split('-').map(Number); w = weekOf(new Date(y, m - 1, d + 7, 12).getTime()); }
    best = Math.max(best, n);
  }
  let w = weekOf(now);
  if (!counts.has(w)) w = weekBefore(w);
  let current = 0;
  while (counts.has(w)) { current++; w = weekBefore(w); }
  return { current, best, thisWeek: counts.has(weekOf(now)) };
}

/** Keep the last couple of years of weeks (older ones can't change a streak that matters). */
export function trimWeeks(weekMs = {}, keep = 120) {
  const keys = Object.keys(weekMs).sort();
  return Object.fromEntries(keys.slice(-keep).map((k) => [k, weekMs[k]]));
}
