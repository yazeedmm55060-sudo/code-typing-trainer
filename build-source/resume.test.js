// Checks the trainer keeps typed work: runs on a COPY of the project, never the real workspace.
// Usage: node build-source/resume.test.js . "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const [srcArg, chrome] = process.argv.slice(2);
const src = path.resolve(srcArg);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const copyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trainer-copy-'));
fs.cpSync(src, copyDir, { recursive: true, filter: p => !/[\/\\](node_modules|\.git)([\/\\]|$)/.test(p) });
const WORK = path.join(copyDir, 'workspace', 'parts-desk');
const files = ['server.js', 'db.js', 'auth.js', 'package.json', 'public/app.js', 'public/index.html', 'public/style.css'];
const snap = () => Object.fromEntries(files.map(f => { try { return [f, fs.readFileSync(path.join(WORK, f), 'utf8')]; } catch { return [f, null]; } }));
const before = snap();
const KEY = /const RUN_KEY='([0-9a-f]{32})'/.exec(fs.readFileSync(path.join(copyDir, 'three-lines-trainer.html'), 'utf8'))[1];
const RUN = 'http://127.0.0.1:5050';
let pass = 0; const fails = [];
const ok = (n, c, x) => { if (c) pass++; else fails.push(n + (x === undefined ? '' : ' -> ' + JSON.stringify(x))); };
const same = (a, b) => files.every(f => a[f] === b[f]);

(async () => {
  const runner = spawn(process.execPath, ['trainer-runner.js'], { cwd: copyDir });
  let out = ''; runner.stdout.on('data', d => out += d); runner.stderr.on('data', d => out += d);
  for (let i = 0; i < 40; i++) { try { await fetch(RUN + '/__state?k=' + KEY); break; } catch { await sleep(150); } }

  // 1. The runner reports how far the files on disk are.
  const disk = (await (await fetch(RUN + '/__progress?k=' + KEY)).json()).pos;
  ok('disk progress found', disk > 0, disk);

  // 2. A page that never saw the files cannot shrink them.
  let r = await fetch(RUN + '/__sync?k=' + KEY, { method: 'POST', body: JSON.stringify({ pos: 0, known: null }) });
  ok('stale page gets 409', r.status === 409, r.status);
  ok('409 carries disk pos', (await r.json()).pos === disk);
  ok('files untouched after stale sync', same(before, snap()));

  // 3. Real fresh Chrome profile (no saved progress) opening Parts Desk resumes from the files.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'trainer-prof-'));
  const PORT = 9341;
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile, '--window-size=1600,900', '--no-first-run', 'about:blank']);
  let target; for (let i = 0; i < 60 && !target; i++) { try { target = (await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json()).find(t => t.type === 'page'); } catch {} await sleep(250); }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(res => ws.onopen = res);
  let id = 0; const waiting = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
  const send = (method, params = {}) => new Promise(res => { const n = ++id; waiting.set(n, res); ws.send(JSON.stringify({ id: n, method, params })); });
  const js = async e => { const x = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); return x.result && x.result.result ? x.result.result.value : x; };
  await send('Page.enable');
  await send('Page.navigate', { url: 'file://' + path.join(copyDir, 'three-lines-trainer.html') }); await sleep(2500);
  await js(`openProject(PROJECTS.find(p=>p.backend));0`); await sleep(3000);
  const page = await js(`({pos:st.pos,saved:JSON.parse(localStorage.getItem(cur.key)||'{}').pos,msg:document.getElementById('status').textContent})`);
  ok('fresh browser resumed to disk pos', page.pos === disk, { page, disk });
  ok('resume saved in browser', page.saved === disk, page);
  ok('files untouched after fresh browser', same(before, snap()));

  // 4. After resuming the page is in charge again: going back a stage and forward again both reach the files.
  const back = await js(`(()=>{const s=st.pos>=text.length?cur.starts.length-1:stageAt[st.pos]-1;jump(cur.starts[s]);return st.pos})()`); await sleep(2500);
  ok('page moving back updates files', !same(before, snap()), back);
  ok('disk follows page back', (await (await fetch(RUN + '/__progress?k=' + KEY)).json()).pos === back);
  await js(`jump(${disk});0`); await sleep(2500);
  ok('page moving forward restores files', same(before, snap()));

  // 5. A confirmed restart from the page may still go back (page knows the disk state).
  await js(`document.getElementById('bYes').click();0`); await sleep(2500);
  const afterReset = snap();
  ok('confirmed restart clears files', files.filter(f => !f.startsWith('package')).every(f => !afterReset[f]), Object.entries(afterReset).filter(([, v]) => v).map(([k]) => k));
  ok('page at 0 after restart', (await js('st.pos')) === 0);

  ws.close(); proc.kill(); runner.kill();
  await sleep(300);
  fs.rmSync(copyDir, { recursive: true, force: true }); fs.rmSync(profile, { recursive: true, force: true });
  console.log('PASS ' + pass + ' FAIL ' + fails.length); fails.forEach(f => console.log('  - ' + f));
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
