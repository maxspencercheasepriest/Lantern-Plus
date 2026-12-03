// The dice and token designers on your account (Your games ▸ your photo ▸ Dice designer / Token designer). They're
// the core's designers (/js/dicedesigner.js, /js/tokendesigner.js), here saving to your account: the dice you pick
// are your dice in every game where you haven't picked others at the table; sets and tokens go with your login.
import { mountDiceDesigner } from '/js/dicedesigner.js';
import { mountTokenDesigner } from '/js/tokendesigner.js';
import { mountCardDesigner } from '/js/carddesigner.js';
import { savedTheme } from '/js/themes.js';
import { cleanDiceStyle, defaultStyle } from '/shared/dicestyle.js';

async function upload(file) {
  const fd = new FormData();
  fd.append('file', file);
  const r = await fetch('/api/me/upload', { method: 'POST', body: fd });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || "That picture didn't upload");
  return data.url;
}

export async function loadDiceDesigner(box, { api, toast }) {
  box.innerHTML = '<p class="muted">Loading your dice…</p>';
  let data;
  try { data = await api('/api/me/designs'); } catch (e) { box.innerHTML = `<p class="error">${e.message}</p>`; return; }
  let draft = cleanDiceStyle(data.dice) || defaultStyle('#e8a33d');
  let timer = null;
  const status = document.querySelector('#dice-everywhere');
  const say = () => { if (status) status.textContent = data.dice ? 'These are your dice in every game where you haven’t picked others at the table.' : 'Design some dice and they’ll be yours in every game where you haven’t picked others at the table.'; };
  say();
  mountDiceDesigner(box, {
    get: () => draft,
    apply: (s) => {
      const clean = cleanDiceStyle(s);
      if (!clean) return;
      draft = clean;
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try { data.dice = (await api('/api/me/dice', { style: draft })).style; say(); } catch (e) { toast(e.message, true); }
      }, 500);
    },
    unlocks: () => ({ locked: data.locked || {} }),
    upload,
    loadSets: async () => data.sets || [],
    saveSets: async (sets) => (await api('/api/me/dice-sets', { sets })).sets,
    usedText: (name) => `Your dice are “${name}” now, in every game where you haven’t picked others`,
    whereText: () => 'Your sets go with your login: use them here, or in the Dice tab at any table.',
  });
}

export async function loadTokenDesigner(box, { api }) {
  box.innerHTML = '<p class="muted">Loading your tokens…</p>';
  let data;
  try { data = await api('/api/me/designs'); } catch (e) { box.innerHTML = `<p class="error">${e.message}</p>`; return; }
  mountTokenDesigner(box, {
    unlocks: () => ({ locked: data.locked || {} }),
    upload,
    loadTokens: async () => data.tokens || [],
    saveTokens: async (tokens) => (await api('/api/me/tokens', { tokens })).tokens,
    whereText: () => 'Your tokens go with your login. At a table, open Sheets ▸ Token designer to put one on the map or use it for your character.',
    loadArt: () => api('/api/me/token-art'),
    actions: [],
  });
}

// Character cards for the characters in your vault: show one on your profile, or keep it with the character.
export async function loadCardDesigner(box, { api, toast, esc }) {
  box.innerHTML = '<p class="muted">Loading your characters…</p>';
  let data;
  try { data = await api('/api/vault/full'); } catch (e) { box.innerHTML = `<p class="error">${esc(e.message)}</p>`; return; }
  const now = document.querySelector('#card-now');
  const showNow = () => {
    now.hidden = !data.card;
    if (data.card) now.innerHTML = `<img src="${esc(data.card.image)}" alt=""><div><b>On your profile now</b><span class="muted small">${esc(data.card.name || 'A character')}</span><button type="button" class="btn ghost small-btn" id="card-off">Take it off</button></div>`;
  };
  showNow();
  now.onclick = async (e) => {
    if (!e.target.closest('#card-off')) return;
    try { await api('/api/me/card', { clear: true }); data.card = null; showNow(); toast('Taken off your profile'); } catch (er) { toast(er.message, true); }
  };
  if (!data.characters.length) {
    box.innerHTML = '<p class="empty muted">Your vault is empty. At a table, open a character sheet and press <b>Save to my vault</b>, then come back here.</p>';
    return;
  }
  const sheets = data.characters.map((c) => ({ id: c.id, system: c.system, data: c.data || {}, owner: '' }));
  const want = new URLSearchParams(location.hash.split('?')[1] || '').get('c');
  if (want) sheets.sort((a, b) => (a.id === want ? -1 : b.id === want ? 1 : 0)); // opened from a vault card
  mountCardDesigner(box, {
    sheets: () => sheets,
    upload,
    player: () => document.querySelector('#me-name')?.textContent || '',
    startTheme: savedTheme,
    actions: [
      { label: 'Show on my profile', run: async (c) => {
        data.card = (await api('/api/me/card', { image: c.image, design: c.design, character: c.sheetId })).card;
        await api(`/api/vault/${encodeURIComponent(c.sheetId)}/card`, { image: c.image, design: c.design });
        const s = sheets.find((x) => x.id === c.sheetId); if (s) s.data.card = { image: c.image, design: c.design };
        showNow(); toast('On your profile now');
      } },
      { label: 'Keep with the character', run: async (c) => {
        await api(`/api/vault/${encodeURIComponent(c.sheetId)}/card`, { image: c.image, design: c.design });
        const s = sheets.find((x) => x.id === c.sheetId); if (s) s.data.card = { image: c.image, design: c.design };
        toast('Kept with the character in your vault');
      } },
    ],
  });
}
