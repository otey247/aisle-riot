// The show's host: turns match events into caption lines. Runs on the client so the simulation stays untouched.
import type { World } from '../sim/world';
import type { SimEvent } from '../sim/state';

export class Commentary {
  // main.ts routes this to the caption strip (kind: host | closure | alert | tutorial)
  onLine: (text: string, kind: string) => void = () => {};
  reset(_w: World, _me: number) { /* new match */ }
  event(_ev: SimEvent, _w: World, _me: number) { /* one simulation event */ }
  frame(_w: World, _me: number, _dt: number) { /* once per rendered frame while a match is live */ }
}
