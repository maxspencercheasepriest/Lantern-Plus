// My games' other pages (Lantern Server with logins): the marketplace, your library of modules, your character
// vault and looking for group. home.js hands over its helpers; the server side is in community.js.
import { renderMarkdown } from '/js/markdown.js';
import { listingHtml, wireListings } from './lfgview.js';
import { FINISHES } from '/shared/dicestyle.js';
import { loadDiceDesigner, loadTokenDesigner, loadCardDesigner } from './home-designers.js';

export function initPages(k) {
  const { $, esc, api, toast, ago, rulesetName, RULESET_INFO } = k;
  const PAGES = ['games', 'market', 'library', 'characters', 'lfg', 'account', 'events', 'dice', 'tokens', 'cards'];
  let current = 'games';
  let market = [];

  const sizeOf = (n) => (!n ? '' : n > 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n > 1024 ** 2 ? `${Math.round(n / 1024 ** 2)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const stars = (n) => `<span class="stars" title="${n ? `${n} out of 5` : 'No reviews yet'}">${[1, 2, 3, 4, 5].map((i) => `<i class="${n >= i - 0.25 ? 'on' : n >= i - 0.75 ? 'half' : ''}">★</i>`).join('')}</span>`;
  const contentsLine = (c = {}) => [c.scenes && `${c.scenes} scene${c.scenes === 1 ? '' : 's'}`, c.notes && `${c.notes} notes`, c.handouts && `${c.handouts} handouts`, c.npcs && `${c.npcs} NPCs`, c.tracks && `${c.tracks} tracks`, c.tables && `${c.tables} tables`, c.market && `${c.market} market items`].filter(Boolean).join(' · ');
  const pluginLine = (h = {}) => [h.system && 'its own character sheet', h.rolls && `${h.rolls} roll${h.rolls === 1 ? '' : 's'}`, h.rules && `${h.rules} rules page${h.rules === 1 ? '' : 's'}`, h.stamps && `${h.stamps} map stamp${h.stamps === 1 ? '' : 's'}`, h.panels && `${h.panels} panel${h.panels === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
  const byLine = (m) => (m.origin ? `by ${esc(m.author)}, brought in by ${esc(m.importedBy)}` : `by <a class="person-link" href="#u/${encodeURIComponent(m.author)}">${esc(m.author)}</a>`);

  // ---------- pages ----------
  function show(page) {
    // someone's profile: #u/Name
    if (page.startsWith('u/')) {
      current = 'profile';
      for (const a of document.querySelectorAll('#dash-nav a')) a.classList.remove('active');
      for (const box of document.querySelectorAll('[data-pagebox]')) box.hidden = box.dataset.pagebox !== 'profile';
      scrollTo(0, 0);
      return loadPerson(decodeURIComponent(page.slice(2)));
    }
    // the Hall of Fallen Heroes: #hall, #hall/archive, #hall/<entry>
    if (page === 'hall' || page.startsWith('hall/')) {
      current = 'hall';
      for (const a of document.querySelectorAll('#dash-nav a')) a.classList.toggle('active', a.dataset.page === 'hall');
      for (const box of document.querySelectorAll('[data-pagebox]')) box.hidden = box.dataset.pagebox !== 'hall';
      const rest = page.slice(5);
      scrollTo(0, 0);
      return !rest || rest === 'archive' ? loadHall(rest === 'archive') : loadHallEntry(decodeURIComponent(rest));
    }
    // the Hall of Infamy: #infamy, #infamy/archive, #infamy/<entry>
    if (page === 'infamy' || page.startsWith('infamy/')) {
      current = 'infamy';
      for (const a of document.querySelectorAll('#dash-nav a')) a.classList.toggle('active', a.dataset.page === 'infamy');
      for (const box of document.querySelectorAll('[data-pagebox]')) box.hidden = box.dataset.pagebox !== 'infamy';
      const rest = page.slice(7);
      scrollTo(0, 0);
      return !rest || rest === 'archive' ? loadInfamy(rest === 'archive') : loadInfamyEntry(decodeURIComponent(rest));
    }
    // the forum: #forum, #forum/b/<board>, #forum/t/<thread>
    if (page === 'forum' || page.startsWith('forum/')) {
      current = 'forum';
      for (const a of document.querySelectorAll('#dash-nav a')) a.classList.toggle('active', a.dataset.page === 'forum');
      for (const box of document.querySelectorAll('[data-pagebox]')) box.hidden = box.dataset.pagebox !== 'forum';
      const [, kind, id] = page.split('/');
      scrollTo(0, 0);
      return kind === 'b' ? loadBoard(decodeURIComponent(id)) : kind === 't' ? loadThread(id) : loadForum();
    }
    page = page.split('?')[0]; // #cards?c=<character>
    if (!PAGES.includes(page)) page = 'games';
    current = page;
    for (const a of document.querySelectorAll('#dash-nav a')) a.classList.toggle('active', a.dataset.page === page);
    for (const box of document.querySelectorAll('[data-pagebox]')) box.hidden = box.dataset.pagebox !== page;
    ({ market: loadMarket, library: loadLibrary, characters: loadVault, lfg: loadLfg, games: () => {}, account: () => k.loadAccount?.(), events: loadEvents, dice: () => loadDiceDesigner($('#dice-designer-box'), k), tokens: () => loadTokenDesigner($('#token-designer-box'), k), cards: () => loadCardDesigner($('#card-designer-box'), k) })[page]();
  }
  addEventListener('hashchange', () => show(location.hash.slice(1)));
  for (const id of Object.keys(RULESET_INFO)) $('#market-system').insertAdjacentHTML('beforeend', `<option value="${esc(id)}">${esc(RULESET_INFO[id].name)}</option>`);

  // ---------- a module, as a card ----------
  function card(m, where) {
    return `<article class="game module" data-module="${esc(m.id)}">
      <div class="game-thumb">
        ${m.cover ? `<img src="${esc(m.cover)}" alt="" loading="lazy">` : m.kind === 'plugin' ? '<span class="plugin-mark" aria-hidden="true">🧩</span>' : m.kind === 'connect' ? '<span class="plugin-mark" aria-hidden="true">🔗</span>' : '<span class="flame big"></span>'}
        <span class="badge corner ${m.visibility === 'public' ? 'pub' : ''}">${m.visibility === 'public' ? 'Public' : 'Private'}</span>
        ${where === 'library' && m.update ? '<span class="badge corner-left hot">Updated</span>' : ''}
        ${m.withdrawn ? '<span class="badge corner-left">Withdrawn</span>' : ''}
      </div>
      <div class="game-body">
        <h2 class="game-name">${esc(m.title)}</h2>
        <p class="muted small">${m.kind === 'plugin' ? 'Game plugin' : m.kind === 'connect' ? 'Connect template' : esc(rulesetName(m.ruleset))} · ${byLine(m)}</p>
        <p class="small">${stars(m.stars)} <span class="muted">${m.reviews ? `${m.stars} (${m.reviews})` : 'No reviews yet'}</span></p>
        <p class="muted small">${esc(m.kind === 'plugin' ? pluginLine(m.plugin?.has) : m.kind === 'connect' ? m.connect?.text || '' : contentsLine(m.contents))}${m.size ? ` · ${sizeOf(m.size)}` : ''}</p>
        <div class="game-actions">
          ${where === 'library' && (m.kind === 'plugin' || m.kind === 'connect') ? `<button class="btn primary" data-open="${esc(m.id)}">${m.kind === 'connect' ? 'Add to a game…' : 'Turn on in a game…'}</button>`
            : where === 'library' ? `<button class="btn primary" data-start="${esc(m.id)}">Start a game</button>` : m.inLibrary ? '<span class="badge">In your library</span>' : `<button class="btn primary" data-add="${esc(m.id)}">Add to library</button>`}
          <button class="btn ghost" data-open="${esc(m.id)}">Details</button>
        </div>
      </div>
    </article>`;
  }

  // ---------- marketplace ----------
  async function loadMarket() {
    try { market = (await api('/api/modules')).modules; } catch (e) { return toast(e.message, true); }
    drawMarket();
  }
  function drawMarket() {
    const q = $('#market-search').value.trim().toLowerCase();
    const sys = $('#market-system').value;
    const list = market.filter((m) => (!sys || m.ruleset === sys) && (!q || `${m.title} ${m.description} ${m.author}`.toLowerCase().includes(q)));
    $('#market').innerHTML = list.map((m) => card(m, 'market')).join('');
    $('#market-empty').hidden = market.length > 0;
    if (market.length && !list.length) $('#market').innerHTML = '<p class="muted">Nothing matches that.</p>';
  }
  $('#market-search').oninput = drawMarket;
  $('#market-system').onchange = drawMarket;

  // ---------- library ----------
  async function loadLibrary() {
    let list;
    try { list = (await api('/api/my-library')).modules; } catch (e) { return toast(e.message, true); }
    $('#library').innerHTML = list.map((m) => card(m, 'library')).join('');
    $('#library-empty').hidden = list.length > 0;
    $('#lib-dot').hidden = !list.some((m) => m.update);
  }

  // clicks on module cards, wherever they are
  for (const box of [$('#market'), $('#library')]) {
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('button');
      if (!b) { const c = e.target.closest('[data-module]'); if (c) openModule(c.dataset.module); return; }
      try {
        if (b.dataset.add) { await api(`/api/modules/${b.dataset.add}/library`, { on: true }); toast('Added to your library: start a game from it there, or from Create new game'); loadMarket(); }
        else if (b.dataset.start) k.openNewGame(b.dataset.start);
        else if (b.dataset.open) openModule(b.dataset.open);
      } catch (er) { toast(er.message, true); }
    });
  }

  // ---------- one module: everything about it, and the reviews ----------
  async function openModule(id) {
    let m;
    try { m = (await api(`/api/modules/${id}`)).module; } catch (e) { return toast(e.message, true); }
    if (m.update) api(`/api/modules/${id}/seen`, {}).then(() => current === 'library' && loadLibrary()).catch(() => {});
    const me = k.me();
    const myReview = m.reviews.find((r) => r.by === me.name);
    const canReview = !m.canEdit || m.origin;
    $('#mod-title').textContent = m.title;
    const tool = m.kind === 'plugin' || m.kind === 'connect';
    $('#mod-body').innerHTML = `
      <div class="mod-cover${tool && !m.cover ? ' plugin' : ''}" ${m.cover ? `style="background-image:url('${esc(m.cover)}')"` : ''}>${tool && !m.cover ? `<span class="plugin-mark" aria-hidden="true">${m.kind === 'connect' ? '🔗' : '🧩'}</span>` : ''}</div>
      <div class="mod-meta">
        <span class="chip">${m.kind === 'plugin' ? '🧩 Game plugin' : m.kind === 'connect' ? '🔗 Connect template' : esc(rulesetName(m.ruleset))}</span>
        <span class="chip ${m.visibility === 'public' ? 'pub' : ''}">${m.visibility === 'public' ? 'Public: can be exported' : 'Private: stays on this server'}</span>
        <span class="chip">Version ${m.version} · ${esc(new Date(m.updated).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }))}</span>
        ${m.size ? `<span class="chip">${sizeOf(m.size)}</span>` : ''}
      </div>
      <p class="muted small">${byLine(m)}${m.origin?.server ? ` (from ${esc(m.origin.server)})` : ''} · ${stars(m.stars)} ${m.reviews.length ? `${m.stars} from ${m.reviews.length} review${m.reviews.length === 1 ? '' : 's'}` : 'no reviews yet'}</p>
      ${m.update ? `<p class="note">There's a newer version than the one you added. New games you start get version ${m.version}; games you've already started stay as they are.</p>` : ''}
      <div class="md mod-desc">${m.description ? renderMarkdown(m.description) : '<p class="muted">No description.</p>'}</div>
      <h3>What's in it</h3>
      <p>${esc((m.kind === 'plugin' ? pluginLine(m.plugin?.has) : m.kind === 'connect' ? m.connect?.text : contentsLine(m.contents)) || 'Nothing listed')}</p>
      ${m.kind === 'connect' ? '<p class="muted small">A Connect template adds connections, requests and webhooks to a game you run (Scene ▸ Connect…). No keys come with it: type your own, and check each address before you switch it on.</p>' : ''}
      ${m.kind === 'plugin' ? `<p class="muted small">A game plugin adds a game to Lantern: turn it on in a game you run, then pick it as the game in the Scene tab.${m.plugin?.licence ? ` Licence: ${esc(m.plugin.licence)}.` : ''}</p>` : ''}
      ${m.pdfs?.length ? `<p class="small">PDFs: ${m.pdfs.map((p) => esc(p.title)).join(', ')}</p>` : ''}
      <div class="mod-actions">
        ${m.inLibrary && tool ? `<span class="inline mod-use"><select data-use-room aria-label="Which game"><option value="">${m.kind === 'connect' ? 'Add it to…' : 'Turn it on in…'}</option></select><button class="btn primary" data-m="use">${m.kind === 'connect' ? 'Add it' : 'Turn it on'}</button></span><button class="btn ghost" data-m="unlib">Remove from my library</button>`
          : m.inLibrary ? `<button class="btn primary" data-m="start">Start a game from it</button><button class="btn ghost" data-m="unlib">Remove from my library</button>`
          : `<button class="btn primary" data-m="lib">Add to library</button>`}
        ${m.canExport ? `<a class="btn" data-m="export" download>${m.kind === 'plugin' ? 'Download (.zip)' : m.kind === 'connect' ? 'Download (.lantern-connect)' : 'Export .lantern file'}</a>` : ''}
        <span class="grow"></span>
        ${m.canEdit && !m.origin ? `<button class="btn ghost" data-m="withdraw">${m.withdrawn ? 'Offer it again' : 'Withdraw'}</button>` : ''}
        ${me.admin ? '<button class="btn ghost danger" data-m="takedown" title="Remove it from this server: gone from the marketplace and every library">Take down</button>' : ''}
      </div>
      <h3>Reviews</h3>
      ${canReview ? `<form class="mod-review">
        <div class="inline"><span>Your review</span><select name="stars">${[5, 4, 3, 2, 1].map((n) => `<option value="${n}" ${myReview?.stars === n ? 'selected' : ''}>${'★'.repeat(n)}${'☆'.repeat(5 - n)}</option>`).join('')}</select>
        ${myReview ? '<button type="button" class="btn ghost" data-m="unreview">Delete mine</button>' : ''}</div>
        <textarea name="text" rows="3" maxlength="1500" placeholder="How did it play? What should a GM know?">${esc(myReview?.text || '')}</textarea>
        <div class="inline"><span class="grow"></span><button class="btn">${myReview ? 'Update review' : 'Post review'}</button></div>
      </form>` : '<p class="muted small">You published this one, so you can’t review it.</p>'}
      <ul class="reviews">${m.reviews.map((r) => `<li><div>${stars(r.stars)} <b>${esc(r.by)}</b> <span class="muted small">${esc(ago(r.at))}${r.version !== m.version ? ` · on version ${r.version}` : ''}</span>
        ${me.admin && r.by !== me.name ? `<button class="iconbtn" data-unreview-by="${esc(r.by)}" title="Remove this review">✕</button>` : ''}</div>${r.text ? `<p>${esc(r.text)}</p>` : ''}</li>`).join('') || '<li class="muted small">Nobody has reviewed it yet.</li>'}</ul>
      <p class="error" role="alert"></p>`;
    const body = $('#mod-body');
    const err = $('.error', body);
    const exp = $('[data-m="export"]', body);
    if (exp) exp.href = `/api/modules/${id}/export`;
    const useSel = $('[data-use-room]', body);
    if (useSel) api(`/api/modules/${id}/use`).then((d) => {
      useSel.insertAdjacentHTML('beforeend', d.games.map((g) => `<option value="${esc(g.room)}">${esc(g.title)}</option>`).join(''));
      if (!d.games.length) useSel.outerHTML = '<span class="muted small">Start or run a game first.</span>';
    }).catch(() => {});
    body.onclick = async (e) => {
      const a = e.target.closest('[data-m], [data-unreview-by]')?.dataset;
      if (!a) return;
      try {
        if (a.m === 'lib') { await api(`/api/modules/${id}/library`, { on: true }); toast('Added to your library'); }
        else if (a.m === 'unlib') { if (!confirm(`Take ${m.title} out of your library? Games you started from it stay.`)) return; await api(`/api/modules/${id}/library`, { on: false }); }
        else if (a.m === 'start') { $('#dlg-module').close(); return k.openNewGame(id); }
        else if (a.m === 'export') { if (!tool) toast('Getting the file ready: big modules take a minute'); return; }
        else if (a.m === 'use') {
          const room = $('[data-use-room]', body)?.value;
          if (!room) { err.textContent = 'Pick a game first'; return; }
          const r = await api(`/api/modules/${id}/use`, { room });
          toast(m.kind === 'connect' ? `Added to ${r.title}: ${r.added}.${r.needKeys?.length ? ` Type the keys for ${r.needKeys.join(', ')} in Scene ▸ Connect….` : ''}` : `${m.title} is on in ${r.title}${r.ruleset ? ': pick it as the game in the Scene tab' : ''}`);
          return;
        }
        else if (a.m === 'withdraw') { await api(`/api/modules/${id}/withdraw`, { on: !m.withdrawn }); toast(m.withdrawn ? 'Back in the marketplace' : 'Withdrawn: anyone who added it keeps it'); }
        else if (a.m === 'takedown') { if (!confirm(`Take ${m.title} down? It goes from the marketplace and everyone's library. Games already started from it stay.`)) return; await api(`/api/modules/${id}/takedown`, {}); $('#dlg-module').close(); toast('Taken down'); return refresh(); }
        else if (a.m === 'unreview') await api(`/api/modules/${id}/review`, { remove: true });
        else if (a.unreviewBy) await api(`/api/modules/${id}/review`, { remove: true, by: a.unreviewBy });
        refresh();
        openModule(id);
      } catch (er) { err.textContent = er.message; }
    };
    const rf = $('.mod-review', body);
    if (rf) rf.onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`/api/modules/${id}/review`, { stars: Number(rf.stars.value), text: rf.text.value }); toast('Thanks for the review'); refresh(); openModule(id); } catch (er) { err.textContent = er.message; }
    };
    if (!$('#dlg-module').open) $('#dlg-module').showModal();
  }
  const refresh = () => { if (current === 'market') loadMarket(); else if (current === 'library') loadLibrary(); };

  // ---------- importing a .lantern file ----------
  for (const input of document.querySelectorAll('.import-module')) {
    input.onchange = () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      const fd = new FormData();
      fd.append('file', file);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/modules/import');
      xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) toast(`Uploading ${file.name}… ${Math.round((ev.loaded / ev.total) * 100)}%`); };
      xhr.upload.onload = () => toast('Unpacking…');
      xhr.onload = () => {
        let d = {};
        try { d = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
        if (xhr.status !== 200) return toast(d.error || `That didn't work (${xhr.status})`, true);
        toast(`${d.module.title} is in the marketplace and your library`);
        location.hash = 'library';
        loadLibrary();
      };
      xhr.onerror = () => toast('The upload stopped. Try again', true);
      xhr.send(fd);
    };
  }

  // ---------- characters: the vault ----------
  async function loadVault() {
    let list;
    try { list = (await api('/api/vault')).characters; } catch (e) { return toast(e.message, true); }
    $('#vault-empty').hidden = list.length > 0;
    $('#vault').innerHTML = list.map((c) => `<article class="vault-card" data-char="${esc(c.id)}">
      <div class="vault-pic${c.card ? ' is-card' : ''}" ${c.card || c.portrait ? `style="background-image:url('${esc(c.card || c.portrait)}')"` : ''}>${c.card || c.portrait ? '' : esc((c.name[0] || '?').toUpperCase())}</div>
      <div class="grow">
        <h3>${esc(c.name)}</h3>
        <p class="muted small">${esc(rulesetName(c.system))}${c.from?.title ? ` · from ${esc(c.from.title)}` : ''} · saved ${esc(ago(c.saved))}</p>
      </div>
      <a class="btn ghost" href="#cards?c=${encodeURIComponent(c.id)}">🃏 Card</a>
      <button class="btn ghost" data-rename>Rename</button>
      <button class="btn ghost danger" data-delete>Delete</button>
    </article>`).join('');
  }
  $('#vault').onclick = async (e) => {
    const c = e.target.closest('[data-char]');
    if (!c) return;
    const name = c.querySelector('h3').textContent;
    try {
      if ('rename' in e.target.dataset) {
        const n = prompt('New name', name);
        if (n && n.trim() !== name) await api(`/api/vault/${c.dataset.char}/rename`, { name: n });
      } else if ('delete' in e.target.dataset) {
        if (!confirm(`Delete ${name} from your vault? Copies already in games stay.`)) return;
        await api(`/api/vault/${c.dataset.char}/delete`, {});
      } else return;
      loadVault();
    } catch (er) { toast(er.message, true); }
  };

  // ---------- looking for group ----------
  async function loadLfg() {
    let d;
    try { d = await api('/api/lfg'); } catch (e) { return toast(e.message, true); }
    $('#lfg').innerHTML = d.listings.length ? d.listings.map((l) => listingHtml(l, true)).join('')
      : '<p class="empty muted">No games are looking for players just now. GMs: list yours from its card’s <b>Players &amp; invites</b>.</p>';
  }
  wireListings($('#lfg'), { api, reload: () => { loadLfg(); k.loadGames(); }, toast, signedIn: true });

  // ---------- events: one-offs for the whole server ----------
  for (const [id, r] of Object.entries(RULESET_INFO)) $('#event-form').ruleset.insertAdjacentHTML('beforeend', `<option value="${esc(id)}">${esc(r.name)}</option>`);
  $('#event-new-btn').onclick = () => {
    const f = $('#event-form');
    f.hidden = false;
    if (!f.at.value) { const d = new Date(); d.setDate(d.getDate() + 7); d.setHours(19, 30, 0, 0); f.at.value = new Date(d - d.getTimezoneOffset() * 60e3).toISOString().slice(0, 16); }
    f.title.focus();
  };
  $('#event-cancel').onclick = () => { $('#event-form').hidden = true; };
  $('#event-form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      await api('/api/events', { title: f.title.value, at: new Date(f.at.value).toISOString(), seats: Number(f.seats.value), ruleset: f.ruleset.value, length: f.length.value, about: f.about.value, newPlayers: f.newPlayers.checked });
      f.reset(); f.hidden = true; toast('Posted: people who like that game system will hear about it'); loadEvents();
    } catch (er) { toast(er.message, true); }
  };
  async function loadEvents() {
    const box = $('#events');
    let d;
    try { d = await api('/api/events'); } catch (e) { box.innerHTML = `<p class="empty muted">${esc(e.message)}</p>`; return; }
    const seat = (p) => (p ? `<a class="person-link" href="#u/${encodeURIComponent(p.name)}" title="${esc(p.name)}"><span class="seat taken" style="${p.avatar ? `background-image:url('${esc(p.avatar)}');color:transparent` : ''}">${esc(p.name[0].toUpperCase())}</span></a>` : '<span class="seat" title="A free seat"></span>');
    box.innerHTML = d.events.length ? d.events.map((e) => {
      const t = new Date(e.at);
      return `<article class="event" data-event="${esc(e.id)}">
        <div class="date"><span>${esc(t.toLocaleDateString('en-GB', { month: 'short' }))}</span><b>${t.getDate()}</b><span>${esc(t.toLocaleDateString('en-GB', { weekday: 'short' }))}</span></div>
        <div>
          <h2>${esc(e.title)}</h2>
          <p class="muted small">${esc(t.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit' }))}${e.length ? ` · ${esc(e.length)}` : ''}${e.ruleset ? ` · ${esc(rulesetName(e.ruleset))}` : ''} · run by <a class="person-link" href="#u/${encodeURIComponent(e.by)}">${esc(e.by)}</a>${e.newPlayers ? ' · new players welcome' : ''}</p>
          ${e.about ? `<p class="small">${esc(e.about)}</p>` : ''}
          <div class="seats">${e.signups.map(seat).join('')}${Array.from({ length: e.free }, () => seat(null)).join('')}
            <span class="muted small">${e.free ? `${e.free} seat${e.free === 1 ? '' : 's'} left` : 'Full'}${e.waiting.length ? ` · ${e.waiting.length} waiting` : ''}</span></div>
        </div>
        <div class="acts">
          ${e.mine ? `${e.room ? `<a class="btn primary" href="/?room=${encodeURIComponent(e.room)}">Open the game</a>` : `<button class="btn primary" data-ev-game ${e.signups.length ? '' : 'disabled title="Nobody has signed up yet"'}>Make it a game</button>`}
            <button class="btn ghost" data-ev-cancel>Cancel event</button>`
            : e.seat === 'seat' ? '<span class="badge">You have a seat</span><button class="btn ghost" data-ev-leave>Drop out</button>'
            : e.seat === 'waiting' ? '<span class="badge">On the waiting list</span><button class="btn ghost" data-ev-leave>Leave the list</button>'
            : `<button class="btn primary" data-ev-join>${e.free ? 'Take a seat' : 'Join the waiting list'}</button>`}
        </div>
      </article>`;
    }).join('') : '<p class="empty muted">No events yet. Post one: a one-shot, a games night, a convention slot.</p>';
  }
  $('#events').addEventListener('click', async (e) => {
    const card = e.target.closest('[data-event]'), b = e.target.closest('button');
    if (!card || !b) return;
    const id = card.dataset.event;
    try {
      if (b.hasAttribute('data-ev-join')) { const r = await api(`/api/events/${id}/signup`, {}); toast(r.event.seat === 'seat' ? 'You have a seat' : 'You’re on the waiting list: you’ll move up if someone drops out'); }
      if (b.hasAttribute('data-ev-leave')) await api(`/api/events/${id}/signup`, { on: false });
      if (b.hasAttribute('data-ev-cancel')) { if (!confirm('Cancel this event? Everyone signed up loses their seat.')) return; await api(`/api/events/${id}/cancel`, {}); }
      if (b.hasAttribute('data-ev-game')) { const r = await api(`/api/events/${id}/game`, {}); toast('Made: everyone with a seat is in it'); k.loadGames(); location.href = `/?room=${encodeURIComponent(r.room)}`; return; }
      loadEvents();
    } catch (er) { toast(er.message, true); }
  });

  // ---------- the forum ----------
  const face = (a) => `<a class="person-link" href="#u/${encodeURIComponent(a.name)}"><span class="avatar${a.avatar ? ' photo' : ''}" style="${a.avatar ? `background-image:url('${esc(a.avatar)}')` : ''}">${a.avatar ? '' : esc(a.name[0].toUpperCase())}</span></a>`;
  const nameLink = (n) => `<a class="person-link" href="#u/${encodeURIComponent(n)}">${esc(n)}</a>`;
  // @mentions stand out (bold) in a post
  const withMentions = (t) => String(t).replace(/(^|[^\w@*])@([\p{L}\p{N}_.-]{2,32})/gu, '$1**@$2**');
  let reactionSet = [];
  async function loadForum() {
    const box = $('#forum');
    let d;
    try { d = await api('/api/forum'); } catch (e) { box.innerHTML = `<p class="empty muted">${esc(e.message)}</p>`; return; }
    reactionSet = d.reactions;
    const row = (b) => `<a class="frow" href="#forum/b/${encodeURIComponent(b.id)}"><div class="grow"><b>${esc(b.name)}</b><span class="muted">${esc(b.about)}</span>
      ${b.last ? `<div class="muted">Latest: <i>${esc(b.last.title)}</i> — ${esc(b.last.by)}, ${esc(ago(b.last.at))}</div>` : ''}</div>
      <div class="count">${b.threads} thread${b.threads === 1 ? '' : 's'}<br>${b.posts} post${b.posts === 1 ? '' : 's'}</div></a>`;
    box.innerHTML = `<div class="dash-title"><h1>Forum</h1></div>
      <p class="muted small page-intro">Talk between sessions. Each of your games has its own board that only its players see, and there are boards for the whole server and each game system. Type <b>@Name</b> to let someone know.</p>
      <div class="fboards">
        ${d.games.length ? `<h2>Your games</h2>${d.games.map(row).join('')}` : ''}
        <h2>Everyone</h2>${d.server.map(row).join('')}
        <h2>Game systems</h2>${d.systems.map(row).join('')}
      </div>`;
  }
  async function loadBoard(board) {
    const box = $('#forum');
    let d;
    try { d = await api(`/api/forum/b/${encodeURIComponent(board)}`); } catch (e) { box.innerHTML = `<p class="empty muted">${esc(e.message)}</p>`; return; }
    box.innerHTML = `<p class="crumbs"><a href="#forum">Forum</a> ›</p>
      <div class="dash-title"><h1>${esc(d.name)}</h1><span class="grow"></span><button class="btn primary" id="fnew-btn">New thread</button></div>
      <form class="fnew" id="fnew" hidden>
        <input name="title" maxlength="120" placeholder="Title" required>
        <textarea name="text" maxlength="8000" placeholder="What's on your mind? (Markdown works: **bold**, *italic*, lists. @Name tells someone.)" required></textarea>
        <div class="row"><button class="btn primary" type="submit">Post</button><button class="btn ghost" type="button" id="fnew-cancel">Cancel</button></div>
      </form>
      <div id="fthreads">${d.threads.length ? d.threads.map((t) => `<a class="frow" href="#forum/t/${t.id}">
        ${face(t.author)}<div class="grow"><b><span class="tags">${t.pinned ? '📌' : ''}${t.locked ? '🔒' : ''}</span>${esc(t.title)}</b>
        <span class="muted">by ${esc(t.by)} · ${esc(ago(t.at))}</span></div>
        <div class="count">${t.replies} repl${t.replies === 1 ? 'y' : 'ies'}<br>${esc(ago(t.last.at))}</div></a>`).join('') : '<p class="empty muted">No threads yet. Start one.</p>'}</div>`;
    $('#fnew-btn').onclick = () => { $('#fnew').hidden = false; $('#fnew').title.focus(); };
    $('#fnew-cancel').onclick = () => { $('#fnew').hidden = true; };
    $('#fnew').onsubmit = async (e) => {
      e.preventDefault();
      const f = e.target;
      try { const r = await api(`/api/forum/b/${encodeURIComponent(board)}`, { title: f.title.value, text: f.text.value }); location.hash = `forum/t/${r.thread}`; } catch (er) { toast(er.message, true); }
    };
  }
  async function loadThread(id, keepScroll = false) {
    const box = $('#forum');
    let t;
    try { t = await api(`/api/forum/t/${id}`); } catch (e) { box.innerHTML = `<p class="empty muted">${esc(e.message)}</p>`; return; }
    const y = scrollY;
    const me = k.me();
    const post = (p, i) => {
      const reacts = Object.entries(p.reactions || {}).map(([em, names]) => `<button class="react${names.includes(me.name) ? ' mine' : ''}" data-react="${esc(em)}" title="${esc(names.join(', '))}">${em} ${names.length}</button>`).join('');
      return `<article class="fpost${i ? '' : ' first'}" data-post="${esc(p.id)}">
        <div class="who">${face(p.author)}${nameLink(p.by)}${p.author.title ? `<small>${esc(p.author.title)}</small>` : ''}</div>
        <div class="body">
          <div class="meta"><span>${esc(new Date(p.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }))}</span>${p.edited ? '<span>(edited)</span>' : ''}</div>
          <div class="md">${renderMarkdown(withMentions(p.text))}</div>
          <div class="factions">${reacts}
            <span class="react-pick"><button class="react" data-pick title="React">＋</button><span class="opts" hidden>${t.reactions.map((em) => `<button data-react="${esc(em)}">${em}</button>`).join('')}</span></span>
            ${t.locked ? '' : '<button class="linkbtn" data-quote>Reply</button>'}
            ${p.mine ? '<button class="linkbtn" data-edit>Edit</button>' : ''}
            ${p.mine || t.mod ? `<button class="linkbtn" data-delete>${i ? 'Delete' : 'Delete thread'}</button>` : ''}
          </div>
        </div>
      </article>`;
    };
    box.innerHTML = `<p class="crumbs"><a href="#forum">Forum</a> › <a href="#forum/b/${encodeURIComponent(t.board)}">${esc(t.boardName)}</a> ›</p>
      <div class="dash-title"><h1>${t.pinned ? '📌 ' : ''}${t.locked ? '🔒 ' : ''}${esc(t.title)}</h1><span class="grow"></span>
        ${t.mod ? `<button class="btn ghost small-btn" data-set="pinned" data-on="${t.pinned ? 0 : 1}">${t.pinned ? 'Unpin' : 'Pin'}</button>
        <button class="btn ghost small-btn" data-set="locked" data-on="${t.locked ? 0 : 1}">${t.locked ? 'Unlock' : 'Lock'}</button>` : ''}</div>
      <div id="fposts">${t.posts.map(post).join('')}</div>
      ${t.locked ? '<p class="muted small">This thread is locked.</p>' : `<form class="freply" id="freply">
        <textarea name="text" maxlength="8000" placeholder="Write a reply… (@Name tells someone)" required></textarea>
        <div class="row"><button class="btn primary" type="submit">Reply</button></div></form>`}`;
    if (keepScroll) scrollTo(0, y);
    const f = $('#freply');
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`/api/forum/t/${id}/reply`, { text: f.text.value }); await loadThread(id, true); scrollTo(0, document.body.scrollHeight); } catch (er) { toast(er.message, true); }
    };
    box.onclick = async (e) => {
      const art = e.target.closest('[data-post]'), pid = art?.dataset.post;
      const b = e.target.closest('button');
      if (!b) return;
      try {
        if (b.dataset.set) { await api(`/api/forum/t/${id}/settings`, { [b.dataset.set]: b.dataset.on === '1' }); return loadThread(id, true); }
        if (b.hasAttribute('data-pick')) { const o = b.nextElementSibling; o.hidden = !o.hidden; return; }
        if (b.dataset.react) { await api(`/api/forum/t/${id}/${pid}/react`, { emoji: b.dataset.react }); return loadThread(id, true); }
        if (b.hasAttribute('data-quote')) {
          const p = t.posts.find((x) => x.id === pid);
          const ta = $('#freply').text;
          ta.value = `${ta.value ? `${ta.value}\n\n` : ''}@${p.by} `;
          ta.focus();
          return;
        }
        if (b.hasAttribute('data-edit')) {
          const p = t.posts.find((x) => x.id === pid);
          const md = art.querySelector('.md');
          md.innerHTML = `<form class="freply"><textarea name="text" maxlength="8000">${esc(p.text)}</textarea><div class="row"><button class="btn primary" type="submit">Save</button><button class="btn ghost" type="button" data-cancel-edit>Cancel</button></div></form>`;
          md.querySelector('form').onsubmit = async (ev) => { ev.preventDefault(); try { await api(`/api/forum/t/${id}/${pid}/edit`, { text: ev.target.text.value }); loadThread(id, true); } catch (er) { toast(er.message, true); } };
          return;
        }
        if (b.hasAttribute('data-cancel-edit')) return loadThread(id, true);
        if (b.hasAttribute('data-delete')) {
          const first = art.classList.contains('first');
          if (!confirm(first ? 'Delete this whole thread, with every reply?' : 'Delete this post?')) return;
          const r = await api(`/api/forum/t/${id}/${pid}/delete`, {});
          if (r.removed === 'thread') location.hash = `forum/b/${encodeURIComponent(t.board)}`; else loadThread(id, true);
        }
      } catch (er) { toast(er.message, true); }
    };
  }

  // ---------- someone's profile ----------
  async function loadPerson(name) {
    const box = $('#person');
    box.innerHTML = '<p class="muted">Loading…</p>';
    let p;
    try { p = await api(`/api/people/${encodeURIComponent(name)}`); } catch (e) { box.innerHTML = `<p class="empty muted">${esc(e.message)}</p>`; return; }
    const hours = p.hours < 1 ? `${Math.round(p.hours * 60)} min` : `${p.hours < 10 ? p.hours.toFixed(1) : Math.round(p.hours)} h`;
    const got = p.achievements.filter((a) => a.earned);
    const mats = Object.entries(FINISHES).filter(([, f]) => f.material);
    const since = p.since ? new Date(p.since).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : '';
    box.innerHTML = `
      <div class="pp-head">
        <span class="avatar${p.avatar ? ' photo' : ''}" style="${p.avatar ? `background-image:url('${esc(p.avatar)}')` : ''}">${p.avatar ? '' : esc(p.name[0].toUpperCase())}</span>
        <div>
          <div class="pp-name"><h1>${esc(p.name)}</h1>${p.you ? '' : `<button class="btn${p.youFollow ? ' ghost' : ''} small-btn" data-follow="${p.youFollow ? 'off' : 'on'}">${p.youFollow ? 'Following ✓' : 'Follow'}</button>`}</div>
          ${p.title ? `<span class="pp-title">${p.title.icon} ${esc(p.title.name)}</span>` : ''}
          ${p.profile.bio ? `<p class="pp-bio">${esc(p.profile.bio)}</p>` : p.you ? '<p class="pp-bio muted">Say something about yourself on your <a href="#account">Account</a> page.</p>' : ''}
          <div class="pp-chips">
            ${p.profile.systems.map((x) => `<span>${esc(rulesetName(x))}</span>`).join('')}
            ${p.profile.timezone ? `<span>🕰 ${esc(p.profile.timezone.replace(/_/g, ' '))}</span>` : ''}
            ${p.profile.contact ? `<span>💬 ${esc(p.profile.contact)}</span>` : ''}
            ${since ? `<span>Since ${esc(since)}</span>` : ''}
            <span class="pp-follows"><b>${p.followers}</b> follower${p.followers === 1 ? '' : 's'} · <b>${p.following}</b> following</span>
          </div>
        </div>
      ${p.card ? `<figure class="pp-showcard"><img src="${esc(p.card.image)}" alt="${esc(p.card.name || 'Their character')}"><figcaption class="muted small">${esc(p.card.name || '')}${p.card.system ? ` · ${esc(rulesetName(p.card.system))}` : ''}</figcaption></figure>` : p.you ? '<p class="muted small pp-cardhint">Put a character card here from <a href="#cards">Character cards</a>.</p>' : ''}
      </div>
      <div class="pp-grid">
        <div class="pp-stat"><b>${esc(hours)}</b><span>at the table</span></div>
        <div class="pp-stat"><b>${p.sessions}</b><span>sessions played${p.gmSessions ? ` (${p.gmSessions} as GM)` : ''}</span></div>
        <div class="pp-stat"><b>${p.stats.rolls}</b><span>dice rolled</span></div>
        <div class="pp-stat"><b>${p.stats.nat20} / ${p.stats.nat1}</b><span>natural 20s / 1s</span></div>
        <div class="pp-stat"><b>${p.stats.average ?? '—'}</b><span>average d20${p.stats.d20 ? ` (${p.stats.d20} rolled)` : ''}</span></div>
        <div class="pp-stat"><b>${p.streak.current ? `🔥 ${p.streak.current}` : p.streak.best || '—'}</b><span>${p.streak.current ? `week${p.streak.current === 1 ? '' : 's'} in a row${p.streak.best > p.streak.current ? ` (best ${p.streak.best})` : ''}` : 'best run of weeks played'}</span></div>
      </div>
      ${p.kudos.length || p.mvp ? `<section class="pp-card"><h2>Kudos <span class="muted">from the people they play with</span></h2><div class="pp-chips kudos">${p.mvp ? `<span>🥇 MVP ×${p.mvp}</span>` : ''}${p.kudos.map((k) => `<span>${esc(k.tag)} ×${k.n}</span>`).join('')}</div></section>` : ''}
      ${!p.you && p.together.length ? `<p class="muted small">You play together in ${p.together.map((t) => `<b>${esc(t)}</b>`).join(', ')}.</p>` : ''}
      <section class="pp-card"><h2>Achievements <span class="muted">${got.length} of ${p.achievements.length}</span></h2>
        <div class="ach-grid">${p.achievements.map((a) => `<div class="ach${a.earned ? '' : ' locked'}" title="${esc(a.text)}"><span class="ico">${a.icon}</span><div><b>${esc(a.name)}</b><small>${a.earned && a.at ? `${esc(new Date(a.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }))}` : esc(a.text)}</small></div></div>`).join('')}</div>
      </section>
      <section class="pp-card"><h2>Dice <span class="muted">${p.dice.unlocked.length} of ${p.dice.of} materials</span></h2>
        <div class="dice-row">${mats.map(([k, f]) => `<span class="dice-chip${p.dice.unlocked.includes(k) ? '' : ' locked'}"><i style="--a:${f.colors[0]};--b:${f.colors[1]}"></i>${esc(f.label)}</span>`).join('')}</div>
      </section>
      ${p.hall?.length ? `<section class="pp-card"><h2>Characters in the Hall of Fallen Heroes</h2><ul class="pp-hall">${p.hall.map((e) => `<li><a href="#hall/${esc(e.id)}">🏛️ <b>${esc(e.name)}</b></a> <span class="muted small">${esc(rulesetName(e.system))} · ${esc(e.gameTitle)}</span></li>`).join('')}</ul></section>` : ''}
      ${p.modules.length ? `<section class="pp-card"><h2>Modules</h2><div class="games">${p.modules.map((m) => card(m, 'market')).join('')}</div></section>` : ''}`;
  }
  $('#person').addEventListener('click', async (e) => {
    const open = e.target.closest('[data-open]'), add = e.target.closest('[data-add]'), fol = e.target.closest('[data-follow]');
    if (open) return openModule(open.dataset.open);
    if (fol) {
      const name = decodeURIComponent(location.hash.slice(3));
      try { await api(`/api/people/${encodeURIComponent(name)}/follow`, { on: fol.dataset.follow === 'on' }); loadPerson(name); } catch (er) { toast(er.message, true); }
      return;
    }
    if (add) {
      try { await api(`/api/modules/${add.dataset.add}/library`, {}); toast('Added to your library'); add.outerHTML = '<span class="badge">In your library</span>'; } catch (er) { toast(er.message, true); }
    }
  });

  // ---------- the Hall of Fallen Heroes: every character the tables voted in, and the Fallen archive of your games ----------
  const hallFilter = { game: '', system: '', mine: false };
  async function loadHall(archive = false) {
    const box = $('#hall');
    box.innerHTML = '<p class="muted">Opening the Hall…</p>';
    let d;
    try { d = await api('/api/hall'); } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
    const hv = await import('./hall-view.js');
    const all = archive ? d.archive : d.inducted;
    const games = [...new Map(all.map((e) => [e.room, e.gameTitle])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const systems = [...new Set(all.map((e) => e.system))].sort();
    const list = all.filter((e) => (!hallFilter.game || e.room === hallFilter.game) && (!hallFilter.system || e.system === hallFilter.system) && (!hallFilter.mine || e.yours));
    box.innerHTML = `<div class="hall-page">
      <h1>${archive ? 'The Fallen archive' : 'Hall of Fallen Heroes'}</h1>
      <p class="muted">${archive ? 'Every character who died in your games, whatever the vote said. Nobody loses their story.' : 'Characters who died at a table on this server, and whom their group voted to remember. Open one to read the tributes.'}</p>
      <div class="hall-tabs">
        <a class="btn${archive ? '' : ' on'}" href="#hall">Hall of Fallen Heroes (${d.inducted.length})</a>
        <a class="btn${archive ? ' on' : ''}" href="#hall/archive">Fallen archive (${d.archive.length})</a>
        <span class="grow"></span>
        ${games.length > 1 ? `<select data-hf="game" aria-label="Game"><option value="">Every game</option>${games.map(([id, t]) => `<option value="${esc(id)}"${hallFilter.game === id ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>` : ''}
        ${systems.length > 1 ? `<select data-hf="system" aria-label="Game system"><option value="">Every system</option>${systems.map((x) => `<option value="${esc(x)}"${hallFilter.system === x ? ' selected' : ''}>${esc(rulesetName(x))}</option>`).join('')}</select>` : ''}
        ${archive ? '' : `<label class="check small"><input type="checkbox" data-hf="mine"${hallFilter.mine ? ' checked' : ''}> Your games only</label>`}
      </div>
      ${list.length ? `<div class="hall-grid">${list.map((e) => hv.tileHtml(e, { systemName: rulesetName, href: `#hall/${encodeURIComponent(e.id)}` })).join('')}</div>`
        : `<p class="empty muted">${all.length ? 'Nobody matches those filters.' : archive ? 'Nobody has fallen in your games yet.' : 'The Hall is empty for now. When a character dies, the GM marks them as fallen from their sheet, and the table votes at the end of the session.'}</p>`}
    </div>`;
    hv.paintCards(box, list, { systemName: rulesetName });
    for (const el of box.querySelectorAll('[data-hf]')) el.onchange = () => { hallFilter[el.dataset.hf] = el.type === 'checkbox' ? el.checked : el.value; loadHall(archive); };
  }
  async function loadHallEntry(id) {
    const box = $('#hall');
    box.innerHTML = '<p class="muted">Opening…</p>';
    let d;
    try { d = await api(`/api/hall/${encodeURIComponent(id)}`); } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p><p><a href="#hall">Back to the Hall</a></p>`; return; }
    const hv = await import('./hall-view.js');
    const e = d.entry;
    const face = (url) => (url ? `<img src="${esc(url)}" alt="">` : '');
    box.innerHTML = `<div class="hall-page">
      <p><a href="${e.status === 'inducted' ? '#hall' : '#hall/archive'}">← ${e.status === 'inducted' ? 'Hall of Fallen Heroes' : 'Fallen archive'}</a></p>
      <article class="hall-entry hall-look-${esc(e.look)}">
        <div>${hv.cardHtml(e)}</div>
        <div>
          <span class="hall-head">${e.status === 'inducted' ? 'Hall of Fallen Heroes' : 'Fallen archive'}</span>
          <span class="hall-name">${esc(e.name)}</span>
          <div class="hall-facts">${esc(hv.factsLine(e, rulesetName))}</div>
          ${hv.lifeLine(e) ? `<div class="hall-life">${esc(hv.lifeLine(e))}</div>` : ''}
          ${e.epitaph ? `<span class="hall-epitaph">“${esc(e.epitaph)}”</span>` : ''}
          <div class="hall-vote">${esc(e.voteLine)}</div>
          <div class="small" style="margin-top:6px">${e.player ? `Played by <a class="person-link" href="#u/${encodeURIComponent(e.player)}">${esc(e.player)}</a> · ` : ''}${esc(e.gameTitle)} · fell ${esc(new Date(e.diedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }))}</div>
          ${e.remembered ? `<h3>Remembered for</h3><div class="hall-remembered md">${renderMarkdown(e.remembered)}</div>` : ''}
          <h3>Tributes from fellow players</h3>
          ${e.tributes.length ? `<ul class="hall-tributes">${e.tributes.map((t) => `<li data-t="${esc(t.id)}">
            <div class="t-kind">${esc(d.kinds[t.kind] || 'Tribute')}</div>
            <div class="t-text">${t.kind === 'quote' ? '“' : ''}${esc(t.text)}${t.kind === 'quote' ? '”' : ''}</div>
            <div class="t-by">${face(t.avatar)}<a class="person-link" href="#u/${encodeURIComponent(t.by)}">${esc(t.by)}</a> · ${esc(ago(t.at))}
              ${t.mine ? '<button type="button" data-tedit>Edit</button>' : ''}${t.mine || d.canMod ? '<button type="button" data-tdel>Remove</button>' : ''}</div>
          </li>`).join('')}</ul>` : '<p class="muted small">No tributes yet.</p>'}
          ${d.canTribute ? `<form class="hall-tribute-form">
            <div class="row"><select name="kind">${Object.entries(d.kinds).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select></div>
            <textarea name="text" maxlength="500" placeholder="A tribute, a memory, or something they said" required></textarea>
            <div class="row"><button class="btn primary">Leave it</button></div>
          </form>` : '<p class="muted small">Tributes come from the people who played alongside them.</p>'}
        </div>
      </article>
    </div>`;
    hv.paintCards(box, [e], { systemName: rulesetName });
    const f = box.querySelector('.hall-tribute-form');
    if (f) f.onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api(`/api/hall/${encodeURIComponent(id)}/tribute`, { kind: f.kind.value, text: f.text.value }); loadHallEntry(id); } catch (er) { toast(er.message, true); }
    };
    box.querySelector('.hall-tributes')?.addEventListener('click', async (ev) => {
      const li = ev.target.closest('li[data-t]');
      if (!li) return;
      const tid = li.dataset.t;
      const t = e.tributes.find((x) => x.id === tid);
      try {
        if (ev.target.closest('[data-tdel]')) {
          if (!confirm('Remove this tribute?')) return;
          await api(`/api/hall/${encodeURIComponent(id)}/tribute/${tid}/delete`, {});
          loadHallEntry(id);
        } else if (ev.target.closest('[data-tedit]')) {
          li.innerHTML = `<form class="hall-tribute-form"><textarea maxlength="500">${esc(t.text)}</textarea><div class="row"><button class="btn primary">Save</button></div></form>`;
          li.querySelector('form').onsubmit = async (fe) => {
            fe.preventDefault();
            try { await api(`/api/hall/${encodeURIComponent(id)}/tribute/${tid}/edit`, { kind: t.kind, text: li.querySelector('textarea').value }); loadHallEntry(id); } catch (er) { toast(er.message, true); }
          };
        }
      } catch (er) { toast(er.message, true); }
    });
  }

  // ---------- the Hall of Infamy: villains the tables voted in, and the Rogues' gallery of your games ----------
  const infamyFilter = { game: '', system: '', mine: false };
  async function loadInfamy(archive = false) {
    const box = $('#infamy');
    box.innerHTML = '<p class="muted">Opening the Hall of Infamy…</p>';
    let d;
    try { d = await api('/api/infamy'); } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
    const hv = await import('./hall-view.js');
    const all = archive ? d.archive : d.inducted;
    const games = [...new Map(all.map((e) => [e.room, e.gameTitle])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    const systems = [...new Set(all.map((e) => e.system))].sort();
    const list = all.filter((e) => (!infamyFilter.game || e.room === infamyFilter.game) && (!infamyFilter.system || e.system === infamyFilter.system) && (!infamyFilter.mine || e.yours));
    box.innerHTML = `<div class="hall-page">
      <h1>${archive ? 'The Rogues’ gallery' : 'Hall of Infamy'}</h1>
      <p class="muted">${archive ? 'Every villain brought down in your games, whatever the vote said.' : 'Villains brought down at a table on this server, whom their group voted infamous. Open one to read the grudges.'}</p>
      <div class="hall-tabs">
        <a class="btn${archive ? '' : ' on'}" href="#infamy">Hall of Infamy (${d.inducted.length})</a>
        <a class="btn${archive ? ' on' : ''}" href="#infamy/archive">Rogues’ gallery (${d.archive.length})</a>
        <span class="grow"></span>
        ${games.length > 1 ? `<select data-if="game" aria-label="Game"><option value="">Every game</option>${games.map(([id, t]) => `<option value="${esc(id)}"${infamyFilter.game === id ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>` : ''}
        ${systems.length > 1 ? `<select data-if="system" aria-label="Game system"><option value="">Every system</option>${systems.map((x) => `<option value="${esc(x)}"${infamyFilter.system === x ? ' selected' : ''}>${esc(rulesetName(x))}</option>`).join('')}</select>` : ''}
        ${archive ? '' : `<label class="check small"><input type="checkbox" data-if="mine"${infamyFilter.mine ? ' checked' : ''}> Your games only</label>`}
      </div>
      ${list.length ? `<div class="hall-grid">${list.map((e) => hv.tileHtml(e, { systemName: rulesetName, href: `#infamy/${encodeURIComponent(e.id)}` })).join('')}</div>`
        : `<p class="empty muted">${all.length ? 'Nobody matches those filters.' : archive ? 'No villain has been brought down in your games yet.' : 'The Hall of Infamy is empty for now. When a villain is defeated, the GM marks it from their sheet, and the table votes at the end of the session.'}</p>`}
    </div>`;
    hv.paintCards(box, list, { systemName: rulesetName });
    for (const el of box.querySelectorAll('[data-if]')) el.onchange = () => { infamyFilter[el.dataset.if] = el.type === 'checkbox' ? el.checked : el.value; loadInfamy(archive); };
  }
  async function loadInfamyEntry(id) {
    const box = $('#infamy');
    box.innerHTML = '<p class="muted">Opening…</p>';
    let d;
    try { d = await api(`/api/infamy/${encodeURIComponent(id)}`); } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p><p><a href="#infamy">Back to the Hall of Infamy</a></p>`; return; }
    const hv = await import('./hall-view.js');
    const e = d.entry;
    const inHall = e.status === 'inducted';
    const face = (url) => (url ? `<img src="${esc(url)}" alt="">` : '');
    const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    box.innerHTML = `<div class="hall-page">
      <p><a href="${inHall ? '#infamy' : '#infamy/archive'}">← ${inHall ? 'Hall of Infamy' : 'Rogues’ gallery'}</a></p>
      <article class="hall-entry hall-villain infamy-look-${esc(e.look)}">
        <div>${hv.cardHtml(e)}</div>
        <div>
          <span class="hall-head">${inHall ? 'Hall of Infamy' : 'Rogues’ gallery'}</span>
          ${e.returned ? `<span class="infamy-stamp">Returned!</span>${e.returned.note ? `<div class="small">${esc(e.returned.note)} (${esc(day(e.returned.at))})</div>` : ''}` : ''}
          <span class="hall-name">${esc(e.name)}</span>
          <div class="hall-facts">${esc(hv.factsLine(e, rulesetName))}</div>
          ${hv.defeatLine(e) ? `<div class="hall-life">${esc(hv.defeatLine(e))}</div>` : ''}
          ${e.epitaph ? `<span class="hall-epitaph">“${esc(e.epitaph)}”</span>` : ''}
          <div class="hall-vote">${esc(e.voteLine)}</div>
          <div class="small" style="margin-top:6px">${esc(e.gameTitle)} · defeated ${esc(day(e.diedAt))}</div>
          ${e.remembered ? `<h3>Infamous for</h3><div class="hall-remembered md">${renderMarkdown(e.remembered)}</div>` : ''}
          <h3>Grudges and memories</h3>
          ${e.tributes.length ? `<ul class="hall-tributes">${e.tributes.map((t) => `<li data-t="${esc(t.id)}">
            <div class="t-kind">${esc(d.kinds[t.kind] || 'Grudge')}</div>
            <div class="t-text">${t.kind === 'quote' ? '“' : ''}${esc(t.text)}${t.kind === 'quote' ? '”' : ''}</div>
            <div class="t-by">${face(t.avatar)}<a class="person-link" href="#u/${encodeURIComponent(t.by)}">${esc(t.by)}</a> · ${esc(ago(t.at))}
              ${t.mine ? '<button type="button" data-tedit>Edit</button>' : ''}${t.mine || d.canMod ? '<button type="button" data-tdel>Remove</button>' : ''}</div>
          </li>`).join('')}</ul>` : '<p class="muted small">No grudges yet.</p>'}
          ${d.canTribute ? `<form class="hall-tribute-form">
            <div class="row"><select name="kind">${Object.entries(d.kinds).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('')}</select></div>
            <textarea name="text" maxlength="500" placeholder="A grudge, a memory, or their last words" required></textarea>
            <div class="row"><button class="btn primary">Add it</button></div>
          </form>` : '<p class="muted small">Grudges come from the people who faced them.</p>'}
        </div>
      </article>
    </div>`;
    hv.paintCards(box, [e], { systemName: rulesetName });
    const f = box.querySelector('.hall-tribute-form');
    if (f) f.onsubmit = async (ev) => {
      ev.preventDefault();
      try { await api(`/api/infamy/${encodeURIComponent(id)}/tribute`, { kind: f.kind.value, text: f.text.value }); loadInfamyEntry(id); } catch (er) { toast(er.message, true); }
    };
    box.querySelector('.hall-tributes')?.addEventListener('click', async (ev) => {
      const li = ev.target.closest('li[data-t]');
      if (!li) return;
      const tid = li.dataset.t;
      const t = e.tributes.find((x) => x.id === tid);
      try {
        if (ev.target.closest('[data-tdel]')) {
          if (!confirm('Remove this?')) return;
          await api(`/api/infamy/${encodeURIComponent(id)}/tribute/${tid}/delete`, {});
          loadInfamyEntry(id);
        } else if (ev.target.closest('[data-tedit]')) {
          li.innerHTML = `<form class="hall-tribute-form"><textarea maxlength="500">${esc(t.text)}</textarea><div class="row"><button class="btn primary">Save</button></div></form>`;
          li.querySelector('form').onsubmit = async (fe) => {
            fe.preventDefault();
            try { await api(`/api/infamy/${encodeURIComponent(id)}/tribute/${tid}/edit`, { kind: t.kind, text: li.querySelector('textarea').value }); loadInfamyEntry(id); } catch (er) { toast(er.message, true); }
          };
        }
      } catch (er) { toast(er.message, true); }
    });
  }

  return {
    start() {
      show(location.hash.slice(1) || 'games');
      // the dot on Library when something there has been updated
      api('/api/my-library').then((d) => { $('#lib-dot').hidden = !d.modules.some((m) => m.update); }).catch(() => {});
    },
    show,
    openModule,
  };
}
