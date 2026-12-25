// Rooms on an ordinary server, and the game itself next to them. One process holds as many rooms as it has the time for.
//   npm run rooms                     builds the game and serves it with rooms on http://localhost:8080
//   PORT, ROOMS (the most at once) and FILES (the folder with the game in it) can be set in the environment.
// Told to stop, it opens no more rooms and leaves when the last match is over, or after half an hour.
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { WHY, newCode, readCode, type Rooms } from '../net/talk';
import { VERSION } from '../net/version';
import { warm } from './game';
import { Keeper, type Socket } from './keeper';
import { LONGEST, Room } from './room';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gltf': 'model/gltf+json', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8',
};
/** the path that was asked for, or nothing if it is not one */
const path = (req: http.IncomingMessage) => { try { return new URL(req.url ?? '/', 'http://x').pathname; } catch { return ''; } };
/** how long matches have to finish once the server has been told to stop */
const LAST_ORDERS = 30 * 60 * 1000;

export interface Options { port?: number; /** the most rooms at once */ most?: number; /** the game's files, if this serves them */ files?: string | null; /** for checks (keeper.ts) */ speed?: number }

/** Start serving. For the checks it hands back its rooms, and a way to stop. */
export async function serve({ port = 8080, most = 40, files = null, speed = 1 }: Options = {}) {
  const rooms = new Map<string, Keeper>(), root = files && resolve(files); let closing = false;

  const open = (): string | null => {
    if (closing || rooms.size >= most) return null;
    let code; do code = newCode(Math.random); while (rooms.has(code));
    const kept = code; rooms.set(kept, new Keeper(new Room(kept, Keeper.now(speed), Math.random), { closed: () => { rooms.delete(kept); if (closing && !rooms.size) stop(); } }, speed));
    return kept;
  };

  const file = async (pathname: string, res: http.ServerResponse) => {
    try {
      let p = resolve(root!, '.' + decodeURIComponent(pathname));
      if (p !== root && !p.startsWith(root + sep)) throw 0;
      let s = await stat(p); if (s.isDirectory()) s = await stat(p = resolve(p, 'index.html'));
      res.writeHead(200, { 'content-type': TYPES[extname(p).toLowerCase()] ?? 'application/octet-stream', 'content-length': s.size, 'cache-control': extname(p) === '.html' ? 'no-cache' : 'max-age=3600' });
      createReadStream(p).on('error', () => res.destroy()).pipe(res);
    } catch { res.writeHead(404).end(); }
  };

  const server = http.createServer((req, res) => {
    const pathname = path(req);
    if (pathname === '/rooms') {
      // (a page asks whether there are rooms to be had where it came from)
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ rooms: true, v: VERSION } satisfies Rooms)); return; }
      if (req.method !== 'POST') { res.writeHead(405, { allow: 'GET, POST' }).end(); return; }
      const code = open();
      if (code) res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ code })); else res.writeHead(503, { 'retry-after': '60' }).end();
    } else if (pathname.startsWith('/rooms/')) res.writeHead(426, { upgrade: 'websocket' }).end();
    else if (root && (req.method === 'GET' || req.method === 'HEAD')) void file(pathname, res);
    else res.writeHead(404).end();
  });

  // (messages are too short and too dense already to be worth squeezing)
  const sockets = new WebSocketServer({ noServer: true, maxPayload: LONGEST * 4, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    const said = /^\/rooms\/([^/]+)$/.exec(path(req))?.[1];
    if (said === undefined) { socket.on('error', () => {}); socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); return; }
    sockets.handleUpgrade(req, socket, head, ws => {
      ws.binaryType = 'arraybuffer';
      const keeper = rooms.get(readCode(said) ?? '');
      // (a page cannot see why it was refused, so it is let in to be told)
      if (keeper) keeper.open(ws as unknown as Socket); else { ws.on('error', () => {}); ws.send(JSON.stringify({ t: 'bye', why: 'none', say: WHY.none })); ws.close(1000); }
    });
  });

  let stopped = false;
  const stop = () => { if (stopped) return; stopped = closing = true; for (const k of [...rooms.values()]) k.room.close('restart', Keeper.now(speed)); rooms.clear(); server.close(); server.closeIdleConnections(); sockets.close(); };
  const finish = () => { closing = true; for (const k of [...rooms.values()]) k.finish(); if (!rooms.size) stop(); else setTimeout(stop, LAST_ORDERS).unref(); };
  warm();
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(port, ok); });
  return { port: (server.address() as AddressInfo).port, rooms, stop, finish };
}

if (process.argv.includes('--serve')) void (async () => {
  const { PORT, ROOMS, FILES, SPEED } = process.env;
  const s = await serve({ port: +(PORT || 8080), most: +(ROOMS || 40), files: FILES || 'dist', speed: +(SPEED || 1) });
  console.log(`Aisle Riot, with rooms, on http://localhost:${s.port}`);
  for (const how of ['SIGINT', 'SIGTERM'] as const) process.once(how, () => { console.log('no more rooms: leaving when the last match is over'); s.finish(); });
})();
