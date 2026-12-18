// "My games": logging in, invite links, the list of your games and characters, and managing people.
// Only used when the server runs with logins switched on (ACCOUNTS=1).
import { RULESET_INFO } from '/rules/references.js';
import { settingsFor } from '/shared/settings.js';
import { initPages } from './home-pages.js';
import { showCampaignPage } from '/js/campaign.js';
import { THEMES, applyTheme, savedTheme } from '/js/themes.js';

applyTheme(savedTheme()); // this browser's last theme straight away; the login's comes after

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const params = new URLSearchParams(location.search);
const inviteCode = params.get('invite');
const nextUrl = (() => { const n = params.get('next') || ''; return /^\/(?!\/)/.test(n) ? n : ''; })();
let me = null;

let toastTimer;
function toast(msg, bad = false) {
  const t = $('#toast');
  (document.querySelector('dialog[open]') || document.body).appendChild(t); // stay visible above an open dialog
  t.textContent = msg;
  t.classList.toggle('bad', bad);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

async function api(url, body) {
  const opts = body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  const r = await fetch(url, { credentials: 'same-origin', ...opts });
  let data = {};
  try { data = await r.json(); } catch { /* not JSON */ }
  if (!r.ok) throw Object.assign(new Error(data.error || `Something went wrong (${r.status})`), { status: r.status });
  return data;
}

const ago = (ms) => {
  if (!ms) return 'not played yet';
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 2) return 'just now';
  if (m < 60) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} day${d === 1 ? '' : 's'} ago`;
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
const until = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const rulesetName = (id) => RULESET_INFO[id]?.name || (id ? id : 'Ruleset not chosen yet');
const playUrl = (room) => `/?room=${encodeURIComponent(room)}`;

// ---------- start ----------
async function start() {
  let st;
  try { st = await api('/api/auth/status'); } catch (e) {
    if (e.status === 404) { location.href = '/'; return; } // logins are off on this server: use the normal join screen
    showGate(); $('#gate-error').textContent = "Can't reach the server — try again in a moment."; return;
  }
  if (st.setup) return showGate('setup');
  if (st.user) {
    me = st.user;
    if ((me.theme || 'none') !== savedTheme()) applyTheme(me.theme || 'none');
    if (inviteCode) {
      try {
        const r = await api('/api/auth/redeem', { invite: inviteCode });
        toast(`You're in ${r.room}`);
        history.replaceState(null, '', '/home.html');
      } catch (e) { toast(e.message, true); }
    }
    if (nextUrl) { location.href = nextUrl; return; }
    return showDash();
  }
  if (inviteCode) return showInvite();
  if (st.openSignup) {
    // anyone can make an account here: offer it next to logging in
    $('#invite-tabs').hidden = false;
    const [newBtn, loginBtn] = document.querySelectorAll('#invite-tabs button');
    newBtn.textContent = 'Make an account'; loginBtn.textContent = 'Log in';
    newBtn.classList.remove('active'); loginBtn.classList.add('active');
    $('#register-form button[type=submit]').textContent = 'Make my account';
  }
  showGate('login');
}

// ---------- signed out ----------
function showGate(which) {
  $('#dash').hidden = true;
  $('#gate').hidden = false;
  for (const f of ['setup-form', 'register-form', 'login-form']) $(`#${f}`).hidden = f !== `${which}-form`;
  $('#gate-error').textContent = '';
  const first = which && $(`#${which}-form input`);
  if (first) first.focus();
}

async function showInvite() {
  try {
    const i = await api(`/api/auth/invite/${encodeURIComponent(inviteCode)}`);
    $('#invite-banner').innerHTML = `${i.by ? `<strong>${esc(i.by)}</strong> has invited you` : "You've been invited"} to <strong>${esc(i.room)}</strong>${i.role === 'gm' ? ' as a GM' : ''}.`;
    $('#invite-banner').hidden = false;
    $('#invite-tabs').hidden = false;
    $('#login-hint').textContent = "Log in and we'll add the game to your list.";
    showGate('register');
  } catch (e) {
    showGate('login');
    $('#gate-error').textContent = e.message;
  }
}
for (const b of document.querySelectorAll('#invite-tabs button')) {
  b.onclick = () => {
    for (const x of document.querySelectorAll('#invite-tabs button')) x.classList.toggle('active', x === b);
    showGate(b.dataset.tab);
  };
}

function formError(form, msg) { (form.closest('dialog')?.querySelector('.error') || $('#gate-error')).textContent = msg; }
function matching(form) {
  if (form.password.value !== form.password2.value) { formError(form, "The two passwords don't match"); return false; }
  return true;
}
async function afterLogin(user) {
  me = user;
  if (inviteCode) {
    try { await api('/api/auth/redeem', { invite: inviteCode }); } catch (e) { toast(e.message, true); }
    history.replaceState(null, '', '/home.html');
  }
  if (nextUrl) { location.href = nextUrl; return; }
  showDash();
}
function busy(form, on) { const b = form.querySelector('button[type=submit]'); if (b) b.disabled = on; }

$('#setup-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  if (!matching(f)) return;
  busy(f, true);
  try {
    const r = await api('/api/auth/setup', { gmPassword: f.gmPassword.value, name: f.name.value, password: f.password.value });
    toast("You're set up — welcome!");
    afterLogin(r.user);
  } catch (err) { formError(f, err.message); } finally { busy(f, false); }
};
$('#register-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  if (!matching(f)) return;
  busy(f, true);
  try {
    const r = await api('/api/auth/register', { invite: inviteCode, name: f.name.value, password: f.password.value, remember: f.remember.checked });
    history.replaceState(null, '', '/home.html');
    me = r.user;
    showDash();
  } catch (err) { formError(f, err.message); } finally { busy(f, false); }
};
$('#login-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  busy(f, true);
  try {
    const r = await api('/api/auth/login', { name: f.name.value, password: f.password.value, remember: f.remember.checked });
    afterLogin(r.user);
  } catch (err) { formError(f, err.message); f.password.select(); } finally { busy(f, false); }
};

// ---------- My games ----------
async function showDash() {
  $('#gate').hidden = true;
  $('#dash').hidden = false;
  $('#btn-admin').hidden = !me.admin;
  await loadGames();
  pages.start();
  loadNotes();
  // the Hall of Fallen Heroes tile: how many the tables have chosen to remember
  api('/api/hall').then((d) => {
    const n = d.inducted.length, a = d.archive.length;
    $('#me-hall-line').textContent = n ? `${n} character${n === 1 ? '' : 's'} remembered${a ? ` · ${a} in your Fallen archive` : ''}` : a ? `${a} in your Fallen archive` : 'The characters your tables chose to remember.';
  }).catch(() => {});
  // and the Hall of Infamy's: the villains the tables voted in
  api('/api/infamy').then((d) => {
    const n = d.inducted.length, a = d.archive.length;
    $('#me-infamy-line').textContent = n ? `${n} villain${n === 1 ? '' : 's'} in the Hall${a ? ` · ${a} in your Rogues’ gallery` : ''}` : a ? `${a} in your Rogues’ gallery` : 'The villains your tables brought down.';
  }).catch(() => {});
}

// the profile panel: who you are, since when, and how long you've played
const DICE_NAMES = { iron: 'Iron', oak: 'Oak', copper: 'Copper', bone: 'Bone', garnet: 'Garnet', jade: 'Jade', silver: 'Silver', obsidian: 'Obsidian', arcane: 'Arcane', dragonbone: 'Dragonbone', celestial: 'Celestial', eldritch: 'Eldritch', royal: 'Royal', void: 'Void', first: 'The First Dice', wood: 'Wood', stone: 'Stone', goldleaf: 'Gold leaf', ivory: 'Ivory', galaxy: 'Galaxy', molten: 'Molten', runes: 'Runes', lantern: 'Lantern', ink: 'Ink and quill', keeper: 'Keeper’s seal', frost: 'Frost', blossom: 'Blossom', sunburst: 'Sunburst', harvest: 'Harvest' };
function renderProfile(games, dice, streak) {
  if (dice) {
    $('#me-dice').textContent = `${dice.unlocked} of ${dice.of} materials`;
    $('#me-dice-next').hidden = false;
    $('#me-dice-next').textContent = dice.next ? `🎲 Next dice: ${DICE_NAMES[dice.next.finish] || dice.next.finish} — ${dice.next.need}.` : '🎲 Every dice material you can earn right now is yours.';
  }
  const st = $('#me-streak');
  st.hidden = !streak?.current;
  if (streak?.current) st.textContent = `🔥 ${streak.current} week${streak.current === 1 ? '' : 's'} in a row${streak.thisWeek ? '' : ': play this week to keep it going'}`;
  $('#me-name').textContent = me.name;
  paintAvatars();
  $('#me-role').textContent = me.admin ? 'Admin' : `${games.filter((g) => g.role === 'gm').length ? 'GM and player' : 'Player'}`;
  $('#me-since').textContent = me.created ? longDate(me.created) : '—';
  $('#me-hours').textContent = hoursOf(me.playMs);
  $('#me-games').textContent = `${games.length} (GM of ${games.filter((g) => g.role === 'gm').length})`;
  const top = Object.entries(me.gameMs || {}).filter(([, ms]) => ms > 60e3).sort((a, b) => b[1] - a[1]).slice(0, 6);
  $('#me-recent-card').hidden = !top.length;
  $('#me-recent').innerHTML = top.map(([room, ms]) => `<li><span>${esc(games.find((g) => g.room === room)?.title || room)}</span><b>${esc(hoursOf(ms))}</b></li>`).join('');
}

async function loadGames() {
  let data;
  try { data = await api('/api/me/games'); } catch (e) {
    if (e.status === 401) { me = null; return showGate('login'); }
    return toast(e.message, true);
  }
  me = data.user;
  const box = $('#games');
  $('#no-games').hidden = data.games.length > 0;
  const sorted = [...data.games].map((g) => ({ ...g, gameMs: me.gameMs?.[g.room] || 0 }))
    .sort((a, b) => (upcoming(b) - upcoming(a)) || (upcoming(a) ? Date.parse(a.nextSession) - Date.parse(b.nextSession) : b.played - a.played));
  box.innerHTML = sorted.map(gameCard).join('');
  renderProfile(data.games, data.dice, data.streak);
  showMyStorage();
  // admins: every other campaign on the server
  const others = data.others || [];
  $('#others-section').hidden = !others.length;
  $('#others').innerHTML = others.map((g) => gameCard({ ...g, other: true })).join('');
}

const hoursOf = (ms) => { const h = (ms || 0) / 3600e3; return h < 1 ? (ms > 60e3 ? `${Math.round(ms / 60e3)} minutes` : 'none yet') : `${h < 10 ? h.toFixed(1).replace(/\.0$/, '') : Math.round(h)} hour${Math.round(h) === 1 && h < 1.05 ? '' : 's'}`; };
const longDate = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const upcoming = (g) => g.nextSession && Date.parse(g.nextSession) > Date.now() - 3 * 3600e3;

function gameCard(g) {
  const when = upcoming(g) ? new Date(g.nextSession) : null;
  return `
    <article class="game" data-room="${esc(g.room)}">
      <a class="game-thumb" href="${g.other ? '#' : playUrl(g.room)}" title="${g.other ? '' : `Launch ${esc(g.title || g.room)}`}" ${g.other ? 'data-takeover-thumb' : ''}>
        ${g.thumb ? `<img src="/api/games/${encodeURIComponent(g.room)}/thumb?t=${Math.round(g.played)}" alt="" loading="lazy">` : '<span class="flame big"></span>'}
        ${g.online ? `<span class="live">${g.online} at the table</span>` : ''}
        ${g.other ? '' : `<span class="badge corner ${g.role}">${g.role === 'gm' ? 'GM' : 'Player'}</span>`}
        ${g.module && !g.module.withdrawn && g.role === 'gm' ? `<span class="badge corner-left" title="Published to the marketplace (version ${g.module.version}, ${g.module.visibility})">Published</span>` : ''}
        ${g.lfg !== null && g.lfg !== undefined && g.role === 'gm' ? `<span class="badge corner-bottom${g.lfg ? ' hot' : ''}" title="Listed in Looking for group">${g.lfg ? `${g.lfg} asking to join` : 'Looking for players'}</span>` : ''}
      </a>
      <div class="game-body">
        <h2 class="game-name">${esc(g.title || g.room)}</h2>
        <p class="muted small">${esc(rulesetName(g.ruleset))}${g.sessions ? ` · played ${ago(g.played)}` : ' · not played yet'}</p>
        <p class="next"><span class="muted small">Next game</span><br>${when ? `<b>${esc(when.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))}</b>` : 'Not scheduled'}</p>
        ${g.characters?.length ? `<div class="chars">${g.characters.map((c) => `<span class="char">${esc(c.name)}</span>`).join('')}</div>` : ''}
        ${g.gameMs >= 60e3 ? `<p class="muted small">You've played ${esc(hoursOf(g.gameMs))}</p>` : ''}
        <div class="game-actions">
          ${g.other
            ? `<button class="btn primary" data-takeover="${esc(g.room)}">Run as GM</button><span class="muted small">${g.gms?.length ? `GM: ${esc(g.gms.join(', '))}` : 'No GM yet'}</span>`
            : `<a class="launch" href="${playUrl(g.room)}">Launch game</a>
          <button class="btn ghost small-btn" data-campaign="${esc(g.room)}" title="The description, the next game, the recap and the write-ups">Campaign page</button>
          <a class="btn ghost small-btn" href="#forum/b/${encodeURIComponent(`game:${g.room}`)}" title="This game's own board: only its players see it">Board</a>
          ${g.poll ? `<button class="btn ${g.poll.answered || g.role === 'gm' ? 'ghost' : 'primary'} small-btn" data-poll="${esc(g.room)}">📅 ${g.role === 'gm' ? 'Date poll' : g.poll.answered ? 'Dates' : 'Vote on dates'}</button>`
            : g.role === 'gm' ? `<button class="btn ghost small-btn" data-poll="${esc(g.room)}" title="Offer some dates and let the players say which work">📅 Find a date</button>` : ''}
          ${g.role === 'gm' || me.admin ? `<button class="btn ghost small-btn" data-manage="${esc(g.room)}" title="Players and invite links">Players &amp; invites</button>
          <button class="btn ghost small-btn danger-text" data-delete="${esc(g.room)}" data-title="${esc(g.title || g.room)}" title="Delete this game for everyone">🗑</button>` : ''}`}
        </div>
      </div>
    </article>`;
}

$('#games').addEventListener('click', (e) => {
  const b = e.target.closest('[data-manage]');
  if (b) openGame(b.dataset.manage);
  const p = e.target.closest('[data-poll]');
  if (p) openPoll(p.dataset.poll);
  const del = e.target.closest('[data-delete]');
  if (del) deleteGame(del.dataset.delete, del.dataset.title);
  const cp = e.target.closest("[data-campaign]");
  if (cp) openCampaign(cp.dataset.campaign);
});

// ---------- deleting a game (GM or admin): asks for its short name first ----------
async function deleteGame(room, title) {
  const typed = prompt(`Delete “${title}” for everyone? Its scenes, sheets, notes and chat go with it, and its players lose it from Your games.\n\nType ${room} to confirm:`);
  if (typed == null) return;
  if (typed.trim().toLowerCase() !== room) { toast('That didn’t match, so nothing was deleted', true); return; }
  try {
    await api(`/api/games/${encodeURIComponent(room)}/delete`, { confirm: room });
    toast(`“${title}” is deleted. An admin can still get its files back from the server's deleted folder.`);
    loadGames();
  } catch (er) { toast(er.message, true); }
}

// ---------- a game's campaign page, read from here (the same page as in the game, without the editing) ----------
async function openCampaign(room) {
  const dlg = $('#dlg-campaign');
  $('#campaign-body').innerHTML = '<p class="muted">Loading…</p>';
  $('#campaign-launch').href = playUrl(room);
  dlg.showModal();
  try {
    const r = await fetch(`/api/games/${encodeURIComponent(room)}/page`, { credentials: 'same-origin' }).then((x) => x.json());
    if (r.error) throw new Error(r.error);
    showCampaignPage($('#campaign-body'), r.page, { banner: r.banner });
  } catch (er) { $('#campaign-body').innerHTML = `<p class="error">${esc(er.message || 'That page didn’t load')}</p>`; }
}

// ---------- date polls: the GM offers dates, players say yes / maybe / no, the GM picks one ----------
let pollRoom = null;
const fmtDate = (iso) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const localInput = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16);
async function openPoll(room) {
  pollRoom = room;
  const g = await api('/api/me/games').then((d) => d.games.find((x) => x.room === room)).catch(() => null);
  $('#poll-title').textContent = `${g?.title || room}: dates`;
  await renderPoll(g?.role === 'gm');
  $('#dlg-poll').showModal();
}
async function renderPoll(gm) {
  const box = $('#poll-body');
  let p;
  try { p = (await api(`/api/games/${encodeURIComponent(pollRoom)}/poll`)).poll; } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
  if (!p || p.closed) {
    if (!gm) { box.innerHTML = '<p class="muted">There’s no date poll for this game just now.</p>'; return; }
    // the GM offers some dates: next week, same time, as a start
    const base = new Date(); base.setDate(base.getDate() + 7); base.setHours(19, 30, 0, 0);
    box.innerHTML = `<form id="poll-new" class="stack">
      ${p?.chosen ? `<p class="muted small">Last poll chose ${esc(fmtDate(p.chosen))}.</p>` : ''}
      <p class="muted small">Offer two to eight dates. Your players say yes, maybe or no to each, then you pick one: it becomes the game's next session.</p>
      <div class="poll-dates" id="poll-dates">${[0, 1, 2].map((i) => `<div class="row"><input type="datetime-local" name="d" value="${localInput(new Date(base.getTime() + i * 86400e3))}"><button type="button" class="btn ghost small-btn" data-del>✕</button></div>`).join('')}</div>
      <button type="button" class="btn ghost small-btn" id="poll-add">+ Another date</button>
      <input name="note" maxlength="300" placeholder="A note (optional): e.g. Session 12, about 3 hours">
      <button class="btn primary" type="submit">Ask the players</button>
    </form>`;
    $('#poll-add').onclick = () => { if ($('#poll-dates').children.length < 8) $('#poll-dates').insertAdjacentHTML('beforeend', `<div class="row"><input type="datetime-local" name="d"><button type="button" class="btn ghost small-btn" data-del>✕</button></div>`); };
    $('#poll-dates').onclick = (e) => { if (e.target.closest('[data-del]') && $('#poll-dates').children.length > 2) e.target.closest('.row').remove(); };
    $('#poll-new').onsubmit = async (e) => {
      e.preventDefault();
      const dates = [...$('#poll-dates').querySelectorAll('input')].map((x) => x.value).filter(Boolean).map((v) => new Date(v).toISOString());
      try { await api(`/api/games/${encodeURIComponent(pollRoom)}/poll`, { dates, note: e.target.note.value }); toast('Asked: your players will see it on Your games and in Notifications'); renderPoll(true); loadGames(); } catch (er) { toast(er.message, true); }
    };
    return;
  }
  const best = p.scores[0];
  const most = Math.max(1, p.people.length);
  box.innerHTML = `<div class="stack">
    ${p.note ? `<p>${esc(p.note)}</p>` : ''}
    <form id="poll-answer">${p.scores.map((o) => `<div class="poll-opt${o === best && best.score > 0 ? ' best' : ''}">
      <b>${esc(fmtDate(o.at))}</b>
      <span class="ans">${['yes', 'maybe', 'no'].map((a) => `<label><input type="radio" name="${o.id}" value="${a}"${p.mine[o.id] === a ? ' checked' : ''}> ${a === 'yes' ? '👍 Yes' : a === 'maybe' ? '🤷 Maybe' : '👎 No'}</label>`).join('')}</span>
      <span class="tally"><span class="poll-bar"><i style="width:${Math.round((o.score / most) * 100)}%"></i></span>${o.yes} yes · ${o.maybe} maybe · ${o.no} no
        ${gm ? `<button type="button" class="btn small-btn" data-choose="${o.id}">Choose this</button>` : ''}</span>
    </div>`).join('')}
      <button class="btn primary" type="submit">Save my answers</button>
    </form>
    <div class="poll-people">${p.people.map((m) => `<span class="${m.answered ? 'done' : ''}">${m.answered ? '✓' : '…'} ${esc(m.name)}</span>`).join('')}</div>
    ${gm ? '<button type="button" class="btn ghost small-btn" id="poll-close">Close the poll without choosing</button>' : ''}
  </div>`;
  $('#poll-answer').onsubmit = async (e) => {
    e.preventDefault();
    const answers = Object.fromEntries(p.options.map((o) => [o.id, e.target[o.id]?.value || '']));
    try { await api(`/api/games/${encodeURIComponent(pollRoom)}/poll/answer`, { answers }); toast('Thanks: your answers are saved'); renderPoll(gm); loadGames(); loadNotes(); } catch (er) { toast(er.message, true); }
  };
  box.querySelectorAll('[data-choose]').forEach((b) => { b.onclick = async () => {
    try { const r = await api(`/api/games/${encodeURIComponent(pollRoom)}/poll/choose`, { option: b.dataset.choose }); toast(`Next session: ${fmtDate(r.nextSession)}`); $('#dlg-poll').close(); loadGames(); } catch (er) { toast(er.message, true); }
  }; });
  const c = $('#poll-close');
  if (c) c.onclick = async () => { if (!confirm('Close this poll without picking a date?')) return; await api(`/api/games/${encodeURIComponent(pollRoom)}/poll/close`, {}).catch(() => {}); renderPoll(true); loadGames(); };
}
$('#others').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-takeover]');
  if (!b) return;
  try { await api('/api/games', { room: b.dataset.takeover }); toast("You're a GM of it now"); loadGames(); } catch (er) { toast(er.message, true); }
});
// the game systems, for a new game
// …each followed by its settings ("Savage Worlds: Deadlands"), with the small fun games last
for (const [id, info] of Object.entries(RULESET_INFO).filter(([, v]) => !v.fun)) {
  $('#new-game [data-systems]').insertAdjacentHTML('beforeend', `<option value="${esc(id)}">${esc(info.name)}</option>`);
  for (const x of settingsFor(id)) $('#new-game [data-systems]').insertAdjacentHTML('beforeend', `<option value="${esc(x.ruleset || `${id}:${x.id}`)}">${esc(info.name)}: ${esc(x.name)}</option>`);
}
for (const [id, info] of Object.entries(RULESET_INFO).filter(([, v]) => v.fun)) $('#new-game [data-systems]').insertAdjacentHTML('beforeend', `<option value="${esc(id)}">${esc(info.name)} (just for fun)</option>`);
// modules from your library, to start a game from
let libModules = [];
async function loadLibraryChoices(pick = '') {
  try { libModules = (await api('/api/my-library')).modules || []; } catch { libModules = []; }
  const g = $('#new-game [data-library]');
  g.hidden = !libModules.length;
  g.innerHTML = libModules.map((m) => `<option value="module:${esc(m.id)}">${esc(m.title)} (${esc(rulesetName(m.ruleset))})</option>`).join('');
  if (pick) { $('#new-game select').value = `module:${pick}`; $('#new-game select').onchange({ target: $('#new-game select') }); }
}
$('#new-game select').onchange = (e) => {
  const m = libModules.find((x) => `module:${x.id}` === e.target.value);
  const about = $('#ready-about');
  about.hidden = !m;
  if (!m) return;
  const c = m.contents || {};
  const bits = [c.scenes && `${c.scenes} scene${c.scenes === 1 ? '' : 's'}`, c.notes && `${c.notes} notes`, c.handouts && `${c.handouts} handouts`, c.npcs && `${c.npcs} NPCs`].filter(Boolean).join(', ');
  about.innerHTML = `A fresh copy of <b>${esc(m.title)}</b>${bits ? ` with ${esc(bits)}` : ''}, ready to run. Give your copy its own name, e.g. <i>${esc(m.title)} (Friday group)</i>.`;
  const f = $('#new-game');
  if (!f.title.value.trim()) f.title.value = `${m.title} (my group)`;
};
/** Open Create new game, optionally with a module from your library picked. */
function openNewGame(moduleId = '') {
  $('#new-error').textContent = '';
  $('#new-game').reset();
  $('#ready-about').hidden = true;
  $('#dlg-new').showModal();
  $('#new-game').title.focus();
  loadLibraryChoices(moduleId);
}

$('#btn-new-game').onclick = () => openNewGame();
$('#btn-join-game').onclick = () => { $('#join-error').textContent = ''; $('#dlg-join').showModal(); $('#join-game').invite.focus(); };
$('#new-game').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    const v = f.ruleset.value;
    const file = f.roll20?.files?.[0];
    if (file) {
      if (v.startsWith('module:')) throw new Error('Pick a game system (not a module) for a Roll20 campaign');
      const fd = new FormData();
      fd.append('title', f.title.value.trim());
      fd.append('ruleset', v);
      fd.append('file', file, file.name);
      $('#new-error').textContent = 'Sending the file…';
      const res = await fetch('/api/games/roll20', { method: 'POST', credentials: 'same-origin', body: fd });
      let d = {};
      try { d = await res.json(); } catch { /* not JSON */ }
      if (!res.ok) throw new Error(d.error || `That didn't work (${res.status})`);
      location.href = playUrl(d.room);
      return;
    }
    const r = await api('/api/games', v.startsWith('module:') ? { title: f.title.value.trim(), module: v.slice(7) } : { title: f.title.value.trim(), ruleset: v });
    location.href = playUrl(r.room);
  } catch (err) { $('#new-error').textContent = err.message; }
};
// an invite link (…/invite/CODE or ?invite=CODE), or just the code
$('#join-game').onsubmit = async (e) => {
  e.preventDefault();
  const raw = e.target.invite.value.trim();
  const code = (/invite[/=]([\w-]+)/.exec(raw) || [])[1] || raw.split(/[/?#=]/).pop();
  try {
    const r = await api('/api/auth/redeem', { invite: code });
    location.href = playUrl(r.room);
  } catch (err) { $('#join-error').textContent = err.message; }
};

$('#btn-logout').onclick = async () => {
  try { await api('/api/auth/logout', {}); } catch { /* signed out anyway */ }
  me = null;
  showGate('login');
};

// ---------- one game's players and invites ----------
let gameRoom = null;
async function openGame(room) {
  gameRoom = room;
  $('#dlg-game-title').textContent = `${room}: players`;
  $('#dlg-game-error').textContent = '';
  await renderGame();
  $('#dlg-game').showModal();
  loadLfg();
}
async function renderGame() {
  let d;
  try { d = await api(`/api/games/${encodeURIComponent(gameRoom)}`); } catch (e) { $('#dlg-game-error').textContent = e.message; return; }
  $('#members').innerHTML = d.members.map((m) => `
    <li data-name="${esc(m.name)}">
      <span class="grow">${miniAvatar(m)}${personLink(m.name)}${m.name === me.name ? ' <span class="muted small">(you)</span>' : ''}</span>
      <select data-role>${['player', 'gm'].map((r) => `<option value="${r}"${m.role === r ? ' selected' : ''}>${r === 'gm' ? 'GM' : 'Player'}</option>`).join('')}</select>
      <button class="btn ghost danger" data-remove title="Take them out of this game (their account stays)">Remove</button>
    </li>`).join('') || '<li class="muted">Nobody yet.</li>';
  $('#invites').innerHTML = d.invites.map((i) => {
    const url = `${location.origin}/invite/${i.code}`;
    return `<li data-code="${esc(i.code)}">
      <span class="badge ${i.role}">${i.role === 'gm' ? 'GM' : 'Player'}</span>
      <input class="grow mono small" readonly value="${esc(url)}">
      <button class="btn" data-copy="${esc(url)}">Copy</button>
      <span class="muted small">until ${until(i.expires)}</span>
      <button class="btn ghost danger" data-revoke title="Stop this link working">✕</button>
    </li>`;
  }).join('') || '<li class="muted small">No open links.</li>';
}
// ---------- looking for players: this game's listing and who's asking ----------
async function loadLfg() {
  const f = $('#lfg-form');
  let d;
  try { d = await api(`/api/games/${encodeURIComponent(gameRoom)}/lfg`); } catch (e) { $('#dlg-game-error').textContent = e.message; return; }
  const l = d.listing || {};
  f.open.checked = !!l.open;
  f.schedule.value = l.schedule || '';
  f.seats.value = l.seats || 4;
  f.howWePlay.value = l.howWePlay || '';
  f.blurb.value = l.blurb || d.defaults.blurb || '';
  f.newPlayers.checked = l.newPlayers ?? true;
  $('.lfg-fields', f).classList.toggle('off', !f.open.checked);
  renderRequests(d.requests);
}
function renderRequests(list) {
  const shown = list.filter((r) => r.status === 'pending' || Date.now() - (r.decided || r.at) < 14 * 864e5);
  $('.lfg-req-title').hidden = !shown.length;
  $('#lfg-requests').innerHTML = shown.map((r) => `<li data-req="${esc(r.id)}">
    ${r.card ? `<a href="#u/${encodeURIComponent(r.name)}" class="req-card" title="${esc(r.card.name || 'Their character')}"><img src="${esc(r.card.image)}" alt=""></a>` : ''}
    <span class="grow">${miniAvatar({ name: r.name, avatar: r.avatar })}<b>${personLink(r.name)}</b> <span class="muted small">${esc(ago(r.at))}</span>${r.message ? `<br><span class="small">“${esc(r.message)}”</span>` : ''}
      ${r.profile?.bio ? `<br><span class="muted small">${esc(r.profile.bio)}</span>` : ''}
      ${r.profile?.systems?.length || r.profile?.contact || r.profile?.timezone ? `<br><span class="muted small">${[r.profile.systems?.length ? `Likes ${r.profile.systems.map((x) => esc(rulesetName(x))).join(', ')}` : '', r.profile.timezone ? esc(r.profile.timezone.replace(/_/g, ' ')) : '', r.profile.contact ? `Contact: ${esc(r.profile.contact)}` : ''].filter(Boolean).join(' · ')}</span>` : ''}</span>
    ${r.status === 'pending' ? '<button class="btn primary" data-accept>Accept</button><button class="btn ghost" data-decline>Decline</button>'
      : `<span class="badge">${r.status === 'accepted' ? 'Accepted' : 'Declined'}</span>`}
  </li>`).join('');
}
$('#lfg-form').open.onchange = (e) => $('.lfg-fields', $('#lfg-form')).classList.toggle('off', !e.target.checked);
$('#lfg-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    const r = await api(`/api/games/${encodeURIComponent(gameRoom)}/lfg`, {
      open: f.open.checked, schedule: f.schedule.value, seats: Number(f.seats.value), howWePlay: f.howWePlay.value, blurb: f.blurb.value, newPlayers: f.newPlayers.checked,
    });
    toast(r.listing.open ? 'Listed in Looking for group' : 'Not listed any more');
    loadGames();
  } catch (err) { $('#dlg-game-error').textContent = err.message; }
};
$('#lfg-requests').addEventListener('click', async (e) => {
  const li = e.target.closest('[data-req]');
  if (!li || !e.target.matches('[data-accept], [data-decline]')) return;
  const accept = 'accept' in e.target.dataset;
  try {
    const r = await api(`/api/games/${encodeURIComponent(gameRoom)}/lfg/requests/${encodeURIComponent(li.dataset.req)}`, { accept });
    renderRequests(r.requests);
    if (accept) { toast('They’re in: the game is on their list now'); renderGame(); }
    loadGames();
  } catch (err) { $('#dlg-game-error').textContent = err.message; }
});

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Link copied — send it to your player'); } catch { toast('Select the link and copy it', true); }
}
async function newInvite(role) {
  try {
    const i = await api(`/api/games/${encodeURIComponent(gameRoom)}/invites`, { role });
    await renderGame();
    copyText(`${location.origin}/invite/${i.code}`);
  } catch (e) { $('#dlg-game-error').textContent = e.message; }
}
$('#invite-player').onclick = () => newInvite('player');
$('#invite-gm').onclick = () => newInvite('gm');
$('#dlg-game').addEventListener('click', async (e) => {
  const li = e.target.closest('li');
  try {
    if (e.target.dataset.copy) return copyText(e.target.dataset.copy);
    if (e.target.matches('input[readonly]')) return e.target.select();
    if ('revoke' in e.target.dataset) {
      await api(`/api/games/${encodeURIComponent(gameRoom)}/invites/${encodeURIComponent(li.dataset.code)}/revoke`, {});
      return renderGame();
    }
    if ('remove' in e.target.dataset) {
      if (!confirm(`Take ${li.dataset.name} out of ${gameRoom}? Their account and characters stay.`)) return;
      await api(`/api/games/${encodeURIComponent(gameRoom)}/members`, { name: li.dataset.name, role: null });
      await renderGame();
      loadGames();
    }
  } catch (err) { $('#dlg-game-error').textContent = err.message; }
});
$('#dlg-game').addEventListener('change', async (e) => {
  if (!('role' in e.target.dataset)) return;
  const name = e.target.closest('li').dataset.name;
  try {
    await api(`/api/games/${encodeURIComponent(gameRoom)}/members`, { name, role: e.target.value });
    toast(`${name} is now ${e.target.value === 'gm' ? 'a GM' : 'a player'}`);
    loadGames();
  } catch (err) { $('#dlg-game-error').textContent = err.message; renderGame(); }
});
$('#add-member').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api(`/api/games/${encodeURIComponent(gameRoom)}/members`, { name: f.name.value.trim(), role: f.role.value });
    f.reset();
    renderGame();
  } catch (err) { $('#dlg-game-error').textContent = err.message; }
};

// ---------- profile photo ----------
/** Your photo in a round box, or the first letter of your name. */
function paintAvatar(el, u) {
  const kids = [...el.children];
  el.textContent = u.avatar ? '' : (u.name[0] || '?').toUpperCase();
  el.append(...kids);
  el.style.backgroundImage = u.avatar ? `url("${u.avatar}")` : '';
  el.classList.toggle('photo', !!u.avatar);
}
const miniAvatar = (u) => `<a class="person-link" href="#u/${encodeURIComponent(u.name)}" title="${esc(u.name)}'s profile"><span class="mini-avatar" ${u.avatar ? `style="background-image:url('${esc(u.avatar)}')"` : ''}>${u.avatar ? '' : esc((u.name[0] || '?').toUpperCase())}</span></a>`;
const personLink = (name) => `<a class="person-link" href="#u/${encodeURIComponent(name)}">${esc(name)}</a>`;

/** A square crop of the middle, 256 pixels, as a JPEG: small, and without a phone photo's hidden location. */
async function squarePhoto(file) {
  let img;
  try { img = await createImageBitmap(file); } catch { throw new Error("That doesn't look like a photo — try a JPEG or PNG"); }
  const side = Math.min(img.width, img.height), out = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = out;
  cv.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, out, out);
  return new Promise((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error("That photo didn't work"))), 'image/jpeg', 0.88));
}
async function choosePhoto(e) {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const fd = new FormData();
    fd.append('file', await squarePhoto(file), 'photo.jpg');
    const r = await fetch('/api/me/avatar', { method: 'POST', body: fd });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "That photo didn't upload");
    me.avatar = j.avatar;
    paintAvatars();
    toast('Photo saved — everyone sees it next to your name');
  } catch (err) { toast(err.message, true); }
}
$('#me-photo-2').onchange = choosePhoto;
$('#acct-photo').onchange = choosePhoto;
$('#me-photo-remove').onclick = async () => {
  try { await api('/api/me/avatar/delete', {}); me.avatar = null; paintAvatars(); } catch (err) { toast(err.message, true); }
};
$('#acct-photo-remove').onclick = () => $('#me-photo-remove').click();
/** Your photo (or initial) everywhere it shows: top right, the profile card, the account page. */
function paintAvatars() {
  for (const id of ['#me-menu-btn', '#me-avatar', '#acct-avatar']) paintAvatar($(id), me);
  $('#me-photo-remove').hidden = !me.avatar;
  $('#acct-photo-remove').hidden = !me.avatar;
}

// ---------- the menu under your photo ----------
const menu = $('#me-menu');
function openMenu(open = menu.hidden) {
  menu.hidden = !open;
  $('#me-menu-btn').setAttribute('aria-expanded', String(open));
  if (open) {
    $('#menu-name').textContent = me.name;
    $('#menu-profile').href = `#u/${encodeURIComponent(me.name)}`;
    $('#menu-role').textContent = me.admin ? 'Admin' : '';
    menu.querySelector('button, a')?.focus();
  }
}
$('#me-menu-btn').onclick = (e) => { e.stopPropagation(); openMenu(); };
$('#me-avatar').onclick = (e) => { e.stopPropagation(); openMenu(true); scrollTo({ top: 0, behavior: 'smooth' }); };
menu.addEventListener('click', (e) => { if (e.target.closest('button, a') || e.target.matches('input[type=file]')) setTimeout(() => openMenu(false), 0); });
document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.me-menu-wrap')) openMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { openMenu(false); $('#me-menu-btn').focus(); } });
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-menu="password"]')) { $('#password-form').reset(); $('#password-error').textContent = ''; $('#dlg-password').showModal(); }
});

// ---------- the account page ----------
const NOTE_LABELS = { game: 'Games coming up', event: 'Events I’m in, coming up', poll: 'Date polls in my games', newevent: 'New events in games I like', update: 'Updates to modules in my library', dice: 'Dice I unlock', achievement: 'Achievements I earn', reply: 'Replies to forum threads I’m in', mention: 'When someone @mentions me', review: 'Reviews of my modules', request: 'People asking to join my games', answer: 'Answers to my requests to join', follower: 'Someone new following me', following: 'New things from people I follow', hall: 'Characters voted into the Hall of Heroes', tribute: 'Tributes to my characters', infamy: 'Villains voted into the Hall of Infamy' };
// the Account page's theme picker
function renderThemes() {
  const box = $('#acct-themes');
  const now = savedTheme();
  box.innerHTML = Object.entries(THEMES).map(([k, t]) => `<button type="button" data-theme="${k}" class="${k === now ? 'on' : ''}"><b>${t.icon} ${esc(t.name)}</b><span>${esc(t.about)}</span></button>`).join('');
  box.onclick = async (e) => {
    const b = e.target.closest('button[data-theme]');
    if (!b) return;
    applyTheme(b.dataset.theme);
    renderThemes();
    try { await api('/api/me/theme', { theme: b.dataset.theme }); me.theme = b.dataset.theme; } catch (er) { toast(er.message, true); }
  };
}

async function loadAccount() {
  let d;
  try { d = await api('/api/me/account'); } catch (e) { return toast(e.message, true); }
  me = { ...me, ...d.user };
  paintAvatars();
  $('#acct-name').textContent = me.name;
  renderThemes();
  const f = $('#acct-profile'), p = me.profile || {};
  f.bio.value = p.bio || '';
  f.contact.value = p.contact || '';
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = (Intl.supportedValuesOf?.('timeZone') || [here]).filter((z) => z.includes('/'));
  f.timezone.innerHTML = `<option value="">Not set</option>${zones.map((z) => `<option value="${esc(z)}">${esc(z.replace(/_/g, ' '))}${z === here ? ' (this device)' : ''}</option>`).join('')}`;
  f.timezone.value = p.timezone || '';
  $('#acct-systems').innerHTML = Object.entries(RULESET_INFO).filter(([id]) => id !== 'generic')
    .map(([id, r]) => `<label><input type="checkbox" value="${esc(id)}"${(p.systems || []).includes(id) ? ' checked' : ''}> ${esc(r.name)}</label>`).join('');
  try {
    const mine = await api(`/api/people/${encodeURIComponent(me.name)}`);
    const got = mine.achievements.filter((a) => a.earned);
    f.title.innerHTML = `<option value="">None</option>${got.map((a) => `<option value="${esc(a.id)}">${a.icon} ${esc(a.name)}</option>`).join('')}`;
    f.title.value = mine.title?.id || '';
  } catch { /* leave it */ }
  $('#acct-notes').innerHTML = Object.entries(NOTE_LABELS)
    .map(([k, label]) => `<label><input type="checkbox" data-note="${k}"${me.notePrefs?.[k] !== false ? ' checked' : ''}> ${esc(label)}</label>`).join('');
  $('#acct-devices').textContent = d.devices > 1 ? `You're logged in on ${d.devices} devices (or browsers).` : "You're only logged in here.";
  $('#acct-logout-others').hidden = d.devices < 2;
  $('#acct-saved').textContent = '';
  renderMyStorage();
}
$('#acct-profile').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    const r = await api('/api/me/profile', { bio: f.bio.value, contact: f.contact.value, timezone: f.timezone.value, systems: [...$('#acct-systems').querySelectorAll('input:checked')].map((x) => x.value) });
    me.profile = r.profile;
    await api('/api/me/title', { id: f.title.value || null });
    $('#acct-saved').textContent = 'Saved';
    toast('Your details are saved');
  } catch (err) { toast(err.message, true); }
};
$('#acct-notes').addEventListener('change', async () => {
  const prefs = Object.fromEntries([...$('#acct-notes').querySelectorAll('input')].map((x) => [x.dataset.note, x.checked]));
  try { me.notePrefs = (await api('/api/me/notification-settings', prefs)).notePrefs; loadNotes(); } catch (err) { toast(err.message, true); }
});
$('#acct-logout-others').onclick = async () => {
  try { await api('/api/me/logout-others', {}); toast('Logged out everywhere else'); loadAccount(); } catch (err) { toast(err.message, true); }
};
$('#acct-delete').onsubmit = async (e) => {
  e.preventDefault();
  $('#acct-delete-error').textContent = '';
  if (!confirm(`Delete the account "${me.name}" for good? This can't be undone.`)) return;
  try { await api('/api/me/delete', { password: e.target.password.value }); location.href = '/home.html'; } catch (err) { $('#acct-delete-error').textContent = err.message; }
};

// ---------- notifications ----------
const ICON = { poll: '📅', event: '🎟️', newevent: '✨', game: '🗓', update: '⬆️', dice: '🎲', achievement: '🏆', review: '★', request: '✋', answer: '✉️', reply: '💬', mention: '📣', follower: '👋', following: '👀', hall: '🏛️', tribute: '🕯️', infamy: '💀' };
const fmtWhen = (iso) => new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const dayWord = (iso) => {
  const d = new Date(iso), t = new Date(), days = Math.round((new Date(d.toDateString()) - new Date(t.toDateString())) / 86400e3);
  return days <= 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
};
let notes = { items: [], unread: 0 };
function showCount() {
  for (const id of ['#notes-count', '#me-notes-count', '#menu-notes-count']) { $(id).hidden = !notes.unread; $(id).textContent = notes.unread > 9 ? '9+' : notes.unread; }
}
async function loadNotes() {
  try { notes = await api('/api/me/notifications'); showCount(); } catch { /* try again later */ }
}
function noteHtml(i, n) {
  const stars = (k) => '★'.repeat(k) + '☆'.repeat(5 - k);
  const line = {
    game: () => `<p><b>${esc(i.title)}</b> — ${esc(dayWord(i.when))}</p><p class="when">${esc(fmtWhen(i.when))}</p>`,
    update: () => `<p><b>${esc(i.title)}</b> has a new version (v${i.version})</p>`,
    dice: () => `<p>New dice unlocked: <b>${esc(i.title)}</b></p><p class="when">Pick it at the table: Dice ▸ Your dice</p>`,
    achievement: () => `<p>Achievement: <b>${i.icon} ${esc(i.title)}</b></p><p class="when">${esc(i.text)}</p>`,
    review: () => `<p><b>${personLink(i.by)}</b> reviewed <b>${esc(i.title)}</b> <span class="stars-text">${stars(i.stars)}</span></p>${i.text ? `<p class="when">“${esc(i.text)}”</p>` : ''}`,
    poll: () => `<p><b>${personLink(i.by)}</b> wants to find a date for <b>${esc(i.title)}</b></p>`,
    event: () => `<p><b>${esc(i.title)}</b> — ${esc(dayWord(i.when))}</p><p class="when">${esc(fmtWhen(i.when))} · ${i.role === 'host' ? 'you’re running it' : i.role === 'seat' ? 'you have a seat' : 'you’re on the waiting list'}</p>`,
    newevent: () => `<p>New event: <b>${esc(i.title)}</b> by ${personLink(i.by)}</p><p class="when">${esc(fmtWhen(i.when))}</p>`,
    reply: () => `<p><b>${personLink(i.by)}</b>${i.count > 1 ? ` and others (${i.count} replies)` : ''} replied in <b>${esc(i.title)}</b></p><p class="when">${esc(i.boardName)}: “${esc(i.text)}”</p>`,
    mention: () => `<p><b>${personLink(i.by)}</b> mentioned you in <b>${esc(i.title)}</b></p><p class="when">${esc(i.boardName)}: “${esc(i.text)}”</p>`,
    request: () => `<p><b>${personLink(i.by)}</b> wants to join <b>${esc(i.title)}</b></p>`,
    follower: () => `<p><b>${personLink(i.by)}</b> started following you</p>`,
    hall: () => `<p>${i.mine ? 'Your character ' : ''}<b>${esc(i.title)}</b> was voted into the Hall of Fallen Heroes</p><p class="when">${esc(i.game || '')}</p>`,
    infamy: () => `<p><b>${esc(i.title)}</b> was voted into the Hall of Infamy</p><p class="when">${esc(i.game || '')}</p>`,
    tribute: () => `<p><b>${personLink(i.by)}</b> left a tribute to <b>${esc(i.title)}</b></p><p class="when">“${esc(i.text)}”</p>`,
    following: () => `<p><b>${personLink(i.by)}</b> ${{ module: 'published', version: 'updated', event: 'is running', lfg: 'is looking for players for' }[i.what]} <b>${esc(i.title)}</b>${i.what === 'version' ? ` (v${i.version})` : ''}</p>${i.what === 'event' ? `<p class="when">${esc(fmtWhen(i.when))}</p>` : ''}`,
    answer: () => `<p>${i.status === 'accepted' ? `You're in <b>${esc(i.title)}</b>` : `Your request to join <b>${esc(i.title)}</b> wasn't accepted this time`}</p>`,
  }[i.kind]();
  const action = {
    game: `<a class="btn small-btn" href="${playUrl(i.room)}">Launch</a>`,
    update: `<button class="btn ghost small-btn" data-open-module="${esc(i.module)}">See it</button>`,
    review: `<button class="btn ghost small-btn" data-open-module="${esc(i.module)}">See it</button>`,
    request: `<button class="btn ghost small-btn" data-manage-game="${esc(i.room)}">Answer</button>`,
    poll: `<button class="btn small-btn" data-note-poll="${esc(i.room)}">Vote</button>`,
    event: `<a class="btn ghost small-btn" href="#events" data-close-notes>See it</a>`,
    newevent: `<a class="btn ghost small-btn" href="#events" data-close-notes>See it</a>`,
    reply: `<a class="btn ghost small-btn" href="#forum/t/${esc(i.thread)}" data-close-notes>Read</a>`,
    hall: `<a class="btn ghost small-btn" href="#hall/${esc(i.entry)}" data-close-notes>See it</a>`,
    tribute: `<a class="btn ghost small-btn" href="#hall/${esc(i.entry)}" data-close-notes>Read</a>`,
    infamy: `<a class="btn ghost small-btn" href="#infamy/${esc(i.entry)}" data-close-notes>See it</a>`,
    mention: `<a class="btn ghost small-btn" href="#forum/t/${esc(i.thread)}" data-close-notes>Read</a>`,
    following: i.what === 'module' || i.what === 'version' ? `<button class="btn ghost small-btn" data-open-module="${esc(i.module)}">See it</button>`
      : i.what === 'event' ? `<a class="btn ghost small-btn" href="#events" data-close-notes>See it</a>` : `<a class="btn ghost small-btn" href="/lfg.html">See it</a>`,
    answer: i.status === 'accepted' ? `<a class="btn small-btn" href="${playUrl(i.room)}">Launch</a>` : '',
  }[i.kind] || '';
  return `<div class="note-item${i.unread ? ' unread' : ''}" data-n="${n}"><span class="ico">${ICON[i.kind]}</span>
    <div class="body">${line}${i.kind === 'game' || i.kind === 'event' ? '' : `<p class="when">${esc(ago(i.at))}</p>`}</div>${action}</div>`;
}
async function openNotes() {
  await loadNotes();
  const soon = (i) => i.kind === 'game' || i.kind === 'event';
  const games = notes.items.filter(soon), rest = notes.items.filter((i) => !soon(i));
  $('#notes-list').innerHTML = !notes.items.length ? '<p class="empty muted">Nothing new. Games coming up, module updates, dice you unlock, reviews and join requests show here.</p>'
    : `${games.length ? `<h3>Coming up</h3>${games.map(noteHtml).join('')}` : ''}${rest.length ? `<h3>Recent</h3>${rest.map(noteHtml).join('')}` : ''}`;
  $('#dlg-notes').showModal();
  if (notes.unread) { api('/api/me/notifications/read', {}).catch(() => {}); notes.unread = 0; showCount(); }
}
$('#btn-notes').onclick = openNotes;
$('#notes-list').addEventListener('click', (e) => {
  const m = e.target.closest('[data-open-module]'), g = e.target.closest('[data-manage-game]');
  if (m) { $('#dlg-notes').close(); location.hash = 'library'; pages.openModule(m.dataset.openModule); }
  if (g) { $('#dlg-notes').close(); openGame(g.dataset.manageGame); }
  if (e.target.closest('.person-link, [data-close-notes]')) $('#dlg-notes').close();
  const np = e.target.closest('[data-note-poll]');
  if (np) { $('#dlg-notes').close(); openPoll(np.dataset.notePoll); }
});
setInterval(() => { if (me && !document.hidden) loadNotes(); }, 120e3);

// ---------- password ----------
$('#password-form').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  if (!matching(f)) return;
  try {
    await api('/api/auth/password', { current: f.current.value, password: f.password.value });
    $('#dlg-password').close();
    toast('Password changed');
  } catch (err) { $('#password-error').textContent = err.message; }
};

// ---------- admin: people ----------
$('#btn-admin').onclick = async () => { $('#admin-error').textContent = ''; await renderAdmin(); renderServer(); renderPlugins(); renderStorage(); $('#dlg-admin').showModal(); };

// ----- disk space: how much each account uses (addon/storage.js) -----
const bytes = (n) => {
  if (!n) return '0 MB';
  const u = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  const v = n / 1024 ** i;
  return `${i ? (v >= 100 ? Math.round(v) : v.toFixed(v >= 10 ? 1 : 2)) : Math.round(v)} ${u[i]}`;
};
const pct = (a, b) => (b ? Math.max(a ? 0.5 : 0, Math.min(100, (a / b) * 100)) : 0);
function driveBar(r) {
  const d = r.drive;
  if (!d) return `<p>Lantern is using <b>${bytes(r.total)}</b> (${r.files.toLocaleString()} files).</p>`;
  const used = d.total - d.free, others = Math.max(0, used - r.total);
  return `<div class="disk-bar" title="The whole drive">
      <span class="disk-lantern" style="width:${pct(r.total, d.total)}%"></span><span class="disk-other" style="width:${pct(others, d.total)}%"></span></div>
    <p class="small"><span class="key key-lantern"></span>Lantern <b>${bytes(r.total)}</b> · <span class="key key-other"></span>everything else on the drive ${bytes(others)} · <b>${bytes(d.free)} free</b> of ${bytes(d.total)} (${Math.round((d.free / d.total) * 100)}%)</p>
    ${d.free / d.total < 0.1 ? '<p class="error">The drive is nearly full. Delete old games (or empty the bin, <code>deleted</code> in the campaigns folder), or move Lantern to a bigger drive.</p>' : ''}`;
}
async function renderStorage(fresh = false) {
  const box = $('#storage-info');
  if (!box) return;
  if (fresh) box.querySelector('#stor-fresh')?.setAttribute('disabled', '');
  let r;
  try { r = await api(`/api/admin/storage${fresh ? '?fresh=1' : ''}`); } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
  const top = Math.max(1, ...r.users.map((u) => u.bytes));
  const parts = (u) => [u.pdfs && `PDFs ${bytes(u.pdfs)}`, u.account && `photo and designs ${bytes(u.account)}`, u.vault && `vault ${bytes(u.vault)}`, u.modules && `published modules ${bytes(u.modules)}`].filter(Boolean).join(' · ');
  box.innerHTML = `${driveBar(r)}
    <ul class="rows storage-rows">${r.users.map((u) => `
      <li><details><summary>
        <span class="stor-name">${esc(u.name)}</span>
        <span class="stor-bar"><span style="width:${pct(u.bytes, top)}%"></span></span>
        <b class="stor-size">${bytes(u.bytes)}</b>
        <span class="muted small stor-of">${r.drive ? (u.bytes / r.drive.total < 0.0001 ? 'under 0.01% of the drive' : `${(u.bytes / r.drive.total * 100).toFixed(2)}% of the drive`) : `${Math.round(pct(u.bytes, r.total))}% of Lantern`}</span></summary>
        <div class="stor-more">
          ${u.games.length ? `<ul class="stor-games">${u.games.map((g) => `<li><span>${esc(g.title)}</span><span class="muted small">${g.gms > 1 ? `shared by ${g.gms} GMs · ` : ''}${g.pdfs ? `PDFs ${bytes(g.pdfs)} · ` : ''}</span><b>${bytes(g.bytes)}</b></li>`).join('')}</ul>` : '<p class="muted small">Doesn\'t GM any games.</p>'}
          ${parts(u) ? `<p class="muted small">${parts(u)}</p>` : ''}
        </div></details></li>`).join('')}</ul>
    ${r.unlinked.length ? `<p class="muted small">Not anyone's: ${r.unlinked.map((x) => `${esc(x.label)} ${bytes(x.bytes)}${x.key === 'rooms' && r.orphanGames.length ? ` (${r.orphanGames.slice(0, 6).map((g) => esc(g.title)).join(', ')}${r.orphanGames.length > 6 ? '…' : ''})` : ''}`).join(' · ')}</p>` : ''}
    <p class="muted small">A game counts for its GM (split if it has several), with the pictures, music and PDFs it uses. Something used in two places is split between them, so it all adds up. Counted ${new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.
      <button class="btn ghost small-btn" id="stor-fresh">Count again</button></p>`;
  $('#stor-fresh').onclick = () => renderStorage(true);
}
/** "Storage used" on the profile card: your games, pictures, PDFs and vault on the server's drive. */
async function showMyStorage() {
  const dd = $('#me-storage');
  if (!dd) return;
  try {
    const r = await api('/api/me/storage');
    dd.innerHTML = `<a href="#account" class="linkish" title="Games you GM (with their pictures, music and PDFs), your vault, photo and designs. See the Account page for each game">${bytes(r.me.bytes)}</a>`;
  } catch { dd.textContent = '—'; }
}
async function renderMyStorage() {
  const box = $('#acct-storage');
  if (!box) return;
  let r;
  try { r = await api('/api/me/storage'); } catch (e) { box.innerHTML = `<p class="muted small">${esc(e.message)}</p>`; return; }
  const u = r.me;
  box.innerHTML = `<p>Your games and things use <b>${bytes(u.bytes)}</b>${r.drive ? ` of the server's drive (${bytes(r.drive.free)} free)` : ''}.</p>
    ${u.games.length ? `<ul class="stor-games">${u.games.map((g) => `<li><span>${esc(g.title)}</span><span class="muted small">${g.pdfs ? `PDFs ${bytes(g.pdfs)}` : ''}</span><b>${bytes(g.bytes)}</b></li>`).join('')}</ul>` : ''}
    <p class="muted small">Games you GM count here, with their pictures, music and PDFs${u.vault ? `; your vault ${bytes(u.vault)}` : ''}${u.account ? `; your photo and designs ${bytes(u.account)}` : ''}${u.modules ? `; modules you published ${bytes(u.modules)}` : ''}.</p>`;
}

// ---------- server plugins (People window): Discord and friends ----------
let splugins = [];
async function renderPlugins(data) {
  const box = $('#splugins');
  if (!data) { try { data = await api('/api/admin/plugins'); } catch { $('#plugins-section').hidden = true; return; } }
  splugins = data.plugins;
  $('#plugins-section').hidden = false;
  const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
  const input = (p, s) => {
    const v = p.values[s.key];
    const name = `${esc(p.id)}:${esc(s.key)}`;
    if (s.type === 'check') return `<label class="check sp-check"><input type="checkbox" name="${name}" ${v ? 'checked' : ''}> ${esc(s.label)}</label>`;
    const field = s.type === 'select' ? `<select name="${name}">${s.options.map((o) => `<option ${o === v ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
      : `<input name="${name}" type="${s.type === 'secret' ? 'password' : s.type === 'url' ? 'url' : 'text'}" value="${s.type === 'secret' ? '' : esc(v)}" placeholder="${s.type === 'secret' ? (v ? 'Saved — paste a new one to change it' : '') : ''}" autocomplete="off">`;
    return `<label class="sp-field">${esc(s.label)}${field}${s.help ? `<span class="muted small">${esc(s.help)}</span>` : ''}</label>`;
  };
  box.innerHTML = splugins.length ? splugins.map((p) => `<form class="sp-item${p.enabled ? ' on' : ''}" data-sp="${esc(p.id)}">
      <div class="sp-head">
        <label class="check"><input type="checkbox" data-sp-on ${p.enabled ? 'checked' : ''}> <b>${esc(p.name)}</b></label>
        <span class="muted small">${esc(p.version)}${p.builtin ? ' · built in' : p.author ? ` · by ${esc(p.author)}` : ''}</span>
        <span class="grow"></span>
        ${p.enabled ? `<span class="small ${p.status.error || p.status.lastError ? 'error' : 'muted'}">${esc(p.status.error || (p.status.lastError ? `Last problem: ${p.status.lastError}` : p.status.lastAt ? `Last sent ${ago(p.status.lastAt)}` : 'Running'))}</span>` : ''}
      </div>
      <p class="muted small">${esc(p.about)}</p>
      ${p.settings.length ? `<div class="sp-fields">${p.settings.map((s) => input(p, s)).join('')}</div>` : ''}
      <div class="row-btns">
        ${p.settings.length ? '<button class="btn small-btn" type="submit">Save</button>' : ''}
        ${p.enabled ? '<button class="btn ghost small-btn" type="button" data-sp-test>Send a test</button>' : ''}
        ${p.builtin ? '' : '<button class="btn ghost small-btn danger" type="button" data-sp-remove>Remove</button>'}
      </div>
    </form>`).join('') : '<p class="muted small">None yet.</p>';
}
$('#splugins').addEventListener('change', async (e) => {
  if (!e.target.matches('[data-sp-on]')) return;
  const id = e.target.closest('[data-sp]').dataset.sp;
  try { renderPlugins(await api(`/api/admin/plugins/${encodeURIComponent(id)}`, { enabled: e.target.checked })); toast(e.target.checked ? 'Switched on' : 'Switched off'); } catch (er) { toast(er.message, true); e.target.checked = !e.target.checked; }
});
$('#splugins').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, id = f.dataset.sp, p = splugins.find((x) => x.id === id);
  const settings = {};
  for (const s of p.settings) { const el = f.elements[`${id}:${s.key}`]; settings[s.key] = s.type === 'check' ? el.checked : el.value; }
  try { renderPlugins(await api(`/api/admin/plugins/${encodeURIComponent(id)}`, { settings })); toast('Saved'); } catch (er) { toast(er.message, true); }
});
$('#splugins').addEventListener('click', async (e) => {
  const f = e.target.closest('[data-sp]');
  if (!f) return;
  const id = f.dataset.sp;
  if (e.target.closest('[data-sp-test]')) {
    e.target.disabled = true;
    try { await api(`/api/admin/plugins/${encodeURIComponent(id)}/test`, {}); toast('Sent — have a look'); } catch (er) { toast(er.message, true); } finally { e.target.disabled = false; renderPlugins(); }
  } else if (e.target.closest('[data-sp-remove]')) {
    if (!confirm('Remove this server plugin?')) return;
    try { renderPlugins(await api(`/api/admin/plugins/${encodeURIComponent(id)}/remove`, {})); } catch (er) { toast(er.message, true); }
  }
});
$('#splugin-file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const fd = new FormData();
  fd.append('file', file);
  try {
    const r = await fetch('/api/admin/plugins', { method: 'POST', body: fd });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || "That plugin didn't install");
    renderPlugins(d); toast(`${d.installed} installed: switch it on to start it`);
  } catch (er) { toast(er.message, true); }
};

// ---------- admin: the server itself (Lantern Server only): version, updates, backups ----------
let serverInfo = null;
let tunnelPoll = null;
async function renderServer(note = '') {
  const box = $('#server-info');
  try { serverInfo = await api('/api/admin/server'); } catch { $('#server-section').hidden = true; return; } // not the server edition
  clearTimeout(tunnelPoll);
  // still waiting for a temporary address: look again in a bit, while the admin window is open
  if (serverInfo.tunnel && !serverInfo.tunnel.url) tunnelPoll = setTimeout(() => { if ($('#dlg-admin').open) renderServer(note); }, 10000);
  $('#server-section').hidden = false;
  const s = serverInfo, c = s.lastCheck;
  const up = Math.round((Date.now() - s.started) / 3600e3);
  box.innerHTML = `
    <p>Lantern <b>${esc(s.version)}</b> on ${esc(s.platform)} · running ${up < 1 ? 'for under an hour' : up < 48 ? `${up} hours` : `${Math.round(up / 24)} days`}</p>
    ${s.tunnel ? `<div class="tunnel-box">${s.tunnel.url
      ? `<p>Temporary address: <a href="${esc(s.tunnel.url)}" target="_blank" rel="noopener"><b>${esc(s.tunnel.url)}</b></a> <button class="btn ghost small-btn" id="srv-copy">Copy</button></p>
         <p class="muted small">It changes whenever the server restarts (an update, a reboot). ${location.origin === s.tunnel.url ? 'You’re on it now, so invite links you make will use it.' : '<b>Open Lantern at that address before making invite links</b>, so the links use it.'} When you have your own domain, run Install.cmd again and paste the Cloudflare tunnel token.</p>`
      : s.tunnel.error
        ? `<p><b>No temporary address yet.</b> ${esc(s.tunnel.error)}</p>
           <p class="muted small">Tried ${s.tunnel.tries} time${s.tunnel.tries === 1 ? '' : 's'}${s.tunnel.retryAt ? `; trying again ${s.tunnel.retryAt - Date.now() < 5000 ? 'now' : `in about ${Math.ceil((s.tunnel.retryAt - Date.now()) / 1000)} seconds`}` : ''}. This page updates by itself. Your own domain (run Install.cmd again and paste a Cloudflare tunnel token) doesn't depend on this service.</p>`
        : `<p class="muted small">Getting a temporary address from Cloudflare…</p>`}</div>` : ''}
    <p class="muted small">Campaigns are kept in <code>${esc(s.dataDir)}</code></p>
    <div class="row-btns">
      <button class="btn" id="srv-check">Check for updates</button>
      ${c?.newer && c.url ? `<button class="btn primary" id="srv-update">Update to ${esc(c.latest)}</button>` : ''}
      <button class="btn ghost" id="srv-backup">Back up now</button>
    </div>
    <p class="small" id="srv-note">${esc(note || (s.updating ? `Updating to ${s.updating.version}…` : c ? (c.newer ? (c.url ? `Version ${c.latest} is out. Updating takes about a minute: everyone at the table drops off and reconnects by themselves. Your campaigns are backed up first.` : c.message) : c.latest ? `You're up to date (the latest is ${c.latest}).` : c.message) : ''))}</p>
    <p class="muted small">Backups (one a day, the last ${s.backups.length ? s.backups.length : 'few'} kept): ${s.backups.length ? s.backups.slice(0, 5).map(esc).join(', ') + (s.backups.length > 5 ? '…' : '') : 'none yet'}. They're in <code>backups</code> inside the campaigns folder. Uploaded pictures and PDFs aren't included: copy the <code>uploads</code> and <code>library</code> folders now and then.</p>`;
  $('#srv-copy')?.addEventListener('click', () => navigator.clipboard.writeText(s.tunnel.url).then(() => toast('Copied'), () => toast(s.tunnel.url)));
  $('#srv-check').onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = 'Checking…';
    try { await api('/api/admin/server/check', {}); renderServer(); } catch (er) { renderServer(er.message); }
  };
  const upd = $('#srv-update');
  if (upd) upd.onclick = async () => {
    upd.disabled = true; upd.textContent = 'Downloading…';
    try {
      const r = await api('/api/admin/server/update', {});
      $('#srv-note').textContent = `Installing ${r.version} and restarting. This page will come back by itself.`;
      waitForServer(r.version);
    } catch (er) { renderServer(er.message); }
  };
  $('#srv-backup').onclick = async (e) => {
    e.target.disabled = true;
    try { const r = await api('/api/admin/server/backup', {}); renderServer(`Backed up ${r.files} files.`); } catch (er) { renderServer(er.message); }
  };
}
// after an update: wait for the server to come back, then reload
function waitForServer(version) {
  const t0 = Date.now();
  const poll = async () => {
    try {
      const r = await fetch('/api/auth/status', { cache: 'no-store' });
      const d = await r.json();
      if (d.version === version) { toast(`Updated to ${version}`); setTimeout(() => location.reload(), 600); return; }
    } catch { /* still restarting */ }
    if (Date.now() - t0 > 5 * 60e3) { $('#srv-note').textContent = "It's taking a while. Check the server's computer: the service should restart by itself."; return; }
    setTimeout(poll, 2000);
  };
  setTimeout(poll, 3000);
}
let adminData = null;
async function renderAdmin() {
  try { adminData = await api('/api/admin/users'); } catch (e) { $('#admin-error').textContent = e.message; return; }
  const { users, campaigns } = adminData;
  $('#open-signup').checked = !!adminData.openSignup;
  $('#users').innerHTML = users.map((u) => {
    const games = Object.entries(u.games).map(([r, role]) => `${esc(r)}${role === 'gm' ? ' (GM)' : ''}`).join(', ');
    return `<li data-name="${esc(u.name)}">
      <span class="grow">${miniAvatar(u)}<strong>${personLink(u.name)}</strong>${u.admin ? ' <span class="badge gm">Admin</span>' : ''}<br><span class="muted small">${games || 'No games'}</span>
        <br><span class="muted small">Joined ${u.created ? esc(longDate(u.created)) : 'before dates were kept'} · played ${esc(hoursOf(u.playMs))}${u.lastPlayed ? ` · last ${esc(ago(u.lastPlayed))}` : ''}</span></span>
      <button class="btn ghost" data-reset>Reset password</button>
      ${u.name === me.name ? '' : `<button class="btn ghost" data-admin="${u.admin ? '0' : '1'}">${u.admin ? 'Remove admin' : 'Make admin'}</button>
      <button class="btn ghost danger" data-delete>Delete</button>`}
    </li>`;
  }).join('');
  const claimed = new Set(users.flatMap((u) => Object.entries(u.games).filter(([, r]) => r === 'gm').map(([g]) => g)));
  const orphans = campaigns.filter((c) => !claimed.has(c));
  $('#orphans-section').hidden = !orphans.length;
  const options = users.map((u) => `<option>${esc(u.name)}</option>`).join('');
  $('#orphans').innerHTML = orphans.map((c) => `
    <li data-room="${esc(c)}"><span class="grow">${esc(c)}</span><select data-gm>${options}</select><button class="btn" data-assign>Make GM</button></li>`).join('');
}
$('#dlg-admin').addEventListener('click', async (e) => {
  const li = e.target.closest('li');
  if (!li) return;
  const name = li.dataset.name;
  try {
    if ('reset' in e.target.dataset) {
      const pw = prompt(`New password for ${name} (at least 8 characters). Tell them it, and they can change it after logging in.`);
      if (!pw) return;
      await api(`/api/admin/users/${encodeURIComponent(name)}/password`, { password: pw });
      toast(`${name}'s password is reset`);
    } else if (e.target.dataset.admin) {
      await api(`/api/admin/users/${encodeURIComponent(name)}/admin`, { admin: e.target.dataset.admin === '1' });
    } else if ('delete' in e.target.dataset) {
      if (!confirm(`Delete ${name}'s account? Their characters stay in each game, and you can give them a new account with the same name later.`)) return;
      await api(`/api/admin/users/${encodeURIComponent(name)}/delete`, {});
    } else if ('assign' in e.target.dataset) {
      const who = li.querySelector('[data-gm]').value;
      await api(`/api/games/${encodeURIComponent(li.dataset.room)}/members`, { name: who, role: 'gm' });
      toast(`${who} is GM of ${li.dataset.room}`);
      loadGames();
    } else return;
    renderAdmin();
  } catch (err) { $('#admin-error').textContent = err.message; }
});
$('#add-user').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    await api('/api/admin/users', { name: f.name.value, password: f.password.value, admin: f.admin.checked });
    toast(`${f.name.value} can log in now`);
    f.reset();
    renderAdmin();
  } catch (err) { $('#admin-error').textContent = err.message; }
};


// ---------- the other pages: marketplace, library, characters, looking for group ----------
const pages = initPages({ $, esc, api, toast, ago, rulesetName, RULESET_INFO, me: () => me, openNewGame, loadGames, playUrl, loadAccount });

start();

$('#open-signup').onchange = async (e) => {
  try { const r = await api('/api/admin/settings', { openSignup: e.target.checked }); toast(r.openSignup ? 'Anyone can make an account now' : 'New people need an invite link now'); } catch (er) { e.target.checked = !e.target.checked; toast(er.message, true); }
};

// ---------- admin: bring campaigns in from the desktop app ----------
$('#bring-file').onchange = (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const status = $('#bring-status');
  const fd = new FormData();
  fd.append('file', file);
  const xhr = new XMLHttpRequest(); // XHR, for the upload progress
  xhr.open('POST', '/api/admin/bring-in');
  xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) status.textContent = `Uploading… ${Math.round((ev.loaded / ev.total) * 100)}%`; };
  xhr.upload.onload = () => { status.textContent = 'Unpacking…'; };
  xhr.onload = () => {
    let d = {};
    try { d = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
    if (xhr.status !== 200) { status.textContent = d.error || `That didn't work (${xhr.status})`; return; }
    const names = d.campaigns.map((c) => (c.id === c.from ? c.id : `${c.from} → ${c.id}`));
    status.textContent = d.campaigns.length
      ? `Brought in ${d.campaigns.length} campaign${d.campaigns.length === 1 ? '' : 's'}: ${names.join(', ')}. ${d.uploads} pictures, ${d.pdfs} PDFs.`
      : "No campaigns in that zip. Zip the whole campaigns folder (it has a 'rooms' folder inside).";
    loadGames();
  };
  xhr.onerror = () => { status.textContent = 'The upload stopped. Try again.'; };
  status.textContent = 'Uploading…';
  xhr.send(fd);
};

// a name or photo inside a window (People, Players & invites, Notifications) opens that person's profile behind it
document.addEventListener('click', (e) => {
  const link = e.target.closest('dialog .person-link');
  if (link) link.closest('dialog').close();
});
