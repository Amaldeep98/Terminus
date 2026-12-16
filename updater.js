// Terminus · updates. Looks at the project's public GitHub Releases, tells the window when a newer version exists, and only downloads
// it when the user presses "Update now". Safety rules:
//  - the repository is fixed in code; nothing the server (or a page) says can point it somewhere else
//  - HTTPS only, and every redirect hop must stay on GitHub's own download hosts
//  - the zip must match the SHA-256 published beside it, must pass codesign verification, and must have the expected app layout
//  - nothing is sent about you or your machine (no ids, no account, just an anonymous GET)
//  - the old app is only replaced once the new one is fully extracted, and is put back if the swap fails
const { app, ipcMain, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path'), https = require('https'), crypto = require('crypto');
const { spawn, execFile } = require('child_process');

const REPO = 'Amaldeep98/Terminus';
const ASSET = 'Terminus-arm64.zip';
const HOSTS = new Set(['api.github.com', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const MAX_BYTES = 600 * 1024 * 1024;
const CHECK_EVERY = 6 * 3600 * 1000;

const parse = (v) => { const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v || '').trim()); return m ? [+m[1], +m[2], +m[3]] : null; };
const newer = (a, b) => { const x = parse(a), y = parse(b); if (!x || !y) return false; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

module.exports = ({ DATA, getSettings }) => {
  const test = !!process.env.TERMINUS_DATA; // test-only overrides below work only with an isolated data dir
  const current = (test && process.env.TERMINUS_FAKE_VERSION) || app.getVersion();
  const exe = app.getPath('exe');
  const bm = /^(.*\/Terminus\.app)\/Contents\/MacOS\/[^/]+$/.exec(exe);
  const bundle = (test && process.env.TERMINUS_UPDATE_TARGET) || (bm && bm[1]) || '';
  const UPD = path.join(DATA, 'updates');
  let st = { state: bundle ? 'idle' : 'dev', current, latest: '', progress: 0, error: '', checkedAt: 0, bundle: !!bundle };
  let snooze = 0, timer = null, busy = false, asset = null;

  const publish = () => { for (const w of BrowserWindow.getAllWindows()) { try { w.webContents.send('update:state', { ...st, snoozed: Date.now() < snooze }); } catch {} } };
  const set = (p) => { st = { ...st, ...p }; publish(); };

  // GET with manual redirects; returns the final response stream
  function get(url, hops = 0) {
    return new Promise((resolve, reject) => {
      let u; try { u = new URL(url); } catch { return reject(new Error('bad url')); }
      if (u.protocol !== 'https:' || !HOSTS.has(u.hostname)) return reject(new Error('blocked host ' + u.hostname));
      const req = https.get(u, { headers: { 'User-Agent': 'Terminus-Updater', Accept: 'application/vnd.github+json, application/octet-stream' }, timeout: 20000 }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          if (hops >= 5) return reject(new Error('too many redirects'));
          return resolve(get(new URL(res.headers.location, u).toString(), hops + 1));
        }
        if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
        resolve(res);
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
    });
  }
  const text = async (url, limit = 2e6) => { const res = await get(url); let n = 0; const b = []; for await (const c of res) { n += c.length; if (n > limit) { res.destroy(); throw new Error('response too large'); } b.push(c); } return Buffer.concat(b).toString('utf8'); };

  async function check(manual) {
    if (busy || st.state === 'downloading') return st;
    set({ state: 'checking', error: '' });
    try {
      const rel = JSON.parse(await text(`https://api.github.com/repos/${REPO}/releases/latest`));
      const tag = String(rel.tag_name || '');
      const a = (rel.assets || []).find((x) => x.name === ASSET), s = (rel.assets || []).find((x) => x.name === ASSET + '.sha256');
      if (newer(tag, current) && a && s && process.arch === 'arm64') {
        asset = { url: a.browser_download_url, sha: s.browser_download_url, size: a.size, version: tag.replace(/^v/, '') };
        set({ state: bundle ? 'available' : 'dev', latest: asset.version, checkedAt: Date.now() });
        if (manual) snooze = 0;
      } else { asset = null; set({ state: bundle ? 'uptodate' : 'dev', latest: tag.replace(/^v/, ''), checkedAt: Date.now() }); }
    } catch (e) { set({ state: bundle ? 'error' : 'dev', error: String(e.message || e).slice(0, 160), checkedAt: Date.now() }); }
    return st;
  }

  const run = (cmd, args) => new Promise((res, rej) => execFile(cmd, args, { timeout: 120000 }, (e, so, se) => (e ? rej(new Error(String(se || e.message).slice(0, 200))) : res(so))));

  async function install() {
    if (!asset || !bundle || busy) return { error: 'No update to install' };
    busy = true;
    try {
      fs.mkdirSync(UPD, { recursive: true, mode: 0o700 });
      for (const n of fs.readdirSync(UPD)) fs.rmSync(path.join(UPD, n), { recursive: true, force: true }); // only ever our own folder
      const want = (await text(asset.sha)).trim().split(/\s+/)[0].toLowerCase();
      if (!/^[0-9a-f]{64}$/.test(want)) throw new Error('bad checksum file');
      const zip = path.join(UPD, ASSET), h = crypto.createHash('sha256');
      set({ state: 'downloading', progress: 0, error: '' });
      const res = await get(asset.url);
      const total = +res.headers['content-length'] || asset.size || 0;
      if (total > MAX_BYTES) throw new Error('download too large');
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(zip, { mode: 0o600 }); let n = 0, last = 0;
        res.on('data', (c) => { n += c.length; if (n > MAX_BYTES) return res.destroy(new Error('download too large')); h.update(c); const p = total ? Math.floor((n / total) * 100) : 0; if (p !== last) { last = p; set({ progress: p }); } });
        res.on('error', reject); out.on('error', reject); out.on('finish', resolve); res.pipe(out);
      });
      if (h.digest('hex') !== want) throw new Error('checksum mismatch, update discarded');
      const dir = path.join(UPD, 'new');
      fs.mkdirSync(dir, { mode: 0o700 });
      await run('/usr/bin/ditto', ['-x', '-k', zip, dir]);
      const next = path.join(dir, 'Terminus.app');
      if (!fs.existsSync(path.join(next, 'Contents', 'Info.plist')) || !fs.existsSync(path.join(next, 'Contents', 'Resources', 'app', 'main.js'))) throw new Error('unexpected archive layout');
      await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', next]);
      const ver = JSON.parse(fs.readFileSync(path.join(next, 'Contents', 'Resources', 'app', 'package.json'), 'utf8')).version;
      if (!newer(ver, current)) throw new Error('downloaded app is not newer');
      fs.rmSync(zip, { force: true });
      // swap after this process exits; put the old app back if anything fails
      const sh = path.join(UPD, 'apply.sh');
      fs.writeFileSync(sh, `#!/bin/sh
PID="$1"; NEW="$2"; OLD="$3"
case "$OLD" in */Terminus.app) ;; *) exit 1 ;; esac
case "$NEW" in */updates/new/Terminus.app) ;; *) exit 1 ;; esac
i=0; while kill -0 "$PID" 2>/dev/null && [ $i -lt 200 ]; do sleep 0.3; i=$((i+1)); done
BAK="$OLD.previous"
if mv "$OLD" "$BAK"; then
  if mv "$NEW" "$OLD"; then xattr -cr "$OLD" 2>/dev/null; rm -rf "$BAK"; else mv "$BAK" "$OLD"; fi
fi
[ -z "$TERMINUS_NO_RELAUNCH" ] && open "$OLD"
`, { mode: 0o700 });
      set({ state: 'ready', latest: ver, progress: 100 });
      const env = { ...process.env }; if (test) env.TERMINUS_NO_RELAUNCH = '1';
      spawn('/bin/sh', [sh, String(process.pid), next, bundle], { detached: true, stdio: 'ignore', env }).unref();
      setTimeout(() => app.quit(), 400);
      setTimeout(() => app.exit(0), 6000);
      return { ok: true };
    } catch (e) {
      busy = false; set({ state: 'available', error: String(e.message || e).slice(0, 160), progress: 0 });
      return { error: st.error };
    }
  }

  ipcMain.handle('update:state', () => ({ ...st, snoozed: Date.now() < snooze }));
  ipcMain.handle('update:check', () => check(true));
  ipcMain.handle('update:install', () => install());
  ipcMain.on('update:later', () => { snooze = Date.now() + CHECK_EVERY; publish(); });

  return {
    start() {
      const auto = () => getSettings().autoUpdate !== false;
      setTimeout(() => { if (auto()) check(false); }, test ? 3000 : 20000);
      timer = setInterval(() => { if (auto() && Date.now() >= snooze) check(false); }, CHECK_EVERY);
    },
    stop() { if (timer) clearInterval(timer); },
    state: () => st,
  };
};
