// Shows exactly which characters a single erase removes, in several situations, with screenshots.
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const [chrome, file, shotDir] = process.argv.slice(2);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'trainer-erase-'));
const PORT = 9339; const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile, '--window-size=1600,900', '--no-first-run', 'about:blank']);
  let target; for (let i = 0; i < 60 && !target; i++) { try { target = (await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json()).find(t => t.type === 'page'); } catch {} await sleep(250); }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const waiting = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
  const send = (method, params = {}) => new Promise(r => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  const js = async e => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : JSON.stringify(r.result).slice(0, 300); };
  const key = async (k, code) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: code }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code }); };
  const clickSpan = async i => { const b = await js(`(()=>{const e=spans[${i}];e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`); for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: b.x, y: b.y, button: 'left', clickCount: 1 }); };
  const shot = async n => { const r = await send('Page.captureScreenshot', { format: 'png', clip: { x: 270, y: 140, width: 990, height: 380, scale: 1 } }); fs.writeFileSync(path.join(shotDir, n + '.png'), Buffer.from(r.result.data, 'base64')); };
  const untyped = () => js(`(()=>{const out=[];for(let i=0;i<st.front;i++)if(!/ ok| aid| miss/.test(spans[i].className)&&text[i]!==' '&&text[i]!=='\\n')out.push(i);return out})()`);
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: file }); await sleep(3000);
  await js(`openProject(PROJECTS.find(p=>p.id==='parts'))`);
  await js(`jump(stageStart[2]+400)`); await sleep(300);
  const show = async (label, fn) => {
    await js('endView()'); const before = await js('[st.pos,st.front]');
    await fn();
    await sleep(200);
    const removed = await untyped();
    const txt = removed.length ? await js(`[${removed.slice(0, 80).join(',')}].map(i=>text[i]).join('')`) : '';
    console.log(label, JSON.stringify({ before, after: await js('[st.pos,st.front]'), removedCount: removed.length, removedText: txt, status: await js('document.getElementById("status").textContent') }));
  };
  // 1. click a character in the middle of a line, then Backspace
  const mid = await js(`(()=>{let i=st.pos-120;while(/\\s/.test(text[i])||/\\s/.test(text[i-1])||fileAt[i]!==fileAt[st.pos])i++;return i})()`);
  await shot('e0-before');
  await show('click middle + Backspace', async () => { await clickSpan(mid); await key('Backspace', 8); });
  await shot('e1-after-click-backspace');
  await key('z', 90); await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}))`);
  // 2. click a character, then Delete
  await show('click middle + Delete', async () => { await clickSpan(mid); await key('Delete', 46); });
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}))`);
  // 3. Backspace at the end of what you typed
  await show('Backspace at the end', async () => { await key('Backspace', 8); });
  await shot('e2-after-end-backspace');
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}))`);
  // 4. Backspace at the very start of a line's content
  const lineStart = await js(`(()=>{let i=st.pos-1;while(i>0&&!(text[i-1]==='\\n'))i--;i=skip(i);let tries=0;while((i>=st.pos||text[i]===' ')&&tries<5){let j=i-1;while(j>0&&text[j-1]!=='\\n')j--;i=skip(j-1>0?lineStartOf(j-1):0);tries++}return i})()`);
  await show('click first character of a line + Backspace', async () => { await clickSpan(lineStart); await key('Backspace', 8); });
  await shot('e3-after-linestart');
  await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}))`);
  // 5. double click a word then Delete
  const wordAt = mid;
  await show('double-click a word + Delete', async () => { const b = await js(`(()=>{const r=spans[${wordAt}].getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`); for (const cc of [1, 2]) { await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b.x, y: b.y, button: 'left', clickCount: cc }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', clickCount: cc }); } await key('Delete', 46); });
  await shot('e4-after-word');
  ws.close(); proc.kill(); await sleep(500); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
})();
