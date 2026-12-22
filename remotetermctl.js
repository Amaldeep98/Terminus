// Installs the termctl navigator on SSH servers shown in Settings → Browser profiles.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = function remotetermctl({ ipcMain, ptys, ssh, remotefs }) {
  const installed = {};
  const CLI = path.join(__dirname, 'termctl.js');
  const VERSION = crypto.createHash('sha1').update(fs.readFileSync(CLI)).digest('hex').slice(0, 10);
  const live = () => {
    const seen = new Map();
    for (const rec of ptys.values()) {
      const c = ssh.conn(rec); if (!c) continue;
      const key = c.host;
      if (!seen.has(key)) seen.set(key, { id: rec.id, host: c.host, tabs: 0 });
      seen.get(key).tabs++;
    }
    return [...seen.values()];
  };
  const recOf = (id) => typeof id === 'string' ? ptys.get(id) : null;
  async function status(rec) {
    const r = await remotefs.run(rec, remotefs.script(
      'test -x "$HOME/.local/bin/termctl" && echo INSTALLED || echo MISSING',
      '{ command -v node >/dev/null 2>&1 || bash -lc "command -v node" >/dev/null 2>&1; } && echo NODE || echo NO_NODE',
      'cat "$HOME/.terminus-remote/termctl.version" 2>/dev/null || true'));
    if (r.error) return { error: r.error };
    const out = r.out.toString();
    return { installed: /^INSTALLED$/m.test(out), node: /^NODE$/m.test(out), outdated: !out.split('\n').includes(VERSION) };
  }
  async function install(rec) {
    const tag = 'TERMCTL_' + Math.random().toString(16).slice(2);
    const b64 = fs.readFileSync(CLI).toString('base64').replace(/(.{76})/g, '$1\n');
    const r = await remotefs.run(rec, remotefs.script('umask 077',
      '{ command -v node >/dev/null 2>&1 || bash -lc "command -v node" >/dev/null 2>&1; } || { echo "ERR Node.js is required on this server."; exit 2; }',
      'mkdir -p "$HOME/.terminus-remote" "$HOME/.local/bin" || { echo "ERR cannot create install folders"; exit 2; }',
      'chmod 700 "$HOME/.terminus-remote"',
      'if base64 -d </dev/null >/dev/null 2>&1; then D="base64 -d"; else D="base64 -D"; fi',
      `$D > "$HOME/.terminus-remote/termctl.js" <<'${tag}'`, b64, tag,
      '[ -s "$HOME/.terminus-remote/termctl.js" ] || { echo "ERR could not copy termctl"; exit 2; }',
      'printf \'#!/bin/sh\\nN=$(command -v node) || N=$(bash -lc "command -v node" 2>/dev/null | tail -1)\\n[ -n "$N" ] || { echo "termctl: Node.js was not found on this server." >&2; exit 1; }\\nexec "$N" "$HOME/.terminus-remote/termctl.js" "$@"\\n\' > "$HOME/.local/bin/termctl" && chmod 755 "$HOME/.local/bin/termctl"',
      `printf '%s\\n' '${VERSION}' > "$HOME/.terminus-remote/termctl.version"`,
      'for f in "$HOME/.zshrc" "$HOME/.bashrc"; do',
      '  touch "$f"',
      '  grep -q "Added by Terminus: termctl" "$f" || printf \'\\n# Added by Terminus: termctl\\ncase \":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac\\n\' >> "$f"',
      'done', 'echo OK'));
    if (r.error) return { ok: false, error: r.error };
    const out = r.out.toString(), err = /^ERR (.*)$/m.exec(out);
    if (err) return { ok: false, error: err[1] };
    if (!/^OK$/m.test(out)) return { ok: false, error: 'Remote install did not finish.' };
    const c = ssh.conn(rec); if (c) installed[c.host] = true;
    return { ok: true };
  }
  async function remove(rec) {
    const r = await remotefs.run(rec, remotefs.script(
      'grep -q "terminus-remote/termctl.js" "$HOME/.local/bin/termctl" 2>/dev/null && rm -f "$HOME/.local/bin/termctl"',
      'rm -f "$HOME/.terminus-remote/termctl.js" "$HOME/.terminus-remote/termctl.version"', 'echo OK'));
    if (r.error) return { ok: false, error: r.error };
    const c = ssh.conn(rec); if (c) delete installed[c.host];
    return r.error ? { ok: false, error: r.error } : { ok: true };
  }
  ipcMain.handle('termctl:servers', async () => Promise.all(live().map(async (s) => {
    const rec = recOf(s.id), st = rec ? await status(rec) : {};
    return { ...s, installed: !!st.installed, outdated: !!st.outdated, error: st.error || '', node: st.node !== false };
  })));
  ipcMain.handle('termctl:install', (e, id) => { const r = recOf(id); return r ? install(r) : { ok: false, error: 'No SSH terminal for this server.' }; });
  ipcMain.handle('termctl:remove', (e, id) => { const r = recOf(id); return r ? remove(r) : { ok: false, error: 'No SSH terminal for this server.' }; });
  return { status, install, remove };
};
