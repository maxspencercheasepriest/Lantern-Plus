import test from 'node:test';
import assert from 'node:assert/strict';
import { seasonOf, weekOf, streakOf, trimWeeks, WEEK_NEEDS_MS } from '../addon/seasons.js';

const at = (y, m, d, h = 20) => new Date(y, m - 1, d, h).getTime();

test('seasons: northern meteorological seasons, winter belongs to the year it starts', () => {
  assert.deepEqual(seasonOf(at(2026, 11, 27)), { season: 'autumn', key: '2026-autumn', last: '30 November', name: 'autumn' });
  assert.equal(seasonOf(at(2026, 12, 1)).key, '2026-winter');
  assert.equal(seasonOf(at(2027, 2, 14)).key, '2026-winter');
  assert.equal(seasonOf(at(2028, 2, 3)).last, '29 February', 'a leap year');
  assert.equal(seasonOf(at(2027, 3, 1)).season, 'spring');
  assert.equal(seasonOf(at(2027, 8, 31)).season, 'summer');
});

test('weeks start on Monday', () => {
  assert.equal(weekOf(at(2026, 11, 27)), '2026-11-23'); // a Friday
  assert.equal(weekOf(at(2026, 11, 23, 0)), '2026-11-23');
  assert.equal(weekOf(at(2026, 11, 29, 23)), '2026-11-23'); // Sunday night
  assert.equal(weekOf(at(2027, 1, 1)), '2026-12-28', 'across the new year');
});

test('streaks: weeks in a row with half an hour of play', () => {
  const h = WEEK_NEEDS_MS;
  const weeks = { '2026-10-19': h, '2026-10-26': h, '2026-11-02': h, '2026-11-09': 10 * 60e3, '2026-11-16': h, '2026-11-23': 2 * h };
  assert.deepEqual(streakOf(weeks, at(2026, 11, 27)), { current: 2, best: 3, thisWeek: true }, 'ten minutes broke the run');
  // not played yet this week: last week's streak is still alive until Sunday
  assert.deepEqual(streakOf(weeks, at(2026, 12, 2)), { current: 2, best: 3, thisWeek: false });
  // a whole week missed: gone
  assert.equal(streakOf(weeks, at(2026, 12, 9)).current, 0);
  assert.deepEqual(streakOf({}, Date.now()), { current: 0, best: 0, thisWeek: false });
  // across the clocks going back and the new year
  const run = {};
  for (let d = new Date(2026, 9, 5, 12); d < new Date(2027, 0, 20); d.setDate(d.getDate() + 7)) run[weekOf(d.getTime())] = h;
  assert.equal(streakOf(run, at(2027, 1, 20)).best, 16);
  assert.equal(Object.keys(trimWeeks(run, 5)).length, 5);
  assert.equal(Object.keys(trimWeeks(run, 5))[4], weekOf(at(2027, 1, 18)));
});
