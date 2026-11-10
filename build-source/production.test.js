// Starts the real server on a temporary data folder and checks production behaviour.
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const root = path.join(__dirname, '..');
const PORT = 4117, API = 'http://127.0.0.1:' + PORT;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0; const fails = [];
const ok = (n, c, x) => { if (c) pass++; else fails.push(n + (x === undefined ? '' : ' -> ' + JSON.stringify(x))); };
const req = async (m, p, b, t, h = {}) => { const r = await fetch(API + p, { method: m, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (t || ''), ...h }, body: m === 'POST' ? JSON.stringify(b || {}) : undefined }); const x = await r.text(); let j = x; try { j = JSON.parse(x); } catch {} return { s: r.status, j, h: r.headers }; };
const dirs = [];
function boot(env) {
  const dir = env.DATA_DIR;
  const c = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], { cwd: root, env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: 'production', PORT: String(PORT), HOST: '127.0.0.1', ...env } });
  c.out = ''; c.stdout.on('data', d => c.out += d); c.stderr.on('data', d => c.out += d);
  c.ended = new Promise(r => c.on('exit', code => { c.code = code; r(code); }));
  return c;
}
const newDir = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'partsdesk-')); dirs.push(d); return d; };
const ready = async () => { for (let i = 0; i < 80; i++) { try { const r = await fetch(API + '/api/health'); if (r.ok) return true; } catch {} await sleep(150); } return false; };
const stop = async c => { c.kill(); await c.ended; await sleep(250); };
const login = async (u, p) => req('POST', '/api/login', { username: u, password: p });
(async () => {
  // refuses to start without a strong administrator
  let c = boot({ DATA_DIR: newDir() });
  await Promise.race([c.ended, sleep(6000)]);
  ok('refuses first start without admin', c.code !== null && c.code !== 0, c.out.slice(-200));
  if (c.code === null) await stop(c);
  c = boot({ DATA_DIR: newDir(), ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'short' });
  await Promise.race([c.ended, sleep(6000)]);
  ok('refuses weak admin password', c.code !== null && c.code !== 0);
  if (c.code === null) await stop(c);

  const data = newDir();
  c = boot({ DATA_DIR: data, ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'Temp-Password-2026' });
  ok('starts', await ready(), c.out.slice(-300));
  const h = await req('GET', '/api/health');
  ok('health', h.s === 200 && h.j.status === 'ok');
  const page = await fetch(API + '/');
  ok('nosniff', page.headers.get('x-content-type-options') === 'nosniff');
  ok('frame deny', page.headers.get('x-frame-options') === 'DENY');
  ok('csp', /default-src 'self'/.test(page.headers.get('content-security-policy') || ''));
  ok('no x-powered-by', !page.headers.get('x-powered-by'));
  ok('home page', page.status === 200 && /Parts Desk/.test(await page.text()));
  ok('source files not served', (await fetch(API + '/server.js')).status === 404 && (await fetch(API + '/.env')).status === 404 && (await fetch(API + '/parts-desk.db')).status === 404);
  ok('path traversal', (await fetch(API + '/..%2fserver.js')).status === 404 || (await fetch(API + '/..%2fserver.js')).status === 400);
  ok('no demo accounts', (await login('tech', 'demo1234')).s === 401);
  const a = await login('admin', 'Temp-Password-2026');
  ok('admin login forced change', a.s === 200 && a.j.mustChange === true, a.j);
  ok('blocked until changed', (await req('GET', '/api/parts', null, a.j.token)).s === 403);
  ok('short password refused', (await req('POST', '/api/change-password', { current: 'Temp-Password-2026', next: 'short' }, a.j.token)).s === 400);
  ok('wrong current refused', (await req('POST', '/api/change-password', { current: 'nope-nope-nope', next: 'Brand-New-Password-1' }, a.j.token)).s === 400);
  ok('change ok', (await req('POST', '/api/change-password', { current: 'Temp-Password-2026', next: 'Brand-New-Password-1' }, a.j.token)).s === 200);
  ok('old session ended', (await req('GET', '/api/parts', null, a.j.token)).s === 401);
  ok('old password refused', (await login('admin', 'Temp-Password-2026')).s === 401);
  const A = (await login('admin', 'Brand-New-Password-1')).j;
  ok('new password works', !!A.token && A.mustChange === false);
  const db = new DatabaseSync(path.join(data, 'parts-desk.db'));
  ok('wal mode', db.prepare('PRAGMA journal_mode').get().journal_mode === 'wal');
  ok('token stored as hash only', db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE token_hash = ?').get(A.token).c === 0);
  ok('password stored hashed', !db.prepare('SELECT password FROM users').all().some(u => /Brand-New|Temp-Password/.test(u.password)));
  const mkUser = (u, r, s) => req('POST', '/api/admin/users', { username: u, fullName: u + ' name', role: r, station: s, password: 'Starter-Password-9' }, A.token);
  ok('bad user refused', (await mkUser('x', 'technician', 'RUH')).s === 400);
  ok('bad role refused', (await mkUser('badrole', 'root', 'RUH')).s === 400);
  ok('bad station refused', (await mkUser('badst', 'technician', 'XXX')).s === 400);
  for (const [u, r, s] of [['tec1', 'technician', 'RUH'], ['sup1', 'supervisor', 'RUH'], ['kep1', 'storekeeper', 'RUH'], ['kep2', 'storekeeper', 'JED']]) ok('create ' + u, (await mkUser(u, r, s)).s === 201);
  ok('duplicate user', (await mkUser('tec1', 'technician', 'RUH')).s === 409);
  const first = async u => { const l = await login(u, 'Starter-Password-9'); await req('POST', '/api/change-password', { current: 'Starter-Password-9', next: 'Final-Password-' + u + '9' }, l.j.token); return (await login(u, 'Final-Password-' + u + '9')).j; };
  const T = await first('tec1'), S = await first('sup1'), K = await first('kep1'), K2 = await first('kep2');
  ok('tech cannot admin', (await req('GET', '/api/admin/users', null, T.token)).s === 403 && (await mkUser('zz1', 'technician', 'RUH')).s === 201);
  ok('tech cannot audit', (await req('GET', '/api/audit', null, T.token)).s === 403);
  ok('tech cannot export', (await req('GET', '/api/export.csv', null, T.token)).s === 403);
  ok('no password in user list', !JSON.stringify((await req('GET', '/api/admin/users', null, A.token)).j).includes('password'));
  ok('self disable refused', (await req('POST', '/api/admin/users/admin/active', { active: false }, A.token)).s === 409);
  const part = { number: 'PN-1', name: 'Test seal', ata: '29', unit: 'EA', condition: 'New', minimum: 2, unitCost: 100, supplier: 'S', leadDays: 10 };
  const made = await req('POST', '/api/admin/parts', part, A.token);
  ok('part created', made.s === 201);
  ok('part duplicate', (await req('POST', '/api/admin/parts', part, A.token)).s === 409);
  ok('part invalid', (await req('POST', '/api/admin/parts', { ...part, number: 'PN-2', leadDays: 0 }, A.token)).s === 400);
  const id = made.j.id;
  const lot = { partId: id, quantity: 10, lotNumber: 'OPEN-1', certificate: 'C-1', station: 'RUH', bin: 'A1', expiresInDays: 300 };
  ok('tech cannot add stock', (await req('POST', '/api/admin/opening-lots', lot, T.token)).s === 403);
  ok('opening needs certificate', (await req('POST', '/api/admin/opening-lots', { ...lot, certificate: '' }, A.token)).s === 400);
  ok('opening stock', (await req('POST', '/api/admin/opening-lots', lot, A.token)).s === 201);
  await req('POST', '/api/admin/opening-lots', { ...lot, lotNumber: 'OPEN-J', station: 'JED' }, A.token);
  const reqBody = { partId: id, quantity: 2, priority: 'AOG', workOrder: 'WO-1', aircraft: 'A1', note: 'n' };
  ok('huge qty refused', (await req('POST', '/api/requests', { ...reqBody, quantity: 1e20 }, T.token)).s === 400);
  ok('array qty refused', (await req('POST', '/api/requests', { ...reqBody, quantity: [2] }, T.token)).s === 400);
  ok('proto priority refused', (await req('POST', '/api/requests', { ...reqBody, priority: '__proto__' }, T.token)).s === 400);
  ok('admin cannot open a station request', (await req('POST', '/api/requests', reqBody, A.token)).s === 403);
  const r = await req('POST', '/api/requests', reqBody, T.token);
  ok('request', r.s === 201, r.j);
  ok('approve', (await req('POST', `/api/requests/${r.j.id}/advance`, {}, S.token)).s === 200);
  ok('other station cannot issue', (await req('POST', `/api/requests/${r.j.id}/advance`, {}, K2.token)).s === 403);
  ok('own station issues', (await req('POST', `/api/requests/${r.j.id}/advance`, {}, K.token)).s === 200);
  const lots = (await req('GET', '/api/lots', null, T.token)).j;
  const ruhLot = lots.find(l => l.station === 'RUH'), jedLot = lots.find(l => l.station === 'JED');
  ok('station transfer scoped', (await req('POST', `/api/lots/${jedLot.id}/transfer`, { quantity: 1, station: 'RUH' }, K.token)).s === 403);
  ok('station count scoped', (await req('POST', `/api/lots/${jedLot.id}/count`, { counted: 1 }, K.token)).s === 403);
  ok('hold allowed across stations', (await req('POST', `/api/lots/${jedLot.id}/hold`, { reason: 'safety' }, K.token)).s === 200);
  ok('unknown api json', (await req('GET', '/api/nope', null, T.token)).s === 404);
  const bad = await fetch(API + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  ok('malformed json', bad.status === 400);
  const big = await fetch(API + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'a'.repeat(300000), password: 'x' }) });
  ok('oversized body refused', big.status === 413 || big.status === 400, big.status);
  // CSV injection
  const inj = await req('POST', '/api/requests', { ...reqBody, workOrder: '=HYPERLINK("x")' }, T.token);
  const csv = (await req('GET', '/api/export.csv', null, S.token)).j;
  ok('csv neutralises formula', inj.s === 201 && csv.includes(`"'=HYPERLINK(""x"")"`), csv.slice(-120));
  // audit
  const audit = (await req('GET', '/api/audit', null, A.token)).j;
  ok('audit records changes', audit.some(x => x.actor === 'kep1' && /hold/.test(x.action)) && audit.some(x => x.actor === 'admin' && /opening-lots/.test(x.action)), audit.slice(0, 3));
  // disable takes effect immediately
  ok('disable', (await req('POST', '/api/admin/users/tec1/active', { active: false }, A.token)).s === 200);
  ok('disabled session ended', (await req('GET', '/api/parts', null, T.token)).s === 401);
  ok('disabled cannot sign in', (await login('tec1', 'Final-Password-tec19')).s === 401);
  // reset
  ok('reset', (await req('POST', '/api/admin/users/kep2/password', { password: 'Reset-Password-77' }, A.token)).s === 200);
  ok('reset forces change', (await login('kep2', 'Reset-Password-77')).j.mustChange === true);
  // lockout
  for (let i = 0; i < 5; i++) await login('sup1', 'wrong-password');
  ok('account lockout', (await login('sup1', 'Final-Password-sup19')).s === 429);
  // backup
  const b = await req('POST', '/api/admin/backup', {}, A.token);
  ok('backup created', b.s === 201 && fs.existsSync(path.join(data, 'backups', b.j.file)), b.j);
  const copy = new DatabaseSync(path.join(data, 'backups', b.j.file));
  ok('backup is valid', copy.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' && copy.prepare('SELECT COUNT(*) AS c FROM parts').get().c === 1);
  copy.close();
  // restart keeps sessions and data
  await stop(c);
  c = boot({ DATA_DIR: data });
  ok('restarts without admin vars', await ready(), c.out.slice(-200));
  ok('session survives restart', (await req('GET', '/api/parts', null, A.token)).s === 200);
  ok('data survives', (await req('GET', '/api/parts', null, A.token)).j.length === 1);
  ok('integrity', db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok' && db.prepare('PRAGMA foreign_key_check').all().length === 0);
  db.close();
  // login rate limit by address
  let limited = false;
  for (let i = 0; i < 40 && !limited; i++) { const x = await login('rate' + i, 'wrong-password-1'); limited = x.s === 429 && /minute/.test(x.j.error); }
  ok('address rate limit', limited);
  ok('no crash logged', !/TypeError|ReferenceError|SyntaxError/.test(c.out), c.out.match(/.*(TypeError|ReferenceError|SyntaxError).*/)?.[0]);
  await stop(c);
  console.log('PASS', pass, 'FAIL', fails.length);
  fails.forEach(f => console.log(' - ' + f));
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
