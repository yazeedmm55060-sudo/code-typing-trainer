const fs = require('fs'), path = require('path');
const [root] = process.argv.slice(2);
const here = __dirname;

function autoNote(code, file) {
  const s = code.trim();
  if (!s) return '';
  if (/^[})\]`;,]+$/.test(s) || /^<\//.test(s)) return 'نهاية هذا الجزء.';
  if (file.endsWith('.css')) {
    const m = /^([\w-]+)\s*:/.exec(s);
    if (m) return 'خاصية التنسيق `' + m[1] + '`.';
    return 'نختار العناصر التي ستنطبق عليها القاعدة.';
  }
  if (file.endsWith('.html')) {
    if (/^<!doctype/i.test(s)) return 'يعرّف الملف كصفحة HTML حديثة.';
    const m = /^<([a-z0-9]+)/i.exec(s);
    if (m) return 'عنصر `' + m[1] + '`.';
  }
  return 'اكتب السطر كما تراه وتابع شرح كلماته.';
}
const read = f => fs.readFileSync(path.join(here, f), 'utf8').replace(/\r/g, '').split('\n');

const v1 = read('parts.src');
const a = v1.indexOf('@file public/style.css'), b = v1.indexOf('@file public/app.js');
const css = v1.slice(a + 1, b);
let src = read('parts2.src').flatMap(l => l === '@include-css' ? css : [l]);
const opsLines = [...read('parts3.ops'), ...read('parts4.ops')];
for (let i = 0; i < opsLines.length; i++) {
  if (!opsLines[i].startsWith('#### from=')) continue;
  const from = opsLines[i].slice(10); let to = null, plus = 0; i++;
  while (opsLines[i].startsWith('#### to=') || opsLines[i].startsWith('#### plus=')) {
    if (opsLines[i].startsWith('#### to=')) to = opsLines[i].slice(8); else plus = +opsLines[i].slice(10);
    i++;
  }
  const body = []; while (opsLines[i] !== '#### end') body.push(opsLines[i++]);
  const a0 = src.findIndex(l => l.startsWith(from));
  if (a0 < 0) throw new Error('ops from not found: ' + from);
  let b0 = a0;
  if (to !== null) { b0 = src.findIndex((l, k) => k >= a0 && l.startsWith(to)); if (b0 < 0) throw new Error('ops to not found: ' + to); }
  src.splice(a0, b0 - a0 + 1 + plus, ...body);
}

const stages = [];
let file = '', cur = null;
for (const raw of src) {
  if (raw.startsWith('@file ')) { file = raw.slice(6).trim(); continue; }
  if (raw.startsWith('@@ ')) {
    const [t, s, i, tr] = raw.slice(3).split(' | ');
    cur = { f: file, t, s, i, l: [] };
    if (tr) cur.tr = tr.split(' ;; ').map(x => { const m = /^(GET|POST) (\S+)(?: (.*))?$/.exec(x.trim()); return { m: m[1], p: m[2], b: m[3] || '' }; });
    stages.push(cur); continue;
  }
  if (!cur) continue;
  const at = raw.indexOf(' ⟫ ');
  const code = (at >= 0 ? raw.slice(0, at) : raw).replace(/\s+$/, '');
  cur.l.push([code, at >= 0 ? raw.slice(at + 3).trim() : autoNote(code, file)]);
}
stages.forEach((s, i) => {
  const n = stages[i + 1];
  if (!n || n.f !== s.f) while (s.l.length && s.l[s.l.length - 1][0] === '') s.l.pop();
});
const stream = st => st.flatMap((s, si) => s.l.map((l, li) => l[0] + ((li === s.l.length - 1 && (!st[si + 1] || st[si + 1].f !== s.f)) ? '' : '\n'))).join('');
const oldStream = stream(JSON.parse(fs.readFileSync(path.join(here, 'parts-v4.json'), 'utf8')));
const newStream = stream(stages);
let keep = 0; while (keep < oldStream.length && oldStream[keep] === newStream[keep]) keep++;
fs.writeFileSync(path.join(root, 'parts-project.json'), JSON.stringify(stages));

const old = fs.readFileSync(path.join(root, 'code-typing-trainer.html'), 'utf8');
const data = old.slice(old.indexOf('const STYLE=`'), old.indexOf('const $=i=>'))
  .replace('const STYLE=`', 'const STYLE1=`').replace('const P=[', 'const P1=[');
const desk = fs.readFileSync(path.join(here, 'desk.js'), 'utf8');
const i18nSrc = 'const I18N_SRC=' + JSON.stringify(fs.readFileSync(path.join(root, 'assets', 'i18n.js'), 'utf8')).replace(/<\//g, '<\\/') + ';\n';
const p3 = i18nSrc + 'const P3=' + JSON.stringify(stages).replace(/<\//g, '<\\/') + ';\nconst PARTS_KEEP=' + keep + ';\n';
const tpl = fs.readFileSync(path.join(here, 'tpl.html'), 'utf8');
// A local secret shared by the trainer page and trainer-runner.js, so other websites cannot drive the runner.
// Kept in .runner-key (not in git) so it stays the same across rebuilds.
const keyFile = path.join(root, '.runner-key');
if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, require('crypto').randomBytes(16).toString('hex'));
const runKey = fs.readFileSync(keyFile, 'utf8').trim();
if (!/^[0-9a-f]{32}$/.test(runKey)) throw new Error('.runner-key must hold 32 hex characters');
fs.writeFileSync(path.join(root, 'three-lines-trainer.html'), tpl.replace('__RUN_KEY__', () => runKey).replace('/*DATA*/', () => data + '\n' + p3 + desk).replace('__LOGO_DATA__', () => 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'assets', 'favicon.png')).toString('base64')));
console.log('stages', stages.length, 'lines', stages.reduce((n, s) => n + s.l.length, 0), 'chars', newStream.length, 'keep', keep);

// Complete deployable copy, independent of the typing trainer.
const rel = path.join(root, 'release', 'parts-desk');
fs.mkdirSync(path.join(rel, 'public'), { recursive: true });
fs.mkdirSync(path.join(rel, 'tests'), { recursive: true });
fs.mkdirSync(path.join(rel, 'deploy'), { recursive: true });
const files = {};
stages.forEach(s => { files[s.f] = (files[s.f] || '') + s.l.map(l => l[0]).join('\n') + '\n'; });
for (const f in files) fs.writeFileSync(path.join(rel, f), files[f]);
fs.copyFileSync(path.join(root, 'seed-data.json'), path.join(rel, 'seed-data.json'));
fs.copyFileSync(path.join(root, 'assets', 'favicon.png'), path.join(rel, 'public', 'logo.png'));
fs.copyFileSync(path.join(root, 'assets', 'i18n.js'), path.join(rel, 'public', 'i18n.js'));
fs.copyFileSync(path.join(here, 'production.test.js'), path.join(rel, 'tests', 'production.test.js'));
const extra = require(path.join(here, 'release-files.js'));
for (const f in extra) fs.writeFileSync(path.join(rel, f), extra[f]);
// Product features and fixes for the release copy only. The lessons and the trainer do not change.
console.log('product patches', require(path.join(here, 'product', 'apply.js'))(rel));
