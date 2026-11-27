// Lantern Plus on the table page (the core puts this script in index.html when the add-on is loaded):
// joining from your login instead of the join form, Publish… on the campaign page, and the character vault.
import { $, esc, store, call, toast, openWindow, addExt } from '/js/util.js';
import { openWhenReady } from '/js/sheets.js';
import { systemFor } from '/js/systems.js';

document.head.insertAdjacentHTML('beforeend', '<link rel="stylesheet" href="/plus/css/plus.css">');
const socket = window.__lanternSocket;

// ---------- who you are comes from your login: skip the join form ----------
const params = new URLSearchParams(location.search);
fetch('/api/auth/status').then((r) => (r.ok ? r.json() : null)).then((st) => {
  if (!st?.accounts) return;
  const room = params.get('room');
  if (!st.user || !room) {
    location.href = st.user ? '/home.html' : `/home.html?next=${encodeURIComponent(location.pathname + location.search)}`;
    return;
  }
  store.account = st.user;
  const form = $('#join-form');
  form.room.value = room;
  form.name.value = st.user.name;
  for (const l of form.querySelectorAll('label')) l.hidden = true;
  $('#join-hint').textContent = `Joining ${room} as ${st.user.name}…`;
  form.querySelector('button[type=submit]').hidden = true;
  $('#join-home').hidden = false;
  $('#my-games-link').hidden = false;
  store.emit('ext', 'all'); // the vault and publish buttons can show now
  const go = () => form.requestSubmit();
  if (socket.connected) go(); else socket.once('connect', go);
}).catch(() => { /* no logins here: the normal join form */ });

// ---------- Publish… on the campaign page ----------
addExt('campaign', {
  label: 'Publish…',
  title: 'Put this campaign in your server’s marketplace, so other GMs can run it',
  show: ({ gm }) => gm && !!store.account,
  run: () => import('/plus/js/publish.js').then((m) => m.openPublish()),
});

// ---------- the character vault ----------
addExt('sheet', {
  label: 'Save to my vault',
  title: 'Keep a copy with your account, to use in your other games',
  show: ({ editable }) => editable && !!store.account,
  run: ({ sheet, flush }) => {
    flush();
    // let a pending edit reach the server first
    setTimeout(() => call(socket, 'vault:save', { id: sheet.id })
      .then((r) => toast(`${r.name} is in your vault: add it to another game from Sheets → From my vault`))
      .catch((e) => toast(e.message, true)), 500);
  },
});
addExt('sheetsPanel', {
  label: 'From my vault',
  title: 'Add a copy of a character from your vault',
  show: () => !!store.account,
  run: ({ system }) => openVault(system),
});

async function openVault(ruleset) {
  const w = openWindow('vault', { title: 'From my vault', width: 440, height: 520 });
  w.body.innerHTML = '<p class="muted pad">Opening your vault…</p>';
  let list;
  try { list = (await call(socket, 'vault:list', {})).characters; } catch (e) { w.body.innerHTML = `<p class="error pad">${esc(e.message)}</p>`; return; }
  list.sort((a, b) => ((b.system === ruleset) - (a.system === ruleset)) || b.saved - a.saved);
  w.body.innerHTML = list.length ? `<p class="muted small pad">Adds a copy to this game. Changes here don't change your vault copy until you save it again.</p>
    <ul class="sheet-list vault-list">${list.map((c) => `<li data-id="${esc(c.id)}">
      <span><b>${esc(c.name)}</b><br><span class="sys">${esc(systemFor(c.system).name)}${c.from?.title ? ` · from ${esc(c.from.title)}` : ''}${c.system !== ruleset ? ' · <i>a different game system</i>' : ''}</span></span>
      <button class="btn">Add</button></li>`).join('')}</ul>`
    : '<p class="muted pad">Your vault is empty. Open one of your characters and press <b>Save to my vault</b> to keep a copy with your account.</p>';
  for (const li of w.body.querySelectorAll('li[data-id]')) {
    li.querySelector('button').onclick = async () => {
      try { const r = await call(socket, 'vault:add', { id: li.dataset.id }); openWhenReady(r.id); toast('Added to this game'); w.close(); } catch (e) { toast(e.message, true); }
    };
  }
}

// ---------- profile photos at the table: in the "who's here" chips and beside chat messages ----------
let avatars = {};
let fetched = 0;
async function loadAvatars(force = false) {
  if (!store.account || (!force && Date.now() - fetched < 30e3)) return;
  fetched = Date.now();
  try { avatars = (await (await fetch('/api/avatars')).json()).avatars || {}; } catch { /* keep what we had */ }
  decorate();
}
const face = (name) => {
  const url = avatars[name];
  if (!url) return null;
  const i = document.createElement('img');
  i.className = 'plus-face';
  i.src = url; i.alt = ''; i.loading = 'lazy';
  return i;
};
function decorate() {
  for (const chip of document.querySelectorAll('#presence > span')) {
    if (chip.querySelector('.plus-face')) continue;
    const name = chip.textContent.replace(/^●\s*/, '').trim();
    const f = face(name);
    if (f) chip.prepend(f);
  }
  for (const who of document.querySelectorAll('#chat-log .who > span:first-child')) {
    if (who.previousElementSibling?.classList.contains('plus-face')) continue;
    const f = face(who.textContent.trim());
    if (f) who.before(f);
  }
}
socket.on('presence', (users) => {
  // someone new, or someone without a photo yet: ask again (at most every 30 seconds)
  loadAvatars(users.some((u) => !(u.name in avatars)) && Date.now() - fetched > 30e3);
  setTimeout(decorate, 0); // after the core has drawn the chips
});
new MutationObserver(() => decorate()).observe(document.getElementById('chat-log') || document.body, { childList: true });
store.on?.('ext', () => loadAvatars(true));

// ---------- achievements: a moment at the table when you earn one ----------
socket.on('plus:achievement', (list) => {
  for (const a of list || []) toast(`🏆 Achievement: ${a.icon} ${a.name} — ${a.text}`);
});
// names in the "who's here" chips open that person's profile (in a new tab, so the game stays put)
document.getElementById('presence')?.addEventListener('click', (e) => {
  const chip = e.target.closest('span');
  if (!chip || !store.account) return;
  const name = chip.textContent.replace(/^●\s*/, '').trim();
  if (name) window.open(`/home.html#u/${encodeURIComponent(name)}`, '_blank', 'noopener');
});

// ---------- the game's own board, from the campaign page ----------
addExt('campaign', {
  label: 'Discussion board',
  title: 'This game’s board on the forum: only its players see it',
  show: () => !!store.account,
  run: () => window.open(`/home.html#forum/b/${encodeURIComponent(`game:${store.room}`)}`, '_blank', 'noopener'),
});
