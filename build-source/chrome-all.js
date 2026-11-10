// Real Chrome, file:// page, real mouse clicks on every button and every file in all three projects.
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const [chrome, file, shotDir] = process.argv.slice(2);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'trainer-chrome-'));
const PORT = 9334;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0; const fails = [];
const ok = (n, c, x) => { if (c) pass++; else fails.push(n + (x === undefined ? '' : ' -> ' + JSON.stringify(x).slice(0, 300))); };
(async () => {
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile, '--window-size=1600,900', '--no-first-run', '--no-default-browser-check', 'about:blank']);
  let target;
  for (let i = 0; i < 60 && !target; i++) { try { target = (await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json()).find(t => t.type === 'page'); } catch {} await sleep(250); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const waiting = new Map(); let chooser = 0; const attached = [];
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } if (d.method === 'Page.fileChooserOpened') chooser++; if (d.method === 'Target.attachedToTarget') attached.push({ ...d.params.targetInfo, sessionId: d.params.sessionId }); };
  const send = (method, params = {}, sessionId) => new Promise(r => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify(sessionId ? { id: n, method, params, sessionId } : { id: n, method, params })); });
  const js = async expr => { const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : undefined; };
  const clickAt = async box => { for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 }); };
  const click = async sel => {
    const box = await js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e||!e.offsetParent)return null;e.scrollIntoView({block:'center',inline:'center'});const r=e.getBoundingClientRect();const x=r.left+Math.min(r.width/2,r.width-3),y=r.top+r.height/2;const hit=document.elementFromPoint(x,y);return {x,y,w:r.width,covered:!(hit&&(hit===e||e.contains(hit)))}})()`);
    if (!box || !box.w) return 'hidden';
    if (box.covered) return 'covered';
    await clickAt(box); return 'ok';
  };
  const tag = (expr, name) => js(`(()=>{const e=${expr};if(!e)return null;e.setAttribute('data-t','${name}');return '[data-t="${name}"]'})()`);
  const special = async (k, code, mods = 0) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: code, modifiers: mods }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code, modifiers: mods }); };
  const until = async (expr, ms = 20000) => { for (let i = 0; i < ms / 200; i++) { if (await js(expr)) return true; await sleep(200); } return false; };
  const shot = async name => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shotDir, name + '.png'), Buffer.from(r.result.data, 'base64')); };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: "window.__errs=[];addEventListener('error',e=>__errs.push(e.message));addEventListener('unhandledrejection',e=>__errs.push(String(e.reason)));" });
  await send('Page.setInterceptFileChooserDialog', { enabled: true });
  await send('Page.navigate', { url: file });
  await sleep(3500);
  ok('runner reachable', await until('runnerUp===true', 8000));
  await js(`window.__log=[];for(const n of ['stopFull','runFile','startFull','showFilePage','runProject','runListedFile']){const o=window[n];window[n]=function(...a){__log.push(n+':'+(typeof a[0]==='string'?a[0].slice(0,20):''));if(__log.length>40)__log.shift();return o.apply(this,a)}}`);

  // 1. Run All shows the real project in the preview
  await js(`openProject(PROJECTS.find(p=>p.id==='parts'))`); await sleep(400);
  ok('Run All click', (await click('#bRun')) === 'ok');
  ok('Run All -> Stop', await until(`document.getElementById('bRun').textContent==='■ Stop'`, 30000));
  await sleep(4000);
  const frameUrls = []; const walk = n => { if (!n) return; frameUrls.push(n.frame.url); (n.childFrames || []).forEach(walk); };
  walk((await send('Page.getFrameTree')).result.frameTree);
  const inside = [];
  for (const t of attached.filter(x => x.type === 'iframe')) { const r = await send('Runtime.evaluate', { expression: 'location.href+" | "+document.title+" | "+(document.querySelector(".brand strong")||{}).textContent', returnByValue: true }, t.sessionId); inside.push(r.result && r.result.result ? r.result.result.value : ''); }
  const liveUrls = inside.filter(v => /^http:\/\/localhost:4001/.test(v) && /Parts Desk/.test(v));
  let served = false; try { served = /Parts Desk/.test(await (await fetch('http://127.0.0.1:4001/')).text()); } catch {}
  ok('preview frame loaded the full project', liveUrls.length > 0 && served, { inside, frameUrls });
  await shot('run-all');
  ok('enlarge preview click', (await click('#bBig')) === 'ok');
  await sleep(400);
  ok('enlarged preview fits on screen', await js(`document.getElementById('previewLive').getBoundingClientRect().bottom<=innerHeight&&document.getElementById('previewLive').getBoundingClientRect().height>350`), await js(`[document.getElementById('previewLive').getBoundingClientRect().bottom,innerHeight,document.getElementById('previewLive').getBoundingClientRect().height]`));
  const appFrame = attached.find(x => x.type === 'iframe');
  if (appFrame) {
    const fs2 = appFrame.sessionId;
    const fjs = async e => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true }, fs2); return r.result && r.result.result ? r.result.result.value : undefined; };
    ok('password field reachable in the enlarged preview', await fjs(`(()=>{const p=document.getElementById('password');p.scrollIntoView({block:'center'});const r=p.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()`));
    await fjs(`document.getElementById('password').value='demo1234';document.getElementById('showPassword').click()`);
    ok('show password reveals the text', (await fjs(`document.getElementById('password').type`)) === 'text');
    await fjs(`document.getElementById('showPassword').click()`);
    ok('hide password again', (await fjs(`document.getElementById('password').type`)) === 'password');
  } else ok('preview frame attached for the password check', false);
  await click('#bBig'); await sleep(200);
  ok('preview back to normal size', await js(`!document.body.classList.contains('big-preview')`));
  ok('Stop click', (await click('#bRun')) === 'ok');
  ok('Stop -> Run All', await until(`document.getElementById('bRun').textContent==='▶ Run All'`, 6000));

  // 2. every file in every project: open by clicking, then its own run button
  for (const pid of ['parts', 'desk', 'board']) {
    await js(`openProject(PROJECTS.find(p=>p.id==='${pid}'))`); await sleep(500);
    const files = await js(`[...document.querySelectorAll('#tree li.file')].map(l=>l.textContent.replace('▶','').replace('جاهز','').replace(/^(<>|#|JS|\\{\\})/,'').trim())`);
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const isReady = await js(`!![...document.querySelectorAll('#tree li.file')][${i}].querySelector('.tagf')`);
      const sel = await tag(`[...document.querySelectorAll('#tree li.file')][${i}]`, 'file' + i);
      const r = await click(sel);
      if (isReady) { ok(pid + ' ready file ' + f + ' answers', r === 'ok' && await until(`document.getElementById('status').textContent.includes('جاهز')`, 2000)); continue; }
      ok(pid + ' open ' + f, r === 'ok' && await until(`curFile===${JSON.stringify(f)}`, 2000), [r, await js('curFile')]);
      const runSel = await tag(`[...document.querySelectorAll('#tree li.file')][${i}].querySelector('.frun')`, 'frun' + i);
      await js(`document.getElementById('vTerm').textContent=''`);
      const rr = await click(runSel);
      const ran = await until(`fullRun||/بدون أخطاء|بخطأ|JSON صحيح/.test(document.getElementById('vTerm').textContent)`, 30000);
      const state = await js(`({mode:runMode,term:document.getElementById('vTerm').textContent.slice(-80),runAll:document.getElementById('bRun').textContent,runFile:document.getElementById('bRunFile').textContent,err:/بخطأ/.test(document.getElementById('vTerm').textContent)})`);
      ok(pid + ' run ' + f, rr === 'ok' && ran && !state.err, state);
      if (await js('fullRun')) {
        const stopSel = state.mode === 'file' ? '#bRunFile' : '#bRun';
        await sleep(400); const stopClick = await click(stopSel); ok(pid + ' stop ' + f, stopClick === 'ok' && await until('!fullRun', 6000), [stopClick, await js('__log.slice(-8).join()'), await js('[runMode,fullRun,document.getElementById("bRunFile").disabled,document.getElementById("bRun").disabled,document.getElementById("bRunFile").textContent]')]);
      }
    }
    // tabs above the code
    const tabs = await js(`document.getElementById('tabs').children.length`);
    for (let i = 0; i < tabs; i++) { const s = await tag(`document.getElementById('tabs').children[${i}]`, 'tab' + i); ok(pid + ' tab ' + i, (await click(s)) === 'ok'); }
    // every stage
    const stages = await js(`document.querySelectorAll('#stages button').length`);
    const pos = await js('st.pos');
    for (let i = 0; i < stages; i++) { const s = await tag(`document.querySelectorAll('#stages button')[${i}]`, 'stage' + i); ok(pid + ' stage ' + i, (await click(s)) === 'ok' && (await js('st.pos')) === pos); }
    ok(pid + ' back to typing', (await click('#viewBack')) === 'ok' && await until('viewing===null', 2000));
    // project run button
    const pr = await tag(`[...document.querySelectorAll('#tree li.pj')].find(l=>l.querySelector('button').classList.contains('on')).querySelector('.frun')`, 'proj-' + pid);
    ok(pid + ' project run', (await click(pr)) === 'ok' && await until(`runMode==='all'`, 30000));
    ok(pid + ' project stop', (await click('#bRun')) === 'ok' && await until('!fullRun', 6000));
  }

  // 3. every remaining control in the workspace
  await js(`openProject(PROJECTS.find(p=>p.id==='parts'))`); await sleep(400);
  const simple = ['#tSide', '#tSide', '#tCoach', '#tCoach', '#tPanel', '#tPanel', '#pTerm', '#pApi', '#pPrev', '#bComments', '#bComments', '#bComplete'];
  for (const s of simple) ok('control ' + s, (await click(s)) === 'ok');
  await click('#pApi'); await sleep(200);
  ok('API send', (await click('#aSend')) === 'ok' && await until(`!/^\\.\\.\\.$/.test(document.getElementById('aOut').textContent)`, 8000));
  const chip = await tag(`document.querySelector('#aTry button')`, 'chip');
  ok('API example button', !chip || (await click(chip)) === 'ok');
  ok('logo button opens the file picker', (await click('#logoBtn')) === 'ok' && await until(`true`, 500) && (await sleep(500), chooser > 0));
  ok('reset asks first', (await click('#bReset')) === 'ok' && await js(`!document.getElementById('confirmBox').hidden`));
  ok('reset cancel', (await click('#bNo')) === 'ok' && await js(`document.getElementById('confirmBox').hidden`));
  // 4. the work page and its buttons
  ok('open work page', (await click('#bWork')) === 'ok' && await until(`!document.getElementById('report').hidden`, 3000));
  await sleep(800);
  await shot('work-page');
  const cards = await js(`document.querySelectorAll('.pcard [data-a]').length`);
  for (let i = 0; i < cards; i++) {
    const a = await js(`document.querySelectorAll('.pcard [data-a]')[${i}].dataset.a`);
    if (a === 'open') continue;
    const s = await tag(`document.querySelectorAll('.pcard [data-a]')[${i}]`, 'card' + i);
    ok('work page ' + a + ' ' + i, (await click(s)) === 'ok');
    if (a === 'max') { await sleep(200); await click(s); }
  }
  const openBtn = await tag(`document.querySelector('.pcard [data-a="open"]')`, 'open-project');
  ok('work page open project', (await click(openBtn)) === 'ok' && await until(`document.getElementById('report').hidden`, 3000));
  await click('#bWork'); await sleep(300);
  ok('Arabic company name not letter-spaced', await js(`getComputedStyle(document.querySelector('#rCo .ar-name')).letterSpacing==='normal'||getComputedStyle(document.querySelector('#rCo .ar-name')).letterSpacing==='0px'`));
  ok('work page back', (await click('#rBack')) === 'ok' && await js(`document.getElementById('report').hidden`));
  // a double-click on Run starts once and does not stop straight away
  await js(`openProject(PROJECTS.find(p=>p.id==='board'))`); await sleep(500);
  { const b = await js(`(()=>{const r=document.getElementById('bRun').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
    for (const cc of [1, 2]) { await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: b.x, y: b.y, button: 'left', clickCount: cc }); await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: b.x, y: b.y, button: 'left', clickCount: cc }); }
    await sleep(500);
    ok('double-click keeps the project running', await js('runMode==="all"&&fullRun'), await js('[runMode,fullRun]'));
    await sleep(450); await click('#bRun'); await until('!fullRun', 4000); }
  // Tab All with a real click in every project
  for (const pid of ['parts', 'desk', 'board']) {
    await js(`openProject(PROJECTS.find(p=>p.id==='${pid}'))`); await js('jump(0)'); await sleep(300);
    const f0 = await js('fileAt[st.pos]');
    ok(pid + ' Tab All label names the file', (await js(`document.getElementById('tabAllText').textContent`)).includes(f0.split('/').pop()));
    ok(pid + ' Tab All click', (await click('#bTabAll')) === 'ok');
    ok(pid + ' Tab All completes ' + f0, await until(`finished||fileAt[st.pos]!==${JSON.stringify(f0)}`, 3000), await js('[st.pos,fileAt[st.pos]]'));
    ok(pid + ' Tab All counts as Tab, not typing', (await js('Object.keys(st.aid).length')) > 10 && (await js('st.typed')) === 0, await js('[Object.keys(st.aid).length,st.typed]'));
    await special('z', 90, 2);
    ok(pid + ' Ctrl+Z undoes Tab All', (await js('st.pos')) === (await js('skip(0)')), await js('st.pos'));
  }
  // 5. erasing with the real keyboard and a real mouse drag
  await js(`openProject(PROJECTS.find(p=>p.id==='parts'))`); await sleep(400);
  const key = async (k, code, mods = 0) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: code, modifiers: mods }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k, windowsVirtualKeyCode: code, modifiers: mods }); };
  const typeChars = async n => { for (let i = 0; i < n; i++) { const ch = await js('text[st.pos]'); if (ch === '\n') await key('Enter', 13); else await send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch }); } };
  await js('jump(0)'); await sleep(200);
  for (let i = 0; i < 40; i++) { const ch = await js('text[st.pos]'); await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(ch === '\n' ? 'Enter' : ch)},bubbles:true,cancelable:true}))`); }
  const p0 = await js('st.pos');
  ok('typed some characters', p0 > 30, p0);
  await key('Backspace', 8);
  const p1 = await js('st.pos');
  ok('Backspace erases one character', p1 === await js(`prevPos(${p0})`) && p1 < p0, [p0, p1]);
  ok('erased character shows as not typed', await js(`!spans[${p1}].classList.contains('ok')`));
  await key('z', 90, 2);
  ok('Ctrl+Z brings it back', (await js('st.pos')) === p0);
  await key('Backspace', 8, 2);
  const p2 = await js('st.pos');
  ok('Ctrl+Backspace erases a word or symbol group', p2 < p0 && (p2 < p0 - 1 || !/[A-Za-z0-9_ ]/.test(await js(`text[${p2}]`)) && /[A-Za-z0-9_ ]/.test(await js(`text[${p2}-1]`))), [p0, p2, await js(`text.slice(${p2},${p0}).join('')`)]);
  await key('z', 90, 2);
  ok('Ctrl+Z after word', (await js('st.pos')) === p0);
  // drag across typed code with the mouse, then Delete
  const from = await js(`(()=>{let i=12;while(/\\s/.test(text[i]))i++;return i})()`);
  const boxes = await js(`(()=>{const a=spans[${from}].getBoundingClientRect(),b=spans[${p0 - 3}].getBoundingClientRect();return {x1:a.left+1,y1:a.top+a.height/2,x2:b.right-1,y2:b.top+b.height/2}})()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: boxes.x1, y: boxes.y1, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: boxes.x2, y: boxes.y2, button: 'left' });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: boxes.x2, y: boxes.y2, button: 'left', clickCount: 1 });
  ok('mouse drag selects code', (await js('getSelection().toString().length')) > 5, await js('getSelection().toString()'));
  await key('Delete', 46);
  const p3 = await js('st.pos');
  ok('Delete on a selection erases from its start', p3 <= from + 1 && p3 < p0, [from, p3, p0]);
  ok('typing continues after delete', (await typeChars(3), (await js('st.pos')) > p3));
  // selecting code that is not typed yet changes nothing
  const ahead = await js('st.pos+60');
  await js(`(()=>{const r=document.createRange();r.setStartBefore(spans[${ahead}]);r.setEndAfter(spans[${ahead}+5]);getSelection().removeAllRanges();getSelection().addRange(r)})()`);
  const p4 = await js('st.pos');
  await key('Delete', 46);
  ok('untyped code cannot be erased', (await js('st.pos')) === p4 && /ما كتبته بعد/.test(await js(`document.getElementById('status').textContent`)));
  // select several lines with the mouse and delete them
  await js("jump(stageStart[P.findIndex(s=>s.t==='البحث في الطلبات')])"); await sleep(200);
  const bigFront = await js('st.pos');
  const lines = await js(`(()=>{const r0=rowOf[st.pos]-12,r1=rowOf[st.pos]-9;const first=+rows[r0].querySelector('.c').dataset.i;const cs=[...rows[r1].querySelectorAll('.c')];const last=+cs[cs.length-2].dataset.i;return {first,last}})()`);
  const lb = await js(`(()=>{spans[${lines.first}].scrollIntoView({block:'center'});const x=spans[${lines.first}].getBoundingClientRect(),y=spans[${lines.last}].getBoundingClientRect();return {x1:x.left+1,y1:x.top+x.height/2,x2:y.right-1,y2:y.top+y.height/2}})()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: lb.x1, y: lb.y1, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: (lb.x1 + lb.x2) / 2, y: (lb.y1 + lb.y2) / 2, button: 'left', buttons: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: lb.x2, y: lb.y2, button: 'left', buttons: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: lb.x2, y: lb.y2, button: 'left', clickCount: 1 });
  ok('mouse drag selects several lines', (await js(`getSelection().toString().split(String.fromCharCode(10)).length`)) >= 3, await js('getSelection().toString().slice(0,80)'));
  await key('Backspace', 8);
  ok('several selected lines are deleted at once', (await js('st.gaps.length')) === 1 && (await js('st.front')) === bigFront && (await js('st.pos')) <= lines.first + 2, await js('[st.pos,st.front,JSON.stringify(st.gaps)]'));
  ok('lines after the selection stay typed', await js(`spans[${lines.last + 3}].classList.contains('ok')||text[${lines.last + 3}]===' '`));
  ok('no confirmation is needed', await js(`document.getElementById('eraseBar').hidden`));
  await key('z', 90, 2);
  ok('Ctrl+Z brings the lines back', (await js('st.pos')) === bigFront && (await js('st.gaps.length')) === 0);
  // drag down the line numbers selects whole lines
  const g1 = await js(`(()=>{const r0=rows[rowOf[st.pos]-10],r1=rows[rowOf[st.pos]-7];r0.scrollIntoView({block:'center'});const a=r0.querySelector('.num').getBoundingClientRect(),b=r1.querySelector('.num').getBoundingClientRect();return {x:a.left+10,y1:a.top+a.height/2,y2:b.top+b.height/2,first:+r0.querySelector('.c').dataset.i,last:+[...r1.querySelectorAll('.c')].pop().dataset.i}})()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: g1.x, y: g1.y1, button: 'left', buttons: 1, clickCount: 1 });
  for (let k = 1; k <= 4; k++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: g1.x, y: g1.y1 + (g1.y2 - g1.y1) * k / 4, button: 'left', buttons: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: g1.x, y: g1.y2, button: 'left', buttons: 0, clickCount: 1 });
  await sleep(300);
  ok('dragging on line numbers selects those whole lines', await js(`(()=>{const r=selectedRange();return r&&r.start===${g1.first}&&r.end===${g1.last}})()`), await js('getSelection().toString().slice(0,90)'));
  await key('Delete', 46);
  ok('those whole lines are deleted', (await js('st.gaps.length')) === 1 && (await js('st.gaps[0].end')) === g1.last + 1 && (await js('st.front')) === bigFront, await js('[JSON.stringify(st.gaps),st.front]'));
  await key('z', 90, 2);
  // Shift+click selects from the caret to the click
  const sc = await js(`(()=>{let a=st.pos-90;while(/\\s/.test(text[a])||fileAt[a]!==fileAt[st.pos])a++;let b=a+30;while(/\\s/.test(text[b]))b++;spans[a].scrollIntoView({block:'center'});const ra=spans[a].getBoundingClientRect(),rb=spans[b].getBoundingClientRect();return {a,b,x1:ra.left+1,y1:ra.top+ra.height/2,x2:rb.left+1,y2:rb.top+rb.height/2}})()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: sc.x1, y: sc.y1, button: 'left', clickCount: 1 });
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: sc.x2, y: sc.y2, button: 'left', clickCount: 1, modifiers: 8 });
  ok('Shift+click selects from the caret', (await js('getSelection().toString().length')) >= sc.b - sc.a - 1, [await js('getSelection().toString().length'), sc.b - sc.a]);
  await key('Backspace', 8);
  ok('Shift+click selection deletes exactly that part', (await js('JSON.stringify(st.gaps)')) === JSON.stringify([{ start: sc.a, end: sc.b }]), await js('JSON.stringify(st.gaps)'));
  await key('z', 90, 2);
  // a very large selection (most of the file) also deletes straight away
  await js(`(()=>{const a=fileAt.indexOf(fileAt[st.pos]);const r=document.createRange();r.setStartBefore(spans[a]);r.setEndAfter(spans[st.pos-2]);getSelection().removeAllRanges();getSelection().addRange(r)})()`);
  const fileStart = await js('normStart(fileAt.indexOf(fileAt[st.pos]))');
  await key('Delete', 46);
  ok('large selection (most of the file) deletes straight away', (await js('st.pos')) === fileStart, [await js('st.pos'), fileStart]);
  await key('z', 90, 2);
  ok('undo restores the large delete', (await js('st.pos')) === bigFront);
  // click a typed character, then erase: erasing starts at that character
  await js('jump(stageStart[2])'); await sleep(200);
  const endPos = await js('st.pos');
  const pickIdx = await js(`(()=>{let i=st.pos-25;while(/\\s/.test(text[i])||fileAt[i]!==fileAt[st.pos])i++;spans[i].id='erase-here';return i})()`);
  ok('click typed character', (await click('#erase-here')) === 'ok' && await js('viewing===-2'));
  await key('Backspace', 8);
  ok('Backspace erases the character before the caret, not the end', (await js('st.pos')) === await js(`prevPos(${pickIdx})`), [pickIdx, await js('st.pos'), endPos]);
  await key('z', 90, 2);
  ok('undo after clicked erase', (await js('st.pos')) === endPos);
  await js(`spans[${pickIdx}].id='erase-here2'`);
  await click('#erase-here2');
  await key('Delete', 46);
  ok('Delete erases from the clicked character', (await js('st.pos')) === pickIdx);
  await key('z', 90, 2);
  const ahead2 = await js(`(()=>{let i=st.pos+20;while(/\\s/.test(text[i]))i++;spans[i].id='not-typed';return i})()`);
  await click('#not-typed');
  const before2 = await js('st.pos');
  await key('Backspace', 8);
  ok('clicked untyped character is not erased', (await js('st.pos')) === before2 && /ما كتبته بعد/.test(await js(`document.getElementById('status').textContent`)));
  await js('endView()');
  await key('Backspace', 8);
  ok('without a pick, Backspace erases the last character', (await js('st.pos')) === await js(`prevPos(${before2})`));
  await key('z', 90, 2);
  // VS Code style: delete a part in the middle with a mouse drag, the rest stays
  await js('jump(stageStart[2])'); await sleep(200);
  const frontBefore = await js('st.pos');
  const mid = await js(`(()=>{let a=st.pos-60;while(/\\s/.test(text[a])||fileAt[a]!==fileAt[st.pos])a++;let b=a+8;while(/\\s/.test(text[b]))b++;return {a,b}})()`);
  const mbox = await js(`(()=>{const x=spans[${mid.a}].getBoundingClientRect(),y=spans[${mid.b}].getBoundingClientRect();return {x1:x.left+1,y1:x.top+x.height/2,x2:y.right-1,y2:y.top+y.height/2}})()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mbox.x1, y: mbox.y1, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mbox.x2, y: mbox.y2, button: 'left' });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mbox.x2, y: mbox.y2, button: 'left', clickCount: 1 });
  await key('Delete', 46);
  ok('only the selected part is removed', (await js('st.front')) === frontBefore && (await js('st.pos')) === mid.a, [await js('[st.pos,st.front,JSON.stringify(st.gaps)]'), mid, frontBefore]);
  ok('code after the selection stays typed', await js(`spans[${mid.b + 2}].classList.contains('ok')&&spans[${frontBefore - 1}].classList.contains('ok')`));
  ok('removed part shows as not typed', await js(`!spans[${mid.a}].classList.contains('ok')`));
  for (let i = 0; i < 40 && (await js('st.gaps.length')) > 0; i++) await typeChars(1);
  ok('after retyping, the cursor returns to where you had reached', (await js('st.pos')) === frontBefore && (await js('st.gaps.length')) === 0, await js('[st.pos,st.front]'));
  // Backspace inside a removed part grows it backwards
  await js(`spans[${mid.a + 3}].id='gap-pick'`); await click('#gap-pick'); await key('Backspace', 8);
  const gapStart = await js('st.pos');
  await key('Backspace', 8);
  ok('Backspace inside a removed part erases one more character', (await js('st.pos')) < gapStart && (await js('st.front')) === frontBefore, await js('[st.pos,st.front]'));
  await key('z', 90, 2);
  ok('Ctrl+Z after Backspace in a gap', (await js('st.pos')) === gapStart);
  await key('z', 90, 2);
  // caret details: right half, arrows, Delete after the caret, empty row area, gutter padding
  await js('jump(stageStart[2])'); await sleep(200);
  const f2 = await js('st.pos');
  const ci = await js(`(()=>{let i=st.pos-40;while(/\\s/.test(text[i])||/\\s/.test(text[i+1])||fileAt[i]!==fileAt[st.pos])i++;return i})()`);
  const rb = await js(`(()=>{const e=spans[${ci}];e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.right-1,y:r.top+r.height/2}})()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: rb.x, y: rb.y, button: 'left', clickCount: 1 });
  ok('click on the right half puts the caret after the character', (await js('+picked.dataset.i')) === ci + 1, await js('picked&&+picked.dataset.i'));
  await key('Backspace', 8);
  ok('Backspace then removes exactly that character', (await js('st.pos')) === ci && (await js('st.front')) === f2, await js('[st.pos,st.front]'));
  await key('Delete', 46);
  ok('Delete at the cursor removes the next typed character', (await js('JSON.stringify(st.gaps)')) === JSON.stringify([{ start: ci, end: ci + 2 }]), await js('JSON.stringify(st.gaps)'));
  await key('z', 90, 2); await key('z', 90, 2);
  await js(`spans[${ci}].click()`); await key('ArrowRight', 39);
  ok('ArrowRight moves the caret', (await js('+picked.dataset.i')) === ci + 1);
  await key('ArrowLeft', 37); await key('ArrowLeft', 37);
  ok('ArrowLeft moves the caret', (await js('+picked.dataset.i')) === ci - 1);
  await key('Escape', 27);
  ok('Escape returns to typing', (await js('viewing')) === null && (await js('st.pos')) === f2);
  const rowBox = await js(`(()=>{const row=rows[rowOf[${ci}]];const r=row.querySelector('.ln').getBoundingClientRect();return {x:Math.min(r.right+150,innerWidth-400),y:r.top+r.height/2,last:+[...row.querySelectorAll('.c')].pop().dataset.i}})()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: rowBox.x, y: rowBox.y, button: 'left', clickCount: 1 });
  ok('click after the end of a line puts the caret at the line end', (await js('picked&&+picked.dataset.i')) === rowBox.last, [await js('picked&&+picked.dataset.i'), rowBox.last]);
  const gut = await js(`(()=>{const n=rows[rowOf[${ci}]].querySelector('.num').getBoundingClientRect();return {x:n.right-6,y:n.top+n.height/2}})()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: gut.x, y: gut.y, button: 'left', clickCount: 1 });
  ok('clicking just before the code does not select the whole line', (await js('getSelection().toString().length')) === 0 && (await js('viewing')) === -2);
  await key('Escape', 27);
  // erasing inside the API box must not touch the code
  await click('#pApi'); await sleep(150);
  await click('#aPath');
  const p5 = await js('st.pos');
  await key('Backspace', 8);
  ok('Backspace in a text box edits the box only', (await js('st.pos')) === p5 && (await js(`document.getElementById('aPath').value`)).length < 10);
  await js('document.activeElement.blur()');
  // 5. final screenshot of the editor and the self test
  await js(`openProject(PROJECTS.find(p=>p.id==='parts'))`); await sleep(500);
  await shot('editor');
  const self = await js('__selfTest()');
  ok('self test', self && self.ok, self);
  const errs = await js('window.__errs');
  ok('no JavaScript errors during all clicks', !errs.length, errs);
  console.log('PASS', pass, 'FAIL', fails.length);
  fails.forEach(f => console.log(' - ' + f));
  ws.close(); proc.kill(); await sleep(800);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('CRASH', e); process.exit(2); });
