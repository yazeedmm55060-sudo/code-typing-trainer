// Runs the backend you type in the trainer. It only ever writes the project's own known text.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const PORT = 5050;
const APP_PORT = 4000;
const FULL_PORT = 4001;
const RELEASE = path.join(__dirname, 'release', 'parts-desk');
const FULL_DATA = path.join(__dirname, 'workspace', 'full-run');
const WORK = path.join(__dirname, 'workspace', 'parts-desk');
const stages = JSON.parse(fs.readFileSync(path.join(__dirname, 'parts-project.json'), 'utf8'));

const text = [], fileAt = [], starts = [], stageAt = [];
stages.forEach((s, si) => {
  starts.push(text.length);
  s.l.forEach((line, li) => {
    const chars = [...line[0]];
    const lastOfFile = li === s.l.length - 1 && (!stages[si + 1] || stages[si + 1].f !== s.f);
    if (!lastOfFile) chars.push('\n');
    chars.forEach(c => { text.push(c); fileAt.push(s.f); stageAt.push(si); });
  });
});

const logs = [];
const log = line => { for (const l of String(line).split(/\r?\n/)) if (l.trim()) logs.push(l); if (logs.length > 800) logs.splice(0, logs.length - 800); };

let child = null, installing = false, lastServer = '', running = false, wanted = false;

function stopChild() {
  return new Promise(done => {
    if (!child) return done();
    const c = child;
    child = null;
    c.once('exit', () => done());
    c.kill();
  });
}

async function startChild() {
  await stopChild();
  const c = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '.dev-server.js'], { cwd: WORK, env: { ...process.env, SEED_DEMO: 'true', ALLOW_FRAME: 'true', PORT: String(APP_PORT), HOST: '127.0.0.1' } });
  child = c;
  running = true;
  c.stdout.on('data', log);
  c.stderr.on('data', log);
  c.on('exit', code => { if (child === c) { child = null; running = false; log('[server stopped, code ' + code + ']'); } });
}

function install() {
  if (installing) return;
  installing = true;
  log('> npm install');
  const c = spawn('npm', ['install', '--no-audit', '--no-fund'], { cwd: WORK, shell: true });
  c.stdout.on('data', log);
  c.stderr.on('data', log);
  c.on('exit', code => {
    installing = false;
    log('[npm install finished, code ' + code + ']');
    if (code === 0 && wanted) { lastServer = ''; syncRun(); }
  });
}

function syncRun() {
  const server = path.join(WORK, 'server.js');
  if (!fs.existsSync(server)) return;
  let src = fs.readFileSync(server, 'utf8');
  if (!src.includes('express()')) return;
  wanted = true;
  if (!fs.existsSync(path.join(WORK, 'node_modules', 'express'))) return install();
  if (!src.includes('app.listen(')) src += '\napp.listen(' + APP_PORT + ', "127.0.0.1", () => console.log("Dev server on http://localhost:' + APP_PORT + '"));\n';
  const backend = ['package.json', 'db.js', 'auth.js', 'server.js'].map(f => { try { return fs.readFileSync(path.join(WORK, f), 'utf8'); } catch { return ''; } }).join('\0') + src;
  if (backend === lastServer && running) return;
  lastServer = backend;
  fs.writeFileSync(path.join(WORK, '.dev-server.js'), src);
  startChild();
}

function pause(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
function safeWrite(target, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  try { if (fs.existsSync(target) && fs.readFileSync(target).equals(buf)) return true; } catch {}
  for (let i = 0; i < 8; i++) {
    try { fs.writeFileSync(target, buf); return true; }
    catch (e) { if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) { log('Could not write ' + path.basename(target) + ': ' + e.code); return false; } pause(60); }
  }
  log('Could not write ' + path.basename(target) + ' (file is locked)');
  return false;
}
function safeRemove(target) {
  for (let i = 0; i < 8; i++) { try { fs.rmSync(target, { force: true }); return; } catch (e) { pause(60); } }
}
const lessonFiles = [...new Set(fileAt)];
function contentAt(safe) {
  const out = {};
  lessonFiles.forEach(f => { out[f] = ''; });
  for (let i = 0; i < safe; i++) out[fileAt[i]] += text[i];
  return out;
}
// How far the typed files on disk already are: the furthest stage boundary whose text matches every
// lesson file exactly. -1 means the files match no boundary (changed by hand), so nothing may overwrite them.
function diskPos() {
  const actual = {};
  for (const f of lessonFiles) { try { actual[f] = fs.readFileSync(path.join(WORK, f), 'utf8'); } catch { actual[f] = null; } }
  const bounds = [...new Set([...starts, text.length])].sort((a, b) => b - a);
  for (const b of bounds) {
    const want = contentAt(b);
    if (lessonFiles.every(f => (want[f] ? actual[f] === want[f] + '\n' : actual[f] === null || actual[f] === ''))) return b;
  }
  return -1;
}
// The page sends `known`, the disk position it last heard from this runner. A page that never saw the
// files (a new browser, cleared storage) cannot shrink them: it gets 409 with the disk position instead.
function sync(pos, known) {
  const n = Math.max(0, Math.min(Number(pos) || 0, text.length));
  const safe = n >= text.length ? n : starts[stageAt[n]];
  const disk = diskPos();
  if (disk === -1 || (safe < disk && known !== disk)) {
    log(disk === -1 ? 'Typed files were changed outside the trainer, so they were left as they are.' : 'Kept the typed files: they are ahead of this browser.');
    return { ok: false, pos: disk };
  }
  const out = contentAt(safe);
  fs.mkdirSync(path.join(WORK, 'public'), { recursive: true });
  const marker = path.join(WORK, '.schema-4');
  if (!fs.existsSync(marker)) {
    for (const f of fs.readdirSync(WORK)) if (f.startsWith('parts-desk.db')) fs.rmSync(path.join(WORK, f), { force: true });
    fs.writeFileSync(marker, '4');
  }
  safeWrite(path.join(WORK, 'seed-data.json'), fs.readFileSync(path.join(__dirname, 'seed-data.json')));
  safeWrite(path.join(WORK, 'public', 'logo.png'), fs.readFileSync(path.join(__dirname, 'assets', 'favicon.png')));
  safeWrite(path.join(WORK, 'public', 'i18n.js'), fs.readFileSync(path.join(__dirname, 'assets', 'i18n.js')));
  for (const [f, content] of Object.entries(out)) {
    const target = path.join(WORK, f);
    if (content) safeWrite(target, content + '\n');
    else safeRemove(target);
  }
  syncRun();
  return { ok: true, pos: safe };
}

let full = null;
let turn = Promise.resolve();
const inTurn = fn => { const p = turn.then(fn, fn); turn = p.catch(() => {}); return p; };

function stopFull() {
  return new Promise(done => {
    if (!full) return done();
    const c = full;
    full = null;
    c.once('exit', () => done());
    c.kill();
  });
}

function installRelease() {
  return new Promise((done, fail) => {
    log('> npm ci (full project)');
    const c = spawn('npm', ['ci', '--no-audit', '--no-fund'], { cwd: RELEASE, shell: true });
    c.stdout.on('data', log);
    c.stderr.on('data', log);
    c.on('exit', code => (code === 0 ? done() : fail(new Error('npm ci failed'))));
  });
}

// Runs the complete project from its own folder, port and data. The typed workspace is never touched.
function portFree(port) {
  return new Promise(done => { const s = require('node:net').connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); done(false); }); s.once('error', () => done(true)); });
}
async function startFull() {
  await stopFull();
  for (let i = 0; i < 40 && !(await portFree(FULL_PORT)); i++) await new Promise(r => setTimeout(r, 100));
  if (!fs.existsSync(path.join(RELEASE, 'node_modules', 'express'))) await installRelease();
  fs.rmSync(FULL_DATA, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const c = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: RELEASE, env: { ...process.env, SEED_DEMO: 'true', ALLOW_FRAME: 'true', PORT: String(FULL_PORT), HOST: '127.0.0.1', DATA_DIR: FULL_DATA } });
  full = c;
  c.stdout.on('data', log);
  c.stderr.on('data', log);
  c.on('exit', code => { if (full === c) { full = null; log('[full project stopped, code ' + code + ']'); } });
  for (let i = 0; i < 100; i++) {
    if (full !== c) throw new Error('The full project stopped while starting. See the lines above.');
    try { if ((await fetch('http://127.0.0.1:' + FULL_PORT + '/api/health')).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('The full project did not answer within 15 seconds');
}

// Runs one backend file by itself and returns what it printed.
async function runSingleFile(file) {
  if (!['db.js', 'auth.js'].includes(file)) return { code: -1, output: 'This file cannot run by itself.' };
  if (!fs.existsSync(path.join(RELEASE, 'node_modules', 'express'))) await installRelease();
  const data = path.join(__dirname, 'workspace', 'file-run');
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const result = await new Promise(done => {
    const c = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', file], { cwd: RELEASE, env: { ...process.env, SEED_DEMO: 'true', DATA_DIR: data } });
    let output = '';
    const add = d => { if (output.length < 20000) output += d; };
    c.stdout.on('data', add);
    c.stderr.on('data', add);
    const timer = setTimeout(() => c.kill(), 15000);
    c.on('exit', code => { clearTimeout(timer); done({ code: code === null ? -1 : code, output }); });
  });
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  return result;
}

// The trainer page carries a secret key (from .runner-key, written into three-lines-trainer.html by the build).
// Origin alone is not enough: a sandboxed frame on any website also sends "Origin: null".
const TRAINER = path.join(__dirname, 'three-lines-trainer.html');
let keyCache = { mtime: -1, key: null };
function runKey() {
  try {
    const mtime = fs.statSync(TRAINER).mtimeMs;
    if (mtime !== keyCache.mtime) {
      const found = /const RUN_KEY='([0-9a-f]{32})'/.exec(fs.readFileSync(TRAINER, 'utf8'));
      keyCache = { mtime, key: found ? found[1] : null };
    }
  } catch {
    keyCache = { mtime: -1, key: null };
  }
  return keyCache.key;
}
function keyMatches(given) {
  const key = runKey();
  if (!key || typeof given !== 'string' || given.length !== key.length) return false;
  return require('node:crypto').timingSafeEqual(Buffer.from(given), Buffer.from(key));
}

function allowed(req, url) {
  const o = req.headers.origin;
  // Host check blocks DNS rebinding (a website renaming itself to 127.0.0.1).
  if (!/^(localhost|127\.0\.0\.1):5050$/.test(req.headers.host || '')) return false;
  if (!(o === undefined || o === 'null' || /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o))) return false;
  return keyMatches(url.searchParams.get('k'));
}

http.createServer((req, res) => {
  const origin = req.headers.origin;
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Content-Type', 'application/json');
  const send = (code, obj) => { res.statusCode = code; res.end(JSON.stringify(obj)); };
  const url = new URL(req.url, 'http://localhost');
  if (!allowed(req, url)) return send(403, { error: 'Open the trainer again from start-trainer.cmd' });
  if (req.method === 'GET' && url.pathname === '/__progress') return send(200, { pos: diskPos() });
  if (req.method === 'GET' && url.pathname === '/__state') return send(200, { running, installing, count: logs.length });
  if (req.method === 'GET' && url.pathname === '/__logs') return send(200, { logs: logs.slice(Number(url.searchParams.get('since')) || 0), count: logs.length, running, installing });
  if (req.method !== 'POST') return send(404, {});
  let body = '';
  req.on('data', d => { body += d; if (body.length > 1e5) req.destroy(); });
  req.on('end', async () => {
    let data = {};
    try { data = JSON.parse(body || '{}'); } catch { return send(400, { error: 'json' }); }
    if (url.pathname === '/__run-file') { try { send(200, await runSingleFile(String(data.file))); } catch (e) { send(500, { code: -1, output: e.message }); } return; }
    if (url.pathname === '/__run-full') { try { await inTurn(startFull); send(200, { ok: true, port: FULL_PORT }); } catch (e) { log(e.message); send(500, { error: e.message }); } return; }
    if (url.pathname === '/__stop-full') { await inTurn(stopFull); return send(200, { ok: true }); }
    if (url.pathname === '/__sync') { try { const r = sync(data.pos, data.known); send(r.ok ? 200 : 409, r); } catch (e) { log(e.message); send(500, { error: e.message }); } return; }
    if (url.pathname === '/__api') {
      if (!/^\/api\//.test(String(data.path)) || !['GET', 'POST'].includes(data.method)) return send(400, { error: 'path' });
      try {
        const r = await fetch('http://127.0.0.1:' + (data.full ? FULL_PORT : APP_PORT) + data.path, { method: data.method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (data.token || '') }, body: data.method === 'POST' ? (data.body || '{}') : undefined });
        return send(200, { status: r.status, text: await r.text() });
      } catch { return send(200, { status: 0, text: 'The server is not running yet.' }); }
    }
    send(404, {});
  });
}).listen(PORT, '127.0.0.1', () => console.log('Trainer runner on http://localhost:' + PORT));

process.on('exit', () => { if (child) child.kill(); if (full) full.kill(); });
process.on('SIGINT', () => process.exit());
process.on('SIGTERM', () => process.exit());
