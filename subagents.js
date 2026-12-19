'use strict';
// Shows the helpers (subagents) a Claude Code session has started in a terminal.
//
// Claude Code writes one small file pair per helper next to the session: ~/.claude/projects/<project>/<session>/subagents/
// agent-<id>.meta.json (what it is, whether it finished) and agent-<id>.jsonl (its transcript, growing while it works).
// This only reads those files, never changes them, and never sends anything off this Mac. The terminal's session id comes from
// the Claude session tracking the app already does (rec.cId).
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(os.homedir(), '.claude', 'projects');
const SID = /^[0-9a-f-]{36}$/i;
const AID = /^agent-[A-Za-z0-9_-]{1,64}$/;
const SHOW_DONE_MS = 25000;   // a finished helper stays visible this long
const STALE_MS = 10 * 60000;  // a helper that has not written anything for this long and never finished is dropped

const base = (p) => String(p || '').split('/').pop();
function describe(name, i) {
  i = i && typeof i === 'object' ? i : {};
  const s = (v, n = 70) => String(v == null ? '' : v).replace(/\s+/g, ' ').slice(0, n);
  switch (name) {
    case 'Read': case 'Edit': case 'Write': case 'NotebookEdit': return `${name} ${base(i.file_path || i.notebook_path)}`;
    case 'Bash': return 'Run ' + s(i.description || i.command, 60);
    case 'Grep': return 'Search ' + s(i.pattern, 40);
    case 'Glob': return 'Find ' + s(i.pattern, 40);
    case 'WebFetch': try { return 'Fetch ' + new URL(i.url).host; } catch { return 'Fetch a page'; }
    case 'WebSearch': return 'Search the web: ' + s(i.query, 50);
    case 'TodoWrite': return 'Update its to-do list';
    case 'Task': case 'Agent': return 'Start a helper: ' + s(i.description, 50);
    default: return s(name, 40);
  }
}

module.exports = function subagents({ ptys, send }) {
  const dirs = new Map();   // session id -> subagents folder
  const files = new Map();  // transcript path -> reading state
  const last = new Map();   // terminal id -> JSON last sent
  let n = 0;

  function findDir(sid) {
    if (dirs.has(sid)) return dirs.get(sid);
    let projects = []; try { projects = fs.readdirSync(ROOT); } catch { return null; }
    for (const p of projects) {
      const d = path.join(ROOT, p, sid, 'subagents');
      try { if (fs.statSync(d).isDirectory()) { dirs.set(sid, d); return d; } } catch {}
    }
    return null;
  }

  function readMore(f, st) { // read only what was added since last time
    let size; try { size = fs.statSync(f).size; } catch { return; }
    if (size < st.pos) Object.assign(st, { pos: 0, tools: 0, last: '', todos: null, rest: '' });
    if (size === st.pos) return;
    const len = Math.min(size - st.pos, 1024 * 1024);
    const buf = Buffer.alloc(len); let fd;
    try { fd = fs.openSync(f, 'r'); fs.readSync(fd, buf, 0, len, st.pos); } catch { return; } finally { try { fd && fs.closeSync(fd); } catch {} }
    st.pos += len;
    const lines = (st.rest + buf.toString('utf8')).split('\n'); st.rest = lines.pop();
    for (const line of lines) {
      if (!line) continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (!st.start && j.timestamp) st.start = Date.parse(j.timestamp) || 0;
      const c = j.type === 'assistant' && j.message && Array.isArray(j.message.content) ? j.message.content : [];
      for (const b of c) {
        if (b.type !== 'tool_use' || b.name === 'SubagentHandback') continue;
        st.tools++; st.last = describe(b.name, b.input);
        if (b.name === 'TodoWrite' && b.input && Array.isArray(b.input.todos)) {
          st.todos = b.input.todos.slice(0, 12).map((x) => ({ t: String(x.content || x.activeForm || '').slice(0, 90), s: x.status === 'completed' ? 'done' : x.status === 'in_progress' ? 'doing' : 'todo' }));
        }
      }
    }
  }

  function scan(dir, now) {
    let names = []; try { names = fs.readdirSync(dir); } catch { return []; }
    const out = [];
    for (const nm of names) {
      const m = /^(agent-[A-Za-z0-9_-]{1,64})\.meta\.json$/.exec(nm); if (!m || !AID.test(m[1])) continue;
      const stem = path.join(dir, m[1]);
      let meta; try { meta = JSON.parse(fs.readFileSync(stem + '.meta.json', 'utf8')); } catch { continue; }
      let mt = 0; try { mt = fs.statSync(stem + '.jsonl').mtimeMs; } catch { try { mt = fs.statSync(stem + '.meta.json').mtimeMs; } catch {} }
      const done = !!meta.finished;
      if (done ? now - mt > SHOW_DONE_MS : now - mt > STALE_MS) { files.delete(stem); continue; }
      let st = files.get(stem); if (!st) files.set(stem, (st = { pos: 0, rest: '', tools: 0, last: '', todos: null, start: 0 }));
      readMore(stem + '.jsonl', st);
      const todos = st.todos, total = todos ? todos.length : 0;
      out.push({ id: m[1].slice(6, 22), type: String(meta.agentType || 'agent').slice(0, 40), desc: String(meta.description || '').slice(0, 120), bg: meta.requestShape === 'background',
        model: String(meta.model || '').replace(/^claude-/, '').slice(0, 30), done, start: st.start || 0, ended: done ? mt : 0, tools: st.tools, now: st.last,
        todos: total ? todos : null, prog: total ? todos.filter((x) => x.s === 'done').length / total : -1 });
    }
    out.sort((a, b) => (a.start || 0) - (b.start || 0));
    return out.slice(0, 12);
  }

  setInterval(() => {
    const now = Date.now(); n++;
    for (const rec of ptys.values()) {
      const sid = rec.cId; let list = [];
      if (SID.test(sid || '')) { const d = findDir(sid) || ((n % 4 === 0) ? findDir(sid) : null); if (d) list = scan(d, now); }
      // finished ones stay for a moment: compare without the changing "ended" time
      const key = JSON.stringify(list);
      if ((last.get(rec.id) || '[]') !== key) { last.set(rec.id, key); send(rec.owner, 'tab:agents', { id: rec.id, list }); }
    }
    for (const k of [...last.keys()]) if (!ptys.has(k)) last.delete(k);
    if (files.size > 400) files.clear();
  }, 1500);
};
