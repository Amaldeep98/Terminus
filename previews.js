'use strict';
// Terminus · Preview: pictures a coding agent wants the user to see (screenshots, charts, generated images).
// The agent runs `terminus-browser preview <file>` (or the terminus_preview tool); the picture comes here over the private socket,
// is checked (real PNG / JPEG / GIF / WebP bytes, at most 10 MB) and stored per terminal under the data folder (mode 0600).
// The window shows them from the Preview button of that terminal's row. Nothing is sent anywhere else.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ClipboardItem } = require('electron');

module.exports = ({ ipcMain, BrowserWindow, clipboard, nativeImage, DATA, ptys }) => {
  const DIR = path.join(DATA, 'previews');
  const INDEX = path.join(DIR, 'index.json');
  const MAX = 10 * 1024 * 1024, KEEP = 40, DAYS = 14;
  const okTab = (t) => typeof t === 'string' && /^[\w-]{1,64}$/.test(t);
  const okId = (i) => typeof i === 'string' && /^[0-9]{10,15}-[a-f0-9]{6}$/.test(i);
  let index = {}; // tab -> [{ id, name, ext, size, ts }]  (newest first)
  try { const j = JSON.parse(fs.readFileSync(INDEX, 'utf8')); if (j && typeof j === 'object') for (const [k, v] of Object.entries(j)) if (okTab(k) && Array.isArray(v)) index[k] = v.filter((x) => x && okId(x.id) && /^(png|jpg|gif|webp)$/.test(x.ext)); } catch {}
  let timer = null;
  const persist = () => { clearTimeout(timer); timer = setTimeout(() => { try { fs.mkdirSync(DIR, { recursive: true, mode: 0o700 }); fs.writeFileSync(INDEX, JSON.stringify(index), { mode: 0o600 }); } catch {} }, 400); };
  const fileOf = (tab, it) => path.join(DIR, tab, it.id + '.' + it.ext);
  const rm = (tab, it) => { try { fs.rmSync(fileOf(tab, it), { force: true }); } catch {} };
  // old pictures go away on their own
  for (const [tab, list] of Object.entries(index)) {
    index[tab] = list.filter((it) => { if (Date.now() - it.ts > DAYS * 86400000 || !fs.existsSync(fileOf(tab, it))) { rm(tab, it); return false; } return true; });
    if (!index[tab].length) delete index[tab];
  }
  persist();

  function kind(b) { // by the real bytes, never by the file name
    if (b.length > 12 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'png';
    if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
    if (b.length > 6 && /^GIF8[79]a$/.test(b.toString('latin1', 0, 6))) return 'gif';
    if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
    return '';
  }

  // which terminal gets it: the one the agent runs in (local), else the one in front (servers: the request carries no terminal id)
  const pending = new Map();
  ipcMain.on('preview:routed', (e, req, tab) => { const r = pending.get(req); if (r) { pending.delete(req); r(okTab(tab) ? tab : ''); } });
  async function resolve(from) {
    if (okTab(from) && ptys.has(from)) return from;
    const w = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
    if (!w) return '';
    return new Promise((res) => { const req = crypto.randomBytes(6).toString('hex'); pending.set(req, res); w.webContents.send('preview:route', req); setTimeout(() => { if (pending.delete(req)) res(''); }, 2500); });
  }

  async function add(from, buf, name, caption) {
    if (!Buffer.isBuffer(buf) || !buf.length) throw new Error('That file is empty.');
    if (buf.length > MAX) throw new Error('The picture is larger than 10 MB.');
    const ext = kind(buf); if (!ext) throw new Error('Only PNG, JPEG, GIF and WebP pictures can be previewed.');
    const tab = await resolve(from); if (!tab) throw new Error('No terminal is open to show it in.');
    const id = Date.now() + '-' + crypto.randomBytes(3).toString('hex');
    fs.mkdirSync(path.join(DIR, tab), { recursive: true, mode: 0o700 });
    const it = { id, ext, size: buf.length, ts: Date.now(), name: String(name || 'image').replace(/[^\w .()+-]/g, '_').slice(0, 60), caption: String(caption || '').replace(/[\x00-\x1f]/g, ' ').slice(0, 200) };
    fs.writeFileSync(fileOf(tab, it), buf, { mode: 0o600 });
    const list = (index[tab] = index[tab] || []); list.unshift(it);
    for (const old of list.splice(KEEP)) rm(tab, old);
    persist();
    for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('preview:new', tab, it);
    return it;
  }

  const get = (tab, id) => { if (!okTab(tab) || !okId(id)) return null; const it = (index[tab] || []).find((x) => x.id === id); return it ? { it, file: fileOf(tab, it) } : null; };
  ipcMain.handle('preview:list', (e, tab) => (okTab(tab) ? index[tab] || [] : []));
  ipcMain.handle('preview:counts', () => Object.fromEntries(Object.entries(index).map(([k, v]) => [k, v.length])));
  ipcMain.handle('preview:read', (e, tab, id) => {
    const g = get(tab, id); if (!g) return null;
    try { return `data:image/${g.it.ext === 'jpg' ? 'jpeg' : g.it.ext};base64,` + fs.readFileSync(g.file).toString('base64'); } catch { return null; }
  });
  ipcMain.handle('preview:path', (e, tab, id) => { const g = get(tab, id); return g && fs.existsSync(g.file) ? g.file : null; });
  ipcMain.handle('preview:del', (e, tab, id) => {
    const g = get(tab, id); if (!g) return false;
    rm(tab, g.it); index[tab] = index[tab].filter((x) => x.id !== id); if (!index[tab].length) delete index[tab]; persist(); return true;
  });
  ipcMain.handle('preview:copy', async (e, tab, id) => {
    const g = get(tab, id); if (!g) return false;
    try { const img = nativeImage.createFromPath(g.file); if (img.isEmpty()) return false; await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]); return true; } catch { return false; }
  });
  // the clipboard picture (only when there is no text on the clipboard), for pasting into a terminal
  ipcMain.handle('clip:image', async () => {
    try {
      if (await clipboard.readText()) return null;
      for (const item of await clipboard.read()) {
        const type = item.types.find((t) => /^image\/(png|jpeg|gif|webp)$/.test(t)); if (!type) continue;
        const buf = Buffer.from(await (await item.getType(type)).arrayBuffer());
        if (buf.length && buf.length <= MAX * 2) return { b64: buf.toString('base64'), ext: type === 'image/jpeg' ? 'jpg' : type.slice(6) };
      }
    } catch {}
    return null;
  });
  // a picture pasted from the clipboard into a terminal on this Mac: kept as a file so its path can be typed for the agent
  const PASTED = path.join(DATA, 'pasted');
  try { for (const f of fs.readdirSync(PASTED)) { const p = path.join(PASTED, f); if (Date.now() - fs.statSync(p).mtimeMs > 2 * 86400000) fs.rmSync(p, { force: true }); } } catch {}
  ipcMain.handle('paste:save', (e, { name, b64 }) => {
    try {
      const buf = Buffer.from(String(b64 || ''), 'base64'); if (!buf.length || buf.length > 25 * 1024 * 1024) return null;
      fs.mkdirSync(PASTED, { recursive: true, mode: 0o700 });
      const f = path.join(PASTED, Date.now() + '-' + String(name || 'file').replace(/^.*[\/\\]/, '').replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 60));
      fs.writeFileSync(f, buf, { mode: 0o600 }); return f;
    } catch { return null; }
  });
  // a terminal was closed for good
  const forgetTab = (tab) => { if (!okTab(tab) || !index[tab]) return; for (const it of index[tab]) rm(tab, it); delete index[tab]; try { fs.rmdirSync(path.join(DIR, tab)); } catch {} persist(); };
  ipcMain.on('preview:forget', (e, tab) => forgetTab(tab));
  return { add, get, forgetTab, kind };
};
