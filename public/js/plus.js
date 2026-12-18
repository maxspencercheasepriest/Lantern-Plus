// Lantern Plus on the table page (the core puts this script in index.html when the add-on is loaded):
// joining from your login instead of the join form, Publish… on the campaign page, and the character vault.
import { $, esc, store, call, toast, openWindow, addExt } from '/js/util.js';
import { openWhenReady } from '/js/sheets.js';
import { systemFor } from '/js/systems.js';

document.head.insertAdjacentHTML('beforeend', `<link rel="stylesheet" href="${new URL('../css/plus.css', import.meta.url).href}">`); // next to this script, so it's stamped too
const socket = window.__lanternSocket;

// ---------- who you are comes from your login: skip the join form ----------
const params = new URLSearchParams(location.search);
fetch('/api/auth/status').then((r) => (r.ok ? r.json() : null)).then((st) => {
  if (!st?.accounts || params.get('display')) return; // a table display has its own key, no login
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

// ---------- Publish… on a game plugin (Library ▸ Plugins) ----------
addExt('plugin', {
  label: 'Publish…',
  title: 'Put this plugin in your server’s marketplace, so other GMs can use it',
  show: () => store.isGM && !!store.account,
  run: ({ plugin }) => openPublishPlugin(plugin),
});
function openPublishPlugin(p) {
  const w = openWindow(`publish-plugin-${p.key}`, { title: `Publish ${p.name}`, width: 480, height: 460 });
  w.body.innerHTML = `<form class="pp-form">
    <p class="muted small" style="margin-top:0">Puts <b>${esc(p.name)}</b> ${esc(p.version)} in the marketplace. Publishing it again later (a new version with the same id) updates it for everyone who added it.</p>
    <label class="f">What it is <textarea name="description" rows="5" maxlength="4000">${esc(p.about || '')}</textarea></label>
    <label class="check"><input type="radio" name="vis" value="private" checked> Private: on this server only</label>
    <label class="check"><input type="radio" name="vis" value="public"> Public: others can download it for their own Lantern</label>
    <label class="check"><input type="checkbox" name="shareOk"> This is mine to share (my own words, or rules whose licence allows it)</label>
    <div class="row"><button class="btn primary">Publish</button><span class="error small" role="alert"></span></div>
  </form>`;
  const f = w.body.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await fetch('/api/plugins/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: p.key, description: f.description.value, visibility: f.vis.value, shareOk: f.shareOk.checked }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'That didn’t publish');
      w.close();
      toast(`${d.module.title} is in the marketplace${d.module.version > 1 ? ` (version ${d.module.version})` : ''}`);
    } catch (er) { f.querySelector('.error').textContent = er.message; }
  };
}

// ---------- Publish… in Scene ▸ Connect… (a Connect template for the marketplace) ----------
try {
  addExt('connect', {
    label: 'Publish to the marketplace…',
    title: 'Share this Connect setup (never its keys) as a template other GMs can add to their games',
    show: () => store.isGM && !!store.account,
    run: (ctx) => openPublishConnect(ctx),
  });
} catch { /* an older core without the connect place */ }
async function openPublishConnect(ctx) {
  let bundle;
  try { bundle = await ctx.bundle({}); } catch (e) { return toast(e.message, true); }
  const w = openWindow('publish-connect', { title: 'Publish a Connect template', width: 520, height: 600 });
  const reqs = bundle.requests;
  w.body.innerHTML = `<form class="pp-form">
    <p class="muted small" style="margin-top:0">Other GMs on this server add it to a game from the marketplace, then type their own keys. Keys, passwords, MQTT user names and webhook addresses never go in.</p>
    <label class="f">Name <input name="title" required maxlength="80" value="${esc(bundle.name === 'Lantern Connect' ? '' : bundle.name)}" placeholder="e.g. Home Assistant: crits flash the lights"></label>
    <label class="f">What it does <textarea name="description" rows="4" maxlength="4000">${esc(bundle.about || '')}</textarea></label>
    <fieldset><legend>Requests to include</legend>${reqs.map((r, i) => `<label class="check"><input type="checkbox" name="req" value="${i}" checked> ${esc(r.name)}</label>`).join('') || '<p class="muted small">No requests: only its webhooks go in.</p>'}</fieldset>
    ${bundle.hooks.length ? `<label class="check"><input type="checkbox" name="hooks" checked> Its incoming webhooks (${bundle.hooks.length}; new addresses for whoever adds it)</label>` : ''}
    <label class="check"><input type="checkbox" name="hideAddresses" checked> Leave my addresses out (they may be your own house’s); people fill in theirs</label>
    <label class="check"><input type="radio" name="vis" value="private" checked> Private: on this server only</label>
    <label class="check"><input type="radio" name="vis" value="public"> Public: others can download it as a file</label>
    <label class="check"><input type="checkbox" name="shareOk"> This is mine to share</label>
    <div class="row"><button class="btn primary">Publish</button><span class="error small" role="alert"></span></div>
  </form>`;
  const f = w.body.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const keep = new Set([...f.querySelectorAll('[name=req]:checked')].map((x) => Number(x.value)));
      const requests = reqs.filter((r, i) => keep.has(i));
      const used = new Set(requests.map((r) => r.connection));
      const b = { ...bundle, name: f.title.value, requests, hooks: f.hooks?.checked ? bundle.hooks : [], connections: bundle.connections.filter((c) => used.has(c.ref)) };
      const r = await fetch('/api/connect-templates/publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bundle: b, title: f.title.value, description: f.description.value, visibility: f.vis.value, shareOk: f.shareOk.checked, hideAddresses: f.hideAddresses.checked }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'That didn’t publish');
      w.close();
      toast(`${d.module.title} is in the marketplace${d.module.version > 1 ? ` (version ${d.module.version})` : ''}`);
    } catch (er) { f.querySelector('.error').textContent = er.message; }
  };
}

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

// ---------- end of session: kudos, votes and tonight's dice ----------
addExt('campaign', {
  label: 'End session…',
  title: 'Wrap up tonight: everyone gives a kudos and votes for MVP, best moment and best death',
  show: ({ gm }) => gm && !!store.account,
  run: () => call(socket, 'plus:wrapup:start', {}).catch((e) => toast(e.message, true)),
});
const diceLine = (d) => (d ? `${esc(d.name)} — average d20 ${d.avg} over ${d.d20} roll${d.d20 === 1 ? '' : 's'}` : '');
socket.on('plus:wrapup', (w) => {
  const win = openWindow('wrapup', { title: 'Session wrap-up', width: 440, height: 620 });
  const others = w.players.filter((n) => n !== store.me);
  const opts = (list) => list.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  win.body.innerHTML = `<form class="wrapup stack">
    <p class="muted small">${esc(w.gm)} has ended the session. Thank someone and vote: the results go in the campaign log.</p>
    ${w.dice.luckiest ? `<p class="small">🍀 Luckiest dice tonight: <b>${diceLine(w.dice.luckiest)}</b>${w.dice.unluckiest ? `<br>🕯️ Cursed dice: <b>${diceLine(w.dice.unluckiest)}</b>` : ''}</p>` : ''}
    <fieldset><legend>Kudos</legend>
      <label>Give one to <select name="to"><option value="">No one this time</option>${opts(others)}</select></label>
      <div class="kudos-tags">${w.kudos.map((k, i) => `<label class="chip"><input type="radio" name="tag" value="${esc(k)}"${i ? '' : ' checked'}> ${esc(k)}</label>`).join('')}</div>
    </fieldset>
    <label>MVP of the night <select name="mvp"><option value="">Pass</option>${opts(others)}</select></label>
    <label>Best moment <input name="moment" maxlength="200" placeholder="e.g. Rick talking the cultist down"></label>
    <label>Best death <span class="muted small">(if there was one)</span><input name="death" maxlength="200" placeholder="e.g. Professor Lynch, eaten by the sea"></label>
    <div class="row"><button class="btn primary" type="submit">Send my votes</button>${store.isGM ? '<button class="btn ghost" type="button" data-close-vote>Close voting</button>' : ''}</div>
    <p class="muted small" data-progress></p>
  </form>`;
  const f = win.body.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await call(socket, 'plus:wrapup:vote', { id: w.id, kudos: f.to.value ? { to: f.to.value, tag: f.tag.value } : null, mvp: f.mvp.value, moment: f.moment.value, death: f.death.value });
      f.querySelector('button[type=submit]').disabled = true;
      f.querySelector('[data-progress]').textContent = 'Thanks! Waiting for everyone else…';
    } catch (er) { toast(er.message, true); }
  };
  const close = f.querySelector('[data-close-vote]');
  if (close) close.onclick = () => call(socket, 'plus:wrapup:finish', {}).catch((er) => toast(er.message, true));
});
socket.on('plus:wrapup:progress', ({ voted, of }) => {
  const el = document.querySelector('.wrapup [data-progress]');
  if (el) el.textContent = `${voted} of ${of} have voted. It closes by itself when everyone has, or after 15 minutes.`;
});
socket.on('plus:wrapup:result', (r) => {
  const win = openWindow('wrapup', { title: 'Session wrap-up', width: 440, height: 620 });
  const mine = r.kudos.filter((k) => k.to === store.me);
  win.body.innerHTML = `<div class="wrapup stack">
    <h3>Tonight's awards</h3>
    ${r.mvp.length ? `<p class="big">🥇 MVP: <b>${r.mvp.map(esc).join(' and ')}</b></p>` : ''}
    ${mine.length ? `<p>💐 You got kudos: ${mine.map((k) => `<b>${esc(k.tag)}</b> from ${esc(k.from)}`).join(', ')}</p>` : ''}
    ${r.moments.length ? `<p><b>Best moments</b></p><ul>${r.moments.map((m) => `<li>${esc(m.text)} <span class="muted small">(${esc(m.by)})</span></li>`).join('')}</ul>` : ''}
    ${r.deaths.length ? `<p><b>Best deaths</b></p><ul>${r.deaths.map((m) => `<li>${esc(m.text)} <span class="muted small">(${esc(m.by)})</span></li>`).join('')}</ul>` : ''}
    ${r.kudos.length ? `<p><b>Kudos</b></p><ul>${r.kudos.map((k) => `<li>${esc(k.to)}: <i>${esc(k.tag)}</i> <span class="muted small">(from ${esc(k.from)})</span></li>`).join('')}</ul>` : ''}
    ${r.dice?.luckiest ? `<p class="small">🍀 Luckiest dice: ${diceLine(r.dice.luckiest)}${r.dice.unluckiest ? `<br>🕯️ Cursed dice: ${diceLine(r.dice.unluckiest)}` : ''}</p>` : ''}
    <p class="muted small">${r.voters ? 'It’s in the campaign log too.' : 'Nobody voted this time.'} Good game!</p>
  </div>`;
});

addExt('campaign',{
 label:'Convention…',title:'Create a fresh table from this campaign and show its invitation',
 show:({gm})=>gm&&!!store.account,
 run:()=>openConvention()
});
async function openConvention(){
 const w=openWindow('convention',{title:'Convention manager',width:520,height:650});
 w.body.innerHTML='<form class="stack pad"><p>Start a fresh copy of this campaign for each table. The original stays untouched.</p><label>Table name <input name="title" maxlength="80" placeholder="Table 1"></label><button class="btn primary">Create table</button><p class="error"></p></form><div class="pad" data-result></div>';
 const form=w.body.querySelector('form'), result=w.body.querySelector('[data-result]');
 form.onsubmit=async e=>{
  e.preventDefault();const btn=form.querySelector('button');btn.disabled=true;
  try{
   const r=await fetch('/api/games/'+encodeURIComponent(store.room)+'/convention',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:form.title.value})});
   const d=await r.json();if(!r.ok)throw Error(d.error||'Could not create table');
   const url=new URL('/invite/'+encodeURIComponent(d.invite),location.origin).href;
   result.replaceChildren();
   const title=document.createElement('h3');title.textContent='Table invitation';result.append(title);
   const qr=document.createElement('div');qr.style.cssText='width:240px;max-width:100%;margin:auto';
   try{const {inviteQR}=await import('/plus/js/convention-qr.js');qr.innerHTML=inviteQR(url)}catch{qr.textContent='QR unavailable; use the link below'}result.append(qr);
   const link=document.createElement('input');link.readOnly=true;link.value=url;link.style.width='100%';result.append(link);
   const copy=document.createElement('button');copy.textContent='Copy invite';copy.onclick=()=>navigator.clipboard.writeText(url).catch(()=>link.select());result.append(copy);
   const join=document.createElement('a');join.href='/?room='+encodeURIComponent(d.room);join.textContent=' Open table as GM';join.target='_blank';join.rel='noopener';result.append(join);
   const note=document.createElement('p');note.textContent='Players sign in or register using the invitation. Expires '+new Date(d.expires).toLocaleString();result.append(note);
   const revoke=document.createElement('button');revoke.textContent='Revoke invitation';revoke.onclick=async()=>{const r=await fetch('/api/games/'+encodeURIComponent(d.room)+'/invites/'+encodeURIComponent(d.invite)+'/revoke',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});if(r.ok){qr.remove();link.remove();copy.remove();revoke.disabled=true;note.textContent='Invitation revoked'}else toast('Could not revoke invitation',true)};result.append(revoke);
  }catch(err){form.querySelector('.error').textContent=err.message}finally{btn.disabled=false}
 };
}

// ---------- the Hall of Heroes: mark a death, the memorial vote, this game's Fallen ----------
const hallView = () => import('/plus/js/hall-view.js');
const sysName = (id) => systemFor(id)?.name || id || '';
addExt('sheet', {
  label: '☠ Mark as fallen…',
  title: 'This character has died: keep them in the Fallen archive, and let the table vote them into the Hall of Heroes',
  show: () => store.isGM && !!store.account,
  run: ({ sheet, flush }) => { flush?.(); openFall(sheet); },
});
addExt('campaign', {
  label: '🏛️ Fallen & Hall…',
  title: 'The characters who died in this game, and the Hall of Heroes',
  show: () => !!store.account,
  run: () => openFallen(),
});
function openFall(sheet) {
  const name = sheet.data?.name || 'This character';
  const w = openWindow(`hall-fall-${sheet.id}`, { title: `☠ ${name} has fallen`, width: 440, height: 560 });
  w.body.innerHTML = `<form class="hall-fall-form">
    <p class="muted small" style="margin:0">${esc(name)} goes into this game’s Fallen archive for good, whatever the vote says.</p>
    <label class="f">Remembered for <textarea name="remembered" maxlength="1000" placeholder="e.g. Sacrificing himself beneath the ruins of the abbey to save the others"></textarea></label>
    <label class="f">Epitaph <input name="epitaph" maxlength="200" placeholder="e.g. He opened the door so nobody else had to."></label>
    <div class="row"><label class="f">Years <input name="years" maxlength="40" placeholder="e.g. 1924–1927"></label>
      <label class="f">Sessions played <input name="sessions" type="number" min="0" max="9999" placeholder="worked out for you"></label></div>
    <label class="check"><input type="checkbox" name="vote" checked> Hold a memorial vote at the end of the session</label>
    <label class="check"><input type="checkbox" name="announce" checked> Announce it in chat</label>
    <div class="row"><button class="btn primary">Mark as fallen</button><span class="error small" role="alert"></span></div>
  </form>`;
  const f = w.body.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      await call(socket, 'hall:fall', { sheetId: sheet.id, remembered: f.remembered.value, epitaph: f.epitaph.value, years: f.years.value, sessions: f.sessions.value, vote: f.vote.checked, announce: f.announce.checked });
      w.close();
      toast(`${name} is in the Fallen archive${f.vote.checked ? ': the table votes when you press End session…' : ''}`);
    } catch (er) { f.querySelector('.error').textContent = er.message; }
  };
}
async function openFallen() {
  const w = openWindow('hall-fallen', { title: '🏛️ Fallen & Hall of Heroes', width: 760, height: 640 });
  w.body.innerHTML = '<p class="muted pad">Opening the archive…</p>';
  let d;
  try { d = await call(socket, 'hall:list', {}); } catch (e) { w.body.innerHTML = `<p class="error pad">${esc(e.message)}</p>`; return; }
  const hv = await hallView();
  const gm = store.isGM;
  const waiting = d.entries.filter((e) => e.status === 'fallen' && e.wantVote);
  const entries = d.entries.map((e) => ({ ...e, look: d.look, voteLine: e.status === 'inducted' ? (e.vote?.unanimous ? 'Inducted unanimously' : 'Inducted') : e.status === 'voting' ? 'The table is voting' : e.status === 'notInducted' ? 'In the Fallen archive' : e.wantVote ? 'Waiting for the memorial vote' : 'In the Fallen archive' }));
  w.body.innerHTML = `<div class="hall-win">
    <p class="muted small" style="margin-top:0">Everyone who died in this game stays here. Those the table votes in are in the <a href="/home.html#hall" target="_blank" rel="noopener">Hall of Fallen Heroes</a>, which everyone on this server can see. Click a character to read their tributes and leave yours.</p>
    ${gm ? `<div class="row">
      <label>Look <select data-look><option value="auto">Match the game</option>${Object.entries(d.looks).map(([k, v]) => `<option value="${esc(k)}"${d.chosen === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      ${waiting.length && !d.vote ? `<button class="btn primary" data-vote>Hold the memorial vote (${waiting.length})</button>` : ''}
      ${d.vote ? '<button class="btn" data-close-vote>Close the memorial vote</button>' : ''}
    </div>` : ''}
    ${entries.length ? `<div class="hall-grid">${entries.map((e) => `<div>${hv.tileHtml(e, { systemName: sysName })}${gm ? `<div class="hall-gm">
      ${e.status === 'notInducted' && e.round < 2 && !d.vote ? `<button class="btn ghost" data-again="${esc(e.id)}">Vote again</button>` : ''}
      ${e.status !== 'voting' ? `<button class="btn ghost" data-edit="${esc(e.id)}">Edit</button><button class="btn ghost" data-del="${esc(e.id)}">Delete</button>` : ''}</div>` : ''}</div>`).join('')}</div>`
      : '<p class="muted">Nobody has fallen in this game yet. The GM marks a death from the character’s sheet: ☠ Mark as fallen…</p>'}
  </div>`;
  hv.paintCards(w.body, entries, { systemName: sysName });
  const q = (s) => w.body.querySelector(s);
  q('[data-look]')?.addEventListener('change', (e) => call(socket, 'hall:look', { look: e.target.value }).then(openFallen).catch((er) => toast(er.message, true)));
  q('[data-vote]')?.addEventListener('click', () => call(socket, 'hall:vote:start', {}).catch((er) => toast(er.message, true)));
  q('[data-close-vote]')?.addEventListener('click', () => call(socket, 'hall:vote:close', {}).catch((er) => toast(er.message, true)));
  w.body.onclick = async (e) => {
    const t = e.target.closest('[data-again], [data-edit], [data-del], .hall-tile');
    if (!t) return;
    if (t.dataset.again) return call(socket, 'hall:vote:start', { ids: [t.dataset.again] }).catch((er) => toast(er.message, true));
    if (t.dataset.del) {
      const en = entries.find((x) => x.id === t.dataset.del);
      if (!confirm(`Delete ${en.name} from the Fallen archive? Their tributes go too. (Only for a death marked by mistake.)`)) return;
      return call(socket, 'hall:delete', { id: en.id }).then(openFallen).catch((er) => toast(er.message, true));
    }
    if (t.dataset.edit) return openEditFallen(entries.find((x) => x.id === t.dataset.edit));
    window.open(`/home.html#hall/${encodeURIComponent(t.dataset.entry)}`, '_blank', 'noopener');
  };
}
function openEditFallen(en) {
  const w = openWindow(`hall-edit-${en.id}`, { title: `Edit ${en.name}`, width: 440, height: 480 });
  w.body.innerHTML = `<form class="hall-fall-form">
    <label class="f">Remembered for <textarea name="remembered" maxlength="1000">${esc(en.remembered)}</textarea></label>
    <label class="f">Epitaph <input name="epitaph" maxlength="200" value="${esc(en.epitaph)}"></label>
    <div class="row"><label class="f">Years <input name="years" maxlength="40" value="${esc(en.years)}"></label>
      <label class="f">Sessions played <input name="sessions" type="number" min="0" max="9999" value="${esc(en.sessions)}"></label></div>
    <div class="row"><button class="btn primary">Save</button><span class="error small" role="alert"></span></div>
  </form>`;
  const f = w.body.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { await call(socket, 'hall:edit', { id: en.id, remembered: f.remembered.value, epitaph: f.epitaph.value, years: f.years.value, sessions: f.sessions.value }); w.close(); } catch (er) { f.querySelector('.error').textContent = er.message; }
  };
}
socket.on('plus:hall', () => { if (document.querySelector('.hall-win')?.isConnected) openFallen(); });
socket.on('plus:hall:vote', async (v) => {
  const hv = await hallView();
  const w = openWindow('hall-vote', { title: '🏛️ Memorial vote', width: 520, height: 620 });
  const mayVote = v.players.includes(store.me);
  w.body.innerHTML = `<form class="hall-ballot pad">
    <p class="muted small" style="margin:0">Should they enter the Hall of Fallen Heroes, for everyone on this server to remember? Your vote is anonymous: only the totals are kept. A simple majority of the votes cast inducts them, and they stay in this game’s Fallen archive either way.</p>
    ${v.entries.map((e) => `<div class="ballot-row">${hv.cardHtml(e)}<div>
      <b>${esc(e.name)}</b> <span class="muted small">${esc(hv.factsLine(e, sysName))}</span>
      ${e.epitaph ? `<p class="small" style="margin:4px 0"><i>“${esc(e.epitaph)}”</i></p>` : ''}
      ${e.remembered ? `<p class="small muted" style="margin:4px 0">${esc(e.remembered)}</p>` : ''}
      ${mayVote ? `<div class="choices">${[['yes', 'Induct'], ['no', 'Not this time'], ['abstain', 'Abstain']].map(([k, l]) => `<label><input type="radio" name="c-${esc(e.id)}" value="${k}"${k === 'abstain' ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>` : ''}
    </div></div>`).join('')}
    ${mayVote ? '<div class="row"><button class="btn primary">Cast my vote</button></div>' : '<p class="muted small">You weren’t at the table when the vote opened, so you can’t vote this time.</p>'}
    ${store.isGM ? '<button class="btn ghost" type="button" data-close-vote>Close the vote</button>' : ''}
    <p class="muted small" data-progress>${v.voted} of ${v.of} have voted.</p>
  </form>`;
  hv.paintCards(w.body, v.entries, { systemName: sysName });
  const f = w.body.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const choices = Object.fromEntries(v.entries.map((en) => [en.id, f[`c-${en.id}`]?.value || 'abstain']));
    try {
      await call(socket, 'hall:vote:cast', { id: v.id, choices });
      for (const el of f.querySelectorAll('input, button[type=submit], button:not([type])')) el.disabled = true;
      f.querySelector('[data-progress]').textContent = 'Thank you. Waiting for everyone else…';
    } catch (er) { toast(er.message, true); }
  };
  f.querySelector('[data-close-vote]')?.addEventListener('click', () => call(socket, 'hall:vote:close', {}).catch((er) => toast(er.message, true)));
});
socket.on('plus:hall:progress', ({ voted, of }) => {
  const el = document.querySelector('.hall-ballot:not(.infamy-ballot) [data-progress]');
  if (el && !/Thank you/.test(el.textContent)) el.textContent = `${voted} of ${of} have voted. It closes by itself when everyone has, or after 15 minutes.`;
});
socket.on('plus:hall:result', async (r) => {
  const hv = await hallView();
  const w = openWindow('hall-vote', { title: '🏛️ Memorial vote', width: 520, height: 620 });
  const line = (e) => (e.status === 'inducted' ? (e.vote.unanimous ? 'Inducted unanimously' : `Inducted (${e.vote.yes} to ${e.vote.no})`) : `Not this time (${e.vote.yes} to ${e.vote.no}): they stay in the Fallen archive`);
  w.body.innerHTML = `<div class="hall-ballot pad">
    ${r.entries.map((e) => `<div class="ballot-row">${hv.cardHtml(e)}<div><b>${esc(e.name)}</b><p>${e.status === 'inducted' ? '🏛️ ' : ''}${esc(line(e))}</p>
      ${e.status === 'inducted' ? `<a class="btn" href="/home.html#hall/${encodeURIComponent(e.id)}" target="_blank" rel="noopener">See them in the Hall</a>` : ''}</div></div>`).join('')}
  </div>`;
  hv.paintCards(w.body, r.entries, { systemName: sysName });
});

// ---------- the Hall of Infamy: mark a villain defeated, the table's vote, this game's Rogues' gallery ----------
const villainView = (e, look) => ({ ...e, villain: true, look: look || e.look });
addExt('sheet', {
  label: '💀 Mark as defeated…',
  title: 'This villain has been brought down: keep them in the Rogues’ gallery, and let the table vote them into the Hall of Infamy',
  show: () => store.isGM && !!store.account,
  run: ({ sheet, flush }) => { flush?.(); openDefeat(sheet); },
});
addExt('campaign', {
  label: '💀 Villains & Infamy…',
  title: 'The villains brought down in this game, and the Hall of Infamy',
  show: () => !!store.account,
  run: () => openRogues(),
});
function openDefeat(sheet) {
  const name = sheet.data?.name || 'This villain';
  const w = openWindow(`infamy-defeat-${sheet.id}`, { title: `💀 ${name} is defeated`, width: 440, height: 600 });
  w.body.innerHTML = `<form class="hall-fall-form">
    <p class="muted small" style="margin:0">${esc(name)} goes into this game’s Rogues’ gallery for good, whatever the vote says. If they come back, mark them Returned! there, and you can defeat them again.</p>
    <label class="f">How they were brought down <input name="fate" maxlength="200" placeholder="e.g. Thrown from the airship over the Channel"></label>
    <label class="f">By whose hand <input name="foe" maxlength="80" placeholder="e.g. Ada Brightwater"></label>
    <label class="f">Infamous for <textarea name="remembered" maxlength="1000" placeholder="e.g. Poisoning the Duke and framing the party for it"></textarea></label>
    <label class="f">Last words <input name="epitaph" maxlength="200" placeholder="e.g. You haven’t seen the last of me."></label>
    <label class="check"><input type="checkbox" name="vote" checked> Hold a Hall of Infamy vote at the end of the session</label>
    <label class="check"><input type="checkbox" name="announce" checked> Announce it in chat</label>
    <div class="row"><button class="btn primary">Mark as defeated</button><span class="error small" role="alert"></span></div>
  </form>`;
  const f = w.body.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const r = await call(socket, 'infamy:defeat', { sheetId: sheet.id, fate: f.fate.value, foe: f.foe.value, remembered: f.remembered.value, epitaph: f.epitaph.value, vote: f.vote.checked, announce: f.announce.checked });
      w.close();
      toast(r.again ? `${name} is defeated again` : `${name} is in the Rogues’ gallery${f.vote.checked ? ': the table votes when you press End session…' : ''}`);
    } catch (er) { f.querySelector('.error').textContent = er.message; }
  };
}
async function openRogues() {
  const w = openWindow('infamy-rogues', { title: '💀 Villains & the Hall of Infamy', width: 760, height: 640 });
  w.body.innerHTML = '<p class="muted pad">Opening the Rogues’ gallery…</p>';
  let d;
  try { d = await call(socket, 'infamy:list', {}); } catch (e) { w.body.innerHTML = `<p class="error pad">${esc(e.message)}</p>`; return; }
  const hv = await hallView();
  const gm = store.isGM;
  const waiting = d.entries.filter((e) => e.status === 'fallen' && e.wantVote);
  const entries = d.entries.map((e) => villainView(e, d.look));
  w.body.innerHTML = `<div class="hall-win infamy-win">
    <p class="muted small" style="margin-top:0">Every villain brought down in this game stays here. Those the table votes in are in the <a href="/home.html#infamy" target="_blank" rel="noopener">Hall of Infamy</a>, which everyone on this server can see. Click one to read the grudges and add yours.</p>
    ${gm ? `<div class="row">
      <label>Look <select data-look><option value="auto">Match the game</option>${Object.entries(d.looks).map(([k, v]) => `<option value="${esc(k)}"${d.chosen === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label>
      ${waiting.length && !d.vote ? `<button class="btn primary" data-vote>Hold the Hall of Infamy vote (${waiting.length})</button>` : ''}
      ${d.vote ? '<button class="btn" data-close-vote>Close the Hall of Infamy vote</button>' : ''}
    </div>` : ''}
    ${entries.length ? `<div class="hall-grid">${entries.map((e) => `<div>${hv.tileHtml(e, { systemName: sysName })}${gm ? `<div class="hall-gm">
      ${e.status === 'notInducted' && e.round < 2 && !d.vote ? `<button class="btn ghost" data-again="${esc(e.id)}">Vote again</button>` : ''}
      ${e.status !== 'voting' ? `<button class="btn ghost" data-back="${esc(e.id)}">${e.returned ? 'Not back after all' : '😈 Returned!'}</button><button class="btn ghost" data-edit="${esc(e.id)}">Edit</button><button class="btn ghost" data-del="${esc(e.id)}">Delete</button>` : ''}</div>` : ''}</div>`).join('')}</div>`
      : '<p class="muted">No villain has been defeated in this game yet. The GM marks one from their sheet: 💀 Mark as defeated…</p>'}
  </div>`;
  hv.paintCards(w.body, entries, { systemName: sysName });
  const q = (s) => w.body.querySelector(s);
  const fail = (er) => toast(er.message, true);
  q('[data-look]')?.addEventListener('change', (e) => call(socket, 'infamy:look', { look: e.target.value }).then(openRogues).catch(fail));
  q('[data-vote]')?.addEventListener('click', () => call(socket, 'infamy:vote:start', {}).catch(fail));
  q('[data-close-vote]')?.addEventListener('click', () => call(socket, 'infamy:vote:close', {}).catch(fail));
  w.body.onclick = async (e) => {
    const t = e.target.closest('[data-again], [data-back], [data-edit], [data-del], .hall-tile');
    if (!t) return;
    const en = entries.find((x) => x.id === (t.dataset.again || t.dataset.back || t.dataset.edit || t.dataset.del || t.dataset.entry));
    if (t.dataset.again) return call(socket, 'infamy:vote:start', { ids: [en.id] }).catch(fail);
    if (t.dataset.back) return en.returned ? call(socket, 'infamy:returned', { id: en.id, on: false }).catch(fail) : openReturned(en);
    if (t.dataset.del) {
      if (!confirm(`Delete ${en.name} from the Rogues’ gallery? Their grudges go too. (Only for a defeat marked by mistake: if they came back, use Returned! instead.)`)) return;
      return call(socket, 'infamy:delete', { id: en.id }).then(openRogues).catch(fail);
    }
    if (t.dataset.edit) return openEditVillain(en);
    window.open(`/home.html#infamy/${encodeURIComponent(en.id)}`, '_blank', 'noopener');
  };
}
function openReturned(en) {
  const w = openWindow(`infamy-back-${en.id}`, { title: `😈 ${en.name} has returned`, width: 420, height: 300 });
  w.body.innerHTML = `<form class="hall-fall-form">
    <p class="muted small" style="margin:0">They stay in the Rogues’ gallery (and the Hall of Infamy, if they’re in it), marked Returned! Defeat them again from their sheet.</p>
    <label class="f">How they came back <input name="note" maxlength="200" placeholder="e.g. Pulled from the sea by a fishing boat"></label>
    <label class="check"><input type="checkbox" name="announce" checked> Announce it in chat</label>
    <div class="row"><button class="btn primary">They’re back</button><span class="error small" role="alert"></span></div>
  </form>`;
  const f = w.body.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { await call(socket, 'infamy:returned', { id: en.id, on: true, note: f.note.value, announce: f.announce.checked }); w.close(); } catch (er) { f.querySelector('.error').textContent = er.message; }
  };
}
function openEditVillain(en) {
  const w = openWindow(`infamy-edit-${en.id}`, { title: `Edit ${en.name}`, width: 440, height: 500 });
  w.body.innerHTML = `<form class="hall-fall-form">
    <label class="f">How they were brought down <input name="fate" maxlength="200" value="${esc(en.fate)}"></label>
    <label class="f">By whose hand <input name="foe" maxlength="80" value="${esc(en.foe)}"></label>
    <label class="f">Infamous for <textarea name="remembered" maxlength="1000">${esc(en.remembered)}</textarea></label>
    <label class="f">Last words <input name="epitaph" maxlength="200" value="${esc(en.epitaph)}"></label>
    <div class="row"><button class="btn primary">Save</button><span class="error small" role="alert"></span></div>
  </form>`;
  const f = w.body.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    try { await call(socket, 'infamy:edit', { id: en.id, fate: f.fate.value, foe: f.foe.value, remembered: f.remembered.value, epitaph: f.epitaph.value }); w.close(); } catch (er) { f.querySelector('.error').textContent = er.message; }
  };
}
socket.on('plus:infamy', () => { if (document.querySelector('.infamy-win')?.isConnected) openRogues(); });
socket.on('plus:infamy:vote', async (v) => {
  const hv = await hallView();
  const w = openWindow('infamy-vote', { title: '💀 Hall of Infamy vote', width: 520, height: 620 });
  const mayVote = v.players.includes(store.me);
  const entries = v.entries.map((e) => villainView(e));
  w.body.innerHTML = `<form class="hall-ballot infamy-ballot pad">
    <p class="muted small" style="margin:0">Should they enter the Hall of Infamy, for everyone on this server to remember? Your vote is anonymous: only the totals are kept. A simple majority of the votes cast puts them in, and they stay in this game’s Rogues’ gallery either way.</p>
    ${entries.map((e) => `<div class="ballot-row">${hv.cardHtml(e)}<div>
      <b>${esc(e.name)}</b> <span class="muted small">${esc(hv.factsLine(e, sysName))}</span>
      ${hv.defeatLine(e) ? `<p class="small" style="margin:4px 0">${esc(hv.defeatLine(e))}</p>` : ''}
      ${e.epitaph ? `<p class="small" style="margin:4px 0"><i>“${esc(e.epitaph)}”</i></p>` : ''}
      ${e.remembered ? `<p class="small muted" style="margin:4px 0">${esc(e.remembered)}</p>` : ''}
      ${mayVote ? `<div class="choices">${[['yes', 'Infamous'], ['no', 'Not this time'], ['abstain', 'Abstain']].map(([k, l]) => `<label><input type="radio" name="c-${esc(e.id)}" value="${k}"${k === 'abstain' ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div>` : ''}
    </div></div>`).join('')}
    ${mayVote ? '<div class="row"><button class="btn primary">Cast my vote</button></div>' : '<p class="muted small">You weren’t at the table when the vote opened, so you can’t vote this time.</p>'}
    ${store.isGM ? '<button class="btn ghost" type="button" data-close-vote>Close the vote</button>' : ''}
    <p class="muted small" data-progress>${v.voted} of ${v.of} have voted.</p>
  </form>`;
  hv.paintCards(w.body, entries, { systemName: sysName });
  const f = w.body.querySelector('form');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const choices = Object.fromEntries(entries.map((en) => [en.id, f[`c-${en.id}`]?.value || 'abstain']));
    try {
      await call(socket, 'infamy:vote:cast', { id: v.id, choices });
      for (const el of f.querySelectorAll('input, button[type=submit], button:not([type])')) el.disabled = true;
      f.querySelector('[data-progress]').textContent = 'Thank you. Waiting for everyone else…';
    } catch (er) { toast(er.message, true); }
  };
  f.querySelector('[data-close-vote]')?.addEventListener('click', () => call(socket, 'infamy:vote:close', {}).catch((er) => toast(er.message, true)));
});
socket.on('plus:infamy:progress', ({ voted, of }) => {
  const el = document.querySelector('.infamy-ballot [data-progress]');
  if (el && !/Thank you/.test(el.textContent)) el.textContent = `${voted} of ${of} have voted. It closes by itself when everyone has, or after 15 minutes.`;
});
socket.on('plus:infamy:result', async (r) => {
  const hv = await hallView();
  const w = openWindow('infamy-vote', { title: '💀 Hall of Infamy vote', width: 520, height: 620 });
  const entries = r.entries.map((e) => villainView(e));
  const line = (e) => (e.status === 'inducted' ? (e.vote.unanimous ? 'Into the Hall of Infamy, by unanimous vote' : `Into the Hall of Infamy (${e.vote.yes} to ${e.vote.no})`) : `Not this time (${e.vote.yes} to ${e.vote.no}): they stay in the Rogues’ gallery`);
  w.body.innerHTML = `<div class="hall-ballot infamy-ballot pad">
    ${entries.map((e) => `<div class="ballot-row">${hv.cardHtml(e)}<div><b>${esc(e.name)}</b><p>${e.status === 'inducted' ? '💀 ' : ''}${esc(line(e))}</p>
      ${e.status === 'inducted' ? `<a class="btn" href="/home.html#infamy/${encodeURIComponent(e.id)}" target="_blank" rel="noopener">See them in the Hall of Infamy</a>` : ''}</div></div>`).join('')}
  </div>`;
  hv.paintCards(w.body, entries, { systemName: sysName });
});
