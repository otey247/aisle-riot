// Every hat on every head (src/client/gfx/kids/wear.ts), in the real page: rays from every side of 256 heads, and
// pictures of them to look at. No crown is to be bald, and no hair, ear or forehead to come through a hat.
//   npm run hats        [shots, a folder] [who,who,...]
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const [, , shots, some] = process.argv, NAMES = 'Ace Jules Ren Mika Odette Bram Sunny Dex Pilar Koji Wren Tavi Lux Nell Gus Faye paper bare'.split(' ');
const TYPE = { '.html': 'text/html', '.json': 'application/json', '.gltf': 'model/gltf+json', '.webp': 'image/webp', '.js': 'text/javascript' };
const server = http.createServer((q, a) => { const f = path.join(process.cwd(), 'out', decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, b) => { a.writeHead(e ? 404 : 200, { 'content-type': TYPE[path.extname(f)] ?? 'application/octet-stream' }); a.end(e ? '' : b); }); });
server.listen(0, '127.0.0.1', async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 1600, height: 1600 } }), errs = []; let bad = 0;
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(`http://127.0.0.1:${server.address().port}/wear.html`); await p.waitForFunction(() => window.ready, null, { timeout: 120000 }).catch(e => { console.log(errs); throw e; });
  const who = some ? some.split(',').map(Number) : [...Array(16).keys()], worst = [];
  for (const i of who) for (let h = 0; h < 18; h++) { const r = await p.evaluate(([i, h]) => window.look(i, h), [i, h]); if (h === i) { worst.push({ i, h, own: r.bald, bald: 0, through: r.through }); continue; } worst.push({ i, h, ...r }); }
  const own = Object.fromEntries(worst.filter(x => x.own !== undefined).map(x => [x.i, x.own])), pct = x => (x * 100).toFixed(1) + '%';
  console.log('seen with their own hat on (bald):', who.map(i => `${NAMES[i]} ${pct(own[i])}`).join(', '));
  for (const x of worst) if (x.own === undefined && (x.bald > Math.max(0.02, own[x.i] + 0.01) || x.through > 0.02)) { bad++; console.log(`FAIL ${NAMES[x.h]} on ${NAMES[x.i]}: bald ${pct(x.bald)}, through ${pct(x.through)}, ${JSON.stringify(x.fit)} ${JSON.stringify(x.where)}`); }
  console.log(`${bad ? 'FAIL' : 'ok  '} ${worst.length - who.length} pairs, ${bad} of them wrong`);
  if (shots) {
    fs.mkdirSync(shots, { recursive: true });
    // by hat: all sixteen heads in it, from in front, from the side and behind, and from above
    for (const i of who) { await p.evaluate(async i => window.sheet([0, 1, 2, 3].map(y => [0, 1, 2, 3].map(x => [y * 4 + x, i])), 130, [25, 150, 920]), i); await p.locator('canvas').screenshot({ path: path.join(shots, `hat-${String(i).padStart(2, '0')}-${NAMES[i]}.png`) }); }
    if (!some) for (const i of [16, 17]) { await p.evaluate(async i => window.sheet([0, 1, 2, 3].map(y => [0, 1, 2, 3].map(x => [y * 4 + x, i])), 130, [25, 150, 920]), i); await p.locator('canvas').screenshot({ path: path.join(shots, `hat-${i}-${NAMES[i]}.png`) }); }
  }
  if (errs.length) { bad++; console.log('FAIL errors on the page:', errs.slice(0, 3)); }
  await b.close(); server.close(); process.exit(bad ? 1 : 0);
});
