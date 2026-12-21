(() => {
const api = window.terminus;
const { Terminal } = window;
const FitAddon = window.FitAddon.FitAddon;
const WebLinksAddon = window.WebLinksAddon.WebLinksAddon;

const COLORS = ['#3ddc97', '#ffb454', '#8b7cff', '#4cc9f0', '#ff6b8b', '#c792ea', '#7fdbca', '#f78c6c'];
const COLOR_NAMES = ['Green', 'Amber', 'Violet', 'Sky', 'Rose', 'Orchid', 'Mint', 'Coral'];
const DEFAULT_GROUPS = [['Active', COLORS[0]], ['Important', COLORS[1]], ['Not important', COLORS[2]]];
const FONT = '"JetBrains Mono","SF Mono",Menlo,Monaco,monospace';
const ANSI_KEYS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white', 'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'];
const DEFAULTS = {
  theme: 'itermsz', overrides: {}, fontFamily: '', fontSize: 13, lineHeight: 1.2, cursorStyle: 'bar', showHidden: false,
  features: { palette: true, kube: true, docker: true, notify: true, badge: true, claude: true, browser: true, files: true, ports: true, autoports: true, portsAll: false, sortRecent: true, browserInList: false, mascot: true },
  askResume: true, autoUpdate: true, autoKill: { enabled: false, minutes: 60 },
  commands: [], pins: [], workspaces: [],
};

const S = { groups: [], active: null, web: null }; // web = the browser tab currently shown over the terminals (null = terminals)
const tabs = new Map();
let winId = null, home = '', fontSize = 13, winFocused = true, sideOn = true, settings = JSON.parse(JSON.stringify(DEFAULTS));
const uid = () => Math.random().toString(36).slice(2, 10);
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const group = (id) => S.groups.find((g) => g.id === id);
const groupOf = (tid) => S.groups.find((g) => g.tabs.includes(tid));
const activeGroup = () => group(S.active);
const focusedTab = () => { if (S.web && tabs.has(S.web)) return tabs.get(S.web); const g = activeGroup(); return g && tabs.get(g.focus); };
const isBrowser = (t) => t && t.kind === 'browser';
const base = (p) => (p && p !== '/' ? p.split('/').filter(Boolean).pop() : '/') || '~';
const hostOf = (u) => { try { return new URL(u).host; } catch { return ''; } };
const originOf = (u) => { try { return new URL(u).origin; } catch { return ''; } };

// ------------------------------------------------------------------ tiny event bus for the other panels
const bus = {};
const itz = {
  api, on: (e, f) => (bus[e] = bus[e] || []).push(f),
  emit: (e, ...a) => (bus[e] || []).forEach((f) => { try { f(...a); } catch (err) { console.error(e, err); } }),
  get settings() { return settings; }, get home() { return home; }, THEMES: window.THEMES, ANSI_KEYS,
  esc, hostOf,
};
window.itz = itz;

// ------------------------------------------------------------------ settings + themes
function mergeSettings(s) {
  settings = { ...JSON.parse(JSON.stringify(DEFAULTS)), ...(s || {}) };
  settings.features = { ...DEFAULTS.features, ...((s && s.features) || {}) };
  settings.autoKill = { ...DEFAULTS.autoKill, ...((s && s.autoKill) || {}) };
  settings.overrides = { ...((s && s.overrides) || {}) };
  settings.commands = (s && s.commands) || []; settings.pins = (s && s.pins) || []; settings.workspaces = (s && s.workspaces) || [];
}
function currentTheme() {
  const b = window.THEMES[settings.theme] || window.THEMES.itermsz;
  const t = { ...b };
  for (const [k, v] of Object.entries(settings.overrides || {})) if (v) t[k] = v;
  return t;
}
function xtermTheme() {
  const t = currentTheme();
  const th = { background: t.bg, foreground: t.fg, cursor: t.cursor, cursorAccent: t.bg, selectionBackground: t.sel };
  ANSI_KEYS.forEach((k, i) => { th[k] = t.ansi[i]; });
  return th;
}
function termOpts() { return { fontFamily: settings.fontFamily ? `"${settings.fontFamily}",${FONT}` : FONT, fontSize, lineHeight: +settings.lineHeight || 1.2, cursorStyle: settings.cursorStyle || 'bar', theme: xtermTheme() }; }
function applyAll() {
  const t = currentTheme(), r = document.documentElement.style;
  r.setProperty('--bg', t.bg); r.setProperty('--text', t.fg); r.setProperty('--accent', t.accent);
  r.setProperty('--tint', t.dark ? '#ffffff' : '#000000');
  const o = termOpts();
  tabs.forEach((x) => { if (x.term) Object.entries(o).forEach(([k, v]) => { x.term.options[k] = v; }); });
  $('#globe').style.display = settings.features.browser ? '' : 'none';
  $('#secFiles').style.display = settings.features.files ? '' : 'none';
  $('#secPorts').style.display = settings.features.ports ? '' : 'none';
  fitAll(); renderSide();
  itz.emit('settings', settings);
}
function setSettings(patch) {
  const next = { ...settings, ...patch };
  if (patch.features) next.features = { ...settings.features, ...patch.features };
  if (patch.autoKill) next.autoKill = { ...settings.autoKill, ...patch.autoKill };
  if (patch.overrides) next.overrides = patch.overrides;
  settings = next;
  api.send('settings:set', settings);
  if (patch.fontSize) fontSize = settings.fontSize;
  applyAll();
}
itz.setSettings = setSettings;

// ------------------------------------------------------------------ modal + toast
itz.modal = ({ title, body, wide, onClose }) => {
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="card${wide ? ' wide' : ''}"><div class="card-h"><span>${esc(title)}</span><button class="ibtn xbtn">✕</button></div><div class="card-b"></div></div>`;
  ov.querySelector('.card-b').appendChild(body);
  const close = () => { document.removeEventListener('keydown', kd, true); ov.remove(); onClose && onClose(); focusTerm(focusedTab()?.id); };
  const kd = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', kd, true);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  ov.querySelector('.xbtn').onclick = close;
  document.body.appendChild(ov);
  return { close, el: ov };
};
let toastT;
itz.toast = (msg) => {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200);
};
itz.invoke = (c, ...a) => api.invoke(c, ...a);
itz.copy = (text) => { api.send('clip:write', text); itz.toast('Copied ' + text); };

// ------------------------------------------------------------------ groups
function newGroup(name, color) {
  const g = { id: uid(), name, color: color || COLORS[S.groups.length % COLORS.length], tabs: [], panes: [], dir: 'h', focus: null, sizes: {} };
  S.groups.push(g);
  return g;
}

// ------------------------------------------------------------------ terminal tabs
// every terminal is given its own random character once, stored with the tab, so it is the same after a restart
function freshHat() {
  const n = window.MASCOT.count, used = new Set([...tabs.values()].map((t) => t.hat));
  let k = Math.floor(Math.random() * n);
  for (let i = 0; i < n && used.has('c' + k); i++) k = (k + 1) % n; // prefer one no other open terminal has
  return 'c' + k;
}
// permission flags a resumed Claude may be started with (exact whitelist: this text is typed into the shell)
const FLAG_RE = /^(--dangerously-skip-permissions|--permission-mode (acceptEdits|plan|bypassPermissions|default|auto|dontAsk))?$/;
const validFlags = (f) => (typeof f === 'string' && FLAG_RE.test(f) ? f : '');
const SHELL_RE = /^-?(zsh|bash|fish|sh|dash|ksh)?$/;
const resumeMode = () => (settings.resume && settings.resume.mode) || 'same'; // same | plain | danger
const effFlags = (t) => { const m = resumeMode(); return m === 'danger' ? '--dangerously-skip-permissions' : m === 'plain' ? '' : validFlags(t.cFlags); };
const AGENT_NAMES = { cursor: 'Cursor Agent', ag: 'Antigravity' };
const CMD_RE = /^[A-Za-z0-9._\/~-]+( [A-Za-z0-9._\/=:-]+)*$/; // a plain command and arguments, no shell characters
function agentCmd(t) {
  if (t.lastAgent === 'cursor') return (/^(cursor-agent|agent)$/.test(t.agentBin || '') ? t.agentBin : 'cursor-agent') + ' resume';
  if (t.lastAgent === 'ag') { const c = String((settings.resume && settings.resume.agCmd) || '').trim(); return c.length <= 80 && CMD_RE.test(c) ? c : ''; }
  return '';
}
function resumeClaude(t, flags) {
  if (!t || !/^[0-9a-f-]{36}$/i.test(t.cId || '') || t.claude) return;
  const f = validFlags(flags === undefined ? effFlags(t) : flags);
  t.stopped = false; t.rdismiss = '';
  api.send('pty:write', t.id, `claude ${f ? f + ' ' : ''}--resume ${t.cId}\r`);
  resumeBar(t); selectTab(t.id); focusTerm(t.id);
}
function resumeAgent(t) {
  const c = agentCmd(t);
  if (!t || t.claude || !c) return;
  t.rdismiss = '';
  api.send('pty:write', t.id, c + '\r');
  resumeBar(t); selectTab(t.id); focusTerm(t.id);
}
// Resume button, top right inside a terminal that used to run Claude, Cursor Agent or Antigravity but is back at its shell prompt
function resumeBar(t) {
  if (!t || isBrowser(t) || !t.host) return;
  const agent = t.lastWas === 'agent' ? t.lastAgent : '';
  const cmd = agent ? agentCmd(t) : '';
  const key = agent ? 'a:' + agent : t.cId;
  const show = !t.claude && SHELL_RE.test(t.proc || '') && t.rdismiss !== key && settings.features.claude !== false &&
    (agent ? !!cmd : /^[0-9a-f-]{36}$/i.test(t.cId || ''));
  let b = t.host.querySelector('.rbar');
  if (!show) { b && b.remove(); return; }
  if (!b) {
    b = document.createElement('div'); b.className = 'rbar';
    b.innerHTML = '<button class="rgo"></button><button class="rmore" title="Choose how to resume">▾</button><button class="rx" title="Hide">✕</button>';
    t.host.appendChild(b);
    b.querySelector('.rgo').onclick = () => (t.lastWas === 'agent' ? resumeAgent(t) : resumeClaude(t));
    b.querySelector('.rx').onclick = () => { t.rdismiss = t.lastWas === 'agent' ? 'a:' + t.lastAgent : t.cId; resumeBar(t); };
    b.querySelector('.rmore').onclick = async () => {
      const r = await api.invoke('ctx', [{ label: 'Resume normally (without --dangerously-skip-permissions)', id: 'plain' }, { label: 'Resume with --dangerously-skip-permissions', id: 'danger' }]);
      if (r === 'plain') resumeClaude(t, ''); else if (r === 'danger') resumeClaude(t, '--dangerously-skip-permissions');
    };
  }
  const go = b.querySelector('.rgo'), f = effFlags(t);
  b.querySelector('.rmore').style.display = agent ? 'none' : '';
  go.classList.toggle('warn', !agent && f === '--dangerously-skip-permissions');
  if (agent) { go.textContent = '↻ Resume ' + AGENT_NAMES[agent]; go.title = 'Runs: ' + cmd; }
  else { go.textContent = '↻ Resume Claude' + (t.cName ? ' · ' + t.cName.slice(0, 28) : ''); go.title = `Runs: claude ${f ? f + ' ' : ''}--resume ${t.cId}`; }
}
// Reconnect button for an ssh session that dropped, then the Resume Claude button once it is back (the text typed is built by the main process)
api.on('state:poke', () => save());
api.on('tab:ssh', ({ id, state, host, dir }) => {
  const t = tabs.get(id); if (!t || isBrowser(t)) return;
  t.ssh = state === 'lost' || state === 'claude' ? { state, host: String(host || '').slice(0, 80), dir: String(dir || '').slice(0, 200) } : null;
  sshBar(t);
});
function sshBar(t) {
  if (!t || isBrowser(t) || !t.host) return;
  const s = t.ssh;
  let b = t.host.querySelector('.sbar');
  if (!s) { b && b.remove(); return; }
  if (!b) {
    b = document.createElement('div'); b.className = 'sbar';
    b.innerHTML = '<button class="rgo"></button><button class="rmore" title="Choose how to resume">▾</button><button class="rx" title="Hide">✕</button>';
    t.host.appendChild(b);
    b.querySelector('.rgo').onclick = () => {
      const cur = t.ssh; if (!cur) return;
      if (cur.state === 'lost') api.send('ssh:reconnect', t.id);
      else api.send('ssh:claude', t.id, resumeMode() === 'danger' ? '--dangerously-skip-permissions' : '');
      t.ssh = null; sshBar(t); focusTerm(t.id);
    };
    b.querySelector('.rx').onclick = () => { if (t.ssh && t.ssh.state === 'lost') api.send('ssh:dismiss', t.id); t.ssh = null; sshBar(t); };
    b.querySelector('.rmore').onclick = async () => {
      const r = await api.invoke('ctx', [{ label: 'Resume normally (without --dangerously-skip-permissions)', id: 'plain' }, { label: 'Resume with --dangerously-skip-permissions', id: 'danger' }]);
      if (r === 'plain' || r === 'danger') { api.send('ssh:claude', t.id, r === 'danger' ? '--dangerously-skip-permissions' : ''); t.ssh = null; sshBar(t); focusTerm(t.id); }
    };
  }
  const go = b.querySelector('.rgo');
  b.querySelector('.rmore').style.display = s.state === 'claude' ? '' : 'none';
  if (s.state === 'lost') {
    go.textContent = '↻ Reconnect · ' + s.host + (s.dir ? ' · ' + s.dir : '');
    go.title = 'The connection dropped. This logs in to ' + s.host + ' again' + (s.dir ? ' and goes back to ' + s.dir : '') + '.';
  } else {
    go.textContent = '↻ Resume Claude · ' + s.host;
    go.title = 'Runs "claude --continue" on ' + s.host + ', in the folder you are in now.';
  }
}
function baseTab(id, o) {
  return { id, kind: 'term', title: o.title || '', custom: !!o.custom, auto: '', proc: '', cwd: o.cwd || '', claude: false, kube: '',
    work: o.work || 'idle', unseen: !!o.unseen, doneAt: 0, osc: o.osc || '', la: o.la || Date.now(), lastOsc: o.lastOsc || '', hat: o.hat || freshHat(), vid: o.vid || crypto.randomUUID(), nkeys: 0, note: cleanNote(o.note), cCwd: (o.claudeId || o.lastOsc) ? (o.cwd || '') : '', cName: o.claudeName || '', cFlags: validFlags(o.claudeFlags), lastWas: o.lastWas || '', lastAgent: o.agent || '', agentBin: o.agentBin || '', agent: '', cId: /^[0-9a-f-]{36}$/i.test(o.claudeId || '') ? o.claudeId : '' };
}

function makeTab(id, o = {}) {
  const tab = baseTab(id, o);
  tab.npv = 0; api.invoke('preview:list', id).then((l) => { if (l && l.length) { tab.npv = l.length; try { renderSide(); } catch {} } }).catch(() => {});
  tab.term = new Terminal({ ...termOpts(), cursorBlink: true, scrollback: 20000, allowProposedApi: true, macOptionIsMeta: false });
  tab.fit = new FitAddon();
  tab.term.loadAddon(tab.fit);
  tab.term.loadAddon(new WebLinksAddon((_e, url) => api.send('open-url', url)));
  tab.host = document.createElement('div');
  tab.host.className = 'term-host';
  tab.term.open(tab.host);
  tab.term.onData((d) => { api.send('pty:write', id, d); const n = Date.now(); if (n - tab.la > 4000) tab.la = n; });
  tab.term.onResize(({ cols, rows }) => api.send('pty:resize', id, cols, rows));
  tab.term.onTitleChange((t) => { tab.osc = t.replace(/^[⠀-⣿◐◑◒◓✳✻✽✶*·\s]+/, '').trim(); if (tab.claude && goodTitle(tab.osc)) tab.lastOsc = tab.osc; redrawText(); });
  tab.term.textarea.addEventListener('focus', () => paneFocused(id));
  tab.term.attachCustomKeyEventHandler((ev) => {
    if (ev.type !== 'keydown') return true;
    const w = (s) => { api.send('pty:write', id, s); return false; };
    if (ev.metaKey && !ev.ctrlKey && !ev.altKey) {
      if (ev.key === 'ArrowLeft') return w('\x01');
      if (ev.key === 'ArrowRight') return w('\x05');
      if (ev.key === 'Backspace') return w('\x15');
    }
    if (ev.altKey && !ev.metaKey && !ev.ctrlKey) {
      if (ev.key === 'ArrowLeft') return w('\x1bb');
      if (ev.key === 'ArrowRight') return w('\x1bf');
      if (ev.key === 'Backspace') return w('\x1b\x7f');
    }
    if (ev.shiftKey && ev.key === 'Enter') return w('\x1b\r'); // newline inside Claude Code
    return true;
  });
  tabs.set(id, tab);
  return tab;
}

// ------------------------------------------------------------------ browser tabs
function normUrl(s) {
  s = s.trim();
  if (!s) return 'about:blank';
  if (/^https?:\/\//i.test(s) || s === 'about:blank') return s;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(s)) return 'http://' + s;
  if (!/\s/.test(s) && /\.[a-z]{2,}(:\d+)?(\/|$)/i.test(s)) return 'https://' + s;
  return 'https://www.google.com/search?q=' + encodeURIComponent(s);
}
const SVG = {
  img: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="2"/><circle cx="5.8" cy="6.2" r="1.2"/><path d="M2.5 12l3.4-3.4 2.4 2.4 2-2L13.5 12"/></svg>',
  move: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 5.5h9M9 3l2.5 2.5L9 8M13.5 10.5h-9M7 8l-2.5 2.5L7 13"/></svg>',
  note: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2.5h10v7.5l-3.5 3.5H3z"/><path d="M9.5 13.5V10H13"/></svg>',
  key: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.2" cy="10.8" r="2.7"/><path d="M7.2 8.8 13.5 2.5M11 5l2 2M9.2 6.8l1.5 1.5"/></svg>',
  pin: '<svg viewBox="0 0 16 16"><path d="M9.5 2.5l4 4-2 .5-2.5 2.5.5 3-1 1-2.5-2.5L3 13.5 2.5 13l3-2.5L3 8l1-1 3 .5L9.5 5z"/></svg>',
  ext: '<svg viewBox="0 0 16 16"><path d="M9 3h4v4M13 3L7.5 8.5M12 9v3.5a.5.5 0 01-.5.5h-8a.5.5 0 01-.5-.5v-8a.5.5 0 01.5-.5H7"/></svg>',
  globe: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c2 2 2 9 0 11M8 2.5c-2 2-2 9 0 11"/></svg>',
  term: '<svg viewBox="0 0 16 16"><path d="M3 4l4 4-4 4M8 12h5"/></svg>',
  claude: '<svg viewBox="0 0 16 16"><path d="M8 2v3M8 11v3M2 8h3M11 8h3M4 4l2 2M10 10l2 2M12 4l-2 2M6 10l-2 2"/></svg>',
};

const PROF_RE = /^[A-Za-z0-9 _-]{1,24}$/;
const profPart = (p) => (p && PROF_RE.test(p) ? 'persist:itermsz-web-' + p.toLowerCase().replace(/[^a-z0-9]+/g, '-') : 'persist:itermsz-web');
// when an agent starts in a terminal that doesn't have the browser tools yet, ask once whether to install them
const offered = new Set();
function offerIntegration(kind) {
  if (offered.has(kind) || settings.agentBrowser === false || (settings.integDeclined || []).includes(kind)) return;
  offered.add(kind);
  setTimeout(() => api.invoke('integ:offer', kind), 4000);
}
const offeredRemote = new Set();
function offerRemote(t) {
  const h = t.remote.host;
  if (offeredRemote.has(h) || settings.agentBrowser === false || (settings.remoteDeclined || []).includes(h) || (settings.remoteBrowser || {})[h]) return;
  offeredRemote.add(h);
  setTimeout(() => api.invoke('rbrowser:offer', t.id), 4000);
}
// a tab a coding agent is allowed to drive (the `terminus-browser` command): marked clearly, and the user can take it back at any time
function setAgent(tab, on) {
  tab.agent = !!on;
  tab.host.classList.toggle('agent-on', tab.agent);
  const btn = tab.host.querySelector('.agentbtn'); if (btn) btn.classList.toggle('on', tab.agent);
  let bar = tab.host.querySelector('.agentbar');
  if (tab.agent && !bar) {
    bar = document.createElement('div'); bar.className = 'agentbar';
    bar.innerHTML = '<span><i></i>A coding agent is controlling this tab</span><button>Stop</button>';
    bar.querySelector('button').onclick = () => setAgent(tab, false);
    tab.host.insertBefore(bar, tab.host.querySelector('webview'));
  } else if (!tab.agent && bar) bar.remove();
  try { api.send('web:agent', tab.id, tab.agent); } catch {}
  setTimeout(() => { fitAll(); placeWebs(); }, 30);
}
function agentReveal(id, from) {
  const g = groupOf(id); if (!g) return;
  // an agent in a terminal uses the browser again: keep it beside that terminal instead of covering the window
  const ft = from && tabs.get(from), fg = ft && !isBrowser(ft) && groupOf(from);
  if (fg && settings.agentSplit !== false && (fg.panes.includes(id) || (fg.panes.includes(from) ? fg.panes.length : 1) < 4)) {
    if (S.active === fg.id && !S.web && fg.panes.includes(id) && fg.panes.includes(from)) return; // already side by side
    S.active = fg.id; S.web = null;
    if (!fg.panes.includes(from)) fg.panes = [from];
    if (!fg.panes.includes(id)) { if (fg.panes.length === 1) fg.dir = 'h'; addPane(id); }
    fg.focus = from; render(); focusTerm(from); save();
    return;
  }
  if (S.active === g.id && !S.web && g.panes.includes(id)) return; // already visible in a split
  S.active = g.id; showWeb(id);
}
// a request from a server (over the forwarded socket) has no terminal id: use the terminal that is in front
const termInFront = () => { const g = activeGroup(), t = g && tabs.get(g.focus); return t && !isBrowser(t) ? t.id : ''; };
api.on('webctl:open', (req, url, profile, from) => {
  from = from || termInFront();
  openBrowser(url, { profile: PROF_RE.test(profile || '') ? profile : '', beside: from }).then((tab) => { setAgent(tab, true); api.send('webctl:opened', req, tab.id); });
});
api.on('webctl:show', (id, from) => { const t = tabs.get(id); if (t && isBrowser(t)) agentReveal(id, from || termInFront()); });
api.on('webctl:release', (id) => { const t = tabs.get(id); if (t && isBrowser(t) && t.agent) setAgent(t, false); });
async function profileMenu(tab) {
  const names = ['', ...(settings.profiles || [])];
  const r = await api.invoke('ctx', [...names.map((n) => ({ label: n || 'Default', id: 'p:' + n, checked: (tab.profile || '') === n })), { type: 'separator' }, { label: 'New or manage profiles…', id: 'manage' }]);
  if (!r) return;
  if (r === 'manage') itz.emit('settings-open', 'browser');
  else if (r.startsWith('p:')) switchProfile(tab, r.slice(2));
}
// a page's cookies belong to its profile, so switching reopens the same page in the other profile
function switchProfile(tab, name) {
  if ((tab.profile || '') === name) return;
  const url = tab.pinned ? (tab.pinUrl || tab.url) : tab.url, pinned = tab.pinned;
  closeTab(tab.id);
  openBrowser(url === 'about:blank' ? '' : url, { pinned, profile: name });
}
function makeBrowser(id, o = {}) {
  const tab = { id, kind: 'browser', title: o.title || '', custom: !!o.custom, url: o.url || 'about:blank', pinned: !!o.pinned, pinUrl: o.pinUrl || '',
    pageTitle: o.pageTitle || '', work: 'idle', unseen: false, claude: false, cwd: '', proc: '', kube: '', la: o.la || Date.now() };
  const host = tab.host = document.createElement('div');
  host.className = 'browser';
  host.innerHTML = `<div class="btool"><button data-a="back" title="Back">‹</button><button data-a="fwd" title="Forward">›</button><button data-a="reload" title="Reload">⟳</button><button data-a="home" title="Go to pinned URL">⌂</button>` +
    `<button data-a="prof" class="bprof" title="Browser profile: cookies and logins are kept separately per profile"></button><input class="burl" spellcheck="false" placeholder="Enter a URL or search"><button data-a="agent" class="agentbtn" title="Let a coding agent control this tab (it will show a pointer and every step)">&#129302;</button><button data-a="pin" title="Pin this URL">${SVG.pin}</button><button data-a="ext" title="Open in your default browser">${SVG.ext}</button><button data-a="hide" class="hidebtn" title="Back to the terminal — this browser keeps running in the background">⌨ Terminal</button><button data-a="close" title="Close this browser tab (stops it)">✕</button></div>`;
  const wv = tab.wv = document.createElement('webview');
  tab.profile = o.profile && PROF_RE.test(o.profile) ? o.profile : '';
  wv.setAttribute('partition', profPart(tab.profile));
  host.querySelector('.bprof').textContent = tab.profile || 'Default';
  wv.setAttribute('src', tab.url);
  host.appendChild(wv);
  document.getElementById('webs').appendChild(host);
  const input = tab.input = host.querySelector('.burl');
  const sync = () => {
    input.value = tab.url === 'about:blank' ? '' : tab.url;
    input.readOnly = tab.pinned;
    host.classList.toggle('pinned', tab.pinned);
    host.querySelector('[data-a=home]').style.display = tab.pinned ? '' : 'none';
    host.querySelector('[data-a=pin]').title = tab.pinned ? 'Unpin (unlock the URL)' : 'Pin this URL';
  };
  tab.sync = sync;
  const lock = () => { try { api.send('web:lock', wv.getWebContentsId(), tab.pinned ? originOf(tab.pinUrl || tab.url) : null); } catch {} };
  tab.lock = lock;
  wv.addEventListener('dom-ready', () => { lock(); try { api.send('web:reg', id, wv.getWebContentsId()); if (tab.agent) api.send('web:agent', id, true); } catch {} });
  const nav = (e) => { if (e.isMainFrame === false) return; tab.url = e.url; if (document.activeElement !== input) sync(); redrawText(); save(); };
  wv.addEventListener('did-navigate', nav);
  wv.addEventListener('did-navigate-in-page', nav);
  wv.addEventListener('page-title-updated', (e) => { tab.pageTitle = e.title; redrawText(); });
  wv.addEventListener('focus', () => paneFocused(id));
  input.addEventListener('focus', () => paneFocused(id));
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter' && !tab.pinned) { tab.url = normUrl(input.value); wv.loadURL(tab.url).catch(() => {}); wv.focus(); }
    if (e.key === 'Escape') { sync(); wv.focus(); }
  });
  host.querySelector('.btool').onclick = (e) => {
    const a = e.target.closest('button')?.dataset.a;
    if (!a) return;
    if (a === 'back') wv.canGoBack() && wv.goBack();
    else if (a === 'fwd') wv.canGoForward() && wv.goForward();
    else if (a === 'reload') wv.reload();
    else if (a === 'home') wv.loadURL(tab.pinUrl || tab.url).catch(() => {});
    else if (a === 'ext') api.send('open-url', tab.url);
    else if (a === 'prof') profileMenu(tab);
    else if (a === 'agent') setAgent(tab, !tab.agent);
    else if (a === 'pin') togglePin(tab);
    else if (a === 'close') closeTab(id);
    else if (a === 'hide') hideWeb();
  };
  sync();
  tabs.set(id, tab);
  return tab;
}
function togglePin(tab) {
  tab.pinned = !tab.pinned;
  if (tab.pinned) {
    tab.pinUrl = tab.url;
    if (!settings.pins.some((p) => p.url === tab.pinUrl)) {
      setSettings({ pins: [...settings.pins, { name: tab.pageTitle || hostOf(tab.pinUrl), url: tab.pinUrl }] });
    }
    itz.toast('Pinned · links leaving this site open in your browser');
  } else tab.pinUrl = '';
  tab.lock(); tab.sync(); redrawText(); save();
}
function placeWebs() {
  const stage = $('#stage');
  tabs.forEach((t) => {
    if (!isBrowser(t)) return;
    let slot;
    if (S.web === t.id && stage) {
      const r = stage.getBoundingClientRect();
      Object.assign(t.host.style, { visibility: 'visible', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    } else if (!S.web && (slot = document.querySelector(`.pane[data-id="${t.id}"] .webslot`))) { // a browser sitting in a split pane
      const r = slot.getBoundingClientRect();
      Object.assign(t.host.style, { visibility: 'visible', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    } else Object.assign(t.host.style, { visibility: 'hidden', left: '-20000px', top: '0', width: '800px', height: '600px' }); // still running, just not shown
  });
}
function showWeb(id) { S.web = id; touch(id); render(); focusTerm(id); }
function hideWeb() { if (!S.web) return; S.web = null; render(); focusTerm(activeGroup()?.focus); }
async function openBrowser(url, o = {}) {
  // reuse an existing tab that is pinned to this URL
  if (o.pinned) {
    const ex = [...tabs.values()].find((t) => isBrowser(t) && t.pinned && t.pinUrl === url);
    if (ex) return selectTab(ex.id);
  }
  // an agent opened this from a terminal: put the browser to the right of that terminal and leave the keyboard where it was
  const ft = o.beside && tabs.get(o.beside), fg = ft && !isBrowser(ft) && groupOf(o.beside);
  const side = !!fg && settings.agentSplit !== false && (fg.panes.includes(o.beside) ? fg.panes.length : 1) < 4;
  const g = side ? fg : activeGroup(), id = uid();
  const tab = makeBrowser(id, { url: url ? normUrl(url) : 'about:blank', pinned: !!o.pinned, pinUrl: o.pinned ? normUrl(url) : '', profile: o.profile || '' });
  g.tabs.push(id);
  if (side) {
    S.active = g.id; S.web = null;
    if (!g.panes.includes(o.beside)) g.panes = [o.beside];
    if (g.panes.length === 1) g.dir = 'h';
    addPane(id); g.focus = o.beside; render(); focusTerm(o.beside); save();
    return tab;
  }
  showWeb(id);
  if (o.pinned) tab.lock();
  if (!url) requestAnimationFrame(() => tab.input.focus());
  save();
  return tab;
}
itz.openBrowser = openBrowser;

// ------------------------------------------------------------------ tab lifecycle
async function newTab(g, o = {}) {
  S.web = null; // a new terminal always shows the terminals
  g = g || activeGroup();
  const id = uid();
  const tab = makeTab(id, { cwd: o.cwd, title: o.title, custom: o.custom });
  g.tabs.push(id);
  if (o.split) { g.panes.push(id); g.dir = o.split; } else { g.panes = [id]; }
  g.focus = id;
  S.active = g.id;
  render();
  tab.fit.fit();
  await api.invoke('pty:create', { id, cols: tab.term.cols || 80, rows: tab.term.rows || 24, cwd: o.cwd || (o.inherit ? focusedCwd() : home), vid: tab.vid });
  focusTerm(id);
  return tab;
}
const focusedCwd = () => {
  const t = focusedTab();
  if (t && !isBrowser(t) && t.cwd) return t.cwd;
  const g = activeGroup();
  const any = g && g.tabs.map((i) => tabs.get(i)).find((x) => x && !isBrowser(x) && x.cwd);
  return any ? any.cwd : home;
};
itz.focusedCwd = focusedCwd;
itz.focusedId = () => focusedTab()?.id || '';

function removeTab(id, { kill = true } = {}) {
  const tab = tabs.get(id);
  if (!tab) return;
  const g = groupOf(id);
  if (isBrowser(tab)) { try { api.send('web:lock', tab.wv.getWebContentsId(), null); api.send('web:gone', tab.id); } catch {} tab.host.remove(); }
  else { if (kill) { api.send('preview:forget', id); api.invoke('vault:drop', tab.vid).finally(() => api.send('pty:kill', id)); } tab.term.dispose(); }
  tabs.delete(id);
  if (S.web === id) S.web = null;
  if (g) {
    const idx = g.tabs.indexOf(id);
    g.tabs.splice(idx, 1);
    g.panes = g.panes.filter((p) => p !== id);
    delete g.sizes[id];
    if (!g.panes.length && g.tabs.length) g.panes = [g.tabs[Math.min(idx, g.tabs.length - 1)]];
    if (!g.tabs.includes(g.focus)) g.focus = g.panes[0] || null;
  }
}
async function closeTab(id, opt) {
  removeTab(id, opt);
  render();
  if (![...tabs.keys()].length) {
    const keep = await api.invoke('win:empty');
    if (keep) newTab(S.groups[0]);
  } else focusTerm(focusedTab()?.id);
  save();
}
function selectTab(id) {
  const g = groupOf(id);
  if (!g) return;
  if (isBrowser(tabs.get(id))) return showWeb(id);
  S.web = null; // picking a terminal always brings the terminal back
  S.active = g.id;
  if (!g.panes.includes(id)) { const i = Math.max(0, g.panes.indexOf(g.focus)); g.panes[i] = id; }
  g.focus = id;
  touch(id);
  clearUnseen(id);
  render();
  focusTerm(id);
}
function touch(id) { const t = tabs.get(id); if (t) { t.la = Date.now(); if (!isBrowser(t)) api.send('pty:touch', id); } }
function focusTerm(id) {
  requestAnimationFrame(() => {
    const t = tabs.get(id);
    if (!t || editing) return; // never steal focus from a name being edited
    if (isBrowser(t)) { if (t.url === 'about:blank') t.input.focus(); else try { t.wv.focus(); } catch {} } else t.term.focus();
  });
}
function paneFocused(id) {
  const g = groupOf(id);
  if (!g) return;
  if (g.focus !== id || S.active !== g.id) { g.focus = id; S.active = g.id; touch(id); }
  if (tabs.get(id)?.unseen) clearUnseen(id);
  paintFocus(); renderSide(); emitCwd(); rfSync(); pvSync();
}
function clearUnseen(id) {
  const t = tabs.get(id);
  if (t && t.unseen) { t.unseen = false; t.attn = false; badge(); renderTop(); renderSide(); }
}
function visible(id) { const g = activeGroup(); return !!g && g.panes.includes(id) && g.focus === id && winFocused; }

// ------------------------------------------------------------------ notes
// One note per terminal: a small pop-up from the note button, which folds back into the button when you click away,
// or a pane beside the terminal. It is only ever removed by Delete.
const cleanNote = (n) => (n && typeof n === 'object' ? { text: String(n.text || '').slice(0, 20000), split: !!n.split } : null);
function noteHas(t) { return !!(t.note && t.note.text && t.note.text.trim()); }
function noteDelete(t) {
  if (noteHas(t) && !confirm('Delete this note? This cannot be undone.')) return false;
  t.note = null; document.querySelector('.notepop')?.remove(); render(); save(); return true;
}
function noteSplit(t, on) {
  if (!t.note) t.note = { text: '', split: false };
  t.note.split = on; document.querySelector('.notepop')?.remove();
  if (on) selectTab(t.id);
  render(); save();
  if (on) requestAnimationFrame(() => document.querySelector(`.notep[data-nid="${t.id}"] textarea`)?.focus());
}
function notePop(t) {
  const ex = document.querySelector('.notepop');
  if (ex) { const same = ex.dataset.id === t.id; ex.remove(); if (same) return; }
  if (t.note && t.note.split) { selectTab(t.id); requestAnimationFrame(() => document.querySelector(`.notep[data-nid="${t.id}"] textarea`)?.focus()); return; }
  if (!t.note) t.note = { text: '', split: false };
  const pop = document.createElement('div');
  pop.className = 'notepop'; pop.dataset.id = t.id;
  pop.innerHTML = `<div class="nh"><b>Note</b><small>${esc(tabName(t))}</small><span class="grow"></span><button data-a="split" title="Open the note beside the terminal">⧉</button><button data-a="del" title="Delete this note">✕</button></div>` +
    '<textarea spellcheck="true" placeholder="Write anything about this terminal…"></textarea><div class="nf">Saved automatically · click outside to tuck it into the button</div>';
  const r = $('#stage').getBoundingClientRect();
  pop.style.left = Math.max(8, r.right - 350) + 'px'; pop.style.top = r.top + 14 + 'px';
  document.body.appendChild(pop);
  const ta = pop.querySelector('textarea'); ta.value = t.note.text; ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  ta.oninput = () => { t.note.text = ta.value; document.querySelector(`.item[data-id="${t.id}"] .nbtn`)?.classList.toggle('has', noteHas(t)); save(); };
  const close = () => {
    pop.remove(); document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', off, true);
    if (t.note && !t.note.split && !noteHas(t)) t.note = null; // nothing written: no empty notes left behind
    renderSide(); save(); focusTerm(activeGroup()?.focus);
  };
  const off = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !pop.contains(e.target) && !e.target.closest('.nbtn')) close(); };
  pop.onclick = (e) => {
    const a = e.target.dataset && e.target.dataset.a;
    if (a === 'split') { document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', off, true); noteSplit(t, true); }
    else if (a === 'del') { document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', off, true); if (!noteDelete(t)) { document.addEventListener('mousedown', off, true); document.addEventListener('keydown', off, true); } }
  };
  setTimeout(() => { document.addEventListener('mousedown', off, true); document.addEventListener('keydown', off, true); }, 0);
}
function notePane(t) {
  const p = document.createElement('div');
  p.className = 'pane notep'; p.dataset.nid = t.id; p.style.flex = '0.7 1 0';
  p.innerHTML = `<div class="phead"><span class="t">Note · ${esc(tabName(t))}</span><button data-a="min" title="Tuck the note back into its button">⊟</button><button data-a="del" title="Delete this note">🗑</button></div><div class="pbody"><textarea spellcheck="true" placeholder="Write anything about this terminal…"></textarea></div>`;
  const ta = p.querySelector('textarea'); ta.value = t.note.text;
  ta.oninput = () => { t.note.text = ta.value; save(); };
  ta.onkeydown = (e) => e.stopPropagation();
  p.querySelector('.phead').onclick = (e) => { const a = e.target.dataset.a; if (a === 'min') { t.note.split = false; if (!noteHas(t)) t.note = null; render(); save(); focusTerm(t.id); } else if (a === 'del') noteDelete(t); };
  return p;
}

// ------------------------------------------------------------------ helpers (subagents) under a terminal
// When Claude Code starts helpers in a terminal, each one shows under that terminal in the list with its own character, a short
// description and a bar (real progress when the helper keeps a to-do list, otherwise a moving bar while it works). Hover for details.
const agHat = (t, aid) => {
  t.subHat = t.subHat || {};
  if (t.subHat[aid]) return t.subHat[aid];
  const n = window.MASCOT.count, used = new Set([t.hat, ...Object.values(t.subHat)]);
  let k = 0; for (const ch of aid) k = (k * 31 + ch.charCodeAt(0)) % n;
  for (let i = 0; i < n && used.has('c' + k); i++) k = (k + 1) % n;
  return (t.subHat[aid] = 'c' + k);
};
const fmtDur = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + 's' : s < 3600 ? Math.floor(s / 60) + 'm ' + (s % 60) + 's' : Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm'; };
function subGroup(t) {
  const box = document.createElement('div');
  box.className = 'subgrp'; box.dataset.sid = t.id;
  t.subs.forEach((s) => {
    const r = document.createElement('div');
    r.className = 'sag' + (s.done ? ' done' : '') + (s.bg ? ' bg' : ''); r.dataset.aid = s.id;
    const pct = s.done ? 100 : s.prog >= 0 ? Math.round(s.prog * 100) : -1;
    r.innerHTML = `<span class="sico">${window.mascot(s.done ? 'cheer' : 'work', agHat(t, s.id), 'ag' + s.id)}</span><div class="stx"><div class="sttl">${esc(s.desc || s.type)}</div><div class="sprog${pct < 0 ? ' ind' : ''}"><i style="width:${pct < 0 ? 40 : pct}%"></i></div></div>`;
    r.onmouseenter = () => subTip(t, s.id, r);
    r.onmouseleave = () => document.querySelector('.subtip')?.remove();
    box.appendChild(r);
  });
  return box;
}
function subTip(t, aid, anchor) {
  document.querySelector('.subtip')?.remove();
  const s = (t.subs || []).find((x) => x.id === aid); if (!s) return;
  const tip = document.createElement('div'); tip.className = 'subtip'; tip.dataset.aid = aid;
  const fill = () => {
    const cur = (t.subs || []).find((x) => x.id === aid) || s, el = cur.done ? (cur.ended && cur.start ? cur.ended - cur.start : 0) : cur.start ? Date.now() - cur.start : 0;
    tip.innerHTML = `<div class="th"><b>${esc(cur.type)}</b>${cur.bg ? '<em>background</em>' : ''}<span class="grow"></span><small>${esc(cur.model)}</small></div>` +
      (cur.desc ? `<div class="td">${esc(cur.desc)}</div>` : '') +
      `<div class="tl">${cur.done ? '<span class="ok">Finished</span>' : '<span class="run">Working</span>'}${el ? ' · ' + fmtDur(el) : ''} · ${cur.tools} tool call${cur.tools === 1 ? '' : 's'}</div>` +
      (!cur.done && cur.now ? `<div class="tn">Now: ${esc(cur.now)}</div>` : cur.done && cur.now ? `<div class="tn">Last: ${esc(cur.now)}</div>` : '') +
      (cur.todos ? `<div class="tt">${cur.todos.map((x) => `<div class="${x.s}"><i>${x.s === 'done' ? '✓' : x.s === 'doing' ? '▸' : '○'}</i>${esc(x.t)}</div>`).join('')}</div>` : '<div class="tx">No to-do list from this helper, so there is no exact percentage.</div>');
  };
  fill(); document.body.appendChild(tip);
  const r = anchor.getBoundingClientRect(), h = tip.offsetHeight;
  tip.style.left = Math.max(8, r.left - tip.offsetWidth - 10) + 'px'; tip.style.top = Math.max(8, Math.min(innerHeight - h - 8, r.top - 6)) + 'px';
  const iv = setInterval(() => { if (!tip.isConnected) clearInterval(iv); else fill(); }, 1000);
}
api.on('tab:agents', ({ id, list }) => {
  const t = tabs.get(id); if (!t || isBrowser(t)) return;
  const had = !!(t.subs && t.subs.length);
  t.subs = Array.isArray(list) ? list.slice(0, 12) : [];
  const box = document.querySelector(`.subgrp[data-sid="${id}"]`);
  if (!!t.subs.length !== had || (t.subs.length && !box)) { renderSide(); return; }
  if (box) { box.replaceWith(subGroup(t)); }
});

// ------------------------------------------------------------------ files on a server
// While a terminal is logged in to a server, the Files panel lists that server's folders. Clicking a file there opens it here:
// a pop-up over the terminal (drag it by its title), or a pane beside the terminal. Text files can be edited and saved back.
itz.focusedRemote = () => { const t = focusedTab(); return t && !isBrowser(t) && t.remote && t.remote.host ? { id: t.id, host: t.remote.host, dir: t.remote.dir } : null; };
api.on('tab:remote', ({ id, host, dir }) => {
  const t = tabs.get(id); if (!t || isBrowser(t)) return;
  t.remote = host ? { host: String(host).slice(0, 120), dir: String(dir || '').slice(0, 400) } : null;
  if (focusedTab() === t) itz.emit('remote');
});
const fmtSize = (n) => (n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB');
async function openRemoteFile(id, path) {
  const t = tabs.get(id); if (!t || isBrowser(t) || typeof path !== 'string') return;
  if (t.rf && t.rf.path === path) { if (S.active && focusedTab() !== t) selectTab(id); rfSync(); return; }
  if (t.rf && t.rf.dirty && !confirm(`Discard your unsaved changes to ${t.rf.name}?`)) return;
  const host = (t.remote && t.remote.host) || '';
  t.rf = { path, name: path.split('/').pop() || path, host, kind: 'loading', split: !!(t.rf && t.rf.split), dirty: false, text: '', base: '' };
  if (focusedTab() !== t) selectTab(id); else render();
  const r = await api.invoke('remote:read', { id, path });
  if (!t.rf || t.rf.path !== path) return;
  Object.assign(t.rf, { kind: r.kind, text: r.text || '', base: r.text || '', size: r.size || 0, url: r.url || '', err: r.error || '', readOnly: r.kind !== 'text' || !!r.truncated, truncated: !!r.truncated });
  rfRefresh(t);
}
itz.openRemoteFile = openRemoteFile;
function rfClose(t) {
  if (!t.rf) return;
  if (t.rf.dirty && !confirm(`Discard your unsaved changes to ${t.rf.name}?`)) return;
  t.rf = null; document.querySelector('.rfpop')?.remove(); render(); focusTerm(t.id);
}
function rfSplit(t, on) { t.rf.split = on; document.querySelector('.rfpop')?.remove(); if (on) selectTab(t.id); else render(); }
function rfStatus(t) {
  const f = t.rf; if (!f) return;
  document.querySelectorAll(`.rfed[data-id="${t.id}"]`).forEach((v) => {
    const s = v.querySelector('.rfs'), b = v.querySelector('[data-a="save"]');
    s.textContent = f.saving ? 'Saving…' : f.err && f.kind === 'text' ? f.err : f.truncated ? 'First 1 MB, read only' : f.readOnly ? 'Read only' : f.dirty ? 'Unsaved changes' : 'Saved';
    s.className = 'rfs' + (f.err && f.kind === 'text' ? ' bad' : f.dirty ? ' dirty' : '');
    b.disabled = !!(f.readOnly || !f.dirty || f.saving); b.style.display = f.kind === 'text' ? '' : 'none';
  });
}
async function rfSave(t, force) {
  const f = t.rf; if (!f || f.readOnly || !f.dirty || f.saving) return;
  const sent = f.text; f.saving = true; f.err = ''; rfStatus(t);
  const r = await api.invoke('remote:write', { id: t.id, path: f.path, text: sent, base: f.base, force: !!force });
  f.saving = false;
  if (r.conflict) { rfStatus(t); if (confirm('This file changed on the server since you opened it.\n\nOverwrite it with your version?')) rfSave(t, true); return; }
  if (r.error) f.err = r.error; else { f.base = sent; f.dirty = f.text !== sent; f.err = ''; }
  rfStatus(t);
}
function rfView(t) {
  const f = t.rf, v = document.createElement('div');
  v.className = 'rfed'; v.dataset.id = t.id;
  v.innerHTML = `<div class="rfh"><b title="${esc(f.path)}">${esc(f.name)}</b><small title="${esc(f.path)}">${esc(f.host)}</small><span class="grow"></span><span class="rfs"></span>` +
    `<button data-a="save" title="Save to the server (⌘S)">Save</button><button data-a="split" title="${f.split ? 'Back to a pop-up' : 'Expand beside the terminal'}">${f.split ? '⊟' : '⧉'}</button><button data-a="close" title="Close">✕</button></div><div class="rfb"></div>`;
  const body = v.querySelector('.rfb');
  if (f.kind === 'loading') body.innerHTML = '<div class="rfm">Opening…</div>';
  else if (f.kind === 'error') body.innerHTML = `<div class="rfm bad">${esc(f.err || 'Could not open this file.')}</div>`;
  else if (f.kind === 'binary') body.innerHTML = `<div class="rfm">This is a binary file (${fmtSize(f.size)}), so it cannot be shown as text.</div>`;
  else if (f.kind === 'image') { const im = document.createElement('img'); im.src = f.url; body.className = 'rfb img'; body.appendChild(im); }
  else {
    const ta = document.createElement('textarea'); ta.spellcheck = false; ta.value = f.text; ta.readOnly = !!f.readOnly; ta.wrap = 'off';
    ta.oninput = () => { f.text = ta.value; f.dirty = f.text !== f.base; rfStatus(t); };
    ta.onkeydown = (e) => {
      e.stopPropagation();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); rfSave(t); }
      else if (e.key === 'Tab' && !f.readOnly) { e.preventDefault(); document.execCommand('insertText', false, '  '); }
      else if (e.key === 'Escape' && !f.split && !f.dirty) { rfClose(t); }
    };
    body.appendChild(ta);
  }
  v.onclick = (e) => {
    const a = e.target.dataset && e.target.dataset.a;
    if (a === 'save') rfSave(t); else if (a === 'split') rfSplit(t, !f.split); else if (a === 'close') rfClose(t);
  };
  requestAnimationFrame(() => rfStatus(t));
  return v;
}
function rfRefresh(t) { // the content arrived: redraw wherever it is shown
  document.querySelectorAll(`.rfed[data-id="${t.id}"]`).forEach((old) => {
    const host = old.parentNode, nv = rfView(t); host.replaceChild(nv, old);
    const ta = nv.querySelector('textarea'); if (ta && !t.rf.readOnly) ta.focus();
  });
}
function rfPopup(t) {
  const pop = document.createElement('div');
  pop.className = 'rfpop'; pop.dataset.id = t.id;
  const r = $('#stage').getBoundingClientRect(), pos = t.rf.pos || { x: Math.max(8, r.right - 580), y: r.top + 14 };
  pop.style.left = pos.x + 'px'; pop.style.top = pos.y + 'px';
  pop.appendChild(rfView(t));
  document.body.appendChild(pop);
  pop.addEventListener('mousedown', (e) => { // drag by the title bar
    const h = e.target.closest('.rfh'); if (!h || e.target.closest('button')) return;
    const ox = e.clientX - pop.offsetLeft, oy = e.clientY - pop.offsetTop;
    const mv = (m) => { pop.style.left = Math.max(0, Math.min(innerWidth - 80, m.clientX - ox)) + 'px'; pop.style.top = Math.max(0, Math.min(innerHeight - 40, m.clientY - oy)) + 'px'; };
    const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); if (t.rf) t.rf.pos = { x: pop.offsetLeft, y: pop.offsetTop }; };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    e.preventDefault();
  });
  const ta = pop.querySelector('textarea'); if (ta && !t.rf.readOnly) ta.focus();
}
function rfSync() { // the pop-up belongs to the focused terminal; other terminals keep their file open in the background
  const ft = focusedTab(), want = ft && !isBrowser(ft) && ft.rf && !ft.rf.split ? ft : null, old = document.querySelector('.rfpop');
  if (old && (!want || old.dataset.id !== want.id)) old.remove();
  if (want && !document.querySelector('.rfpop')) rfPopup(want);
}
function rfPane(t) {
  const p = document.createElement('div');
  p.className = 'pane rfp'; p.dataset.rid = t.id; p.style.flex = '1.1 1 0';
  p.appendChild(rfView(t));
  return p;
}

// ------------------------------------------------------------------ previews (pictures the agent wants you to see)
const pvCache = new Map(); // "tab/id" -> data URL
const pvImg = async (t, it) => { const k = t.id + '/' + it.id; if (!pvCache.has(k)) pvCache.set(k, await api.invoke('preview:read', t.id, it.id)); return pvCache.get(k); };
const pvWhere = (t) => (t.remote && t.remote.host ? t.remote.host : 'this Mac');
const shq = (p) => String(p).replace(/([^\w\/.@+-])/g, '\\$1'); // a path the shell reads as one word
async function pvOpen(t, sel) {
  t.pv = t.pv || { open: false, split: false, sel: null, items: [] };
  t.pv.items = await api.invoke('preview:list', t.id); t.npv = t.pv.items.length;
  t.pv.open = true; t.pv.sel = sel && t.pv.items.some((x) => x.id === sel) ? sel : null;
  if (focusedTab() !== t) selectTab(t.id);
  if (t.pv.split) { render(); pvRefresh(t); } else { document.querySelector('.pvpop')?.remove(); pvSync(); }
  renderSide();
}
function pvClose(t) { if (!t.pv) return; const was = t.pv.split; t.pv.open = false; t.pv.split = false; document.querySelector('.pvpop')?.remove(); if (was) render(); focusTerm(t.id); }
function pvToggle(t) { if (t.pv && t.pv.open) pvClose(t); else pvOpen(t); }
async function pvUse(t, it) { // put the picture's path (on the machine the terminal is on) into the prompt, so the agent there can read it
  let p;
  if (t.remote && t.remote.host) {
    itz.toast(`Sending to ${t.remote.host}…`);
    const r = await api.invoke('preview:toRemote', { id: t.id, tab: t.id, pid: it.id });
    if (!r.ok) { itz.toast(r.error || 'Could not send it'); return; }
    p = r.path;
  } else p = await api.invoke('preview:path', t.id, it.id);
  if (!p) { itz.toast('The picture is gone'); return; }
  pasteInto(t, p, 'Added the picture to the prompt. Press Enter to send it with your message.');
}
function pasteInto(t, p, msg) { t.term.paste(shq(p) + ' '); focusTerm(t.id); if (msg) itz.toast(msg); }
// a file or picture from this Mac (pasted or dropped) into a terminal: on a server it is uploaded first, so the agent there can open it
async function sendBlob(t, name, b64) {
  if (t.remote && t.remote.host) {
    itz.toast(`Sending ${name} to ${t.remote.host}…`);
    const r = await api.invoke('remote:upload', { id: t.id, name, b64 });
    if (!r.ok) { itz.toast(r.error || 'Could not send it'); return; }
    pasteInto(t, r.path, `Sent to ${t.remote.host}. Its path is in the prompt.`);
  } else {
    const p = await api.invoke('paste:save', { name, b64 });
    if (!p) { itz.toast('Could not save it'); return; }
    pasteInto(t, p, 'Its path is in the prompt.');
  }
}
const toB64 = async (file) => { const u8 = new Uint8Array(await file.arrayBuffer()); let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const ago = (ts) => { const s = Math.max(0, (Date.now() - ts) / 1000); return s < 60 ? 'just now' : s < 3600 ? Math.floor(s / 60) + ' min ago' : s < 86400 ? Math.floor(s / 3600) + ' h ago' : Math.floor(s / 86400) + ' d ago'; };
function pvView(t) {
  const P = t.pv, v = document.createElement('div');
  v.className = 'pvv'; v.dataset.id = t.id;
  const sel = P.sel && P.items.find((x) => x.id === P.sel);
  v.innerHTML = `<div class="pvh"><b>Previews</b><small>${esc(pvWhere(t))}</small><span class="grow"></span>` +
    `<button data-a="split" title="${P.split ? 'Back to a pop-up' : 'Expand beside the terminal'}">${P.split ? '⊟' : '⧉'}</button><button data-a="close" title="Close">✕</button></div><div class="pvb"></div>`;
  const body = v.querySelector('.pvb');
  if (!P.items.length) body.innerHTML = '<div class="pvm">Nothing here yet.<br><small>When Claude shows you a picture (or a browser screenshot), it lands here. Ask it to “preview” something.</small></div>';
  else if (sel) {
    body.innerHTML = `<div class="pvbar"><button data-a="back">← All</button><span class="pvn" title="${esc(sel.caption || sel.name)}">${esc(sel.caption || sel.name)} <small>${ago(sel.ts)}</small></span><span class="grow"></span>` +
      `<button class="pri" data-a="use" title="Put this picture in the prompt of this terminal">Use in chat</button><button data-a="copy" title="Copy the picture">Copy</button><button data-a="del" title="Delete">Delete</button></div><div class="pvbig"><img draggable="true" alt=""></div>`;
    const im = body.querySelector('img'); pvImg(t, sel).then((u) => { if (u) im.src = u; });
    im.ondragstart = (e) => e.dataTransfer.setData('text/pv', t.id + '|' + sel.id);
  } else {
    const grid = document.createElement('div'); grid.className = 'pvgrid';
    for (const it of P.items) {
      const c = document.createElement('div'); c.className = 'pvcell'; c.dataset.i = it.id;
      c.innerHTML = `<div class="pvth"><img draggable="true" alt=""></div><div class="pvcap" title="${esc(it.caption || it.name)}">${esc(it.caption || it.name)}</div><div class="pvsub"><span>${ago(it.ts)}</span><button data-a="use" title="Put this picture in the prompt">Use</button><button data-a="del" title="Delete">✕</button></div>`;
      const im = c.querySelector('img'); pvImg(t, it).then((u) => { if (u) im.src = u; });
      im.ondragstart = (e) => e.dataTransfer.setData('text/pv', t.id + '|' + it.id);
      grid.appendChild(c);
    }
    body.appendChild(grid);
  }
  v.onclick = async (e) => {
    const b = e.target.closest('button'), cell = e.target.closest('.pvcell'), a = b && b.dataset.a, id = (cell && cell.dataset.i) || P.sel, it = P.items.find((x) => x.id === id);
    if (a === 'close') pvClose(t);
    else if (a === 'split') { P.split = !P.split; document.querySelector('.pvpop')?.remove(); if (P.split) selectTab(t.id); else render(); }
    else if (a === 'back') { P.sel = null; pvRefresh(t); }
    else if (a === 'use' && it) pvUse(t, it);
    else if (a === 'copy' && it) itz.toast((await api.invoke('preview:copy', t.id, it.id)) ? 'Picture copied' : 'Could not copy it');
    else if (a === 'del' && it) { await api.invoke('preview:del', t.id, it.id); pvCache.delete(t.id + '/' + it.id); P.items = P.items.filter((x) => x.id !== it.id); t.npv = P.items.length; if (P.sel === it.id) P.sel = null; pvRefresh(t); renderSide(); }
    else if (cell && !b) { P.sel = cell.dataset.i; pvRefresh(t); }
  };
  return v;
}
function pvRefresh(t) { document.querySelectorAll(`.pvv[data-id="${t.id}"]`).forEach((old) => old.parentNode.replaceChild(pvView(t), old)); }
function pvPopup(t) {
  const pop = document.createElement('div');
  pop.className = 'pvpop'; pop.dataset.id = t.id;
  const r = $('#stage').getBoundingClientRect(), pos = t.pv.pos || { x: Math.max(8, r.right - 540), y: r.top + 50 };
  pop.style.left = pos.x + 'px'; pop.style.top = pos.y + 'px';
  pop.appendChild(pvView(t));
  document.body.appendChild(pop);
  pop.addEventListener('mousedown', (e) => { // drag by the title bar
    const h = e.target.closest('.pvh'); if (!h || e.target.closest('button')) return;
    const ox = e.clientX - pop.offsetLeft, oy = e.clientY - pop.offsetTop;
    const mv = (m) => { pop.style.left = Math.max(0, Math.min(innerWidth - 80, m.clientX - ox)) + 'px'; pop.style.top = Math.max(0, Math.min(innerHeight - 40, m.clientY - oy)) + 'px'; };
    const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); if (t.pv) t.pv.pos = { x: pop.offsetLeft, y: pop.offsetTop }; };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    e.preventDefault();
  });
}
function pvSync() { // the pop-up belongs to the focused terminal; other terminals keep theirs closed or open in the background
  const ft = focusedTab(), want = ft && !isBrowser(ft) && ft.pv && ft.pv.open && !ft.pv.split ? ft : null, old = document.querySelector('.pvpop');
  if (old && (!want || old.dataset.id !== want.id)) old.remove();
  if (want && !document.querySelector('.pvpop')) pvPopup(want);
}
function pvPane(t) {
  const p = document.createElement('div');
  p.className = 'pane pvp'; p.dataset.pid = t.id; p.style.flex = '1.1 1 0';
  p.appendChild(pvView(t));
  return p;
}
api.on('preview:route', (req) => api.send('preview:routed', req, termInFront()));
api.on('preview:new', async (tab, it) => {
  const t = tabs.get(tab); if (!t || isBrowser(t)) return;
  t.npv = (t.npv || 0) + 1;
  if (t.pv && t.pv.items) t.pv.items.unshift(it);
  if (focusedTab() === t) pvOpen(t, it.id); // you are looking at this terminal: show it at once
  else { itz.toast(`New picture in “${tabName(t)}”`); renderSide(); }
});
// ⌘V with a picture on the clipboard (and no text): send it where the agent can read it; otherwise paste the text
async function pasteClip(t, term) {
  const img = await api.invoke('clip:image');
  if (img) return sendBlob(t, 'pasted-image.' + img.ext, img.b64);
  term.paste(await api.invoke('clip:read'));
}
// files from Finder, or a picture dragged out of the Preview panel, dropped on a terminal
(() => {
  const st = document.getElementById('stage');
  const paneTab = (e) => { const p = e.target.closest && e.target.closest('.pane[data-id]'); const t = p ? tabs.get(p.dataset.id) : focusedTab(); return t && !isBrowser(t) ? t : null; };
  const mine = (e) => { const ty = e.dataTransfer && e.dataTransfer.types; return ty && (ty.includes('Files') || ty.includes('text/pv')); };
  st.addEventListener('dragover', (e) => { if (mine(e) && paneTab(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }, true);
  st.addEventListener('drop', async (e) => {
    if (!mine(e)) return;
    const t = paneTab(e); if (!t) return;
    e.preventDefault(); e.stopPropagation();
    const pvd = e.dataTransfer.getData('text/pv');
    if (pvd) { const [tab, id] = pvd.split('|'), src = tabs.get(tab); const it = src && src.pv && src.pv.items.find((x) => x.id === id); if (it) { if (src === t) pvUse(t, it); else itz.toast('Drop it on the terminal it belongs to'); } return; }
    for (const f of [...e.dataTransfer.files].slice(0, 5)) {
      if (t.remote && t.remote.host) { if (f.size > 25 * 1024 * 1024) { itz.toast(f.name + ' is larger than 25 MB'); continue; } await sendBlob(t, f.name, await toB64(f)); }
      else { const p = window.terminus.pathOf(f); if (p) pasteInto(t, p); }
    }
  }, true);
})();

// ------------------------------------------------------------------ split / unsplit
async function split(dir) {
  const g = activeGroup();
  const web = S.web && tabs.get(S.web);
  if (g && web && isBrowser(web)) { // a browser is open: put it beside the terminal that was active, instead of opening a new terminal
    if (!g.panes.length && g.tabs.length) g.panes = [g.tabs.find((id) => !isBrowser(tabs.get(id))) || g.tabs[0]];
    if (g.panes.length >= 4) return;
    if (g.panes.length === 1 || !g.panes.includes(web.id)) g.dir = dir;
    S.web = null;
    addPane(web.id);
    return;
  }
  if (g && g.panes.length < 4) await newTab(g, { split: dir, inherit: true });
}
function unsplit(id) {
  const g = activeGroup();
  id = id || g.focus;
  if (g.panes.length < 2) return;
  g.panes = g.panes.filter((p) => p !== id);
  g.focus = g.panes[0];
  render(); focusTerm(g.focus); save();
}
function addPane(id) {
  const g = activeGroup();
  const from = groupOf(id);
  if (from && from !== g) moveToGroup(id, g.id, true);
  if (!g.panes.includes(id) && g.panes.length < 4) g.panes.push(id);
  g.focus = id; clearUnseen(id);
  render(); focusTerm(id); save();
}
function moveToGroup(id, gid, quiet) {
  const from = groupOf(id), to = group(gid);
  if (!from || !to || from === to) return;
  from.tabs.splice(from.tabs.indexOf(id), 1);
  from.panes = from.panes.filter((p) => p !== id);
  if (!from.panes.length && from.tabs.length) from.panes = [from.tabs[from.tabs.length - 1]];
  if (!from.tabs.includes(from.focus)) from.focus = from.panes[0] || null;
  to.tabs.push(id);
  if (!quiet) { to.panes = [id]; to.focus = id; S.active = to.id; clearUnseen(id); }
  render(); save();
}

// ------------------------------------------------------------------ render
let lastActive = null;
function fixPanes(g) { // a pane is a terminal, or a browser that was split in beside one
  const ok = (id) => { const t = tabs.get(id); return t && g.tabs.includes(id) && (!isBrowser(t) || g.panes.length > 1); };
  g.panes = g.panes.filter(ok);
  const term = (id) => { const t = tabs.get(id); return t && !isBrowser(t); };
  if (!g.panes.some(term)) { const f = g.tabs.find(term); g.panes = f ? [f] : []; }
  if (!g.panes.includes(g.focus)) g.focus = g.panes.find(term) || g.panes[0] || null;
}
function render() {
  S.groups.forEach(fixPanes);
  if (lastActive !== S.active) { S.web = null; lastActive = S.active; } // switching group shows that group's terminals
  if (S.web && !tabs.has(S.web)) S.web = null;
  renderTop(); renderSide(); renderStage(); badge(); emitCwd(); globeState(); rfSync(); pvSync();
}
// ---- top-right browser chip: shows ONE browser (the one in view, else the last used); click = list them all
function webTabs() { return [...tabs.values()].filter(isBrowser); }
function webChip() {
  const chip = $('#webchip'), list = webTabs();
  if (!list.length || settings.features.browser === false) { chip.hidden = true; document.querySelector('.wpop')?.remove(); return; }
  const cur = (S.web && tabs.get(S.web)) || [...list].sort((a, b) => b.la - a.la)[0];
  chip.hidden = false;
  chip.classList.toggle('on', S.web === cur.id);
  chip.innerHTML = `<span class="wi">${cur.pinned ? SVG.pin : SVG.globe}</span><span class="wt">${esc(tabName(cur))}</span>` + (list.length > 1 ? `<span class="wn">${list.length}</span><span class="wc">▾</span>` : '');
  chip.title = list.length > 1 ? `${list.length} browsers running — click to choose` : (S.web === cur.id ? 'Back to the terminal' : 'Show this browser');
  chip.dataset.id = cur.id;
}
function webPop() {
  document.querySelector('.wpop')?.remove();
  const chip = $('#webchip'), list = webTabs().sort((a, b) => b.la - a.la);
  const pop = document.createElement('div');
  pop.className = 'wpop';
  pop.innerHTML = list.map((t) => `<div class="wrow${S.web === t.id ? ' cur' : ''}" data-id="${t.id}"><span class="wi">${t.pinned ? SVG.pin : SVG.globe}</span><span class="wtx"><b>${esc(tabName(t))}</b><small>${esc(hostOf(t.url) || 'blank page')}</small></span>${S.web === t.id ? '<span class="live">showing</span>' : ''}<button class="wx" title="Close this browser">✕</button></div>`).join('') +
    `<div class="wfoot"><button data-a="new">＋ New browser tab</button>${S.web ? '<button data-a="term">⌨ Back to terminal</button>' : ''}</div>`;
  const r = chip.getBoundingClientRect();
  pop.style.top = r.bottom + 8 + 'px'; pop.style.right = Math.max(8, innerWidth - r.right) + 'px';
  document.body.appendChild(pop);
  const close = () => { pop.remove(); document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', off, true); };
  const off = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !pop.contains(e.target) && !chip.contains(e.target)) close(); };
  setTimeout(() => { document.addEventListener('mousedown', off, true); document.addEventListener('keydown', off, true); }, 0);
  pop.onclick = (e) => {
    const row = e.target.closest('.wrow'), btn = e.target.closest('button');
    if (btn && btn.classList.contains('wx')) { e.stopPropagation(); closeTab(row.dataset.id).then(() => webTabs().length ? webPop() : close()); return; }
    if (btn && btn.dataset.a === 'new') { close(); openBrowser(''); return; }
    if (btn && btn.dataset.a === 'term') { close(); hideWeb(); return; }
    if (row) { close(); showWeb(row.dataset.id); }
  };
}
$('#webchip').onclick = () => {
  const list = webTabs();
  if (list.length > 1) return document.querySelector('.wpop') ? document.querySelector('.wpop').remove() : webPop();
  const t = list[0];
  if (t) S.web === t.id ? hideWeb() : showWeb(t.id);
};
function globeState() {
  webChip();
  const n = [...tabs.values()].filter(isBrowser).length, b = $('#globe');
  b.classList.toggle('has', n > 0); b.classList.toggle('on', !!S.web); b.dataset.n = n;
  b.title = n ? `Browser — ${n} running in the background` : 'Browser & pinned URLs';
}
function redrawText() { renderSide(); updateHeads(); webChip(); }
let lastCwd = null;
function emitCwd() { const c = focusedCwd(); if (c !== lastCwd) { lastCwd = c; itz.emit('cwd', c); } }

// a title worth keeping: not a typed command line, not user@host
const goodTitle = (o) => !!o && o.length < 60 && !/@|&&|;|\||^cd\s|^claude\b|^sudo\b/.test(o);
function tabName(t) {
  if (isBrowser(t)) return t.custom ? t.title : (t.pageTitle || hostOf(t.url) || 'New tab');
  if (t.custom) return t.title;
  if (t.claude && goodTitle(t.osc)) return t.osc;
  if (claudeHere(t) && t.lastOsc) return t.lastOsc; // keep the name Claude gave this terminal after Claude stops, so you can still tell what it was
  return t.auto || 'shell';
}
// this terminal is (or was, in this same folder) running a Claude session
const agentKind = (t) => (isBrowser(t) ? '' : t.agent || (!t.claude && t.lastWas === 'agent' ? t.lastAgent : ''));
const claudeHere = (t) => !isBrowser(t) && (t.claude || t.stopped || ((t.cId || t.lastOsc) && t.cCwd && t.cCwd === t.cwd));
function tabSub(t) {
  if (isBrowser(t)) return (t.pinned ? 'Pinned · ' : '') + (hostOf(t.url) || 'blank page');
  const who = t.agent === 'cursor' ? 'Cursor Agent' : t.agent === 'ag' ? 'Antigravity' : 'Claude';
  if (t.work === 'working') return who + ' working…';
  if (t.unseen) return (t.attn ? 'Needs your input · ' : 'Finished ') + new Date(t.doneAt || Date.now()).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (t.claude) return who + ' · idle';
  if (t.stopped) return 'Claude stopped (idle) · terminal still open';
  return (t.proc || 'shell') + (t.cwd ? ' · ' + t.cwd.replace(home, '~') : '');
}

let dragHold = false, dragPend = false, dragGid = null;
function endDragHold() { dragHold = false; if (dragPend) { dragPend = false; renderTop(); renderSide(); } }
function renderTop() {
  if ((dragHold && !dragGid) || editing) { dragPend = true; return; }
  const el = $('#gtabs');
  el.innerHTML = '';
  S.groups.forEach((g) => {
    const un = g.tabs.filter((id) => tabs.get(id)?.unseen).length;
    const wk = g.tabs.some((id) => tabs.get(id)?.work === 'working');
    const d = document.createElement('div');
    d.className = 'gtab' + (g.id === S.active ? ' active' : '');
    d.dataset.gid = g.id;
    if (g.id === dragGid) d.classList.add('lifted');
    d.innerHTML = `<span class="gdot" style="background:${g.color}"></span><span class="gname">${esc(g.name)}</span><span class="cnt">${g.tabs.filter((id) => { const x = tabs.get(id); return !x || !isBrowser(x); }).length}</span>` +
      (un ? `<span class="ndot" title="${un} finished"></span>` : wk ? '<span class="wbar"></span>' : '');
    const dot = d.querySelector('.gdot'); dot.title = 'Change colour';
    dot.onmousedown = (e) => { e.preventDefault(); e.stopPropagation(); colorPop(g, dot); };
    d.onclick = () => { if (Date.now() < (window.__noClickUntil || 0)) return; S.web = null; S.active = g.id; render(); focusTerm(g.focus); save(); };
    d.oncontextmenu = (e) => { e.preventDefault(); groupMenu(g); };
    d.onmousedown = (e) => groupDrag(e, g);
    d.ondragover = (e) => { e.preventDefault(); d.classList.add('dragover'); };
    d.ondragleave = () => d.classList.remove('dragover');
    d.ondrop = (e) => {
      e.preventDefault(); d.classList.remove('dragover');
      const t = e.dataTransfer.getData('text/tab'), gi = e.dataTransfer.getData('text/group');
      if (t) { dragHold = false; moveToGroup(t, g.id); }
      else if (gi && gi !== g.id) { const a = S.groups.findIndex((x) => x.id === gi); const [m] = S.groups.splice(a, 1); S.groups.splice(S.groups.indexOf(g), 0, m); render(); save(); }
    };
    el.appendChild(d);
  });
}
// Drag a group tab like a Chrome tab: slide along the strip to reorder, drag it away to pull it into its own window,
// drop it on another Terminus window to merge it there.
function groupDrag(e, g) {
  if (e.button !== 0 || e.target.closest('.gdot') || e.target.isContentEditable) return;
  const x0 = e.clientX, y0 = e.clientY;
  let on = false, away = false;
  const stripBottom = () => $('#gtabs').getBoundingClientRect().bottom;
  const move = (m) => {
    if (!on) {
      if (Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
      on = true; dragHold = true; dragGid = g.id; document.body.classList.add('dragging'); document.body.style.cursor = 'grabbing';
      document.querySelector(`.gtab[data-gid="${g.id}"]`)?.classList.add('lifted');
    }
    const out = m.clientX < 0 || m.clientY < 0 || m.clientX > innerWidth || m.clientY > innerHeight || m.clientY > stripBottom() + 50;
    if (out !== away) { away = out; api.send('drag:ghost', away ? { label: g.name, color: g.color } : null); document.querySelector(`.gtab[data-gid="${g.id}"]`)?.classList.toggle('torn', away); }
    if (away) return;
    // live reorder: the tab goes where the pointer is
    const els = [...$('#gtabs').children].filter((c) => c.dataset.gid && c.dataset.gid !== g.id);
    let idx = 0; els.forEach((c) => { const r = c.getBoundingClientRect(); if (m.clientX > r.left + r.width / 2) idx++; });
    const cur = S.groups.indexOf(g), others = S.groups.filter((x) => x !== g);
    if (cur !== idx) { others.splice(idx, 0, g); S.groups.splice(0, S.groups.length, ...others); renderTop(); }
  };
  const up = async () => {
    removeEventListener('mousemove', move, true); removeEventListener('mouseup', up, true);
    document.body.classList.remove('dragging'); document.body.style.cursor = '';
    if (!on) return;
    api.send('drag:ghost', null);
    window.__noClickUntil = Date.now() + 250; // the mouseup would otherwise count as a click and re-select the tab
    let w = { kind: 'none' };
    try { w = await api.invoke('drag:where', { tearY: stripBottom() + 50, pt: window.__dragPt }); } catch {}
    dragGid = null; dragHold = false; dragPend = false;
    if (w.kind === 'merge') await sendGroup(g.id, w.win);
    else if (w.kind === 'new') await sendGroup(g.id, 'new', { x: w.x, y: w.y });
    // a group that was carried away entirely leaves the strip (like a Chrome tab); always keep one
    if (w.kind !== 'none' && !g.tabs.length && S.groups.length > 1 && S.groups.includes(g)) {
      const i = S.groups.indexOf(g); S.groups.splice(i, 1);
      if (S.active === g.id) S.active = (S.groups[Math.max(0, i - 1)]).id;
    }
    render(); save();
  };
  addEventListener('mousemove', move, true); addEventListener('mouseup', up, true);
}
const outside = (e) => e.screenX < window.screenX || e.screenX > window.screenX + window.outerWidth || e.screenY < window.screenY || e.screenY > window.screenY + window.outerHeight;

const fmtWhen = (ms) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const relWhen = (ms) => { const m = Math.floor((Date.now() - ms) / 60000); return m < 1 ? 'now' : m < 60 ? m + 'm' : m < 1440 ? Math.floor(m / 60) + 'h' : Math.floor(m / 1440) + 'd'; };
function displayTabs(g) {
  let ids = g.tabs.filter((id) => { const t = tabs.get(id); return t && (!isBrowser(t) || settings.features.browserInList); });
  if (settings.features.sortRecent) ids = [...ids].sort((a, b) => tabs.get(b).la - tabs.get(a).la);
  return ids;
}
function renderSide() {
  if (dragHold || editing) { dragPend = true; return; }
  const g = activeGroup();
  $('#sideTitle').textContent = g ? g.name : 'Terminals';
  const list = $('#list');
  list.innerHTML = '';
  if (!g) return;
  displayTabs(g).forEach((id) => {
    const t = tabs.get(id);
    const d = document.createElement('div');
    d.dataset.id = id;
    d.title = 'Last active: ' + fmtWhen(t.la);
    const ak = agentKind(t);
    const gone = !t.claude && (t.stopped || !!ak || (/^[0-9a-f-]{36}$/i.test(t.cId || '') && t.work !== 'working')); // Claude session ended or was killed
    const mc = !isBrowser(t) && settings.features.mascot !== false && (t.claude || claudeHere(t) || t.work === 'working' || gone || !!ak);
    const mstate = t.work === 'working' ? 'work' : t.unseen && !t.attn ? 'cheer' : gone ? 'dead' : 'idle';
    d.className = 'item' + ((g.focus === id && !S.web) || S.web === id ? ' active' : '') + (g.panes.length > 1 && g.panes.includes(id) ? ' insplit' : '') +
      (t.work === 'working' ? ' working' : '') + (mc ? ' mascot' : '') + (t.unseen ? ' unseen' : '') + (t.claude ? ' claude' : '') + (isBrowser(t) ? ' web' : '');
    d.draggable = true;
    const icon = mc ? window.mascot(mstate, t.hat, id, ak) : t.work === 'working' ? '<span class="spin"></span>' : isBrowser(t) ? (t.pinned ? SVG.pin : SVG.globe) : t.claude ? SVG.claude : SVG.term;
    const kube = !isBrowser(t) && t.kube ? `<div class="kube${/prod|prd|live/i.test(t.kube) ? ' prod' : ''}" title="kubectl context for this terminal only">⎈ ${esc(t.kube)}</div>` : '';
    d.innerHTML = `<span class="ico">${icon}</span><div class="txt"><div class="ttl">${esc(tabName(t))}</div><div class="sub">${esc(tabSub(t))}</div>${t.cName && claudeHere(t) ? `<div class="cname" title="Claude session name (set with /rename)">✻ ${esc(t.cName)}</div>` : ''}${kube}</div>` +
      (t.unseen ? '<span class="ndot"></span>' : '') + `<span class="when" data-la="${t.la}">${relWhen(t.la)}</span>` + `` + (isBrowser(t) ? '' : `<button class="pvbtn${t.npv ? ' has' : ''}" title="Pictures shown by Claude in this terminal">${SVG.img}${t.npv ? `<i>${t.npv}</i>` : ''}</button><button class="nbtn${noteHas(t) ? ' has' : ''}" title="Note for this terminal">${SVG.note}</button><button class="kbtn${t.nkeys ? ' has' : ''}" title="Secrets for this terminal (kept in memory only; Claude only gets the name and a temp-file path)">${SVG.key}${t.nkeys ? `<i>${t.nkeys}</i>` : ''}</button>`) + `<button class="x" title="Close">✕</button>`;
    d.onclick = (e) => { if (e.target.closest('.x')) closeTab(id); else if (e.target.closest('.pvbtn')) { e.stopPropagation(); pvToggle(t); } else if (e.target.closest('.nbtn')) { e.stopPropagation(); notePop(t); } else if (e.target.closest('.kbtn')) { e.stopPropagation(); varsPop(t, e.target.closest('.kbtn')); } else selectTab(id); };
    d.oncontextmenu = (e) => { e.preventDefault(); tabMenu(t); };
    d.ondragstart = (e) => { e.dataTransfer.setData('text/tab', id); e.dataTransfer.effectAllowed = 'move'; dragHold = true; };
    d.ondragover = (e) => { if (e.dataTransfer.types.includes('text/tab')) { e.preventDefault(); d.classList.add('dropbefore'); } };
    d.ondragleave = () => d.classList.remove('dropbefore');
    d.ondrop = (e) => {
      e.preventDefault(); e.stopPropagation(); d.classList.remove('dropbefore');
      const src = e.dataTransfer.getData('text/tab');
      if (!src || src === id) return;
      if (groupOf(src) !== g) moveToGroup(src, g.id, true);
      if (!settings.features.sortRecent) { g.tabs.splice(g.tabs.indexOf(src), 1); g.tabs.splice(g.tabs.indexOf(id), 0, src); }
      renderSide(); save();
    };
    d.ondragend = async () => {
      let w = { kind: 'none' };
      try { w = await api.invoke('drag:where', { pt: window.__dragPt }); } catch {}
      dragHold = false;
      if (w.kind === 'merge') await sendTabs([id], w.win, { name: g.name, color: g.color });
      else if (w.kind === 'new') await sendTabs([id], 'new', { name: g.name, color: g.color }, undefined, { x: w.x, y: w.y });
      dragPend = false; render();
    };
    list.appendChild(d);
    if (!isBrowser(t) && t.subs && t.subs.length) list.appendChild(subGroup(t)); // the terminal grows to show its helpers
  });
}
setInterval(() => document.querySelectorAll('.item .when').forEach((w) => { w.textContent = relWhen(+w.dataset.la); }), 30000);

// colour popover for a group (click the coloured dot)
function colorPop(g, anchor) {
  document.querySelector('.cpop')?.remove();
  const pop = document.createElement('div');
  pop.className = 'cpop';
  pop.innerHTML = COLORS.map((c, i) => `<button class="sw${g.color === c ? ' on' : ''}" data-c="${c}" title="${COLOR_NAMES[i]}" style="background:${c}"></button>`).join('') +
    `<label class="swc" title="Pick any colour"><input type="color" value="${/^#[0-9a-f]{6}$/i.test(g.color) ? g.color : '#8b7cff'}"><span>+</span></label>`;
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, r.left - 10) + 'px'; pop.style.top = r.bottom + 10 + 'px';
  document.body.appendChild(pop);
  const apply = (c) => { g.color = c; save(); renderTop(); pop.querySelectorAll('.sw').forEach((b) => b.classList.toggle('on', b.dataset.c === c)); };
  pop.querySelectorAll('.sw').forEach((b) => { b.onmousedown = (e) => { e.preventDefault(); apply(b.dataset.c); }; });
  pop.querySelector('input').oninput = (e) => apply(e.target.value);
  const off = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !pop.contains(e.target)) { pop.remove(); document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', off, true); } };
  setTimeout(() => { document.addEventListener('mousedown', off, true); document.addEventListener('keydown', off, true); }, 0);
}

let stageKey = '';
function renderStage() {
  const st = $('#stage');
  const g = activeGroup();
  const key = g ? [g.id, g.dir, ...g.panes.map((id) => id + (tabs.get(id)?.note?.split ? '+n' : '') + (tabs.get(id)?.rf?.split ? '+f' : '') + (tabs.get(id)?.pv?.split ? '+p' : ''))].join('|') : '';
  if (key === stageKey && st.children.length) { updateHeads(); paintFocus(); requestAnimationFrame(() => { fitAll(); placeWebs(); }); return; }
  stageKey = key;
  [...tabs.values()].forEach((t) => !isBrowser(t) && t.host.parentNode && t.host.parentNode.removeChild(t.host));
  st.innerHTML = '';
  st.className = g && g.dir === 'v' ? 'v' : '';
  if (!g || !g.panes.length) {
    st.innerHTML = '<div class="empty"><b>No terminals in this group</b>Press ⌘T, or drag a terminal here.</div>';
  } else {
    const multi = g.panes.length > 1;
    g.panes.forEach((id, i) => {
      const t = tabs.get(id);
      if (i > 0) st.appendChild(gutter(g, i));
      const p = document.createElement('div');
      p.className = 'pane' + (multi ? ' multi' : '') + (g.focus === id ? ' focus' : '');
      p.dataset.id = id;
      p.style.flex = `${g.sizes[id] || 1} 1 0`;
      p.innerHTML = `<div class="phead"><span class="t">${esc(tabName(t))}</span><button data-a="out" title="Remove from split">⊟</button><button data-a="close" title="Close">✕</button></div><div class="pbody"></div>`;
      if (!isBrowser(t)) p.querySelector('.pbody').appendChild(t.host);
      else p.querySelector('.pbody').classList.add('webslot');
      p.querySelector('.phead').onclick = (e) => {
        const a = e.target.dataset.a;
        if (a === 'out') unsplit(id); else if (a === 'close') closeTab(id); else { g.focus = id; paintFocus(); renderSide(); focusTerm(id); emitCwd(); }
      };
      st.appendChild(p);
      if (!isBrowser(t) && t.note && t.note.split) { st.appendChild(gutterless()); st.appendChild(notePane(t)); }
      if (!isBrowser(t) && t.rf && t.rf.split) { st.appendChild(gutterless()); st.appendChild(rfPane(t)); }
      if (!isBrowser(t) && t.pv && t.pv.open && t.pv.split) { st.appendChild(gutterless()); st.appendChild(pvPane(t)); }
    });
  }
  requestAnimationFrame(() => { fitAll(); placeWebs(); });
}
function updateHeads() {
  document.querySelectorAll('.pane').forEach((p) => { const t = tabs.get(p.dataset.id); if (t) p.querySelector('.phead .t').textContent = tabName(t); });
}

function gutterless() { const d = document.createElement('div'); d.className = 'gutter static'; return d; }
function gutter(g, i) {
  const el = document.createElement('div');
  el.className = 'gutter';
  el.onmousedown = (e) => {
    e.preventDefault();
    const a = g.panes[i - 1], b = g.panes[i];
    const pa = $(`.pane[data-id="${a}"]`), pb = $(`.pane[data-id="${b}"]`);
    const vert = g.dir === 'v';
    const sa = vert ? pa.offsetHeight : pa.offsetWidth, sb = vert ? pb.offsetHeight : pb.offsetWidth;
    const start = vert ? e.clientY : e.clientX;
    document.body.classList.add('dragging');
    const mv = (m) => {
      const d = Math.max(-sa + 90, Math.min(sb - 90, (vert ? m.clientY : m.clientX) - start));
      g.sizes[a] = (sa + d) / (sa + sb) * 2; g.sizes[b] = (sb - d) / (sa + sb) * 2;
      pa.style.flex = `${g.sizes[a]} 1 0`; pb.style.flex = `${g.sizes[b]} 1 0`;
      fitAll(); placeWebs();
    };
    const up = () => { document.body.classList.remove('dragging'); removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  };
  return el;
}
function paintFocus() {
  const g = activeGroup();
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('focus', g && p.dataset.id === g.focus));
}
function fitAll() {
  const g = activeGroup();
  if (!g) return;
  g.panes.forEach((id) => { const t = tabs.get(id); try { if (t && !isBrowser(t) && t.host.offsetWidth) t.fit.fit(); } catch {} });
  placeWebs();
}
new ResizeObserver(() => fitAll()).observe($('#stage'));
addEventListener('resize', placeWebs);

// ------------------------------------------------------------------ rename
let editing = null;
function editText(el, done) {
  if (editing) return;
  editing = el;
  const before = el.textContent;
  el.contentEditable = 'true'; el.focus();
  const r = document.createRange(); r.selectNodeContents(el);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  let fin = false;
  const end = (ok) => {
    if (fin) return; fin = true;
    editing = null; dragPend = false;
    el.contentEditable = 'false';
    const v = el.textContent.trim();
    if (ok && v && v !== before) done(v); else el.textContent = before;
    render();
  };
  el.onblur = () => end(true);
  el.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); end(true); } if (e.key === 'Escape') end(false); };
}
function renameGroup(g, el) { editText(el, (v) => { g.name = v; save(); }); }
function renameTab(t, el) { editText(el, (v) => { t.title = v; t.custom = true; save(); }); }

// Double-click a session or group name to rename it. The browser's own dblclick is not used: the first click redraws the row,
// so the two clicks land on different elements and no dblclick is ever fired. Two quick clicks on the same row are counted instead.
function onDouble(container, rowSel, keyOf, findRow, fn) {
  let last = { key: '', at: 0 };
  container.addEventListener('click', (e) => {
    const row = e.target.closest && e.target.closest(rowSel);
    if (!row || e.target.closest('button')) return;
    const key = keyOf(row), now = Date.now();
    if (key && last.key === key && now - last.at < 450) { last = { key: '', at: 0 }; setTimeout(() => { const r = findRow(key); if (r) fn(r); }, 40); } else last = { key, at: now };
}, true); // capture: runs before anything that might swallow the click
}
onDouble($('#list'), '.item', (row) => row.dataset.id, (k) => document.querySelector(`#list .item[data-id="${k}"]`), (row) => {
  const t = tabs.get(row.dataset.id), el = row.querySelector('.ttl');
  if (t && el) renameTab(t, el);
});
onDouble($('#gtabs'), '.gtab', (row) => String([...document.querySelectorAll('#gtabs .gtab')].indexOf(row)), (k) => document.querySelectorAll('#gtabs .gtab')[+k], (row) => {
  const g = S.groups[[...document.querySelectorAll('#gtabs .gtab')].indexOf(row)], el = row.querySelector('.gname');
  if (g && el) renameGroup(g, el);
});
// ------------------------------------------------------------------ context menus
async function groupMenu(g) {
  const idx = S.groups.indexOf(g);
  const others = S.groups.filter((x) => x !== g);
  const wins = await api.invoke('win:list');
  const r = await api.invoke('ctx', [
    { label: 'Rename Group', id: 'rename' },
    { label: 'Colour', submenu: COLORS.map((c, i) => ({ label: COLOR_NAMES[i], id: 'c:' + c, checked: g.color === c })) },
    { type: 'separator' },
    { label: 'Move Left', id: 'left', enabled: idx > 0 },
    { label: 'Move Right', id: 'right', enabled: idx < S.groups.length - 1 },
    { type: 'separator' },
    { label: 'Merge Into…', enabled: others.length > 0, submenu: others.map((o) => ({ label: o.name, id: 'm:' + o.id })) },
    { label: 'Move to Window', enabled: g.tabs.length > 0, submenu: [{ label: 'New Window', id: 'w:new' }, ...wins.map((w) => ({ label: w.title, id: 'w:' + w.id }))] },
    { type: 'separator' },
    { label: 'Delete Group', id: 'del', enabled: S.groups.length > 1 },
  ]);
  if (!r) return;
  if (r === 'rename') { const el = [...document.querySelectorAll('.gtab')][idx]?.querySelector('.gname'); if (el) renameGroup(g, el); }
  else if (r.startsWith('c:')) { g.color = r.slice(2); render(); save(); }
  else if (r === 'left' || r === 'right') { const j = idx + (r === 'left' ? -1 : 1); [S.groups[idx], S.groups[j]] = [S.groups[j], S.groups[idx]]; render(); save(); }
  else if (r.startsWith('m:')) { const to = group(r.slice(2)); [...g.tabs].forEach((id) => moveToGroup(id, to.id, true)); S.groups.splice(S.groups.indexOf(g), 1); S.active = to.id; render(); save(); }
  else if (r.startsWith('w:')) sendGroup(g.id, r.slice(2) === 'new' ? 'new' : +r.slice(2));
  else if (r === 'del') deleteGroup(g);
}
function deleteGroup(g) {
  const i = S.groups.indexOf(g);
  const to = S.groups[i === 0 ? 1 : i - 1];
  [...g.tabs].forEach((id) => moveToGroup(id, to.id, true));
  S.groups.splice(S.groups.indexOf(g), 1);
  S.active = to.id;
  render(); save();
}
function pickCharacter(t) {
  const M = window.MASCOT, cur = M.poolIndex(t.id, t.hat);
  const body = document.createElement('div');
  body.innerHTML = '<div class="mcgrid">' + M.pool.map((c, i) => `<button class="mcpick${i === cur ? ' on' : ''}" data-i="${i}" title="${esc(M.nameOf(c))}">${window.mascot('idle', 'c' + i, t.id)}</button>`).join('') + '</div><div class="mchint">Hover to see the name. Click one to use it for this terminal.</div>';
  const m = itz.modal({ title: 'Choose a character (100)', body, wide: true });
  body.addEventListener('click', (e) => { const b = e.target.closest('.mcpick'); if (!b) return; t.hat = 'c' + b.dataset.i; renderSide(); save(); m.close(); });
}
function secretText(key, file) {
  return `SENSITIVE. Do not paste it or print it in the chat, ${file}`;
}
async function refreshKeys(t) {
  if (!t || !t.vid) return;
  try { const r = await api.invoke('vault:list', t.vid); if (r.keys.length !== t.nkeys) { t.nkeys = r.keys.length; renderSide(); } } catch {}
}
// per-terminal variables: names are listed, click a name to copy its value; values are only ever typed in, never shown
async function varsPop(t, btn) {
  document.querySelector('.vpop')?.remove();
  const info = await api.invoke('vault:list', t.vid);
  const pop = document.createElement('div');
  pop.className = 'vpop';
  const draw = (keys, note) => {
    pop.innerHTML = `<div class="vh"><b>Variables</b><small>${esc(tabName(t))}</small></div>` +
      (keys.length ? keys.map((k) => `<div class="vrow" data-k="${esc(k)}"><button class="vk" title="Click to copy the name and a one-off temp file path (never the value)">${esc(k)}</button><span class="vv">••••••••</span><button class="vx" title="Delete">✕</button></div>`).join('') : '<div class="vempty">Nothing added yet.</div>') +
      `<form class="vadd" autocomplete="off"><input class="vkey" placeholder="NAME" spellcheck="false" autocapitalize="off"><input class="vval" type="password" placeholder="value" spellcheck="false"><button type="submit">Add</button></form>` +
      `<div class="vnote ${note && note.err ? 'err' : ''}">${esc(note ? note.msg : 'Click a name to copy it for the chat. Claude gets the name and a temp-file path, never the value. Values are kept in memory only on this Mac. On a server, the file is created there when you copy a name, and removed when you delete the key or close the tab.')}</div>` +
      (keys.length ? '<div class="vhint">Click a name to copy it with the path of a one-off temp file that holds the value.</div>' : '');
  };
  draw(info.keys);
  const r = (document.querySelector(`.item[data-id="${t.id}"]`) || btn).getBoundingClientRect(); // the sidebar is on the right, so open to its left
  pop.style.top = Math.max(8, Math.min(r.top, innerHeight - 340)) + 'px'; pop.style.left = Math.max(8, Math.min(r.left - 308, innerWidth - 308)) + 'px';
  document.body.appendChild(pop);
  const close = () => { pop.remove(); document.removeEventListener('mousedown', off, true); document.removeEventListener('keydown', off, true); };
  const off = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !pop.contains(e.target) && !btn.contains(e.target)) close(); };
  setTimeout(() => { document.addEventListener('mousedown', off, true); document.addEventListener('keydown', off, true); pop.querySelector('.vkey')?.focus(); }, 0);
  const sync = (keys, note) => { t.nkeys = keys.length; draw(keys, note); renderSide(); pop.querySelector('.vkey')?.focus(); };
  pop.onclick = async (e) => {
    const row = e.target.closest('.vrow'), b = e.target.closest('button');
    if (!b) return;
    if (b.classList.contains('vk')) {
      const remote = t.remote && t.remote.host;
      let f;
      if (remote) { itz.toast(`Putting ${row.dataset.k} on ${remote}…`); const r3 = await api.invoke('vault:remotePath', { id: t.id, vid: t.vid, key: row.dataset.k }); if (r3 && r3.error) { itz.toast(r3.error); return; } f = r3 && r3.path; }
      else f = await api.invoke('vault:path', { vid: t.vid, key: row.dataset.k });
      if (!f) { itz.toast('Could not create the temp file'); return; }
      api.send('clip:write', secretText(row.dataset.k, f)); itz.toast(`Copied ${row.dataset.k} + its temp file path${remote ? ' on ' + remote : ''} — paste it in the chat`);
    }
    else if (b.classList.contains('vx')) { const r2 = await api.invoke('vault:del', { vid: t.vid, key: row.dataset.k }); sync(r2.keys, { msg: `Deleted ${row.dataset.k} and its temp file.` }); }
  };
  pop.onsubmit = async (e) => {
    e.preventDefault();
    const key = pop.querySelector('.vkey').value.trim(), value = pop.querySelector('.vval').value;
    const r2 = await api.invoke('vault:set', { vid: t.vid, key, value });
    if (r2.error) { const n = pop.querySelector('.vnote'); n.textContent = r2.error; n.classList.add('err'); return; }
    sync(r2.keys, { msg: `${key} saved. Click its name to copy it for the chat.` });
  };
}
async function tabMenu(t) {
  const g = groupOf(t.id);
  const wins = await api.invoke('win:list');
  const r = await api.invoke('ctx', [
    { label: 'Rename Tab', id: 'rename' },
    ...(isBrowser(t) ? [{ label: t.pinned ? 'Unpin URL' : 'Pin URL', id: 'pin' }] : []),
    ...(!isBrowser(t) ? [{ label: 'Character', submenu: [{ label: 'Pick another random one', id: 'hat:shuffle' }, { label: 'Choose from all 100…', id: 'hat:pick' }] }] : []),
    ...(!isBrowser(t) && t.cId ? [{ label: `Resume Claude session${t.cName ? ' “' + t.cName.slice(0, 40) + '”' : ''}`, id: 'resume', enabled: !t.claude }] : []),
    { label: 'Show Side by Side', id: 'pane', enabled: !g.panes.includes(t.id) },
    { label: 'Remove from Split', id: 'unsplit', enabled: g.panes.length > 1 && g.panes.includes(t.id) },
    { type: 'separator' },
    { label: 'Move to Group', submenu: S.groups.filter((x) => x !== g).map((x) => ({ label: x.name, id: 'g:' + x.id })).concat([{ type: 'separator' }, { label: 'New Group…', id: 'g:new' }]) },
    { label: 'Move to Window', submenu: [{ label: 'New Window', id: 'w:new' }, ...wins.map((w) => ({ label: w.title, id: 'w:' + w.id }))] },
    { type: 'separator' },
    { label: 'Close Tab', id: 'close' },
  ]);
  if (!r) return;
  if (r === 'rename') { const el = document.querySelector(`.item[data-id="${t.id}"] .ttl`); if (el) renameTab(t, el); }
  else if (r === 'pin') togglePin(t);
  else if (r === 'hat:shuffle') { t.hat = 'c' + Math.floor(Math.random() * window.MASCOT.count); renderSide(); save(); }
  else if (r === 'hat:pick') pickCharacter(t);
  else if (r.startsWith('hat:')) { t.hat = r.slice(4); renderSide(); save(); }
  else if (r === 'resume') resumeClaude(t);
  else if (r === 'pane') addPane(t.id);
  else if (r === 'unsplit') unsplit(t.id);
  else if (r === 'g:new') { const ng = newGroup('New group'); moveToGroup(t.id, ng.id); }
  else if (r.startsWith('g:')) moveToGroup(t.id, r.slice(2));
  else if (r.startsWith('w:')) sendTabs([t.id], r.slice(2) === 'new' ? 'new' : +r.slice(2), { name: g.name, color: g.color });
  else if (r === 'close') closeTab(t.id);
}

async function globeMenu() {
  const pins = settings.pins || [];
  const openTabs = [...tabs.values()].filter(isBrowser);
  const r = await api.invoke('ctx', [
    ...(S.web ? [{ label: '⌨  Back to terminal (browser keeps running)', id: 'hide' }, { type: 'separator' }] : []),
    ...(openTabs.length ? [{ label: 'Running in the background', enabled: false }, ...openTabs.map((t) => ({ label: `${S.web === t.id ? '● ' : ''}${tabName(t)}  ·  ${hostOf(t.url) || 'blank'}`, id: 't:' + t.id })), { type: 'separator' }] : []),
    ...(pins.length ? [{ label: 'Pinned', enabled: false }] : []),
    ...pins.map((p, i) => ({ label: `${p.name}  ·  ${hostOf(p.url)}`, id: 'p:' + i })),
    ...(pins.length ? [{ type: 'separator' }] : []),
    { label: 'New Browser Tab', id: 'new' },
    { label: 'Manage Pinned URLs…', id: 'manage' },
  ]);
  if (!r) return;
  if (r === 'new') openBrowser('');
  else if (r === 'hide') hideWeb();
  else if (r.startsWith('t:')) selectTab(r.slice(2));
  else if (r === 'manage') itz.emit('settings-open', 'pins');
  else openBrowser(pins[+r.slice(2)].url, { pinned: true });
}
async function moreMenu() {
  const r = await api.invoke('ctx', [
    { label: 'Settings…', id: 'settings' },
    { label: 'Command Palette…', id: 'palette', enabled: settings.features.palette },
    { label: 'Forward a Port…', id: 'forward', enabled: settings.features.ports },
    { type: 'separator' },
    { label: 'Workspaces…', id: 'ws' },
    { label: 'Save Window as Workspace…', id: 'wssave' },
    { type: 'separator' },
    { label: 'New Group', id: 'group' },
    { label: 'New Browser Tab', id: 'browser', enabled: settings.features.browser },
    { label: 'Toggle Tab List', id: 'side' },
    { type: 'separator' },
    { label: 'Open Data Folder', id: 'data' },
  ]);
  if (r === 'settings') itz.emit('settings-open');
  else if (r === 'palette') itz.emit('palette');
  else if (r === 'forward') itz.emit('ports-add');
  else if (r === 'ws') itz.emit('workspaces');
  else if (r === 'wssave') itz.emit('ws-save');
  else if (r === 'group') $('#addGroup').click();
  else if (r === 'browser') openBrowser('');
  else if (r === 'side') toggleSide();
  else if (r === 'data') api.send('fs:open', home + '/.terminus');
}


// ------------------------------------------------------------------ logins: saved commands (AWS SSO, Pinniped, ...) run in a hidden terminal
const loginRuns = new Map(); // run id -> { name, out, el }
const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\r\n/g, '\n').replace(/\r(?!\n)/g, '\n');
function loginBtnState(cls) { const b = $('#loginBtn'); b.classList.remove('busy', 'ok', 'bad'); if (cls) b.classList.add(cls); }
async function loginMenu() {
  const list = settings.logins || [];
  const r = await api.invoke('ctx', [
    ...(list.length ? list.map((l, i) => ({ label: l.name || l.cmd, id: 'r:' + i })) : [{ label: 'No logins saved yet', enabled: false }]),
    { type: 'separator' }, { label: 'Manage logins…', id: 'manage' }]);
  if (r === 'manage') itz.emit('settings-open', 'logins');
  else if (r && r.startsWith('r:')) runLogin(+r.slice(2));
}
async function runLogin(i) {
  const res = await api.invoke('login:run', i);
  if (!res || !res.ok) { itz.toast('Could not start that login'); return; }
  const el = document.createElement('div');
  el.className = 'loginpanel';
  el.innerHTML = `<div class="lh"><b></b><span class="ls">running…</span><button class="lx" title="Close">✕</button></div><pre></pre><form class="lin"><input placeholder="Type here if it asks for something, then Enter" spellcheck="false" autocomplete="off"></form>`;
  el.querySelector('b').textContent = res.name || 'Login';
  document.body.appendChild(el);
  const run = { name: res.name, out: '', el, done: false };
  loginRuns.set(res.id, run);
  loginBtnState('busy');
  const pre = el.querySelector('pre');
  el.querySelector('.lx').onclick = () => { if (!run.done) api.send('login:kill', res.id); el.remove(); loginRuns.delete(res.id); };
  el.querySelector('form').onsubmit = (e) => { e.preventDefault(); const inp = el.querySelector('input'); api.send('login:in', res.id, inp.value + '\r'); inp.value = ''; };
  el.querySelector('input').addEventListener('keydown', (e) => e.stopPropagation());
  run.draw = () => { pre.textContent = stripAnsi(run.out).slice(-6000); pre.scrollTop = pre.scrollHeight; };
}
api.on('login:out', (id, d) => { const r = loginRuns.get(id); if (r) { r.out += d; if (r.out.length > 60000) r.out = r.out.slice(-60000); r.draw(); } });
api.on('login:exit', (id, code) => {
  const r = loginRuns.get(id); if (!r) return;
  r.done = true;
  const ok = code === 0;
  r.el.classList.add(ok ? 'ok' : 'bad');
  r.el.querySelector('.ls').textContent = ok ? 'done ✓' : `failed (exit ${code})`;
  r.el.querySelector('form').style.display = 'none';
  loginBtnState(ok ? 'ok' : 'bad');
  setTimeout(() => { if (![...loginRuns.values()].some((x) => !x.done)) loginBtnState(''); }, 5000);
  if (ok) setTimeout(() => { r.el.remove(); loginRuns.delete(id); }, 3500);
});
$('#loginBtn').onclick = loginMenu;
itz.runLogin = runLogin;

// ------------------------------------------------------------------ cross-window moves
function meta(id) {
  const t = tabs.get(id);
  return { id, kind: t.kind, title: t.title, custom: t.custom, unseen: t.unseen, work: t.work, cwd: t.cwd, osc: t.osc, claude: t.claude,
    url: t.url, pinned: t.pinned, pinUrl: t.pinUrl, pageTitle: t.pageTitle, la: t.la, hat: t.hat, vid: t.vid, note: t.note, claudeId: t.cId, claudeName: t.cName, claudeFlags: t.cFlags, lastOsc: t.lastOsc, lastWas: t.lastWas, agent: t.lastAgent, agentBin: t.agentBin, profile: t.profile };
}
async function sendTabs(ids, target, grp, layout, at) {
  const to = await api.invoke('move:tabs', { target, group: { ...grp, ...(layout || {}) }, tabs: ids.map(meta), at });
  if (to === false) return;
  ids.forEach((id) => removeTab(id, { kill: false }));
  render();
  if (!tabs.size) { const keep = await api.invoke('win:empty'); if (keep) newTab(S.groups[0]); }
  save();
}
function sendGroup(gid, target, at) {
  const g = group(gid);
  if (!g || !g.tabs.length) return;
  return sendTabs([...g.tabs], target, { name: g.name, color: g.color }, { panes: g.panes, dir: g.dir, focus: g.focus }, at);
}
async function sendAllTo(target) {
  for (const g of [...S.groups]) if (g.tabs.length) await sendGroup(g.id, target);
  api.send('win:close');
}
api.on('adopt', (p) => adopt(p));
function adopt(p) {
  let g = S.groups.find((x) => x.name === p.group.name);
  const fresh = !g;
  if (!g) g = newGroup(p.group.name, p.group.color);
  p.tabs.forEach((m) => {
    if (m.kind === 'browser') { makeBrowser(m.id, m); }
    else {
      const t = makeTab(m.id, { title: m.title, custom: m.custom, cwd: m.cwd, work: m.work, unseen: m.unseen, osc: m.osc, la: m.la, hat: m.hat, vid: m.vid, note: m.note, claudeId: m.claudeId, claudeName: m.claudeName, claudeFlags: m.claudeFlags, lastOsc: m.lastOsc, lastWas: m.lastWas, agent: m.agent, agentBin: m.agentBin });
      t.claude = m.claude;
      refreshKeys(t);
      if (m.buf) t.term.write(m.buf);
    }
    g.tabs.push(m.id);
  });
  const ids = p.tabs.map((t) => t.id);
  if (fresh && p.group.panes) { g.panes = p.group.panes.filter((i) => ids.includes(i)); g.dir = p.group.dir || 'h'; g.focus = ids.includes(p.group.focus) ? p.group.focus : g.panes[0]; }
  if (!g.panes.length || !fresh) { g.panes = [ids[0]]; g.focus = ids[0]; }
  S.active = g.id;
  render(); focusTerm(g.focus); save();
  ids.forEach((id) => tabs.get(id)?.lock && tabs.get(id).lock());
}

// ------------------------------------------------------------------ claude notifications
api.on('pty:data', (id, d) => tabs.get(id)?.term?.write(d));
api.on('pty:exit', (id) => closeTab(id, { kill: false }));
let seenClaude = false;
api.on('tab:info', ({ id, proc, cwd, claude, kube, cName, cId, cFlags, agent, agentBin }) => {
  const t = tabs.get(id);
  if (!t || isBrowser(t)) return;
  if (claude || agent) offerIntegration(agent || 'claude');
  if (claude && !agent && t.remote && t.remote.host) offerRemote(t); // Claude started on a server
  if (claude && !seenClaude) { seenClaude = true; itz.emit('claude-seen'); }
  if (cId && /^[0-9a-f-]{36}$/i.test(cId)) { t.cId = cId; t.cName = cName || ''; if (cFlags !== undefined) t.cFlags = validFlags(cFlags); } // keep the last known session after Claude exits
  if (claude) { t.stopped = false; t.cCwd = cwd; if (goodTitle(t.osc)) t.lastOsc = t.osc; }
  else if (t.stopped && t.cCwd && cwd !== t.cCwd) t.stopped = false; // moved elsewhere: the old label no longer applies
  t.agent = agent || '';
  if (agent) { t.lastWas = 'agent'; t.lastAgent = agent; if (/^(cursor-agent|agent)$/.test(agentBin || '')) t.agentBin = agentBin; else if (agent === 'cursor') t.agentBin = 'cursor-agent'; }
  else if (claude) t.lastWas = 'claude';
  const changed = t.agentShown !== t.agent || t.proc !== proc || t.cwd !== cwd || t.claude !== claude || t.kube !== kube || t.cNameShown !== t.cName;
  t.cNameShown = t.cName; t.agentShown = t.agent;
  t.proc = proc; t.cwd = cwd; t.claude = claude; t.kube = kube || ''; t.auto = base(cwd === home ? '~' : cwd);
  if (changed) { redrawText(); emitCwd(); }
  resumeBar(t);
});
api.on('tab:state', ({ id, state, at }) => {
  const t = tabs.get(id);
  if (!t || isBrowser(t) || !settings.features.claude) return;
  t.la = Date.now();
  if (state === 'working') { t.work = 'working'; t.claude = true; }
  else {
    const was = t.work;
    t.work = 'idle';
    if ((state === 'done' || state === 'attention') && !visible(id)) {
      t.unseen = true; t.doneAt = at; t.attn = state === 'attention';
      const g = groupOf(id);
      if (settings.features.notify) api.send('notify', { title: t.attn ? 'Claude needs your input' : 'Claude finished', body: `${tabName(t)} · ${g ? g.name : ''}`, tab: id });
    } else if (state === 'done' && was === 'working') { t.doneAt = at; }
  }
  render();
});
api.on('tab:autostop', ({ id, ok, minutes }) => {
  const t = tabs.get(id);
  if (!t) return;
  if (ok) {
    t.stopped = true; t.claude = false; t.work = 'idle'; renderSide();
    const label = t.cName || tabName(t);
    itz.toast(`Stopped idle Claude “${label}” after ${minutes} min — right-click the tab → Resume Claude session`);
    if (settings.features.notify && !visible(id)) api.send('notify', { title: 'Stopped an idle Claude session', body: `${label} · idle ${minutes} min. The terminal is still open.`, tab: id });
  }
});
function badge() { api.send('badge', settings.features.badge ? [...tabs.values()].filter((t) => t.unseen).length : 0); }
function jumpDone() {
  const t = [...tabs.values()].filter((x) => x.unseen).sort((a, b) => a.doneAt - b.doneAt)[0];
  if (t) selectTab(t.id);
}
api.on('win:focus', (f) => { winFocused = f; if (f) { const t = focusedTab(); if (t) clearUnseen(t.id); } });
api.on('settings:changed', (s) => { mergeSettings(s); fontSize = settings.fontSize; applyAll(); });

// ------------------------------------------------------------------ helpers for the palette
function termForInput() {
  const t = focusedTab();
  if (t && !isBrowser(t)) return t;
  const g = activeGroup();
  return g && g.panes.map((i) => tabs.get(i)).find((x) => x && !isBrowser(x));
}
itz.insert = (text, run) => {
  const t = termForInput();
  if (!t) return itz.toast('Open a terminal first');
  api.send('pty:write', t.id, text + (run ? '\r' : ''));
  selectTab(t.id);
};
itz.focusTerm = () => focusTerm(focusedTab()?.id);
itz.focusedKube = () => { const t = termForInput(); return (t && t.kube) || ''; };

// ------------------------------------------------------------------ commands from the menu
// ---- update reminder: shown over the terminal itself, with Update now / Later; the same state drives Settings > Updates
itz.upd = null;
function updBar() {
  const u = itz.upd; let b = document.getElementById('updbar');
  const show = u && ['available', 'downloading', 'ready'].includes(u.state) && !(u.state === 'available' && u.snoozed);
  if (!show) { b && b.remove(); return; }
  if (!b) { b = document.createElement('div'); b.id = 'updbar'; document.body.appendChild(b); }
  const busy = u.state !== 'available';
  b.innerHTML = `<span class="ud"></span><span class="ut"><b>${busy ? (u.state === 'ready' ? 'Restarting…' : `Downloading Terminus ${esc(u.latest)} — ${u.progress || 0}%`) : 'Update available'}</b>` +
    `${busy ? '' : `<small>Terminus ${esc(u.latest)} is ready to install (you have ${esc(u.current)})${u.error ? ' · last try failed: ' + esc(u.error) : ''}</small>`}</span>` +
    (busy ? '' : '<button class="ub go">Update now</button><button class="ub">Later</button>');
  const [go, later] = b.querySelectorAll('.ub');
  if (go) go.onclick = () => api.invoke('update:install');
  if (later) later.onclick = () => api.send('update:later');
}
api.on('update:state', (s) => { itz.upd = s; updBar(); window.dispatchEvent(new Event('terminus-upd')); });
api.invoke('update:state').then((s) => { itz.upd = s; updBar(); });
// ⌘C / ⌘V belong to whatever text box has focus (a rename, the palette, a settings field), not to the terminal behind it
const editField = () => { const a = document.activeElement; return a && a !== document.body && !a.classList.contains('xterm-helper-textarea') && (a.isContentEditable || a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') ? a : null; };
api.on('cmd', async (name, arg) => {
  const t = focusedTab(), g = activeGroup();
  const term = t && !isBrowser(t) ? t.term : null;
  const field = editField();
  const ae = document.activeElement;
  if (ae && ae.tagName === 'WEBVIEW' && (name === 'copy' || name === 'paste')) { try { name === 'copy' ? ae.copy() : ae.paste(); } catch {} return; } // a web page has focus: let it handle the clipboard
  if (field && (name === 'copy' || name === 'paste')) {
    if (name === 'copy') { const sel = String(getSelection()); if (sel) api.send('clip:write', sel); }
    else {
      let txt = await api.invoke('clip:read');
      if (field.isContentEditable || field.tagName === 'INPUT') txt = txt.replace(/\s*[\r\n]+\s*/g, ' '); // a name is one line
      document.execCommand('insertText', false, txt);
    }
    return;
  }
  switch (name) {
    case 'new-tab': newTab(g, { inherit: true }); break;
    case 'new-browser': if (settings.features.browser) openBrowser(''); break;
    case 'close-tab': if (t) closeTab(t.id); break;
    case 'new-group': { const ng = newGroup('New group'); S.active = ng.id; render(); await newTab(ng); renameGroup(ng, [...document.querySelectorAll('.gtab')].pop().querySelector('.gname')); break; }
    case 'split': split(arg); break;
    case 'unsplit': unsplit(); break;
    case 'rename-tab': if (t) renameTab(t, document.querySelector('.item.active .ttl')); break;
    case 'copy': if (term && term.hasSelection()) api.send('clip:write', term.getSelection()); break;
    case 'paste': if (term) pasteClip(t, term); break;
    case 'clear': term?.clear(); break;
    case 'toggle-side': toggleSide(); break;
    case 'font': fontSize = arg === 0 ? settings.fontSize : Math.max(9, Math.min(30, fontSize + arg)); tabs.forEach((x) => { if (x.term) x.term.options.fontSize = fontSize; }); fitAll(); break;
    case 'next-tab': { const ids = g ? displayTabs(g) : []; if (!ids.length) break; const i = (ids.indexOf(g.focus) + arg + ids.length) % ids.length; selectTab(ids[i]); break; }
    case 'next-group': { const i = (S.groups.indexOf(g) + arg + S.groups.length) % S.groups.length; S.active = S.groups[i].id; render(); focusTerm(S.groups[i].focus); break; }
    case 'select-group': if (S.groups[arg]) { S.active = S.groups[arg].id; render(); focusTerm(S.groups[arg].focus); } break;
    case 'jump-done': jumpDone(); break;
    case 'focus-tab': if (tabs.has(arg)) selectTab(arg); break;
    case 'send-all-to': sendAllTo(arg); break;
    case 'palette': if (settings.features.palette) itz.emit('palette'); break;
    case 'settings': itz.emit('settings-open', arg); break;
    case 'forward': if (settings.features.ports) itz.emit('ports-add'); break;
    case 'workspaces': itz.emit('workspaces'); break;
    case 'ws-save': itz.emit('ws-save'); break;
  }
  save();
});

function toggleSide() { sideOn = !sideOn; $('#side').classList.toggle('hidden', !sideOn); fitAll(); }

// ------------------------------------------------------------------ persistence
function snapshot(forWorkspace) {
  return {
    active: S.groups.findIndex((g) => g.id === S.active),
    groups: S.groups.map((g) => ({ name: g.name, color: g.color, dir: g.dir, focus: g.tabs.indexOf(g.focus), panes: g.panes.map((p) => g.tabs.indexOf(p)),
      tabs: g.tabs.map((id) => {
        const t = tabs.get(id) || {};
        const o = { title: t.title || '', custom: !!t.custom, kind: t.kind, url: t.url, pinned: t.pinned, pinUrl: t.pinUrl, profile: t.profile || '', kube: t.kube || '', la: t.la };
        if (t.cId) { o.claudeId = t.cId; o.claudeName = t.cName || ''; o.claudeFlags = t.cFlags || ''; }
        if (t.lastOsc) o.lastOsc = t.lastOsc;
        if (t.lastWas) { o.lastWas = t.lastWas; o.agent = t.lastAgent || ''; o.agentBin = t.agentBin || ''; }
        if (t.hat) o.hat = t.hat;
        if (t.note) o.note = t.note;
        if (t.vid && !forWorkspace) o.vid = t.vid;
        if (forWorkspace) { o.cwd = t.cwd || ''; if (t.kind !== 'browser' && t.claude) o.cmd = 'claude'; } else o.id = id;
        return o;
      }) })),
  };
}
itz.snapshot = snapshot;
let st = null;
function save() {
  clearTimeout(st);
  st = setTimeout(() => api.send('state:save', snapshot(false)), 300);
}

// Rebuild groups + tabs from a snapshot (used for session restore, workspaces, "open here").
function restoreState(r) {
  const made = [];
  for (const sg of r.groups || []) {
    const g = newGroup(sg.name, sg.color);
    g.dir = sg.dir || 'h';
    const ids = [];
    for (const stab of sg.tabs || []) {
      const id = uid();
      if (stab.kind === 'browser') makeBrowser(id, { title: stab.title, custom: stab.custom, url: stab.url, pinned: stab.pinned, pinUrl: stab.pinUrl, profile: stab.profile, la: stab.la });
      else {
        makeTab(id, { title: stab.title, custom: stab.custom, cwd: stab.cwd, la: stab.la, claudeId: stab.claudeId, claudeName: stab.claudeName, claudeFlags: stab.claudeFlags, lastOsc: stab.lastOsc, lastWas: stab.lastWas, agent: stab.agent, agentBin: stab.agentBin, hat: stab.hat, vid: stab.vid, note: stab.note });
        refreshKeys(tabs.get(id)); setTimeout(() => resumeBar(tabs.get(id)), 800);
        api.invoke('pty:create', { id, cols: 80, rows: 24, cwd: stab.cwd, kubeCtx: stab.kube || '', vid: stab.vid, ssh: stab.ssh }).then(() => {
          if (stab.cmd) setTimeout(() => api.send('pty:write', id, stab.cmd + '\r'), 600);
        });
      }
      g.tabs.push(id); ids.push(id);
    }
    g.panes = (sg.panes || []).map((i) => ids[i]).filter(Boolean);
    if (!g.panes.length && ids.length) g.panes = [ids[0]];
    g.focus = ids[sg.focus] || g.panes[0] || null;
    made.push(g);
  }
  return made;
}
itz.openWorkspace = (ws, o = {}) => {
  if (!o.here) return api.send('ws:open', ws);
  const made = restoreState(ws);
  if (made.length) { S.active = (made[ws.active] || made[0]).id; render(); focusTerm(activeGroup().focus); save(); }
};
itz.tabLabel = (id) => { const t = tabs.get(id); return t ? tabName(t) : ''; };

// ------------------------------------------------------------------ section collapse
const secState = JSON.parse(localStorage.getItem('itz.sec') || '{}');
document.querySelectorAll('.sec').forEach((sec) => {
  if (secState[sec.id]) sec.classList.add('collapsed');
  sec.querySelector('.chev').onclick = () => { sec.classList.toggle('collapsed'); secState[sec.id] = sec.classList.contains('collapsed'); localStorage.setItem('itz.sec', JSON.stringify(secState)); };
});

// ------------------------------------------------------------------ resizable sidebar + sections
const sideEl = $('#side');
const savedW = +localStorage.getItem('itz.sideW');
if (savedW) sideEl.style.width = savedW + 'px';
function drag(e, onMove, onDone, cursor) {
  e.preventDefault();
  document.body.classList.add('dragging'); document.body.style.cursor = cursor;
  const up = () => { document.body.classList.remove('dragging'); document.body.style.cursor = ''; removeEventListener('mousemove', onMove); removeEventListener('mouseup', up); onDone && onDone(); fitAll(); };
  addEventListener('mousemove', onMove); addEventListener('mouseup', up);
}
$('#sideResize').onmousedown = (e) => {
  const x0 = e.clientX, w0 = sideEl.offsetWidth;
  drag(e, (m) => { sideEl.style.width = Math.max(200, Math.min(Math.round(innerWidth * 0.6), w0 + (x0 - m.clientX))) + 'px'; placeWebs(); }, () => localStorage.setItem('itz.sideW', sideEl.offsetWidth), 'col-resize');
};
$('#sideResize').ondblclick = () => { sideEl.style.width = ''; localStorage.removeItem('itz.sideW'); fitAll(); };
const secH = JSON.parse(localStorage.getItem('itz.secH') || '{}');
function applySecH() {
  for (const id of ['secTabs', 'secPorts']) {
    const el = $('#' + id);
    if (secH[id]) { el.style.flex = 'none'; el.style.height = secH[id] + 'px'; el.style.maxHeight = 'none'; }
    else { el.style.flex = ''; el.style.height = ''; el.style.maxHeight = ''; }
  }
}
applySecH();
document.querySelectorAll('.vsplit').forEach((sp) => {
  const sec = $('#' + sp.dataset.for), grow = sp.dataset.dir !== 'up';
  sp.onmousedown = (e) => {
    const y0 = e.clientY, h0 = sec.offsetHeight, room = sideEl.offsetHeight - 250;
    drag(e, (m) => {
      const dy = m.clientY - y0;
      secH[sp.dataset.for] = Math.round(Math.max(70, Math.min(room, h0 + (grow ? dy : -dy))));
      applySecH();
    }, () => localStorage.setItem('itz.secH', JSON.stringify(secH)), 'row-resize');
  };
  sp.ondblclick = () => { delete secH[sp.dataset.for]; localStorage.setItem('itz.secH', JSON.stringify(secH)); applySecH(); };
});

// ------------------------------------------------------------------ buttons + boot
$('#addGroup').onclick = async () => {
  const ng = newGroup('New group'); S.active = ng.id; render();
  await newTab(ng);
  renameGroup(ng, [...document.querySelectorAll('.gtab')].pop().querySelector('.gname')); // after the tab exists, so its redraw can't close the rename box
  save();
};
$('#newTab').onclick = () => newTab(activeGroup(), { inherit: true });
$('#splitH').onclick = () => split('h');
$('#splitV').onclick = () => split('v');
$('#toggleSide').onclick = toggleSide;
$('#globe').onclick = globeMenu;
$('#more').onclick = moreMenu;
const stage = $('#stage');
stage.ondragover = (e) => { if (e.dataTransfer.types.includes('text/tab')) { e.preventDefault(); stage.classList.add('dragover'); } };
stage.ondragleave = () => stage.classList.remove('dragover');
stage.ondrop = (e) => { e.preventDefault(); stage.classList.remove('dragover'); const id = e.dataTransfer.getData('text/tab'); if (id) addPane(id); };

(async () => {
  const init = await api.invoke('init');
  winId = init.winId; home = init.home;
  mergeSettings(await api.invoke('settings:get'));
  fontSize = settings.fontSize;
  applyAll();
  if (init.restore) {
    const made = restoreState(init.restore);
    if (!made.length) { DEFAULT_GROUPS.forEach(([n, c]) => newGroup(n, c)); }
    S.active = (S.groups[init.restore.active] || S.groups[0]).id;
    render();
  } else {
    if (init.adopt) { adopt(init.adopt); } // a window made by dragging a tab out contains just that tab
    else { DEFAULT_GROUPS.forEach(([n, c]) => newGroup(n, c)); S.active = S.groups[0].id; await newTab(S.groups[0]); }
  }
  render();
  fitAll();
  focusTerm(focusedTab()?.id);
  itz.emit('ready');
})();
})();
