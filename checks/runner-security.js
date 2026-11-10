// The trainer runner must obey only the trainer page: key, host and origin are all checked.
const fs = require('fs'), path = require('path');
const root = process.argv[2];
const key = /const RUN_KEY='([0-9a-f]{32})'/.exec(fs.readFileSync(path.join(root, 'three-lines-trainer.html'), 'utf8'))[1];
const http = require('http');
const call = (p, { method = 'GET', host = '127.0.0.1:5050', origin } = {}) => new Promise((done) => {
  const headers = { Host: host }; if (origin) headers.Origin = origin;
  const r = http.request({ host: '127.0.0.1', port: 5050, path: p, method, headers }, (res) => { res.resume(); res.on('end', () => done(res.statusCode)); });
  r.on('error', () => done(0)); r.end(method === 'POST' ? '{}' : undefined);
});
(async () => {
  const checks = [
    ['no key is refused', await call('/__logs?since=0'), 403],
    ['wrong key is refused', await call('/__logs?k=' + '0'.repeat(32)), 403],
    ['sync without key is refused', await call('/__sync', { method: 'POST', origin: 'null' }), 403],
    ['other website is refused', await call('/__logs?k=' + key, { origin: 'https://example.com' }), 403],
    ['dns rebinding host is refused', await call('/__logs?k=' + key, { host: 'evil.example:5050' }), 403],
    ['trainer page (origin null) with key works', await call('/__logs?k=' + key + '&since=0', { origin: 'null' }), 200],
    ['localhost tools with key work', await call('/__state?k=' + key), 200],
  ];
  const bad = checks.filter(([, got, want]) => got !== want);
  console.log('PASS ' + (checks.length - bad.length) + ' FAIL ' + bad.length);
  bad.forEach(([name, got, want]) => console.log('  FAIL ' + name + ' got ' + got + ' want ' + want));
})();
