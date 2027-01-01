// Takes the pictures in the locker (assets/ui/looks.webp) from the models: node tools/look-sheet.cjs
// First: npm run dev && node tools/build.mjs tools/wear-harness.ts out/wear.html --dev
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'out'), TYPES = { '.html': 'text/html', '.json': 'application/json', '.webp': 'image/webp' };
(async () => {
  const srv = http.createServer((q, a) => { const f = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (!f.startsWith(root) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { a.writeHead(404); a.end(); return; } a.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(a); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const b = await chromium.launch(), p = await b.newPage(); p.on('pageerror', e => { console.log(e.message); process.exitCode = 1; });
  await p.goto(`http://127.0.0.1:${srv.address().port}/wear.html`); await p.waitForFunction(() => window.ready, null, { timeout: 180000 });
  const u = await p.evaluate(() => window.things(192, 6)), to = path.join(__dirname, '..', 'assets', 'ui', 'looks.webp'); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, Buffer.from(u.split(',')[1], 'base64'));
  console.log(to, fs.statSync(to).size); await b.close(); srv.close();
})();
