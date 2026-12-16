// Archive of previous Terminus sessions (window/tab layouts), so "Start fresh" is never a point of no return.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

module.exports = function sessions(DATA) {
  const FILE = path.join(DATA, 'sessions.json');
  const MAX = 25;
  const read = () => { try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); return Array.isArray(j) ? j : []; } catch { return []; } };
  const write = (l) => { try { fs.writeFileSync(FILE, JSON.stringify(l)); } catch {} };
  const hash = (w) => crypto.createHash('sha1').update(JSON.stringify(w, (k, v) => (k === 'la' ? undefined : v))).digest('hex');
  const label = (t) => t.title || t.lastOsc || (t.kind === 'browser' ? (t.url || 'browser') : (t.cwd ? path.basename(t.cwd) || '/' : 'terminal'));

  return {
    // keep a copy of a saved state (only if it actually holds tabs and is not already the newest entry)
    archive(windows, savedAt) {
      const ws = (windows || []).filter((s) => s.groups && s.groups.some((g) => g.tabs && g.tabs.length));
      if (!ws.length) return;
      const l = read(), h = hash(ws);
      if (l[0] && l[0].hash === h) return;
      l.unshift({ id: crypto.randomBytes(5).toString('hex'), savedAt: savedAt || Date.now(), hash: h, windows: ws });
      write(l.slice(0, MAX));
    },
    // short, display-only summary (never sends the full snapshots to the UI)
    list() {
      return read().map((e) => ({
        id: e.id, savedAt: e.savedAt,
        windows: e.windows.map((w) => ({
          groups: w.groups.map((g) => ({ name: g.name, color: g.color,
            tabs: g.tabs.map((t) => ({ label: label(t), kind: t.kind || 'term', cwd: t.cwd || '', claude: t.claudeName || (t.claudeId ? 'Claude session' : '') })) })),
        })),
      }));
    },
    get(id) { const e = read().find((x) => x.id === id); return e ? e.windows : null; },
    remove(id) { write(read().filter((x) => x.id !== id)); },
  };
};
