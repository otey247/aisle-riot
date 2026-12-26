// Rooms on an ordinary server, and the game itself next to them. One process holds as many rooms as it has the time for.
//   npm run rooms                     builds the game and serves it with rooms on http://localhost:8080
//   PORT, ROOMS (the most at once) and FILES (the folder with the game in it) can be set in the environment, and
//   SAVES, the folder where rooms are kept (out/saved-rooms; SAVES=off keeps none). With PROXY=1 the address of whoever is
//   calling is taken from X-Forwarded-For: only for a server that nobody can get to but through a proxy of your own.
// Told to stop, it writes its rooms down and stops at once. Whoever was in one finds it again when the server is back, with
// the match where it was, as long as src/sim and src/net are what they were. For a release that changes those, SIGUSR2 is
// the patient way (and the only one without SAVES): no more rooms, and it leaves when the last match is over, or after half
// an hour. A line of JSON is printed about every match that is played (tally.ts).
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { WHY, newCode, readCode, wish, type Rooms, type Settings } from '../net/talk';
import { VERSION } from '../net/version';
import { warm } from './game';
import { Keeper, barred, turnAway, type Socket } from './keeper';
import { Allowance, FINDING, OPENING, WRONG, addressOf } from './limits';
import { Lobby } from './lobby';
import { EMPTY, LONGEST, Room, type KeptRoom } from './room';
import { Shelf } from './shelf';
import type { Note } from './tally';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.gltf': 'model/gltf+json', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.txt': 'text/plain; charset=utf-8',
};
/** the path that was asked for, or nothing if it is not one */
const path = (req: http.IncomingMessage) => { try { return new URL(req.url ?? '/', 'http://x').pathname; } catch { return ''; } };
/** how long matches have to finish once the server has been told to stop */
const LAST_ORDERS = 30 * 60 * 1000;

export interface Options { port?: number; /** the most rooms at once */ most?: number; /** the game's files, if this serves them */ files?: string | null; /** where to keep rooms, if they are to outlast this program */ saves?: string | null; /** the address of whoever is calling is what a proxy says it is */ proxy?: boolean; /** is told how every match went */ noted?: (n: Note) => void; /** for checks (keeper.ts) */ speed?: number }

/** Start serving. For the checks it hands back its rooms, and a way to stop. */
export async function serve({ port = 8080, most = 40, files = null, saves = null, proxy = false, noted, speed = 1 }: Options = {}) {
  const rooms = new Map<string, Keeper>(), root = files && resolve(files), shelf = saves ? new Shelf(resolve(saves)) : null; let closing = false;
  const opened = new Allowance(OPENING), wrong = new Allowance(WRONG), found = new Allowance(FINDING), lobby = new Lobby();
  /** who is asking, as far as limits go */
  const from = (req: http.IncomingMessage) => addressOf((proxy && String(req.headers['x-forwarded-for'] ?? '').split(',').pop()!.trim()) || req.socket.remoteAddress || '');

  const keep = (code: string, kept: KeptRoom | null = null, show: Settings['mode'] | null = null) => {
    const k = new Keeper(new Room(code, Keeper.now(speed), Math.random, kept, noted, show), { vacant: v => lobby.tell(code, v, Date.now()), closed: () => { rooms.delete(code); shelf?.drop(code); if (closing && !rooms.size) stop(); }, save: shelf ? r => (closing && stopped ? shelf.last(r) : shelf.put(r)) : undefined }, speed);
    rooms.set(code, k); return k;
  };
  // rooms that were open when the server last stopped. One is opened again when somebody comes looking for it, and gone when
  // nobody has for as long as an empty room stays open
  const asleep = new Map<string, NodeJS.Timeout>();
  for (const { code, at } of shelf?.list() ?? []) asleep.set(code, setTimeout(() => { asleep.delete(code); shelf!.forget(code); }, Math.max(0, EMPTY / speed - (Date.now() - at))).unref());
  const wake = (code: string): Keeper | undefined => {
    const t = asleep.get(code); if (!t || closing) return undefined;
    clearTimeout(t); asleep.delete(code);
    const kept = shelf!.read(code); return kept ? keep(code, kept) : undefined;
  };

  const open = (show: Settings['mode'] | null = null): string | null => {
    if (closing || rooms.size + asleep.size >= most) return null;
    let code; do code = newCode(Math.random); while (rooms.has(code) || asleep.has(code));
    keep(code, null, show); return code;
  };
  /** Somebody only wants to play: the code of a room for them. Null: there is none and there is no room for one. False: they
   *  have asked for too much */
  const find = (body: string, who: string): string | null | false | undefined => {
    const w = wish(body), now = Date.now(); if (!w) return undefined;
    if (!found.may(who, now)) return false;
    found.use(who, now);
    const code = lobby.find(w, now); if (code) return code;
    if (!opened.may(who, now)) return false;
    const mode = w.mode ?? 'toyrun', fresh = open(mode); if (fresh) { opened.use(who, now); lobby.opened(fresh, mode, now); }
    return fresh;
  };
  const answer = (res: http.ServerResponse, code: string | null | false | undefined) => {
    if (code) res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ code }));
    else if (code === undefined) res.writeHead(400).end(); else res.writeHead(code === false ? 429 : 503, { 'retry-after': '60' }).end();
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
      const who = from(req), code = opened.may(who, Date.now()) && open();
      if (code) opened.use(who, Date.now());
      answer(res, code);
    } else if (pathname === '/play') {
      if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }).end(); return; }
      let body = ''; req.setEncoding('utf8');
      req.on('data', d => { body += d; if (body.length > LONGEST) { body = ''; req.destroy(); } }).on('end', () => answer(res, find(body, from(req)))).on('error', () => {});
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
      const code = readCode(said), who = from(req), s = ws as unknown as Socket, keeper = code ? rooms.get(code) ?? wake(code) : undefined;
      ws.on('error', () => {});
      // (something that cannot be a code is no guess, and is not counted as one)
      if (!code) turnAway(s, 'none');
      else if (!wrong.may(who, Date.now())) barred(s, keeper, who);
      else if (keeper) keeper.open(s, who);
      else { wrong.use(who, Date.now()); turnAway(s, 'none'); }
    });
  });

  let stopped = false;
  const stop = () => { if (stopped) return; stopped = closing = true; for (const k of [...rooms.values()]) if (shelf) k.putAway(); else k.room.close('restart', Keeper.now(speed)); rooms.clear(); for (const t of asleep.values()) clearTimeout(t); server.close(); server.closeIdleConnections(); sockets.close(); };
  const finish = () => { closing = true; for (const k of [...rooms.values()]) k.finish(); if (!rooms.size) stop(); else setTimeout(stop, LAST_ORDERS).unref(); };
  warm();
  await new Promise<void>((ok, no) => { server.once('error', no); server.listen(port, ok); });
  /** for checks: gone without a word, as if the machine had been switched off */
  const crash = () => { stopped = closing = true; for (const k of rooms.values()) k.drop(); rooms.clear(); for (const c of sockets.clients) c.terminate(); server.close(); server.closeAllConnections(); sockets.close(); };
  return { port: (server.address() as AddressInfo).port, rooms, stop, finish, crash };
}

if (process.argv.includes('--serve')) void (async () => {
  const { PORT, ROOMS, FILES, SAVES, PROXY, SPEED } = process.env, saves = SAVES === 'off' ? null : SAVES || 'out/saved-rooms';
  const s = await serve({ port: +(PORT || 8080), most: +(ROOMS || 40), files: FILES || 'dist', saves, proxy: PROXY === '1', noted: match => console.log(JSON.stringify({ match })), speed: +(SPEED || 1) });
  console.log(`Aisle Riot, with rooms, on http://localhost:${s.port}`);
  const patient = () => { console.log('no more rooms: leaving when the last match is over'); s.finish(); };
  for (const how of ['SIGINT', 'SIGTERM'] as const) process.once(how, () => { if (!saves) { patient(); return; } console.log(`stopping, with ${s.rooms.size} open ${s.rooms.size === 1 ? 'room' : 'rooms'} written down`); s.stop(); });
  if (process.platform !== 'win32') process.once('SIGUSR2', patient);
})();
