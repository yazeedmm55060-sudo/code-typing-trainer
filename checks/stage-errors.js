// Syncs every stage boundary of every file and records any server error per stage.
const fs = require('fs'), path = require('path');
const root = process.argv[2];
const stages = JSON.parse(fs.readFileSync(path.join(root, 'parts-project.json'), 'utf8'));
const RUN = 'http://127.0.0.1:5050';
const RUN_KEY = /const RUN_KEY='([0-9a-f]{32})'/.exec(fs.readFileSync(path.join(root, 'three-lines-trainer.html'), 'utf8'))[1];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const starts = []; let n = 0;
stages.forEach((s, i) => { starts.push(n); s.l.forEach((l, li) => { n += [...l[0]].length; const last = li === s.l.length - 1 && (!stages[i + 1] || stages[i + 1].f !== s.f); if (!last) n++; }); });
(async () => {
  let seen = (await (await fetch(RUN + '/__logs?k=' + RUN_KEY + '&since=0')).json()).count;
  const bad = [];
  for (let i = 0; i <= stages.length; i++) {
    const pos = i < stages.length ? starts[i] : n;
    const r = await fetch(RUN + '/__sync?k=' + RUN_KEY, { method: 'POST', body: JSON.stringify({ pos }) });
    await sleep(1800);
    const d = await (await fetch(RUN + '/__logs?k=' + RUN_KEY + '&since=' + seen)).json();
    seen = d.count;
    const errs = d.logs.filter(l => /Error|error:|throw|EBUSY|stopped, code [1-9]/.test(l));
    const label = i < stages.length ? 'before stage ' + (i + 1) + ' ' + stages[i].f + ' / ' + stages[i].t : 'complete project';
    if (!r.ok || errs.length) bad.push(label + (r.ok ? '' : ' [sync ' + r.status + ']') + '\n    ' + errs.slice(0, 4).join('\n    '));
  }
  console.log(bad.length ? bad.join('\n') : 'NO STAGE ERRORS');
})();
