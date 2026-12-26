// Rooms on Cloudflare: one Durable Object to a room, found by its code. The game's files are served without coming through
// here (wrangler.jsonc). There is nothing to pay for a room while nobody is in it: it leaves the memory, and what has been
// written down is all there is of it until somebody comes back. The same goes for one whose machine is taken away in the
// middle of a match.
import { newCode, readCode, WHY, type Rooms } from '../net/talk';
import { VERSION } from '../net/version';
import { warm } from './game';
import { Keeper, type Socket } from './keeper';
import { OPENING, WRONG, addressOf, left, less, type Left } from './limits';
import { EMPTY, Room, type KeptRoom } from './room';

// (what is used of Cloudflare's own types)
interface Storage { get<V>(key: string): Promise<V | undefined>; put(key: string, v: unknown, how?: { allowUnconfirmed?: boolean }): Promise<void>; deleteAll(): Promise<void>; setAlarm(at: number): Promise<void> }
interface State { storage: Storage; blockConcurrencyWhile<V>(f: () => Promise<V>): Promise<V> }
interface Space { idFromName(name: string): unknown; get(id: unknown): { fetch(r: Request | string, init?: RequestInit): Promise<Response> } }
interface Env { ROOM: Space; DOOR: Space; /** for checks only (keeper.ts) */ SPEED?: string }
type ServerSocket = Socket & { binaryType: string; accept(): void };
declare const WebSocketPair: new () => { 0: unknown; 1: ServerSocket };

/** what the program tells a room about whoever is calling: where from, and that they have tried too many codes */
const FROM = 'x-riot-from', BARRED = 'x-riot-barred';

/** a room as it was last written down, and until when it stays open if nobody comes back to it */
interface Kept { room: KeptRoom; till: number }

export class RoomObject {
  private keeper: Keeper | null = null; private kept: Kept | undefined; private readonly speed: number;
  constructor(private readonly state: State, private readonly env: Env) {
    this.speed = +(env.SPEED ?? 1) || 1;
    void state.blockConcurrencyWhile(async () => { this.kept = await state.storage.get<Kept>('room'); });
  }
  private get till() { return Date.now() + EMPTY / this.speed; }

  async fetch(req: Request): Promise<Response> {
    if (req.method === 'POST') {
      // somebody would like to open a room, and this is the code they drew
      if (this.kept) return new Response(null, { status: 409 });
      this.kept = { room: new Room(new URL(req.url).pathname.slice(1), 0, Math.random).keep(), till: this.till };
      await this.state.storage.put('room', this.kept); await this.state.storage.setAlarm(this.kept.till);
      warm();
      return new Response(null, { status: 201 });
    }
    const { 0: theirs, 1: ours } = new WebSocketPair(), barred = req.headers.get(BARRED) !== null, from = req.headers.get(FROM);
    ours.binaryType = 'arraybuffer'; ours.accept();
    if (this.kept) (this.keeper ??= this.open(this.kept.room)).open(ours, barred);
    else {
      // (whoever has tried too many hears the same whether there is such a room or not, and at the same moment)
      const bye = (why: 'none' | 'tries') => { try { ours.send(JSON.stringify({ t: 'bye', why, say: WHY[why] })); ours.close(1000); } catch { /* they have gone */ } };
      if (barred) { let said = false; ours.addEventListener('message', () => { if (!said) bye('tries'); said = true; }); }
      else { if (from) await doorOf(this.env, from).fetch('https://door/wrong', { method: 'POST' }); bye('none'); }
    }
    return new Response(null, { status: 101, webSocket: theirs } as ResponseInit);
  }

  private open(kept: KeptRoom) {
    const room = new Room(kept.code, Keeper.now(this.speed), Math.random, kept, match => console.log(JSON.stringify({ match })));
    return new Keeper(room, {
      // (what is on its way to the players need not wait until this is safely written, as it would without being asked)
      save: k => { this.kept = { room: k, till: this.till }; void this.state.storage.put('room', this.kept, { allowUnconfirmed: true }); },
      // nobody left: a timer would keep the object in the memory, and on the bill, so an alarm is set instead
      quiet: closes => { void this.state.storage.setAlarm(closes); return true; },
      closed: () => { this.keeper = null; this.kept = undefined; void this.state.storage.deleteAll(); },
    }, this.speed);
  }

  /** The room has been empty for as long as it stays open, unless somebody has been back since. */
  async alarm() {
    // (there is always one to come, so that a room whose machine went in the middle of a match is not kept for ever)
    const till = this.keeper && !this.keeper.room.empty ? this.till : this.kept?.till ?? 0;
    if (till > Date.now() + 1000) { await this.state.storage.setAlarm(till); return; }
    this.keeper = null; this.kept = undefined; await this.state.storage.deleteAll();
  }
}

/** What one address may still ask for (limits.ts): one object to an address, wherever they call from. */
export class DoorObject {
  private left: Record<string, Left> = {};
  constructor(private readonly state: State) { void state.blockConcurrencyWhile(async () => { this.left = await state.storage.get<Record<string, Left>>('left') ?? {}; }); }
  /** GET: is there any left? POST: one less. */
  async fetch(r: Request): Promise<Response> {
    const what = new URL(r.url).pathname.slice(1), l = what === 'open' ? OPENING : WRONG, now = Date.now();
    const may = left(l, this.left[what], now) >= 1;
    if (r.method === 'POST') { this.left[what] = less(l, this.left[what], now); await this.state.storage.put('left', this.left); await this.state.storage.setAlarm(now + l.most * l.every); }
    return new Response(null, { status: may ? 204 : 429 });
  }
  /** they have had time to be allowed everything again */
  async alarm() { this.left = {}; await this.state.storage.deleteAll(); }
}

const room = (env: Env, code: string) => env.ROOM.get(env.ROOM.idFromName(code)), doorOf = (env: Env, from: string) => env.DOOR.get(env.DOOR.idFromName(from));

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url), from = addressOf(req.headers.get('cf-connecting-ip') ?? '');
    if (pathname === '/rooms') {
      // (a page asks whether there are rooms to be had where it came from)
      if (req.method === 'GET') return Response.json({ rooms: true, v: VERSION } satisfies Rooms, { headers: { 'cache-control': 'no-store' } });
      if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'GET, POST' } });
      if ((await doorOf(env, from).fetch('https://door/open')).status === 429) return new Response(null, { status: 429, headers: { 'retry-after': '60' } });
      // (four million codes: the first one drawn is nearly always free)
      for (let i = 0; i < 8; i++) {
        const code = newCode(Math.random);
        if ((await room(env, code).fetch(`https://room/${code}`, { method: 'POST' })).status !== 201) continue;
        await doorOf(env, from).fetch('https://door/open', { method: 'POST' });
        return Response.json({ code }, { status: 201 });
      }
      return new Response(null, { status: 503, headers: { 'retry-after': '60' } });
    }
    const said = /^\/rooms\/([^/]+)$/.exec(pathname)?.[1];
    if (said === undefined) return new Response(null, { status: 404 });
    if (req.headers.get('upgrade') !== 'websocket') return new Response(null, { status: 426, headers: { upgrade: 'websocket' } });
    const code = readCode(said), headers = new Headers(req.headers); headers.set(FROM, from); headers.delete(BARRED);
    if (code && (await doorOf(env, from).fetch('https://door/wrong')).status === 429) headers.set(BARRED, '1');
    // (something that cannot be a code goes to a room that nobody can have opened, which says that there is none. It is no
    // guess, and is not counted as one)
    if (!code) headers.delete(FROM);
    return room(env, code ?? 'none').fetch(new Request(req, { headers }));
  },
};
