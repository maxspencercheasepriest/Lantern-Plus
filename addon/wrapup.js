// The end of a session: everyone at the table can give one kudos (a positive tag for another player) and vote for
// the night's MVP, best moment and best death; the dice say who was luckiest. Pure: the add-on (index.js) runs the
// wrap-up over the socket and writes the results to accounts and the campaign log.

/** Kudos are positive only: a thank-you, never a complaint. */
export const KUDOS = ['Great roleplay', 'Rules guru', 'Made me laugh', 'Brave choice', 'Team player', 'Great ideas', 'Kept us going'];

const clip = (v, n) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);

/**
 * Tonight's dice from the chat: for each roller, their d20s since `since` (public rolls only, the kept die of
 * advantage): { name, d20, avg, nat20, nat1 }, best average first. Luckiest and unluckiest need 3 or more d20s.
 */
export function sessionDice(chat = [], since = 0) {
  const by = new Map();
  for (const m of chat) {
    if (m.kind !== 'roll' || m.ts < since || m.visibility !== 'all' || !m.from) continue;
    for (const p of m.result?.parts || []) {
      for (const d of p.dice || []) {
        if (d.sides !== 20 || d.kept === false) continue;
        const v = Array.isArray(d.chain) && d.chain.length ? d.chain[0] : d.value;
        const s = by.get(m.from) || { name: m.from, d20: 0, sum: 0, nat20: 0, nat1: 0 };
        s.d20++; s.sum += v;
        if (v === 20) s.nat20++;
        if (v === 1) s.nat1++;
        by.set(m.from, s);
      }
    }
  }
  const all = [...by.values()].map(({ sum, ...s }) => ({ ...s, avg: Math.round((sum / s.d20) * 10) / 10 })).sort((a, b) => b.avg - a.avg);
  const enough = all.filter((s) => s.d20 >= 3);
  return { all, luckiest: enough[0] || null, unluckiest: enough.length > 1 ? enough.at(-1) : null };
}

/** One person's vote, made safe: kudos must go to someone else at the table, with a tag from the list. */
export function cleanVote(v = {}, from, players) {
  const others = players.filter((n) => n !== from);
  const kudos = v.kudos && others.includes(v.kudos.to) && KUDOS.includes(v.kudos.tag) ? { to: v.kudos.to, tag: v.kudos.tag } : null;
  return {
    kudos,
    mvp: others.includes(v.mvp) ? v.mvp : null,
    moment: clip(v.moment, 200),
    death: clip(v.death, 200),
  };
}

/**
 * Everyone's votes → the results: MVP (most votes; a tie shares it), the moments and deaths people named, and the
 * kudos given. `votes` is a Map or object of name → cleaned vote.
 */
export function tally(votes) {
  const list = votes instanceof Map ? [...votes.entries()] : Object.entries(votes || {});
  const count = new Map();
  for (const [, v] of list) if (v.mvp) count.set(v.mvp, (count.get(v.mvp) || 0) + 1);
  const top = Math.max(0, ...count.values());
  return {
    voters: list.length,
    mvp: top ? [...count.entries()].filter(([, n]) => n === top).map(([name]) => name).sort() : [],
    mvpVotes: top,
    moments: list.filter(([, v]) => v.moment).map(([by, v]) => ({ by, text: v.moment })),
    deaths: list.filter(([, v]) => v.death).map(([by, v]) => ({ by, text: v.death })),
    kudos: list.filter(([, v]) => v.kudos).map(([from, v]) => ({ from, to: v.kudos.to, tag: v.kudos.tag })),
  };
}

/** The write-up for the campaign log. */
export function resultsText(r, dice) {
  const lines = [];
  if (r.mvp.length) lines.push(`**MVP:** ${r.mvp.join(' and ')} (${r.mvpVotes} vote${r.mvpVotes === 1 ? '' : 's'})`);
  if (r.moments.length) lines.push('**Best moments:**', ...r.moments.map((m) => `- ${m.text} (${m.by})`));
  if (r.deaths.length) lines.push('**Best deaths:**', ...r.deaths.map((m) => `- ${m.text} (${m.by})`));
  if (r.kudos.length) lines.push('**Kudos:**', ...r.kudos.map((k) => `- ${k.to}: *${k.tag}* (from ${k.from})`));
  if (dice?.luckiest) lines.push(`**Luckiest dice:** ${dice.luckiest.name} (average d20 ${dice.luckiest.avg}${dice.luckiest.nat20 ? `, ${dice.luckiest.nat20} natural 20${dice.luckiest.nat20 === 1 ? '' : 's'}` : ''})`);
  if (dice?.unluckiest) lines.push(`**Cursed dice:** ${dice.unluckiest.name} (average d20 ${dice.unluckiest.avg}${dice.unluckiest.nat1 ? `, ${dice.unluckiest.nat1} natural 1${dice.unluckiest.nat1 === 1 ? '' : 's'}` : ''})`);
  return lines.join('\n') || 'Nobody voted this time.';
}
