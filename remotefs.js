'use strict';
// Files on the server a terminal is logged in to: list a folder, read a file, save a file.
//
// This runs a separate, non-interactive `ssh` with the same options as the terminal's own connection (same host, port, key,
// jump host) and shares one background connection between calls, so it is quick. It never asks for a password: it needs
// key-based login. The remote commands are built here from validated pieces and sent as a script on stdin, so nothing the
// page sends is ever run as a command.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LIST_MAX = 3000;
const READ_MAX = 1024 * 1024; // bigger files open read-only (first megabyte)
const WRITE_MAX = 2 * 1024 * 1024;
const IMG_MAX = 6 * 1024 * 1024;
const IMG = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon' };

module.exports = function remotefs({ ipcMain, ptys, ssh }) {
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  const CM = '/tmp/terminus-cm-' + uid; // short path: a unix socket path has a small length limit
  try { fs.mkdirSync(CM, { mode: 0o700 }); } catch {}
  const cmOk = () => { try { const st = fs.statSync(CM); return st.isDirectory() && st.uid === uid && (st.mode & 0o077) === 0; } catch { return false; } };

  const okPath = (p) => typeof p === 'string' && p.length > 0 && p.length < 1000 && /^[~\/]/.test(p) && !/[\x00-\x1f\x7f]/.test(p);

  function run(rec, scriptText, maxBuffer) {
    return new Promise((resolve) => {
      const c = ssh.conn(rec);
      if (!c) return resolve({ error: 'This terminal is not logged in to a server right now.' });
      const own = c.args.filter((t) => !/^-[tTvxXYAMNfqCg]+$/.test(t)); // options that would change how our own call behaves
      const args = ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'LogLevel=ERROR'];
      if (cmOk()) args.push('-o', 'ControlMaster=auto', '-o', 'ControlPath=' + CM + '/%C', '-o', 'ControlPersist=120');
      args.push(...own, 'sh -s');
      const child = execFile('/usr/bin/ssh', args, { encoding: 'buffer', maxBuffer: maxBuffer || 8e6, timeout: 25000 }, (err, out, errOut) => {
        const e = String(errOut || '').trim();
        if (err && err.code === 255) return resolve({ error: friendly(e) });
        if (err && !out.length) return resolve({ error: friendly(e) || 'Could not reach the server.' });
        resolve({ out, code: err ? err.code : 0, err: e });
      });
      child.stdin.on('error', () => {});
      child.stdin.end(scriptText); // the script is read by `sh -s` on the server
    });
  }
  const friendly = (e) => {
    if (/permission denied|publickey|authentication/i.test(e)) return 'Terminus reads remote files in the background, which needs key-based login (an ssh key or ssh-agent). Password-only logins cannot be browsed here.';
    return e.split('\n').slice(-2).join(' ').slice(0, 300) || 'Could not reach the server.';
  };
  const text = (b) => b.toString('utf8');
  const script = (...lines) => lines.join('\n') + '\n';

  async function list(rec, dir) {
    if (!okPath(dir)) return { error: 'Not a valid folder.' };
    const r = await run(rec, script(`d=${ssh.dirExpr(dir)}`, 'cd "$d" 2>/dev/null || { echo "ERR cannot open that folder"; exit 2; }', 'pwd', `LC_ALL=C ls -1ApL 2>/dev/null | head -${LIST_MAX}`));
    if (r.error) return { error: r.error };
    const lines = text(r.out).split('\n');
    if (/^ERR /.test(lines[0])) return { error: lines[0].slice(4) };
    const abs = lines[0] || '/';
    const entries = lines.slice(1).filter(Boolean).map((n) => (n.endsWith('/') ? { name: n.slice(0, -1), dir: true } : { name: n, dir: false }));
    entries.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
    return { dir: abs, parent: path.posix.dirname(abs), entries, more: entries.length >= LIST_MAX };
  }

  async function read(rec, p) {
    if (!okPath(p)) return { kind: 'error', error: 'Not a valid file.' };
    const ext = (p.split('.').pop() || '').toLowerCase();
    const name = p.split('/').pop();
    if (IMG[ext]) {
      const r = await run(rec, script(`f=${ssh.dirExpr(p)}`, '[ -f "$f" ] || { echo "ERR not a regular file"; exit 2; }', 'echo "$(wc -c < "$f")"', `head -c ${IMG_MAX} "$f" | base64 | tr -d '\\n'`), IMG_MAX * 2);
      if (r.error) return { kind: 'error', name, error: r.error };
      const s = text(r.out), nl = s.indexOf('\n');
      if (/^ERR /.test(s)) return { kind: 'error', name, error: s.slice(4).trim() };
      const size = parseInt(s.slice(0, nl), 10) || 0;
      if (size > IMG_MAX) return { kind: 'error', name, error: 'This image is too large to show here.' };
      return { kind: 'image', name, size, url: `data:${IMG[ext]};base64,${s.slice(nl + 1).trim()}` };
    }
    const r = await run(rec, script(`f=${ssh.dirExpr(p)}`, '[ -f "$f" ] || { echo "ERR not a regular file"; exit 2; }', 'echo "$(wc -c < "$f")"', `head -c ${READ_MAX} "$f"`), READ_MAX + 4096);
    if (r.error) return { kind: 'error', name, error: r.error };
    const nl = r.out.indexOf(10);
    const head = r.out.slice(0, Math.max(nl, 0)).toString('utf8');
    if (/^ERR /.test(head)) return { kind: 'error', name, error: head.slice(4).trim() };
    const size = parseInt(head, 10) || 0, body = r.out.slice(nl + 1);
    if (body.includes(0)) return { kind: 'binary', name, size };
    let s; try { s = new TextDecoder('utf-8', { fatal: true }).decode(body); } catch { return { kind: 'binary', name, size }; }
    return { kind: 'text', name, size, text: s, truncated: size > READ_MAX };
  }

  async function write(rec, p, content, base, force) {
    if (!okPath(p) || typeof content !== 'string' || Buffer.byteLength(content) > WRITE_MAX) return { error: 'This file cannot be saved here (too large, or not a valid path).' };
    if (!force && typeof base === 'string') { // did somebody else change it since it was opened?
      const cur = await read(rec, p);
      if (cur.kind === 'text' && cur.text !== base) return { conflict: true };
    }
    const tag = 'TERMINUS_' + crypto.randomBytes(8).toString('hex');
    const n = Buffer.byteLength(content);
    const b64 = Buffer.from(content, 'utf8').toString('base64').replace(/(.{76})/g, '$1\n');
    const r = await run(rec, script(
      `f=${ssh.dirExpr(p)}`,
      '[ -d "$f" ] && { echo "ERR that is a folder"; exit 2; }',
      't="$f.terminus-tmp.$$"',
      'if base64 -d </dev/null >/dev/null 2>&1; then D="base64 -d"; else D="base64 -D"; fi', // GNU and newer macOS use -d, older macOS -D
      `$D > "$t" 2>/dev/null <<'${tag}'`,
      b64, tag,
      `[ "$(wc -c < "$t" | tr -d ' ')" = "${n}" ] || { rm -f "$t"; echo "ERR could not write the file"; exit 2; }`, // never replace the file with a half-written copy
      'cat "$t" > "$f" 2>/dev/null && rm -f "$t" && echo OK || { rm -f "$t"; echo "ERR could not write the file (permission denied?)"; exit 2; }',
    ));
    if (r.error) return { error: r.error };
    const s = text(r.out).trim();
    if (s.endsWith('OK')) return { ok: true };
    return { error: s.replace(/^ERR /, '') || 'Could not save the file.' };
  }

  const recOf = (e, id) => { const r = typeof id === 'string' ? ptys.get(id) : null; return r; };
  ipcMain.handle('remote:list', (e, o) => { const r = recOf(e, o && o.id); return r ? list(r, o.dir) : { error: 'No such terminal.' }; });
  ipcMain.handle('remote:read', (e, o) => { const r = recOf(e, o && o.id); return r ? read(r, o.path) : { kind: 'error', error: 'No such terminal.' }; });
  ipcMain.handle('remote:write', (e, o) => { const r = recOf(e, o && o.id); return r ? write(r, o.path, o.text, o.base, !!o.force) : { error: 'No such terminal.' }; });
  return { list, read, write, run, script };
};
