// Files panel: follows the focused terminal's folder.  Hover a file and HOLD Space to peek at it
// (like Quick Look); keep holding and hover other files to flick through them.
(() => {
const itz = window.itz, api = itz.api, esc = itz.esc;
let view = 'all', edited = null, editedMap = new Map(), edTab = '', dir = '', follow = true, entries = [], parent = '', hot = null, peeking = false, hover = false, loadId = 0, dirKey = '', rid = '', rhost = '';
const $ = (s) => document.querySelector(s);
const ICON = {
  dir: '<svg viewBox="0 0 16 16"><path d="M2 4.5A1.5 1.5 0 013.5 3h2.8l1.4 1.5h4.8A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5z"/></svg>',
  file: '<svg viewBox="0 0 16 16"><path d="M4 2h5l3 3v8.5a.5.5 0 01-.5.5h-7.5a.5.5 0 01-.5-.5v-11a.5.5 0 01.5-.5zM9 2v3h3"/></svg>',
  img: '<svg viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="6" cy="7" r="1.2"/><path d="M2.5 12l3.5-3 3 2.5 2-1.5 2.5 2"/></svg>',
  up: '<svg viewBox="0 0 16 16"><path d="M8 13V4M4.5 7.5L8 4l3.5 3.5"/></svg>',
};
const IMG = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif|heic)$/i;
const join = (a, b) => (a.endsWith('/') ? a : a + '/') + b;

// While the focused terminal is logged in to a server, this panel lists that server's folders (dirKey says which one is shown).
async function load(p) {
  const id = ++loadId, rm = itz.focusedRemote();
  if (rm) {
    const key = rm.id + '|' + rm.host, same = dirKey === key;
    if (view === 'edited') { view = 'all'; $('#filesEdited').classList.remove('on'); }
    dirKey = key; rid = rm.id; rhost = rm.host;
    const want = same && p ? p : rm.dir || '~';
    const r = await api.invoke('remote:list', { id: rm.id, dir: want });
    if (id !== loadId) return;
    if (r.error) { dir = same ? dir || want : want; parent = ''; entries = []; draw(r.error); return; }
    dir = r.dir; parent = r.parent; entries = r.entries.filter((e) => itz.settings.showHidden || !e.name.startsWith('.'));
    draw(r.more ? 'Showing the first entries only' : '');
    return;
  }
  if (dirKey) { dirKey = ''; p = itz.focusedCwd(); }
  const r = await api.invoke('fs:list', p, itz.settings.showHidden);
  if (id !== loadId) return;
  dir = r.dir; parent = r.parent; entries = r.entries;
  draw(r.error);
}
function draw(err) {
  if (view === 'edited') return drawEdited();
  $('#filesPath').textContent = dirKey ? rhost + ':' + (dir || '~') : dir.replace(itz.home, '~') || '/';
  $('#filesPath').title = dirKey ? rhost + ':' + dir : dir;
  $('#filesHint').innerHTML = dirKey ? 'On a server: click a file to open and edit it here' : 'Hover a file and hold <kbd>Space</kbd> to preview';
  $('#filesEdited').style.display = dirKey ? 'none' : '';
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
    const open = () => { if (isDir) { follow = false; load(path); } else if (dirKey) itz.openRemoteFile(rid, path); else api.send('fs:open', path); };
    if (dirKey) d.onclick = open; else d.ondblclick = open;
    d.oncontextmenu = async (e) => {
      e.preventDefault();
      const r = await api.invoke('ctx', [
        { label: isDir ? 'Open Folder Here' : 'Open', id: 'open' }, ...(dirKey ? [] : [{ label: 'Quick Look (hold Space)', id: 'peek' }]),
        { type: 'separator' },
        { label: 'Insert Path in Terminal', id: 'ins' }, { label: 'cd Here in Terminal', id: 'cd', enabled: !!isDir },
        { label: 'Copy Path', id: 'copy' }, ...(dirKey ? [] : [{ label: 'Reveal in Finder', id: 'reveal' }]),
      ]);
      if (r === 'open') open();
      else if (r === 'peek') { hot = path; peek(); setTimeout(() => api.send('preview:hide'), 2500); }
      else if (r === 'ins') itz.insert(q(path) + ' ', false);
      else if (r === 'cd') itz.insert('cd ' + q(path), true);
      else if (r === 'copy') itz.copy(path);
      else if (r === 'reveal') api.send('fs:reveal', path);
    };
    box.appendChild(d);
  };
  if (dir !== '/' && parent) row('up', ICON.up, '..', parent, true);
  entries.forEach((e) => row(e.dir ? 'isdir' : '', e.dir ? ICON.dir : IMG.test(e.name) ? ICON.img : ICON.file, e.name, join(dir, e.name), e.dir));
  if (err) box.insertAdjacentHTML('beforeend', `<div class="hint err">${esc(err)}</div>`);
  else if (!entries.length) box.insertAdjacentHTML('beforeend', '<div class="hint">Empty folder</div>');
  mark();
}
const q = (p) => (/^[\w@%+=:,./-]+$/.test(p) ? p : "'" + p.replace(/'/g, "'\\''") + "'");
function mark() { document.querySelectorAll('#files .frow').forEach((r) => r.classList.toggle('hot', r.dataset.path === hot)); }
function peek() {
  if (!hot || dirKey) return;
  if (view === 'edited') { const m = editedMap.get(hot); if (m) api.invoke('preview:show', { tab: m.tab, root: m.root, rel: m.rel }); return; }
  api.invoke('preview:show', hot);
}

// ---- Edited view: files this terminal changed in its git repo (Space shows the diff)
const split = (rel) => { const i = rel.lastIndexOf('/'); return i < 0 ? ['', rel] : [rel.slice(0, i + 1), rel.slice(i + 1)]; };
async function refreshEdited() {
  const id = itz.focusedId(), cwd = itz.focusedCwd();
  if (!id || !cwd || itz.focusedRemote()) { $('#editedN').textContent = ''; $('#filesEdited').classList.remove('has'); return; }
  let r; try { r = await api.invoke('changes:list', { tab: id, cwd }); } catch { return; }
  if (id !== itz.focusedId()) return;
  edited = r; edTab = id;
  $('#editedN').textContent = r.repo && r.items.length ? r.items.length : '';
  $('#filesEdited').classList.toggle('has', !!(r.repo && r.items.length));
  if (view === 'edited') drawEdited();
}
function drawEdited() {
  const box = $('#files'), r = edited;
  $('#filesPath').textContent = r && r.repo ? 'Edited in this terminal · ' + r.name : 'Edited in this terminal';
  $('#filesPath').title = r && r.repo ? r.root : '';
  $('#filesEdited').classList.toggle('on', true);
  $('#filesHint').innerHTML = 'Hover a file and hold <kbd>Space</kbd> to see what changed';
  box.innerHTML = ''; editedMap = new Map();
  if (!r) { box.innerHTML = '<div class="hint">Loading…</div>'; return; }
  if (!r.repo) { box.innerHTML = '<div class="hint">This terminal is not in a git repository. Edited files are tracked inside git repos.</div>'; return; }
  if (!r.items.length) { box.innerHTML = '<div class="hint">Nothing edited in this terminal yet.</div>'; return; }
  r.items.forEach((it) => {
    const [d, n] = split(it.rel), row = document.createElement('div');
    row.className = 'frow edrow'; row.dataset.path = it.path;
    editedMap.set(it.path, { tab: edTab, root: r.root, rel: it.rel });
    const kind = it.st === 'D' ? 'D' : it.new ? 'N' : it.st === 'A' ? 'A' : 'M';
    row.innerHTML = `<span class="st st${kind}" title="${{ D: 'Deleted', N: 'New file', A: 'Added', M: 'Modified' }[kind]}">${kind}</span><span class="fn"><em>${esc(d)}</em>${esc(n)}</span>` +
      `<span class="dl">${it.bin ? '<i class="bn">bin</i>' : `${it.add ? `<i class="a">+${it.add}</i>` : ''}${it.del ? `<i class="d">−${it.del}</i>` : ''}`}</span>`;
    row.title = it.rel;
    row.onmouseenter = () => { hover = true; hot = it.path; mark(); if (peeking) peek(); };
    row.onmouseleave = () => { if (hot === it.path && !peeking) hot = null; };
    row.ondblclick = () => { if (it.st !== 'D') api.send('fs:open', it.path); };
    row.oncontextmenu = async (e) => {
      e.preventDefault();
      const c = await api.invoke('ctx', [{ label: 'Show Diff (hold Space)', id: 'peek' }, { label: 'Open', id: 'open', enabled: it.st !== 'D' }, { type: 'separator' },
        { label: 'Insert Path in Terminal', id: 'ins' }, { label: 'Copy Path', id: 'copy' }, { label: 'Reveal in Finder', id: 'reveal', enabled: it.st !== 'D' }]);
      if (c === 'peek') { hot = it.path; peek(); setTimeout(() => api.send('preview:hide'), 3500); }
      else if (c === 'open') api.send('fs:open', it.path);
      else if (c === 'ins') itz.insert(q(it.path) + ' ', false);
      else if (c === 'copy') itz.copy(it.path);
      else if (c === 'reveal') api.send('fs:reveal', it.path);
    };
    box.appendChild(row);
  });
  if (r.more) box.insertAdjacentHTML('beforeend', `<div class="hint">…and ${r.more} more</div>`);
  mark();
}
$('#filesEdited').onclick = () => {
  if (dirKey) return;
  view = view === 'edited' ? 'all' : 'edited';
  $('#filesEdited').classList.toggle('on', view === 'edited');
  if (view === 'edited') { drawEdited(); refreshEdited(); }
  else { $('#filesHint').innerHTML = 'Hover a file and hold <kbd>Space</kbd> to preview'; load(dir || itz.focusedCwd()); }
};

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
itz.on('cwd', (c) => { if (follow && itz.settings.features.files && c && c !== dir && !itz.focusedRemote()) load(c); });
itz.on('remote', () => { // the focused terminal logged in to, left, or moved around on a server
  if (!itz.settings.features.files) return;
  const rm = itz.focusedRemote();
  if (rm) { if (follow || dirKey !== rm.id + '|' + rm.host) load(rm.dir || '~'); } else if (dirKey) load(itz.focusedCwd());
});
itz.on('ready', () => { if (itz.settings.features.files) load(itz.focusedCwd()); });
itz.on('settings', () => { if (itz.settings.features.files && !dir) load(itz.focusedCwd()); });
setInterval(() => { if (itz.settings.features.files && dir && document.hasFocus() && !peeking && view === 'all') load(dir); }, 4000);
setInterval(() => { if (itz.settings.features.files && document.hasFocus() && !peeking) refreshEdited(); }, 4000);
itz.on('cwd', () => { if (itz.settings.features.files) setTimeout(refreshEdited, 600); });
itz.on('ready', () => setTimeout(refreshEdited, 1500));
let lastFocused = '';
setInterval(() => {
  const id = itz.focusedId(); if (id && id !== lastFocused) { lastFocused = id; edited = null; refreshEdited(); }
  const rm = itz.focusedRemote(), key = rm ? rm.id + '|' + rm.host : '';
  if (itz.settings.features.files && key !== dirKey) load(rm ? rm.dir || '~' : itz.focusedCwd());
}, 700);
})();
