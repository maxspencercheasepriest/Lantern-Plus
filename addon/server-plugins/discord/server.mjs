// Discord: posts what's happening on this Lantern to a channel, through a webhook. See plugin.json for the settings.
export default function setup(lantern) {
  const s = lantern.settings;
  const link = (p) => (s.address ? `${String(s.address).replace(/\/+$/, '')}${p}` : '');
  const when = (iso) => {
    const t = Math.floor(new Date(iso).getTime() / 1000);
    return Number.isFinite(t) ? `<t:${t}:F> (<t:${t}:R>)` : ''; // Discord shows these in each reader's own time zone
  };
  // Discord allows about 30 posts a minute per webhook: keep a gap, and don't let a busy night pile up
  const queue = [];
  let busy = false;
  async function pump() {
    if (busy) return;
    busy = true;
    try {
      while (queue.length) {
        const { body, done, fail } = queue.shift();
        try {
          const r = await lantern.fetch(s.webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
          if (r.status === 429) { const wait = Number((await r.json().catch(() => ({}))).retry_after) || 2; queue.unshift({ body, done, fail }); await new Promise((ok) => setTimeout(ok, wait * 1000)); continue; }
          if (!r.ok) throw new Error(r.status === 404 || r.status === 401 ? 'Discord doesn’t know that webhook: copy it again from the channel settings' : `Discord said ${r.status}`);
          done();
        } catch (e) { fail(e); }
        await new Promise((ok) => setTimeout(ok, 1200));
      }
    } finally { busy = false; }
  }
  const post = (content, embed) => {
    if (!s.webhook) return Promise.reject(new Error('Paste the webhook address from Discord first'));
    if (queue.length > 20) return Promise.resolve(); // something's very busy: skip rather than flood the channel
    return new Promise((done, fail) => { queue.push({ body: { username: 'Lantern', content: content.slice(0, 1900), allowed_mentions: { parse: [] }, ...(embed ? { embeds: [embed] } : {}) }, done, fail }); pump(); });
  };
  const game = (d) => `**${d.title || d.room}**`;

  lantern.on('test', () => post('🕯️ Lantern is connected to this channel.'));
  if (s.tables) lantern.on('join', (d) => d.first && post(`🕯️ ${d.isGM ? 'The GM' : d.name} is at the table for ${game(d)}${d.isGM ? '' : ` (${d.name})`}.${link(`/?room=${encodeURIComponent(d.room)}`) ? ` Join: ${link(`/?room=${encodeURIComponent(d.room)}`)}` : ''}`));
  if (s.sessions) lantern.on('nextSession', (d) => post(`📅 Next session of ${game(d)}: ${when(d.at)}`));
  if (s.awards) lantern.on('wrapup', (d) => post(`🏆 Session awards for ${game(d)}`, { description: String(d.text).slice(0, 3500), color: 0xe8a33d }));
  if (s.memorial !== false) lantern.on('memorial', (d) => post(`🏛️ **${d.name}** has been inducted into the Hall of Fallen Heroes${d.unanimous ? ' unanimously' : ''} (${game(d)})`, { description: [d.epitaph ? `“${String(d.epitaph).slice(0, 200)}”` : '', link(`/home.html#hall/${d.id}`) || ''].filter(Boolean).join('\n'), color: 0x8a7a5c }));
  if (s.infamy !== false) lantern.on('infamy', (d) => post(`💀 **${d.name}** has been voted into the Hall of Infamy${d.unanimous ? ' unanimously' : ''} (${game(d)})`, { description: [d.fate ? String(d.fate).slice(0, 200) : '', d.foe ? `Brought down by ${String(d.foe).slice(0, 80)}` : '', link(`/home.html#infamy/${d.id}`) || ''].filter(Boolean).join('\n'), color: 0xa0473c }));
  if (s.events) lantern.on('event', (d) => post(`🎟️ New event: **${d.title}** by ${d.by}, ${when(d.at)}${d.seats ? ` · ${d.seats} seats` : ''}${link('/home.html#events') ? `\n${link('/home.html#events')}` : ''}`));
  if (s.modules) lantern.on('module', (d) => post(`📦 New in the marketplace: **${d.title}** by ${d.author}${link('/home.html#market') ? `\n${link('/home.html#market')}` : ''}`));
  if (s.threads) lantern.on('thread', (d) => post(`💬 ${d.by} started **${d.title}**${link(`/home.html#forum/t/${d.id}`) ? `\n${link(`/home.html#forum/t/${d.id}`)}` : ''}`));
  if (s.achievements) lantern.on('achievement', (d) => post(`${d.icon} ${d.name} earned **${d.title}**: ${d.text}`));
  if (s.rolls) {
    const BIG = { nat20: '🎯 a natural 20', crit: '💥 a critical', nat1: '💀 a natural 1', fumble: '💀 a fumble' };
    lantern.on('roll', (d) => {
      const f = Object.keys(BIG).find((k) => d.flags?.includes(k));
      if (f) return post(`${BIG[f]} for ${d.name} in ${game(d)}${d.label ? ` (${d.label})` : ''} — ${d.total}`);
    });
  }
}
