// Settings: themes (+ your own colour tweaks), feature switches, your own ⌘K commands, pinned URLs.
(() => {
const itz = window.itz;
const esc = itz.esc;
let m = null;

const FEATURES = [
  ['palette', 'Command palette (⌘K)', 'Searchable DevOps commands with explanations and fill-in fields.'],
  ['kube', 'Separate kubectl context per terminal', 'Each new terminal gets its own copy of your kubeconfig, so switching context in one never affects another.'],
  ['docker', 'Separate Docker context per terminal', 'Same idea for `docker context use`. Applies to terminals opened after you change it.'],
  ['sortRecent', 'Sort terminals by last active', 'Most recently used on top. Hover a terminal to see exactly when it was last active.'],
  ['browserInList', 'Show browser tabs in the terminal list', 'Off by default — open browser tabs from the globe menu instead.'],
  ['mascot', 'Animated Claude character', 'A little character with a hat on every terminal running Claude: busy while it works, relaxed when idle, asleep when auto-stopped.'],
  ['claude', 'Detect when Claude finishes', 'Spinner while Claude works, a green dot on the tab and group when it is done.'],
  ['notify', 'macOS notification when Claude finishes', 'Only when you are not looking at that terminal.'],
  ['badge', 'Dock badge for finished terminals', ''],
  ['browser', 'Built-in browser (globe icon)', 'Browser tabs and pinned URLs inside Terminus.'],
  ['files', 'Files panel + hold-Space preview', 'Browse the terminal’s folder; hover a file and hold Space to peek.'],
  ['ports', 'Port forwarding panel', 'Forward ports over TCP, SSH or kubectl, like VS Code’s Ports tab.'],
  ['autoports', 'Auto-detect listening ports', 'Shows servers started from your terminals (npm run dev, artisan serve…) in Ports, with a heads-up when a new one opens.'],
  ['portsAll', 'Include ports from other apps', 'Also list servers that did not start in an Terminus terminal. Off by default.'],
];
const COLORS = [['bg', 'Background'], ['fg', 'Text'], ['cursor', 'Cursor'], ['accent', 'Accent']];

function el(html) { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; }
const hex = (c) => /^#[0-9a-f]{6}$/i.test(c) ? c : '#000000';

function open(section) {
  if (m) { m.close(); }
  const body = el('<div class="settings"><nav></nav><div class="spane"></div></div>');
  const nav = body.querySelector('nav'), pane = body.querySelector('.spane');
  const sections = { appearance: ['Appearance', appearance], features: ['Features', features], sessions: ['Sessions', sessions], updates: ['Updates', updates], commands: ['Commands', commands], pins: ['Pinned URLs', pins], browser: ['Browser profiles', browserProfiles], logins: ['Logins', loginsPane] };
  let cur = section && sections[section] ? section : 'appearance';
  const show = (k) => {
    cur = k; pane.innerHTML = ''; pane.appendChild(sections[k][1]());
    nav.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
  };
  Object.entries(sections).forEach(([k, [label]]) => { const b = el(`<button data-k="${k}">${label}</button>`); b.onclick = () => show(k); nav.appendChild(b); });
  m = itz.modal({ title: 'Settings', body, wide: true, onClose: () => { m = null; } });
  show(cur);
}

// ---------------------------------------------------------------- appearance
function appearance() {
  const s = itz.settings;
  const root = el('<div></div>');
  const draw = () => {
    const S = itz.settings;
    const th = itz.THEMES[S.theme] || itz.THEMES.itermsz;
    root.innerHTML = `<h3>Theme</h3><div class="themes">${Object.entries(itz.THEMES).map(([k, t]) =>
      `<button class="theme${S.theme === k ? ' on' : ''}" data-k="${k}" style="background:${t.bg};color:${t.fg}"><span class="tname">${esc(t.name)}</span>
       <span class="sw">${[1, 2, 3, 4, 5, 6].map((i) => `<i style="background:${t.ansi[i]}"></i>`).join('')}</span></button>`).join('')}</div>
      <h3>Customise <small>on top of ${esc(th.name)}</small></h3>
      <div class="colors">${COLORS.map(([k, label]) => { const v = (S.overrides && S.overrides[k]) || th[k]; return `<label class="clr">${label}<input type="color" data-k="${k}" value="${hex(v)}"></label>`; }).join('')}
      <button class="btn ghost" id="resetClr">Reset colours</button></div>
      <h3>Text</h3>
      <div class="frow"><label>Font<input id="ffont" placeholder="JetBrains Mono, SF Mono, Menlo…" value="${esc(S.fontFamily || '')}"></label>
      <label>Size <b id="fsv">${S.fontSize}</b><input id="fsize" type="range" min="10" max="24" step="1" value="${S.fontSize}"></label>
      <label>Line height <b id="lhv">${S.lineHeight}</b><input id="flh" type="range" min="1" max="1.8" step="0.05" value="${S.lineHeight}"></label>
      <label>Cursor<select id="fcur">${['bar', 'block', 'underline'].map((c) => `<option${S.cursorStyle === c ? ' selected' : ''}>${c}</option>`).join('')}</select></label></div>
      <div class="prev" style="background:${(S.overrides.bg) || th.bg};color:${(S.overrides.fg) || th.fg}"><span style="color:${th.ansi[2]}">you@mac</span> <span style="color:${th.ansi[4]}">~/infra</span> $ kubectl get pods <span style="color:${th.ansi[1]}">CrashLoopBackOff</span> <span style="color:${th.ansi[3]}">3</span> <span style="color:${S.overrides.accent || th.accent}">▍</span></div>`;
    root.querySelectorAll('.theme').forEach((b) => { b.onclick = () => { itz.setSettings({ theme: b.dataset.k, overrides: {} }); draw(); }; });
    root.querySelectorAll('input[type=color]').forEach((i) => {
      i.oninput = () => { const o = { ...itz.settings.overrides, [i.dataset.k]: i.value }; if (i.dataset.k === 'cursor' || i.dataset.k === 'accent') {} itz.setSettings({ overrides: o }); };
    });
    root.querySelector('#resetClr').onclick = () => { itz.setSettings({ overrides: {} }); draw(); };
    root.querySelector('#ffont').onchange = (e) => itz.setSettings({ fontFamily: e.target.value.trim() });
    root.querySelector('#fsize').oninput = (e) => { root.querySelector('#fsv').textContent = e.target.value; itz.setSettings({ fontSize: +e.target.value }); };
    root.querySelector('#flh').oninput = (e) => { root.querySelector('#lhv').textContent = e.target.value; itz.setSettings({ lineHeight: +e.target.value }); };
    root.querySelector('#fcur').onchange = (e) => itz.setSettings({ cursorStyle: e.target.value });
  };
  draw();
  return root;
}

// ---------------------------------------------------------------- features
function hooksCard() {
  const card = el('<div class="hookcard"><div><b>Exact Claude detection</b><small></small></div><button class="btn"></button></div>');
  const small = card.querySelector('small'), btn = card.querySelector('button');
  const draw = (st) => {
    if (st.error) { small.textContent = st.error; btn.style.display = 'none'; return; }
    btn.style.display = '';
    small.innerHTML = st.installed ? 'Installed ✓ — Terminus is told by Claude Code itself when a turn starts, finishes or needs you.'
      : 'Not installed. Detection works from terminal output, which can miss things. Installing adds 3 small hooks (UserPromptSubmit, Stop, Notification) to <code>~/.claude/settings.json</code>; a backup is kept next to it as <code>settings.json.terminus-backup</code>. The hooks do nothing outside Terminus.';
    btn.textContent = st.installed ? 'Remove hooks' : 'Install hooks';
    btn.className = 'btn' + (st.installed ? ' ghost' : '');
    btn.onclick = async () => {
      const r = await itz.api.invoke('claude:hooks-install', st.installed);
      if (r.error) { small.textContent = r.error; return; }
      itz.toast(r.installed ? 'Hooks installed — new Claude sessions will use them' : 'Hooks removed');
      draw(await itz.api.invoke('claude:hooks-status'));
    };
  };
  itz.api.invoke('claude:hooks-status').then(draw);
  return card;
}

function askHooks() {
  const body = el('<div class="askhooks"><p>You are running Claude Code here. Terminus can tell <b>exactly</b> when it finishes or needs you — including very short replies — if Claude Code tells it.</p><p class="muted">This adds three small hooks to <code>~/.claude/settings.json</code> (UserPromptSubmit, Stop, Notification). Your existing settings are kept, a backup is saved as <code>settings.json.terminus-backup</code>, and the hooks do nothing outside Terminus. You can remove them any time in Settings → Features.</p><div class="actions"><button class="btn ghost" id="hno">Not now</button><button class="btn" id="hyes">Install hooks</button></div></div>');
  const m = itz.modal({ title: 'Make Claude notifications exact?', body });
  body.querySelector('#hno').onclick = () => m.close();
  body.querySelector('#hyes').onclick = async () => {
    const r = await itz.api.invoke('claude:hooks-install', false);
    m.close();
    itz.toast(r.error ? r.error : 'Hooks installed — applies to Claude sessions you start from now on');
  };
}
itz.on('claude-seen', async () => {
  if (itz.settings.hookAsked) return;
  itz.setSettings({ hookAsked: true });
  const st = await itz.api.invoke('claude:hooks-status');
  if (!st.error && !st.installed) askHooks();
});

function features() {
  const root = el('<div><h3>Features</h3><p class="muted">Switch things on or off. Changes apply straight away.</p><div class="flist"></div></div>');
  const list = root.querySelector('.flist');
  root.insertBefore(hooksCard(), list);
  FEATURES.forEach(([k, label, desc]) => {
    const row = el(`<label class="frow2"><span><b>${esc(label)}</b><small>${esc(desc)}</small></span><span class="switch"><input type="checkbox" ${itz.settings.features[k] ? 'checked' : ''}><i></i></span></label>`);
    row.querySelector('input').onchange = (e) => itz.setSettings({ features: { [k]: e.target.checked } });
    list.appendChild(row);
  });
  return root;
}

// ---------------------------------------------------------------- updates
function updates() {
  const root = el('<div><h3>Updates</h3><div class="updcard"></div></div>');
  const card = root.querySelector('.updcard');
  const draw = () => {
    if (!root.isConnected && card.dataset.drawn) { window.removeEventListener('terminus-upd', draw); return; }
    card.dataset.drawn = '1';
    const u = itz.upd || { state: 'idle', current: '' };
    const msg = { idle: 'Not checked yet.', checking: 'Checking…', uptodate: `You are on the latest version (${u.latest || u.current}).`, available: `Version ${u.latest} is available.`,
      downloading: `Downloading ${u.progress || 0}%…`, ready: 'Restarting to finish the update…', error: 'Could not check: ' + (u.error || 'unknown error'),
      dev: 'Updates are only applied to the installed Terminus.app (this is a development run).' }[u.state] || '';
    card.innerHTML = `<div class="updrow"><span><b>Terminus ${esc(u.current || '')}</b><small>${esc(msg)}${u.state === 'available' && u.error ? ' Last attempt: ' + esc(u.error) : ''}</small></span><span class="updbtns"></span></div>
      <label class="frow2"><span><b>Check for updates automatically</b><small>Looks at the project's public releases a few times a day. Nothing about you is sent. You are always asked before anything is installed.</small></span><span class="switch"><input type="checkbox" ${itz.settings.autoUpdate !== false ? 'checked' : ''}><i></i></span></label>`;
    const bt = card.querySelector('.updbtns');
    const mk = (label, fn, primary) => { const b = el(`<button class="${primary ? 'btn pri' : 'btn'}">${label}</button>`); b.onclick = fn; bt.appendChild(b); };
    if (u.state === 'available') mk('Update now', () => itz.api.invoke('update:install'), true);
    if (!['downloading', 'ready', 'checking'].includes(u.state)) mk('Check now', () => itz.api.invoke('update:check'));
    card.querySelector('input').onchange = (e) => itz.setSettings({ autoUpdate: e.target.checked });
  };
  window.addEventListener('terminus-upd', draw);
  draw();
  itz.api.invoke('update:state').then((s) => { itz.upd = s; draw(); });
  return root;
}

// ---------------------------------------------------------------- sessions: resume, auto-stop, history
function sessions() {
  const root = el('<div><h3>Sessions</h3></div>');
  const S = itz.settings;
  const resume = el(`<label class="frow2"><span><b>Ask to resume at launch</b><small>When you reopen Terminus, ask whether to bring back your last windows and tabs. Turn off to always resume.</small></span><span class="switch"><input type="checkbox" ${S.askResume !== false ? 'checked' : ''}><i></i></span></label>`);
  resume.querySelector('input').onchange = (e) => itz.setSettings({ askResume: e.target.checked });
  root.appendChild(resume);

  const rs = S.resume || {};
  const rcard = el(`<div class="akcard"><div class="frow2"><span><b>Resume button</b><small>What the ↻ Resume button inside a stopped terminal runs. “Same as before” repeats the permission flags that session was started with.</small></span>
    <select id="rMode"><option value="same">Same as before</option><option value="plain">Always normal (no --dangerously-skip-permissions)</option><option value="danger">Always --dangerously-skip-permissions</option></select></div>
    <div class="akmin">Antigravity resume command <input id="agCmd" class="wide" maxlength="80" placeholder="the command your Antigravity CLI uses to resume" value="${esc(rs.agCmd || '')}"></div>
    <small class="muted">Cursor Agent resumes with <code>cursor-agent resume</code> (your latest chat). Only a plain command and arguments are accepted.</small></div>`);
  rcard.querySelector('#rMode').value = rs.mode || 'same';
  rcard.querySelector('#rMode').onchange = (e) => itz.setSettings({ resume: { ...(itz.settings.resume || {}), mode: e.target.value } });
  rcard.querySelector('#agCmd').onchange = (e) => { const v = e.target.value.trim(); if (v && !/^[A-Za-z0-9._\/~-]+( [A-Za-z0-9._\/=:-]+)*$/.test(v)) { e.target.value = ''; return; } itz.setSettings({ resume: { ...(itz.settings.resume || {}), agCmd: v } }); };
  root.appendChild(rcard);

  const sshc = el(`<label class="frow2"><span><b>Reconnect button for dropped SSH sessions</b><small>When an SSH connection drops, a ↻ Reconnect button appears in that terminal and takes you back to the same folder. To learn the folder, Terminus types one short line into the remote shell at its first prompt (bash and zsh). Turn off to stop that; Reconnect then logs in to the same server but starts in your home folder unless the server already reports its folder.</small></span><span class="switch"><input type="checkbox" ${S.sshTrack !== false ? 'checked' : ''}><i></i></span></label>`);
  sshc.querySelector('input').onchange = (e) => itz.setSettings({ sshTrack: e.target.checked });
  root.appendChild(sshc);

  const ak = S.autoKill || { enabled: false, minutes: 60 };
  const kill = el(`<div class="akcard"><label class="frow2"><span><b>Auto-stop idle Claude sessions</b><small>Sends Ctrl+C to Claude when a terminal has had no typing, output or selection for this long, so forgotten Claude sessions don't pile up and slow your Mac. <span style="color:var(--text)">The terminal stays open</span> — only Claude exits, and a Claude that is working is never touched. Bring one back from the tab’s right-click menu → Resume Claude session.</small></span><span class="switch"><input type="checkbox" id="akOn" ${ak.enabled ? 'checked' : ''}><i></i></span></label>
    <div class="akmin">Stop after <input id="akMin" type="number" min="1" max="1440" value="${ak.minutes}"> minutes idle</div></div>`);
  kill.querySelector('#akOn').onchange = (e) => itz.setSettings({ autoKill: { enabled: e.target.checked } });
  kill.querySelector('#akMin').onchange = (e) => { const v = Math.max(1, Math.min(1440, Math.round(+e.target.value) || 60)); e.target.value = v; itz.setSettings({ autoKill: { minutes: v } }); };
  root.appendChild(kill);

  root.appendChild(el('<h3>Previous sessions <small>kept when you choose “Start Fresh”</small></h3>'));
  const list = el('<div class="hist"><p class="muted">Loading…</p></div>');
  root.appendChild(list);
  const when = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const draw = async () => {
    const items = await itz.api.invoke('sessions:list');
    if (!items.length) { list.innerHTML = '<p class="muted">Nothing here yet. When you reopen Terminus and pick <b>Start Fresh</b>, the session you skipped is saved here.</p>'; return; }
    list.innerHTML = '';
    items.forEach((it) => {
      const nt = it.windows.reduce((n, w) => n + w.groups.reduce((m, g) => m + g.tabs.length, 0), 0);
      const ng = it.windows.reduce((n, w) => n + w.groups.length, 0);
      const names = it.windows.flatMap((w) => w.groups.flatMap((g) => g.tabs.map((t) => t.claude).filter(Boolean)));
      const row = el(`<div class="hrow"><div class="hh"><div><b>${esc(when(it.savedAt))}</b><small>${it.windows.length} window${it.windows.length > 1 ? 's' : ''} · ${ng} group${ng > 1 ? 's' : ''} · ${nt} tab${nt > 1 ? 's' : ''}${names.length ? ' · ✻ ' + esc(names.slice(0, 3).join(', ')) + (names.length > 3 ? '…' : '') : ''}</small></div>
        <div class="hb"><button class="btn" data-a="open">Open</button><button class="btn ghost" data-a="del">Delete</button></div></div>
        <details><summary>Details</summary>${it.windows.map((w, i) => `<div class="hw">${it.windows.length > 1 ? `<i>Window ${i + 1}</i>` : ''}${w.groups.map((g) => `<div class="hg"><span class="gd" style="background:${esc(g.color || '#888')}"></span><b>${esc(g.name)}</b>${g.tabs.map((t) => `<div class="ht">${t.kind === 'browser' ? '🌐' : '›_'} ${esc(t.label)}${t.claude ? ` <em>✻ ${esc(t.claude)}</em>` : ''}${t.cwd ? ` <span>${esc(t.cwd.replace(itz.home, '~'))}</span>` : ''}</div>`).join('')}</div>`).join('')}</div>`).join('')}</details></div>`);
      row.querySelector('[data-a=open]').onclick = () => { itz.api.send('sessions:open', it.id); itz.toast('Opening that session in a new window'); };
      const del = row.querySelector('[data-a=del]'); let armed = false;
      del.onclick = async () => {
        if (!armed) { armed = true; del.textContent = 'Really delete?'; setTimeout(() => { armed = false; del.textContent = 'Delete'; }, 3000); return; }
        itz.api.send('sessions:delete', it.id); row.remove(); if (!list.querySelector('.hrow')) draw();
      };
      list.appendChild(row);
    });
  };
  draw();
  return root;
}

// ---------------------------------------------------------------- custom commands
function commands() {
  const root = el(`<div><h3>Your commands</h3><p class="muted">These show up in ⌘K next to the built-in ones. Use <code>&lt;name&gt;</code> for a field you fill in, or <code>&lt;name=default&gt;</code>.</p>
    <div class="form"><input id="ccat" placeholder="Category (e.g. Laravel)"><input id="ctitle" placeholder="Name (e.g. artisan tinker)"><input id="ccmd" class="wide" placeholder="Command — php artisan make:model &lt;Name&gt; -m">
    <input id="cdesc" class="wide" placeholder="What it does"><button class="btn" id="cadd">Add command</button></div><div class="clist"></div></div>`);
  const draw = () => {
    const l = root.querySelector('.clist'); l.innerHTML = '';
    const list = itz.settings.commands || [];
    if (!list.length) l.innerHTML = '<div class="muted">Nothing yet.</div>';
    list.forEach((c, i) => {
      const r = el(`<div class="crow"><div><b>${esc(c.title || c.cmd)}</b> <span class="pcat mine">${esc(c.cat || 'Custom')}</span><div class="mono">${esc(c.cmd)}</div><small>${esc(c.desc || '')}</small></div><button class="ibtn" title="Delete">✕</button></div>`);
      r.querySelector('button').onclick = () => { itz.setSettings({ commands: list.filter((_, j) => j !== i) }); draw(); };
      l.appendChild(r);
    });
  };
  root.querySelector('#cadd').onclick = () => {
    const cmd = root.querySelector('#ccmd').value.trim();
    if (!cmd) return itz.toast('Enter the command');
    itz.setSettings({ commands: [...(itz.settings.commands || []), { cat: root.querySelector('#ccat').value.trim() || 'Custom', title: root.querySelector('#ctitle').value.trim() || cmd.split(' ').slice(0, 2).join(' '), cmd, desc: root.querySelector('#cdesc').value.trim() }] });
    ['#ccat', '#ctitle', '#ccmd', '#cdesc'].forEach((s) => { root.querySelector(s).value = ''; });
    draw();
  };
  draw();
  return root;
}

// ---------------------------------------------------------------- saved login commands
function loginsPane() {
  const root = el(`<div><h3>Logins</h3><p class="muted">Commands you run to sign in, such as your AWS SSO or Pinniped login. They appear in the login button at the top right. Pick one and it runs in the background; if it needs you to type something, a small box appears. If you already have a shortcut for it in your shell, type that shortcut as the command.</p>
    <div class="form"><input id="lname" maxlength="40" placeholder="Nickname (e.g. AWS prod)"><input id="lcmd" class="wide" maxlength="500" placeholder="Command (e.g. aws sso login --profile prod)"><button class="btn" id="ladd">Add</button></div><div class="clist"></div></div>`);
  const draw = () => {
    const l = root.querySelector('.clist'); l.innerHTML = '';
    const list = itz.settings.logins || [];
    if (!list.length) l.innerHTML = '<div class="muted">No logins yet.</div>';
    list.forEach((x, i) => {
      const r = el(`<div class="crow"><div><b>${esc(x.name)}</b><div class="mono">${esc(x.cmd)}</div></div><span><button class="btn ghost sm" data-a="run">Run</button><button class="ibtn" data-a="del" title="Remove">✕</button></span></div>`);
      r.querySelector('[data-a=run]').onclick = () => { m && m.close(); itz.runLogin(i); };
      r.querySelector('[data-a=del]').onclick = () => { itz.setSettings({ logins: list.filter((_, j) => j !== i) }); draw(); };
      l.appendChild(r);
    });
  };
  root.querySelector('#ladd').onclick = () => {
    const cmd = root.querySelector('#lcmd').value.trim(), name = root.querySelector('#lname').value.trim() || cmd.split(/\s+/).slice(0, 3).join(' ');
    if (!cmd) return;
    itz.setSettings({ logins: [...(itz.settings.logins || []), { name, cmd }] });
    root.querySelector('#lname').value = ''; root.querySelector('#lcmd').value = ''; draw();
  };
  draw();
  return root;
}

// ---------------------------------------------------------------- browser profiles
const TXT = 'Use the Terminus browser for this: run `terminus-browser help` in the terminal, then drive the page with it.';
function browserProfiles() {
  const root = el(`<div><h3>Browser profiles</h3><p class="muted">The built-in browser has its own storage, separate from Chrome. Each profile keeps its own logins and cookies. Switch from the profile button in a browser tab’s toolbar.</p>
    <div class="form"><input id="bpname" maxlength="24" placeholder="Profile name (e.g. Work)"><button class="btn" id="bpadd">Add</button></div><div class="clist"></div>
    <h3>Agent control</h3><label class="frow2"><span><b>Let coding agents use the browser</b><small>Claude, Cursor Agent and others can run <code>terminus-browser help</code> in any Terminus terminal, then open pages and click, type and scroll in a browser tab. You see a pointer and a banner on that tab, and can press Stop at any time. Agents only touch tabs they open themselves or tabs you share with the robot button.</small></span><span class="switch"><input type="checkbox" id="agb"><i></i></span></label>
    <label class="frow2"><span><b>Show the browser beside the terminal</b><small>When an agent opens a page, split the window: the terminal stays on the left and the browser appears on the right.</small></span><span class="switch"><input type="checkbox" id="ags"><i></i></span></label>
    <label class="frow2"><span><b>Browser profile agents open pages in</b><small>“Agent” keeps agent browsing separate from your own logins. Choose Default to let agents use the sites you are already signed in to.</small></span><select id="agprof"></select></label>
    <div class="form"><button class="btn" id="agcopy">Copy a one-line instruction for an agent</button></div>
    <p class="muted">Install the browser tools into an agent so it finds them on its own. This adds one entry, <code>terminus-browser</code>, to that agent’s settings (for Claude Code also the <code>terminus-preview</code> skill, so it can show you pictures in the Preview panel).</p><div class="clist" id="aglist"></div>
    <h3>Servers (SSH)</h3><p class="muted">Terminals that are logged in to a server over SSH are listed here. Install the browser tools to let Claude on the server control this Mac's browser. Install <code>termctl</code> to browse Kubernetes and AWS (EC2, VPC, load balancers, S3 and more) from that server; it uses the <code>kubectl</code> and <code>aws</code> commands already installed there. Both installs need Node.js and key-based SSH login. The command is added to <code>~/.local/bin</code> and that path is added to zsh and bash startup files on the server.</p><div class="clist" id="srvlist"></div></div>`);
  const ps = root.querySelector('#agprof');
  [['Agent', 'Agent (separate, default)'], ['Default', 'Default profile'], ...(itz.settings.profiles || []).map((p) => [p, p])].forEach(([v, t]) => ps.appendChild(new Option(t, v)));
  ps.value = itz.settings.agentProfile === undefined ? 'Agent' : (itz.settings.agentProfile || 'Default');
  ps.onchange = () => itz.setSettings({ agentProfile: ps.value === 'Default' ? '' : ps.value });
  const drawAg = async () => {
    const l = root.querySelector('#aglist'); l.innerHTML = '';
    for (const a of await itz.invoke('integ:status')) {
      const r = el(`<div class="crow"><div><b>${esc(a.label)}</b><div class="mono">${a.installed ? 'installed' : a.present ? 'found on this Mac, not installed' : 'not found on this Mac'}</div></div><span>${a.installed && a.outdated ? '<button class="btn sm up">Update</button> ' : ''}<button class="btn ghost sm rm"></button></span></div>`);
      const b = r.querySelector('button.rm'); b.textContent = a.installed ? 'Remove' : 'Install';
      const ub = r.querySelector('button.up');
      if (ub) ub.onclick = async () => { ub.disabled = true; ub.textContent = '…'; const res = await itz.invoke('rbrowser:install', a.id); itz.toast(res.ok ? `Updated on ${a.host}. Restart Claude there to pick up changes.` : (res.error || 'Failed')); drawSrv(); }; b.disabled = !a.installed && !a.present;
      b.onclick = async () => { b.disabled = true; b.textContent = '…'; const res = await itz.invoke(a.installed ? 'integ:remove' : 'integ:install', a.kind); if (!res.ok) itz.toast(res.error || 'Failed'); drawAg(); };
      l.appendChild(r);
    }
  };
  drawAg();
  // One refresh at a time (a slow server check must not let two refreshes append their rows into the same list);
  // a request that arrives meanwhile runs again right after.
  let srvBusy = false, srvAgain = false;
  const drawSrv = async () => {
    if (srvBusy) { srvAgain = true; return; }
    srvBusy = true;
    try { do { srvAgain = false; await drawSrvOnce(); } while (srvAgain && root.isConnected); } finally { srvBusy = false; }
  };
  const drawSrvOnce = async () => {
    const l = root.querySelector('#srvlist'); if (!l.isConnected && l.dataset.done) return;
    const [list, kubeList] = await Promise.all([itz.invoke('rbrowser:list'), itz.invoke('termctl:servers').catch(() => [])]);
    l.dataset.done = '1'; const rows = [];
    if (!list.length) { l.replaceChildren(el('<div class="crow"><div><div class="mono">No terminal is logged in to a server right now. Log in with ssh and it will show up here.</div></div></div>')); return; }
    for (const a of list) {
      const note = a.installed ? (a.outdated ? 'installed · update available · ' : 'installed · ') + (a.bridge === 'up' ? 'connected to this Mac' : a.bridge === 'starting' ? 'connecting…' : 'not connected (retrying)') : 'not installed';
      const r = el(`<div class="crow"><div><b>${esc(a.host)}</b><div class="mono">${note} · ${a.tabs} terminal${a.tabs > 1 ? 's' : ''}</div></div><span><button class="btn ghost sm"></button></span></div>`);
      const b = r.querySelector('button'); b.textContent = a.installed ? 'Remove browser' : 'Install browser';
      b.onclick = async () => {
        b.disabled = true; b.textContent = '…';
        const res = await itz.invoke(a.installed ? 'rbrowser:remove' : 'rbrowser:install', a.id);
        if (!res.ok) itz.toast(res.error || 'Failed');
        else if (!a.installed) itz.toast(res.claude === 'added' ? `Installed on ${a.host}. Restart Claude there to pick it up.` : res.claude === 'missing' ? `Copied to ${a.host}, but Claude Code was not found there.` : `Copied to ${a.host}, but adding it to Claude Code failed.`);
        drawSrv();
      };
      rows.push(r);
    }
    for (const a of kubeList) {
      const r = el(`<div class="crow"><div><b>${esc(a.host)}</b><div class="mono">termctl · ${a.error ? esc(a.error) : a.installed ? (a.outdated ? 'update available' : 'installed') : 'not installed'} · ${a.tabs} SSH terminal${a.tabs > 1 ? 's' : ''}</div></div><span><button class="btn ghost sm"></button></span></div>`);
      const b = r.querySelector('button'); b.textContent = a.installed ? (a.outdated ? 'Update termctl' : 'Remove termctl') : 'Install termctl';
      b.disabled = !!a.error || (!a.installed && !a.node);
      b.onclick = async () => {
        b.disabled = true; b.textContent = '…';
        const res = await itz.invoke(a.installed && !a.outdated ? 'termctl:remove' : 'termctl:install', a.id);
        if (!res.ok) itz.toast(res.error || 'Failed');
        else itz.toast(a.installed && !a.outdated ? `Removed termctl from ${a.host}` : `Installed termctl on ${a.host}`);
        drawSrv();
      };
      rows.push(r);
    }
    l.replaceChildren(...rows);
  };
  drawSrv(); const srvTimer = setInterval(() => { if (!root.isConnected) clearInterval(srvTimer); else drawSrv(); }, 4000);
  root.querySelector('#agb').checked = itz.settings.agentBrowser !== false;
  root.querySelector('#ags').checked = itz.settings.agentSplit !== false;
  root.querySelector('#ags').onchange = (e) => itz.setSettings({ agentSplit: e.target.checked });
  root.querySelector('#agb').onchange = (e) => itz.setSettings({ agentBrowser: e.target.checked });
  root.querySelector('#agcopy').onclick = () => { itz.copy ? itz.copy(TXT) : navigator.clipboard.writeText(TXT); };
  const draw = () => {
    const l = root.querySelector('.clist'); l.innerHTML = '';
    l.appendChild(el('<div class="crow"><div><b>Default</b><div class="mono">always available</div></div></div>'));
    (itz.settings.profiles || []).forEach((p, i) => {
      const r = el(`<div class="crow"><div><b>${esc(p)}</b></div><span><button class="ibtn" data-a="del" title="Remove from the list (saved logins stay on disk)">✕</button></span></div>`);
      r.querySelector('[data-a=del]').onclick = () => { itz.setSettings({ profiles: (itz.settings.profiles || []).filter((_, j) => j !== i) }); draw(); };
      l.appendChild(r);
    });
  };
  root.querySelector('#bpadd').onclick = () => {
    const v = root.querySelector('#bpname').value.trim();
    if (!/^[A-Za-z0-9 _-]{1,24}$/.test(v) || v.toLowerCase() === 'default' || (itz.settings.profiles || []).some((p) => p.toLowerCase() === v.toLowerCase())) return;
    itz.setSettings({ profiles: [...(itz.settings.profiles || []), v] });
    root.querySelector('#bpname').value = ''; draw();
  };
  draw();
  return root;
}

// ---------------------------------------------------------------- pinned URLs
function pins() {
  const root = el(`<div><h3>Pinned URLs</h3><p class="muted">Shown when you click the globe. A pinned tab is locked to its site: the address bar can’t be edited and links to other sites open in your normal browser. Pin the page you are on with the pin button in a browser tab.</p>
    <div class="form"><input id="pname" placeholder="Name (e.g. Grafana prod)"><input id="purl" class="wide" placeholder="https://grafana.example.com/d/abc"><button class="btn" id="padd">Add</button></div><div class="clist"></div></div>`);
  const draw = () => {
    const l = root.querySelector('.clist'); l.innerHTML = '';
    const list = itz.settings.pins || [];
    if (!list.length) l.innerHTML = '<div class="muted">No pinned URLs yet.</div>';
    list.forEach((p, i) => {
      const r = el(`<div class="crow"><div><b>${esc(p.name)}</b><div class="mono">${esc(p.url)}</div></div><span><button class="btn ghost sm" data-a="open">Open</button><button class="ibtn" data-a="del" title="Remove">✕</button></span></div>`);
      r.querySelector('[data-a=open]').onclick = () => { m && m.close(); itz.openBrowser(p.url, { pinned: true }); };
      r.querySelector('[data-a=del]').onclick = () => { itz.setSettings({ pins: list.filter((_, j) => j !== i) }); draw(); };
      l.appendChild(r);
    });
  };
  root.querySelector('#padd').onclick = () => {
    let url = root.querySelector('#purl').value.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) url = (/^(localhost|\d+\.\d+\.\d+\.\d+)/.test(url) ? 'http://' : 'https://') + url;
    itz.setSettings({ pins: [...(itz.settings.pins || []), { name: root.querySelector('#pname').value.trim() || itz.hostOf(url), url }] });
    root.querySelector('#pname').value = ''; root.querySelector('#purl').value = '';
    draw();
  };
  draw();
  return root;
}

itz.on('settings-open', open);
})();
