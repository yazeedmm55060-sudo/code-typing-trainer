// Static checks across the typed project: syntax at every stage, explanations, translations.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = process.argv[2];
const stages = JSON.parse(fs.readFileSync(path.join(root, 'parts-project.json'), 'utf8'));
const rel = path.join(root, 'release', 'parts-desk');
const problems = [];
// 1. every line of code has an explanation
stages.forEach(s => s.l.forEach(l => { if (l[0].trim() && !l[1]) problems.push('no note: ' + l[0].slice(0, 50)); }));
stages.forEach(s => { if (!s.t || !s.s || !s.i) problems.push('stage missing data: ' + s.t); });
// 1b. everything the trainee types must be reachable on an English keyboard
stages.forEach(s => s.l.forEach(l => { if (/[^ -~]/.test(l[0])) problems.push('non-keyboard character in ' + s.f + ': ' + l[0].slice(0, 60)); }));
// 2. typed text equals the released files
const out = {};
stages.forEach(s => { out[s.f] = (out[s.f] || '') + s.l.map(l => l[0]).join('\n') + '\n'; });
// The release is the typed text plus the product layer in build-source/product (features and fixes).
const os = require('os');
const expected = fs.mkdtempSync(path.join(os.tmpdir(), 'verify-release-'));
const extra = require(path.join(__dirname, 'release-files.js'));
for (const f of [...Object.keys(out), ...Object.keys(extra)]) { fs.mkdirSync(path.dirname(path.join(expected, f)), { recursive: true }); fs.writeFileSync(path.join(expected, f), out[f] ?? extra[f]); }
fs.mkdirSync(path.join(expected, 'tests'), { recursive: true });
fs.copyFileSync(path.join(root, 'assets', 'i18n.js'), path.join(expected, 'public', 'i18n.js'));
require(path.join(__dirname, 'product', 'apply.js'))(expected);
const walk = d => fs.readdirSync(path.join(expected, d), { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
for (const f of walk('')) { const r = fs.readFileSync(path.join(rel, f), 'utf8'); if (r !== fs.readFileSync(path.join(expected, f), 'utf8')) problems.push('release differs: ' + f); }
fs.rmSync(expected, { recursive: true, force: true });
// 3. JS parses at each stage boundary of each JS file
const seen = {};
stages.forEach(s => {
  seen[s.f] = (seen[s.f] || '') + s.l.map(l => l[0]).join('\n') + '\n';
  if (s.f.endsWith('.js')) { try { new vm.Script(seen[s.f].replace(/^#!.*/, '')); } catch (e) { problems.push('stage does not parse: ' + s.f + ' / ' + s.t + ' / ' + e.message); } }
  if (s.f.endsWith('.json')) { try { JSON.parse(seen[s.f]); } catch (e) { problems.push('json: ' + e.message); } }
});
// 4. translations: find interface strings with no Arabic
const i18n = fs.readFileSync(path.join(root, 'assets', 'i18n.js'), 'utf8');
const dictSrc = i18n.slice(i18n.indexOf('const AR = {') + 11, i18n.indexOf('};', i18n.indexOf('const AR = {')) + 1);
const AR = new Function('return ' + dictSrc)();
const patSrc = i18n.slice(i18n.indexOf('const PATTERNS = ['), i18n.indexOf('];', i18n.indexOf('const PATTERNS = [')) + 2).replace('const PATTERNS =', 'return');
const PAT = new Function('AR', patSrc)(AR);
const known = t => Object.hasOwn(AR, t) || PAT.some(([re]) => re.test(t));
const html = out['public/index.html'], app = out['public/app.js'], server = out['server.js'] + out['auth.js'];
const need = new Set();
const body = html.slice(html.indexOf('<body>')).replace(/<script[\s\S]*?<\/script>/g, '');
for (const m of body.matchAll(/>([^<>]+)</g)) { const t = m[1].trim(); if (t && !/^\d+$/.test(t)) need.add(t); }
for (const m of body.matchAll(/(?:placeholder|aria-label)="([^"]+)"/g)) need.add(m[1]);
for (const m of server.matchAll(/error: "([^"]+)"/g)) need.add(m[1]);
for (const m of server.matchAll(/return "([A-Z][^"]+)"; ⟫?/g)) need.add(m[1]);
for (const m of app.matchAll(/addButton\(action, "([^"]+)"/g)) need.add(m[1]);
for (const m of app.matchAll(/textContent = "([A-Z][^"]+)"/g)) need.add(m[1]);
for (const m of app.matchAll(/\? "([A-Z][a-z]+)" : "([A-Z][a-z]+)"/g)) { need.add(m[1]); need.add(m[2]); }
const ignore = new Set(['EN', 'AR', 'English', 'العربية', 'RUH', 'JED', 'DMM', '3LINES', 'Advanced Technologies Company', 'Routine', 'Urgent']);
const prefix = t => /(?:Only a? ?|belongs to station |stock at |Receive )$/.test(t);
const missing = [...need].filter(t => !known(t) && !ignore.has(t) && !prefix(t));
missing.forEach(t => problems.push('no Arabic: ' + t));
// 5. product features: every interface string has Arabic in product/public/i18n-extra.js
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'product', 'public', 'i18n-extra.js'), 'utf8'), sandbox);
const AR2 = { ...sandbox.window.PD_AR_EXTRA, ...AR }, PAT2 = [...sandbox.window.PD_PATTERNS_EXTRA, ...PAT];
const known2 = t => Object.hasOwn(AR2, t) || PAT2.some(([re]) => re.test(t));
const relHtml = fs.readFileSync(path.join(rel, 'public', 'index.html'), 'utf8');
const fServer = fs.readFileSync(path.join(rel, 'maintenance.js'), 'utf8') + fs.readFileSync(path.join(rel, 'features.js'), 'utf8') + fs.readFileSync(path.join(rel, 'sheet-reader.js'), 'utf8') + fs.readFileSync(path.join(rel, 'server.js'), 'utf8');
const fClient = fs.readFileSync(path.join(rel, 'public', 'features.js'), 'utf8') + fs.readFileSync(path.join(rel, 'public', 'maintenance.js'), 'utf8');
const need2 = new Set();
const body2 = relHtml.slice(relHtml.indexOf('<body>')).replace(/<script[\s\S]*?<\/script>/g, '');
for (const m of body2.matchAll(/>([^<>]+)</g)) { const t = m[1].trim(); if (t && !/^\d+$/.test(t)) need2.add(t); }
for (const m of body2.matchAll(/(?:placeholder|aria-label)="([^"]+)"/g)) need2.add(m[1]);
for (const m of fServer.matchAll(/(?:error: |new Error\(|fail\()"([^"]+)"/g)) need2.add(m[1]);
for (const m of fServer.matchAll(/return "([A-Z][^"]+)";/g)) need2.add(m[1]);
for (const m of fClient.matchAll(/addButton\(\w+, "([^"]+)"/g)) need2.add(m[1]);
for (const m of fClient.matchAll(/(?:textContent = |cell\(\w+, |Error\()"([A-Z][^"]+)"/g)) need2.add(m[1]);
for (const m of fClient.matchAll(/<th>([^<]+)<\/th>/g)) need2.add(m[1]);
for (const m of fClient.matchAll(/"(Unserviceable|In repair|Serviceable|Scrapped|Suspect|Yes|No)"/g)) need2.add(m[1]);
const missing2 = [...need2].filter(t => !/\s$/.test(t) &&!known2(t) && !ignore.has(t) && !prefix(t) && !/^\(?[A-Z]+[,)]?$|^[a-z_]+$/.test(t));
missing2.forEach(t => problems.push('no Arabic (product): ' + t));
console.log('checked', stages.length, 'stages,', need.size, 'interface strings');
console.log(problems.length ? problems.join('\n') : 'NO PROBLEMS');
