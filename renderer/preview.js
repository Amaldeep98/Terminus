const api = window.terminus;
const $ = (s) => document.querySelector(s);
const size = (n) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1073741824).toFixed(2) + ' GB';
const el = (tag, props = {}, text) => Object.assign(document.createElement(tag), props, text != null ? { textContent: text } : {});

async function load() {
  const d = await api.invoke('preview:data');
  const body = $('#body');
  body.replaceChildren(); body.className = '';
  if (!d) return;
  $('#name').textContent = d.name || '';
  $('#meta').textContent = d.error ? '' : [d.kind === 'dir' ? 'Folder' : size(d.size), d.mtime ? new Date(d.mtime).toLocaleString() : ''].filter(Boolean).join('  ·  ');
  if (d.kind === 'error') body.append(el('div', { className: 'note' }, d.error));
  else if (d.kind === 'image') body.append(el('img', { src: d.url }));
  else if (d.kind === 'video') body.append(el('video', { src: d.url, autoplay: true, muted: true, loop: true, controls: false }));
  else if (d.kind === 'audio') body.append(el('audio', { src: d.url, autoplay: true, controls: true }));
  else if (d.kind === 'pdf') body.append(el('embed', { src: d.url, type: 'application/pdf' }));
  else if (d.kind === 'dir') {
    body.className = 'top';
    const w = el('div', { className: 'dir' });
    d.entries.forEach((e) => w.append(el('div', { className: e.dir ? 'd' : '' }, (e.dir ? '▸ ' : '   ') + e.name)));
    if (!d.entries.length) w.append(el('div', {}, 'Empty folder'));
    body.append(w);
  } else if (d.kind === 'text') {
    body.className = 'top';
    body.append(el('pre', {}, d.text + (d.truncated ? '\n\n… (showing the first 256 KB)' : '')));
  } else if (d.kind === 'binary') {
    body.className = 'top';
    body.append(el('pre', {}, d.hex + '\n\n(binary file — first 512 bytes)'));
  }
}
api.on('preview:update', load);
load();
