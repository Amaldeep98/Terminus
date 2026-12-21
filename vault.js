// Terminus · per-terminal secrets. Values live in memory only (never written to disk, no Keychain) and never go back to the window.
// When you copy a key, Terminus writes the value to a one-off file in the temp folder (mode 0600, name = KEY + random suffix) and
// copies the key name plus that path, so Claude can read the file inside a command without the value ever appearing in the chat.
// Those files are removed on key delete, tab close, quit, and at the next launch.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');

module.exports = () => {
  const UID = process.getuid ? process.getuid() : 'u';
  const SECDIR = path.join(os.tmpdir(), 'terminus-' + UID);
  const OLDDIR = path.join(os.tmpdir(), 'terminus-secrets-' + UID); // earlier name: emptied once so nothing is left behind
  const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
  const db = {}; // vid -> { KEY: value }, memory only
  const files = new Map(); // "vid\0key" -> path of this run's temp file

  const okId = (v) => typeof v === 'string' && /^[0-9a-zA-Z-]{8,64}$/.test(v);
  const keys = (vid) => (okId(vid) && db[vid] ? Object.keys(db[vid]).sort() : []);
  const fk = (vid, key) => vid + '\0' + key;

  function ensureDir() { fs.mkdirSync(SECDIR, { recursive: true, mode: 0o700 }); try { fs.chmodSync(SECDIR, 0o700); } catch {} }
  function unlink(p) { try { fs.unlinkSync(p); } catch {} }
  // delete every leftover file (only plain files directly inside our own folder)
  function sweep() {
    files.clear();
    for (const d of [SECDIR, OLDDIR]) {
      try { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); try { if (fs.lstatSync(p).isFile()) fs.unlinkSync(p); } catch {} } } catch {}
    }
  }
  sweep(); // anything left from an earlier run goes away at launch

  function forget(vid, key) { const k = fk(vid, key), p = files.get(k); if (p) { unlink(p); files.delete(k); } }

  return {
    keys, sweep,
    valueOf: (vid, key) => (okId(vid) && db[vid] && KEY_RE.test(key || '') && typeof db[vid][key] === 'string' ? db[vid][key] : null), // for main-process code only; never returned to a window
    set(vid, key, value) {
      if (!okId(vid)) return { error: 'bad terminal id' };
      if (!KEY_RE.test(key || '')) return { error: 'Name must be letters, digits and _ and not start with a digit' };
      if (typeof value !== 'string' || !value.length || value.length > 20000) return { error: 'Enter a value' };
      forget(vid, key);
      (db[vid] = db[vid] || {})[key] = value;
      return { keys: keys(vid) };
    },
    del(vid, key) { if (okId(vid) && db[vid]) { forget(vid, key); delete db[vid][key]; if (!Object.keys(db[vid]).length) delete db[vid]; } return { keys: keys(vid) }; },
    dropAll(vid) { if (okId(vid) && db[vid]) { for (const k of Object.keys(db[vid])) forget(vid, k); delete db[vid]; } },
    // path of this run's one-off file for a key (created on first use, never the same name twice)
    fileFor(vid, key) {
      if (!okId(vid) || !db[vid] || !db[vid][key] || !KEY_RE.test(key)) return null;
      const k = fk(vid, key), have = files.get(k);
      if (have && fs.existsSync(have)) return have;
      const value = db[vid][key];
      ensureDir();
      const p = path.join(SECDIR, `${key}-${crypto.randomBytes(6).toString('hex')}`);
      fs.writeFileSync(p, value, { mode: 0o600, flag: 'wx' });
      files.set(k, p);
      return p;
    },
  };
};
