// Ports panel: forward a local port to anything — a host (TCP), through SSH, or to a Kubernetes service/pod.
(() => {
const itz = window.itz, api = itz.api, esc = itz.esc;
let list = [], det = [], detLoaded = false;
const $ = (s) => document.querySelector(s);
const KIND = { tcp: 'TCP', ssh: 'SSH', kubectl: 'kubectl' };

function target(d) {
  if (d.kind === 'tcp') return `${d.rhost}:${d.rport}`;
  if (d.kind === 'ssh') return `${d.target} → ${d.rhost || 'localhost'}:${d.rport}`;
  return `${d.resource}:${d.rport}${d.ns ? ' · ' + d.ns : ''}`;
}
function draw() {
  const running = list.filter((d) => d.status === 'running').length;
  $('#portCnt').textContent = String(running + det.length);
  const box = $('#ports');
  box.innerHTML = '';
  if (!list.length && !det.length) { box.innerHTML = '<div class="hint">No ports yet.<br>Servers you start in a terminal show up here, or click + to forward one.</div>'; return; }
  if (list.length) box.insertAdjacentHTML('beforeend', '<div class="subhead">Forwarded</div>');
  list.forEach((d) => {
    const r = document.createElement('div');
    r.className = 'prt ' + d.status;
    r.innerHTML = `<span class="sdot ${d.status}" title="${esc(d.status)}"></span><div class="ptxt"><div class="pl"><b>:${d.lport}</b> <span class="kind">${KIND[d.kind]}</span> ${esc(d.label || '')}</div>
      <div class="pt" title="${esc(d.msg || target(d))}">${esc(d.status === 'error' ? d.msg : target(d))}</div></div>
      <span class="pact"><button data-a="open" title="Open in browser tab">↗</button><button data-a="copy" title="Copy localhost:${d.lport}">⧉</button><button data-a="toggle" title="${d.status === 'running' ? 'Stop' : 'Start'}">${d.status === 'running' || d.status === 'starting' ? '■' : '▶'}</button><button data-a="del" title="Remove">✕</button></span>`;
    r.querySelector('.pact').onclick = (e) => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'open') itz.openBrowser(`http://localhost:${d.lport}`);
      else if (a === 'copy') itz.copy(`localhost:${d.lport}`);
      else if (a === 'toggle') api.send(d.status === 'running' || d.status === 'starting' ? 'fwd:stop' : 'fwd:start', d.id);
      else if (a === 'del') api.send('fwd:remove', d.id);
    };
    r.ondblclick = () => form(d);
    box.appendChild(r);
  });
  if (det.length) box.insertAdjacentHTML('beforeend', '<div class="subhead">Listening now</div>');
  det.forEach((d) => {
    const r = document.createElement('div');
    r.className = 'prt running det';
    const where = d.tab ? itz.tabLabel(d.tab) : '';
    const local = /^(127\.|\[?::1|localhost)/.test(d.addr);
    r.innerHTML = `<span class="sdot running"></span><div class="ptxt"><div class="pl"><b>:${d.port}</b> <span class="kind">${esc(d.proc)}</span></div>
      <div class="pt">${esc(d.tab ? (where ? 'from ' + where : 'other window') : 'outside Terminus')} · ${local ? 'localhost only' : 'all interfaces'} · pid ${d.pid}</div></div>
      <span class="pact"><button data-a="open" title="Open http://localhost:${d.port} in a browser tab">↗</button><button data-a="copy" title="Copy localhost:${d.port}">⧉</button><button data-a="kill" title="Stop this process">■</button></span>`;
    r.querySelector('.pact').onclick = async (e) => {
      const a = e.target.closest('button')?.dataset.a;
      if (a === 'open') itz.openBrowser(`http://localhost:${d.port}`);
      else if (a === 'copy') itz.copy(`localhost:${d.port}`);
      else if (a === 'kill') { const c = await api.invoke('ctx', [{ label: `Stop ${d.proc} (pid ${d.pid}) on :${d.port}`, id: 'k' }]); if (c === 'k') api.send('ports:kill', d.pid); }
    };
    r.ondblclick = () => itz.openBrowser(`http://localhost:${d.port}`);
    box.appendChild(r);
  });
}

function form(edit) {
  const d = edit || { kind: 'tcp', lport: '', rport: '', rhost: '', target: '', resource: '', ns: '', context: '', label: '' };
  const ctx = itz.focusedKube ? itz.focusedKube() : '';
  const body = document.createElement('div');
  body.className = 'pform';
  body.innerHTML = `
    <div class="seg" id="kseg">${Object.entries(KIND).map(([k, l]) => `<button data-k="${k}" class="${d.kind === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <p class="muted" id="khelp"></p>
    <div class="grid">
      <label>Local port<input id="flp" inputmode="numeric" value="${d.lport || ''}" placeholder="8080"></label>
      <label>Label (optional)<input id="fll" value="${esc(d.label || '')}" placeholder="grafana"></label>
      <label class="k-tcp k-ssh">Remote host<input id="frh" value="${esc(d.rhost || '')}" placeholder="10.0.0.5 or db.internal"></label>
      <label>Remote port<input id="frp" inputmode="numeric" value="${d.rport || ''}" placeholder="3306"></label>
      <label class="k-ssh wide">SSH host<input id="fst" value="${esc(d.target || '')}" placeholder="user@bastion.example.com  (or a name from ~/.ssh/config)"></label>
      <label class="k-kubectl">Resource<input id="fres" value="${esc(d.resource || '')}" placeholder="svc/grafana  or  pod/web-0"></label>
      <label class="k-kubectl">Namespace<input id="fns" value="${esc(d.ns || '')}" placeholder="monitoring"></label>
      <label class="k-kubectl wide">Context<input id="fctx" value="${esc(d.context || ctx || '')}" placeholder="(this terminal's current context)"></label>
    </div>
    <div class="err" id="ferr"></div>
    <div class="actions"><button class="btn ghost" id="fcancel">Cancel</button><button class="btn" id="fgo">${edit ? 'Save & restart' : 'Forward'}</button></div>`;
  let kind = d.kind;
  const help = { tcp: 'Listen on localhost and relay to a host:port you can reach from this Mac.', ssh: 'Open an SSH tunnel (-L). Needs key/agent login — it can’t ask for a password. Reach a database or service behind a bastion.', kubectl: 'Runs kubectl port-forward using the context below, so it doesn’t depend on which context a terminal is on.' };
  const sync = () => {
    body.querySelectorAll('#kseg button').forEach((b) => b.classList.toggle('on', b.dataset.k === kind));
    body.querySelectorAll('.grid label').forEach((l) => { const kinds = [...l.classList].filter((c) => c.startsWith('k-')); l.style.display = !kinds.length || kinds.includes('k-' + kind) ? '' : 'none'; });
    body.querySelector('#khelp').textContent = help[kind];
  };
  body.querySelectorAll('#kseg button').forEach((b) => { b.onclick = () => { kind = b.dataset.k; sync(); }; });
  sync();
  const mo = itz.modal({ title: edit ? 'Edit forwarded port' : 'Forward a port', body });
  const v = (id) => body.querySelector(id).value.trim();
  const go = async () => {
    const r = await api.invoke('fwd:save', { id: edit && edit.id, kind, label: v('#fll'), lport: v('#flp'), rport: v('#frp'), rhost: v('#frh'), target: v('#fst'), resource: v('#fres'), ns: v('#fns'), context: v('#fctx') });
    if (r.error) body.querySelector('#ferr').textContent = r.error; else mo.close();
  };
  body.querySelector('#fgo').onclick = go;
  body.querySelector('#fcancel').onclick = () => mo.close();
  body.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  setTimeout(() => body.querySelector('#flp').focus(), 30);
}

api.on('fwd:list', (l) => { list = l; draw(); });
api.on('ports:detected', (l) => {
  if (detLoaded && itz.settings.features.autoports) {
    const known = new Set(det.map((d) => d.pid + ':' + d.port));
    const fresh = l.filter((d) => d.tab && !known.has(d.pid + ':' + d.port) && itz.tabLabel(d.tab));
    if (fresh.length) itz.toast(`:${fresh[0].port} opened by ${fresh[0].proc}  ·  see Ports`);
  }
  det = l; detLoaded = true; draw();
});
$('#addPort').onclick = () => form();
itz.on('ports-add', () => form());
itz.on('ready', async () => { list = await api.invoke('fwd:list'); det = await api.invoke('ports:detected'); detLoaded = true; draw(); });
})();
