// Terminus · main process
// - owns every pty (so tabs can move between windows without losing the shell)
// - detects when Claude finishes a task in a tab and tells the window
const { app, BrowserWindow, ipcMain, Menu, shell, Notification, clipboard, nativeImage, dialog, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');
const { execFile } = require('child_process');
const pty = require('node-pty');

app.setName('Terminus');

const HOME = os.homedir();
const DATA = process.env.TERMINUS_DATA || path.join(HOME, '.terminus'); // override is for tests only, so they never touch real data
// Renamed from itermsz: carry the old data folder over (moved, never deleted) the first time the new name runs.
if (!process.env.TERMINUS_DATA) { const old = path.join(HOME, '.itermsz'); try { if (fs.existsSync(old) && !fs.existsSync(DATA)) fs.renameSync(old, DATA); } catch {} }
if (!process.env.TERMINUS_DATA) { const as = path.join(HOME, 'Library', 'Application Support'); try { if (fs.existsSync(path.join(as, 'itermsz')) && !fs.existsSync(path.join(as, 'Terminus'))) fs.renameSync(path.join(as, 'itermsz'), path.join(as, 'Terminus')); } catch {} } // keeps browser logins
if (process.env.TERMINUS_DATA) app.setPath('userData', path.join(DATA, 'electron'));
const BIN = path.join(DATA, 'bin');
const SOCK = path.join(DATA, 'notify.sock');
const STATE_FILE = path.join(DATA, 'state.json');
const history = require('./sessions')(DATA);
const vault = require('./vault')();
fs.mkdirSync(BIN, { recursive: true });
try { fs.chmodSync(DATA, 0o700); } catch {} // the notify socket, state and sessions live here: owner only

// ---------------------------------------------------------------- notify helper
// `terminus-notify done` can be wired into a Claude Code "Stop" hook for exact detection.
const NOTIFY_SH = `#!/bin/sh
# terminus-notify <done|working|idle>  — tells Terminus what the Claude in this tab is doing.
[ -z "$TERMINUS_TAB_ID" ] && exit 0
EV="\${1:-done}"
# fire-and-forget: never make Claude Code wait on a hook
( printf '{"tab":"%s","event":"%s"}\\n' "$TERMINUS_TAB_ID" "$EV" | /usr/bin/nc -w 1 -U "${DATA}/notify.sock" >/dev/null 2>&1 & ) >/dev/null 2>&1
exit 0
`;
fs.writeFileSync(path.join(BIN, 'terminus-notify'), NOTIFY_SH, { mode: 0o755 });
// `termctl` is available in every Terminus shell and uses that terminal's KUBECONFIG.
const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
// Runs with the app's own Node (Electron as node), so no separate Node.js install is needed on this Mac; falls back to `node`.
const TERMCTL_SH = `#!/bin/sh\nAPP=${shq(process.execPath)}\nJS=${shq(path.join(__dirname, 'termctl.js'))}\nif [ -x "$APP" ] && [ -f "$JS" ]; then ELECTRON_RUN_AS_NODE=1 exec "$APP" "$JS" "$@"; fi\nif [ -f "$JS" ]; then exec /usr/bin/env node "$JS" "$@"; fi\necho "termctl: Terminus is not at its old location; open Terminus once to repair this command." >&2; exit 1\n`;
fs.writeFileSync(path.join(BIN, 'termctl'), TERMCTL_SH, { mode: 0o755 });
// Make `termctl` available from ordinary zsh/bash windows too. The installer is
// app launch, so this is repeated safely on every launch and needs no per-laptop step.
const LOCAL_BIN = path.join(HOME, '.local', 'bin');
try {
  fs.mkdirSync(LOCAL_BIN, { recursive: true, mode: 0o755 });
  fs.writeFileSync(path.join(LOCAL_BIN, 'termctl'), TERMCTL_SH, { mode: 0o755 });
  const pathBlock = '# Added by Terminus: make termctl available in regular shells\ncase ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac\n';
  for (const file of ['.zshrc', '.bashrc']) {
    const target = path.join(HOME, file);
    if (file === '.bashrc' && !fs.existsSync(target)) continue; // do not create a bash startup file the user never had
    const old = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    if (!old.includes('# Added by Terminus: make termctl available in regular shells')) {
      fs.appendFileSync(target, `${old && !old.endsWith('\n') ? '\n' : ''}\n${pathBlock}`, { mode: 0o644 });
    }
  }
} catch (e) { console.error('Could not install the termctl shell launcher:', e.message); }

// ---------------------------------------------------------------- pty registry
const ptys = new Map(); // id -> rec
const BRAILLE = /^[⠀-⣿◐◑◒◓]/; // Claude's title spinner: braille dots on this Mac, half-circles on many Linux hosts
const DONE_RE = /[✻✽✶✳·]\s?[A-Z][a-z]+ for (?:\d+h )?(?:\d+m )?\d+s/;
const wins = new Map(); // winId -> BrowserWindow
const ready = new Set(); // windows that already ran init
const pending = new Map(); // winId -> {restore?, adopt?}
const savedStates = new Map(); // winId -> renderer layout
const badges = new Map();
let quitting = false;
const changes = require('./changes')({ ipcMain });
const features = require('./features')({ changes, ipcMain, BrowserWindow, shell, app, wins, ready, DATA, HOME, ptyPids: () => [...ptys.values()].map((r) => [r.p.pid, r.id]) });
const previews = require('./previews')({ ipcMain, BrowserWindow, clipboard, nativeImage, DATA, ptys });
const webctl = require('./webcontrol')({ ipcMain, BrowserWindow, webContents: require('electron').webContents, DATA, BIN, getSettings: () => features.getSettings(), previews });
const APP_ICON = nativeImage.createFromPath(path.join(__dirname, 'icon.png')); // dialogs show our icon, not whatever the system has cached
const logins = require('./logins')({ ipcMain, pty, BIN, HOME, getSettings: () => features.getSettings() });
require('./integrations')({ APP_ICON, ipcMain, BrowserWindow, dialog, BIN, HOME, getSettings: () => features.getSettings(), patchSettings: (p) => features.patchSettings(p) });

const ssh = require('./ssh')({ ipcMain, ptys, send: (...a) => send(...a), getSettings: () => features.getSettings(), changed: () => { for (const id of wins.keys()) send(id, 'state:poke'); scheduleSave(); } }); // ssh details changed: the windows send their layout so it is saved with them
const remotefs = require('./remotefs')({ ipcMain, ptys, ssh });
require('./remotetermctl')({ ipcMain, ptys, ssh, remotefs });
const remoteput = require('./remoteput')({ ipcMain, ptys, ssh, remotefs, vault, previews });
require('./subagents')({ ptys, send: (...a) => send(...a) });
require('./remotebrowser')({ ipcMain, BrowserWindow, dialog, APP_ICON, ptys, ssh, remotefs, DATA, getSettings: () => features.getSettings(), patchSettings: (p) => features.patchSettings(p), app });
function send(winId, ch, ...args) {
  const w = wins.get(winId);
  if (w && !w.isDestroyed() && ready.has(winId)) w.webContents.send(ch, ...args);
}

function setState(rec, st) {
  if (process.env.TERMINUS_DEBUG) console.log('D STATE', rec.st, '->', st, 'fg=', rec.fg, 'spinner=', rec.spinner, 'proc=', rec.proc);
  if (rec.st === st) return;
  rec.st = st;
  if (st === 'working') { rec.workSince = Date.now(); }
  send(rec.owner, 'tab:state', { id: rec.id, state: st, at: Date.now() });
}

function createPty({ id, cols, rows, cwd, owner, kubeCtx, vid }) {
  const shellPath = process.env.SHELL || '/bin/zsh';
  let dir = cwd && fs.existsSync(cwd) ? cwd : HOME;
  const iso = features.prepEnv(id, kubeCtx);
  const p = pty.spawn(shellPath, ['-l'], {
    name: 'xterm-256color',
    cols: cols || 80,
    rows: rows || 24,
    cwd: dir,
    env: {
      ...process.env,
      ...iso.env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      TERM_PROGRAM: 'Terminus',
      TERMINUS_TAB_ID: id,
      PATH: `${BIN}:${process.env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin'}`,
    },
  });
  const rec = {
    id, p, owner, buf: '', title: '', spinner: false, fg: false, proc: '',
    lastOut: 0, burst: 0, st: 'idle', workSince: 0, cwd: dir, armed: 0, armedBytes: 0, workBytes: 0, lastIO: Date.now(), stopping: false, cName: '', cId: '',
    kubeFile: iso.kubeFile, dockerDir: iso.dockerDir, kube: '',
  };
  ptys.set(id, rec);

  p.onData((d) => {
    rec.lastIO = Date.now();
    rec.buf += d;
    if (rec.buf.length > 400000) rec.buf = rec.buf.slice(-300000);
    ssh.data(rec, d);
    scan(rec, d);
    send(rec.owner, 'pty:data', id, d);
  });
  p.onExit(() => {
    features.cleanup(rec);
    if (!ptys.has(id)) return;
    ptys.delete(id); changes.forget(id);
    send(rec.owner, 'pty:exit', id);
  });
  return rec;
}

// Look at output for signals that Claude is working / finished.
function scan(rec, d) {
  // 1. window-title signal (Claude Code shows a braille spinner while working, ✳ when idle)
  const re = /\x1b\][02];([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
  let m, last = null;
  while ((m = re.exec(d))) last = m[1];
  if (last !== null) {
    const prev = rec.title;
    rec.title = last;
    ssh.title(rec, last);
    if (process.env.TERMINUS_DEBUG) console.log('D TITLE', JSON.stringify(last));
    if (BRAILLE.test(last)) { rec.spinner = true; setState(rec, 'working'); }
    else if (rec.spinner && BRAILLE.test(prev || '')) setState(rec, 'done');
  }
  // 2. a bell while Claude is in the foreground = it wants attention / finished
  const stripped = d.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
  if (process.env.TERMINUS_DEBUG && stripped.includes('\x07')) console.log('D BEL fg=', rec.fg);
  if (rec.fg && stripped.includes('\x07')) setState(rec, 'done');
  // 3. Claude prints "✻ Churned for 3s" the moment a turn ends — exact, and works for short replies
  if (rec.fg && !rec.spinner && DONE_RE.test(stripped)) { rec.armed = 0; setState(rec, 'done'); return; }
  // 4. output heuristic: working starts when output follows a submitted prompt (or a sustained burst), ends on silence
  if (rec.fg && !rec.spinner) {
    const now = Date.now();
    if (now - rec.lastOut > 2500) rec.burst = now;
    rec.lastOut = now;
    if (rec.st === 'working') rec.workBytes += d.length;
    else if (rec.armed && now - rec.armed < 30000) {
      rec.armedBytes += d.length;
      if (rec.armedBytes > 300) { rec.armed = 0; rec.workBytes = rec.armedBytes; setState(rec, 'working'); }
    } else if (now - rec.burst > 1500) { rec.workBytes = 0; setState(rec, 'working'); }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const rec of ptys.values()) {
    let name = '';
    try { name = rec.p.process || ''; } catch {}
    const wasFg = rec.fg;
    const prevAgent = rec.agent;
    const ag = agentOf(name);
    rec.agent = ag ? ag.kind : ''; if (ag) rec.agentBin = ag.bin;
    rec.fg = !!ag || /claude/i.test(name) || /claude/i.test(rec.title) || BRAILLE.test(rec.title) || /^[✳✻✽✶]/.test(rec.title);
    if (name !== rec.proc || prevAgent !== rec.agent) { rec.proc = name; sendInfo(rec); }
    if (wasFg && !rec.fg) {
      if (rec.st === 'working') setState(rec, 'done');
      rec.spinner = false;
    }
    ssh.tick(rec, now);
    autoStopCheck(rec, now);
    if (rec.fg && !rec.spinner && rec.st === 'working' && now - rec.lastOut > 2500) {
      setState(rec, rec.workBytes > 600 || now - rec.workSince >= 3000 ? 'done' : 'idle');
    }
  }
}, 500);

// other coding agents, recognised by the name of the foreground process
function agentOf(name) {
  if (/^(cursor-agent|agent)$/i.test(name)) return { kind: 'cursor', bin: name.toLowerCase() };
  let custom = '';
  try { custom = path.basename(String((features.getSettings().resume || {}).agCmd || '').trim().split(/\s+/)[0] || ''); } catch {}
  if (/^(agy|antigravity|antigravity-cli)$/i.test(name) || (custom && name === custom)) return { kind: 'ag', bin: name };
  return null;
}
function sendInfo(rec) {
  send(rec.owner, 'tab:info', { agent: rec.agent || '', agentBin: rec.agentBin || '', id: rec.id, proc: rec.proc, cwd: rec.cwd, claude: rec.fg, kube: rec.kube, cName: rec.cName, cId: rec.cId, cFlags: rec.cFlags });
}

// ---------------------------------------------------------------- Claude session names
// Claude Code keeps ~/.claude/sessions/<pid>.json (session id + name, updated by /rename) for each running session.
const CLAUDE_DIR = path.join(HOME, '.claude');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const titleCache = new Map(); // transcript path -> {size, title}
function transcriptTitle(cwd, id) {
  try {
    const f = path.join(CLAUDE_DIR, 'projects', String(cwd).replace(/[^a-zA-Z0-9]/g, '-'), id + '.jsonl');
    const st = fs.statSync(f), c = titleCache.get(f);
    if (c && c.size === st.size) return c.title;
    const fd = fs.openSync(f, 'r'), n = Math.min(st.size, 300000), b = Buffer.alloc(n);
    fs.readSync(fd, b, 0, n, st.size - n); fs.closeSync(fd);
    const t = b.toString('utf8'); let title = '', m;
    const re = /"(customTitle|aiTitle)":"((?:[^"\\]|\\.)*)"/g;
    while ((m = re.exec(t))) { try { title = JSON.parse('"' + m[2] + '"') || title; } catch {} }
    titleCache.set(f, { size: st.size, title });
    return title;
  } catch { return ''; }
}
// Permission flags Claude was started with, so a resumed session comes back the same way. Only these exact forms are ever kept.
const flagsFrom = (args) => {
  const a = String(args || '');
  if (/(^|\s)--dangerously-skip-permissions(\s|$)/.test(a)) return '--dangerously-skip-permissions';
  const m = /(^|\s)--permission-mode[ =](acceptEdits|plan|bypassPermissions|default|auto|dontAsk)(\s|$)/.exec(a);
  return m ? '--permission-mode ' + m[2] : '';
};
function refreshClaudeNames() {
  const live = [...ptys.values()].filter((r) => r.fg);
  if (!live.length) { for (const r of ptys.values()) if (r.cId || r.cName) { /* keep last known so it survives Claude exiting */ } return; }
  execFile('/bin/ps', ['-A', '-o', 'pid=,ppid='], { maxBuffer: 4e6 }, (err, out) => {
    if (err || !out) return;
    const parent = new Map();
    for (const l of out.split('\n')) { const [a, b] = l.trim().split(/\s+/).map(Number); if (a) parent.set(a, b); }
    let files = [];
    try { files = fs.readdirSync(path.join(CLAUDE_DIR, 'sessions')).filter((f) => /^\d+\.json$/.test(f)); } catch { return; }
    const shellOf = new Map(live.map((r) => [r.p.pid, r]));
    const best = new Map(); // shell rec -> session json
    for (const f of files) {
      const pid = parseInt(f, 10);
      if (!parent.has(pid)) continue; // process is gone: stale file
      let a = pid, rec = null;
      for (let i = 0; i < 12 && a > 1 && !rec; i++) { a = parent.get(a); rec = shellOf.get(a); }
      if (!rec) continue;
      let j; try { j = JSON.parse(fs.readFileSync(path.join(CLAUDE_DIR, 'sessions', f), 'utf8')); } catch { continue; }
      if (!UUID.test(j.sessionId || '')) continue;
      const cur = best.get(rec);
      if (!cur || (+j.startedAt || 0) > (+cur.startedAt || 0)) best.set(rec, { ...j, _pid: pid });
    }
    for (const [rec, j] of best) {
      if (rec.cPid !== j._pid) {
        rec.cPid = j._pid;
        execFile('/bin/ps', ['-p', String(j._pid), '-o', 'args='], (e, o) => { const f = e ? '' : flagsFrom(o); if (f !== rec.cFlags) { rec.cFlags = f; sendInfo(rec); scheduleSave(); } });
      }
      const name = String(j.name || '').trim() || transcriptTitle(j.cwd || rec.cwd, j.sessionId);
      if (name !== rec.cName || j.sessionId !== rec.cId) { rec.cName = name.slice(0, 120); rec.cId = j.sessionId; sendInfo(rec); scheduleSave(); }
    }
  });
}
setInterval(refreshClaudeNames, 2000);

// ---------------------------------------------------------------- auto-stop idle Claude sessions
// Sends Ctrl+C to Claude (never closes the terminal, never touches a Claude that is working).
function stopClaude(rec, minutes) {
  rec.stopping = true;
  let n = 0;
  const hit = () => {
    if (!ptys.has(rec.id) || !rec.fg || n >= 3) return;
    n++; try { rec.p.write('\x03'); } catch {}
    setTimeout(hit, 700);
  };
  hit();
  setTimeout(() => {
    rec.stopping = false;
    const ok = !rec.fg;
    if (!ok) rec.lastIO = Date.now(); // did not exit: try again after another full idle period
    if (ptys.has(rec.id)) send(rec.owner, 'tab:autostop', { id: rec.id, ok, minutes });
  }, 3500);
}
function autoStopCheck(rec, now) {
  const ak = features.getSettings().autoKill;
  if (!ak || !ak.enabled || !(ak.minutes > 0) || !rec.fg || rec.stopping || rec.st === 'working') return;
  if (now - rec.lastIO > ak.minutes * 60000) stopClaude(rec, ak.minutes);
}

// cwd of each shell, so tabs get a useful name and survive restarts
setInterval(() => {
  for (const rec of ptys.values()) {
    if (rec.kubeFile) { const c = features.kubeContext(rec.kubeFile); if (c !== rec.kube) { rec.kube = c; sendInfo(rec); } }
    execFile('/usr/sbin/lsof', ['-a', '-d', 'cwd', '-Fn', '-p', String(rec.p.pid)], (err, out) => {
      if (err || !out) return;
      const line = out.split('\n').find((l) => l.startsWith('n'));
      if (line && line.slice(1) !== rec.cwd) { rec.cwd = line.slice(1); changes.note(rec.id, rec.cwd); sendInfo(rec); scheduleSave(); }
    });
  }
}, 3000);

// ---------------------------------------------------------------- hook socket
try { fs.unlinkSync(SOCK); } catch {}
const server = net.createServer((c) => {
  let b = '';
  c.on('data', (d) => {
    b += d;
    let i;
    while ((i = b.indexOf('\n')) >= 0) {
      const line = b.slice(0, i); b = b.slice(i + 1);
      try {
        const msg = JSON.parse(line);
        const rec = ptys.get(msg.tab);
        if (rec && ['done', 'working', 'idle', 'attention'].includes(msg.event)) {
          if (msg.event === 'working') rec.spinner = true; // hook-driven: trust it
          setState(rec, msg.event);
        }
      } catch {}
    }
  });
  c.on('error', () => {});
});
server.on('error', () => {});
server.listen(SOCK);

// ---------------------------------------------------------------- windows
function createWindow(payload = {}) {
  const at = payload.at && Number.isFinite(payload.at.x) && Number.isFinite(payload.at.y) ? { x: Math.round(payload.at.x - 160), y: Math.round(payload.at.y - 24) } : {};
  const w = new BrowserWindow({
    ...at, width: 1440, height: 900, minWidth: 720, minHeight: 440,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 16, y: 15 },
    backgroundColor: '#0c0d11',
    title: 'Terminus',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, webviewTag: true },
  });
  wins.set(w.id, w);
  pending.set(w.id, payload);
  w.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  w.on('focus', () => w.webContents.send('win:focus', true));
  w.on('blur', () => w.webContents.send('win:focus', false));
  w.on('closed', () => {
    wins.delete(w.id); ready.delete(w.id); pending.delete(w.id); badges.delete(w.id);
    for (const rec of [...ptys.values()]) if (rec.owner === w.id) { ptys.delete(rec.id); features.cleanup(rec); try { rec.p.kill(); } catch {} }
    if (!quitting) { savedStates.delete(w.id); scheduleSave(); }
    updateBadge();
  });
  return w;
}

function winFromEvent(e) { return BrowserWindow.fromWebContents(e.sender); }

ipcMain.handle('init', (e) => {
  const w = winFromEvent(e);
  const p = pending.get(w.id) || {};
  pending.delete(w.id);
  if (p.adopt) for (const t of p.adopt.tabs) { const r = ptys.get(t.id); if (r) t.buf = r.buf; }
  ready.add(w.id);
  return { winId: w.id, restore: p.restore || null, adopt: p.adopt || null, home: HOME };
});

ipcMain.handle('pty:create', (e, o) => {
  const w = winFromEvent(e);
  const rec = createPty({ ...o, owner: w.id });
  changes.note(rec.id, rec.cwd);
  if (o && o.ssh) ssh.restore(rec, o.ssh);
  return rec.p.pid;
});
ipcMain.on('pty:write', (e, id, d) => {
  const r = ptys.get(id);
  if (!r) return;
  r.p.write(d);
  r.lastIO = Date.now();
  // Enter pressed while Claude is in the foreground = a prompt was just submitted
  if (r.fg && d === '\r') { r.armed = Date.now(); r.armedBytes = 0; }
});
ipcMain.on('pty:resize', (e, id, c, r) => { try { ptys.get(id)?.p.resize(Math.max(2, c), Math.max(1, r)); } catch {} });
ipcMain.on('pty:kill', (e, id) => { const r = ptys.get(id); if (r) { ptys.delete(id); changes.forget(id); features.cleanup(r); try { r.p.kill(); } catch {} } });
ipcMain.on('open-url', (e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
ipcMain.on('clip:write', (e, t) => clipboard.writeText(t));
ipcMain.handle('clip:read', () => clipboard.readText());

ipcMain.handle('win:list', (e) => {
  const me = winFromEvent(e).id;
  return [...wins.values()].filter((w) => w.id !== me).map((w) => ({ id: w.id, title: `Window ${w.id}` }));
});
ipcMain.handle('win:empty', (e) => {
  const w = winFromEvent(e);
  if (wins.size > 1) { setImmediate(() => w.close()); return false; }
  return true; // last window: keep it, spawn a fresh tab
});
ipcMain.on('ws:open', (e, ws) => { if (ws && Array.isArray(ws.groups)) createWindow({ restore: ws }); });
ipcMain.on('win:close', (e) => winFromEvent(e)?.close());

// Move tabs (their live ptys) to another window, or a brand new one.
ipcMain.handle('move:tabs', (e, { target, group, tabs, at }) => {
  const metas = tabs.filter((t) => t.kind === 'browser' || ptys.has(t.id));
  const own = (t, o) => { const r = ptys.get(t.id); if (r) r.owner = o; };
  if (target === 'new') {
    metas.forEach((t) => own(t, -1));
    const nw = createWindow({ adopt: { group, tabs: metas }, at });
    metas.forEach((t) => own(t, nw.id));
    return nw.id;
  }
  const tw = wins.get(target);
  if (!tw) return false;
  for (const t of metas) { const r = ptys.get(t.id); if (r) t.buf = r.buf; own(t, target); }
  send(target, 'adopt', { group, tabs: metas });
  tw.show(); tw.focus();
  return target;
});

ipcMain.handle('ctx', (e, items) => new Promise((resolve) => {
  const conv = (list) => list.map((i) => i.type === 'separator' ? { type: 'separator' }
    : { label: i.label, enabled: i.enabled !== false, type: i.checked != null ? 'checkbox' : 'normal', checked: !!i.checked,
        submenu: i.submenu ? conv(i.submenu) : undefined, click: i.submenu ? undefined : () => resolve(i.id) });
  Menu.buildFromTemplate(conv(items)).popup({ window: winFromEvent(e), callback: () => setTimeout(() => resolve(null), 50) });
}));

ipcMain.on('notify', (e, { title, body, tab }) => {
  if (!Notification.isSupported()) return;
  const w = winFromEvent(e);
  const n = new Notification({ title, body, silent: false });
  n.on('click', () => { if (w && !w.isDestroyed()) { w.show(); w.focus(); w.webContents.send('cmd', 'focus-tab', tab); } });
  n.show();
});
// ---- per-terminal variables (values never leave the main process except into the terminal's own environment)
app.on('will-quit', () => { vault.sweep(); webctl.stop(); logins.killAll(); });
ipcMain.handle('vault:list', (e, vid) => ({ keys: vault.keys(vid) }));
ipcMain.handle('vault:set', (e, { vid, key, value }) => vault.set(vid, key, value));
ipcMain.handle('vault:del', (e, { vid, key }) => { remoteput.dropSecret(vid, key); return vault.del(vid, key); });
ipcMain.handle('vault:path', (e, { vid, key }) => vault.fileFor(vid, key));
ipcMain.handle('vault:drop', (e, vid) => { remoteput.dropAll(vid); vault.dropAll(vid); return true; });
ipcMain.on('pty:touch', (e, id) => { const r = ptys.get(id); if (r) r.lastIO = Date.now(); }); // selecting a tab counts as using it
ipcMain.on('badge', (e, n) => { badges.set(winFromEvent(e).id, n); updateBadge(); });
function updateBadge() {
  let t = 0; for (const v of badges.values()) t += v;
  app.dock?.setBadge(t ? String(t) : '');
}

// ---------------------------------------------------------------- persistence
let saveTimer = null;
function scheduleSave() { clearTimeout(saveTimer); saveTimer = setTimeout(writeState, 600); }
function writeState() {
  if (quitting) return;
  const windows = [...savedStates.values()].map((s) => ({
    ...s,
    groups: s.groups.map((g) => ({ ...g, tabs: g.tabs.map((t) => { const r = ptys.get(t.id); return { ...t, cwd: r?.cwd, claudeId: r?.cId || t.claudeId || '', claudeName: r?.cName || t.claudeName || '', claudeFlags: r && r.cFlags !== undefined ? r.cFlags : (t.claudeFlags || ''), ssh: (r && ssh.saved(r)) || undefined }; }) })),
  }));
  try { fs.writeFileSync(STATE_FILE, JSON.stringify({ windows }, null, 1)); } catch {}
}
ipcMain.on('state:save', (e, s) => { savedStates.set(winFromEvent(e).id, s); scheduleSave(); });

ipcMain.handle('sessions:list', () => history.list());
ipcMain.on('sessions:open', (e, id) => { const ws = history.get(id); if (ws) ws.forEach((w) => createWindow({ restore: w })); });
ipcMain.on('sessions:delete', (e, id) => history.remove(id));

// ---------------------------------------------------------------- dragging tabs between / out of windows (Chrome style)
const inRect = (p, b) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
// Decide from the REAL cursor position (the browser's drop coordinates are unreliable outside the window):
// over another Terminus window -> merge into it; outside every window (or dragged well below the strip) -> new window.
ipcMain.handle('drag:where', (e, o = {}) => {
  const src = winFromEvent(e);
  const pt = process.env.TERMINUS_DATA && o.pt ? o.pt : screen.getCursorScreenPoint(); // pt override: tests only
  for (const w of BrowserWindow.getAllWindows()) {
    if (!wins.has(w.id) || w.id === src.id || w.isDestroyed() || !w.isVisible() || w.isMinimized()) continue;
    if (inRect(pt, w.getBounds())) return { kind: 'merge', win: w.id };
  }
  if (!inRect(pt, src.getBounds())) return { kind: 'new', x: pt.x, y: pt.y };
  const c = src.getContentBounds();
  if (o.tearY && pt.y > c.y + o.tearY) return { kind: 'new', x: pt.x, y: pt.y };
  return { kind: 'none' };
});
let ghost = null, ghostTimer = null;
function ghostOff() {
  clearInterval(ghostTimer); ghostTimer = null;
  if (ghost && !ghost.isDestroyed()) ghost.destroy();
  ghost = null;
}
ipcMain.on('drag:ghost', (e, g) => {
  if (!g) return ghostOff();
  if (ghost) return;
  const esc = (x) => String(x).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const color = /^#[0-9a-f]{3,8}$/i.test(g.color) ? g.color : '#8b7cff';
  ghost = new BrowserWindow({ width: 210, height: 40, frame: false, transparent: true, focusable: false, hasShadow: true, resizable: false, skipTaskbar: true, alwaysOnTop: true, show: false });
  ghost.setIgnoreMouseEvents(true);
  ghost.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="margin:6px;font:600 13px -apple-system,system-ui;color:#e9ebf2;background:#1d212b;border:1px solid #3a4152;border-radius:11px;padding:0 14px;height:26px;display:flex;align-items:center;gap:9px;overflow:hidden;white-space:nowrap"><span style="width:9px;height:9px;border-radius:50%;background:${color};flex:none"></span>${esc(String(g.label || '').slice(0, 24))}</body>`));
  const follow = () => { if (ghost && !ghost.isDestroyed()) { const p = screen.getCursorScreenPoint(); ghost.setPosition(p.x + 12, p.y + 10); } };
  ghost.once('ready-to-show', () => { follow(); ghost.showInactive(); });
  ghostTimer = setInterval(follow, 16);
});

// ---------------------------------------------------------------- menu
function cmd(name, arg) {
  const w = BrowserWindow.getFocusedWindow();
  if (w) w.webContents.send('cmd', name, arg);
}
function mergeAll() {
  const target = BrowserWindow.getFocusedWindow() || [...wins.values()][0];
  if (!target) return;
  for (const w of wins.values()) if (w.id !== target.id) w.webContents.send('cmd', 'send-all-to', target.id);
}

function buildMenu() {
  const I = (label, accelerator, fn) => ({ label, accelerator, click: fn });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Terminus', submenu: [
      { role: 'about', label: 'About Terminus' }, { type: 'separator' },
      I('Settings…', 'CmdOrCtrl+,', () => cmd('settings')), { type: 'separator' },
      { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }, { role: 'quit' },
    ] },
    { label: 'Shell', submenu: [
      I('New Tab', 'CmdOrCtrl+T', () => cmd('new-tab')),
      I('New Window', 'CmdOrCtrl+N', () => createWindow()),
      I('New Group', 'CmdOrCtrl+Shift+G', () => cmd('new-group')),
      I('New Browser Tab', 'CmdOrCtrl+Shift+B', () => cmd('new-browser')),
      I('Forward a Port…', 'CmdOrCtrl+Shift+P', () => cmd('forward')),
      { type: 'separator' },
      I('Workspaces…', 'CmdOrCtrl+Shift+O', () => cmd('workspaces')),
      I('Previous Sessions…', null, () => cmd('settings', 'sessions')),
      I('Check for Updates…', null, () => cmd('settings', 'updates')),
      I('Save Window as Workspace…', 'CmdOrCtrl+Shift+S', () => cmd('ws-save')),
      { type: 'separator' },
      I('Split Side by Side', 'CmdOrCtrl+D', () => cmd('split', 'h')),
      I('Split Top / Bottom', 'CmdOrCtrl+Shift+D', () => cmd('split', 'v')),
      I('Unsplit Pane', 'CmdOrCtrl+Shift+U', () => cmd('unsplit')),
      { type: 'separator' },
      I('Rename Tab', 'CmdOrCtrl+R', () => cmd('rename-tab')),
      I('Close Tab', 'CmdOrCtrl+W', () => cmd('close-tab')),
    ] },
    { label: 'Edit', submenu: [
      { role: 'cut' },
      I('Copy', 'CmdOrCtrl+C', () => cmd('copy')),
      I('Paste', 'CmdOrCtrl+V', () => cmd('paste')),
      { role: 'selectAll' },
      I('Clear Buffer', 'CmdOrCtrl+Shift+K', () => cmd('clear')),
      { type: 'separator' },
      I('Command Palette…', 'CmdOrCtrl+K', () => cmd('palette')),
    ] },
    { label: 'View', submenu: [
      I('Toggle Tab List', 'CmdOrCtrl+B', () => cmd('toggle-side')),
      I('Bigger Text', 'CmdOrCtrl+=', () => cmd('font', 1)),
      I('Smaller Text', 'CmdOrCtrl+-', () => cmd('font', -1)),
      I('Actual Size', 'CmdOrCtrl+0', () => cmd('font', 0)),
      { type: 'separator' },
      I('Next Tab', 'CmdOrCtrl+Alt+Down', () => cmd('next-tab', 1)),
      I('Previous Tab', 'CmdOrCtrl+Alt+Up', () => cmd('next-tab', -1)),
      I('Next Group', 'CmdOrCtrl+Alt+Right', () => cmd('next-group', 1)),
      I('Previous Group', 'CmdOrCtrl+Alt+Left', () => cmd('next-group', -1)),
      I('Jump to Finished Tab', 'CmdOrCtrl+J', () => cmd('jump-done')),
      { type: 'separator' },
      { role: 'togglefullscreen' }, { role: 'toggleDevTools' },
    ] },
    { label: 'Window', submenu: [
      I('Merge All Windows', null, mergeAll),
      { role: 'minimize' }, { role: 'zoom' },
      { type: 'separator' },
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => I(`Group ${n}`, `CmdOrCtrl+${n}`, () => cmd('select-group', n - 1))),
    ] },
  ]));
}

// ---------------------------------------------------------------- boot
const updater = require('./updater')({ DATA, getSettings: () => features.getSettings() });
app.whenReady().then(async () => {
  buildMenu();
  updater.start();
  webctl.start();
  let saved = { windows: [] }, savedAt = Date.now();
  try { saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); savedAt = fs.statSync(STATE_FILE).mtimeMs; } catch {}
  const list = (saved.windows || []).filter((s) => s.groups && s.groups.some((g) => g.tabs.length));
  let resume = list.length > 0;
  if (resume && !process.env.TERMINUS_SHOT && features.getSettings().askResume !== false) {
    const tabsN = list.reduce((n, w) => n + w.groups.reduce((m, g) => m + g.tabs.length, 0), 0);
    const forced = process.env.TERMINUS_DATA && process.env.TERMINUS_DIALOG; // test-only: answer "<button>,<checkbox>" without a real dialog
    const r = forced ? { response: +forced.split(',')[0], checkboxChecked: forced.split(',')[1] === '1' } : await dialog.showMessageBox({
      icon: APP_ICON, type: 'question', buttons: ['Resume', 'Start Fresh'], defaultId: 0, cancelId: 1,
      message: 'Resume your previous session?',
      detail: `${list.length} window${list.length > 1 ? 's' : ''} · ${tabsN} tab${tabsN > 1 ? 's' : ''}, with their groups and folders.\n\nIf you start fresh, the old session is kept under Settings → Sessions → Previous sessions, so you can open it later.`,
      checkboxLabel: 'Always resume without asking', checkboxChecked: false,
    });
    resume = r.response === 0;
    if (r.checkboxChecked && resume) features.patchSettings({ askResume: false });
  }
  if (!resume && list.length) history.archive(list, savedAt); // keep it, never discard
  if (resume) list.forEach((s) => createWindow({ restore: s })); else createWindow();

  // dev hook: render, poke, screenshot, quit (used to check the UI headlessly)
  if (process.env.TERMINUS_SHOT) { try { require('./shot')(wins, ptys, setState); } catch {} }
});
app.on('activate', () => { if (!wins.size) createWindow(); });
app.on('before-quit', () => { quitting = true; ghostOff(); features.shutdown(); for (const r of ptys.values()) features.cleanup(r); });
app.on('window-all-closed', () => { app.quit(); });
