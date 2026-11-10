// A user's session in real Chrome: real keys, real clicks, screenshots for a human review.
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const [chrome, file, shotDir] = process.argv.slice(2);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'trainer-journey-'));
const PORT = 9335;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const notes = []; const note = (n, v) => notes.push(n + ': ' + (typeof v === 'string' ? v : JSON.stringify(v)));
(async () => {
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile, '--window-size=1600,900', '--no-first-run', 'about:blank']);
  let target;
  for (let i = 0; i < 60 && !target; i++) { try { target = (await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json()).find(t => t.type === 'page'); } catch {} await sleep(250); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const waiting = new Map(); const frames = []; const exceptions = [];
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
    if (d.method === 'Target.attachedToTarget') { frames.push(d.params); send('Runtime.enable', {}, d.params.sessionId); }
    if (d.method === 'Runtime.exceptionThrown') exceptions.push((d.params.exceptionDetails.exception || {}).description || d.params.exceptionDetails.text); };
  const send = (method, params = {}, sessionId) => new Promise(r => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify(sessionId ? { id: n, method, params, sessionId } : { id: n, method, params })); });
  const js = async (expr, sessionId) => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId); return r.result && r.result.result ? r.result.result.value : (r.result && r.result.exceptionDetails ? 'EXC ' + r.result.exceptionDetails.text : undefined); };
  const shot = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shotDir, name + '.png'), Buffer.from(r.result.data, 'base64')); };
  const click = async (sel, sessionId) => { const b = await js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`, sessionId); if (!b) return false; for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: b.x, y: b.y, button: 'left', clickCount: 1 }); return true; };
  const keyChar = async ch => { if (ch === '\n') { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await send('Input.dispatchKeyEvent', { type: 'char', text: '\r' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', windowsVirtualKeyCode: 13 }); return; } await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch }); };
  const special = async (key, code, mods = 0) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: code, modifiers: mods }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code, modifiers: mods }); };
  const size = async (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await send('Page.navigate', { url: file });
  await sleep(3500);
  await shot('j01-first-open');
  // type the first lines with the real keyboard, the way a trainee does
  await js(`openProject(PROJECTS.find(p=>p.id==='parts'))`); await sleep(400);
  for (let i = 0; i < 70; i++) { const ch = await js('text[st.pos]'); await keyChar(ch); }
  note('after typing 70 keys', await js('({pos:st.pos,errs:st.errs,status:document.getElementById("status").textContent})'));
  await keyChar('#'); note('wrong key message', await js('document.getElementById("status").textContent'));
  await keyChar('ل'); note('arabic key message', await js('document.getElementById("status").textContent'));
  await special('Tab', 9); note('tab completes', await js('st.pos'));
  await special('Backspace', 8); note('backspace', await js('[st.pos,document.getElementById("status").textContent]'));
  await shot('j02-typing');
  await click('#bComments'); await sleep(200); await shot('j03-comments-hidden'); await click('#bComments');
  await click('#stages li:nth-child(5) button'); await sleep(300); await shot('j04-viewing-stage');
  note('view bar', await js('document.getElementById("viewText").textContent'));
  await keyChar(await js('text[st.pos]')); note('typing returns from view', await js('viewing'));
  // run the whole project and use it inside the preview like an employee
  await click('#bRun');
  for (let i = 0; i < 100 && !(await js('runMode==="all"')); i++) await sleep(200);
  await sleep(3500);
  const app = frames.find(f => f.targetInfo.type === 'iframe');
  if (app) {
    const s = app.sessionId;
    note('preview page', await js('location.href+" | "+document.title', s));
    await js(`document.getElementById("username").value="store";document.getElementById("password").value="demo1234";document.getElementById("login").requestSubmit()`, s);
    await sleep(1500);
    note('signed in as', await js('document.getElementById("who").textContent', s));
    await click('#bBig'); await sleep(500);
    await shot('j05-run-all-signed-in');
    await js(`[...document.querySelectorAll("#tabs button")].find(b=>b.dataset.view==="viewLots").click()`, s); await sleep(500);
    await shot('j06-lots');
    await js(`document.getElementById("lang").value="ar";document.getElementById("lang").dispatchEvent(new Event("change"))`, s); await sleep(500);
    await shot('j07-arabic');
    note('arabic page', await js('[document.documentElement.dir,document.querySelector(".brand strong").textContent,document.querySelector("#tabs .on").textContent]', s));
    note('page errors inside the app', await js('JSON.stringify(window.__appErr||[])', s));
  } else note('preview frame', 'NOT FOUND');
  await click('#bBig'); await click('#bRun'); await sleep(800);
  // run a single file
  await js(`viewFile('public/style.css')`); await click('#bRunFile'); await sleep(800); await shot('j08-run-css');
  note('run file labels', await js('[document.getElementById("bRun").textContent,document.getElementById("bRunFile").textContent,document.getElementById("pState").textContent]'));
  await click('#bRunFile'); await sleep(300);
  // the work page
  await click('#bWork'); await sleep(1200); await shot('j09-work-page'); await click('#rBack'); await sleep(300);
  // the other two projects
  for (const pid of ['desk', 'board']) {
    await js(`openProject(PROJECTS.find(p=>p.id==='${pid}'))`); await sleep(500);
    for (let i = 0; i < 30; i++) { const ch = await js('text[st.pos]'); await keyChar(ch); }
    await click('#bRun'); await sleep(3000); await shot('j10-' + pid + '-run');
    note(pid + ' typed', await js('[st.pos,st.errs]'));
    await click('#bRun'); await sleep(300);
  }
  // smaller screens
  await js(`openProject(PROJECTS.find(p=>p.id==='parts'))`); await sleep(300);
  for (const [w, h] of [[1366, 768], [1280, 720], [1024, 700]]) {
    await size(w, h); await sleep(600); await shot('j11-' + w);
    note('layout ' + w, await js(`(()=>{const over=document.documentElement.scrollWidth>innerWidth;const t=document.querySelector('.title').getBoundingClientRect();const btns=['bRun','bRunFile','bWork'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return [id,Math.round(r.left),Math.round(r.right)]});const code=document.getElementById('code').getBoundingClientRect();return {over,titleH:Math.round(t.height),btns,codeH:Math.round(code.height),codeW:Math.round(code.width)}})()`));
  }
  await send('Emulation.clearDeviceMetricsOverride');
  note('page exceptions', exceptions);
  note('page errors', await js('window.__errs||[]'));
  console.log(notes.join('\n'));
  ws.close(); proc.kill(); await sleep(800);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
})().catch(e => { console.error('CRASH', e); process.exit(2); });
