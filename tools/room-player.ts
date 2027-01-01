// A scripted player in a room: a page without a picture. It goes through the game's own end of the connection
// (src/client/net/online.ts), sees only what it has been sent, and is played by a bot's brain that looks at that and
// writes a command, as somebody at the controls would. Used by room-check.ts, on lines that never leave the program, and
// by room-live.ts, on real ones.
import { TICK } from '../src/sim/defs';
import { botThink, initBot } from '../src/sim/bots';
import { CART_DRIVER } from '../src/sim/cart';
import { emptyCmd, type Cmd } from '../src/sim/state';
import type { World } from '../src/sim/world';
import { newToken, Online, type Listening, type Me, type Socket } from '../src/client/net/online';
import type { RemoteSession } from '../src/client/net/remote';
import { PLAIN, outcome, type RoomView } from '../src/net/talk';

export const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export class Player {
  /** their contestant is ahead of the news, as in a browser. (A browser has one of them. A process full of players would do
   *  little else, so in the checks only some are) */
  leads = false;
  online!: Online; session: RemoteSession | null = null; view: RoomView | null = null;
  /** matches begun, how the last one ended on this screen, and why the connection did */
  matches = 0; over: string = ''; /** matches it was given before it had been told that one was on */ early = 0; heard = 0;
  /** nobody is looking at the page: it draws nothing, and only the connection is alive */
  hidden = false; idle = false; /** is told of every step that is shown */ watch?: () => void;
  readonly me: Me; private lag = 0; private asked = 0; private readonly hands = new Hands(); private readonly cmd = emptyCmd();
  constructor(seat: number, private readonly rnd: () => number, token = newToken()) { this.me = { token, seat, ...PLAIN, outfit: 'outfit-floor', decal: 'decal-plain' }; }

  come(socket: Socket, open = true): this {
    this.over = ''; this.view = null;
    const on: Listening = {
      room: v => { this.view = v; this.heard++; },
      match: s => { if (!this.leads) s.ahead = null; this.session = s; this.matches++; if (!this.online.view?.playing) this.early++; this.hands.take(s.w, s.me); },
      over: why => { this.over = why; },
      // (asked whether they are there, they put a guard up for a moment: some of them stand in a doorway for the better part of a minute)
      idle: secs => { this.asked = secs > 0 ? 0.3 : 0; },
    };
    this.online = new Online(socket, this.me, on);
    if (open) socket.onopen?.(null);
    return this;
  }
  get w(): World { return this.session!.w; }
  get seat() { return this.online.seat; }
  /** how the match came out, by this screen */
  get result() { return this.session && this.w.ms.phase === 'ended' ? JSON.stringify(outcome(this.w)) : ''; }

  /** `dt` seconds have gone by. Frames are as uneven as they are on a phone. */
  tick(dt: number) {
    this.lag += dt; if (this.hidden || !this.session || this.rnd() < 0.3) return;
    const s = this.session, me = s.w.shoppers[s.me], out = !me || me.state === 'out', d = Math.min(0.1, this.lag); this.lag = 0;
    s.follow(out ? s.w.shoppers.find(o => o.state !== 'out')?.id ?? 0 : s.me);
    const c = out || this.idle ? null : this.hands.think(s.w, me.id);
    if (c) { Object.assign(this.cmd, c); if (this.asked > 0) { this.asked -= d; this.cmd.brace = true; } for (const a of c.actions) s.choose(a); }
    s.advance(d, c ? this.cmd : null, { after: this.watch }, 5);
  }
}

/** A bot's brain at a player's controls: it looks at the match on their screen, and writes a command. */
export class Hands {
  private yaw = 0; private press = 0;
  /** somebody new is to be played */
  take(w: World, id: number) { const m = w.shoppers[id]; if (m) { m.bot = true; initBot(w, m); m.bot = false; } }
  think(w: World, id: number): Cmd | null {
    const s = w.shoppers[id]; if (w.ms.phase === 'ended') return null;
    // A bot does a few things with its own hands: it takes hold of its cart, and lets go of it. This is only a picture of
    // the match, so whatever it did is put back, and the button that does the same is pressed instead
    const cart = w.carts[s.cartId], thief = cart && w.shoppers[cart.thief], was = [s, cart, thief].map(o => o && { ...o }), said = w.events.length, bots = w.shoppers.map(o => o.bot);
    for (const o of w.shoppers) o.bot = true; // (nobody needs warning of a punch, as a person would from a bot)
    s.cmd = emptyCmd(); s.cmd.aimYaw = this.yaw; botThink(w, s); const c = s.cmd, now = s.state; this.yaw = c.aimYaw;
    [s, cart, thief].forEach((o, i) => { if (o) Object.assign(o, was[i]); }); w.events.length = said; w.shoppers.forEach((o, i) => { o.bot = bots[i]; });
    if (now === 'cart' && s.state === 'foot') {
      const x = cart.x + Math.cos(cart.yaw) * CART_DRIVER, y = cart.y + Math.sin(cart.yaw) * CART_DRIVER;
      this.press += TICK; c.interact = this.press % 0.25 < 0.12; c.aimX = x; c.aimY = y; c.aimYaw = Math.atan2(y - s.y, x - s.x);
    }
    if (now === 'foot' && s.state === 'cart') c.release = true;
    // a bot has only to name what it reaches for. A player has to look at it
    const t = c.target, o = !t ? null : t.kind === 'bay' ? w.map.bays[t.id] : t.kind === 'item' ? w.items[t.id] : t.kind === 'drop' ? w.drops.find(d => d.id === t.id) : t.kind === 'side' ? w.carts[t.id] : t.kind === 'piece' || t.kind === 'bin' ? w.pieces[t.id] : t.kind === 'ride' ? w.rides[t.id] : null;
    if (o) { c.aimX = o.x; c.aimY = o.y; c.aimYaw = Math.atan2(o.y - s.y, o.x - s.x); }
    return c;
  }
}
export const STEP = TICK;
