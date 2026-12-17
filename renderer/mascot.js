// Terminus mascots: the blocky pixel Claude character. 100 characters = 26 hats x 8 colours x 6 accessories, drawn from
// ASCII sprites (no images) and animated with CSS. States: 'work' (typing), 'idle', 'sleep' (auto-stopped), 'cheer' (finished).
(() => {
const EYE = '#1a1210';

// --- hats: rows of 20 chars ('.' empty; row 5 overlaps the top of the head). `extra` = animated parts.
const HATS = {
  wizard:   { name: 'Wizard',   pal: { p: '#7c6cf0', d: '#5f4fd6', y: '#f5c542', s: '#ffe27a' }, rows: ['.........pp.........', '........pppp........', '.......ppsppp.......', '......pppppspp......', '......yyyyyyyy......', '...dddddddddddddd...'] },
  party:    { name: 'Party',    pal: { k: '#ff6fa5', y: '#ffd54a', w: '#ffffff', b: '#4cc9f0' }, rows: ['.........ww.........', '.........kk.........', '........kkyy........', '.......kkyykk.......', '......yykkyykk......', '...bbbbbbbbbbbbbb...'] },
  chef:     { name: 'Chef',     pal: { w: '#f4f4f6', g: '#c9ccd3' }, rows: ['.......wwwwww.......', '....wwwwwwwwwwww....', '....wwwwgwwwwgww....', '....wwwwwwwwwwww....', '.....wwwwwwwwww.....', '....gggggggggggg....'] },
  cowboy:   { name: 'Cowboy',   pal: { n: '#a86b3c', m: '#5b3a1f' }, rows: ['....................', '........nnnn........', '.......nnnnnn.......', '.......mmmmmm.......', '..nnnnnnnnnnnnnnnn..', '.nnnnnnnnnnnnnnnnnn.'] },
  crown:    { name: 'King',     pal: { y: '#f7c52b', o: '#c98f10', r: '#ff4d6d' }, rows: ['....................', '....y....yy....y....', '....yy..yyyy..yy....', '....yyyyyyyyyyyy....', '....yyyryyyyryyy....', '....oooooooooooo....'] },
  beanie:   { name: 'Beanie',   pal: { u: '#3b82f6', l: '#93c5fd', w: '#ffffff' }, rows: ['.........ww.........', '.......uuuuuu.......', '......uuuuuuuu......', '......llllllll......', '......uuuuuuuu......', '....llllllllllll....'] },
  tophat:   { name: 'Top hat',  pal: { k: '#2b2f3a', g: '#4a5060', r: '#d64550' }, rows: ['....................', '......kkkkkkkk......', '......kgkkkkkk......', '......kkkkkkkk......', '......rrrrrrrr......', '....kkkkkkkkkkkk....'] },
  santa:    { name: 'Santa',    pal: { r: '#d9342b', w: '#ffffff' }, rows: ['.............ww.....', '..........rrrrr.....', '........rrrrrrr.....', '.......rrrrrrrr.....', '......rrrrrrrrrr....', '...wwwwwwwwwwwwww...'] },
  pirate:   { name: 'Pirate',   pal: { k: '#1f2430', w: '#f0f0f0' }, rows: ['....................', '........kkkk........', '.......kkwwkk.......', '....kkkkkwwkkkkk....', '...kkkkkkkkkkkkkk...', '..kkkkkkkkkkkkkkkk..'] },
  propeller:{ name: 'Propeller',pal: { y: '#f5c542', b: '#3b82f6', r: '#ef4444' }, rows: ['....................', '....................', '.........yy.........', '......bbbbbbbb......', '......rbrbrbrb......', '....bbbbbbbbbbbb....'],
              extra: '<g class="blades"><rect x="8" y="2" width="24" height="2" fill="#ef4444"/></g>' },
  headphones:{ name: 'Headphones', pal: { g: '#9aa3b2', c: '#e8505b' }, rows: ['....................', '....................', '....................', '.....gggggggggg.....', '....g..........g....', '...g............g...', '..cc............cc..', '..cc............cc..', '..cc............cc..'] },
  cap:      { name: 'Cap',      pal: { r: '#e0463b', d: '#a8302a' }, rows: ['....................', '....................', '.......rrrrrr.......', '......rrrrrrrr......', '......rrrrrrrr......', '....rrrrrrrrrrdddd..'] },
  halo:     { name: 'Halo',     pal: { y: '#ffe27a' }, rows: ['....................', '......yyyyyyyy......', '......y......y......', '......yyyyyyyy......', '....................', '....................'] },
  viking:   { name: 'Viking',   pal: { w: '#f1ead0', g: '#8b93a1', b: '#7a4a28' }, rows: ['....................', '..w..............w..', '..ww............ww..', '...w..gggggggg..w...', '....gggggggggggg....', '...bbbbbbbbbbbbbb...'] },
  bunny:    { name: 'Bunny',    pal: { w: '#f4f4f6', p: '#ff9db5' }, rows: ['......ww....ww......', '......wp....pw......', '......wp....pw......', '......wp....pw......', '......ww....ww......', '....................'] },
  cat:      { name: 'Cat',      pal: { c: '#3a3f4b', p: '#ff9db5' }, rows: ['....................', '....................', '....................', '...c............c...', '...cc..........cc...', '...cpc........cpc...'] },
  robot:    { name: 'Robot',    pal: { g: '#9aa3b2' }, rows: ['....................', '....................', '.........gg.........', '.........gg.........', '.........gg.........', '.......gggggg.......'],
              extra: '<rect class="bulb" x="18" y="2" width="4" height="2" fill="#ff4d4d"/>' },
  scholar:  { name: 'Scholar',  pal: { k: '#2b2f3a', y: '#f5c542' }, rows: ['....................', '....................', '....................', '......kkkkkkkk......', '...kkkkkkkkkkkkkk.y.', '......kkkkkkkk....y.'] },
  fez:      { name: 'Fez',      pal: { r: '#c4302b', y: '#f5c542' }, rows: ['....................', '....................', '.........yy.........', '.......rrrrrr.......', '......rrrrrrrr......', '......yyyyyyyy......'] },
  cone:     { name: 'Cone',     pal: { o: '#ff8a1f', w: '#ffffff' }, rows: ['....................', '.........oo.........', '........oooo........', '.......wwwwww.......', '......oooooooo......', '....oooooooooooo....'] },
  mushroom: { name: 'Mushroom', pal: { r: '#e0463b', w: '#ffffff' }, rows: ['....................', '.......rrrrrr.......', '....rrwrrrrwrrrr....', '...rrrrrrrrrrrrrr...', '...rrrwrrrrrrwrrr...', '...rrrrrrrrrrrrrr...'] },
  flower:   { name: 'Flower',   pal: { y: '#ffd54a', o: '#e8871e', g: '#4caf50' }, rows: ['....................', '.........yy.........', '.......yyooyy.......', '.........yy.........', '.........gg.........', '........gggg........'] },
  ninja:    { name: 'Ninja',    pal: { r: '#d9342b' }, rows: ['....................', '....................', '....................', '....................', '....................', '...rrrrrrrrrrrrrr...', '...rrrrrrrrrrrrrr.rr', '..................rr'] },
  knight:   { name: 'Knight',   pal: { g: '#8b93a1', k: '#2b2f3a', r: '#d9342b' }, rows: ['....................', '.........rr.........', '........rrrr........', '.......gggggg.......', '......gggggggg......', '...gggggggggggggg...', '...ggkkkkkkkkkkgg...'] },
  sailor:   { name: 'Sailor',   pal: { w: '#f4f4f6', u: '#2f5fd0' }, rows: ['....................', '....................', '....................', '.......wwwwww.......', '......wwwwwwww......', '....uuuuuuuuuuuu....'] },
  bear:     { name: 'Bear',     pal: { n: '#8a5a36' }, rows: ['....................', '....................', '....................', '....................', '...nn..........nn...', '...nn..........nn...'] },
};
const HAT_IDS = Object.keys(HATS);

const COLORS = [
  ['Terracotta', '#d77757'], ['Sky', '#4f9be8'], ['Mint', '#4fbf8b'], ['Violet', '#9a7cf0'],
  ['Pink', '#ef7fae'], ['Teal', '#2fb5b0'], ['Gold', '#e0b13a'], ['Slate', '#8a96a8'],
];
const ACCS = ['none', 'glasses', 'shades', 'mustache', 'bowtie', 'scarf'];
const ACC_NAMES = { none: '', glasses: 'glasses', shades: 'sunglasses', mustache: 'moustache', bowtie: 'bow tie', scarf: 'scarf' };

const shade = (hex, f) => '#' + [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f))).toString(16).padStart(2, '0')).join('');

// ---- the pool of 100: every hat appears about four times, never the same combination twice, in a fixed shuffled order
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const POOL = (() => {
  const r = rng(20261216), seen = new Set(), list = [];
  for (let round = 0; round < 4; round++) {
    HAT_IDS.forEach((hat) => {
      for (let tries = 0; tries < 50; tries++) {
        const color = Math.floor(r() * COLORS.length), acc = Math.floor(r() * ACCS.length), key = hat + color + acc;
        if (!seen.has(key)) { seen.add(key); list.push({ hat, color, acc }); break; }
      }
    });
  }
  for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
  return list.slice(0, 100);
})();
const nameOf = (c) => `${COLORS[c.color][0]} ${HATS[c.hat].name}${c.acc ? ' · ' + ACC_NAMES[ACCS[c.acc]] : ''}`.replace(' · ', ACCS[c.acc] === 'none' ? '' : ' · ');

// pick: 'c37' (pool index) | an old hat id | '' (automatic: random but fixed for this terminal)
function spec(id, pick) {
  const m = /^c(\d+)$/.exec(pick || '');
  if (m && POOL[+m[1]]) return POOL[+m[1]];
  if (HATS[pick]) return { hat: pick, color: 0, acc: 0 };
  const h = [...String(id || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  return POOL[h % POOL.length];
}
const poolIndex = (id, pick) => POOL.indexOf(spec(id, pick));

function rects(rows, pal) {
  let out = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length;) {
      const c = row[x];
      if (!pal[c]) { x++; continue; }
      let n = 1; while (row[x + n] === c) n++;
      out += `<rect x="${x * 2}" y="${y * 2}" width="${n * 2}" height="2" fill="${pal[c]}"/>`;
      x += n;
    }
  });
  return out;
}
const fill = (x, y, w, h, c) => `<rect x="${x * 2}" y="${y * 2}" width="${w * 2}" height="${h * 2}" fill="${c}"/>`;

function accessory(a, body) {
  switch (ACCS[a]) {
    case 'glasses': { const f = '#eef0f6'; return fill(4, 6, 4, 1, f) + fill(12, 6, 4, 1, f) + fill(4, 7, 1, 2, f) + fill(7, 7, 1, 2, f) + fill(12, 7, 1, 2, f) + fill(15, 7, 1, 2, f) + fill(8, 7, 4, 1, f); }
    case 'shades': return fill(4, 7, 12, 2, '#0e0b0a') + fill(5, 7, 1, 1, '#5a5f6b') + fill(13, 7, 1, 1, '#5a5f6b');
    case 'mustache': return fill(8, 8, 4, 1, '#3a2418') + fill(9, 7, 2, 1, '#3a2418');
    case 'bowtie': return fill(7, 10, 2, 3, '#e0464e') + fill(11, 10, 2, 3, '#e0464e') + fill(9, 11, 2, 1, '#8f2229');
    case 'scarf': return fill(4, 9, 12, 1, '#3b82f6') + fill(13, 10, 2, 3, '#3b82f6') + fill(13, 11, 2, 1, '#bcd7ff');
    default: return '';
  }
}

function mascot(state = 'idle', pick = '', id = '') {
  const c = spec(id, pick), hat = HATS[c.hat], body = COLORS[c.color][1], dark = shade(body, 0.78);
  const sleeping = state === 'sleep';
  const dead = state === 'dead';
  const X = (x) => fill(x, 6, 1, 1, EYE) + fill(x + 2, 6, 1, 1, EYE) + fill(x + 1, 7, 1, 1, EYE) + fill(x, 8, 1, 1, EYE) + fill(x + 2, 8, 1, 1, EYE); // x x eyes
  const eyes = dead ? X(4) + X(13)
    : sleeping
    ? `${fill(5, 8, 2, 1, EYE)}${fill(13, 8, 2, 1, EYE)}`
    : `<g class="eye">${fill(5, 7, 2, 2, EYE)}</g><g class="eye">${fill(13, 7, 2, 2, EYE)}</g>`;
  return `<svg class="mc mc-${state}" viewBox="0 0 40 40" shape-rendering="crispEdges" aria-hidden="true">
    <rect class="shadow" x="9" y="35" width="22" height="2" fill="#000" opacity=".22"/>
    <g class="wob">
      <g class="leg l1">${fill(4, 14, 1, 2, dark)}</g><g class="leg l2">${fill(6, 14, 1, 2, dark)}</g>
      <g class="leg l3">${fill(13, 14, 1, 2, dark)}</g><g class="leg l4">${fill(15, 14, 1, 2, dark)}</g>
      <g class="arm al">${fill(0, 10, 3, 3, body)}</g><g class="arm ar">${fill(17, 10, 3, 3, body)}</g>
      ${fill(3, 10, 14, 3, body)}
      <g class="head">${fill(3, 5, 14, 4, body)}${eyes}</g>
      ${sleeping && ACCS[c.acc] !== 'shades' ? '' : ''}${dead && ACCS[c.acc] === 'shades' ? '' : accessory(c.acc, body)}
      <g class="hat">${rects(hat.rows, hat.pal)}${hat.extra || ''}</g>
    </g>
    ${state === 'work' ? '<g class="sparks"><rect class="sp a" x="2" y="6" width="2" height="2" fill="#ffe27a"/><rect class="sp b" x="35" y="8" width="2" height="2" fill="#9a8cff"/><rect class="sp c" x="31" y="2" width="2" height="2" fill="#ffb597"/></g>' : ''}
    ${sleeping ? '<g class="zz"><text class="z1" x="29" y="10" font-size="6" font-weight="800" fill="#9aa3b2" shape-rendering="auto">z</text><text class="z2" x="33" y="5" font-size="4.6" font-weight="800" fill="#9aa3b2" shape-rendering="auto">z</text></g>' : ''}
  </svg>`;
}
// ---- characters for other coding agents: Antigravity (floating astronaut) and Cursor Agent (cube bot with a pointer arrow)
function agentMascot(state, kind) {
  const dead = state === 'dead';
  const cc = (s) => { const n = (20 - s.length) / 2; return '.'.repeat(n) + s + '.'.repeat(n); };
  const px = (x, y, c, extra = '') => `<rect x="${x * 2}" y="${y * 2}" width="2" height="2" fill="${c}"${extra}/>`;
  const paint = (rows, pal) => rows.map((r, y) => [...r].map((k, x) => (k === '.' || !pal[k] ? '' : px(x, y, pal[k]))).join('')).join('');
  const X3 = (x, y, c) => px(x, y, c) + px(x + 2, y, c) + px(x + 1, y + 1, c) + px(x, y + 2, c) + px(x + 2, y + 2, c);
  if (kind === 'ag') {
    let rows = [cc(''), cc('HHHHHHHH'), cc('HHhhhhhhhhHH'), cc('Hhhhhhhhhhhhhh'), cc('HhvvvvvvvvvvhH'), cc('HhvveevveevvhH'), cc('HhvveevveevvhH'), cc('HhvvvvvvvvvvhH'),
      cc('HHhhhhhhhhHH'), cc('kkkkkkkkkk'), cc('BBbbbbbbbbBB'), cc('BbbbwwwwbbbB'), cc('BBbbbbbbbbBB'), cc('BB......BB'), cc('B........B')];
    if (dead) rows = rows.map((r) => r.replace(/e/g, 'v'));
    const pal = { H: '#4f7ee0', h: '#9bbcff', v: '#171c38', e: '#7ff0ff', k: '#ff8fc4', B: '#5546c8', b: '#7c6cf0', w: '#e9e6ff' };
    const peb = px(2, 3, '#ff8fc4') + px(17, 5, '#7ff0ff') + px(3, 11, '#7ff0ff') + px(16, 13, '#ff8fc4') + px(1, 8, '#9bbcff');
    return `<svg class="mc mc-${state} mc-ag" viewBox="0 0 40 40" shape-rendering="crispEdges" aria-hidden="true">
      <rect class="shadow" x="10" y="34" width="20" height="2" fill="#000" opacity=".22"/>
      <g class="wob">${paint(rows, pal)}${dead ? X3(6, 4, '#7ff0ff') + X3(11, 4, '#7ff0ff') : ''}<g class="peb">${peb}</g></g>
      ${state === 'work' ? '<g class="sparks"><rect class="sp a" x="2" y="30" width="2" height="2" fill="#7ff0ff"/><rect class="sp b" x="35" y="28" width="2" height="2" fill="#ff8fc4"/></g>' : ''}
    </svg>`;
  }
  let rows = [cc(''), cc(''), cc(''), cc(''), cc(''), cc('tttttttttttttt'), cc('tttttttttttttt'), cc('mmdddddddddddd'), cc('mmddwwddddwwdd'), cc('mmddwwddddwwdd'),
    cc('mmdddddddddddd'), cc('mmddddwwwwdddd'), cc('mmdddddddddddd'), cc('mmmmmmmmmmmmmm'), cc('dd......dd')];
  if (dead) { rows[8] = rows[8].replace(/w/g, 'd'); rows[9] = rows[9].replace(/w/g, 'd'); }
  const pal = { t: '#d9dce3', m: '#4a4f5e', d: '#2b2f3a', w: '#ffffff' };
  const arrow = ['O....', 'OO...', 'OOO..', 'OOOO.', 'OO.OO', 'O..OO'];
  const ar = arrow.map((r, y) => [...r].map((k, x) => (k === 'O' ? px(9 + x, y, '#f54e00') : '')).join('')).join('');
  const caret = [8, 9, 10, 11].map((y) => px(18, y, '#f54e00')).join('');
  return `<svg class="mc mc-${state} mc-cu" viewBox="0 0 40 40" shape-rendering="crispEdges" aria-hidden="true">
    <rect class="shadow" x="6" y="31" width="26" height="2" fill="#000" opacity=".22"/>
    <g class="wob">${paint(rows, pal)}${dead ? X3(6, 8, '#ffffff') + X3(12, 8, '#ffffff') : ''}<g class="arrow">${ar}</g><g class="caret">${caret}</g></g>
    ${state === 'work' ? '<g class="sparks"><rect class="sp a" x="2" y="12" width="2" height="2" fill="#f54e00"/><rect class="sp b" x="35" y="20" width="2" height="2" fill="#9a8cff"/></g>' : ''}
  </svg>`;
}
window.mascot = (state, pick, id, kind) => (kind === 'ag' || kind === 'cursor' ? agentMascot(state, kind === 'ag' ? 'ag' : 'cu') : mascot(state, pick, id));
window.MASCOT = { count: POOL.length, pool: POOL, spec, poolIndex, nameOf, hats: HAT_IDS.length, hatFor: (id, pick) => pick || 'c' + poolIndex(id, pick) };
})();
