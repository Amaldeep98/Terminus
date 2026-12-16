// ⌘K command palette: type "tcp" → suggestions with an explanation → fill in <ip> <port> → insert.
(() => {
const itz = window.itz;
const esc = itz.esc;
let root = null, input, listEl, fillEl, items = [], sel = 0, mode = 'search', cur = null, fields = [];

const PH = /<([a-zA-Z0-9_]+)(?:=([^>]*))?>/g;
const all = () => [
  ...(itz.settings.workspaces || []).map((w) => ({ cat: 'Workspace', cmd: `open workspace “${w.name}”`, name: 'Workspace: ' + w.name, desc: wsSummary(w), ws: w })),
  { cat: 'Workspace', cmd: 'save this window as a workspace', name: 'Save window as workspace…', desc: 'Remember every group, terminal folder, kube context and browser tab', save: true },
  ...(itz.settings.commands || []).map((c) => ({ cat: c.cat || 'Custom', cmd: c.cmd, name: c.title || c.cmd, desc: c.desc || '', mine: true })),
  ...window.COMMANDS.map(([cat, cmd, name, desc]) => ({ cat, cmd, name, desc })),
];
const wsSummary = (w) => { const t = w.groups.reduce((n, g) => n + g.tabs.length, 0); return `${w.groups.length} group${w.groups.length === 1 ? '' : 's'} · ${t} tab${t === 1 ? '' : 's'}`; };
const recent = () => { try { return JSON.parse(localStorage.getItem('itz.recent') || '[]'); } catch { return []; } };
const remember = (cmd) => localStorage.setItem('itz.recent', JSON.stringify([cmd, ...recent().filter((c) => c !== cmd)].slice(0, 8)));

function score(c, toks) {
  const name = c.name.toLowerCase(), cmd = c.cmd.toLowerCase(), hay = `${name} ${cmd} ${c.cat.toLowerCase()} ${c.desc.toLowerCase()}`;
  let s = 0;
  for (const t of toks) {
    if (!hay.includes(t)) return -1;
    if (name.startsWith(t) || cmd.startsWith(t)) s += 100;
    else if (name.split(/[\s\-_/]/).some((w) => w.startsWith(t)) || cmd.split(/[\s\-_/=]/).some((w) => w.startsWith(t))) s += 60;
    else if (name.includes(t) || cmd.includes(t)) s += 30;
    else s += 8;
  }
  return s - name.length * 0.05;
}
function search(q) {
  q = q.trim().toLowerCase();
  const list = all();
  if (!q) {
    const rec = recent().map((r) => list.find((c) => c.cmd === r)).filter(Boolean);
    return [...rec.map((c) => ({ ...c, recent: true })), ...list.filter((c) => !rec.includes(c)).slice(0, 12)];
  }
  const toks = q.split(/\s+/);
  return list.map((c) => [score(c, toks), c]).filter(([s]) => s >= 0).sort((a, b) => b[0] - a[0]).slice(0, 40).map(([, c]) => c);
}
const hl = (cmd) => esc(cmd).replace(/&lt;([a-zA-Z0-9_]+)(?:=([^&]*?))?&gt;/g, (m, n) => `<span class="ph">&lt;${n}&gt;</span>`);

function open() {
  if (root) return close();
  root = document.createElement('div');
  root.id = 'palette';
  root.innerHTML = `<div class="pal"><div id="palFill" class="fill" hidden></div><div id="palList" class="plist"></div>
    <div class="pin"><svg viewBox="0 0 16 16"><circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/></svg><input id="palIn" placeholder="Search commands…  tcpdump, telnet, nc, kubectl, artisan, docker" spellcheck="false" autocomplete="off"><span class="keys"><kbd>↑↓</kbd> choose <kbd>↵</kbd> use <kbd>⌘↵</kbd> run / open here <kbd>esc</kbd> close</span></div></div>`;
  document.body.appendChild(root);
  input = root.querySelector('#palIn'); listEl = root.querySelector('#palList'); fillEl = root.querySelector('#palFill');
  mode = 'search';
  input.oninput = () => { sel = 0; refresh(); };
  input.onkeydown = onKey;
  root.addEventListener('mousedown', (e) => { if (e.target === root) close(); });
  refresh(); input.focus();
}
function close() {
  if (!root) return;
  root.remove(); root = null;
  itz.focusTerm();
}

function refresh() {
  items = search(input.value);
  listEl.innerHTML = '';
  if (!items.length) { listEl.innerHTML = '<div class="pempty">No match. Add your own in Settings → Commands.</div>'; return; }
  let last = '';
  items.forEach((c, i) => {
    const head = c.recent ? 'Recent' : (!input.value.trim() ? 'Popular' : '');
    if (head && head !== last) { const h = document.createElement('div'); h.className = 'phd'; h.textContent = head; listEl.appendChild(h); last = head; }
    const d = document.createElement('div');
    d.className = 'prow' + (i === sel ? ' sel' : '');
    d.innerHTML = `<div class="l1"><span class="pname">${esc(c.name)}</span><span class="pcat${c.mine ? ' mine' : ''}">${esc(c.cat)}</span></div><div class="pcmd">${hl(c.cmd)}</div><div class="pdesc">${esc(c.desc)}</div>`;
    d.onmousemove = () => { if (sel !== i) { sel = i; paintSel(); } };
    d.onclick = () => choose(c);
    listEl.appendChild(d);
  });
  scrollSel();
}
function paintSel() { [...listEl.querySelectorAll('.prow')].forEach((r, i) => r.classList.toggle('sel', i === sel)); scrollSel(); }
function scrollSel() { listEl.querySelectorAll('.prow')[sel]?.scrollIntoView({ block: 'nearest' }); }

function onKey(e) {
  e.stopPropagation();
  if (mode === 'fill') return onFillKey(e);
  if (e.key === 'Escape') { e.preventDefault(); close(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); paintSel(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); paintSel(); }
  else if (e.key === 'Enter') { e.preventDefault(); if (items[sel]) choose(items[sel], e.metaKey); }
}

function names(cmd) {
  const seen = new Map();
  for (const m of cmd.matchAll(PH)) if (!seen.has(m[1])) seen.set(m[1], m[2] || '');
  return [...seen].map(([name, def]) => ({ name, def }));
}
const build = (cmd, vals) => cmd.replace(PH, (m, n) => (vals[n] !== undefined && vals[n] !== '' ? vals[n] : m));

function choose(c, run) {
  if (c.ws) { close(); return itz.openWorkspace(c.ws, { here: !!run }); }
  if (c.save) { close(); return itz.emit('ws-save'); }
  const f = names(c.cmd);
  if (!f.length) return finish(c, c.cmd, run);
  cur = c; fields = f; mode = 'fill';
  listEl.hidden = true; fillEl.hidden = false; input.parentElement.hidden = true;
  fillEl.innerHTML = `<div class="fhead"><span class="pname">${esc(c.name)}</span><span class="pcat">${esc(c.cat)}</span></div><div class="pdesc">${esc(c.desc)}</div>
    <div class="fgrid">${f.map((x, i) => `<label>${esc(x.name)}<input data-i="${i}" value="${esc(x.def)}" spellcheck="false" autocomplete="off"></label>`).join('')}</div>
    <div class="fprev" id="fprev"></div><div class="keys"><kbd>tab</kbd> next field <kbd>↵</kbd> insert <kbd>⌘↵</kbd> insert &amp; run <kbd>esc</kbd> back</div>`;
  const ins = [...fillEl.querySelectorAll('input')];
  const upd = () => { const v = {}; ins.forEach((el, i) => { v[fields[i].name] = el.value.trim(); }); fillEl.querySelector('#fprev').innerHTML = hl(build(cur.cmd, v)); };
  ins.forEach((el) => { el.oninput = upd; el.onkeydown = onFillKey; });
  upd();
  (ins.find((el) => !el.value) || ins[0]).focus();
  (ins.find((el) => !el.value) || ins[0]).select();
}
function values() { const v = {}; fillEl.querySelectorAll('input').forEach((el, i) => { v[fields[i].name] = el.value.trim(); }); return v; }
function onFillKey(e) {
  e.stopPropagation();
  if (e.key === 'Escape') { e.preventDefault(); back(); }
  else if (e.key === 'Enter') { e.preventDefault(); finish(cur, build(cur.cmd, values()), e.metaKey); }
}
function back() {
  mode = 'search'; listEl.hidden = false; fillEl.hidden = true; input.parentElement.hidden = false; input.focus();
}
function finish(c, text, run) {
  remember(c.cmd);
  close();
  itz.insert(text, !!run);
}

itz.on('palette', open);
})();
