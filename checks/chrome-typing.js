// Types every project from the first to the last character in real Chrome, then erases and retypes parts.
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const [chrome, file] = process.argv.slice(2);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'trainer-type-'));
const PORT = 9338; const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-port=' + PORT, '--user-data-dir=' + profile, '--window-size=1600,900', '--no-first-run', 'about:blank']);
  let target; for (let i = 0; i < 60 && !target; i++) { try { target = (await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json()).find(t => t.type === 'page'); } catch {} await sleep(250); }
  const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const waiting = new Map();
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); } };
  const send = (method, params = {}) => new Promise(r => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  const js = async e => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); return r.result && r.result.result ? r.result.result.value : JSON.stringify(r.result).slice(0, 400); };
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: file }); await sleep(3000);
  const out = await js(`(()=>{const of=window.fetch;window.fetch=(u,x)=>String(u).includes('__sync')?Promise.resolve(new Response('{"ok":true}')):of(u,x);
   const press=(k,m={})=>document.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true,...m}));
   window.paint=()=>{};window.preview=()=>{};window.logChar=()=>{};Storage.prototype.setItem=function(){};
   const res={};
   for(const p of PROJECTS){openProject(p);jump(0);st.errs=0;st.typed=0;st.miss={};st.aid={};
    const typeAll=()=>{let n=0,stuck=-1;while(!finished&&n<200000){const q=st.pos,c=text[q];press(c==='\\n'?'Enter':c);n++;if(st.pos===q&&!finished){stuck=q;break}}return stuck};
    // type a third, remove three middle parts, retype them, then finish
    let n=0;const third=Math.floor(text.length/3);while(st.pos<third&&n<200000){const c=text[st.pos];press(c==='\\n'?'Enter':c);n++}
    const front=st.front;
    for(const f of [0.2,0.5,0.8]){const a=normStart(Math.floor(front*f));eraseRange(a,a+12,'t')}
    const gaps=st.gaps.length,cursorInGap=st.pos<front;
    let k=0;while(st.gaps.length&&k<5000){const c=text[st.pos];press(c==='\\n'?'Enter':c);k++}
    const backToFront=st.pos===front;
    const stuck=typeAll();
    const allOk=spans.every((s,i)=>text[i]==='\\n'||/ ok| aid| miss/.test(s.className)||/nb/.test(s.className)||text[i]===' ');
    res[p.id]={chars:text.length,finished,stuck,errs:st.errs,gaps,cursorInGap,backToFront,allOk}}
   return res})()`);
  console.log(JSON.stringify(out, null, 1));
  ws.close(); proc.kill(); await sleep(500); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
})();
