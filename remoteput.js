'use strict';
// Puts things on the server a terminal is logged in to, over that terminal's own ssh login (see remotefs.js):
//  - pictures and files pasted or dropped into the terminal, so Claude on the server can read them (~/.terminus-remote/pasted)
//  - a terminal's secrets, as one-off files (mode 600) in ~/.terminus-remote/secrets, so the name + path you copy works there too
// Nothing is run from page-supplied text: names are cleaned here and contents travel as base64 on stdin.
const crypto = require('crypto');

module.exports = function remoteput({ ipcMain, ptys, ssh, remotefs, vault, previews }) {
  const okTab = (t) => typeof t === 'string' && /^[\w-]{1,64}$/.test(t);
  const clean = (n) => String(n || 'file').replace(/^.*[\/\\]/, '').replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(0, 60) || 'file';
  const b64 = (buf) => buf.toString('base64').replace(/(.{76})/g, '$1\n');
  const MAXF = 25 * 1024 * 1024;
  const secretFiles = new Map(); // "vid\0key" -> { tab, path }

  const DEC = 'if base64 -d </dev/null >/dev/null 2>&1; then D="base64 -d"; else D="base64 -D"; fi';
  async function put(rec, dirName, fname, buf, keepDays) {
    const tag = 'TERMINUS_' + crypto.randomBytes(8).toString('hex');
    const r = await remotefs.run(rec, remotefs.script('umask 077', `d="$HOME/.terminus-remote/${dirName}"`,
      'mkdir -p "$d" && chmod 700 "$HOME/.terminus-remote" "$d" || { echo "ERR cannot create the folder on the server"; exit 2; }',
      `find "$d" -type f -mtime +${keepDays} -exec rm -f {} + 2>/dev/null`, DEC,
      `f="$d/${fname}"`, `$D > "$f" <<'${tag}'`, b64(buf), tag,
      '[ -s "$f" ] || { echo "ERR could not write the file"; exit 2; }', 'echo "PATH $f"'), 40 * 1024 * 1024);
    if (r.error) return { ok: false, error: r.error };
    const s = r.out.toString(), err = /^ERR (.*)$/m.exec(s); if (err) return { ok: false, error: err[1] };
    const m = /^PATH (\/.+)$/m.exec(s); return m ? { ok: true, path: m[1] } : { ok: false, error: 'The upload did not finish.' };
  }
  const recOf = (id) => { const r = okTab(id) ? ptys.get(id) : null; return r && ssh.conn(r) ? r : null; };
  const stamp = () => Date.now() + '-' + crypto.randomBytes(2).toString('hex');

  // a picture or file from the window (pasted or dropped)
  ipcMain.handle('remote:upload', async (e, { id, name, b64: data }) => {
    const rec = recOf(id); if (!rec) return { ok: false, error: 'This terminal is not logged in to a server.' };
    let buf; try { buf = Buffer.from(String(data || ''), 'base64'); } catch { return { ok: false, error: 'bad data' }; }
    if (!buf.length) return { ok: false, error: 'That is empty.' };
    if (buf.length > MAXF) return { ok: false, error: 'Larger than 25 MB.' };
    return put(rec, 'pasted', stamp() + '-' + clean(name), buf, 2);
  });
  // a stored preview picture, to use in the chat of a server terminal
  ipcMain.handle('preview:toRemote', async (e, { id, tab, pid }) => {
    const rec = recOf(id), g = previews.get(tab, pid); if (!rec || !g) return { ok: false, error: 'Not available.' };
    let buf; try { buf = require('fs').readFileSync(g.file); } catch { return { ok: false, error: 'The picture is gone.' }; }
    return put(rec, 'pasted', stamp() + '-' + clean(g.it.name).replace(/\.[A-Za-z0-9]+$/, '') + '.' + g.it.ext, buf, 2);
  });

  // a secret as a one-off file on the server; the value is read here, never sent to the window
  async function secret(id, vid, key) {
    const rec = recOf(id); if (!rec) return null;
    const val = vault.valueOf(vid, key); if (val == null) return null;
    await dropSecret(vid, key);
    const r = await put(rec, 'secrets', clean(key) + '-' + crypto.randomBytes(6).toString('hex'), Buffer.from(val, 'utf8'), 1);
    if (!r.ok) return { error: r.error };
    secretFiles.set(vid + '\0' + key, { tab: id, path: r.path });
    return { path: r.path, host: ssh.conn(rec).host };
  }
  async function dropSecret(vid, key) {
    const k = vid + '\0' + key, f = secretFiles.get(k); if (!f) return; secretFiles.delete(k);
    const rec = recOf(f.tab); if (rec && /^\/[\w ./@+-]+$/.test(f.path)) { try { await remotefs.run(rec, remotefs.script(`rm -f '${f.path}'`)); } catch {} }
  }
  ipcMain.handle('vault:remotePath', (e, { id, vid, key }) => secret(id, vid, key));
  return { dropSecret, dropAll: (vid) => Promise.all([...secretFiles.keys()].filter((k) => k.startsWith(vid + '\0')).map((k) => dropSecret(vid, k.slice(vid.length + 1)))) };
};
