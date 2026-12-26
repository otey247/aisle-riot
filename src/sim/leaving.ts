// When a player's connection goes. The design document's rules for a Toy Run: they let go of the cart and stand there,
// fair game, for 20 seconds. Back in time, they are the same contestant with whatever they still have. Otherwise they
// leave the standings: the cart is anybody's, their boxes are on the floor and what they built is taken down.
// Last Shopper Standing gives them the same 20 seconds, and then they are out, exactly as if somebody had put them out.
//
// Between strangers (MatchOpts.cover) nobody's going is anybody else's loss: a bot carries on with their contestant, with
// all that they had, and somebody who comes late can have a contestant that a bot is playing.
//
// Connections come and go between steps, but a match only changes during one: each of these is noted, and happens in the
// order it was noted at the start of the next step.
import { T, TICK } from './defs';
import type { World } from './world';
import type { Shopper } from './state';
import { letGo } from './commands';
import { dropTell, initBot } from './bots';
import { cancelAct } from './interact';
import { clearMoves, exitRide, knockout, releaseHandle } from './shopper';
import { forget, putDownGold, spillGlow } from './segments';

export type Parting = 'drop' | 'back' | 'quit' | 'take';

const person = (w: World, id: number) => { const s = w.shoppers[id]; return !!s && !s.bot && w.mode !== 'practice'; };
const note = (w: World, id: number, how: Parting) => { if (person(w, id)) w.partings.push({ id, how }); };

/** The connection dropped: the clock starts. */
export const dropOut = (w: World, id: number) => note(w, id, 'drop');
/** The connection is back. (In time, or they are only watching: see `away` and `gone` on the shopper.) */
export const comeBack = (w: World, id: number) => note(w, id, 'back');
/** They chose to go: no clock. */
export const quit = (w: World, id: number) => note(w, id, 'quit');
/** Somebody has come in late, and has this contestant from the bot that is playing it, as it stands. False when there is no
 *  such contestant to be had. */
export function takeOver(w: World, id: number): boolean {
  const s = w.shoppers[id]; if (!s?.bot || !w.opts.cover || s.state === 'out' || w.ms.phase === 'ended') return false;
  w.partings.push({ id, how: 'take' }); return true;
}

/** Once a step, before anybody moves: who has gone, who is back, and the clock on everybody who is missing. */
export function stepLeaving(w: World, live: boolean) {
  for (const { id, how } of w.partings) {
    const s = w.shoppers[id];
    if (s.state === 'out' || w.ms.phase === 'ended') continue;
    if (how === 'take') { s.bot = false; s.brain = null; dropTell(s); letGo(s); s.cmd.target = null; s.protect = Math.max(s.protect, T.respawnProtect); continue; } // (they have to find their feet)
    if (how === 'quit' && w.opts.cover) { cover(w, s); continue; }
    if (how === 'back') { if (s.away > 0) { s.away = 0; w.emit('back', { b: id, x: s.x, y: s.y }); } }
    else {
      if (s.away <= 0) standDown(w, s);
      if (how === 'quit') s.away = TICK / 2; // (the clock only runs while the match does: before the horn, they go on the horn)
    }
  }
  w.partings.length = 0;
  if (!live) return;
  for (const s of w.shoppers) {
    if (s.away <= 0) continue;
    if (s.state === 'out') s.away = 0; // put out while they were missing
    else if ((s.away -= TICK) > 0) continue;
    else if (w.opts.cover) cover(w, s);
    else remove(w, s);
  }
}

/** A bot goes on from where they are. (Nobody need know) */
function cover(w: World, s: Shopper) { s.away = 0; s.bot = true; letGo(s); initBot(w, s); }

function standDown(w: World, s: Shopper) {
  s.away = T.disconnectGrace;
  handsOff(w, s);
  w.emit('away', { b: s.id, n: s.away, x: s.x, y: s.y });
}

/** Off the handle and out of the seat, arms empty, and whatever they were winding up is not thrown for them. */
function handsOff(w: World, s: Shopper) {
  letGo(s);
  cancelAct(w, s, 'release');
  clearMoves(s); s.preview = null;
  putDownGold(w, s);
  if (s.state === 'cart') releaseHandle(w, s, false); else if (s.state === 'ride') exitRide(w, s, false);
}

/** Out of the show for good. */
function remove(w: World, s: Shopper) {
  s.away = 0;
  handsOff(w, s);
  if (w.mode === 'lss') knockout(w, s, -1, 'left');
  else {
    if (s.glow > 0) spillGlow(w, s, -1);
    for (const id of s.tote.slice()) {
      const a = w.rng.range(0, 6.28), sp = w.rng.range(1.2, 3.2);
      w.toGround(w.items[id], s.x, s.y, s.z + 0.9, Math.cos(a) * sp, Math.sin(a) * sp, w.rng.range(2.5, 5));
    }
    w.dropGadget(s);
    // the cart keeps its load: whoever tags it gets the lot (a retag already under way goes on). A bin tips its boxes
    // out as it comes down
    if (s.cartId >= 0) { w.carts[s.cartId].owner = -1; s.cartId = -1; }
    for (const p of w.pieces) if (p.alive && p.owner === s.id) w.removePiece(p, 'dismantle');
    Object.assign(s, { state: 'out', outAt: w.tick, cause: 'left', prize: 0, z: w.groundAt(s.x, s.y, s.z, false), vx: 0, vy: 0, vz: 0, kx: 0, ky: 0, speed: 0, downT: 0, gunkT: 0, rattle: 0, darts: 0, flyT: 0, protect: 0 });
  }
  s.gone = true;
  forget(w, s);
  w.emit('left', { b: s.id, x: s.x, y: s.y });
}
