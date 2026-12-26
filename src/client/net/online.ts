// This page's end of a connection to a room (src/server/room.ts): what is said about the line-up goes back and forth in
// words, and when a match starts there is a session to play it with. Nothing is drawn here, and nothing is tried twice: a
// visit to a room, which outlasts a connection or two, is party.ts.
import { VERSION } from '../../net/version';
import { WHY, readCode, type Ask, type Look, type Report, type RoomView, type Rooms, type Say, type Settings, type Why, type Wish } from '../../net/talk';
import { WELCOME } from '../../net/frame';
import { RemoteSession } from './remote';

/** As much of a WebSocket as this needs. The checks have one that never leaves the page. */
export interface Socket {
  binaryType: string; /** more than 1: it is closing, or closed */ readonly readyState?: number; send(m: Uint8Array<ArrayBuffer> | string): void; close(): void;
  onopen: ((e: any) => void) | null; onmessage: ((e: any) => void) | null; onclose: ((e: any) => void) | null;
}

/** Who somebody would like to be. `token` is known to nobody else: with it they get their place back. */
export interface Me extends Look { token: string; seat: number }

export interface Listening {
  /** there is somebody at the other end: whatever they say next, it is not the line that is down */
  up?(): void;
  /** how things stand in the room, every time something in it changes */
  room?(v: RoomView): void;
  /** A match has started, or there is one on, or it is the same one again after the line was down: play this, in place of
   *  any there was before. */
  match(s: RemoteSession): void;
  /** Nobody has touched the controls here for a while, and a bot takes over in this many seconds. 0: never mind */
  idle?(secs: number): void;
  /** the connection is over, and why, as far as anybody knows */
  over?(why: Why | 'lost' | 'left', say: string): void;
}

const LOST = 'The connection to the room was lost.';

export class Online {
  /** how things stood when last heard */
  view: RoomView | null = null;
  /** the match that is on, or the last one that was */
  session: RemoteSession | null = null;
  /** how long a message takes to get there and back, milliseconds, as the room has measured it (0: not yet), and when
   *  anything was last heard from it, by the page's clock */
  trip = 0; heard = performance.now();
  private inbox: Uint8Array[] = []; private done = false;

  constructor(private readonly socket: Socket, me: Me, private readonly on: Listening) {
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => { this.on.up?.(); this.ask({ t: 'join', v: VERSION, token: me.token, seat: me.seat, outfit: me.outfit, decal: me.decal }); };
    socket.onmessage = e => { this.heard = performance.now(); typeof e.data === 'string' ? this.told(JSON.parse(e.data) as Say) : this.took(new Uint8Array(e.data)); };
    socket.onclose = () => this.over('lost', LOST);
  }

  /** the contestant this player will be, or -1 */
  get seat() { return this.view?.people.find(p => p.id === this.view!.you)?.seat ?? -1; }
  get host() { return !!this.view && this.view.host === this.view.you; }

  sit(seat: number) { this.ask({ t: 'seat', seat }); }
  wear(l: Look) { this.ask({ t: 'look', ...l }); }
  ready(on: boolean) { this.ask({ t: 'ready', on }); }
  set(s: Settings) { this.ask({ t: 'settings', ...s }); }
  /** (the host's) again: on the same floor as the last one */
  start(again = false) { this.ask({ t: 'start', again }); }
  /** how the match went on this page */
  report(r: Report) { this.ask({ t: 'report', ...r }); }
  leave() { this.ask({ t: 'leave' }); this.over('left', ''); this.socket.close(); }
  /** Let go of the line without a word: the place is kept, and there is another connection to come (or nothing to say). */
  drop() { this.done = true; this.socket.close(); }

  private get open() { return !this.done && !(this.socket.readyState! > 1); }
  private ask(a: Ask) { if (this.open) this.socket.send(JSON.stringify(a)); }
  private over(why: Why | 'lost' | 'left', say: string) { if (this.done) return; this.done = true; this.on.over?.(why, say); }

  private told(m: Say) {
    // (answered here and now, and not by the frame: a page that nobody is looking at draws none)
    if (m.t === 'ping') { this.trip = m.trip; this.ask({ t: 'pong', n: m.n }); }
    else if (m.t === 'bye') this.over(m.why, m.say ?? WHY[m.why] ?? LOST);
    else if (m.t === 'idle') this.on.idle?.(m.secs);
    else if (m.t === 'room') { this.view = m; this.on.room?.(m); }
  }

  private took(m: Uint8Array) {
    if ((m[0] & 3) !== WELCOME) { this.inbox.push(m); return; }
    // a match, from here on. What is still to be read of the one before stays with the session that was playing it
    const inbox: Uint8Array[] = this.inbox = [], current = () => this.inbox === inbox && this.open;
    this.on.match(this.session = new RemoteSession({
      send: x => { if (current()) this.socket.send(x as Uint8Array<ArrayBuffer>); },
      receive: () => inbox.splice(0),
      broken: () => { if (current()) { this.over('lost', LOST); this.socket.close(); } },
    }, m));
  }
}

/** Which build of the match the rooms at `at` play, or null when there are none there: the game can be served by anything
 *  that serves files, and then it is played alone. */
export async function roomsAt(at = ''): Promise<string | null> {
  if (!/^https?:$/.test(location.protocol)) return null;
  try { const r = await fetch(`${at}/rooms`); if (r.status !== 200) return null; const a = (await r.json()) as Rooms; return a.rooms === true ? a.v : null; } catch { return null; }
}
/** Open a room on the server at `at` ('' for the one this page came from). Its code, or why there is none: the server has
 *  no more to give, or has given this address enough of them for now. */
export async function openRoom(at = ''): Promise<{ code: string } | 'none' | 'enough'> {
  try { const r = await fetch(`${at}/rooms`, { method: 'POST' }); return r.status === 429 ? 'enough' : r.ok ? ((await r.json()) as { code: string }) : 'none'; } catch { return 'none'; }
}
/** Find a match between strangers: the code of the room it is in, or why there is none. */
export async function findMatch(w: Wish, at = ''): Promise<{ code: string } | 'none' | 'enough'> {
  try { const r = await fetch(`${at}/play`, { method: 'POST', body: JSON.stringify(w) }); return r.status === 429 ? 'enough' : r.ok ? ((await r.json()) as { code: string }) : 'none'; } catch { return 'none'; }
}
/** Go into a room. The code may be typed any old way; one that cannot be a code is refused by the server like any other. */
export function enterRoom(code: string, me: Me, on: Listening, at = ''): Online {
  const url = new URL(`${at}/rooms/${encodeURIComponent(readCode(code) ?? code)}`, location.href); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return new Online(new WebSocket(url) as Socket, me, on);
}
/** Something only this player knows. */
export const newToken = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
