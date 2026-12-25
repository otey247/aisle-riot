// Rooms on Cloudflare: one Durable Object to a room, found by its code. The game's files are served without coming through
// here (wrangler.jsonc). There is nothing to pay for a room while nobody is in it: it leaves the memory, and all that is
// kept is that it is open and what its host had set.
import { newCode, readCode, WHY, type Rooms, type Settings } from '../net/talk';
import { VERSION } from '../net/version';
import { warm } from './game';
import { Keeper, type Socket } from './keeper';
import { EMPTY, Room } from './room';

// (what is used of Cloudflare's own types)
interface Storage { get<V>(key: string): Promise<V | undefined>; put(key: string, v: unknown): Promise<void>; deleteAll(): Promise<void>; setAlarm(at: number): Promise<void> }
interface State { storage: Storage; blockConcurrencyWhile<V>(f: () => Promise<V>): Promise<V> }
interface Env { ROOM: { idFromName(name: string): unknown; get(id: unknown): { fetch(r: Request | string, init?: RequestInit): Promise<Response> } }; /** for checks only (keeper.ts) */ SPEED?: string }
type ServerSocket = Socket & { binaryType: string; accept(): void };
declare const WebSocketPair: new () => { 0: unknown; 1: ServerSocket };

/** what is kept of a room */
interface Kept { code: string; settings: Settings | null }

export class RoomObject {
  private keeper: Keeper | null = null; private kept: Kept | undefined; private readonly speed: number;
  constructor(private readonly state: State, env: Env) {
    this.speed = +(env.SPEED ?? 1) || 1;
    void state.blockConcurrencyWhile(async () => { this.kept = await state.storage.get<Kept>('room'); });
  }

  async fetch(req: Request): Promise<Response> {
    if (req.method === 'POST') {
      // somebody would like to open a room, and this is the code they drew
      if (this.kept) return new Response(null, { status: 409 });
      this.kept = { code: new URL(req.url).pathname.slice(1), settings: null };
      await this.state.storage.put('room', this.kept); await this.state.storage.setAlarm(Date.now() + EMPTY);
      warm();
      return new Response(null, { status: 201 });
    }
    const { 0: theirs, 1: ours } = new WebSocketPair();
    ours.binaryType = 'arraybuffer'; ours.accept();
    if (this.kept) (this.keeper ??= this.open(this.kept)).open(ours);
    else { ours.send(JSON.stringify({ t: 'bye', why: 'none', say: WHY.none })); ours.close(1000); }
    return new Response(null, { status: 101, webSocket: theirs } as ResponseInit);
  }

  private open(kept: Kept) {
    const room = new Room(kept.code, Keeper.now(this.speed), Math.random, kept.settings ?? undefined);
    // nobody left: a timer would keep the object in the memory, and on the bill, so an alarm is set instead
    const quiet = (closes: number) => { kept.settings = room.settings; void this.state.storage.put('room', kept); void this.state.storage.setAlarm(closes); return true; };
    return new Keeper(room, { quiet, closed: () => { this.keeper = null; this.kept = undefined; void this.state.storage.deleteAll(); } }, this.speed);
  }

  /** The room has been empty for as long as it stays open, unless somebody has been back since. */
  async alarm() {
    if (this.keeper && !this.keeper.room.empty) return;
    this.keeper = null; this.kept = undefined; await this.state.storage.deleteAll();
  }
}

const room = (env: Env, code: string) => env.ROOM.get(env.ROOM.idFromName(code));

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname === '/rooms') {
      // (a page asks whether there are rooms to be had where it came from)
      if (req.method === 'GET') return Response.json({ rooms: true, v: VERSION } satisfies Rooms, { headers: { 'cache-control': 'no-store' } });
      if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'GET, POST' } });
      // (four million codes: the first one drawn is nearly always free)
      for (let i = 0; i < 8; i++) {
        const code = newCode(Math.random);
        if ((await room(env, code).fetch(`https://room/${code}`, { method: 'POST' })).status === 201) return Response.json({ code }, { status: 201 });
      }
      return new Response(null, { status: 503, headers: { 'retry-after': '60' } });
    }
    const said = /^\/rooms\/([^/]+)$/.exec(pathname)?.[1];
    if (said === undefined) return new Response(null, { status: 404 });
    if (req.headers.get('upgrade') !== 'websocket') return new Response(null, { status: 426, headers: { upgrade: 'websocket' } });
    // (something that cannot be a code goes to a room that nobody can have opened, which says that there is none)
    return room(env, readCode(said) ?? 'none').fetch(req);
  },
};
