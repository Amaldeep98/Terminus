'use strict';
// Lets Claude Code running on a server (over ssh) use the Terminus browser on this Mac.
//
// Install puts the small `terminus-browser` command on the server (in ~/.terminus-remote, plus a link in ~/.local/bin) and adds it
// to that server's Claude Code. While a terminal is logged in to the server, a background ssh connection forwards a private socket
// from the server back to this app, so the command there reaches this Mac. The connection is closed when the last terminal
// using that server leaves it. The access token is copied to the server (mode 600) each time the connection starts.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { SKILL, VERSION } = require('./skill');

module.exports = function remotebrowser({ ipcMain, BrowserWindow, dialog, APP_ICON, ptys, ssh, remotefs, DATA, getSettings, patchSettings, app }) {
  const CLI = path.join(__dirname, 'webcli.js');
  const SOCK = path.join(DATA, 'web.sock'), TOKEN = path.join(DATA, 'web.token');
  const PIDS = path.join(DATA, 'bridges.pid');
  // connections left behind by a crash or force-quit of the app: close them (only if the process really is one of ours)
  try {
    for (const pid of fs.readFileSync(PIDS, 'utf8').split('\n').map(Number).filter(Boolean)) {
      try { if (/ssh .*-R \S*\.terminus-remote\/web\.sock/.test(execFileSync('/bin/ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }))) process.kill(pid); } catch {}
    }
    fs.writeFileSync(PIDS, '');
  } catch {}
  const notePid = () => { try { fs.writeFileSync(PIDS, [...bridges.values()].map((b) => b.proc && b.proc.pid).filter(Boolean).join('\n') + '\n', { mode: 0o600 }); } catch {} };
  const bridges = new Map(); // connection key -> { proc, host, state, since, fail, lastSeen }
  const keyOf = (c) => c.host + '\0' + c.args.join(' ');
  const installed = () => (getSettings().remoteBrowser || {});
  const live = () => { const out = []; for (const rec of ptys.values()) { const c = ssh.conn(rec); if (c) out.push({ rec, c, key: keyOf(c) }); } return out; };

  const PRELUDE = [
    'PATH="$HOME/.local/bin:$HOME/.claude/local:$HOME/.npm-global/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"',
    'NODE=$(command -v node 2>/dev/null); [ -n "$NODE" ] || NODE=$(bash -lc "command -v node" 2>/dev/null | tail -1)',
    'CL=$(command -v claude 2>/dev/null); [ -n "$CL" ] || CL=$(bash -lc "command -v claude" 2>/dev/null | tail -1)',
    'd="$HOME/.terminus-remote"',
  ];

  async function status(rec) {
    const r = await remotefs.run(rec, remotefs.script(...PRELUDE,
      '[ -f "$d/webcli.js" ] && echo "CLI yes" || echo "CLI no"',
      'echo "HOME $HOME"', '[ -n "$NODE" ] && echo "NODE yes" || echo "NODE no"', '[ -n "$CL" ] && echo "CLAUDE yes" || echo "CLAUDE no"',
      'grep -q \'"terminus-browser"\' "$HOME/.claude.json" 2>/dev/null && echo "MCP yes" || echo "MCP no"'));
    if (r.error) return { error: r.error };
    const o = {}; for (const l of r.out.toString().split('\n')) { const m = /^(\w+) (.*)$/.exec(l); if (m) o[m[1]] = m[2]; }
    return { cli: o.CLI === 'yes', mcp: o.MCP === 'yes', node: o.NODE === 'yes', claude: o.CLAUDE === 'yes', home: o.HOME || '' };
  }

  async function install(rec) {
    const tag = 'TERMINUS_' + crypto.randomBytes(8).toString('hex');
    const b64 = fs.readFileSync(CLI).toString('base64').replace(/(.{76})/g, '$1\n');
    const r = await remotefs.run(rec, remotefs.script(...PRELUDE, 'umask 077',
      '[ -n "$NODE" ] || { echo "ERR Node.js is not installed on this server (the browser tool needs it)."; exit 2; }',
      'mkdir -p "$d" && chmod 700 "$d" || { echo "ERR cannot create ~/.terminus-remote"; exit 2; }',
      'if base64 -d </dev/null >/dev/null 2>&1; then D="base64 -d"; else D="base64 -D"; fi',
      `$D > "$d/webcli.js" <<'${tag}'`, b64, tag,
      '[ -s "$d/webcli.js" ] || { echo "ERR could not write the tool"; exit 2; }',
      'printf \'#!/bin/sh\\nexec "%s" "%s/webcli.js" "$@"\\n\' "$NODE" "$d" > "$d/terminus-browser" && chmod 755 "$d/terminus-browser"',
      'mkdir -p "$HOME/.local/bin" && ln -sf "$d/terminus-browser" "$HOME/.local/bin/terminus-browser"',
      // the skill that tells Claude how to show a picture (~/.claude/skills is where Claude Code looks for skills)
      'mkdir -p "$HOME/.claude/skills/terminus-preview" && cat > "$HOME/.claude/skills/terminus-preview/SKILL.md" <<\'' + tag + 'S\'', SKILL, tag + 'S',
      `printf '%s\\n' '${VERSION}' > "$d/version"`,
      'if [ -n "$CL" ]; then',
      '  "$CL" mcp remove --scope user terminus-browser >/dev/null 2>&1',
      '  if out=$("$CL" mcp add --scope user terminus-browser -- "$d/terminus-browser" mcp 2>&1); then echo "MCP yes"; else echo "MCP no $out"; fi',
      'else echo "MCP none"; fi',
      'echo OK'));
    if (r.error) return { ok: false, error: r.error };
    const s = r.out.toString();
    const err = /^ERR (.*)$/m.exec(s); if (err) return { ok: false, error: err[1] };
    if (!/^OK$/m.test(s)) return { ok: false, error: 'The install did not finish.' };
    const mcp = /^MCP (yes|none|no)/m.exec(s);
    const c = ssh.conn(rec); if (c) { const p = { ...installed() }; p[c.host] = true; patchSettings({ remoteBrowser: p }); }
    const b = await startBridge(rec);
    const bb = c && bridges.get(keyOf(c)); if (bb) bb.outdated = false;
    return { ok: true, claude: mcp && mcp[1] === 'yes' ? 'added' : mcp && mcp[1] === 'none' ? 'missing' : 'failed', bridge: b.ok ? 'up' : 'down', bridgeError: b.error || '' };
  }

  async function remove(rec) {
    const c = ssh.conn(rec); if (!c) return { ok: false, error: 'Not connected.' };
    const r = await remotefs.run(rec, remotefs.script(...PRELUDE,
      '[ -n "$CL" ] && "$CL" mcp remove --scope user terminus-browser >/dev/null 2>&1',
      '[ -L "$HOME/.local/bin/terminus-browser" ] && rm -f "$HOME/.local/bin/terminus-browser"', 'rm -rf "$HOME/.claude/skills/terminus-preview"', 'rm -rf "$d"', 'echo OK'));
    stopBridge(keyOf(c));
    const p = { ...installed() }; delete p[c.host]; patchSettings({ remoteBrowser: p });
    return r.error ? { ok: false, error: r.error } : { ok: true };
  }

  async function startBridge(rec) {
    const c = ssh.conn(rec); if (!c) return { ok: false, error: 'Not connected.' };
    const key = keyOf(c), cur = bridges.get(key);
    if (cur && (cur.state === 'up' || cur.state === 'starting')) return { ok: cur.state === 'up' };
    const b = { proc: null, host: c.host, state: 'starting', since: Date.now(), fail: cur ? cur.fail : 0, lastSeen: Date.now() };
    bridges.set(key, b);
    let token = ''; try { token = fs.readFileSync(TOKEN, 'utf8').trim(); } catch {}
    if (!/^[0-9a-f]{20,}$/.test(token)) { b.state = 'down'; return { ok: false, error: 'The browser service is not running.' }; }
    const home = await remotefs.run(rec, remotefs.script('d="$HOME/.terminus-remote"', '[ -d "$d" ] || { echo "ERR not installed"; exit 2; }',
      `printf '%s\\n' '${token}' > "$d/web.token" && chmod 600 "$d/web.token"`, 'rm -f "$d/web.sock"', 'echo "HOME $HOME"', 'echo "VER $(cat "$d/version" 2>/dev/null)"'));
    b.outdated = !(home.out && new RegExp('^VER ' + VERSION + '$', 'm').test(home.out.toString()));
    const hm = home.out && /^HOME (\/.*)$/m.exec(home.out.toString());
    if (home.error || !hm) { b.state = 'down'; b.fail++; return { ok: false, error: home.error || 'Not installed on this server.' }; }
    const own = c.args.filter((t) => !/^-[tTvxXYAMNfqCg]+$/.test(t));
    const args = ['-N', '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
      '-o', 'ControlMaster=no', '-o', 'ControlPath=none', '-o', 'LogLevel=ERROR', '-R', `${hm[1]}/.terminus-remote/web.sock:${SOCK}`, ...own];
    return new Promise((resolve) => {
      let err = '', done = false;
      const p = spawn('/usr/bin/ssh', args, { stdio: ['ignore', 'ignore', 'pipe'] });
      b.proc = p; notePid();
      p.stderr.on('data', (d) => { err += d; });
      p.on('exit', () => { if (bridges.get(key) === b) { b.state = 'down'; b.proc = null; b.fail++; notePid(); } if (!done) { done = true; resolve({ ok: false, error: err.trim().split('\n').pop() || 'The connection closed.' }); } });
      (async () => { // up only once the server really has the socket
        for (let i = 0; i < 12 && !done; i++) {
          await new Promise((r) => setTimeout(r, 700));
          if (done || !b.proc) return;
          const t = await remotefs.run(rec, remotefs.script('[ -S "$HOME/.terminus-remote/web.sock" ] && echo YES'));
          if (!done && t.out && /YES/.test(t.out.toString())) { done = true; b.state = 'up'; b.fail = 0; return resolve({ ok: true }); }
        }
        if (!done) { done = true; try { b.proc && b.proc.kill(); } catch {} b.state = 'down'; b.fail++; resolve({ ok: false, error: err.trim().split('\n').pop() || 'The connection to the server did not come up.' }); }
      })();
    });
  }
  function stopBridge(key) { const b = bridges.get(key); if (b && b.proc) { try { b.proc.kill(); } catch {} } bridges.delete(key); }

  // every few seconds: start the connection for terminals on a server that has the tool, drop it when nobody is on that server any more
  setInterval(() => {
    const now = Date.now(), act = new Map(); for (const l of live()) if (!act.has(l.key)) act.set(l.key, l);
    for (const [key, b] of bridges) { if (act.has(key)) b.lastSeen = now; else if (now - b.lastSeen > 8000) stopBridge(key); }
    if (getSettings().agentBrowser === false) return;
    for (const [key, l] of act) {
      const b = bridges.get(key);
      if (!installed()[l.c.host] || (b && (b.state === 'up' || b.state === 'starting'))) continue;
      if (b && now - b.since < Math.min(120000, 10000 * (b.fail + 1))) continue; // back off after failures
      startBridge(l.rec).catch(() => {});
    }
  }, 3000);
  app.on('before-quit', () => { for (const k of [...bridges.keys()]) stopBridge(k); });

  const recOf = (id) => (typeof id === 'string' ? ptys.get(id) : null);
  ipcMain.handle('rbrowser:list', () => { // one entry per server the open terminals are logged in to
    const seen = new Map();
    for (const l of live()) if (!seen.has(l.key)) { const b = bridges.get(l.key); seen.set(l.key, { id: l.rec.id, host: l.c.host, installed: !!installed()[l.c.host], bridge: b ? b.state : 'none', outdated: !!(b && b.outdated), tabs: 0 }); }
    for (const l of live()) seen.get(l.key).tabs++;
    return [...seen.values()];
  });
  ipcMain.handle('rbrowser:status', (e, id) => { const r = recOf(id); return r ? status(r) : { error: 'No such terminal.' }; });
  ipcMain.handle('rbrowser:install', (e, id) => { const r = recOf(id); return r ? install(r) : { ok: false, error: 'No such terminal.' }; });
  ipcMain.handle('rbrowser:remove', (e, id) => { const r = recOf(id); return r ? remove(r) : { ok: false, error: 'No such terminal.' }; });
  // asked when Claude starts on a server that does not have the tool yet
  ipcMain.handle('rbrowser:offer', async (e, id) => {
    const rec = recOf(id), c = rec && ssh.conn(rec), s = getSettings();
    if (!c || installed()[c.host] || s.agentBrowser === false || (s.remoteDeclined || []).includes(c.host)) return { shown: false };
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showMessageBox(win, {
      icon: APP_ICON, type: 'question', buttons: ['Install', 'Not now'], defaultId: 0, cancelId: 1, message: `Let Claude Code on ${c.host} use the Terminus browser?`,
      detail: `This copies a small command called "terminus-browser" to ${c.host} (into ~/.terminus-remote), adds it to Claude Code there, and adds a skill that lets Claude show pictures to you in the Preview panel. While you are logged in, Claude on that server can open pages and click, type and scroll in a Terminus browser tab on this Mac while you watch. Programs on ${c.host} running as your user could do the same during that time. Restart Claude on the server afterwards to pick it up. Remove it any time in Settings → Browser profiles.`,
      checkboxLabel: `Don't ask again for ${c.host}`,
    });
    if (r.response === 0) {
      const res = await install(rec);
      if (!res.ok) dialog.showMessageBox(win, { icon: APP_ICON, type: 'warning', message: `Could not install on ${c.host}`, detail: res.error || 'Unknown error', buttons: ['OK'] });
      return { shown: true, ...res };
    }
    if (r.checkboxChecked) patchSettings({ remoteDeclined: [...(s.remoteDeclined || []), c.host] });
    return { shown: true, ok: false, declined: true };
  });
  return { status, install, remove };
};
