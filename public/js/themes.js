// Themes for Your games: artwork in the empty space either side of the page, drawn here as SVG (our own art, no
// pictures to load), with a few gentle animations (CSS in home.css, off for people who ask for less motion).
// Each theme draws the left side; the right side is the same art mirrored. Picked on the Account page, saved with
// your login (user.theme) and in this browser so the page opens in it straight away.

export const THEMES = {
  none: { name: 'Plain', icon: '◻️', about: 'Nothing either side' },
  fantasy: { name: 'Fantasy', icon: '🏰', about: 'A castle tower at night, banners and torchlight' },
  twenties: { name: '1920s', icon: '🍸', about: 'Art deco gold: fans, sunbursts and stepped columns' },
  scifi: { name: 'Sci-fi', icon: '🚀', about: 'A starship hull, blinking lights and a ringed planet' },
  altar: { name: 'Eldritch altar', icon: '🕯️', about: 'Candles on an old stone altar, glowing sigils, things rising from below' },
  cyberpunk: { name: 'Cyberpunk', icon: '🌆', about: 'Neon towers in the rain' },
};

const W = 420, H = 1000;
// a little seeded randomness, so the art is the same every time
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const f = (n) => Math.round(n * 10) / 10;
const stars = (r, n, y0, y1, cls = 'tw') => Array.from({ length: n }, (_, i) => `<circle class="${i % 3 ? '' : cls}" style="animation-delay:${f(r() * 4)}s" cx="${f(r() * W)}" cy="${f(y0 + r() * (y1 - y0))}" r="${f(0.4 + r() * 1.3)}" fill="#fff" opacity="${f(0.3 + r() * 0.7)}"/>`).join('');

function fantasy() {
  const r = rng(11);
  let bricks = '';
  for (let y = 300; y < H; y += 22) {
    const off = (y / 22) % 2 ? 0 : 24;
    for (let x = -off; x < 190; x += 48) bricks += `<rect x="${x}" y="${y}" width="46" height="20" rx="2" fill="#2b2f3d" opacity="${f(0.55 + r() * 0.45)}"/>`;
  }
  let ivy = '';
  for (let k = 0; k < 3; k++) {
    let x = 150 + k * 14, y = 330 + k * 60, d = `M${x} ${y}`;
    for (let s = 0; s < 14; s++) { const nx = x + (r() - 0.6) * 30, ny = y + 28 + r() * 20; d += ` Q${f(x + (r() - 0.5) * 40)} ${f(y + 14)} ${f(nx)} ${f(ny)}`; x = nx; y = ny; ivy += `<ellipse cx="${f(nx + 5)}" cy="${f(ny - 4)}" rx="6" ry="3.5" transform="rotate(${f(r() * 90 - 45)} ${f(nx + 5)} ${f(ny - 4)})" fill="#2f5a34"/>`; }
    ivy = `<path d="${d}" stroke="#244529" stroke-width="2.5" fill="none"/>` + ivy;
  }
  return `
  <defs>
    <linearGradient id="fa-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1330"/><stop offset="0.7" stop-color="#1d2346"/><stop offset="1" stop-color="#2b2540"/></linearGradient>
    <radialGradient id="fa-glow"><stop offset="0" stop-color="#ffcf6b" stop-opacity="0.75"/><stop offset="1" stop-color="#ffb040" stop-opacity="0"/></radialGradient>
    <radialGradient id="fa-win"><stop offset="0" stop-color="#ffd27a"/><stop offset="1" stop-color="#d8781e"/></radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#fa-sky)"/>
  ${stars(r, 90, 0, 600)}
  <circle cx="300" cy="120" r="34" fill="#f3ead0"/><circle cx="314" cy="110" r="32" fill="#0d1532"/>
  <path d="M0 ${H} L0 760 L60 700 L120 750 L190 640 L260 720 L330 660 L${W} 740 L${W} ${H} Z" fill="#161a2e"/>
  <path d="M0 ${H} L0 840 L90 790 L170 830 L260 780 L350 830 L${W} 800 L${W} ${H} Z" fill="#11131f"/>
  <!-- the tower -->
  <rect x="0" y="300" width="190" height="${H - 300}" fill="#20232f"/>
  ${bricks}
  <path d="M0 300 h20 v-34 h30 v34 h30 v-34 h30 v34 h30 v-34 h30 v34 h20 v20 H0 Z" fill="#2b2f3d"/>
  <rect x="70" y="420" width="22" height="58" rx="11" fill="url(#fa-win)"/><rect x="70" y="620" width="22" height="58" rx="11" fill="url(#fa-win)"/>
  <!-- the banner -->
  <rect x="112" y="330" width="4" height="250" fill="#6b5326"/>
  <path d="M116 340 h70 v200 l-35 -26 l-35 26 Z" fill="#7a1622" class="sway"/>
  <path d="M151 400 l9 18 l20 3 l-14 14 l3 20 l-18 -9 l-18 9 l3 -20 l-14 -14 l20 -3 Z" fill="#d8b04a" class="sway"/>
  ${ivy}
  <!-- the torch -->
  <circle cx="200" cy="560" r="90" fill="url(#fa-glow)" class="flicker"/>
  <path d="M186 590 h28 l-6 50 h-16 Z" fill="#4a3220"/><rect x="182" y="584" width="36" height="9" rx="3" fill="#6b4a2a"/>
  <path class="flame" d="M200 520 C188 545 184 560 192 578 C196 586 204 586 208 578 C216 560 212 545 200 520 Z" fill="#ffb53a"/>
  <path class="flame" d="M200 545 C194 558 194 568 198 576 C200 580 202 580 204 576 C208 568 206 558 200 545 Z" fill="#fff0b0"/>
  <path d="M260 210 q10 -8 20 0 q10 -8 20 0" stroke="#0a0f22" stroke-width="2" fill="none" class="drift"/>`;
}

function twenties() {
  const gold = '#c9a24a', dim = '#7a6230';
  let rays = '';
  for (let i = 0; i <= 18; i++) { const a = (Math.PI / 2) * (i / 18); rays += `<line x1="0" y1="${H}" x2="${f(Math.cos(a) * 520)}" y2="${f(H - Math.sin(a) * 520)}" stroke="${i % 2 ? dim : gold}" stroke-width="${i % 2 ? 1 : 2}"/>`; }
  let arcs = '';
  for (let k = 1; k <= 6; k++) arcs += `<path d="M0 ${H - k * 70} A ${k * 70} ${k * 70} 0 0 1 ${k * 70} ${H}" stroke="${gold}" stroke-width="${k % 2 ? 2.5 : 1}" fill="none" opacity="0.8"/>`;
  let chev = '';
  for (let y = 120; y < 760; y += 34) chev += `<path d="M30 ${y} l45 22 l45 -22" stroke="${y % 68 ? dim : gold}" stroke-width="2" fill="none"/>`;
  let fans = '';
  for (const [cx, cy, s] of [[300, 180, 1], [360, 470, 0.7], [250, 700, 0.55]]) {
    let p = '';
    for (let i = 0; i <= 8; i++) { const a = Math.PI + (Math.PI * i) / 8; p += `<line x1="${cx}" y1="${cy}" x2="${f(cx + Math.cos(a) * 70 * s)}" y2="${f(cy + Math.sin(a) * 70 * s)}" stroke="${gold}" stroke-width="1.5"/>`; }
    fans += `<g opacity="0.85">${p}<path d="M${cx - 70 * s} ${cy} A ${70 * s} ${70 * s} 0 0 1 ${cx + 70 * s} ${cy}" stroke="${gold}" stroke-width="3" fill="none"/><path d="M${cx - 40 * s} ${cy} A ${40 * s} ${40 * s} 0 0 1 ${cx + 40 * s} ${cy}" stroke="${dim}" stroke-width="2" fill="none"/><circle cx="${cx}" cy="${cy}" r="${6 * s}" fill="${gold}"/></g>`;
  }
  return `
  <defs>
    <linearGradient id="tw-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#14110b"/><stop offset="1" stop-color="#0a0907"/></linearGradient>
    <linearGradient id="tw-shine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff2c0" stop-opacity="0"/><stop offset="0.5" stop-color="#fff2c0" stop-opacity="0.35"/><stop offset="1" stop-color="#fff2c0" stop-opacity="0"/></linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#tw-bg)"/>
  ${rays}${arcs}
  <!-- the stepped column -->
  <path d="M0 ${H} V110 h30 v-30 h30 v-30 h30 v-30 h30 v90 h30 V${H} Z" fill="#1b170f" stroke="${gold}" stroke-width="3"/>
  <path d="M15 ${H} V125 M135 ${H} V125" stroke="${dim}" stroke-width="1.5"/>
  ${chev}
  <rect x="45" y="800" width="60" height="120" fill="none" stroke="${gold}" stroke-width="2"/><path d="M45 860 h60 M75 800 v120" stroke="${dim}"/>
  ${fans}
  <path d="M410 0 V${H} M400 0 V${H}" stroke="${gold}" stroke-width="1.5" opacity="0.7"/>
  <rect class="shine" x="-200" y="0" width="160" height="${H}" fill="url(#tw-shine)"/>`;
}

function scifi() {
  const r = rng(23);
  let panels = '';
  for (let y = 0; y < H; y += 120) {
    panels += `<rect x="0" y="${y + 2}" width="150" height="116" fill="#2a3240" stroke="#4a5568" stroke-width="2"/>`;
    for (const [x, yy] of [[8, y + 10], [140, y + 10], [8, y + 110], [140, y + 110]]) panels += `<circle cx="${x}" cy="${yy}" r="2.5" fill="#6b778a"/>`;
    if (r() < 0.5) panels += `<rect x="20" y="${y + 30}" width="${f(50 + r() * 60)}" height="8" fill="#1a2030"/>`;
  }
  let lights = '';
  for (let i = 0; i < 18; i++) lights += `<circle class="blink" style="animation-delay:${f(r() * 3)}s" cx="165" cy="${60 + i * 52}" r="4" fill="${['#39f0ff', '#ff5a6a', '#7dff8a'][i % 3]}"/>`;
  let hud = '';
  for (let i = 0; i < 24; i++) hud += `<line x1="390" y1="${200 + i * 20}" x2="${i % 4 ? 400 : 410}" y2="${200 + i * 20}" stroke="#39f0ff" stroke-width="1" opacity="0.6"/>`;
  return `
  <defs>
    <radialGradient id="sf-neb" cx="0.7" cy="0.55" r="0.6"><stop offset="0" stop-color="#5a2a8a" stop-opacity="0.55"/><stop offset="0.6" stop-color="#1f2a6a" stop-opacity="0.25"/><stop offset="1" stop-color="#05070f" stop-opacity="0"/></radialGradient>
    <radialGradient id="sf-planet" cx="0.35" cy="0.35" r="0.7"><stop offset="0" stop-color="#e9a86a"/><stop offset="0.6" stop-color="#9a4a3a"/><stop offset="1" stop-color="#2a1420"/></radialGradient>
    <linearGradient id="sf-win" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9fe8ff" stop-opacity="0.5"/><stop offset="1" stop-color="#1a3a5a" stop-opacity="0.2"/></linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="#05070f"/>
  <rect width="${W}" height="${H}" fill="url(#sf-neb)"/>
  ${stars(r, 160, 0, H)}
  <g class="drift-slow">
    <ellipse cx="300" cy="300" rx="120" ry="22" fill="none" stroke="#d8b890" stroke-width="5" opacity="0.6" transform="rotate(-18 300 300)"/>
    <circle cx="300" cy="300" r="62" fill="url(#sf-planet)"/>
    <path d="M190 330 A 120 22 -18 0 0 405 262" fill="none" stroke="#e8c8a0" stroke-width="5" opacity="0.85" transform="rotate(0)"/>
  </g>
  <circle cx="250" cy="760" r="14" fill="#9ab0c8"/><circle cx="246" cy="756" r="13" fill="#05070f" opacity="0.6"/>
  ${panels}
  <rect x="25" y="380" width="100" height="150" rx="40" fill="#0b1420" stroke="#6b778a" stroke-width="4"/>
  <rect x="31" y="386" width="88" height="138" rx="35" fill="url(#sf-win)"/>
  <rect x="150" y="0" width="8" height="${H}" fill="#39f0ff" opacity="0.35" class="pulse"/>
  ${lights}${hud}
  <path d="M330 640 l40 -12 l-8 12 l8 12 Z" fill="#c8d0dc" class="cruise"/>`;
}

function altar() {
  const r = rng(37);
  let candles = '';
  const spots = [[40, 120], [95, 160], [150, 100], [205, 140], [260, 90], [320, 125]];
  for (const [x, h] of spots) {
    const top = 700 - h;
    let drips = '';
    for (let d = 0; d < 3; d++) drips += `<path d="M${x - 10 + d * 9} ${top} v${f(8 + r() * 26)} a3 3 0 0 0 6 0 v-${f(4 + r() * 10)}" fill="#e8dfc4"/>`;
    candles += `<circle cx="${x}" cy="${top - 18}" r="40" fill="url(#al-glow)" class="flicker" style="animation-delay:${f(r())}s"/>
      <rect x="${x - 12}" y="${top}" width="24" height="${h}" rx="3" fill="#d8ceb0"/>${drips}
      <path class="flame" style="animation-delay:${f(r())}s" d="M${x} ${top - 34} C${x - 9} ${top - 18} ${x - 8} ${top - 8} ${x} ${top - 3} C${x + 8} ${top - 8} ${x + 9} ${top - 18} ${x} ${top - 34} Z" fill="#ffc35a"/>
      <path class="flame" d="M${x} ${top - 22} C${x - 4} ${top - 14} ${x - 3} ${top - 8} ${x} ${top - 5} C${x + 3} ${top - 8} ${x + 4} ${top - 14} ${x} ${top - 22} Z" fill="#fff6d0"/>`;
  }
  let sig = '';
  for (let i = 0; i < 7; i++) {
    const x = 30 + i * 55, y = 790 + (i % 2) * 30;
    sig += `<g class="sigil" style="animation-delay:${f(i * 0.4)}s" transform="translate(${x} ${y})"><circle r="14" fill="none" stroke="#5dff9a" stroke-width="1.5"/><path d="M0 -12 L0 12 M-10 -6 L10 6 M-10 6 L10 -6" stroke="#5dff9a" stroke-width="1.5"/><circle r="3" fill="#5dff9a"/></g>`;
  }
  const tentacle = (x0, h, bend, w) => {
    let pts = [];
    for (let i = 0; i <= 10; i++) { const t = i / 10; pts.push([x0 + Math.sin(t * 3 + bend) * 40 * t, H - t * h, w * (1 - t * 0.9)]); }
    const left = pts.map(([x, y, ww]) => `${f(x - ww)} ${f(y)}`), right = pts.slice().reverse().map(([x, y, ww]) => `${f(x + ww)} ${f(y)}`);
    let suckers = '';
    pts.slice(1, 9).forEach(([x, y, ww]) => { suckers += `<circle cx="${f(x + ww * 0.45)}" cy="${f(y)}" r="${f(Math.max(1.5, ww * 0.28))}" fill="#5f9a7a" opacity="0.8"/>`; });
    return `<g class="sway-slow" style="transform-origin:${x0}px ${H}px"><path d="M${left.join(' L')} L${right.join(' L')} Z" fill="#1d3f2f" stroke="#3f8a62" stroke-width="1.5"/>${suckers}</g>`;
  };
  return `
  <defs>
    <linearGradient id="al-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#050807"/><stop offset="1" stop-color="#0b1510"/></linearGradient>
    <radialGradient id="al-glow"><stop offset="0" stop-color="#ffcf7a" stop-opacity="0.55"/><stop offset="1" stop-color="#ffb040" stop-opacity="0"/></radialGradient>
    <radialGradient id="al-mist" cx="0.5" cy="1" r="0.8"><stop offset="0" stop-color="#2aff8a" stop-opacity="0.28"/><stop offset="1" stop-color="#2aff8a" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#al-bg)"/>
  <!-- a star with an eye, carved high up -->
  <g transform="translate(200 210)" class="sigil"><path d="M0 -70 L18 -22 L68 -22 L28 8 L42 56 L0 28 L-42 56 L-28 8 L-68 -22 L-18 -22 Z" fill="none" stroke="#3aaa6a" stroke-width="3"/><ellipse rx="16" ry="9" fill="none" stroke="#5dff9a" stroke-width="2"/><circle r="5" fill="#5dff9a"/></g>
  ${tentacle(30, 640, 0.3, 26)}${tentacle(380, 520, 2, 22)}${tentacle(300, 380, 4, 16)}
  <!-- the altar -->
  <rect x="0" y="700" width="${W}" height="${H - 700}" fill="#1c2220"/>
  <rect x="0" y="700" width="${W}" height="18" fill="#2a322e"/>
  <path d="M0 760 H${W} M0 880 H${W}" stroke="#121715" stroke-width="3"/>
  ${sig}
  ${candles}
  <rect y="${H - 300}" width="${W}" height="300" fill="url(#al-mist)" class="pulse"/>`;
}

function cyberpunk() {
  const r = rng(53);
  let towers = '';
  const cols = ['#120a24', '#170d2c', '#0e0820'];
  [[0, 170, 120], [140, 300, 90], [230, 420, 110], [320, 250, 100]].forEach(([x, top, w], i) => {
    towers += `<rect x="${x}" y="${top}" width="${w}" height="${H - top}" fill="${cols[i % 3]}"/>`;
    for (let y = top + 16; y < H - 10; y += 16) for (let xx = x + 8; xx < x + w - 10; xx += 14) {
      if (r() < 0.38) towers += `<rect class="${r() < 0.08 ? 'blink' : ''}" style="animation-delay:${f(r() * 4)}s" x="${xx}" y="${y}" width="7" height="8" fill="${r() < 0.5 ? '#ffd27a' : r() < 0.5 ? '#39f0ff' : '#ff4fb0'}" opacity="${f(0.25 + r() * 0.6)}"/>`;
    }
  });
  // signs: made-up glyphs on neon tubes
  const glyphs = (x, y, n, col) => Array.from({ length: n }, (_, i) => {
    const gy = y + 14 + i * 30, k = Math.floor(r() * 4);
    return [`M${x + 6} ${gy} h16 M${x + 14} ${gy} v18`, `M${x + 6} ${gy} v18 h16 M${x + 6} ${gy + 9} h12`, `M${x + 6} ${gy} h16 v18 h-16 Z`, `M${x + 6} ${gy + 18} l8 -18 l8 18 M${x + 9} ${gy + 10} h10`][k];
  }).join(' ');
  const sign = (x, y, n, col, delay) => `<g class="neon" style="animation-delay:${delay}s"><rect x="${x}" y="${y}" width="28" height="${n * 30 + 10}" rx="5" fill="#0a0414" stroke="${col}" stroke-width="2.5"/><path d="${glyphs(x, y, n, col)}" stroke="${col}" stroke-width="2.5" fill="none" stroke-linecap="round"/></g>`;
  let rain = '';
  for (let i = 0; i < 80; i++) { const x = f(r() * W), y = f(r() * H); rain += `<line x1="${x}" y1="${y}" x2="${f(x - 5)}" y2="${f(y + 22)}" stroke="#a8c8ff" stroke-width="1" opacity="${f(0.15 + r() * 0.35)}"/>`; }
  return `
  <defs>
    <linearGradient id="cp-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#07030f"/><stop offset="0.6" stop-color="#1a0730"/><stop offset="1" stop-color="#3a0a3a"/></linearGradient>
    <linearGradient id="cp-ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff2a8a" stop-opacity="0"/><stop offset="1" stop-color="#ff2a8a" stop-opacity="0.35"/></linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#cp-sky)"/>
  <circle cx="330" cy="140" r="70" fill="#ff2a8a" opacity="0.12"/>
  ${towers}
  ${sign(108, 330, 5, '#ff2a8a', 0)}${sign(200, 520, 4, '#39f0ff', 1.3)}${sign(296, 380, 3, '#ffd23a', 2.1)}
  <ellipse cx="200" cy="260" rx="70" ry="16" fill="none" stroke="#39f0ff" stroke-width="2" opacity="0.6" class="pulse"/>
  <rect y="${H - 260}" width="${W}" height="260" fill="url(#cp-ground)"/>
  <g class="rain">${rain}</g><g class="rain rain2">${rain}</g>`;
}

const ART = { fantasy, twenties, scifi, altar, cyberpunk };
const BG = { fantasy: '#0e1226', twenties: '#0c0b08', scifi: '#05070f', altar: '#060a08', cyberpunk: '#0b0416' };

/** Put a theme on the page (or 'none'): two fixed flanks either side of the content. */
export function applyTheme(name) {
  const id = Object.hasOwn(THEMES, name) ? name : 'none';
  document.querySelectorAll('.theme-flank').forEach((x) => x.remove());
  document.body.dataset.theme = id;
  try { localStorage.setItem('lantern.theme', id); } catch { /* private mode */ }
  if (id === 'none') { document.body.style.removeProperty('--theme-bg'); return; }
  document.body.style.setProperty('--theme-bg', BG[id]);
  const svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMinYMax slice" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${ART[id]()}</svg>`;
  for (const side of ['left', 'right']) {
    const el = document.createElement('div');
    el.className = `theme-flank ${side}`;
    el.innerHTML = svg;
    document.body.prepend(el);
  }
}

/** The theme this browser last used (so the page doesn't flash plain before the login's arrives). */
export const savedTheme = () => { try { return localStorage.getItem('lantern.theme') || 'none'; } catch { return 'none'; } };
