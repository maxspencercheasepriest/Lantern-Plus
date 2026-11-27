// The dice and token designers on your account (Your games ▸ your photo ▸ Dice designer / Token designer). They're
// the core's designers (/js/dicedesigner.js, /js/tokendesigner.js), here saving to your account: the dice you pick
// are your dice in every game where you haven't picked others at the table; sets and tokens go with your login.
import { mountDiceDesigner } from '/js/dicedesigner.js';
import { mountTokenDesigner } from '/js/tokendesigner.js';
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
    actions: [],
  });
}
