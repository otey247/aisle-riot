// Tiered impacts. Every hit the simulation reports is sorted into one of four tiers (light, medium, heavy,
// knockout) and each tier carries one tuned set of responses: hit-stop, camera trauma, a directional camera kick,
// an FOV punch, an impact flash, squash on the victim, sparks, a shock ring, a word priority and a rumble.
//
// The sim reports one melee contact as several events in the same tick, in a fixed order:
//   hurt {a: attacker, b: victim, n: damage, x/y: unit direction attacker → victim, k: cause}
//   ko {a: by, b: victim}            when that damage emptied their composure
//   knockdown {a: victim, b: by}     when the move puts them on the floor
//   jabHit / chargeHit / batHit / tackleHit / noodleHit / ram / impact / braceBlock ...
// so hits are gathered per (tick, victim) and the strongest reading wins. The renderer drains the finished hits
// once a frame (camera, flash, sparks, squash); the shell reads `hitStop` right after each tick and `timeScale`
// every frame. Nothing here touches the simulation: slow motion only changes how fast real time feeds it.
//
// In a match over a connection a blow can be shown to land first (`contact`), and what came of it follows in a moment,
// marked as felt (client/net/felt.ts). Only what is stronger than what was shown already gets a response of its own then.
//
// Tuning: everything a designer would touch is in TIERS, ATTACKER and SLOWMO below.
import type { World } from '../../sim/world';
import type { SimEvent } from '../../sim/state';
import { T } from '../../sim/defs';

export type Tier = 0 | 1 | 2 | 3 | 4;
export const LIGHT = 1, MEDIUM = 2, HEAVY = 3, KO = 4;
export const TIER_NAME = ['none', 'light', 'medium', 'heavy', 'ko'] as const;

export interface TierFeel {
  /** hit-stop, seconds (only when the local player deals or takes the hit; off with reduce motion) */
  stop: number;
  /** camera trauma for the victim's camera (squared into shake, scaled by the shake slider) */
  trauma: number;
  /** directional camera kick: initial velocity in m/s along the hit (springs back in ~0.25 s) */
  kick: number;
  /** FOV punch, degrees: the victim's lens widens, the attacker's tightens (decays with tau ~0.16 s) */
  fov: number;
  /** impact flash diameter at the contact point, metres (screen-capped); `bright` flashes count toward 3 per second */
  flash: number; bright: boolean;
  /** squash depth on the victim's body (fraction of height, volume preserving), released after the freeze */
  squash: number;
  /** sparks thrown from the contact point */
  sparks: number;
  /** shock ring radius in metres, 0 for none */
  ring: number;
  /** comic word priority: a stronger word replaces a weaker one on the same spot */
  prio: number;
  /** controller rumble [strong, weak, ms] for the local player's own hits */
  rumble: [number, number, number];
}

export const TIERS: TierFeel[] = [
  { stop: 0, trauma: 0, kick: 0, fov: 0, flash: 0, bright: false, squash: 0, sparks: 0, ring: 0, prio: 0, rumble: [0, 0, 0] },
  /* light  */ { stop: 0.045, trauma: 0.13, kick: 0.8, fov: 1.0, flash: 0.42, bright: false, squash: 0.06, sparks: 4, ring: 0, prio: 1, rumble: [0.15, 0.42, 60] },
  /* medium */ { stop: 0.08, trauma: 0.3, kick: 1.5, fov: 2.6, flash: 0.75, bright: true, squash: 0.1, sparks: 8, ring: 1.0, prio: 2, rumble: [0.5, 0.6, 120] },
  /* heavy  */ { stop: 0.115, trauma: 0.5, kick: 2.3, fov: 4.5, flash: 1.05, bright: true, squash: 0.15, sparks: 13, ring: 1.6, prio: 3, rumble: [0.9, 0.8, 220] },
  /* ko     */ { stop: 0.13, trauma: 0.72, kick: 2.9, fov: 6.0, flash: 1.35, bright: true, squash: 0.19, sparks: 20, ring: 2.2, prio: 4, rumble: [1, 1, 420] },
];
/** what the attacker's own camera gets, as a fraction of the victim's (FOV is negated: a tightening punch) */
export const ATTACKER = { trauma: 0.55, kick: 0.45, fov: -0.7 };
/** knockout beat: time scale, ramp in, hold, ramp out (real seconds). Taken is the local player's own KO;
 *  drained is our own KO with nothing touching us (closing time, a hazard): a shorter, gentler beat. */
export const SLOWMO = {
  dealt: { scale: 0.38, in: 0.05, hold: 0.36, out: 0.26 },
  taken: { scale: 0.3, in: 0.05, hold: 0.48, out: 0.32 },
  drained: { scale: 0.55, in: 0.06, hold: 0.2, out: 0.3 },
  smash: { scale: 0.42, in: 0.03, hold: 0.24, out: 0.24 }, // a full-speed ram, given or taken: long enough to watch them fly
};
/** what a hit with no point of contact (closing time, a hazard) keeps of its tier's camera response */
export const NO_CONTACT = { trauma: 0.35, fov: 0.35, dip: 6 };
export type BeatKind = 'dealt' | 'taken' | 'drained' | 'smash';
/** a second hit-stop this soon after the last one is cut down, so a flurry still flows */
const STOP_RECOVER = 0.16, STOP_REPEAT = 0.55;

/** Tier of a `hurt` before any knockdown or KO in the same tick upgrades it. */
export function hurtTier(cause: string, dmg: number): Tier {
  if (dmg <= 3) return LIGHT; // a blocked hit
  switch (cause) {
    case 'haymaker': case 'charge': case 'tackle': case 'homer': case 'cart': case 'ride-on': case 'slam': case 'bowl': return dmg >= 8 ? HEAVY : MEDIUM;
    case 'bat': case 'dodgeball': return MEDIUM;
    default: return dmg >= 20 ? MEDIUM : LIGHT; // jab, noodle, shove, blaster, gunk, marbles
  }
}

/** Tier of a blow that has only been seen to land. */
export const touchTier = (k: string): Tier => (k === 'jab' || k === 'noodle' ? LIGHT : k === 'bat' ? MEDIUM : HEAVY);

export interface Hit {
  tick: number;
  /** attacker (-1: a hazard, the floor, closing time) and victim */
  a: number; b: number;
  tier: Tier;
  /** unit direction attacker → victim in sim space; 0,0 when unknown */
  ux: number; uy: number;
  cause: string; dmg: number;
  blocked: boolean; down: boolean; ko: boolean; out: boolean;
  /** a pratfall on a hazard (marbles, gunk) */
  trip: boolean;
  /** something physically struck the victim this tick (a hurt with a direction, a guard break, a knockdown by a
   *  shopper). Without contact (closing time draining composure, a hazard) there is no flash, no sparks and no air
   *  ring, the hit-stop is a light one and the camera only gets a soft cue. */
  contact: boolean;
  /** it has only been seen to land: what comes of it is not known yet */
  touch: boolean;
  /** it was shown landing before, and this is what came of it */
  felt: boolean;
  /** the hit-stop it asked for, seconds */
  stop: number;
}

export class Impacts {
  /** hit-stop the shell should apply after the tick it just dispatched, seconds. The shell zeroes it. */
  hitStop = 0;
  /** real time → sim time multiplier (1, or less during a knockout beat). */
  timeScale = 1;
  /** id of the shopper the knockout beat is about, its kind and how far into it we are (real seconds) */
  beat = { id: -1, by: -1, kind: 'dealt' as BeatKind, t: 9, dur: 0 };
  private open: Hit[] = [];
  private done: Hit[] = [];
  private tick = -1;
  private clock = 0;
  private lastStop = -9;
  private slow = SLOWMO.dealt;
  private slowT = 99;

  constructor(private calm: () => boolean) {}

  reset() { this.open.length = 0; this.done.length = 0; this.tick = -1; this.hitStop = 0; this.timeScale = 1; this.slowT = 99; this.beat.id = -1; this.beat.t = 9; }

  private find(tick: number, b: number): Hit | null { for (const h of this.open) if (h.tick === tick && h.b === b) return h; return null; }
  private add(w: World, a: number, b: number, tier: Tier, ux: number, uy: number, cause: string, dmg: number): Hit {
    let h = this.find(w.tick, b);
    if (!h) { h = { tick: w.tick, a, b, tier, ux, uy, cause, dmg, blocked: false, down: false, ko: false, out: false, trip: false, contact: false, touch: false, felt: false, stop: 0 }; this.open.push(h); }
    else { if (tier > h.tier) h.tier = tier; if (h.a < 0 && a >= 0) h.a = a; if (!h.ux && !h.uy) { h.ux = ux; h.uy = uy; } }
    return h;
  }

  /** Read one sim event (call for every event, in order, before the renderer reacts to it). */
  note(ev: SimEvent, w: World, me: number) {
    if (w.tick !== this.tick) { this.flush(); this.tick = w.tick; }
    let h: Hit | null = null;
    switch (ev.type) {
      case 'contact': { h = this.add(w, ev.a!, ev.b!, touchTier(ev.k!), ev.x ?? 0, ev.y ?? 0, ev.k!, 0); h.contact = h.touch = true; break; }
      case 'hurt': {
        if (ev.b === undefined || ev.b < 0) return;
        const dmg = ev.n ?? 0;
        h = this.add(w, ev.a ?? -1, ev.b, hurtTier(ev.k ?? '', dmg), ev.x ?? 0, ev.y ?? 0, ev.k ?? '', dmg);
        h.dmg = Math.max(h.dmg, dmg);
        // blows, shots and carts report the direction they came from; hazards report none
        if (ev.x || ev.y) h.contact = true;
        break;
      }
      case 'braceBlock': { if (ev.b === undefined || ev.b < 0) return; h = this.find(w.tick, ev.b); if (h) { h.blocked = true; h.tier = Math.min(h.tier, MEDIUM) as Tier; } break; }
      case 'guardBreak': { if (ev.b === undefined || ev.b < 0) return; h = this.add(w, ev.a ?? -1, ev.b, MEDIUM, 0, 0, 'charge', 0); h.blocked = false; h.contact = true; break; }
      case 'knockdown': {
        if (ev.a === undefined || ev.a < 0) return;
        // going down is a heavy moment; a slip on a hazard is a medium one (and has no point of contact)
        const v = w.shoppers[ev.a], by = ev.b ?? -1, trip = ev.k === 'marbles' || ev.k === 'gunk';
        let ux = 0, uy = 0;
        if (!trip && by >= 0 && by !== ev.a) { const o = w.shoppers[by], d = Math.hypot(v.x - o.x, v.y - o.y) || 1; ux = (v.x - o.x) / d; uy = (v.y - o.y) / d; }
        h = this.add(w, by, ev.a, trip ? MEDIUM : HEAVY, ux, uy, ev.k ?? '', 0); h.down = true;
        if (trip) h.trip = true; else h.tier = Math.max(h.tier, HEAVY) as Tier;
        if (!trip && by >= 0 && by !== ev.a) h.contact = true;
        break;
      }
      case 'ko': case 'eliminated': {
        if (ev.b === undefined || ev.b < 0) return;
        // (an elimination is reported after the KO of the same tick: it only marks that hit)
        if (ev.type === 'eliminated') { const k = this.find(w.tick, ev.b); if (k && k.ko) { k.out = true; return; } }
        // (the hurt that emptied their composure came first in this tick, so `contact` is already known)
        h = this.add(w, ev.a ?? -1, ev.b, KO, 0, 0, ev.k ?? '', 0); h.tier = KO; h.ko = true; if (ev.type === 'eliminated') h.out = true;
        if (!this.calm() && me >= 0 && (h.b === me || h.a === me)) this.startBeat(h.b !== me ? 'dealt' : h.contact ? 'taken' : 'drained', h.b, h.a);
        break;
      }
      case 'ram': case 'slam': case 'batHit': {
        // a cart out of the sky, a full-speed ram or a home run (a knockout in the same breath keeps its own, longer beat)
        const big = ev.type === 'slam' || (ev.type === 'ram' ? (ev.n ?? 0) >= T.ramBig * 10 : ev.n === 1 && ev.a === me);
        if (big && !this.calm() && me >= 0 && (ev.a === me || ev.b === me) && ev.b !== undefined && ev.b >= 0 && (this.beat.kind === 'smash' || this.beat.t >= this.beat.dur)) this.startBeat('smash', ev.b === me ? ev.a ?? -1 : ev.b, ev.a ?? -1);
        return;
      }
      default: return;
    }
    if (h && ev.felt) h.felt = true;
    if (h && me >= 0 && (h.a === me || h.b === me) && !muted(h)) {
      // the request for this tick is the strongest reading so far; a quick second stop is shortened
      const since = this.clock - this.lastStop;
      const k = since < STOP_RECOVER && h.tier < HEAVY ? STOP_REPEAT : 1;
      const s = TIERS[h.contact ? h.tier : LIGHT].stop * k;
      h.stop = Math.max(h.stop, s);
      if (s > this.hitStop) { this.hitStop = s; this.lastStop = this.clock; }
    }
  }

  /** Our own cart or ride slamming into something: a short stop on a hard crash (severity n, m/s into the obstacle). */
  crash(n: number): number {
    if (this.calm() || n < 7) return 0;
    const s = n >= 10 ? 0.07 : 0.05;
    if (s > this.hitStop && this.clock - this.lastStop > STOP_RECOVER) { this.hitStop = s; this.lastStop = this.clock; return s; }
    return 0;
  }

  private flush() { if (this.open.length) { for (const h of this.open) { if (muted(h)) h.tier = 0; this.done.push(h); } this.open.length = 0; } }

  /** Finished hits since the last call (the current tick counts as finished: call after stepping). */
  drain(): Hit[] {
    this.flush();
    if (!this.done.length) return EMPTY;
    const out = this.done; this.done = []; return out;
  }

  private startBeat(kind: BeatKind, id: number, by: number) {
    this.slow = SLOWMO[kind];
    this.slowT = 0;
    const b = this.beat; b.id = id; b.by = by; b.kind = kind; b.t = 0; b.dur = this.slow.in + this.slow.hold + this.slow.out + 0.25;
  }

  /** Advance the knockout beat on real time. held: a hit-stop is holding the world (the slow motion waits for it).
   *  The view passes dt 0 while the game is paused, so a beat waits behind the pause menu instead of running out. */
  update(dt: number, held = false) {
    this.clock += dt;
    if (this.calm()) { this.slowT = 99; this.timeScale = 1; this.beat.t = 9; return; }
    if (!held) this.slowT += dt;
    this.beat.t += dt;
    const s = this.slow, t = this.slowT;
    let k = 0;
    if (t < s.in) k = smooth(t / s.in);
    else if (t < s.in + s.hold) k = 1;
    else if (t < s.in + s.hold + s.out) k = 1 - smooth((t - s.in - s.hold) / s.out);
    this.timeScale = 1 - (1 - s.scale) * k;
  }
  /** 0..1 envelope of the knockout beat for the camera (push-in, framing). */
  beatK(): number {
    const b = this.beat;
    if (b.id < 0 || b.t >= b.dur) return 0;
    return smooth(Math.min(1, b.t / 0.12)) * (1 - smooth(clamp01((b.t - (b.dur - 0.4)) / 0.4)));
  }
}

/** seconds from a knock to lying on the floor (the fall clip, played to this length) */
export const FALL = 0.5;
/** the longest somebody stays rocked back, seconds, before they are taken to have got away with it */
export const REELS = 0.45;
/** How much of the fall somebody has done who has been hit hard, before it is known if they go down: doubled over, and no
 *  further than that while their feet are on the floor */
export const reeled = (t: number) => (t < REELS ? 0.03 + 0.06 * Math.min(1, t / REELS) : 0);
/** all there is to it was shown when it landed */
const muted = (h: Hit) => h.felt && h.tier <= touchTier(h.cause);
const EMPTY: Hit[] = [];
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (u: number) => { const x = clamp01(u); return x * x * (3 - 2 * x); };
