// Tiny static server for testing builds that load their own asset files (file:// blocks fetch).
//   node tools/serve.mjs [dir=.] [port=8787] [--kbps N] [--latency MS]
// --kbps throttles every response body (kilobytes per second) and --latency delays the first byte,
// so the boot splash progress and the loader's timeouts can be seen on a local machine.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';

const pos = process.argv.slice(2).filter((a, i, all) => !a.startsWith('--') && !(all[i - 1] ?? '').startsWith('--'));
const flag = (name) => { const i = process.argv.indexOf('--' + name); return i > 0 ? +process.argv[i + 1] : 0; };
const root = resolve(pos[0] ?? '.');
const port = +(pos[1] ?? 8787);
const kbps = flag('kbps'), latency = flag('latency');
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.gltf': 'model/gltf+json', '.glb': 'model/gltf-binary', '.bin': 'application/octet-stream',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.ktx2': 'image/ktx2', '.wasm': 'application/wasm', '.hdr': 'application/octet-stream',
};
const wait = (ms) => new Promise(r => setTimeout(r, ms));

http.createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (url === '/rooms') { res.writeHead(204).end(); return; } // (the page asks whether there are rooms here: npm run rooms has them)
    let p = resolve(root, '.' + url);
    if (p !== root && !p.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    if ((await stat(p)).isDirectory()) p = resolve(p, 'index.html');
    const body = await readFile(p);
    if (latency) await wait(latency);
    res.writeHead(200, { 'content-type': mime[extname(p).toLowerCase()] ?? 'application/octet-stream', 'content-length': body.length, 'cache-control': 'no-store' });
    if (!kbps) { res.end(body); return; }
    // throttled: 20 slices a second
    const slice = Math.max(1, Math.round(kbps * 1024 / 20));
    for (let o = 0; o < body.length && !res.destroyed; o += slice) { res.write(body.subarray(o, o + slice)); await wait(50); }
    res.end();
  } catch { if (!res.headersSent) res.writeHead(404).end('not found'); else res.end(); }
}).listen(port, () => console.log(`serving ${root} on http://localhost:${port}${kbps ? ` at ${kbps} KB/s` : ''}${latency ? `, +${latency} ms` : ''}`));
