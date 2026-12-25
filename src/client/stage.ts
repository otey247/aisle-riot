// What a scene that is not a match is made of: the real store with room cleared in the middle of it, copies of the
// sixteen standing where they are put, and cameras that go where they are told. The staged ending (finale.ts) and the
// line-up before a match with other people (lineup.ts) are both played on one.
import type { World } from '../sim/world';
import { Loc } from '../sim/state';
import { clamp } from '../sim/util';
import { cloneShopper, tapeWorld } from './replay';

export interface Cam { px: number; py: number; pz: number; lx: number; ly: number; lz: number; fov: number }
export const ease = (k: number) => { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); };
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const mixCam = (a: Cam, b: Cam, k: number): Cam => ({ px: mix(a.px, b.px, k), py: mix(a.py, b.py, k), pz: mix(a.pz, b.pz, k), lx: mix(a.lx, b.lx, k), ly: mix(a.ly, b.ly, k), lz: mix(a.lz, b.lz, k), fov: mix(a.fov, b.fov, k) });

/** A floor of its own, off the real one (which is only read): nothing lying about, built or parked where `inside` says,
 *  and everybody on their feet with nothing in their hands. */
export function clearFloor(w: World, inside: (x: number, y: number) => boolean): World {
  const s = tapeWorld(w);
  s.ms.phase = 'play'; s.ms.seg = null; s.closed = w.closed.map(() => false); s.warn = w.warn.map(() => -1); s.carpetR = Infinity;
  s.projs = []; s.hazards = w.hazards.filter(h => !inside(h.x, h.y)); s.drops = w.drops.map(d => ({ ...d, alive: d.alive && (d.stand !== undefined || !inside(d.x, d.y)) }));
  s.items = w.items.map(it => ({ ...it, loc: it.loc === Loc.Ground && inside(it.x, it.y) ? Loc.Gone : it.loc }));
  s.pieces = w.pieces.map(p => { const gone = p.alive && (!!p.show || inside(p.x, p.y)); if (gone) for (const id of p.items) s.items[id].loc = Loc.Gone; return { ...p, alive: p.alive && !gone }; });
  s.carts = w.carts.map(c => ({ ...c, speed: 0, skid: 0, rattle: 0, yawRate: 0, air: false, driver: -1, loose: -1, z: inside(c.x, c.y) ? -60 : c.z }));
  s.rides = w.rides.map(r => ({ ...r, speed: 0, driver: -1, z: inside(r.x, r.y) ? -60 : r.z }));
  s.shoppers = w.shoppers.map(o => {
    const d = cloneShopper(o);
    Object.assign(d, { state: 'foot', cartId: d.cartId, vx: 0, vy: 0, vz: 0, kx: 0, ky: 0, speed: 0, gadget: null, hands: true, act: null, gold: false, glow: 0, atkT: 0, atkKind: '', charge: 0, comboT: 0, tackleT: 0, downT: 0, gunkT: 0, tauntT: 0, dodgeT: 0,
      stun: 0, koT: 0, protect: 0, brace: false, aiming: false, vaultT: 0, airT: 0, pushT: 0, rattle: 0, flyT: 0, braceT: 0, comp: 100, tellT: 0, tellK: '' });
    if (o.gone) d.z = -60; // whoever left the show is not on the floor for the end of it
    Object.assign(d.cmd, { mx: 0, my: 0, throttle: 0, sprint: false, attack: false, brace: false, interact: false });
    return d;
  });
  return s;
}
