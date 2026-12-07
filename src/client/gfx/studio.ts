// The television studio layered over the store: audience, cameras, lighting rigs, signs, gunk plumbing.
import * as THREE from 'three';
import type { World } from '../../sim/world';
import type { SimEvent } from '../../sim/state';
import type { StoreMap } from '../../sim/map';

export class StudioGfx {
  group = new THREE.Group();
  constructor(_map: StoreMap, _aniso: number) { /* static set dressing is built here */ }
  setQuality(_q: 'low' | 'medium' | 'high') { /* optional detail tiers */ }
  setWorld(_w: World | null, _me: number) { /* a match (or the attract match) starts or ends */ }
  event(_ev: SimEvent, _w: World, _me: number) { /* crowd pops, sign flashes */ }
  update(_w: World | null, _time: number, _dt: number, _cam: THREE.Camera) { /* per frame */ }
}
