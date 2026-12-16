// Terminus · main-process features: settings, per-terminal kube/docker isolation,
// port forwarding, file listing + hold-Space preview window, browser-tab guard rails.
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn, execFileSync } = require('child_process');
const { pathToFileURL } = require('url');

const { execFile } = require('child_process');

module.exports = function setup({ changes, ipcMain, BrowserWindow, shell, app, wins, ready, DATA, HOME, ptyPids }) {
  const EXTRA_PATH = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
  const envPath = () => EXTRA_PATH + ':' + (process.env.PATH || '');
  const broadcast = (ch, ...a) => { for (const [id, w] of wins) if (ready.has(id) && !w.isDestroyed()) w.webContents.send(ch, ...a); };

  // ------------------------------------------------------------ settings
  const SETTINGS_FILE = path.join(DATA, 'settings.json');
  let settings = {};
  try { settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch {}
  const getSettings = () => settings;
  const patchSettings = (p) => { settings = { ...settings, ...p }; try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 1)); } catch {} broadcast('settings:changed', settings); };
  const feat = (k) => !(settings.features && settings.features[k] === false);
  ipcMain.handle('settings:get', () => settings);
  ipcMain.on('settings:set', (e, s) => {
    settings = s;
    try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 1)); } catch {}
    broadcast('settings:changed', s);
  });

  // ------------------------------------------------------------ per-terminal contexts
  // Each terminal gets private copies of the kube + docker config, so switching context
  // in one terminal never changes another.
  const KUBE_DIR = path.join(DATA, 'kube');
  const DOCKER_DIR = path.join(DATA, 'docker');
  for (const d of [KUBE_DIR, DOCKER_DIR]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} fs.mkdirSync(d, { recursive: true, mode: 0o700 }); }

  function prepKube(id, ctx) {
    try {
      let text = '';
      try {
        text = execFileSync('kubectl', ['config', 'view', '--flatten', '--raw'],
          { env: { ...process.env, PATH: envPath() }, timeout: 4000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      } catch {}
      if (!text) {
        const src = (process.env.KUBECONFIG || '').split(':')[0] || path.join(HOME, '.kube', 'config');
        if (fs.existsSync(src)) text = fs.readFileSync(src, 'utf8');
      }
      if (!text) return null;
      if (ctx && /^[A-Za-z0-9._:@\/\-]+$/.test(ctx) && text.includes('name: ' + ctx)) {
        text = /^current-context:/m.test(text) ? text.replace(/^current-context:.*$/m, 'current-context: ' + ctx) : text + '\ncurrent-context: ' + ctx + '\n';
      }
      const dest = path.join(KUBE_DIR, id + '.yaml');
      fs.writeFileSync(dest, text, { mode: 0o600 });
      return dest;
    } catch { return null; }
  }
  function prepDocker(id) {
    try {
      const src = path.join(HOME, '.docker');
      if (!fs.existsSync(src)) return null;
      const dest = path.join(DOCKER_DIR, id);
      fs.mkdirSync(dest, { recursive: true, mode: 0o700 });
      for (const f of fs.readdirSync(src)) {
        const s = path.join(src, f);
        if (f === 'config.json' || f === 'contexts') fs.cpSync(s, path.join(dest, f), { recursive: true });
        else if (f === 'cli-plugins' || f === 'buildx') fs.symlinkSync(s, path.join(dest, f));
      }
      return dest;
    } catch { return null; }
  }
  function prepEnv(id, kubeCtx) {
    const env = {}; let kubeFile = null, dockerDir = null;
    if (feat('kube') && (kubeFile = prepKube(id, kubeCtx))) env.KUBECONFIG = kubeFile;
    if (feat('docker') && (dockerDir = prepDocker(id))) env.DOCKER_CONFIG = dockerDir;
    return { env, kubeFile, dockerDir };
  }
  function cleanup(rec) {
    try { if (rec.kubeFile) fs.rmSync(rec.kubeFile, { force: true }); } catch {}
    try { if (rec.dockerDir) fs.rmSync(rec.dockerDir, { recursive: true, force: true }); } catch {}
  }
  function kubeContext(file) {
    try {
      const m = /^current-context:\s*(.*)$/m.exec(fs.readFileSync(file, 'utf8'));
      return m ? m[1].replace(/^["']|["']$/g, '').trim() : '';
    } catch { return ''; }
  }

  // ------------------------------------------------------------ port forwarding
  const FWD_FILE = path.join(DATA, 'forwards.json');
  let defs = [];
  try { defs = JSON.parse(fs.readFileSync(FWD_FILE, 'utf8')); } catch {}
  const live = new Map();
  const saveDefs = () => { try { fs.writeFileSync(FWD_FILE, JSON.stringify(defs, null, 1)); } catch {} };
  const fwdList = () => defs.map((d) => ({ ...d, status: live.get(d.id)?.status || 'stopped', msg: live.get(d.id)?.msg || '' }));
  const publish = () => broadcast('fwd:list', fwdList());
  const HOSTRE = /^[A-Za-z0-9._:\-\[\]@]+$/;
  const port = (v) => { const n = +v; return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : 0; };

  function validate(d) {
    if (!['tcp', 'ssh', 'kubectl'].includes(d.kind)) return 'Unknown type';
    if (!port(d.lport)) return 'Local port must be 1–65535';
    if (!port(d.rport)) return 'Remote port must be 1–65535';
    if (d.kind === 'tcp' && !(d.rhost && HOSTRE.test(d.rhost))) return 'Enter a valid target host';
    if (d.kind === 'ssh') {
      if (!(d.target && HOSTRE.test(d.target)) || d.target.startsWith('-')) return 'Enter the SSH host (user@host or an ssh-config name)';
      if (d.rhost && !HOSTRE.test(d.rhost)) return 'Invalid remote host';
    }
    if (d.kind === 'kubectl') {
      if (!/^[A-Za-z0-9._\/\-]+$/.test(d.resource || '') || d.resource.startsWith('-')) return 'Resource like svc/grafana or pod/name';
      if (d.ns && !/^[A-Za-z0-9.\-]+$/.test(d.ns)) return 'Invalid namespace';
      if (d.context && !/^[A-Za-z0-9._:@\/\-]+$/.test(d.context)) return 'Invalid context';
    }
    return '';
  }

  function stopFwd(id) { const l = live.get(id); if (l) { live.delete(id); try { l.stop(); } catch {} } }
  function startFwd(d) {
    stopFwd(d.id);
    const l = { status: 'starting', msg: '', stop() {} };
    live.set(d.id, l);
    const fail = (m) => { if (live.get(d.id) === l) { l.status = 'error'; l.msg = m; publish(); } };
    const ok = () => { if (live.get(d.id) === l && l.status === 'starting') { l.status = 'running'; l.msg = ''; publish(); } };
    if (d.kind === 'tcp') {
      const socks = new Set();
      const srv = net.createServer((c) => {
        const t = net.connect(+d.rport, d.rhost);
        socks.add(c); socks.add(t);
        const end = () => { c.destroy(); t.destroy(); socks.delete(c); socks.delete(t); };
        c.on('error', end); t.on('error', end); c.on('close', end); t.on('close', end);
        c.pipe(t); t.pipe(c);
      });
      srv.on('error', (e) => fail(e.code === 'EADDRINUSE' ? `Port ${d.lport} is already in use` : e.message));
      srv.listen(+d.lport, '127.0.0.1', ok);
      l.stop = () => { srv.close(); socks.forEach((s) => s.destroy()); };
    } else {
      let cmd, args;
      if (d.kind === 'ssh') {
        cmd = 'ssh';
        args = ['-N', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30',
          '-L', `127.0.0.1:${d.lport}:${d.rhost || 'localhost'}:${d.rport}`, d.target];
      } else {
        cmd = 'kubectl';
        args = ['port-forward', d.resource, `${d.lport}:${d.rport}`];
        if (d.ns) args.push('-n', d.ns);
        if (d.context) args.push('--context', d.context);
      }
      const p = spawn(cmd, args, { env: { ...process.env, PATH: envPath() }, stdio: ['ignore', 'pipe', 'pipe'] });
      let err = '';
      const take = (b) => { err = (err + b).slice(-500); if (d.kind === 'kubectl' && /Forwarding from/.test(err)) ok(); };
      p.stdout.on('data', take); p.stderr.on('data', take);
      p.on('error', (e) => fail(e.code === 'ENOENT' ? `${cmd} not found on PATH` : e.message));
      p.on('exit', (code) => fail(err.trim().split('\n').pop() || `${cmd} exited (${code})`));
      l.stop = () => p.kill('SIGTERM');
      if (d.kind === 'ssh') setTimeout(ok, 1800);
    }
    publish();
  }

  ipcMain.handle('fwd:list', () => fwdList());
  ipcMain.handle('fwd:save', (e, d) => {
    const err = validate(d);
    if (err) return { error: err };
    const clean = { id: d.id || Math.random().toString(36).slice(2, 10), kind: d.kind, label: String(d.label || '').slice(0, 60),
      lport: +d.lport, rport: +d.rport, rhost: d.rhost || '', target: d.target || '', resource: d.resource || '', ns: d.ns || '', context: d.context || '' };
    const i = defs.findIndex((x) => x.id === clean.id);
    if (i >= 0) defs[i] = clean; else defs.push(clean);
    saveDefs();
    startFwd(clean);
    return { ok: true, id: clean.id };
  });
  ipcMain.on('fwd:start', (e, id) => { const d = defs.find((x) => x.id === id); if (d) startFwd(d); });
  ipcMain.on('fwd:stop', (e, id) => { stopFwd(id); publish(); });
  ipcMain.on('fwd:remove', (e, id) => { stopFwd(id); defs = defs.filter((x) => x.id !== id); saveDefs(); publish(); });


  // ------------------------------------------------------------ listening-port detection
  // Finds servers your terminals started (npm run dev, artisan serve, …) by walking each
  // listening process up to the shell that launched it.
  let detected = [], detectKey = '', polling = false;
  function poll() {
    if (polling || !feat('autoports') || !ready.size) return;
    polling = true;
    const done = () => { polling = false; };
    execFile('/usr/sbin/lsof', ['-iTCP', '-sTCP:LISTEN', '-n', '-P', '-F', 'pcn'], { timeout: 4000 }, (err, out) => {
      if (!out) return done();
      const procs = []; let cur = null;
      for (const line of out.split('\n')) {
        const k = line[0], v = line.slice(1);
        if (k === 'p') { cur = { pid: +v, cmd: '', ports: [] }; procs.push(cur); }
        else if (k === 'c' && cur) cur.cmd = v;
        else if (k === 'n' && cur) { const m = /^(.*):(\d+)$/.exec(v); if (m) cur.ports.push({ addr: m[1], port: +m[2] }); }
      }
      execFile('/bin/ps', ['-A', '-o', 'pid=,ppid='], { timeout: 4000 }, (e2, ps) => {
        const parent = new Map();
        for (const l of (ps || '').split('\n')) { const [a, b] = l.trim().split(/\s+/).map(Number); if (a) parent.set(a, b); }
        const shells = new Map(ptyPids());
        const all = !!(settings.features && settings.features.portsAll === true);
        const list = [], seen = new Set();
        for (const p of procs) {
          let tab = null, ours = false, x = p.pid;
          for (let i = 0; i < 40 && x > 1; i++) { if (x === process.pid) { ours = true; break; } if (shells.has(x)) { tab = shells.get(x); break; } x = parent.get(x); }
          if (ours || (!tab && !all)) continue;
          for (const pt of p.ports) { const key = p.pid + ':' + pt.port; if (seen.has(key)) continue; seen.add(key); list.push({ port: pt.port, addr: pt.addr, pid: p.pid, proc: p.cmd, tab }); }
        }
        list.sort((a, b) => a.port - b.port);
        const k = JSON.stringify(list);
        if (k !== detectKey) { detectKey = k; detected = list; broadcast('ports:detected', list); }
        done();
      });
    });
  }
  setInterval(poll, 3000);
  ipcMain.handle('ports:detected', () => detected);
  ipcMain.on('ports:kill', (e, pid) => { if (detected.some((d) => d.pid === +pid)) { try { process.kill(+pid, 'SIGTERM'); } catch {} } });

  // ------------------------------------------------------------ files + hold-Space preview
  ipcMain.handle('fs:list', async (e, dir, hidden) => {
    dir = path.resolve(dir || HOME);
    try {
      const names = await fs.promises.readdir(dir, { withFileTypes: true });
      const entries = [];
      for (const d of names.slice(0, 3000)) {
        if (!hidden && d.name.startsWith('.')) continue;
        let isDir = d.isDirectory();
        if (d.isSymbolicLink()) { try { isDir = fs.statSync(path.join(dir, d.name)).isDirectory(); } catch {} }
        entries.push({ name: d.name, dir: isDir });
      }
      entries.sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }));
      return { dir, parent: path.dirname(dir), entries };
    } catch (err) { return { dir, parent: path.dirname(dir), entries: [], error: err.code === 'EACCES' ? 'No permission to read this folder' : err.message }; }
  });
  ipcMain.on('fs:reveal', (e, p) => shell.showItemInFolder(String(p)));
  ipcMain.on('fs:open', (e, p) => shell.openPath(String(p)));

  const IMG = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif']);
  const VID = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
  const AUD = new Set(['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac']);
  let pw = null, pwReady = false, pwPath = null, wantShow = false, parentWin = null;

  async function readPreview(p) {
    if (p && typeof p === 'object') return changes.preview(p); // a diff request from the Edited list
    try {
      const st = await fs.promises.stat(p);
      const meta = { name: path.basename(p) || p, path: p, size: st.size, mtime: st.mtimeMs };
      if (st.isDirectory()) {
        const ents = (await fs.promises.readdir(p, { withFileTypes: true })).slice(0, 300)
          .map((d) => ({ name: d.name, dir: d.isDirectory() })).sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
        return { kind: 'dir', ...meta, entries: ents };
      }
      const ext = path.extname(p).slice(1).toLowerCase();
      const url = pathToFileURL(p).href;
      if (IMG.has(ext)) return { kind: 'image', url, ...meta };
      if (ext === 'pdf') return { kind: 'pdf', url, ...meta };
      if (VID.has(ext)) return { kind: 'video', url, ...meta };
      if (AUD.has(ext)) return { kind: 'audio', url, ...meta };
      const fd = await fs.promises.open(p, 'r');
      const buf = Buffer.alloc(Math.min(st.size, 262144));
      await fd.read(buf, 0, buf.length, 0); await fd.close();
      if (buf.includes(0)) {
        const hex = []; for (let i = 0; i < Math.min(buf.length, 512); i += 16) {
          const row = buf.subarray(i, i + 16);
          hex.push(i.toString(16).padStart(6, '0') + '  ' + [...row].map((b) => b.toString(16).padStart(2, '0')).join(' ').padEnd(47) + '  ' + [...row].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join(''));
        }
        return { kind: 'binary', hex: hex.join('\n'), ...meta };
      }
      let text = buf.toString('utf8');
      if (ext === 'json' && st.size <= buf.length) { try { text = JSON.stringify(JSON.parse(text), null, 2); } catch {} }
      return { kind: 'text', text, truncated: st.size > buf.length, ext, ...meta };
    } catch (err) { return { kind: 'error', name: path.basename(p), path: p, error: err.message }; }
  }

  function placePreview() {
    if (!pw || pw.isDestroyed()) return;
    const b = (parentWin && !parentWin.isDestroyed() ? parentWin : BrowserWindow.getFocusedWindow() || [...wins.values()][0]).getBounds();
    const w = Math.min(880, b.width - 60), h = Math.min(640, b.height - 60);
    pw.setBounds({ x: Math.round(b.x + (b.width - w) / 2), y: Math.round(b.y + (b.height - h) / 2), width: w, height: h });
  }
  function showPreview() {
    if (!wantShow || !pw || pw.isDestroyed()) return;
    placePreview();
    pw.setAlwaysOnTop(true, 'floating');
    pw.showInactive();
  }
  ipcMain.handle('preview:show', (e, p) => {
    parentWin = BrowserWindow.fromWebContents(e.sender);
    pwPath = p && typeof p === 'object' ? { tab: String(p.tab), root: String(p.root), rel: String(p.rel) } : String(p); wantShow = true;
    if (!pw || pw.isDestroyed()) {
      pwReady = false;
      pw = new BrowserWindow({
        width: 860, height: 620, show: false, frame: false, transparent: true, hasShadow: true, focusable: false,
        resizable: false, movable: false, skipTaskbar: true, backgroundColor: '#00000000',
        webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
      });
      pw.loadFile(path.join(__dirname, 'renderer', 'preview.html'));
      pw.webContents.once('did-finish-load', () => { pwReady = true; showPreview(); });
      pw.on('closed', () => { pw = null; pwReady = false; });
    } else if (pwReady) {
      pw.webContents.send('preview:update');
      showPreview();
    }
  });
  ipcMain.on('preview:hide', () => { wantShow = false; if (pw && !pw.isDestroyed()) pw.hide(); });
  ipcMain.handle('preview:data', () => (pwPath ? readPreview(pwPath) : null));

  // ------------------------------------------------------------ browser tabs (webview)
  const locks = new Map(); // webContents id -> pinned origin
  const originOf = (u) => { try { return new URL(u).origin; } catch { return ''; } };
  const external = (u) => { if (/^https?:\/\//i.test(u)) shell.openExternal(u); };
  ipcMain.on('web:lock', (e, wcId, origin) => { if (origin) locks.set(wcId, origin); else locks.delete(wcId); });
  app.on('web-contents-created', (_e, c) => {
    c.on('will-attach-webview', (ev, prefs, params) => {
      delete prefs.preload; delete prefs.preloadURL;
      prefs.nodeIntegration = false; prefs.contextIsolation = true; prefs.sandbox = true;
      if (!/^(https?:\/\/|about:blank)/i.test(params.src || '')) ev.preventDefault();
    });
    if (c.getType() === 'webview') {
      c.on('will-navigate', (ev, url) => { const o = locks.get(c.id); if (o && originOf(url) !== o) { ev.preventDefault(); external(url); } });
      c.setWindowOpenHandler(({ url }) => {
        const o = locks.get(c.id);
        if (o && originOf(url) !== o) external(url); else if (/^https?:\/\//i.test(url)) c.loadURL(url);
        return { action: 'deny' };
      });
      c.on('destroyed', () => locks.delete(c.id));
    }
  });


  // ------------------------------------------------------------ Claude Code hooks (exact detection)
  // Only ever runs when the user presses Install in Settings. Merges into settings.json, never replaces it.
  const CLAUDE_SETTINGS = process.env.TERMINUS_CLAUDE_SETTINGS || path.join(HOME, '.claude', 'settings.json');
  const HOOKS = { UserPromptSubmit: 'working', Stop: 'done', Notification: 'attention' };
  const hookCmd = (arg) => `"${path.join(DATA, 'bin', 'terminus-notify')}" ${arg}`;
  const ours = (h) => /(terminus|itermsz)-notify/.test((h && h.command) || '');
  function readClaude() {
    try { const t = fs.readFileSync(CLAUDE_SETTINGS, 'utf8'); return { ok: true, json: t.trim() ? JSON.parse(t) : {} }; }
    catch (e) { return e.code === 'ENOENT' ? { ok: true, json: {} } : { ok: false, error: 'Could not read ' + CLAUDE_SETTINGS + ': ' + e.message }; }
  }
  ipcMain.handle('claude:hooks-status', () => {
    const r = readClaude();
    if (!r.ok) return { error: r.error };
    const h = (r.json && r.json.hooks) || {};
    const installed = Object.keys(HOOKS).every((k) => (h[k] || []).some((g) => (g.hooks || []).some(ours)));
    return { installed, path: CLAUDE_SETTINGS };
  });
  ipcMain.handle('claude:hooks-install', (e, remove) => {
    const r = readClaude();
    if (!r.ok) return { error: r.error };
    const j = r.json;
    if (!j || typeof j !== 'object' || Array.isArray(j)) return { error: 'settings.json is not a JSON object — left untouched.' };
    j.hooks = j.hooks && typeof j.hooks === 'object' && !Array.isArray(j.hooks) ? j.hooks : {};
    for (const [ev, arg] of Object.entries(HOOKS)) {
      let arr = Array.isArray(j.hooks[ev]) ? j.hooks[ev] : [];
      arr = arr.map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !ours(h)) })).filter((g) => g.hooks.length);
      if (!remove) arr.push({ hooks: [{ type: 'command', command: hookCmd(arg) }] });
      if (arr.length) j.hooks[ev] = arr; else delete j.hooks[ev];
    }
    if (!Object.keys(j.hooks).length) delete j.hooks;
    const backup = CLAUDE_SETTINGS + '.terminus-backup';
    try {
      fs.mkdirSync(path.dirname(CLAUDE_SETTINGS), { recursive: true });
      if (fs.existsSync(CLAUDE_SETTINGS) && !fs.existsSync(backup)) fs.copyFileSync(CLAUDE_SETTINGS, backup);
      fs.writeFileSync(CLAUDE_SETTINGS + '.tmp', JSON.stringify(j, null, 2) + '\n');
      fs.renameSync(CLAUDE_SETTINGS + '.tmp', CLAUDE_SETTINGS);
    } catch (err) { return { error: err.message }; }
    return { ok: true, installed: !remove, backup };
  });

  function shutdown() { for (const id of [...live.keys()]) stopFwd(id); }
  return { feat, getSettings, patchSettings, prepEnv, cleanup, kubeContext, shutdown };
};
