// Files panel: follows the focused terminal's folder.  Hover a file and HOLD Space to peek at it
// (like Quick Look); keep holding and hover other files to flick through them.
(() => {
const itz = window.itz, api = itz.api, esc = itz.esc;
let dir = '', follow = true, entries = [], parent = '', hot = null, peeking = false, hover = false, loadId = 0;
const $ = (s) => document.querySelector(s);
const ICON = {
  dir: '<svg viewBox="0 0 16 16"><path d="M2 4.5A1.5 1.5 0 013.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5z"/></svg>',
  file: '<svg viewBox="0 0 16 16"><path d="M4 2h5l3 3v8.5a.5.5 0 01-.5.5h-7.5a.5.5 0 01-.5-.5v-11a.5.5 0 01.5-.5zM9 2v3h3"/></svg>',
  img: '<svg viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="6" cy="7" r="1.2"/><path d="M2.5 12l3.5-3 3 2.5 2-1.5 2.5 2"/></svg>',
  up: '<svg viewBox="0 0 16 16"><path d="M8 13V4M4.5 7.5L8 4l3.5 3.5"/></svg>',
};
const IMG = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif|heic)$/i;
const join = (a, b) => (a.endsWith('/') ? a : a + '/') + b;

async function load(p) {
  const id = ++loadId;
  const r = await api.invoke('fs:list', p, itz.settings.showHidden);
  if (id !== loadId) return;
  dir = r.dir; parent = r.parent; entries = r.entries;
  draw(r.error);
}
function draw(err) {
  $('#filesPath').textContent = dir.replace(itz.home, '~') || '/';
  $('#filesPath').title = dir;
  $('#filesFollow').classList.toggle('on', follow);
  $('#filesHidden').classList.toggle('on', !!itz.settings.showHidden);
  const box = $('#files');
  box.innerHTML = '';
  const row = (cls, icon, name, path, isDir) => {
    const d = document.createElement('div');
    d.className = 'frow ' + cls;
    d.dataset.path = path;
    d.innerHTML = `<span class="fi">${icon}</span><span class="fn">${esc(name)}</span>`;
    d.onmouseenter = () => { hover = true; hot = path; mark(); if (peeking) peek(); };
    d.onmouseleave = () => { if (hot === path && !peeking) hot = null; };
    d.ondblclick = () => { if (isDir) { follow = false; load(path); } else api.send('fs:open', path); };
    d.oncontextmenu = async (e) => {
      e.preventDefault();
      const r = await api.invoke('ctx', [
        { label: isDir ? 'Open Folder Here' : 'Open', id: 'open' }, { label: 'Quick Look (hold Space)', id: 'peek' },
        { type: 'separator' },
        { label: 'Insert Path in Terminal', id: 'ins' }, { label: 'cd Here in Terminal', id: 'cd', enabled: !!isDir },
        { label: 'Copy Path', id: 'copy' }, { label: 'Reveal in Finder', id: 'reveal' },
      ]);
      if (r === 'open') { if (isDir) { follow = false; load(path); } else api.send('fs:open', path); }
      else if (r === 'peek') { hot = path; peek(); setTimeout(() => api.send('preview:hide'), 2500); }
      else if (r === 'ins') itz.insert(q(path) + ' ', false);
      else if (r === 'cd') itz.insert('cd ' + q(path), true);
      else if (r === 'copy') itz.copy(path);
      else if (r === 'reveal') api.send('fs:reveal', path);
    };
    box.appendChild(d);
  };
  if (dir !== '/') row('up', ICON.up, '..', parent, true);
  entries.forEach((e) => row(e.dir ? 'isdir' : '', e.dir ? ICON.dir : IMG.test(e.name) ? ICON.img : ICON.file, e.name, join(dir, e.name), e.dir));
  if (err) box.insertAdjacentHTML('beforeend', `<div class="hint err">${esc(err)}</div>`);
  else if (!entries.length) box.insertAdjacentHTML('beforeend', '<div class="hint">Empty folder</div>');
  mark();
}
const q = (p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : "'" + p.replace(/'/g, "'\\''") + "'");
function mark() { document.querySelectorAll('#files .frow').forEach((r) => r.classList.toggle('hot', r.dataset.path === hot)); }
function peek() { if (hot) api.invoke('preview:show', hot); }

// --- hold Space to peek (captured before the terminal sees the key)
function stop() { if (peeking) { peeking = false; api.send('preview:hide'); } }
document.addEventListener('keydown', (e) => {
  if (!itz.settings.features.files) return;
  if (e.code === 'Space' && !e.metaKey && !e.ctrlKey && !e.altKey) {
    const overlay = document.querySelector('.overlay, #palette');
    if (overlay || (!peeking && !(hover && hot))) return;
    e.preventDefault(); e.stopPropagation();
    if (!peeking && !e.repeat) { peeking = true; peek(); }
  } else if (peeking && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault(); e.stopPropagation();
    const rows = [...document.querySelectorAll('#files .frow:not(.up)')];
    const i = rows.findIndex((r) => r.dataset.path === hot);
    const n = rows[Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (n) { hot = n.dataset.path; mark(); n.scrollIntoView({ block: 'nearest' }); peek(); }
  }
}, true);
document.addEventListener('keyup', (e) => { if (e.code === 'Space' && peeking) { e.preventDefault(); e.stopPropagation(); stop(); } }, true);
addEventListener('blur', stop);
$('#files').addEventListener('mouseleave', () => { hover = false; if (!peeking) { hot = null; mark(); } });

// --- toolbar + follow-the-terminal
$('#filesFollow').onclick = () => { follow = true; load(itz.focusedCwd()); };
$('#filesHidden').onclick = () => { itz.setSettings({ showHidden: !itz.settings.showHidden }); load(dir); };
itz.on('cwd', (c) => { if (follow && itz.settings.features.files && c && c !== dir) load(c); });
itz.on('ready', () => { if (itz.settings.features.files) load(itz.focusedCwd()); });
itz.on('settings', () => { if (itz.settings.features.files && !dir) load(itz.focusedCwd()); });
setInterval(() => { if (itz.settings.features.files && dir && document.hasFocus() && !peeking) load(dir); }, 4000);
})();
