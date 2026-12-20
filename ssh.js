'use strict';
// SSH sessions that drop: remember where the user was, offer a Reconnect button, and afterwards offer to resume Claude on that machine.
//
// What we know about a session comes from three places, all things the terminal already shows us:
//  - the foreground process name ("ssh") and, once, that process's command line (`ps`)
//  - the window title and OSC 7 "current folder" messages the remote shell sends, to learn the remote folder
//  - the last lines ssh printed when it ended, to tell a dropped connection from a normal logout
// The text that gets typed back into the terminal is always built here from validated pieces, never taken from the page.
const { execFile } = require('child_process');
const os = require('os');

const SAFE = /^[A-Za-z0-9@%+=:.,\/~_\[\]-]+$/; // one ssh argument with no shell characters in it
const VAL = new Set('bcDEeFIiJLlmOopQRSWwB'.split('')); // ssh options that take a value
const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-B]|\r/g;
const DROP = /client_loop: send disconnect|packet_write_wait|Broken pipe|Connection reset by|Connection timed out|Timeout, server not responding|closed by remote host|Operation timed out|Network is down|No route to host|Software caused connection abort/i;
const FLAG_RE = /^(--dangerously-skip-permissions|--permission-mode (acceptEdits|plan|bypassPermissions|default|auto|dontAsk))?$/;
const SHELL_RE = /^-?(zsh|bash|fish|sh|dash|ksh)$/;
const UP = 8000; // a connection that lasted this long counts as a real session

const sq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const okDir = (p) => typeof p === 'string' && p.length > 0 && p.length < 400 && /^[~\/]/.test(p) && !/[\x00-\x1f\x7f]/.test(p);
const dirExpr = (p) => (p === '~' ? '~' : p.startsWith('~/') ? '~/' + sq(p.slice(2)) : sq(p));

// Tells the remote shell to report its folder after every prompt. Typed once, with a leading space so it stays out of history.
const HOOK = ' __d(){ printf \'\\e]7;file://h%s\\a\' "$PWD";};[ -n "$ZSH_VERSION" ]&&precmd_functions+=(__d)||PROMPT_COMMAND="__d;$PROMPT_COMMAND";__d';

function parse(toks) { // -> { host, interactive }
  let i = 0, plain = true;
  for (; i < toks.length; i++) {
    const t = toks[i];
    if (t === '--') { i++; break; }
    if (t[0] !== '-' || t === '-') break;
    for (let k = 1; k < t.length; k++) {
      const c = t[k];
      if ('NfWO'.includes(c)) plain = false;
      if (VAL.has(c)) { if (k === t.length - 1) i++; break; }
    }
  }
  const host = toks[i] || '';
  return { host, interactive: plain && !!host && toks.length === i + 1 };
}

const LOCAL = new Set([os.hostname(), os.hostname().split('.')[0]].map((x) => x.toLowerCase()));
const isLocal = (h) => LOCAL.has(String(h).toLowerCase()) || LOCAL.has(String(h).toLowerCase().split('.')[0]);
const local = (osc) => { const m = /^\x1b\]7;file:\/\/([^\/\x07\x1b]*)/.exec(osc || ''); return !!m && m[1] !== 'h' && isLocal(m[1]); }; // our own folder reports use host "h"

module.exports = function ssh({ ipcMain, ptys, send, getSettings, changed = () => {} }) {
  const proc = (rec) => { try { return rec.p.process || ''; } catch { return ''; } };
  const tailOf = (rec) => String(rec.buf || '').slice(-1500).replace(ANSI, ''); // the terminal's recent output, plain text
  const emit = (rec, state) => {
    const l = rec.sshLost, s = rec.ssh;
    send(rec.owner, 'tab:ssh', { id: rec.id, state, host: (l && l.host) || (s && s.host) || '', dir: (l && l.dir) || '' });
  };

  function fetchArgs(rec) {
    const s = rec.ssh;
    execFile('/bin/ps', ['-A', '-o', 'pid=,ppid=,args='], { maxBuffer: 8e6 }, (err, out) => {
      if (err || !rec.ssh || rec.ssh !== s) return;
      for (const line of out.split('\n')) {
        const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
        if (!m || +m[2] !== rec.p.pid) continue;
        const toks = m[3].trim().split(/\s+/);
        if (!/(^|\/)ssh$/.test(toks[0])) continue;
        const rest = toks.slice(1);
        if (!rest.length || !rest.every((t) => SAFE.test(t))) { s.args = null; return; }
        const p = parse(rest);
        s.args = rest; s.host = p.host; s.interactive = p.interactive; changed();
        return;
      }
      s.args = null;
    });
  }

  function command(l) {
    const a = l.args.join(' ');
    if (!l.interactive) return 'ssh ' + a;
    if (!okDir(l.dir)) {
      if (!l.claude) return 'ssh ' + a;
      // The folder was never learned (a prompt we could not read) but Claude was running: go to the folder of the
      // server's most recently used Claude session, so "Resume Claude" continues the one that was open.
      const sh = 'f=$(ls -t "$HOME"/.claude/projects/*/*.jsonl 2>/dev/null | head -1); ' +
        '[ -n "$f" ] && d=$(grep -m1 -o \'"cwd":"[^"\\\\]*"\' "$f" | head -1 | cut -d\'"\' -f4) && [ -d "$d" ] && cd "$d"; ' +
        'exec "${SHELL:-/bin/sh}" -l';
      return `ssh -t ${a} ${sq('sh -c ' + sq(sh))}`;
    }
    // start the same login shell, already in the folder the user was in
    return `ssh -t ${a} ${sq(`cd ${dirExpr(l.dir)} 2>/dev/null; exec "\${SHELL:-/bin/sh}" -l`)}`;
  }

  const promptLike = (tail) => {
    const last = tail.slice(tail.lastIndexOf('\n') + 1);
    return /[$#%>❯➜λ»›→⟩▶] *$/.test(last.replace(/\u00a0/g, ' ')) && !/(pass(word|phrase)|verification|code|\(yes\/no[^)]*\)\?)[^\n]*$/i.test(last);
  };

  function ended(rec, now) {
    const s = rec.ssh;
    rec.sshEnding = true;
    setTimeout(() => { // give the last lines of output a moment to arrive
      rec.sshEnding = false; rec.ssh = null;
      const dur = now - s.start, tail = tailOf(rec);
      if (s.args && s.host && dur > UP && DROP.test(tail)) {
        rec.sshLost = { args: s.args, interactive: s.interactive, host: s.host, dir: s.rdir || s.dir0, claude: !!s.claude };
        emit(rec, 'lost');
      } else if (rec.sshLost && s.retry && dur <= UP) emit(rec, 'lost'); // the reconnect itself failed: keep the button
    }, 400);
  }

  const api = {
    // every chunk of output, while ssh is running
    data(rec, d) {
      const s = rec.ssh; if (!s || s.frozen) return;
      const cut = d.search(DROP); // once ssh prints its goodbye, what follows is the local shell: stop learning
      if (cut >= 0) { s.frozen = true; d = d.slice(0, cut); }
      const re = /\x1b\]7;file:\/\/[^\/\x07\x1b]*(\/[^\x07\x1b]*)(?:\x07|\x1b\\)/g;
      let m, p; while ((m = re.exec(d))) p = m[1];
      if (p && !local(m && m[0])) { try { p = decodeURIComponent(p); } catch {} if (okDir(p)) { if (s.rdir !== p) changed(); s.rdir = p; s.osc = true; } }
    },
    // every window-title change
    title(rec, t) {
      const s = rec.ssh; if (!s || s.frozen) return;
      if (/^[⠀-⣿◐◑◒◓✳✻✽✶]/.test(t)) { if (!s.claude) changed(); s.claude = true; return; }
      if (t && s.claude) { s.claude = false; changed(); }
      const m = /^[^\s@]+@([^\s:]+):\s?([~\/].*)$/.exec(t); // "user@host: ~/folder", set by many default prompts
      if (m && !isLocal(m[1])) { if (!s.osc && okDir(m[2])) { if (s.rdir !== m[2]) changed(); s.rdir = m[2]; } }
    },
    // every half second, for every terminal
    tick(rec, now) {
      const c = api.conn(rec), key = c ? c.host + '\0' + c.dir : ''; // tell the window which server (and folder) this terminal is on
      if (key !== (rec.remoteKey || '')) { rec.remoteKey = key; send(rec.owner, 'tab:remote', { id: rec.id, host: c ? c.host : '', dir: c ? c.dir : '' }); }
      const name = proc(rec);
      if (name === 'ssh') {
        if (!rec.ssh && !rec.sshEnding) {
          const l = rec.sshLost; // a reconnect we started carries the original arguments (its own command line has the folder command added)
          rec.ssh = { start: now, args: l ? l.args : undefined, host: l ? l.host : '', interactive: l ? l.interactive : false, rdir: '', dir0: l ? l.dir : '', osc: false, claude: false, hooked: false, retry: !!l };
          if (!l) fetchArgs(rec);
        }
        const s = rec.ssh; if (!s) return;
        if (rec.sshLost && now - s.start > UP) { // the reconnect held
          const claude = rec.sshLost.claude; rec.sshLost = null;
          if (claude) emit(rec, 'claude');
        }
        if (!s.hooked && s.interactive && !s.rdir && getSettings().sshTrack !== false && now - s.start > 2500 && now - rec.lastIO > 900 && !s.claude && promptLike(tailOf(rec))) {
          s.hooked = true; rec.p.write(HOOK + '\r'); // remember the remote folder from here on
        }
      } else if (rec.ssh && !rec.sshEnding) ended(rec, now);
    },
  };

  ipcMain.on('ssh:reconnect', (e, id) => {
    const rec = ptys.get(id), l = rec && rec.sshLost;
    if (!l || !SHELL_RE.test(proc(rec))) return;
    rec.p.write(command(l) + '\r');
  });
  ipcMain.on('ssh:dismiss', (e, id) => { const rec = ptys.get(id); if (rec) { rec.sshLost = null; changed(); } });
  ipcMain.on('ssh:claude', (e, id, flags) => { // only into a live ssh session, never into the local shell
    const rec = ptys.get(id);
    if (!rec || proc(rec) !== 'ssh') return;
    const f = typeof flags === 'string' && FLAG_RE.test(flags) ? flags : '';
    rec.p.write(`claude ${f ? f + ' ' : ''}--continue\r`);
  });
  // What gets saved with the terminal, so the Reconnect button is still there after Terminus is closed or killed.
  api.saved = (rec) => {
    const s = rec.ssh, l = rec.sshLost;
    if (s && s.args && s.host) return { args: s.args, host: s.host, interactive: !!s.interactive, dir: s.rdir || s.dir0 || '', claude: !!s.claude };
    if (l) return { args: l.args, host: l.host, interactive: !!l.interactive, dir: l.dir || '', claude: !!l.claude };
    return null;
  };
  // A saved connection comes back as a "dropped" one. Everything is checked again: the saved file is only data.
  api.restore = (rec, o) => {
    if (!o || !Array.isArray(o.args) || !o.args.length || o.args.length > 40 || !o.args.every((t) => typeof t === 'string' && t.length < 200 && SAFE.test(t))) return;
    const p = parse(o.args); if (!p.host) return;
    rec.sshLost = { args: o.args, interactive: p.interactive, host: p.host, dir: okDir(o.dir) ? o.dir : '', claude: !!o.claude };
    setTimeout(() => { if (ptys.get(rec.id) === rec && rec.sshLost) emit(rec, 'lost'); }, 1000);
  };
  // The live connection of a terminal, when it is a plain interactive ssh: the Files panel and the file editor use it to reach the same server.
  api.conn = (rec) => { const s = rec.ssh; return s && s.args && s.host && s.interactive && proc(rec) === 'ssh' ? { args: s.args, host: s.host, dir: s.rdir || s.dir0 || '' } : null; };
  api.sq = sq; api.okDir = okDir; api.dirExpr = dirExpr;
  api.command = command; api.parse = parse; // for tests
  return api;
};
