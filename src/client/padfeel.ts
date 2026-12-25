// Controller vibration: one short pattern per kind of event, strongest wins (see Input.rumble).
import type { World } from '../sim/world';
import type { SimEvent } from '../sim/state';
import { TIERS, hurtTier, touchTier } from './gfx/impact';

type Buzz = (strong: number, weak: number, ms: number) => void;

export function padFeel(ev: SimEvent, w: World, me: number, buzz: Buzz) {
  if (me < 0) return;
  const a = ev.a === me, b = ev.b === me;
  // (it was felt when it landed: only somebody going down, or out, is news)
  if (ev.felt && ev.type !== 'knockdown' && ev.type !== 'ko' && ev.type !== 'guardBreak') return;
  switch (ev.type) {
    // --- fists ---
    case 'jabHit': if (a) { if ((ev.n ?? 1) >= 3) buzz(0.8, 0.5, 140); else buzz(0, 0.38, 45); } break;
    case 'chargeHit': if (a) buzz(0.9, 0.5, 170); break;
    case 'guardBreak': if (a) buzz(0.6, 0.8, 150); else if (b) buzz(1, 0.6, 260); break;
    case 'shoveHit': if (a) buzz(0.45, 0.4, 90); break;
    case 'tackle': if (a) buzz(0.25, 0.5, 90); break;
    case 'tackleHit': if (a) buzz(0.9, 0.7, 220); break;
    case 'tackleMiss': if (a) buzz(0.5, 0.2, 200); break;
    case 'knockdown': if (a) buzz(1, 0.9, 380); else if (b) buzz(0.6, 0.4, 180); break;
    case 'braceBlock': if (b) buzz(0.5, 0.2, 90); break;
    case 'taunt': if (a) buzz(0, 0.3, 50); break;
    case 'tauntDone': if (a) buzz(0.2, 0.6, 160); break;
    // --- toys ---
    case 'batHit': if (a) buzz(0.7, 0.5, 130); break;
    case 'noodleHit': if (a) buzz(0.15, 0.5, 60); break;
    case 'gadgetBreak': if (a) buzz(0.35, 0.7, 130); break;
    case 'dart': if (a) buzz(0, 0.3, 35); break;
    case 'throw': if (a) buzz(0.15, 0.3, 60); break;
    case 'dartHit': case 'ballHit': if (a) buzz(0, 0.45, 60); break;
    case 'rattled': if (a) buzz(0.3, 0.8, 260); break;
    case 'ballCatch': if (a) buzz(0.5, 0.8, 140); else if (b) buzz(0.2, 0.3, 90); break;
    case 'standGrab': if (a) buzz(0.2, 0.5, 80); break;
    case 'gunked': if (a) buzz(0.5, 0.5, 350); else if (b) buzz(0.1, 0.45, 80); break;
    case 'slip': if (a) buzz(0.4, 0.9, 300); else if (b) buzz(0.1, 0.4, 80); break;
    // --- being hit ---
    // every hit lands with its tier's rumble (gfx/impact.ts), full on the one who took it, a little less on the hitter
    case 'hurt': case 'contact': {
      const r = TIERS[ev.type === 'contact' ? touchTier(ev.k!) : hurtTier(ev.k ?? '', ev.n ?? 0)].rumble;
      if (b) buzz(r[0], r[1], r[2]); else if (a) buzz(r[0] * 0.75, r[1] * 0.8, r[2] * 0.8);
      break;
    }
    case 'ko': if (b) buzz(1, 1, 420); else if (a) buzz(0.7, 0.6, 220); break;
    case 'eliminated': if (b) buzz(1, 1, 600); break;
    // --- carts ---
    case 'ram': {
      if (a) { const k = Math.min(1, Math.max(0.4, (ev.n ?? 80) / 120)); buzz(k, k * 0.8, 240 + k * 220); }
      else if (b) buzz(1, 1, 450);
      break;
    }
    case 'bowl': if (a) buzz(0.7, 0.6, 180); break;
    case 'strike': if (a) buzz(1, 1, 420); break;
    case 'launch': if (a) buzz(0.55, 0.9, 160); break;
    case 'trick': if (a) buzz(0.2, 0.7, 90); break;
    case 'slam': if (a || b) buzz(1, 1, 380); break;
    case 'wipeout': if (a) buzz(1, 0.9, 420); break;
    case 'smash': if (a) buzz(0.7, 0.6, 150); break;
    case 'stagger': if (a) buzz(0.4, 0.4, 160); break;
    case 'boost': if (a) buzz(0.3, 0.7, 140); break;
    case 'cartCrash': case 'cartLand': case 'cartJump': {
      const s = w.shoppers[me];
      if (s && ((s.state === 'cart' && s.cartId === ev.a) || (ev.type === 'cartLand' && ev.b === me))) { if (ev.type === 'cartJump') buzz(0.1, 0.4, 70); else if (ev.type === 'cartLand' && (ev.n ?? 0) > 40) buzz(0.95, 0.7, 260); else buzz(0.4, 0.6, 120); }
      break;
    }
    case 'broadside': { const s = w.shoppers[me]; if (s && s.state === 'cart' && (s.cartId === ev.a || s.cartId === ev.b)) buzz(0.8, 0.7, 240); break; }
    case 'release': if (a && ev.n) buzz(0.6, 0.3, 150); break;
    // --- stealing ---
    case 'grab': if (a) buzz(0, 0.25, 40); break;
    case 'snatch': if (a) buzz(0.2, 0.5, 80); break;
    case 'retagDone': if (a) buzz(0.5, 0.6, 180); else if (Number(ev.k) === me) buzz(0.9, 0.3, 300); break;
    case 'buildDone': if (a) buzz(0.3, 0.3, 110); break;
    // --- the show ---
    case 'segWarn': buzz(0.2, 0.4, 160); break;
    case 'jumpScore': if (a) buzz(0.4, ev.k === 'lead' ? 1 : 0.5, ev.k === 'lead' ? 380 : 160); break;
    case 'bop': if (a) buzz(0.35, 0.3, 90); break;
    case 'goldGrab': if (a) buzz(0.5, 0.7, 200); break;
    case 'goldDrop': if (a) buzz(0.7, 0.4, 200); break;
    case 'glowGrab': if (a) buzz(0, 0.45, 60); break;
    case 'bountyHit': if (a) buzz(0.5, 0.8, 220); break;
    case 'cordPull': if (a) buzz(0.7, 0.8, 300); break;
    case 'dump': if (b) buzz(0.1, 0.5, 700); break; // it is coming
    case 'dumpHit': if (b) buzz(1, 1, 600); break;
    case 'payback': if (a) buzz(0.8, 0.8, 260); break;
    case 'grudge': if (a) buzz(0.3, 0.2, 120); break;
    case 'segEnd': if (a && (ev.n ?? 0) > 0) buzz(0.5, 1, 450); break;
    case 'horn': buzz(0.6, 0.6, 300); break;
    case 'restock': buzz(0.3, 0.3, 400); break;
    case 'count': if (ev.k !== 'start') buzz(0, 0.4, 60); break;
    case 'buzzer': buzz(0.8, 0.8, 500); break;
    case 'end': if (w.ms.winners.includes(me)) buzz(0.6, 1, 700); break;
  }
}
