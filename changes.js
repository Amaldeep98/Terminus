// Terminus · "Edited in this terminal". For each terminal we remember, per git repository, the commit that was checked out
// when the terminal first worked in it and the time that happened. The Files panel then lists files that differ from that commit
// AND were touched since, with +/- counts, and the hold-Space preview shows their diff. Everything here is read-only git.
const { execFile } = require('child_process');
const fs = require('fs'), path = require('path');

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d41214c7b6ee0';
const SKEW = 2000; // ms of slack around the start time
const MAX_FILES = 300, MAX_DIFF = 300 * 1024;

module.exports = ({ ipcMain }) => {
  const base = new Map(); // tab id -> Map(repo root -> { head, since })

  // A repository's own config can name programs to run for diffs (diff.external, textconv, fsmonitor), so all of those are switched
  // off: we only ever read content.
  const git = (cwd, args, okCodes = [0]) => new Promise((resolve) => {
    execFile('git', ['--no-optional-locks', '-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false', '-c', 'diff.external=', ...args], {
      cwd, maxBuffer: 16 * 1024 * 1024, timeout: 10000,
      env: { ...process.env, PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:' + (process.env.PATH || ''), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
    }, (err, out) => resolve({ ok: !err || okCodes.includes(err.code), out: String(out || '') }));
  });
  const DIFF = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames'];

  const rootOf = async (cwd) => {
    if (!cwd || !path.isAbsolute(cwd)) return '';
    const r = await git(cwd, ['rev-parse', '--show-toplevel']);
    return r.ok ? r.out.trim() : '';
  };

  async function note(tab, cwd) {
    const root = await rootOf(cwd); if (!root) return null;
    let m = base.get(tab); if (!m) base.set(tab, (m = new Map()));
    if (!m.has(root)) {
      const h = await git(root, ['rev-parse', '--verify', '-q', 'HEAD']);
      m.set(root, { head: h.ok && /^[0-9a-f]{40}/.test(h.out) ? h.out.trim() : EMPTY_TREE, since: Date.now() });
    }
    return { root, ...m.get(root) };
  }

  const lineCount = (p) => { try { const st = fs.statSync(p); if (st.size > 1e6) return 0; const b = fs.readFileSync(p); if (b.includes(0)) return 0; let n = 0; for (const c of b) if (c === 10) n++; return n + (b.length && b[b.length - 1] !== 10 ? 1 : 0); } catch { return 0; } };

  async function list(tab, cwd) {
    const b = await note(tab, cwd);
    if (!b) return { repo: false };
    const { root, head, since } = b;
    const [ns, nu, ut] = await Promise.all([
      git(root, [...DIFF, '--name-status', '-z', head]),
      git(root, [...DIFF, '--numstat', '-z', head]),
      git(root, ['ls-files', '--others', '--exclude-standard', '-z']),
    ]);
    const stats = new Map();
    const nparts = nu.out.split('\0'); for (const e of nparts) { const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(e); if (m) stats.set(m[3], { add: m[1] === '-' ? 0 : +m[1], del: m[2] === '-' ? 0 : +m[2], bin: m[1] === '-' }); }
    const items = [];
    const parts = ns.out.split('\0');
    for (let i = 0; i + 1 < parts.length; i += 2) {
      const st = parts[i], rel = parts[i + 1]; if (!st || !rel) continue;
      const abs = path.join(root, rel); let mt = 0;
      if (st !== 'D') { try { mt = fs.statSync(abs).mtimeMs; } catch { continue; } if (mt < since - SKEW) continue; }
      const s = stats.get(rel) || { add: 0, del: 0 };
      items.push({ rel, path: abs, st: st[0], add: s.add, del: s.del, bin: !!s.bin, mtime: mt });
    }
    for (const rel of ut.out.split('\0')) {
      if (!rel) continue;
      const abs = path.join(root, rel); let mt;
      try { mt = fs.statSync(abs).mtimeMs; } catch { continue; }
      if (mt < since - SKEW) continue;
      items.push({ rel, path: abs, st: 'A', add: lineCount(abs), del: 0, new: true, mtime: mt });
    }
    items.sort((x, y) => (y.mtime || 0) - (x.mtime || 0));
    return { repo: true, root, name: path.basename(root), since, items: items.slice(0, MAX_FILES), more: Math.max(0, items.length - MAX_FILES) };
  }

  // request = { tab, root, rel }: only roots we recorded for that tab and plain relative paths are accepted
  async function preview(req) {
    const { tab, root, rel } = req || {};
    const rec = typeof tab === 'string' && typeof root === 'string' && base.get(tab)?.get(root);
    if (!rec || typeof rel !== 'string' || !rel || rel.startsWith('-') || rel.includes('\0') || path.isAbsolute(rel) || path.normalize(rel).split(path.sep).includes('..')) return { kind: 'error', name: 'Diff', error: 'Not available' };
    let r = await git(root, [...DIFF, '-U4', rec.head, '--', rel]);
    let text = r.out;
    if (!text.trim()) { // untracked (new) file
      const abs = path.join(root, rel);
      if (fs.existsSync(abs)) { r = await git(root, [...DIFF, '--no-index', '-U4', '--', '/dev/null', abs], [1]); text = r.out; }
    }
    let add = 0, del = 0;
    for (const l of text.split('\n')) { if (l.startsWith('+') && !l.startsWith('+++')) add++; else if (l.startsWith('-') && !l.startsWith('---')) del++; }
    const truncated = text.length > MAX_DIFF;
    return { kind: 'diff', name: rel, path: path.join(root, rel), text: truncated ? text.slice(0, MAX_DIFF) : text, truncated, add, del, since: rec.since };
  }

  ipcMain.handle('changes:list', (e, { tab, cwd }) => (typeof tab === 'string' && typeof cwd === 'string' ? list(tab, cwd) : { repo: false }));
  return { note: (tab, cwd) => { note(tab, cwd).catch(() => {}); }, forget: (tab) => base.delete(tab), preview };
};
