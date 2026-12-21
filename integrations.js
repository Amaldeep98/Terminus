// Adds / removes the Terminus browser tool server (MCP) in the config of Claude Code, Cursor Agent and Antigravity.
// Only our own entry ("terminus-browser") is ever added or removed; other settings in those files are left alone.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { SKILL } = require('./skill');

module.exports = ({ APP_ICON, ipcMain, BrowserWindow, dialog, BIN, HOME, getSettings, patchSettings }) => {
  const NAME = 'terminus-browser';
  const CMD = path.join(BIN, 'terminus-browser');
  const has = (p) => { try { return fs.existsSync(p); } catch { return false; } };
  const AGENTS = {
    claude: { label: 'Claude Code', present: () => has(path.join(HOME, '.claude')), file: path.join(HOME, '.claude.json') },
    cursor: { label: 'Cursor Agent', present: () => has(path.join(HOME, '.cursor')), file: path.join(HOME, '.cursor', 'mcp.json') },
    ag: { label: 'Antigravity', present: () => has('/Applications/Antigravity.app') || has(path.join(HOME, '.gemini')), file: path.join(HOME, '.gemini', 'config', 'mcp_config.json') },
  };
  const readJson = (f) => { try { return { ok: true, v: JSON.parse(fs.readFileSync(f, 'utf8')) }; } catch (e) { return e.code === 'ENOENT' ? { ok: true, v: {} } : { ok: false }; } };
  const installed = (kind) => { const r = readJson(AGENTS[kind].file); const s = r.ok && r.v && r.v.mcpServers && r.v.mcpServers[NAME]; return !!s && s.command === CMD; };
  // Terminus is started from the Dock, so it does not have the PATH your terminal has (many people add ~/.local/bin in .zshrc, which a login shell does not read): add the usual places for the claude command
  const PATHS = [path.join(HOME, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', path.join(HOME, '.claude', 'local'), path.join(HOME, '.npm-global', 'bin'), path.join(HOME, '.bun', 'bin')];
  const shell = (script) => new Promise((resolve) => execFile(process.env.SHELL || '/bin/zsh', ['-lc', script, CMD], { timeout: 30000, env: { ...process.env, PATH: [...PATHS, process.env.PATH || '/usr/bin:/bin'].join(':') } }, (err, out, er) => resolve({ ok: !err, msg: String(er || out || (err && err.message) || '').trim().slice(0, 300) })));

  function edit(kind, add) {
    const f = AGENTS[kind].file, r = readJson(f);
    if (!r.ok || typeof r.v !== 'object' || !r.v || Array.isArray(r.v)) return { ok: false, error: 'Could not read ' + f + ' safely, so it was left unchanged.' };
    const v = r.v; v.mcpServers = v.mcpServers && typeof v.mcpServers === 'object' ? v.mcpServers : {};
    if (add) v.mcpServers[NAME] = { command: CMD, args: ['mcp'] }; else delete v.mcpServers[NAME];
    try {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      if (fs.existsSync(f) && !fs.existsSync(f + '.terminus-backup')) fs.copyFileSync(f, f + '.terminus-backup');
      const tmp = f + '.terminus-tmp'; fs.writeFileSync(tmp, JSON.stringify(v, null, 2) + '\n', { mode: 0o600 }); fs.renameSync(tmp, f);
    } catch (e) { return { ok: false, error: e.message }; }
    return { ok: true };
  }
  // the skill that tells Claude Code how to show a picture in the Preview panel (only ever our own folder)
  const SKILL_DIR = path.join(HOME, '.claude', 'skills', 'terminus-preview');
  function skill(add) {
    try {
      if (add) { fs.mkdirSync(SKILL_DIR, { recursive: true }); fs.writeFileSync(path.join(SKILL_DIR, 'SKILL.md'), SKILL, { mode: 0o644 }); }
      else fs.rmSync(SKILL_DIR, { recursive: true, force: true });
    } catch {}
  }
  setTimeout(() => { try { if (installed('claude')) skill(true); } catch {} }, 3000); // keep an installed copy up to date
  async function change(kind, add) {
    if (!AGENTS[kind]) return { ok: false, error: 'unknown agent' };
    if (kind === 'claude') {
      const r = await shell(add ? 'claude mcp add --scope user terminus-browser -- "$0" mcp' : 'claude mcp remove --scope user terminus-browser');
      if (!r.ok) return { ok: false, error: r.msg || 'The claude command failed.' };
    } else { const r = edit(kind, add); if (!r.ok) return r; }
    if (kind === 'claude') skill(add);
    return installed(kind) === add ? { ok: true } : { ok: false, error: 'The change did not take effect.' };
  }
  const status = () => Object.entries(AGENTS).map(([kind, a]) => ({ kind, label: a.label, present: a.present(), installed: installed(kind) }));

  ipcMain.handle('integ:status', () => status());
  ipcMain.handle('integ:install', (e, kind) => change(kind, true));
  ipcMain.handle('integ:remove', (e, kind) => change(kind, false));
  // shown when an agent starts in a terminal and doesn't have the browser tools yet
  ipcMain.handle('integ:offer', async (e, kind) => {
    const a = AGENTS[kind], s = getSettings();
    if (!a || !a.present() || installed(kind) || s.agentBrowser === false || (s.integDeclined || []).includes(kind)) return { shown: false };
    const win = BrowserWindow.fromWebContents(e.sender);
    const r = await dialog.showMessageBox(win, {
      icon: APP_ICON, type: 'question', buttons: ['Install', 'Not now'], defaultId: 0, cancelId: 1, message: `Let ${a.label} use the Terminus browser?`,
      detail: `This adds a small tool server called "terminus-browser" to ${a.label}'s settings, so it can open pages and click, type and scroll in a Terminus browser tab while you watch. For Claude Code it also adds a small skill that lets Claude show you pictures in the Preview panel. You can remove it any time in Settings → Browser profiles.`,
      checkboxLabel: `Don't ask again for ${a.label}`,
    });
    if (r.response === 0) {
      const c = await change(kind, true);
      if (!c.ok) dialog.showMessageBox(win, { icon: APP_ICON, type: 'warning', message: `Could not add the Terminus browser to ${a.label}`, detail: c.error || 'Unknown error', buttons: ['OK'] });
      return { shown: true, ...c };
    }
    if (r.checkboxChecked) patchSettings({ integDeclined: [...(s.integDeclined || []), kind] });
    return { shown: true, ok: false, declined: true };
  });
};
