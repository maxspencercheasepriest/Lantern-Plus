// The Hall of Heroes, drawn: an entry's tile and its character card, in its game's look (a monument for fantasy
// games, a book of obituaries for Call of Cthulhu and its kin, a remembrance wall for science fiction, or plain).
// Used by Your games (#hall) and at the table (plus.js). The looks are all CSS (hall.css): our own, no pictures.
import { renderCard } from '/js/carddesigner.js';
import { cleanCardDesign } from '/shared/cards.js';

document.head.insertAdjacentHTML('beforeend', `<link rel="stylesheet" href="${new URL('../css/hall.css', import.meta.url).href}">`);

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const THEME_OF_LOOK = { monument: 'fantasy', book: 'twenties', wall: 'cyberpunk', plain: 'gothic', wanted: 'western', casefile: 'twenties', bounty: 'cyberpunk' };
const HEADING = { monument: 'Here lies', book: 'Obituary', wall: 'In memoriam', plain: 'Remembered' };
// the Hall of Infamy's looks (villains): a wanted poster, a closed case file, a bounty board
const VILLAIN_HEADING = { wanted: 'Wanted', casefile: 'Case closed', bounty: 'Bounty collected', plain: 'Infamous' };
/** "Thrown from the airship, by Ada Brightwater · defeated 2 times" */
export const defeatLine = (e) => [[e.fate, e.foe ? `by ${e.foe}` : ''].filter(Boolean).join(', '), e.defeats > 1 ? `defeated ${e.defeats} times` : ''].filter(Boolean).join(' · ');

/** "Investigator · Call of Cthulhu" */
export const factsLine = (e, systemName) => [e.facts?.subtitle, systemName(e.system)].filter(Boolean).join(' · ');
/** "1924–1927 · 18 sessions played" */
export const lifeLine = (e) => [e.years, e.sessions ? `${e.sessions} session${e.sessions === 1 ? '' : 's'} played` : ''].filter(Boolean).join(' · ');

/** The character's card: the one they designed (an uploaded picture), else one drawn from their sheet. */
export const cardHtml = (e) => (e.card?.image
  ? `<img class="hall-cardimg" src="${esc(e.card.image)}" alt="${esc(e.name)}’s character card" loading="lazy">`
  : `<canvas class="hall-cardimg" width="600" height="840" data-hall-card="${esc(e.id)}" aria-label="${esc(e.name)}’s character card"></canvas>`);

/** An entry as a tile: card, name, facts, epitaph and how the vote went. */
export function tileHtml(e, { systemName = (s) => s, href = null } = {}) {
  const tag = href ? 'a' : 'div';
  if (e.villain) return villainTileHtml(e, { systemName, href });
  return `<${tag} class="hall-tile hall-look-${esc(e.look || 'plain')}${e.status === 'inducted' ? ' inducted' : ''}"${href ? ` href="${esc(href)}"` : ''} data-entry="${esc(e.id)}">
    <span class="hall-flames" aria-hidden="true"><i></i><i></i></span>
    <span class="hall-head">${HEADING[e.look] || HEADING.plain}</span>
    ${cardHtml(e)}
    <span class="hall-name">${esc(e.name)}</span>
    <span class="hall-facts">${esc(factsLine(e, systemName))}</span>
    ${lifeLine(e) ? `<span class="hall-life">${esc(lifeLine(e))}</span>` : ''}
    ${e.epitaph ? `<span class="hall-epitaph">“${esc(e.epitaph)}”</span>` : ''}
    <span class="hall-vote">${esc(e.voteLine || '')}</span>
    ${e.gameTitle ? `<span class="hall-game">${esc(e.gameTitle)}</span>` : ''}
  </${tag}>`;
}

/** A villain as a tile: the same, with how they fell, their last words, and a Returned! stamp if they're back. */
export function villainTileHtml(e, { systemName = (s) => s, href = null } = {}) {
  const tag = href ? 'a' : 'div';
  const look = e.look || 'plain';
  return `<${tag} class="hall-tile hall-villain infamy-look-${esc(look)}${e.status === 'inducted' ? ' inducted' : ''}${e.returned ? ' returned' : ''}"${href ? ` href="${esc(href)}"` : ''} data-entry="${esc(e.id)}">
    <span class="hall-head">${VILLAIN_HEADING[look] || VILLAIN_HEADING.plain}</span>
    ${e.returned ? '<span class="infamy-stamp">Returned!</span>' : ''}
    ${cardHtml(e)}
    <span class="hall-name">${esc(e.name)}</span>
    <span class="hall-facts">${esc(factsLine(e, systemName))}</span>
    ${defeatLine(e) ? `<span class="hall-life">${esc(defeatLine(e))}</span>` : ''}
    ${e.epitaph ? `<span class="hall-epitaph">“${esc(e.epitaph)}”</span>` : ''}
    <span class="hall-vote">${esc(e.voteLine || '')}</span>
    ${e.gameTitle ? `<span class="hall-game">${esc(e.gameTitle)}</span>` : ''}
  </${tag}>`;
}

/** Draw the cards of entries that have no designed card, from what was on their sheet when they fell. */
export function paintCards(root, entries, { systemName = (s) => s } = {}) {
  for (const cv of root.querySelectorAll('canvas[data-hall-card]')) {
    const e = entries.find((x) => x.id === cv.dataset.hallCard);
    if (!e || cv.dataset.done) continue;
    cv.dataset.done = '1';
    const design = cleanCardDesign({ ...(e.card?.design || {}), theme: e.card?.design?.theme || THEME_OF_LOOK[e.look] || 'gothic', tagline: e.epitaph || '' });
    const facts = { name: e.name, subtitle: e.facts?.subtitle || '', stats: e.facts?.stats || [], extras: e.facts?.extras || [] };
    const draw = (photo) => { try { renderCard(cv, facts, design, photo, null, { systemName: systemName(e.system), player: e.player || '' }); } catch { /* leave it blank */ } };
    if (!e.portrait) { draw(null); continue; }
    const img = new Image();
    img.onload = () => draw(img);
    img.onerror = () => draw(null);
    img.src = e.portrait;
  }
}
