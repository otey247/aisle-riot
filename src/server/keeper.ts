// Keeps a room going: opens its door to WebSockets, and calls it when it has asked to be called. The same for every kind
// of server (node.ts, cloudflare.ts), which only have to find the right room and hand over the socket.
import { Room, type Caller } from './room';

/** As much of a WebSocket as a server's end needs, whoever made it. Its messages have to come as ArrayBuffers. */
export interface Socket {
  send(m: Uint8Array | string): void; close(code?: number, reason?: string): void;
  addEventListener(type: 'message' | 'close' | 'error', f: (e: any) => void): void;
}

export class Keeper {
  private timer: ReturnType<typeof setTimeout> | undefined; private asleep = false; private over = false;
  /** `quiet`: the room has nobody in it, and will not need calling before `closes`. True: the server will see to that by
   *  itself, and nothing is to be left ticking. `closed`: there is no such room any more. `speed` is for checks: a match
   *  that plays this many times as fast as life. */
  constructor(readonly room: Room, private readonly on: { quiet?(closes: number): boolean; closed?(): void } = {}, private readonly speed = 1) { this.call(); }
  static now(speed = 1) { return Date.now() * speed; }
  private now() { return Keeper.now(this.speed); }

  open(s: Socket) {
    const c: Caller = this.room.enter({ send: m => s.send(m), close: () => { try { s.close(1000); } catch { /* it is closed */ } } }, this.now());
    this.asleep = false;
    // (words may change what is due next: a match starts. Commands wait for the step they are for)
    s.addEventListener('message', e => { this.safely(() => this.room.hear(c, typeof e.data === 'string' ? e.data : new Uint8Array(e.data), this.now())); if (typeof e.data === 'string') this.call(); });
    const gone = () => { this.safely(() => this.room.gone(c, this.now())); this.call(); };
    s.addEventListener('close', gone); s.addEventListener('error', gone);
    this.call();
  }

  /** Let the room do what is due, and see when it wants to be called again. */
  readonly call = () => {
    clearTimeout(this.timer);
    const next = this.room.closed ? null : this.safely(() => this.room.run(this.now())) ?? null;
    if (this.over) return;
    if (this.room.closed) { this.over = true; this.on.closed?.(); return; }
    if (next === null) return;
    if (this.room.empty) { if (this.asleep) return; if (this.on.quiet?.(next / this.speed)) { this.asleep = true; return; } }
    this.timer = setTimeout(this.call, Math.max(0, (next - this.now()) / this.speed));
  };
  /** Whatever goes wrong in a room is the end of that room, and of no other on the same server. */
  private safely<V>(f: () => V): V | undefined {
    try { return f(); } catch (e) { console.error(`room ${this.room.code}:`, e); this.room.close('broken', this.now()); return undefined; }
  }
  /** The server wants to stop: everybody out, but for a room with a match on, which is seen to its end first. */
  finish() { this.room.closing = true; this.call(); }
}
