// Runs the user's saved login commands (AWS SSO, Pinniped, ...) in a hidden terminal and streams the output to the app.
// The renderer only sends the position of a saved entry; the command text always comes from the saved settings.
module.exports = ({ ipcMain, pty, BIN, HOME, getSettings }) => {
  const runs = new Map();
  let n = 0;
  ipcMain.handle('login:run', (e, index) => {
    const L = (getSettings().logins || [])[index];
    if (!L || typeof L.cmd !== 'string' || !L.cmd.trim()) return { ok: false };
    const sender = e.sender, id = ++n;
    let p;
    try {
      // an interactive login shell, so aliases and functions from the user's shell setup work as typed
      p = pty.spawn(process.env.SHELL || '/bin/zsh', ['-ilc', L.cmd], {
        name: 'xterm-256color', cols: 100, rows: 24, cwd: HOME,
        env: { ...process.env, TERM: 'xterm-256color', PATH: `${BIN}:${process.env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin'}` },
      });
    } catch { return { ok: false }; }
    const r = { p, sender };
    runs.set(id, r);
    p.onData((d) => { if (!sender.isDestroyed()) sender.send('login:out', id, d); });
    p.onExit(({ exitCode }) => { runs.delete(id); if (!sender.isDestroyed()) sender.send('login:exit', id, exitCode); });
    return { ok: true, id, name: String(L.name || '') };
  });
  ipcMain.on('login:in', (e, id, d) => { const r = runs.get(id); if (r && typeof d === 'string' && d.length < 4096) r.p.write(d); });
  ipcMain.on('login:kill', (e, id) => { const r = runs.get(id); if (r) { try { r.p.kill(); } catch {} } });
  return { killAll: () => { for (const r of runs.values()) { try { r.p.kill(); } catch {} } runs.clear(); } };
};
