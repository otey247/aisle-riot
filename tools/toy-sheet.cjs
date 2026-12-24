// A contact sheet of the store's toys: node tools/toy-sheet.cjs <out.png> [detail 0..2]
const { chromium } = require('playwright'); const path = require('path');
(async () => {
  const js = require('child_process').execFileSync(path.join(__dirname, '../node_modules/.bin/esbuild'), [path.join(__dirname, 'toy-sheet.ts'), '--bundle', '--format=iife'], { maxBuffer: 1 << 26 }).toString();
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: 1620, height: 960 } });
  p.on('pageerror', e => console.log('error', e.message)); await p.setContent('<body style="margin:0">'); await p.addScriptTag({ content: js });
  const t = await p.evaluate(q => window.sheet(q, 9, 180), +(process.argv[3] ?? 2)); await p.locator('canvas').screenshot({ path: process.argv[2] });
  const v = Object.values(t); console.log(JSON.stringify(t), 'mean', Math.round(v.reduce((a, c) => a + c, 0) / v.length)); await b.close();
})();
