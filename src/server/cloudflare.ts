// Rooms on Cloudflare: one Durable Object to a room, found by its code. The game's files are served without coming through
// here (wrangler.jsonc). There is nothing to pay for a room while nobody is in it: it leaves the memory, and what has been
// written down is all there is of it until somebody comes back. The same goes for one whose machine is taken away in the
// middle of a match.
//
// A match between strangers is found in the lobby of the part of the world that somebody calls from: one more object to
// each of those, which is told by its rooms how many more they can take. Rooms run near whoever opened them.
import { newCode, readCode, wish, type Rooms, type Settings, type Wish } from '../net/talk';
import { VERSION } from '../net/version';
import { warm } from './game';
import { Keeper, barred, turnAway, type Socket } from './keeper';
import { FINDING, OPENING, WRONG, addressOf, left, less, type Left } from './limits';
import { Lobby, regionOf, type Vacancy } from './lobby';
import { EMPTY, EMPTY_ANYBODY, LONGEST, Room, type KeptRoom } from './room';

// (what is used of Cloudflare's own types)
interface Storage { get<V>(key: string): Promise<V | undefined>; put(key: string, v: unknown, how?: { allowUnconfirmed?: boolean }): Promise<void>; deleteAll(): Promise<void>; setAlarm(at: number): Promise<void> }
interface State { storage: Storage; blockConcurrencyWhile<V>(f: () => Promise<V>): Promise<V> }
interface Space { idFromName(name: string): unknown; get(id: unknown, how?: { locationHint?: string }): { fetch(r: Request | string, init?: RequestInit): Promise<Response> } }
interface Env { ROOM: Space; DOOR: Space; LOBBY: Space; /** for checks only (keeper.ts) */ SPEED?: string }
type ServerSocket = Socket & { binaryType: string; accept(): void };
declare const WebSocketPair: new () => { 0: unknown; 1: ServerSocket };

/** what the program tells a room about whoever is calling: where from, and that they have tried too many codes */
const FROM = 'x-riot-from', BARRED = 'x-riot-barred';

/** a room as it was last written down, and until when it stays open if nobody comes back to it */
interface Kept { room: KeptRoom; till: number; /** which lobby it belongs to, if it is for anybody */ region?: string }

export class RoomObject {
  private keeper: Keeper | null = null; private kept: Kept | undefined; private readonly speed: number;
  constructor(private readonly state: State, private readonly env: Env) {
    this.speed = +(env.SPEED ?? 1) || 1;
    void state.blockConcurrencyWhile(async () => { this.kept = await state.storage.get<Kept>('room'); });
  }
  private till(room: KeptRoom) { return Date.now() + (room.anybody && !room.people.length ? EMPTY_ANYBODY : EMPTY) / this.speed; }

  async fetch(req: Request): Promise<Response> {
    if (req.method === 'POST') {
      // somebody would like to open a room, and this is the code they drew
      if (this.kept) return new Response(null, { status: 409 });
      const url = new URL(req.url), show = url.searchParams.get('show') as Settings['mode'] | null, room = new Room(url.pathname.slice(1), 0, Math.random, null, undefined, show).keep();
      this.kept = { room, till: this.till(room), region: url.searchParams.get('region') ?? undefined };
      await this.state.storage.put('room', this.kept); await this.state.storage.setAlarm(this.kept.till);
      warm();
      return new Response(null, { status: 201 });
    }
    const { 0: theirs, 1: ours } = new WebSocketPair(), from = req.headers.get(FROM);
    ours.binaryType = 'arraybuffer'; ours.accept();
    const keeper = this.kept && (this.keeper ??= this.open(this.kept));
    if (req.headers.get(BARRED) !== null) barred(ours, keeper, from ?? '');
    else if (keeper) keeper.open(ours, from ?? '');
    else { if (from) await doorOf(this.env, from).fetch('https://door/wrong', { method: 'POST' }); turnAway(ours, 'none'); }
    return new Response(null, { status: 101, webSocket: theirs } as ResponseInit);
  }

  private open({ room: kept, region }: Kept) {
    const room = new Room(kept.code, Keeper.now(this.speed), Math.random, kept, match => console.log(JSON.stringify({ match })));
    return new Keeper(room, {
      // (what is on its way to the players need not wait until this is safely written, as it would without being asked)
      save: k => { this.kept = { room: k, till: this.till(k), region }; void this.state.storage.put('room', this.kept, { allowUnconfirmed: true }); },
      // nobody left: a timer would keep the object in the memory, and on the bill, so an alarm is set instead
      quiet: closes => { void this.state.storage.setAlarm(closes); return true; },
      // (a lobby that cannot be told is told again soon enough)
      vacant: v => { if (region) void lobby(this.env, region).fetch(`https://lobby/${kept.code}`, { method: 'PUT', body: JSON.stringify(v) }).catch(() => {}); },
      closed: () => { this.keeper = null; this.kept = undefined; void this.state.storage.deleteAll(); },
    }, this.speed);
  }

  /** The room has been empty for as long as it stays open, unless somebody has been back since. */
  async alarm() {
    // (there is always one to come, so that a room whose machine went in the middle of a match is not kept for ever)
    const till = this.keeper && !this.keeper.room.empty ? this.till(this.kept!.room) : this.kept?.till ?? 0;
    if (till > Date.now() + 1000) { await this.state.storage.setAlarm(till); return; }
    this.keeper = null; this.kept = undefined; await this.state.storage.deleteAll();
  }
}

/** Which rooms in one part of the world have places for whoever comes along (lobby.ts). */
export class LobbyObject {
  private lobby = new Lobby();
  constructor(private readonly state: State, private readonly env: Env) { void state.blockConcurrencyWhile(async () => { this.lobby = new Lobby(await state.storage.get('rooms')); }); }
  /** PUT /CODE: a room says how it is. POST /region?hint=...: somebody would like to play. (They may open one: x-riot-may) */
  async fetch(req: Request): Promise<Response> {
    const { pathname, searchParams } = new URL(req.url), name = pathname.slice(1), now = Date.now();
    if (req.method === 'PUT') { this.lobby.tell(name, await req.json() as Vacancy | null, now); this.write(); return new Response(null, { status: 204 }); }
    const w = await req.json() as Wish, code = this.lobby.find(w, now);
    if (code) { this.write(); return Response.json({ code }); }
    if (!searchParams.has('may')) return new Response(null, { status: 429 });
    const mode = w.mode ?? 'toyrun', fresh = await openRoom(this.env, `?show=${mode}&region=${name}`, searchParams.get('hint') ?? undefined);
    if (!fresh) return new Response(null, { status: 503 });
    this.lobby.opened(fresh, mode, Date.now()); this.write(); return Response.json({ code: fresh }, { status: 201 });
  }
  private write() { void this.state.storage.put('rooms', this.lobby.keep(), { allowUnconfirmed: true }); }
}

/** What one address may still ask for (limits.ts): one object to an address, wherever they call from. */
export class DoorObject {
  private left: Record<string, Left> = {};
  constructor(private readonly state: State) { void state.blockConcurrencyWhile(async () => { this.left = await state.storage.get<Record<string, Left>>('left') ?? {}; }); }
  /** GET: is there any left? POST: one less. */
  async fetch(r: Request): Promise<Response> {
    const what = new URL(r.url).pathname.slice(1), l = what === 'open' ? OPENING : what === 'play' ? FINDING : WRONG, now = Date.now();
    const may = left(l, this.left[what], now) >= 1;
    if (r.method === 'POST') { this.left[what] = less(l, this.left[what], now); await this.state.storage.put('left', this.left); await this.state.storage.setAlarm(now + l.most * l.every); }
    return new Response(null, { status: may ? 204 : 429 });
  }
  /** they have had time to be allowed everything again */
  async alarm() { this.left = {}; await this.state.storage.deleteAll(); }
}

const room = (env: Env, code: string, locationHint?: string) => env.ROOM.get(env.ROOM.idFromName(code), locationHint ? { locationHint } : undefined), lobby = (env: Env, region: string, locationHint?: string) => env.LOBBY.get(env.LOBBY.idFromName(region), locationHint ? { locationHint } : undefined), doorOf = (env: Env, from: string) => env.DOOR.get(env.DOOR.idFromName(from));

/** Open a room, with a code that nobody has. (Four million codes: the first one drawn is nearly always free) */
async function openRoom(env: Env, how = '', near?: string): Promise<string | null> {
  for (let i = 0; i < 8; i++) { const code = newCode(Math.random); if ((await room(env, code, near).fetch(`https://room/${code}${how}`, { method: 'POST' })).status === 201) return code; }
  return null;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url), from = addressOf(req.headers.get('cf-connecting-ip') ?? '');
    if (pathname === '/rooms') {
      // (a page asks whether there are rooms to be had where it came from)
      if (req.method === 'GET') return Response.json({ rooms: true, v: VERSION } satisfies Rooms, { headers: { 'cache-control': 'no-store' } });
      if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'GET, POST' } });
      if ((await doorOf(env, from).fetch('https://door/open')).status === 429) return new Response(null, { status: 429, headers: { 'retry-after': '60' } });
      const code = await openRoom(env); if (!code) return new Response(null, { status: 503, headers: { 'retry-after': '60' } });
      await doorOf(env, from).fetch('https://door/open', { method: 'POST' });
      return Response.json({ code }, { status: 201 });
    }
    if (pathname === '/play') {
      if (req.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
      const body = await req.text(), w = body.length <= LONGEST ? wish(body) : null, door = doorOf(env, from); if (!w) return new Response(null, { status: 400 });
      if ((await door.fetch('https://door/play', { method: 'POST' })).status === 429) return new Response(null, { status: 429, headers: { 'retry-after': '60' } });
      const { continent, longitude } = (req as { cf?: { continent?: string; longitude?: string } }).cf ?? {}, { region, hint } = regionOf(continent, longitude);
      const may = (await door.fetch('https://door/open')).status !== 429, r = await lobby(env, region, hint).fetch(`https://lobby/${region}?hint=${hint}${may ? '&may' : ''}`, { method: 'POST', body: JSON.stringify(w) });
      if (r.status === 201) await door.fetch('https://door/open', { method: 'POST' });
      return r.ok ? Response.json(await r.json(), { status: 201 }) : new Response(null, { status: r.status, headers: { 'retry-after': '60' } });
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
