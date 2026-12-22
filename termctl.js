#!/usr/bin/env node
'use strict';
// termctl: an interactive navigator for Kubernetes (kubectl) and AWS (aws CLI) in a Terminus terminal.
//
//   termctl          asks: Kubernetes or AWS         termctl k8s | termctl aws   goes straight in
//
// Kubernetes: contexts → namespaces → resource kinds → resources → actions.
// AWS:        accounts (profiles) → region → service (EC2, VPC, load balancers, S3, RDS, ECS, Lambda, Logs, Route 53) → resources.
//
// Everything is a "view" on a stack (push on →, pop on ←). One keyboard handler serves every screen (`mode`), so a key is
// never seen by two screens at once. While a command runs for an action (describe, logs, exec, ssm session, port-forward)
// this program gives the terminal back completely: it leaves its full-screen view, stops reading the keyboard and ignores
// Ctrl-C (which then belongs to that command). When it ends, any key returns to the list.
// Changes are limited to start / stop / reboot (EC2, RDS), ECS redeploy / desired count and Lambda invoke, each shown as
// the exact command and run only after you type y. Secrets and parameters can be read, changed and created, again only
// after y. There is no terminate or delete anywhere.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const CSI = '\x1b[';
if (!process.stdin.isTTY || !process.stdout.isTTY || !process.stdin.setRawMode) { console.error('termctl needs an interactive terminal.'); process.exit(1); }

// ---------------------------------------------------------------- running commands
function exec(bin, argv, env) {
  return new Promise((resolve, reject) => execFile(bin, argv, { encoding: 'utf8', timeout: 60000, maxBuffer: 64 * 1024 * 1024, env: env ? { ...process.env, ...env } : process.env }, (err, out, errOut) => {
    if (err) {
      const msg = err.code === 'ENOENT' ? `${bin} was not found. Install it or add it to PATH.` : err.killed ? `${bin} took too long (60 s). Is the network reachable?` : (String(errOut || '').trim() || err.message);
      return reject(new Error(msg));
    }
    resolve(String(out || ''));
  }));
}
const lines = (s) => s.split('\n').map((x) => x.replace(/\s+$/, '')).filter(Boolean);
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- screen state
let views = [], items = [], header = '', note = '', error = '', loginHint = null, selected = 0, top = 0;
let busy = false, mode = 'list', dirty = false; // mode: list | menu | input | child | wait
let loadId = 0, menu = null, inp = null, flash = ''; // flash: a message shown until the next key
const cur = () => views[views.length - 1];

function reload(select = 0) {
  const v = cur(), id = ++loadId;
  busy = true; error = ''; loginHint = null; items = []; header = ''; note = ''; selected = 0; top = 0; draw();
  Promise.resolve().then(() => v.load()).then((r) => {
    if (id !== loadId) return;
    items = r.items; header = r.header || ''; note = r.note || '';
    selected = Math.max(0, Math.min(items.length - 1, select || r.select || 0)); busy = false; top = 0; draw();
  }).catch((e) => {
    if (id !== loadId) return;
    error = e.message; items = []; busy = false;
    if (v.account && v.account.profile !== undefined && /expired|sso|unable to locate credentials|token|not authorized to perform: sts/i.test(error) && !/AccessDenied|UnauthorizedOperation/.test(error)) loginHint = v.account;
    draw();
  });
}
function push(v) { if (cur()) cur().sel = selected; views.push(v); reload(0); }
function pop() { if (views.length <= 1) return; loadId++; views.pop(); reload(cur().sel || 0); }
function popTo(tag) { const i = views.findIndex((v) => v.tag === tag); if (i < 0 || i === views.length - 1) return; loadId++; views.length = i + 1; reload(cur().sel || 0); }

// ---------------------------------------------------------------- drawing
const out = (s) => process.stdout.write(s);
const enterScreen = () => out(CSI + '?1049h' + CSI + '?25l'); // a separate full-screen view: the terminal's own history is kept
const leaveScreen = () => out(CSI + '?25h' + CSI + '?1049l');
const cols = () => process.stdout.columns || 80;
function crumbs(extra) {
  const c = views.map((v) => v.title).concat(extra ? [extra] : []).filter(Boolean).join('  ›  '), max = cols() - 16;
  return c.length > max ? '…' + c.slice(-(max - 1)) : c;
}
function frame(ls) { // paint without flicker: each line erases its tail, then everything below
  const fit = (s) => (s.length > cols() - 2 ? s.slice(0, Math.max(1, cols() - 3)) + '…' : s);
  out(CSI + 'H' + ls.map((l) => fit(l) + CSI + 'K').join('\n') + CSI + 'J');
}
const rule = () => '  ' + '─'.repeat(Math.max(10, Math.min(cols(), 100) - 4));
const bodyRows = () => Math.max(3, (process.stdout.rows || 24) - 6);
function footer() {
  const v = cur(), a = [];
  a.push('↑↓ move', '→ open', '← back');
  if (v.actions) a.push('a actions', 'd details');
  a.push('r refresh');
  if (views.some((x) => x.tag === 'region')) a.push('R region');
  a.push('q quit');
  return '  ' + a.join('   ');
}
function draw() {
  if (mode === 'menu' || mode === 'input') return drawMenu();
  if (mode !== 'list') return;
  const n = bodyRows(), ls = [`  ⎈  termctl   ${crumbs()}`.trimEnd(), rule(), header ? '    ' + header : note ? '  ' + note : ''];
  if (busy) ls.push('  Loading…');
  else if (error) {
    for (const l of error.split('\n').slice(0, n - 3)) ls.push('  ' + l);
    ls.push('');
    if (loginHint) ls.push(`  l  run: aws sso login${loginHint.profile ? ' --profile ' + loginHint.profile : ''}`);
    ls.push('  ← back   r retry   q quit');
  } else if (!items.length) ls.push('  ' + (cur().empty || 'Nothing here.'));
  else {
    if (selected < top) top = selected; if (selected >= top + n) top = selected - n + 1;
    for (let i = top; i < Math.min(items.length, top + n); i++) ls.push((i === selected ? '  ❯ ' : '    ') + items[i].text);
  }
  while (ls.length < 3 + n) ls.push('');
  ls.push(flash ? '  ' + flash : items.length && !busy ? `  ${selected + 1}/${items.length}${header && note ? '   ' + note : ''}` : '');
  ls.push(footer());
  frame(ls);
}
function drawMenu() {
  const ls = [`  ⎈  termctl   ${crumbs(menu.name)}`, rule(), ''];
  menu.actions.forEach((x, n) => ls.push((n === menu.i && !inp ? '  ❯ ' : '    ') + x.label));
  ls.push('');
  if (inp) { if (menu.msg) for (const l of String(menu.msg).split('\n')) ls.push('  ' + l); ls.push(`  ${inp.q}${inp.def ? ` [${inp.def}]` : ''}: ${inp.secret ? '•'.repeat(Math.min(inp.buf.length, 40)) : inp.buf}▏`); if (inp.err) ls.push('  ' + inp.err); ls.push('', '  Enter confirm   Esc cancel'); }
  else { if (menu.msg) for (const l of String(menu.msg).split('\n')) ls.push('  ' + l); ls.push('  ↑↓ move   → or Enter choose   ← back'); }
  frame(ls);
}

// ---------------------------------------------------------------- tables
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
function fmtTable(headers, rows) { // → { header, lines } with aligned columns
  const w = headers.map((h, i) => Math.min(48, Math.max(h.length, ...rows.map((r) => String(r[i] ?? '').length))));
  const line = (r) => r.map((c, i) => trunc(String(c ?? ''), w[i]).padEnd(w[i])).join('  ').replace(/\s+$/, '');
  return { header: line(headers), lines: rows.map(line) };
}
const when = (s) => (s ? String(s).replace('T', ' ').replace(/\.\d+/, '').replace(/(Z|[+-]\d\d:\d\d)$/, '').slice(0, 19) : '');
const human = (n) => { n = +n || 0; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1024 && i < 4) { n /= 1024; i++; } return (i ? n.toFixed(1) : n) + ' ' + u[i]; };
const tagName = (tags) => { const t = (tags || []).find((x) => x.Key === 'Name'); return t ? t.Value : ''; };
function normalize(o) { // Tags arrays become key/value maps so they read well
  if (Array.isArray(o)) return o.map(normalize);
  if (o && typeof o === 'object') {
    const r = {};
    for (const [k, v] of Object.entries(o)) r[k] = /^(Tags|TagList|TagSet)$/.test(k) && Array.isArray(v) && v.every((t) => t && 'Key' in t) ? Object.fromEntries(v.map((t) => [t.Key, t.Value])) : normalize(v);
    return r;
  }
  return o;
}
function flat(o, p, acc) {
  if (Array.isArray(o)) { if (!o.length) acc.push([p, '[]']); else if (o.every((x) => x === null || typeof x !== 'object')) acc.push([p, o.join(', ')]); else o.forEach((x, i) => flat(x, `${p}[${i}]`, acc)); }
  else if (o && typeof o === 'object') { const ks = Object.keys(o); if (!ks.length) acc.push([p, '{}']); else ks.forEach((k) => flat(o[k], p ? `${p}.${k}` : k, acc)); }
  else acc.push([p, o === null || o === undefined ? '' : String(o)]);
  return acc;
}
function kvText(title, obj) { // a Field | Value table of any JSON object
  const rows = flat(normalize(obj), '', []).filter((r) => r[0]);
  const w = Math.min(46, Math.max(5, ...rows.map((r) => r[0].length)));
  const L = [`  ${title}`, '  ' + '─'.repeat(Math.min(cols() - 4, 100)), `  ${'Field'.padEnd(w)}  │ Value`, '  ' + '─'.repeat(w + 2) + '┼' + '─'.repeat(Math.max(4, Math.min(cols() - w - 8, 80)))];
  for (const [k, v] of rows) L.push(`  ${trunc(k, w).padEnd(w)}  │ ${v}`);
  return L.join('\n');
}
function gridText(title, headers, rows) {
  const t = fmtTable(headers, rows);
  return ['', `  ${title}`, '  ' + '─'.repeat(Math.min(cols() - 4, 100)), '  ' + t.header, '  ' + '─'.repeat(Math.min(cols() - 4, Math.max(10, t.header.length))), ...(t.lines.length ? t.lines.map((l) => '  ' + l) : ['  (none)'])].join('\n');
}

// ---------------------------------------------------------------- handing the terminal to another command
function finishChild(msg) {
  out(`${msg ? '\n' + msg : ''}\n\nPress any key to return…`);
  process.stdin.setRawMode(true); process.stdin.resume(); mode = 'wait';
}
function child(bin, argv) { // runs it on the real terminal (exec, logs, port-forward, ssm...), then waits for a key
  mode = 'child'; dirty = true;
  process.stdin.setRawMode(false); process.stdin.pause(); leaveScreen();
  out(`\n$ ${bin} ${argv.join(' ')}\n\n`);
  let done = false;
  const end = (msg) => { if (done) return; done = true; finishChild(msg); };
  const p = spawn(bin, argv, { stdio: 'inherit' });
  p.on('error', (e) => end(e.code === 'ENOENT' ? `${bin} was not found.` : e.message));
  p.on('exit', (code, sig) => end(code ? `[${bin} exited with code ${code}]` : sig ? `[${bin} was stopped by ${sig}]` : ''));
}
function showText(text) { // prints a table in the normal screen (so you can scroll back), then waits for a key
  mode = 'child'; dirty = false;
  process.stdin.setRawMode(false); process.stdin.pause(); leaveScreen();
  out('\n' + text + '\n'); finishChild('');
}
function say(msg) { if (menu) { menu.msg = msg; inp = null; mode = 'menu'; draw(); } }
function ask(q, def, cb, secret) { inp = { q, def, secret, buf: '', err: '', cb }; mode = 'input'; draw(); }
function confirmRun(desc, bin, argv) { // changes only run after the exact command is shown and you type y
  menu.msg = `Will run: ${bin} ${argv.join(' ')}`;
  ask(`${desc}. Type y to run it`, '', (v) => { if (v.trim().toLowerCase() === 'y') child(bin, argv); else menu.msg = 'Cancelled, nothing was changed.'; });
}
function details(fn) { // an action that loads something and shows it as a table
  return async () => { say('Loading…'); try { showText(await fn()); } catch (e) { say(e.message); } };
}

// ---------------------------------------------------------------- generic list view
function listView({ title, tag, headers, fetch, open, actions, account, empty, note: n }) {
  return {
    title, tag, account, empty, actions, open,
    async load() {
      const rows = await fetch(), t = fmtTable(headers, rows.map((r) => r.cells));
      return { items: rows.map((r, i) => ({ text: t.lines[i], raw: r.raw, name: r.name || String(r.cells[0] || ''), extra: r.extra })), header: t.header, note: typeof n === 'function' ? n(rows) : n };
    },
  };
}
const menuView = (title, entries, extra = {}) => ({ title, ...extra, load: async () => ({ items: entries.map((e) => ({ text: e.text, go: e.go, name: e.text })) }), open: (it) => it.go() });

// ================================================================ KUBERNETES
const KINDS = ['pods', 'deployments', 'services', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs', 'ingresses', 'configmaps', 'secrets', 'persistentvolumeclaims'];
const WORKLOADS = ['pods', 'deployments', 'statefulsets', 'daemonsets'];
const CAN_LOG = [...WORKLOADS, 'jobs'], CAN_EXEC = WORKLOADS, CAN_FORWARD = [...WORKLOADS, 'services'];
const kflags = (ctx, ns) => [...(ctx ? ['--context', ctx] : []), ...(ns ? ['-n', ns] : [])];
const kube = async (args, ctx, ns) => lines(await exec('kubectl', [...kflags(ctx, ns), ...args]));
const ctxNamespace = async (ctx) => { try { return ((await kube(['config', 'view', '--minify', '-o', 'jsonpath={..namespace}'], ctx))[0] || '').trim(); } catch { return ''; } };

function k8sRoot() {
  return { title: 'Kubernetes', tag: 'k8s', empty: 'No contexts found. Is kubectl configured?', open: (it) => push(nsView(it.name)),
    async load() {
      const names = (await kube(['config', 'get-contexts', '-o', 'name'])).map((s) => s.trim());
      let cur = ''; try { cur = ((await kube(['config', 'current-context']))[0] || '').trim(); } catch {}
      return { items: names.map((n) => ({ text: n, name: n })), select: Math.max(0, names.indexOf(cur)), note: cur ? `current context: ${cur}` : '' };
    } };
}
function nsView(ctx) {
  return { title: ctx, open: (it) => push(kindView(ctx, it.name)),
    async load() {
      try {
        const ns = (await kube(['get', 'namespaces', '-o', 'custom-columns=NAME:.metadata.name', '--no-headers'], ctx)).map((s) => s.trim());
        return { items: ns.map((n) => ({ text: n, name: n })), select: Math.max(0, ns.indexOf(await ctxNamespace(ctx))) };
      } catch (e) {
        if (!/forbidden/i.test(e.message)) throw e;
        const ns = (await ctxNamespace(ctx)) || 'default'; // no permission to list namespaces: offer the context's own one
        return { items: [{ text: ns, name: ns }], note: 'You cannot list namespaces in this cluster; showing this context’s namespace.' };
      }
    } };
}
function kindView(ctx, ns) {
  return { title: ns, open: (it) => push(k8sResources(ctx, ns, it.name)), load: async () => ({ items: KINDS.map((k) => ({ text: k, name: k })) }) };
}
function k8sResources(ctx, ns, kind) {
  return { title: kind, empty: `No ${kind} in namespace “${ns}”.`, open: (it) => openMenu(it),
    actions: (it) => k8sActions(ctx, ns, kind, it.name),
    async load() {
      const ls = await kube(['get', kind], ctx, ns), head = ls.length && /^NAME\b/.test(ls[0]) ? ls.shift() : '';
      return { items: ls.map((l) => ({ text: l, name: l.trim().split(/\s+/)[0] })), header: head };
    } };
}
const SHELL = 'command -v bash >/dev/null 2>&1 && exec bash || exec sh';
function k8sActions(ctx, ns, kind, name) {
  const f = kflags(ctx, ns), ref = `${kind}/${name}`, a = [];
  const view = (argv) => () => child('kubectl', [...f, ...argv]);
  a.push({ label: 'Details (describe)', go: view(['describe', kind, name]) });
  a.push({ label: 'YAML', go: view(['get', kind, name, '-o', 'yaml']) });
  if (CAN_LOG.includes(kind)) {
    a.push({ label: 'Logs (last 200 lines)', go: view(['logs', ref, '--all-containers=true', '--tail=200']) });
    a.push({ label: 'Logs (follow; Ctrl-C to stop)', go: view(['logs', ref, '--all-containers=true', '--tail=50', '-f']) });
  }
  if (CAN_EXEC.includes(kind)) a.push({ label: 'Exec into a shell', go: () => execShell(ctx, ns, kind, name, ref) });
  if (CAN_FORWARD.includes(kind)) {
    a.push({ label: 'Port forward', go: () => ask('Local:remote port (e.g. 8080:80, or just 80)', '', (v) => {
      const m = /^(\d{1,5})(?::(\d{1,5}))?$/.exec(v.trim());
      if (!m || [m[1], m[2] || m[1]].some((p) => +p < 1 || +p > 65535)) return 'Enter ports 1–65535, like 8080:80.';
      child('kubectl', [...f, 'port-forward', ref, v.trim()]);
    }) });
  }
  return a;
}
async function execShell(ctx, ns, kind, name, ref) {
  const go = (c) => child('kubectl', [...kflags(ctx, ns), 'exec', '-it', ref, ...(c ? ['-c', c] : []), '--', 'sh', '-c', SHELL]);
  if (kind !== 'pods') return go('');
  let cs = [];
  try { cs = (await kube(['get', 'pod', name, '-o', 'jsonpath={.spec.containers[*].name}'], ctx, ns)).join(' ').split(/\s+/).filter(Boolean); } catch (e) { return say(e.message); }
  if (cs.length > 1) ask(`Container (${cs.join(' / ')})`, cs[0], (v) => { const c = v.trim() || cs[0]; if (!cs.includes(c)) return `No container called “${c}”.`; go(c); });
  else go(cs[0] || '');
}

// ================================================================ AWS
const STATIC_REGIONS = ['us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'ap-south-1', 'ap-south-2', 'ap-southeast-1', 'ap-southeast-2', 'ap-southeast-3', 'ap-northeast-1', 'ap-northeast-2', 'ap-northeast-3', 'ap-east-1', 'ca-central-1', 'eu-central-1', 'eu-central-2', 'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-north-1', 'eu-south-1', 'me-south-1', 'me-central-1', 'af-south-1', 'sa-east-1'];
const aflags = (a) => [...(a.profile ? ['--profile', a.profile] : []), '--region', a.region || a.defRegion || 'us-east-1'];
async function aws(a, args) { const o = await exec('aws', [...aflags(a), ...args, '--output', 'json'], { AWS_PAGER: '' }); return o.trim() ? JSON.parse(o) : {}; }
const awsTry = (a, args) => aws(a, args).catch((e) => ({ _error: e.message.split('\n')[0] }));
const chunks = (arr, n) => { const r = []; for (let i = 0; i < arr.length; i += n) r.push(arr.slice(i, i + n)); return r; };

function configProfiles() { // profile names and non-secret settings from ~/.aws/config (the credentials file is never read)
  const file = process.env.AWS_CONFIG_FILE || path.join(os.homedir(), '.aws', 'config'), res = {};
  let cur = null;
  try {
    for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = /^\s*\[(?:profile\s+)?([^\]\s]+)\s*\]/.exec(l);
      if (m && !/^\s*\[(sso-session|services)\b/.test(l)) { cur = res[m[1]] = {}; continue; }
      if (/^\s*\[/.test(l)) { cur = null; continue; }
      const kv = /^\s*(region|sso_account_id|sso_role_name|role_arn|sso_session|sso_start_url)\s*=\s*(.+?)\s*$/.exec(l);
      if (kv && cur) cur[kv[1]] = kv[2];
    }
  } catch {}
  return res;
}

function awsRoot() {
  return { title: 'AWS', tag: 'aws', empty: 'No AWS accounts configured. Run: aws configure   (or: aws configure sso)',
    open: (it) => push(regionView({ profile: it.profile, defRegion: it.region })),
    async load() {
      let names = []; try { names = lines(await exec('aws', ['configure', 'list-profiles'])).map((s) => s.trim()); } catch (e) { if (/not found/.test(e.message)) throw e; }
      const conf = configProfiles(), rows = [];
      if (process.env.AWS_ACCESS_KEY_ID && !names.includes(process.env.AWS_PROFILE || '\0')) rows.push({ profile: '', name: '(environment credentials)', region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || '', info: 'AWS_ACCESS_KEY_ID in this shell' });
      for (const n of names) {
        const c = conf[n] || {}, acct = c.sso_account_id || (c.role_arn && (/::(\d+):/.exec(c.role_arn) || [])[1]) || '';
        rows.push({ profile: n, name: n, region: c.region || '', info: [c.sso_session || c.sso_start_url ? 'SSO' : c.role_arn ? 'assumes role' : 'access key', acct && `account ${acct}`, c.sso_role_name].filter(Boolean).join(' · ') });
      }
      const t = fmtTable(['Account (profile)', 'Region', 'Type'], rows.map((r) => [r.name, r.region, r.info]));
      const want = process.env.AWS_PROFILE || 'default', sel = rows.findIndex((r) => r.profile === want);
      return { items: rows.map((r, i) => ({ text: t.lines[i], name: r.name, profile: r.profile, region: r.region })), header: t.header, select: Math.max(0, sel) };
    } };
}
function regionView(account) {
  return { title: account.profile || 'environment', tag: 'account', account, open: (it) => push(serviceView({ ...account, region: it.name })),
    async load() {
      const id = await aws(account, ['sts', 'get-caller-identity']); // fails first if the login is missing or expired
      const rr = await awsTry(account, ['ec2', 'describe-regions']);
      const names = rr.Regions ? rr.Regions.map((r) => r.RegionName).sort() : STATIC_REGIONS;
      const def = account.defRegion || process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'us-east-1';
      return { items: names.map((n) => ({ text: n, name: n })), select: Math.max(0, names.indexOf(def)), note: `Account ${id.Account} · ${id.Arn}   — pick a region` };
    } };
}
function serviceView(a) {
  const e = [
    ['EC2 · Instances  (start, stop, reboot, connect)', () => ec2Instances(a)],
    ['EC2 · Volumes', () => ec2Volumes(a)],
    ['EC2 · Elastic IPs', () => elasticIps(a)],
    ['VPC · VPCs  (subnets, security groups, routes, gateways)', () => vpcList(a)],
    ['Load balancers  (listeners, target groups, target health)', () => lbList(a)],
    ['EKS · Clusters  (node groups, add-ons, kubeconfig)', () => eksClusters(a)],
    ['ECS · Clusters  (services, tasks)', () => ecsClusters(a)],
    ['ECR · Repositories  (images)', () => ecrRepos(a)],
    ['Lambda · Functions  (details, logs, invoke)', () => lambdaList(a)],
    ['Secrets Manager · Secrets  (read, edit, create)', () => secretsList(a)],
    ['SSM · Parameter Store  (read, edit, create)', () => paramsList(a)],
    ['S3 · Buckets', () => s3Buckets(a)],
    ['RDS · Databases  (start, stop, reboot)', () => rdsInstances(a)],
    ['RDS · Aurora/Multi-AZ clusters', () => rdsClusters(a)],
    ['DynamoDB · Tables  (browse items)', () => ddbTables(a)],
    ['SQS · Queues', () => sqsQueues(a)],
    ['SNS · Topics  (subscriptions)', () => snsTopics(a)],
    ['CloudFront · Distributions  (invalidate cache)', () => cloudfront(a)],
    ['CloudWatch Logs · Log groups  (tail)', () => logGroups(a)],
    ['Route 53 · Hosted zones  (records)', () => hostedZones(a)],
    ['IAM · Users, roles, groups, policies  (read-only)', () => iamMenu(a)],
  ];
  return menuView(a.region, e.map(([text, mk]) => ({ text, go: () => push(mk()) })), { tag: 'region', account: a });
}

// ---- EC2
const instanceRow = (i) => ({ cells: [tagName(i.Tags), i.InstanceId, i.State.Name, i.InstanceType, i.Placement.AvailabilityZone, i.PrivateIpAddress || '', i.PublicIpAddress || ''], raw: i, name: tagName(i.Tags) || i.InstanceId });
function ec2Instances(a, filters, title) {
  return listView({ title: title || 'EC2 instances', account: a, headers: ['Name', 'Instance', 'State', 'Type', 'Zone', 'Private IP', 'Public IP'], empty: 'No instances in this region.',
    fetch: async () => (await aws(a, ['ec2', 'describe-instances', ...(filters ? ['--filters', ...filters] : [])])).Reservations.flatMap((r) => r.Instances).filter((i) => i.State.Name !== 'terminated').map(instanceRow),
    open: (it) => openMenu(it),
    actions: (it) => {
      const id = it.raw.InstanceId, x = [{ label: 'Details (table)', go: details(async () => kvText(`EC2 instance ${id}`, (await aws(a, ['ec2', 'describe-instances', '--instance-ids', id])).Reservations[0].Instances[0])) }];
      x.push({ label: 'Start', go: () => confirmRun(`Start ${it.name}`, 'aws', [...aflags(a), 'ec2', 'start-instances', '--instance-ids', id]) });
      x.push({ label: 'Stop', go: () => confirmRun(`Stop ${it.name}`, 'aws', [...aflags(a), 'ec2', 'stop-instances', '--instance-ids', id]) });
      x.push({ label: 'Reboot', go: () => confirmRun(`Reboot ${it.name}`, 'aws', [...aflags(a), 'ec2', 'reboot-instances', '--instance-ids', id]) });
      x.push({ label: 'Connect (SSM Session Manager)', go: async () => {
        try { await exec('session-manager-plugin', ['--version']); } catch (e) { if (/not found/.test(e.message)) return say('The AWS session-manager-plugin is not installed on this machine.\nInstall it first (macOS: brew install --cask session-manager-plugin), then try again.'); }
        if (it.raw.State.Name !== 'running') return say('The instance is not running.');
        child('aws', [...aflags(a), 'ssm', 'start-session', '--target', id]);
      } });
      x.push({ label: 'Security groups', go: details(async () => gridText(`Security groups of ${id}`, ['Group', 'Name'], (it.raw.SecurityGroups || []).map((g) => [g.GroupId, g.GroupName]))) });
      return x;
    } });
}
function ec2Volumes(a) {
  return listView({ title: 'EBS volumes', account: a, headers: ['Name', 'Volume', 'Size', 'Type', 'State', 'Zone', 'Attached to'], empty: 'No volumes.',
    fetch: async () => (await aws(a, ['ec2', 'describe-volumes'])).Volumes.map((v) => ({ cells: [tagName(v.Tags), v.VolumeId, v.Size + ' GiB', v.VolumeType, v.State, v.AvailabilityZone, (v.Attachments[0] || {}).InstanceId || ''], raw: v, name: v.VolumeId })),
    open: (it) => openMenu(it), actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`Volume ${it.raw.VolumeId}`, it.raw)) }] });
}
function elasticIps(a) {
  return listView({ title: 'Elastic IPs', account: a, headers: ['Name', 'Public IP', 'Allocation', 'Instance', 'Private IP'], empty: 'No Elastic IPs.',
    fetch: async () => (await aws(a, ['ec2', 'describe-addresses'])).Addresses.map((v) => ({ cells: [tagName(v.Tags), v.PublicIp, v.AllocationId, v.InstanceId || '', v.PrivateIpAddress || ''], raw: v, name: v.PublicIp })),
    open: (it) => openMenu(it), actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`Elastic IP ${it.raw.PublicIp}`, it.raw)) }] });
}

// ---- VPC
function vpcList(a) {
  return listView({ title: 'VPCs', account: a, headers: ['Name', 'VPC', 'CIDR', 'State', 'Default'], empty: 'No VPCs.',
    fetch: async () => (await aws(a, ['ec2', 'describe-vpcs'])).Vpcs.map((v) => ({ cells: [tagName(v.Tags), v.VpcId, v.CidrBlock, v.State, v.IsDefault ? 'default' : ''], raw: v, name: tagName(v.Tags) || v.VpcId })),
    open: (it) => push(vpcMenu(a, it.raw.VpcId, it.name)),
    actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`VPC ${it.raw.VpcId}`, it.raw)) }, { label: 'Open (subnets, security groups, ...)', go: () => push(vpcMenu(a, it.raw.VpcId, it.name)) }] });
}
function vpcMenu(a, vpc, name) {
  const f = [`Name=vpc-id,Values=${vpc}`];
  const e = [['Subnets', () => subnets(a, f)], ['Security groups', () => secGroups(a, f)], ['Route tables', () => routeTables(a, f)],
    ['Internet gateways', () => gateways(a, vpc)], ['NAT gateways', () => natGateways(a, f)], ['Network ACLs', () => nacls(a, f)],
    ['VPC endpoints', () => endpoints(a, f)], ['EC2 instances in this VPC', () => ec2Instances(a, f, 'EC2 instances in VPC')]];
  return menuView(name, e.map(([text, mk]) => ({ text, go: () => push(mk()) })), { account: a });
}
const simpleDetails = (label, fn) => (it) => [{ label: 'Details (table)', go: details(async () => kvText(`${label} ${fn(it.raw)}`, it.raw)) }];
function subnets(a, f) {
  return listView({ title: 'Subnets', account: a, headers: ['Name', 'Subnet', 'CIDR', 'Zone', 'Free IPs', 'Public IP on launch'], empty: 'No subnets.',
    fetch: async () => (await aws(a, ['ec2', 'describe-subnets', '--filters', ...f])).Subnets.map((s) => ({ cells: [tagName(s.Tags), s.SubnetId, s.CidrBlock, s.AvailabilityZone, s.AvailableIpAddressCount, s.MapPublicIpOnLaunch ? 'yes' : 'no'], raw: s, name: s.SubnetId })),
    open: (it) => openMenu(it), actions: simpleDetails('Subnet', (r) => r.SubnetId) });
}
function secGroups(a, f) {
  return listView({ title: 'Security groups', account: a, headers: ['Name', 'Group', 'Description', 'In', 'Out'], empty: 'No security groups.',
    fetch: async () => (await aws(a, ['ec2', 'describe-security-groups', '--filters', ...f])).SecurityGroups.map((g) => ({ cells: [g.GroupName, g.GroupId, g.Description, g.IpPermissions.length, g.IpPermissionsEgress.length], raw: g, name: g.GroupId })),
    open: (it) => openMenu(it),
    actions: (it) => [{ label: 'Details + rules (table)', go: details(async () => {
      const g = it.raw, rules = (perms) => perms.flatMap((p) => {
        const port = p.IpProtocol === '-1' ? 'all' : p.FromPort === p.ToPort ? String(p.FromPort) : `${p.FromPort}-${p.ToPort}`;
        const src = [...(p.IpRanges || []).map((r) => r.CidrIp + (r.Description ? ` (${r.Description})` : '')), ...(p.Ipv6Ranges || []).map((r) => r.CidrIpv6), ...(p.UserIdGroupPairs || []).map((r) => r.GroupId), ...(p.PrefixListIds || []).map((r) => r.PrefixListId)];
        return (src.length ? src : ['—']).map((s) => [p.IpProtocol === '-1' ? 'all' : p.IpProtocol, port, s]);
      });
      return kvText(`Security group ${g.GroupId}`, { GroupName: g.GroupName, Description: g.Description, VpcId: g.VpcId, OwnerId: g.OwnerId, Tags: g.Tags || [] }) + '\n' + gridText('Inbound rules', ['Protocol', 'Port', 'Source'], rules(g.IpPermissions)) + '\n' + gridText('Outbound rules', ['Protocol', 'Port', 'Destination'], rules(g.IpPermissionsEgress));
    }) }] });
}
function routeTables(a, f) {
  return listView({ title: 'Route tables', account: a, headers: ['Name', 'Route table', 'Main', 'Routes', 'Subnets'], empty: 'No route tables.',
    fetch: async () => (await aws(a, ['ec2', 'describe-route-tables', '--filters', ...f])).RouteTables.map((r) => ({ cells: [tagName(r.Tags), r.RouteTableId, r.Associations.some((x) => x.Main) ? 'main' : '', r.Routes.length, r.Associations.filter((x) => x.SubnetId).length], raw: r, name: r.RouteTableId })),
    open: (it) => openMenu(it),
    actions: (it) => [{ label: 'Details + routes (table)', go: details(async () => kvText(`Route table ${it.raw.RouteTableId}`, { VpcId: it.raw.VpcId, Tags: it.raw.Tags || [], Associations: it.raw.Associations.map((x) => x.Main ? 'main' : x.SubnetId) }) + '\n' + gridText('Routes', ['Destination', 'Target', 'State'], it.raw.Routes.map((r) => [r.DestinationCidrBlock || r.DestinationIpv6CidrBlock || r.DestinationPrefixListId, r.GatewayId || r.NatGatewayId || r.TransitGatewayId || r.VpcPeeringConnectionId || r.InstanceId || r.NetworkInterfaceId || '', r.State]))) }] });
}
function gateways(a, vpc) {
  return listView({ title: 'Internet gateways', account: a, headers: ['Name', 'Gateway', 'State'], empty: 'No internet gateway attached.',
    fetch: async () => (await aws(a, ['ec2', 'describe-internet-gateways', '--filters', `Name=attachment.vpc-id,Values=${vpc}`])).InternetGateways.map((g) => ({ cells: [tagName(g.Tags), g.InternetGatewayId, (g.Attachments[0] || {}).State || ''], raw: g, name: g.InternetGatewayId })),
    open: (it) => openMenu(it), actions: simpleDetails('Internet gateway', (r) => r.InternetGatewayId) });
}
function natGateways(a, f) {
  return listView({ title: 'NAT gateways', account: a, headers: ['Name', 'NAT gateway', 'State', 'Subnet', 'Public IP', 'Private IP'], empty: 'No NAT gateways.',
    fetch: async () => (await aws(a, ['ec2', 'describe-nat-gateways', '--filter', ...f])).NatGateways.map((g) => ({ cells: [tagName(g.Tags), g.NatGatewayId, g.State, g.SubnetId, (g.NatGatewayAddresses[0] || {}).PublicIp || '', (g.NatGatewayAddresses[0] || {}).PrivateIp || ''], raw: g, name: g.NatGatewayId })),
    open: (it) => openMenu(it), actions: simpleDetails('NAT gateway', (r) => r.NatGatewayId) });
}
function nacls(a, f) {
  return listView({ title: 'Network ACLs', account: a, headers: ['Name', 'ACL', 'Default', 'Subnets', 'Entries'], empty: 'No network ACLs.',
    fetch: async () => (await aws(a, ['ec2', 'describe-network-acls', '--filters', ...f])).NetworkAcls.map((n) => ({ cells: [tagName(n.Tags), n.NetworkAclId, n.IsDefault ? 'default' : '', n.Associations.length, n.Entries.length], raw: n, name: n.NetworkAclId })),
    open: (it) => openMenu(it), actions: simpleDetails('Network ACL', (r) => r.NetworkAclId) });
}
function endpoints(a, f) {
  return listView({ title: 'VPC endpoints', account: a, headers: ['Endpoint', 'Service', 'Type', 'State'], empty: 'No VPC endpoints.',
    fetch: async () => (await aws(a, ['ec2', 'describe-vpc-endpoints', '--filters', ...f])).VpcEndpoints.map((e) => ({ cells: [e.VpcEndpointId, e.ServiceName, e.VpcEndpointType, e.State], raw: e, name: e.VpcEndpointId })),
    open: (it) => openMenu(it), actions: simpleDetails('VPC endpoint', (r) => r.VpcEndpointId) });
}

// ---- load balancers → listeners / target groups → targets
function lbList(a) {
  return listView({ title: 'Load balancers', account: a, headers: ['Name', 'Type', 'Scheme', 'State', 'VPC', 'DNS name'], empty: 'No load balancers in this region.',
    fetch: async () => (await aws(a, ['elbv2', 'describe-load-balancers'])).LoadBalancers.map((l) => ({ cells: [l.LoadBalancerName, l.Type, l.Scheme, l.State.Code, l.VpcId, l.DNSName], raw: l, name: l.LoadBalancerName })),
    open: (it) => push(lbMenu(a, it.raw)),
    actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`Load balancer ${it.name}`, it.raw)) }, { label: 'Open (listeners, target groups)', go: () => push(lbMenu(a, it.raw)) }] });
}
function lbMenu(a, lb) {
  return menuView(lb.LoadBalancerName, [{ text: 'Target groups  (with healthy count)', go: () => push(targetGroups(a, lb)) }, { text: 'Listeners  (ports, default action)', go: () => push(listeners(a, lb)) }], { account: a });
}
const tail = (arn) => String(arn || '').split('/').slice(-2, -1)[0] || String(arn || '').split('/').pop();
function listeners(a, lb) {
  return listView({ title: 'Listeners', account: a, headers: ['Port', 'Protocol', 'Default action', 'Certificate / policy'], empty: 'No listeners.',
    fetch: async () => (await aws(a, ['elbv2', 'describe-listeners', '--load-balancer-arn', lb.LoadBalancerArn])).Listeners.map((l) => ({
      cells: [l.Port, l.Protocol, (l.DefaultActions || []).map((d) => d.Type + (d.TargetGroupArn ? ' → ' + tail(d.TargetGroupArn) : d.RedirectConfig ? ` → ${d.RedirectConfig.Protocol}://${d.RedirectConfig.Host}:${d.RedirectConfig.Port}` : d.ForwardConfig ? ' → ' + d.ForwardConfig.TargetGroups.map((t) => tail(t.TargetGroupArn)).join(', ') : '')).join('; '), (l.Certificates || []).length ? `cert · ${l.SslPolicy || ''}` : ''], raw: l, name: `${l.Protocol}:${l.Port}` })),
    open: (it) => openMenu(it),
    actions: (it) => [{ label: 'Details + rules (table)', go: details(async () => {
      const r = await aws(a, ['elbv2', 'describe-rules', '--listener-arn', it.raw.ListenerArn]);
      const cond = (c) => `${c.Field}: ${[...(c.Values || []), ...((c.PathPatternConfig || {}).Values || []), ...((c.HostHeaderConfig || {}).Values || [])].filter((v, i, x) => x.indexOf(v) === i).join(', ')}`;
      const act = (d) => d.Type + (d.TargetGroupArn ? ' → ' + tail(d.TargetGroupArn) : d.RedirectConfig ? ' redirect' : d.FixedResponseConfig ? ` fixed ${d.FixedResponseConfig.StatusCode}` : d.ForwardConfig ? ' → ' + d.ForwardConfig.TargetGroups.map((t) => tail(t.TargetGroupArn)).join(', ') : '');
      return kvText(`Listener ${it.name}`, it.raw) + '\n' + gridText('Rules', ['Priority', 'If', 'Then'], r.Rules.map((x) => [x.Priority, x.Conditions.map(cond).join(' and ') || '(default)', x.Actions.map(act).join('; ')]));
    }) }] });
}
function targetGroups(a, lb) {
  return listView({ title: 'Target groups', account: a, headers: ['Name', 'Protocol:Port', 'Type', 'Healthy', 'Health check'], empty: 'No target groups on this load balancer.',
    fetch: async () => {
      const tgs = (await aws(a, ['elbv2', 'describe-target-groups', '--load-balancer-arn', lb.LoadBalancerArn])).TargetGroups;
      return Promise.all(tgs.map(async (t) => {
        const h = await awsTry(a, ['elbv2', 'describe-target-health', '--target-group-arn', t.TargetGroupArn]);
        const all = h.TargetHealthDescriptions || [], ok = all.filter((x) => x.TargetHealth.State === 'healthy').length;
        return { cells: [t.TargetGroupName, `${t.Protocol}:${t.Port}`, t.TargetType, h._error ? '?' : `${ok}/${all.length}`, `${t.HealthCheckProtocol} ${t.HealthCheckPath || ''} :${t.HealthCheckPort}`.trim()], raw: t, name: t.TargetGroupName };
      }));
    },
    open: (it) => push(targets(a, it.raw)),
    actions: (it) => [{ label: 'Targets and health', go: () => push(targets(a, it.raw)) }, { label: 'Details (table)', go: details(async () => kvText(`Target group ${it.name}`, it.raw)) }] });
}
function targets(a, tg) {
  return listView({ title: tg.TargetGroupName, account: a, headers: ['Target', 'Port', 'Health', 'Reason', 'Description'], empty: 'No targets registered.',
    fetch: async () => (await aws(a, ['elbv2', 'describe-target-health', '--target-group-arn', tg.TargetGroupArn])).TargetHealthDescriptions.map((d) => ({ cells: [d.Target.Id, d.Target.Port, d.TargetHealth.State, d.TargetHealth.Reason || '', d.TargetHealth.Description || ''], raw: d, name: d.Target.Id })),
    open: (it) => openMenu(it), actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`Target ${it.name}`, it.raw)) }] });
}

// ---- S3
function s3Buckets(a) {
  return listView({ title: 'S3 buckets', account: a, headers: ['Bucket', 'Created'], empty: 'No buckets.',
    fetch: async () => (await aws(a, ['s3api', 'list-buckets'])).Buckets.map((b) => ({ cells: [b.Name, when(b.CreationDate)], raw: b, name: b.Name })),
    open: (it) => push(s3Objects(a, it.name, '')),
    actions: (it) => [{ label: 'Browse objects', go: () => push(s3Objects(a, it.name, '')) }, { label: 'Details (table)', go: details(async () => {
      const b = it.name, [loc, ver, enc, pab, tags] = await Promise.all([['get-bucket-location'], ['get-bucket-versioning'], ['get-bucket-encryption'], ['get-public-access-block'], ['get-bucket-tagging']].map((c) => awsTry(a, ['s3api', ...c, '--bucket', b])));
      const pick = (o, f) => (o._error ? '(' + o._error.replace(/^.*\): /, '') + ')' : f(o));
      return kvText(`S3 bucket ${b}`, { Created: when(it.raw.CreationDate), Region: pick(loc, (o) => o.LocationConstraint || 'us-east-1'), Versioning: pick(ver, (o) => o.Status || 'off'), Encryption: pick(enc, (o) => o.ServerSideEncryptionConfiguration.Rules.map((r) => r.ApplyServerSideEncryptionByDefault.SSEAlgorithm).join(', ')), PublicAccessBlock: pick(pab, (o) => o.PublicAccessBlockConfiguration), Tags: pick(tags, (o) => o.TagSet) });
    }) }] });
}
function s3Objects(a, bucket, prefix) {
  return listView({ title: prefix ? prefix.replace(/\/$/, '').split('/').pop() + '/' : bucket, account: a, headers: ['Name', 'Size', 'Modified', 'Class'], empty: 'This folder is empty.',
    note: (rows) => (rows.length >= 500 ? 'Showing the first 500 entries.' : ''),
    fetch: async () => {
      const r = await aws(a, ['s3api', 'list-objects-v2', '--bucket', bucket, '--prefix', prefix, '--delimiter', '/', '--max-items', '500']);
      return [...(r.CommonPrefixes || []).map((p) => ({ cells: ['▸ ' + p.Prefix.slice(prefix.length), '', '', ''], raw: p, name: p.Prefix, extra: 'dir' })),
        ...(r.Contents || []).filter((o) => o.Key !== prefix).map((o) => ({ cells: [o.Key.slice(prefix.length), human(o.Size), when(o.LastModified), o.StorageClass || ''], raw: o, name: o.Key }))];
    },
    open: (it) => (it.extra === 'dir' ? push(s3Objects(a, bucket, it.name)) : openMenu(it)),
    actions: (it) => (it.extra === 'dir' ? [{ label: 'Open folder', go: () => push(s3Objects(a, bucket, it.name)) }] : [
      { label: 'Details (table)', go: details(async () => kvText(`s3://${bucket}/${it.name}`, await aws(a, ['s3api', 'head-object', '--bucket', bucket, '--key', it.name]))) },
      { label: 'Presigned download link (valid 1 hour)', go: async () => { try { say('Link (valid 1 hour):\n' + (await exec('aws', [...aflags(a), 's3', 'presign', `s3://${bucket}/${it.name}`, '--expires-in', '3600'])).trim()); } catch (e) { say(e.message); } } }]) });
}

// ---- RDS
function rdsInstances(a) {
  return listView({ title: 'RDS databases', account: a, headers: ['Identifier', 'Engine', 'Class', 'Status', 'Multi-AZ', 'Endpoint'], empty: 'No RDS databases in this region.',
    fetch: async () => (await aws(a, ['rds', 'describe-db-instances'])).DBInstances.map((d) => ({ cells: [d.DBInstanceIdentifier, `${d.Engine} ${d.EngineVersion}`, d.DBInstanceClass, d.DBInstanceStatus, d.MultiAZ ? 'yes' : 'no', d.Endpoint ? `${d.Endpoint.Address}:${d.Endpoint.Port}` : ''], raw: d, name: d.DBInstanceIdentifier })),
    open: (it) => openMenu(it),
    actions: (it) => { const id = it.name; return [
      { label: 'Details (table)', go: details(async () => kvText(`RDS ${id}`, it.raw)) },
      { label: 'Start', go: () => confirmRun(`Start ${id}`, 'aws', [...aflags(a), 'rds', 'start-db-instance', '--db-instance-identifier', id]) },
      { label: 'Stop', go: () => confirmRun(`Stop ${id}`, 'aws', [...aflags(a), 'rds', 'stop-db-instance', '--db-instance-identifier', id]) },
      { label: 'Reboot', go: () => confirmRun(`Reboot ${id}`, 'aws', [...aflags(a), 'rds', 'reboot-db-instance', '--db-instance-identifier', id]) }]; } });
}
function rdsClusters(a) {
  return listView({ title: 'RDS clusters', account: a, headers: ['Identifier', 'Engine', 'Status', 'Members', 'Endpoint'], empty: 'No clusters.',
    fetch: async () => (await aws(a, ['rds', 'describe-db-clusters'])).DBClusters.map((d) => ({ cells: [d.DBClusterIdentifier, `${d.Engine} ${d.EngineVersion}`, d.Status, (d.DBClusterMembers || []).length, d.Endpoint || ''], raw: d, name: d.DBClusterIdentifier })),
    open: (it) => openMenu(it), actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`RDS cluster ${it.name}`, it.raw)) }] });
}

// ---- ECS
function ecsClusters(a) {
  return listView({ title: 'ECS clusters', account: a, headers: ['Cluster', 'Status', 'Services', 'Running', 'Pending', 'Instances'], empty: 'No ECS clusters.',
    fetch: async () => {
      const arns = (await aws(a, ['ecs', 'list-clusters'])).clusterArns; if (!arns.length) return [];
      const r = []; for (const c of chunks(arns, 100)) r.push(...(await aws(a, ['ecs', 'describe-clusters', '--clusters', ...c, '--include', 'STATISTICS'])).clusters);
      return r.map((c) => ({ cells: [c.clusterName, c.status, c.activeServicesCount, c.runningTasksCount, c.pendingTasksCount, c.registeredContainerInstancesCount], raw: c, name: c.clusterName }));
    },
    open: (it) => push(menuView(it.name, [{ text: 'Services  (details, redeploy, scale)', go: () => push(ecsServices(a, it.name)) }, { text: 'Tasks', go: () => push(ecsTasks(a, it.name)) }], { account: a })),
    actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`ECS cluster ${it.name}`, it.raw)) }] });
}
function ecsServices(a, cluster) {
  return listView({ title: 'Services', account: a, headers: ['Service', 'Status', 'Desired', 'Running', 'Pending', 'Launch', 'Task definition'], empty: 'No services in this cluster.',
    fetch: async () => {
      const arns = (await aws(a, ['ecs', 'list-services', '--cluster', cluster])).serviceArns; if (!arns.length) return [];
      const r = []; for (const c of chunks(arns, 10)) r.push(...(await aws(a, ['ecs', 'describe-services', '--cluster', cluster, '--services', ...c])).services);
      return r.map((s) => ({ cells: [s.serviceName, s.status, s.desiredCount, s.runningCount, s.pendingCount, s.launchType || 'capacity provider', String(s.taskDefinition).split('/').pop()], raw: s, name: s.serviceName }));
    },
    open: (it) => openMenu(it),
    actions: (it) => [
      { label: 'Details (table)', go: details(async () => kvText(`ECS service ${it.name}`, { ...it.raw, events: undefined }) + '\n' + gridText('Recent events', ['Time', 'Message'], (it.raw.events || []).slice(0, 8).map((e) => [when(e.createdAt), e.message]))) },
      { label: 'Tasks of this service', go: () => push(ecsTasks(a, cluster, it.name)) },
      { label: 'Force a new deployment (restart tasks)', go: () => confirmRun(`Redeploy ${it.name}`, 'aws', [...aflags(a), 'ecs', 'update-service', '--cluster', cluster, '--service', it.name, '--force-new-deployment', '--query', 'service.deployments[0].status']) },
      { label: 'Set desired count', go: () => ask('New desired count', String(it.raw.desiredCount), (v) => { if (!/^\d{1,4}$/.test(v.trim())) return 'Enter a whole number.'; confirmRun(`Scale ${it.name} to ${v.trim()}`, 'aws', [...aflags(a), 'ecs', 'update-service', '--cluster', cluster, '--service', it.name, '--desired-count', v.trim(), '--query', 'service.desiredCount']); }) }] });
}
function ecsTasks(a, cluster, service) {
  return listView({ title: service ? 'Tasks' : 'Tasks', account: a, headers: ['Task', 'Status', 'Wanted', 'Group', 'CPU/Mem', 'Started'], empty: 'No running tasks.',
    fetch: async () => {
      const arns = (await aws(a, ['ecs', 'list-tasks', '--cluster', cluster, ...(service ? ['--service-name', service] : [])])).taskArns; if (!arns.length) return [];
      const r = []; for (const c of chunks(arns, 100)) r.push(...(await aws(a, ['ecs', 'describe-tasks', '--cluster', cluster, '--tasks', ...c])).tasks);
      return r.map((t) => ({ cells: [t.taskArn.split('/').pop(), t.lastStatus, t.desiredStatus, t.group, `${t.cpu}/${t.memory}`, when(t.startedAt)], raw: t, name: t.taskArn.split('/').pop() }));
    },
    open: (it) => openMenu(it), actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`ECS task ${it.name}`, it.raw)) }] });
}

// ---- Lambda
function lambdaList(a) {
  return listView({ title: 'Lambda functions', account: a, headers: ['Function', 'Runtime', 'Memory', 'Timeout', 'Modified'], empty: 'No Lambda functions in this region.',
    fetch: async () => (await aws(a, ['lambda', 'list-functions'])).Functions.map((f) => ({ cells: [f.FunctionName, f.Runtime || f.PackageType, f.MemorySize + ' MB', f.Timeout + ' s', when(f.LastModified)], raw: f, name: f.FunctionName })),
    open: (it) => openMenu(it),
    actions: (it) => { const n = it.name, lg = `/aws/lambda/${n}`; return [
      { label: 'Details (table)', go: details(async () => kvText(`Lambda ${n}`, it.raw)) },
      { label: 'Logs (last hour)', go: () => child('aws', [...aflags(a), 'logs', 'tail', lg, '--since', '1h', '--format', 'short']) },
      { label: 'Logs (follow; Ctrl-C to stop)', go: () => child('aws', [...aflags(a), 'logs', 'tail', lg, '--since', '5m', '--follow', '--format', 'short']) },
      { label: 'Invoke (runs the function)', go: () => ask('JSON payload', '{}', (v) => {
        try { JSON.parse(v || '{}'); } catch { return 'That is not valid JSON.'; }
        confirmRun(`Invoke ${n}`, 'aws', [...aflags(a), 'lambda', 'invoke', '--function-name', n, '--cli-binary-format', 'raw-in-base64-out', '--payload', JSON.stringify(JSON.parse(v || '{}')), '/dev/stdout']);
      }) }]; } });
}

// ---- CloudWatch Logs
function logGroups(a) {
  return listView({ title: 'Log groups', account: a, headers: ['Log group', 'Stored', 'Retention'], empty: 'No log groups in this region.',
    fetch: async () => (await aws(a, ['logs', 'describe-log-groups'])).logGroups.map((g) => ({ cells: [g.logGroupName, human(g.storedBytes), g.retentionInDays ? g.retentionInDays + ' days' : 'never expires'], raw: g, name: g.logGroupName })),
    open: (it) => openMenu(it),
    actions: (it) => [
      { label: 'Details (table)', go: details(async () => kvText(`Log group ${it.name}`, it.raw)) },
      { label: 'Tail (last hour)', go: () => child('aws', [...aflags(a), 'logs', 'tail', it.name, '--since', '1h', '--format', 'short']) },
      { label: 'Follow (Ctrl-C to stop)', go: () => child('aws', [...aflags(a), 'logs', 'tail', it.name, '--since', '5m', '--follow', '--format', 'short']) }] });
}

// ---- Route 53
function hostedZones(a) {
  return listView({ title: 'Hosted zones', account: a, headers: ['Zone', 'Id', 'Visibility', 'Records'], empty: 'No hosted zones.',
    fetch: async () => (await aws(a, ['route53', 'list-hosted-zones'])).HostedZones.map((z) => ({ cells: [z.Name, z.Id.replace('/hostedzone/', ''), z.Config.PrivateZone ? 'private' : 'public', z.ResourceRecordSetCount], raw: z, name: z.Name })),
    open: (it) => push(records(a, it.raw)), actions: (it) => [{ label: 'Records', go: () => push(records(a, it.raw)) }, { label: 'Details (table)', go: details(async () => kvText(`Hosted zone ${it.name}`, it.raw)) }] });
}
function records(a, zone) {
  return listView({ title: 'Records', account: a, headers: ['Name', 'Type', 'TTL', 'Value'], empty: 'No records.',
    fetch: async () => (await aws(a, ['route53', 'list-resource-record-sets', '--hosted-zone-id', zone.Id.replace('/hostedzone/', '')])).ResourceRecordSets.map((r) => ({ cells: [r.Name, r.Type, r.TTL ?? '', r.AliasTarget ? 'ALIAS → ' + r.AliasTarget.DNSName : (r.ResourceRecords || []).map((x) => x.Value).join(', ')], raw: r, name: r.Name })),
    open: (it) => openMenu(it), actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`${it.raw.Type} ${it.name}`, it.raw)) }] });
}


// ---- IAM (read-only; global, so the region does not matter)
async function pmap(arr, n, fn) { const r = []; for (const c of chunks(arr, n)) r.push(...(await Promise.all(c.map(fn)))); return r; }
const noErr = (o) => (o && o._error ? { Error: o._error } : o);
function iamMenu(a) {
  const e = [['Users', () => iamUsers(a)], ['Roles', () => iamRoles(a)], ['Groups', () => iamGroups(a)], ['Customer-managed policies', () => iamPolicies(a)]];
  return menuView('IAM', e.map(([text, mk]) => ({ text, go: () => push(mk()) })), { account: a });
}
function iamUsers(a) {
  return listView({ title: 'IAM users', account: a, headers: ['User', 'Created', 'Password last used', 'Path'], empty: 'No IAM users.',
    fetch: async () => (await aws(a, ['iam', 'list-users'])).Users.map((u) => ({ cells: [u.UserName, when(u.CreateDate), when(u.PasswordLastUsed) || 'never', u.Path], raw: u, name: u.UserName })),
    open: (it) => openMenu(it),
    actions: (it) => [{ label: 'Details (table)', go: details(async () => {
      const n = it.name, [att, grp, keys, mfa] = await Promise.all([['list-attached-user-policies'], ['list-groups-for-user'], ['list-access-keys'], ['list-mfa-devices']].map((c) => awsTry(a, ['iam', ...c[0].split(' '), '--user-name', n])));
      return kvText(`IAM user ${n}`, { ...it.raw, AttachedPolicies: (att.AttachedPolicies || [noErr(att)]).map((p) => p.PolicyName || p.Error), Groups: (grp.Groups || [noErr(grp)]).map((g) => g.GroupName || g.Error), AccessKeys: (keys.AccessKeyMetadata || [noErr(keys)]).map((k) => k.AccessKeyId ? `${k.AccessKeyId} (${k.Status}, created ${when(k.CreateDate)})` : k.Error), MFA: (mfa.MFADevices || [noErr(mfa)]).map((m) => m.SerialNumber || m.Error) });
    }) }] });
}
function iamRoles(a) {
  return listView({ title: 'IAM roles', account: a, headers: ['Role', 'Created', 'Max session', 'Description'], empty: 'No IAM roles.',
    fetch: async () => (await aws(a, ['iam', 'list-roles'])).Roles.map((r) => ({ cells: [r.RoleName, when(r.CreateDate), (r.MaxSessionDuration || 0) / 3600 + ' h', r.Description || ''], raw: r, name: r.RoleName })),
    open: (it) => openMenu(it),
    actions: (it) => [{ label: 'Details + trust policy (table)', go: details(async () => {
      const att = await awsTry(a, ['iam', 'list-attached-role-policies', '--role-name', it.name]), r = { ...it.raw }; const trust = r.AssumeRolePolicyDocument; delete r.AssumeRolePolicyDocument;
      return kvText(`IAM role ${it.name}`, { ...r, AttachedPolicies: (att.AttachedPolicies || [noErr(att)]).map((p) => p.PolicyName || p.Error) }) + '\n' + kvText('Trust policy (who can assume this role)', trust);
    }) }] });
}
function iamGroups(a) {
  return listView({ title: 'IAM groups', account: a, headers: ['Group', 'Created', 'Path'], empty: 'No IAM groups.',
    fetch: async () => (await aws(a, ['iam', 'list-groups'])).Groups.map((g) => ({ cells: [g.GroupName, when(g.CreateDate), g.Path], raw: g, name: g.GroupName })),
    open: (it) => openMenu(it),
    actions: (it) => [{ label: 'Details + members (table)', go: details(async () => { const g = await aws(a, ['iam', 'get-group', '--group-name', it.name]); return kvText(`IAM group ${it.name}`, { ...g.Group, Members: g.Users.map((u) => u.UserName) }); }) }] });
}
function iamPolicies(a) {
  return listView({ title: 'IAM policies', account: a, headers: ['Policy', 'Attached to', 'Updated', 'Default version'], empty: 'No customer-managed policies.',
    fetch: async () => (await aws(a, ['iam', 'list-policies', '--scope', 'Local'])).Policies.map((p) => ({ cells: [p.PolicyName, p.AttachmentCount, when(p.UpdateDate), p.DefaultVersionId], raw: p, name: p.PolicyName })),
    open: (it) => openMenu(it),
    actions: (it) => [{ label: 'Details + policy document (table)', go: details(async () => { const v = await aws(a, ['iam', 'get-policy-version', '--policy-arn', it.raw.Arn, '--version-id', it.raw.DefaultVersionId]); return kvText(`IAM policy ${it.name}`, it.raw) + '\n' + kvText('Policy document', v.PolicyVersion.Document); }) }] });
}

// ---- CloudFront
function cloudfront(a) {
  return listView({ title: 'CloudFront', account: a, headers: ['Id', 'Domain', 'Aliases', 'Status', 'Enabled', 'Origins'], empty: 'No CloudFront distributions.',
    fetch: async () => ((await aws(a, ['cloudfront', 'list-distributions'])).DistributionList.Items || []).map((d) => ({ cells: [d.Id, d.DomainName, (d.Aliases.Items || []).join(', '), d.Status, d.Enabled ? 'yes' : 'no', (d.Origins.Items || []).map((o) => o.DomainName).join(', ')], raw: d, name: d.Id })),
    open: (it) => openMenu(it),
    actions: (it) => [
      { label: 'Details (table)', go: details(async () => kvText(`CloudFront ${it.name}`, it.raw)) },
      { label: 'Recent invalidations', go: details(async () => gridText(`Invalidations of ${it.name}`, ['Id', 'Status', 'Created'], ((await aws(a, ['cloudfront', 'list-invalidations', '--distribution-id', it.name])).InvalidationList.Items || []).slice(0, 20).map((i) => [i.Id, i.Status, when(i.CreateTime)]))) },
      { label: 'Invalidate cache paths', go: () => ask('Paths (space separated)', '/*', (v) => { const ps = v.trim().split(/\s+/).filter(Boolean); if (!ps.length || ps.some((p) => !p.startsWith('/'))) return 'Each path must start with /, like /* or /index.html.'; confirmRun(`Invalidate ${ps.join(' ')} on ${it.name}`, 'aws', [...aflags(a), 'cloudfront', 'create-invalidation', '--distribution-id', it.name, '--paths', ...ps]); }) }] });
}

// ---- SQS / SNS
function sqsQueues(a) {
  return listView({ title: 'SQS queues', account: a, headers: ['Queue', 'Type', 'Available', 'In flight', 'Delayed', 'Retention'], empty: 'No SQS queues in this region.',
    fetch: async () => {
      const urls = (await aws(a, ['sqs', 'list-queues'])).QueueUrls || [];
      return pmap(urls, 10, async (u) => { const at = (await awsTry(a, ['sqs', 'get-queue-attributes', '--queue-url', u, '--attribute-names', 'All'])).Attributes || {}, nm = u.split('/').pop();
        return { cells: [nm, nm.endsWith('.fifo') ? 'FIFO' : 'standard', at.ApproximateNumberOfMessages ?? '?', at.ApproximateNumberOfMessagesNotVisible ?? '?', at.ApproximateNumberOfMessagesDelayed ?? '?', at.MessageRetentionPeriod ? Math.round(at.MessageRetentionPeriod / 86400 * 10) / 10 + ' d' : ''], raw: { url: u, attrs: at }, name: nm }; });
    },
    open: (it) => openMenu(it), actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`SQS queue ${it.name}`, { QueueUrl: it.raw.url, ...it.raw.attrs })) }] });
}
function snsTopics(a) {
  return listView({ title: 'SNS topics', account: a, headers: ['Topic', 'Subscriptions', 'Pending', 'Type'], empty: 'No SNS topics in this region.',
    fetch: async () => pmap((await aws(a, ['sns', 'list-topics'])).Topics, 10, async (t) => { const at = (await awsTry(a, ['sns', 'get-topic-attributes', '--topic-arn', t.TopicArn])).Attributes || {}, nm = t.TopicArn.split(':').pop();
      return { cells: [nm, at.SubscriptionsConfirmed ?? '?', at.SubscriptionsPending ?? '?', nm.endsWith('.fifo') ? 'FIFO' : 'standard'], raw: { arn: t.TopicArn, attrs: at }, name: nm }; }),
    open: (it) => openMenu(it),
    actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`SNS topic ${it.name}`, { TopicArn: it.raw.arn, ...it.raw.attrs })) }, { label: 'Subscriptions', go: () => push(snsSubs(a, it.raw.arn, it.name)) }] });
}
function snsSubs(a, arn, name) {
  return listView({ title: 'Subscriptions', account: a, headers: ['Protocol', 'Endpoint', 'Status'], empty: 'No subscriptions.',
    fetch: async () => (await aws(a, ['sns', 'list-subscriptions-by-topic', '--topic-arn', arn])).Subscriptions.map((s) => ({ cells: [s.Protocol, s.Endpoint, s.SubscriptionArn === 'PendingConfirmation' ? 'pending' : 'confirmed'], raw: s, name: s.Endpoint })),
    open: (it) => openMenu(it), actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`Subscription ${it.name}`, it.raw)) }] });
}

// ---- DynamoDB (read-only)
function unmarshal(v) {
  if (!v || typeof v !== 'object') return v;
  if ('S' in v) return v.S; if ('N' in v) return Number(v.N); if ('BOOL' in v) return v.BOOL; if ('NULL' in v) return null;
  if ('L' in v) return v.L.map(unmarshal); if ('M' in v) return Object.fromEntries(Object.entries(v.M).map(([k, x]) => [k, unmarshal(x)]));
  if ('SS' in v) return v.SS; if ('NS' in v) return v.NS.map(Number); return '(binary)';
}
function ddbTables(a) {
  return listView({ title: 'DynamoDB tables', account: a, headers: ['Table', 'Status', 'Items', 'Size', 'Billing', 'Keys'], empty: 'No DynamoDB tables in this region.',
    fetch: async () => pmap((await aws(a, ['dynamodb', 'list-tables'])).TableNames, 10, async (n) => { const t = (await awsTry(a, ['dynamodb', 'describe-table', '--table-name', n])).Table || {};
      return { cells: [n, t.TableStatus || '?', t.ItemCount ?? '', human(t.TableSizeBytes), (t.BillingModeSummary || {}).BillingMode || 'PROVISIONED', (t.KeySchema || []).map((k) => k.AttributeName).join(', ')], raw: t, name: n }; }),
    open: (it) => push(ddbItems(a, it.name)),
    actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`DynamoDB table ${it.name}`, it.raw)) }, { label: 'Browse items (first 25)', go: () => push(ddbItems(a, it.name)) }] });
}
function ddbItems(a, table) {
  let keys = [];
  return { title: table, account: a, empty: 'The table is empty.', open: (it) => openMenu(it),
    actions: (it) => [{ label: 'Item (table)', go: details(async () => kvText(`Item in ${table}`, it.raw)) }],
    async load() {
      const r = await aws(a, ['dynamodb', 'scan', '--table-name', table, '--max-items', '25']), rows = (r.Items || []).map((i) => unmarshal({ M: i }));
      const count = {}; rows.forEach((x) => Object.keys(x).forEach((k) => { count[k] = (count[k] || 0) + 1; })); keys = Object.keys(count).sort((p, q) => count[q] - count[p]).slice(0, 6);
      const show = (v) => (v && typeof v === 'object' ? JSON.stringify(v) : v === null ? 'null' : String(v ?? ''));
      const t = fmtTable(keys, rows.map((x) => keys.map((k) => show(x[k]))));
      return { items: rows.map((x, i) => ({ text: t.lines[i], raw: x, name: show(x[keys[0]]) })), header: t.header, note: 'A scan of the first 25 items (uses a little read capacity). Enter shows the whole item.' };
    } };
}

// ---- EKS
function eksClusters(a) {
  return listView({ title: 'EKS clusters', account: a, headers: ['Cluster', 'Status', 'Kubernetes', 'Endpoint access', 'Created'], empty: 'No EKS clusters in this region.',
    fetch: async () => pmap((await aws(a, ['eks', 'list-clusters'])).clusters, 10, async (n) => { const c = (await awsTry(a, ['eks', 'describe-cluster', '--name', n])).cluster || {}, v = c.resourcesVpcConfig || {};
      return { cells: [n, c.status || '?', c.version || '', `${v.endpointPublicAccess ? 'public' : ''}${v.endpointPublicAccess && v.endpointPrivateAccess ? '+' : ''}${v.endpointPrivateAccess ? 'private' : ''}`, when(c.createdAt)], raw: c, name: n }; }),
    open: (it) => push(menuView(it.name, [{ text: 'Node groups', go: () => push(eksNodegroups(a, it.name)) }, { text: 'Add-ons', go: () => push(eksAddons(a, it.name)) }], { account: a })),
    actions: (it) => [
      { label: 'Details (table)', go: details(async () => kvText(`EKS cluster ${it.name}`, it.raw)) },
      { label: 'Node groups', go: () => push(eksNodegroups(a, it.name)) },
      { label: 'Add-ons', go: () => push(eksAddons(a, it.name)) },
      { label: 'Add to kubeconfig (then pick it under Kubernetes)', go: () => confirmRun(`Add ${it.name} to ~/.kube/config`, 'aws', [...aflags(a), 'eks', 'update-kubeconfig', '--name', it.name]) }] });
}
function eksNodegroups(a, cluster) {
  return listView({ title: 'Node groups', account: a, headers: ['Node group', 'Status', 'Instance types', 'Desired', 'Min', 'Max', 'AMI'], empty: 'No managed node groups.',
    fetch: async () => pmap((await aws(a, ['eks', 'list-nodegroups', '--cluster-name', cluster])).nodegroups, 10, async (n) => { const g = (await awsTry(a, ['eks', 'describe-nodegroup', '--cluster-name', cluster, '--nodegroup-name', n])).nodegroup || {}, sc = g.scalingConfig || {};
      return { cells: [n, g.status || '?', (g.instanceTypes || []).join(', '), sc.desiredSize ?? '', sc.minSize ?? '', sc.maxSize ?? '', g.amiType || ''], raw: g, name: n }; }),
    open: (it) => openMenu(it), actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`Node group ${it.name}`, it.raw)) }] });
}
function eksAddons(a, cluster) {
  return listView({ title: 'Add-ons', account: a, headers: ['Add-on', 'Version', 'Status'], empty: 'No add-ons installed.',
    fetch: async () => pmap((await aws(a, ['eks', 'list-addons', '--cluster-name', cluster])).addons, 10, async (n) => { const d = (await awsTry(a, ['eks', 'describe-addon', '--cluster-name', cluster, '--addon-name', n])).addon || {};
      return { cells: [n, d.addonVersion || '', d.status || '?'], raw: d, name: n }; }),
    open: (it) => openMenu(it), actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`Add-on ${it.name}`, it.raw)) }] });
}

// ---- ECR (read-only)
function ecrRepos(a) {
  return listView({ title: 'ECR repositories', account: a, headers: ['Repository', 'Tags', 'Scan on push', 'Created', 'URI'], empty: 'No ECR repositories in this region.',
    fetch: async () => (await aws(a, ['ecr', 'describe-repositories'])).repositories.map((r) => ({ cells: [r.repositoryName, r.imageTagMutability.toLowerCase(), r.imageScanningConfiguration.scanOnPush ? 'yes' : 'no', when(r.createdAt), r.repositoryUri], raw: r, name: r.repositoryName })),
    open: (it) => push(ecrImages(a, it.name)),
    actions: (it) => [{ label: 'Images', go: () => push(ecrImages(a, it.name)) }, { label: 'Details (table)', go: details(async () => kvText(`ECR repository ${it.name}`, it.raw)) }] });
}
function ecrImages(a, repo) {
  return listView({ title: 'Images', account: a, headers: ['Tags', 'Digest', 'Size', 'Pushed', 'Scan'], empty: 'No images in this repository.',
    fetch: async () => (await aws(a, ['ecr', 'describe-images', '--repository-name', repo])).imageDetails.sort((x, y) => String(y.imagePushedAt).localeCompare(String(x.imagePushedAt))).map((i) => ({ cells: [(i.imageTags || ['<untagged>']).join(', '), String(i.imageDigest).slice(0, 19), human(i.imageSizeInBytes), when(i.imagePushedAt), (i.imageScanStatus || {}).status || ''], raw: i, name: (i.imageTags || [i.imageDigest])[0] })),
    open: (it) => openMenu(it), actions: (it) => [{ label: 'Details (table)', go: details(async () => kvText(`Image ${it.name}`, it.raw)) }] });
}


// ---- Secrets Manager and SSM Parameter Store
// A value never goes on a command line (other users could see it) and is never printed into the terminal's history:
// it is shown inside the full-screen view, edited in a private temporary file (removed right after) and sent to the
// aws CLI through such a file.
const tmpDirs = new Set();
function privateFile(name, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'termctl-')); tmpDirs.add(dir);
  const file = path.join(dir, name); fs.writeFileSync(file, text, { mode: 0o600 });
  return { file, remove() { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} tmpDirs.delete(dir); } };
}
async function awsSend(a, cmd, input) { // parameters (with the secret value) go through --cli-input-json from a private file
  const f = privateFile('input.json', JSON.stringify(input));
  try { return await aws(a, [...cmd, '--cli-input-json', 'file://' + f.file]); } finally { f.remove(); }
}
function editText(text, isJson, done) { // opens the editor on a private copy; done(newText) or done(null) if the editor failed
  let cmd = (process.env.VISUAL || process.env.EDITOR || '').split(' ').filter(Boolean);
  if (!cmd.length) cmd = [fs.existsSync('/usr/bin/nano') || fs.existsSync('/bin/nano') ? 'nano' : 'vi'];
  if (/(^|\/)(n?vim?)$/.test(cmd[0])) cmd = [...cmd, '-n', '-i', 'NONE']; // no swap or history file holding the value
  const f = privateFile(isJson ? 'value.json' : 'value.txt', text);
  mode = 'child'; process.stdin.setRawMode(false); process.stdin.pause(); leaveScreen();
  let ended = false;
  const end = (ok, why) => {
    if (ended) return; ended = true;
    let after = null; if (ok) { try { after = fs.readFileSync(f.file, 'utf8'); } catch {} }
    f.remove(); process.stdin.setRawMode(true); process.stdin.resume(); enterScreen(); mode = 'menu';
    if (after === null) return say(why || 'The editor did not finish normally; nothing was saved.');
    done(!text.endsWith('\n') && after.endsWith('\n') ? after.slice(0, -1) : after);
  };
  const p = spawn(cmd[0], [...cmd.slice(1), f.file], { stdio: 'inherit' });
  p.on('error', () => end(false, `Could not start the editor “${cmd[0]}”. Set EDITOR to one that exists.`));
  p.on('exit', (code) => end(code === 0));
}
function jsonShape(v) { // a JSON object/list that can be rewritten without changing it (very long numbers would lose digits)
  if (/\d{16,}/.test(v)) return null;
  try { const obj = JSON.parse(v); return obj && typeof obj === 'object' ? { obj, pretty: v.trim().includes('\n') } : null; } catch { return null; }
}
const writeJson = (shape, obj) => JSON.stringify(obj, null, shape.pretty ? 2 : 0);
function confirmWrite(question, warn, fn, doneText) {
  menu.msg = warn || '';
  ask(`${question}. Type y to save`, '', (v) => {
    if (v.trim().toLowerCase() !== 'y') { menu.msg = 'Cancelled, nothing was saved.'; return; }
    const view = cur(); menu.msg = 'Saving…';
    fn().then(() => { menu = null; inp = null; mode = 'list'; flash = doneText; if (cur() === view) reload(selected); else draw(); }).catch((e) => say(e.message));
  });
}

const secretStore = (a) => ({
  what: 'secret',
  async read(name) { const r = await aws(a, ['secretsmanager', 'get-secret-value', '--secret-id', name]); return { value: r.SecretString ?? '', binary: r.SecretString === undefined, version: r.VersionId }; },
  async write(name, value, base) {
    if ((await this.read(name)).version !== base.version) throw new Error('Someone else changed this secret after you opened it. Nothing was saved; open it again.');
    await awsSend(a, ['secretsmanager', 'put-secret-value'], { SecretId: name, SecretString: value });
  },
});
const paramStore = (a) => ({
  what: 'parameter',
  async read(name) { const r = (await aws(a, ['ssm', 'get-parameter', '--name', name, '--with-decryption'])).Parameter; return { value: r.Value, version: r.Version, type: r.Type }; },
  async write(name, value, base) {
    if ((await this.read(name)).version !== base.version) throw new Error('Someone else changed this parameter after you opened it. Nothing was saved; open it again.');
    // keep the parameter's own KMS key and description; without the key AWS would re-encrypt with its default one
    const meta = ((await aws(a, ['ssm', 'describe-parameters', '--parameter-filters', `Key=Name,Values=${name}`])).Parameters || [])[0] || {};
    await awsSend(a, ['ssm', 'put-parameter'], { Name: name, Value: value, Type: base.type, Overwrite: true, ...(base.type === 'SecureString' && meta.KeyId ? { KeyId: meta.KeyId } : {}), ...(meta.Description ? { Description: meta.Description } : {}) });
  },
});

async function readFor(st, name) { say('Reading…'); try { const c = await st.read(name); if (c.binary) { say('This is a binary value; termctl cannot show or edit it.'); return null; } return c; } catch (e) { say(e.message); return null; } }
function valueView(title, text) { // the value, wrapped, inside the full-screen view (not left in the scrollback)
  const w = Math.max(20, cols() - 8), out_ = [];
  for (const l of text.replace(/\t/g, '  ').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '·').split('\n')) { if (!l) out_.push(''); for (let i = 0; i < l.length; i += w) out_.push(l.slice(i, i + w)); }
  return { title, open: () => {}, load: async () => ({ items: out_.map((t) => ({ text: t })), note: '← closes. The value is not kept in the terminal history.' }) };
}
function showValue(st, name) { return async () => { const c = await readFor(st, name); if (!c) return; const sh = jsonShape(c.value); menu = null; mode = 'list'; push(valueView('value of ' + name.split('/').pop(), sh ? JSON.stringify(sh.obj, null, 2) : c.value)); }; }
function editValue(st, name) {
  return async () => {
    const c = await readFor(st, name); if (!c) return;
    const sh = jsonShape(c.value), before = sh ? JSON.stringify(sh.obj, null, 2) : c.value;
    editText(before, !!sh, (after) => {
      if (after === before) return say('No changes.');
      if (!after) return say('An empty value is not allowed; nothing was saved.');
      let value = after, warn = '';
      if (sh) { try { const o = JSON.parse(after); if (!sh.pretty && !/\d{16,}/.test(after)) value = JSON.stringify(o); } catch { warn = 'Warning: the old value was JSON and the new one is not valid JSON.'; } }
      confirmWrite(`Save the new value of ${name}`, warn, () => st.write(name, value, c), `Saved ${name}.`);
    });
  };
}
function typeValue(st, name) { // one-line value typed (hidden) at a prompt
  return async () => {
    const c = await readFor(st, name); if (!c) return; menu.msg = '';
    ask(`New value of ${name} (hidden)`, '', (v) => { if (!v) return 'Type a value, or Esc to cancel.'; confirmWrite(`Replace the value of ${name}`, '', () => st.write(name, v, c), `Saved ${name}.`); }, true);
  };
}

function keysView(a, st, name) { // the keys of a JSON value, each shown or changed on its own
  let base = null, sh = null;
  const save = (obj, what) => confirmWrite(what, '', () => st.write(name, writeJson(sh, obj), base), `Saved ${name}.`);
  const parseNew = (old, text) => { if (typeof old === 'string' || old === undefined) return { v: text }; try { return { v: JSON.parse(text) }; } catch { return { error: 'The old value is not a text value: enter valid JSON (number, true, false, object...).' }; } };
  const setKey = (k, old) => (v) => { if (!v) return 'Type a value, or Esc to cancel.'; const p = parseNew(old, v); if (p.error) return p.error; save({ ...sh.obj, [k]: p.v }, `Change key ${k}`); };
  return {
    title: 'keys', account: a, empty: 'No keys.',
    open: (it) => { openMenu(it); if (it.extra === 'new') menu.actions[0].go(); },
    actions: (it) => {
      if (it.extra === 'new') return [{ label: 'Add a key', go: () => ask('Name of the new key', '', (k) => { if (!k.trim()) return 'Type a name.'; if (Object.prototype.hasOwnProperty.call(sh.obj, k.trim())) return 'That key already exists.'; ask(`Value of ${k.trim()} (hidden)`, '', setKey(k.trim()), true); }) }];
      const k = it.name, v = sh.obj[k], text = typeof v === 'string' ? v : JSON.stringify(v, null, 2);
      return [
        { label: 'Show value', go: () => { menu = null; mode = 'list'; push(valueView(k, text)); } },
        { label: 'Change value (type it, hidden)', go: () => ask(`New value of ${k} (hidden)`, '', setKey(k, v), true) },
        { label: 'Change value in the editor', go: () => editText(text, typeof v !== 'string', (after) => { if (after === text) return say('No changes.'); const p = parseNew(v, after); if (p.error) return say(p.error); save({ ...sh.obj, [k]: p.v }, `Change key ${k}`); }) }];
    },
    async load() {
      base = await st.read(name); sh = base.binary ? null : jsonShape(base.value);
      if (!sh || Array.isArray(sh.obj)) throw new Error('This value is not a JSON object with keys. Use “Show value” or “Edit” instead.');
      const keys = Object.keys(sh.obj), t = fmtTable(['Key', 'Value'], keys.map((k) => [k, '••••••••']));
      return { items: [...keys.map((k, i) => ({ text: t.lines[i], name: k })), { text: '＋ Add a key', name: 'new key', extra: 'new' }], header: t.header };
    },
  };
}

function newValue(q, cb) { // value for something new: typed hidden, or left empty to write it in the editor
  ask(`${q} (hidden; leave empty to use the editor)`, '', (v) => { if (v) return cb(v); menu.msg = 'Opening the editor…'; setImmediate(() => editText('', false, (t) => (t ? cb(t) : say('Empty value; nothing was created.')))); }, true);
}
function createSecret(a) {
  return () => ask('Name of the new secret', '', (n) => {
    const name = n.trim(); if (!/^[A-Za-z0-9/_+=.@-]{1,512}$/.test(name)) return 'Use letters, digits and / _ + = . @ -';
    newValue('Value', (value) => confirmWrite(`Create secret ${name}`, '', () => awsSend(a, ['secretsmanager', 'create-secret'], { Name: name, SecretString: value }), `Created ${name}.`));
  });
}
function createParam(a) {
  return () => ask('Name of the new parameter (like /app/db/url)', '', (n) => {
    const name = n.trim(); if (!/^[A-Za-z0-9_./-]{1,1011}$/.test(name)) return 'Use letters, digits and _ . / -';
    ask('Type: 1 SecureString (encrypted), 2 String, 3 StringList', '1', (t) => {
      const type = { 1: 'SecureString', 2: 'String', 3: 'StringList' }[t.trim()]; if (!type) return 'Enter 1, 2 or 3.';
      newValue('Value', (value) => confirmWrite(`Create ${type} ${name}`, '', () => awsSend(a, ['ssm', 'put-parameter'], { Name: name, Value: value, Type: type, Overwrite: false }), `Created ${name}.`));
    });
  });
}

const valueActions = (a, st, name) => [
  { label: 'Show value', go: showValue(st, name) },
  { label: 'Keys (for JSON: show or change one key)', go: () => { menu = null; mode = 'list'; push(keysView(a, st, name)); } },
  { label: 'Edit value in the editor', go: editValue(st, name) },
  { label: 'Replace value (type it, hidden)', go: typeValue(st, name) },
];
function secretsList(a) {
  const st = secretStore(a);
  const v = listView({ title: 'Secrets', account: a, headers: ['Secret', 'Last changed', 'Rotation', 'Description'],
    fetch: async () => [{ cells: ['＋ New secret', '', '', ''], name: 'new secret', extra: 'new' }, ...(await aws(a, ['secretsmanager', 'list-secrets'])).SecretList.sort((x, y) => x.Name.localeCompare(y.Name)).map((x) => ({ cells: [x.Name, when(x.LastChangedDate), x.RotationEnabled ? 'on' : '', x.Description || ''], raw: x, name: x.Name }))],
    open: (it) => { openMenu(it); if (it.extra === 'new') menu.actions[0].go(); },
    actions: (it) => (it.extra === 'new' ? [{ label: 'Create a secret', go: createSecret(a) }] : [...valueActions(a, st, it.name),
      { label: 'Details (table)', go: details(async () => kvText(`Secret ${it.name}`, await aws(a, ['secretsmanager', 'describe-secret', '--secret-id', it.name]))) }]) });
  return v;
}
function paramsList(a) {
  const st = paramStore(a);
  return listView({ title: 'Parameters', account: a, headers: ['Parameter', 'Type', 'Version', 'Modified'],
    fetch: async () => [{ cells: ['＋ New parameter', '', '', ''], name: 'new parameter', extra: 'new' }, ...(await aws(a, ['ssm', 'describe-parameters'])).Parameters.sort((x, y) => x.Name.localeCompare(y.Name)).map((x) => ({ cells: [x.Name, x.Type, x.Version, when(x.LastModifiedDate)], raw: x, name: x.Name }))],
    open: (it) => { openMenu(it); if (it.extra === 'new') menu.actions[0].go(); },
    actions: (it) => (it.extra === 'new' ? [{ label: 'Create a parameter', go: createParam(a) }] : [...valueActions(a, st, it.name),
      { label: 'Details (table)', go: details(async () => kvText(`Parameter ${it.name}`, it.raw)) },
      { label: 'History (versions)', go: details(async () => gridText(`Versions of ${it.name}`, ['Version', 'Modified', 'By'], (await aws(a, ['ssm', 'get-parameter-history', '--name', it.name, '--no-with-decryption'])).Parameters.map((h) => [h.Version, when(h.LastModifiedDate), h.LastModifiedUser || '']))) }]) });
}

// ================================================================ top menu
function topMenu() {
  return menuView('', [{ text: 'Kubernetes', go: () => push(k8sRoot()) }, { text: 'AWS', go: () => push(awsRoot()) }]);
}

// ================================================================ menu / keys
function openMenu(it) {
  const v = cur(), item = it || items[selected]; if (!item || !v.actions) return;
  const actions = v.actions(item); if (!actions.length) return;
  menu = { name: item.name || '', actions, i: 0, msg: '' }; mode = 'menu'; draw();
}
function finish() {
  try { process.stdin.setRawMode(false); } catch {}
  leaveScreen(); process.exit(0);
}
function move(d) { if (items.length) selected = Math.max(0, Math.min(items.length - 1, selected + d)); }
function openItem() { const v = cur(), it = items[selected]; if (!it || busy || error) return; if (v.open) v.open(it); else openMenu(it); }
function back() { if (views.length > 1) pop(); }
function key(k) {
  const n = k.n;
  flash = '';
  if (mode === 'wait') { menu = null; inp = null; mode = 'list'; enterScreen(); if (dirty) reload(selected); else draw(); return; }
  if (mode === 'input') {
    if (n === 'ctrlc' || n === 'esc') { inp = null; mode = 'menu'; return draw(); }
    if (n === 'enter') { const asked = inp, e = asked.cb(asked.buf || asked.def); if (e) { asked.err = e; draw(); } else if (inp === asked && mode === 'input') { inp = null; mode = 'menu'; draw(); } return; }
    if (n === 'backspace') inp.buf = [...inp.buf].slice(0, -1).join('');
    else if (n === 'char') inp.buf += k.ch;
    inp.err = ''; return draw();
  }
  if (mode === 'menu') {
    if (n === 'ctrlc') return finish();
    if (n === 'up' || k.ch === 'k') menu.i = (menu.i + menu.actions.length - 1) % menu.actions.length;
    else if (n === 'down' || k.ch === 'j') menu.i = (menu.i + 1) % menu.actions.length;
    else if (n === 'left' || n === 'esc' || k.ch === 'q') { menu = null; mode = 'list'; return draw(); }
    else if (n === 'enter' || n === 'right') { menu.msg = ''; return menu.actions[menu.i].go(); }
    return draw();
  }
  if (n === 'ctrlc' || k.ch === 'q') return finish();
  if (n === 'left' || n === 'esc') return back();
  if (busy) return;
  if (k.ch === 'r') return reload(selected);
  if (error) { if (k.ch === 'l' && loginHint) { dirty = true; return child('aws', ['sso', 'login', ...(loginHint.profile ? ['--profile', loginHint.profile] : [])]); } return; }
  if (k.ch === 'R') return popTo('region');
  if ((k.ch === 'a' || k.ch === ' ') && cur().actions) return openMenu();
  if (k.ch === 'd' && cur().actions && items[selected]) { openMenu(); const d = menu && menu.actions.find((x) => /^Details/.test(x.label)); if (d) d.go(); return; }
  if (n === 'up' || k.ch === 'k') move(-1);
  else if (n === 'down' || k.ch === 'j') move(1);
  else if (n === 'pgup') move(-bodyRows());
  else if (n === 'pgdn') move(bodyRows());
  else if (n === 'home' || k.ch === 'g') selected = 0;
  else if (n === 'end' || k.ch === 'G') selected = Math.max(0, items.length - 1);
  else if (n === 'right' || n === 'enter') return openItem();
  else return;
  draw();
}

// ---------------------------------------------------------------- reading the keyboard
const NAMED = { A: 'up', B: 'down', C: 'right', D: 'left', H: 'home', F: 'end' }, TILDE = { 1: 'home', 4: 'end', 5: 'pgup', 6: 'pgdn', 7: 'home', 8: 'end' };
let buf = '', escTimer;
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk; clearTimeout(escTimer);
  while (buf) {
    if (buf[0] === '\x1b') {
      const m = /^\x1b(?:\[|O)([0-9;]*)([A-Za-z~])/.exec(buf);
      if (m) { buf = buf.slice(m[0].length); const nm = m[2] === '~' ? TILDE[m[1].split(';')[0]] : NAMED[m[2]]; if (nm) key({ n: nm }); continue; }
      if (/^\x1b(?:\[|O)?[0-9;]*$/.test(buf)) { // maybe the start of a longer key: wait a moment; a lone Esc is the Esc key
        escTimer = setTimeout(() => { const rest = buf; buf = ''; if (rest === '\x1b') key({ n: 'esc' }); }, 60); return;
      }
      buf = buf.slice(1); continue;
    }
    const ch = String.fromCodePoint(buf.codePointAt(0)); buf = buf.slice(ch.length);
    if (ch === '\r' || ch === '\n') key({ n: 'enter' });
    else if (ch === '\x7f' || ch === '\b') key({ n: 'backspace' });
    else if (ch === '\x03') key({ n: 'ctrlc' });
    else if (ch >= ' ' && ch !== '\x7f') key({ n: 'char', ch });
  }
});
// Ctrl-C is a plain key while we own the terminal; while another command runs it belongs to that command (and must not end this program).
process.on('SIGINT', () => { if (mode !== 'child') finish(); });
for (const s of ['SIGTERM', 'SIGHUP']) process.on(s, finish);
process.on('exit', () => { for (const d of tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} } try { process.stdin.setRawMode(false); } catch {} out(CSI + '?25h' + CSI + '?1049l'); });
process.on('uncaughtException', (e) => { try { process.stdin.setRawMode(false); } catch {} out(CSI + '?25h' + CSI + '?1049l'); console.error('termctl: ' + (e && e.message || e)); process.exit(1); });
process.on('unhandledRejection', (e) => { try { process.stdin.setRawMode(false); } catch {} out(CSI + '?25h' + CSI + '?1049l'); console.error('termctl: ' + (e && e.message || e)); process.exit(1); });
process.stdout.on('resize', () => { top = 0; draw(); });

const first = (process.argv[2] || '').toLowerCase();
process.stdin.setRawMode(true); process.stdin.resume();
enterScreen();
views = [topMenu()];
reload();
if (/^(k8s|kube|kubernetes|k)$/.test(first)) { views[0].sel = 0; setTimeout(() => push(k8sRoot()), 0); }
else if (first === 'aws') { views[0].sel = 1; setTimeout(() => push(awsRoot()), 0); }
