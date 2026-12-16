// Workspaces: save a whole window (groups, terminal folders, kube contexts, splits, browser tabs,
// optional startup commands) and bring it back with one click.
(() => {
const itz = window.itz, esc = itz.esc;
let mgr = null;
const el = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
const uid = () => Math.random().toString(36).slice(2, 10);
const counts = (w) => {
  let t = 0, b = 0;
  w.groups.forEach((g) => g.tabs.forEach((x) => (x.kind === 'browser' ? b++ : t++)));
  return `${w.groups.length} group${w.groups.length === 1 ? '' : 's'} · ${t} terminal${t === 1 ? '' : 's'}${b ? ` · ${b} browser` : ''}`;
};
const save = (list) => itz.setSettings({ workspaces: list });

// ---------------------------------------------------------------- manager
function manager() {
  if (mgr) mgr.close();
  const body = el('<div class="wsm"><div class="wsbar"><button class="btn" id="wsnew">Save this window as a workspace…</button></div><div class="clist"></div></div>');
  const draw = () => {
    const l = body.querySelector('.clist'); l.innerHTML = '';
    const list = itz.settings.workspaces || [];
    if (!list.length) l.innerHTML = '<div class="muted">No workspaces yet. Arrange a window the way you like — groups, terminals in the right folders, a browser tab — then save it.</div>';
    list.forEach((w) => {
      const r = el(`<div class="crow"><div><b>${esc(w.name)}</b><div class="mono">${esc(counts(w))}</div></div>
        <span class="wsact"><button class="btn sm" data-a="open">Open</button><button class="btn ghost sm" data-a="here">Add here</button><button class="btn ghost sm" data-a="edit">Edit</button><button class="ibtn" data-a="del" title="Delete">✕</button></span></div>`);
      r.querySelector('.wsact').onclick = (e) => {
        const a = e.target.closest('button')?.dataset.a;
        if (a === 'open') { mgr.close(); itz.openWorkspace(w); }
        else if (a === 'here') { mgr.close(); itz.openWorkspace(w, { here: true }); }
        else if (a === 'edit') { mgr.close(); editor(w); }
        else if (a === 'del') { save(list.filter((x) => x.id !== w.id)); draw(); }
      };
      l.appendChild(r);
    });
  };
  body.querySelector('#wsnew').onclick = () => { mgr.close(); editor(); };
  mgr = itz.modal({ title: 'Workspaces', body, onClose: () => { mgr = null; } });
  draw();
}

// ---------------------------------------------------------------- editor (new or existing)
function editor(existing) {
  const ws = existing ? JSON.parse(JSON.stringify(existing)) : { id: uid(), name: '', ...itz.snapshot(true) };
  const body = el('<div class="wse"><label class="wsname">Name<input id="wsn" placeholder="e.g. Prod debugging" spellcheck="false"></label><div class="tree"></div><div class="err" id="wserr"></div><div class="actions"></div></div>');
  body.querySelector('#wsn').value = ws.name;
  const tree = body.querySelector('.tree');
  const draw = () => {
    tree.innerHTML = '<p class="muted">Each terminal reopens in its folder with its own kube context. Add a <b>startup command</b> to run when it opens (for example <code>claude</code> or <code>npm run dev</code>). Commands run exactly as typed, so only add ones you trust.</p>';
    ws.groups.forEach((g, gi) => {
      const box = el(`<div class="wsg"><div class="wsgh"><span class="gdot" style="background:${g.color}"></span><b>${esc(g.name)}</b></div></div>`);
      g.tabs.forEach((t, ti) => {
        const row = el('<div class="wst"></div>');
        if (t.kind === 'browser') row.innerHTML = `<span class="wsi">🌐</span><div class="wsd"><div class="wsp">${esc(t.pinned ? 'Pinned · ' : '')}${esc(t.url || '')}</div></div><button class="ibtn" title="Remove">✕</button>`;
        else row.innerHTML = `<span class="wsi">›_</span><div class="wsd"><div class="wsp">${esc(t.title || (t.cwd || '~').split('/').pop() || '~')} <small>${esc((t.cwd || '').replace(itz.home, '~'))}</small>${t.kube ? ` <span class="kube${/prod|prd|live/i.test(t.kube) ? ' prod' : ''}">⎈ ${esc(t.kube)}</span>` : ''}</div>
          <input class="wsc" placeholder="startup command (optional)" spellcheck="false" value="${esc(t.cmd || '')}"></div><button class="ibtn" title="Remove">✕</button>`;
        const inp = row.querySelector('.wsc');
        if (inp) inp.oninput = () => { t.cmd = inp.value.trim(); if (!t.cmd) delete t.cmd; };
        row.querySelector('button').onclick = () => {
          g.tabs.splice(ti, 1);
          g.panes = (g.panes || []).filter((p) => p !== ti).map((p) => (p > ti ? p - 1 : p));
          if (g.focus === ti) g.focus = 0; else if (g.focus > ti) g.focus--;
          if (!g.tabs.length) ws.groups.splice(gi, 1);
          draw();
        };
        box.appendChild(row);
      });
      tree.appendChild(box);
    });
    if (!ws.groups.length) tree.insertAdjacentHTML('beforeend', '<div class="muted">Nothing left in this workspace.</div>');
  };
  draw();
  const actions = body.querySelector('.actions');
  if (existing) {
    const re = el('<button class="btn ghost">Replace with current window</button>');
    re.onclick = () => { Object.assign(ws, itz.snapshot(true)); draw(); itz.toast('Updated from this window — press Save'); };
    actions.appendChild(re);
  }
  const cancel = el('<button class="btn ghost">Cancel</button>'), go = el(`<button class="btn">${existing ? 'Save changes' : 'Save workspace'}</button>`);
  actions.append(cancel, go);
  const m = itz.modal({ title: existing ? 'Edit workspace' : 'Save window as workspace', body, wide: false });
  cancel.onclick = () => m.close();
  const commit = () => {
    ws.name = body.querySelector('#wsn').value.trim();
    if (!ws.name) { body.querySelector('#wserr').textContent = 'Give it a name'; return; }
    if (!ws.groups.length) { body.querySelector('#wserr').textContent = 'A workspace needs at least one tab'; return; }
    const list = itz.settings.workspaces || [];
    const clash = list.find((x) => x.name.toLowerCase() === ws.name.toLowerCase() && x.id !== ws.id);
    const next = list.filter((x) => x.id !== ws.id && x !== clash);
    save([...next, ws].sort((a, b) => a.name.localeCompare(b.name)));
    m.close(); itz.toast(`Saved “${ws.name}”`);
  };
  go.onclick = commit;
  body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'wsn') commit(); });
  setTimeout(() => body.querySelector('#wsn').focus(), 30);
}

itz.on('workspaces', manager);
itz.on('ws-save', () => editor());
})();
