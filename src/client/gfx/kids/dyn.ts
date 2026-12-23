// Secondary motion of a skinned kid, after the pose: skirt and apron chains, spring bones (hair tails, a costume
// tail, soft hood parts) and spinning props. One instance per kid; nothing here is per-kid code: every part is
// found by bone name or by what the pack's glTF scene extras (aisleRiot) ask for.
//
// Ported from the art track's viewer runtime (J:/aisle-riot-work/ship/characters/scripts), kept in this one file:
//   anim_test/kidmat.js    skirt chains ('skirt_l', 'skirt_l1', ... / 'skirt_r', ...): updateKid -> Skirt, same
//                          constants and the same follow-the-leader layout against the thigh capsules
//   items/hair/hair_rt.js  hair tail chains (extras hair.chains + hair.colliders): updateHair -> Springs
//   items/hat/hat_rt.js    the propeller (extras spin / any node named 'prop_spin'): the spin only
// Deliberately NOT ported:
//   hat_rt.js's hat tip / floor solver: a hat is bound to the head and keeps its bind orientation relative to it in
//     every frame (lead decision: hats never tip, flip, hover or snap). The 'hat' bone is simply never written.
//   costume_rt.js's tail, duck-ring and prop solvers: a tail is a spring chain here, held inside a cone round its
//     rest direction relative to the pelvis (so it stays behind the kid in every pose; it has no floor collision:
//     a stuffed tail under a lying kid goes into the floor, out of sight); inline props (pack_bag, robot_box,
//     duck_ring) ride rigidly on the bones they are skinned to.
//
// Spring bones: every bone whose name starts with 'spring_' is a spring. A run of such bones parent -> child is one
// chain hanging from its first non-spring ancestor (the head, the pelvis, a hood bone). Chains a pack lists itself
// (hair.chains, tail, springs) use the pack's numbers; the rest use SPRING.
// The solver is a damped position-based chain: Verlet particles pulled toward the rest shape carried by the
// anchor bone, fixed segment lengths, sphere colliders, and each segment clamped to a cone round its rest
// direction. The cone makes it unconditionally stable: whatever the frame time, the worst a chain can do is sit on
// the edge of its cone. Time comes in as the pose's own dt (hit-stop: no call, the chain holds; slow motion: a
// smaller dt), in fixed 1/60 s substeps with a cap, and a jump of the anchor (respawn, teleport) resets it. What
// is shown is a blend of the last two solved shapes in the anchor's frame, so a chain moves smoothly at any frame
// rate and in slow motion, and a frame with no whole step costs next to nothing.
import * as THREE from 'three';
import type { ChainSpec, KidRuntime } from './pack';

export const SKIRT = { step: 1 / 60, maxSubsteps: 4, gravity: 9.81, damping: 0.86, stiffness: [0.16, 0.1, 0.07, 0.05],
  thighFront: 0.04, thighRadius: 0.062, clearance: 0.008, row: [-0.04, -0.02, 0, 0.02, 0.04, 0.06, 0.08],
  backAngle: 10, maxAngle: 165, maxBend: 90, angleStep: 3, floor: 0.012, teleport: 0.6 };
export const SPRING = { step: 1 / 60, maxSubsteps: 4, stiffness: 0.22, stiffnessTip: 0.06, damping: 0.12, gravity: 0.35,
  radius: 0.012, maxAngle: 40, iterations: 2, teleport: 0.6, maxSpeed: 16 };
export const SPIN = { rpmIdle: 20, rpmRun: 180, rpmMax: 240, spinUp: 0.6, runSpeed: 3.6 };

const DEG = Math.PI / 180;
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _e = new THREE.Vector3(), _dW = new THREE.Vector3(), _fW = new THREE.Vector3(), _lW = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _tg = Array.from({ length: 10 }, () => new THREE.Vector3());
const _dp = new THREE.Vector3(), _ds = new THREE.Vector3();
const _m = new THREE.Matrix4(), _qI = new THREE.Quaternion();
// world rotation from a world matrix that is already current (getWorldQuaternion would walk and rebuild every
// ancestor's matrix first: most of the cost of a chain)
const worldQ = (o: THREE.Object3D, out: THREE.Quaternion) => { o.matrixWorld.decompose(_dp, out, _ds); return out; };
type Side = 'l' | 'r';
type Bones = Map<string, THREE.Object3D>;

function closestOnSegment(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  _w.subVectors(b, a); const l2 = _w.lengthSq();
  const t = l2 > 1e-12 ? THREE.MathUtils.clamp(_v.subVectors(p, a).dot(_w) / l2, 0, 1) : 0;
  return out.copy(a).addScaledVector(_w, t);
}
// swing rotations for a chain of bones whose joints should lie on the points x[0..n]: each bone keeps its rest
// local twist and turns the shortest way so that its rest direction points at the next point
function writeChain(bones: THREE.Object3D[], restQ: THREE.Quaternion[], dirL: THREE.Vector3[], x: THREE.Vector3[], anchorQ: THREE.Quaternion) {
  const pw = _q3.copy(anchorQ); // world rotation of the current bone's parent
  for (let k = 0; k < bones.length; k++) {
    _q.copy(pw).multiply(restQ[k]);                                  // the bone's world rotation at rest in its parent
    _v.copy(dirL[k]).applyQuaternion(_q);
    _w.subVectors(x[k + 1], x[k]);
    if (_w.lengthSq() < 1e-12) { bones[k].quaternion.copy(restQ[k]); pw.copy(_q); continue; }
    _q2.setFromUnitVectors(_v, _w.normalize()).multiply(_q);         // wanted world rotation
    bones[k].quaternion.copy(_q.copy(pw).invert().multiply(_q2));
    pw.copy(_q2);
  }
}

// ---------------------------------------------------------------- skirt chains (kidmat.js)
// One chain per side hanging from the pelvis. The joint heads (+ the hem end) move as Verlet particles (gravity, a
// pull back toward the rest shape carried by the pelvis, weaker down the chain, damping), then the chain is laid out
// again from the waist down, segment by segment: each keeps its length and the chain's own sagittal plane, never
// swings back behind its rest direction (minus backAngle), and is turned forward / up just as far as it needs to
// clear the thighs (capsules round the trouser surface, checked across the apron row at the segment end and
// midpoint), then the floor. So an apron drapes over a raised knee, lags in a sprint, lies on the thighs of a
// sitting or lying kid and never crumples. Pack extras (skirt): split = each half only clears its own thigh;
// row = that half's sample offsets from the chain line; follow = per segment, the least share of the thigh's lift
// the segment turns forward with.
interface SkirtChain {
  side: Side; sign: number; bones: THREE.Object3D[]; rest: THREE.Vector3[]; len: number[]; th0: number[];
  dirL: THREE.Vector3[]; restQ: THREE.Quaternion[]; rad: Record<Side, number>[][]; row: number[]; thighs: Side[];
  follow: number[] | null; ang: number[]; x: THREE.Vector3[]; xp: THREE.Vector3[];
}
class Skirt {
  chains: SkirtChain[] = [];
  private pelvis: THREE.Object3D; private thigh: Record<Side, THREE.Object3D>; private calf: Record<Side, THREE.Object3D>;
  private lat = new THREE.Vector3(); private fwd = new THREE.Vector3(); private dwn = new THREE.Vector3();
  private frontL: Record<Side, THREE.Vector3>; private thighRest: Record<Side, number> = { l: 0, r: 0 };
  private ta: Record<Side, THREE.Vector3> = { l: new THREE.Vector3(), r: new THREE.Vector3() };
  private tb: Record<Side, THREE.Vector3> = { l: new THREE.Vector3(), r: new THREE.Vector3() };
  private acc = 0; live = false; private pq = new THREE.Quaternion();

  /** root: the kid's scene in its bind pose, world matrices up to date. */
  constructor(root: THREE.Object3D, B: Bones, cfg: NonNullable<KidRuntime['skirt']>) {
    this.pelvis = B.get('pelvis')!;
    this.thigh = { l: B.get('thigh_l')!, r: B.get('thigh_r')! }; this.calf = { l: B.get('calf_l')!, r: B.get('calf_r')! };
    const Q = () => new THREE.Quaternion(), V = () => new THREE.Vector3();
    const rootQ = root.getWorldQuaternion(Q()), pelQ = this.pelvis.getWorldQuaternion(Q());
    const toPelvis = pelQ.clone().invert().multiply(rootQ);
    this.lat.set(1, 0, 0).applyQuaternion(toPelvis).normalize();     // the kid's lateral axis, pelvis space
    this.fwd.set(0, 0, 1).applyQuaternion(toPelvis).normalize();     // kids face +Z
    this.dwn.set(0, -1, 0).applyQuaternion(toPelvis);                // down the body, in the chain plane
    this.dwn.addScaledVector(this.lat, -this.dwn.dot(this.lat)).addScaledVector(this.fwd, -this.dwn.dot(this.fwd)).normalize();
    const pelInv = new THREE.Matrix4().copy(this.pelvis.matrixWorld).invert();
    const fwdW = new THREE.Vector3(0, 0, 1).applyQuaternion(rootQ).normalize();
    this.frontL = { l: fwdW.clone().applyQuaternion(this.thigh.l.getWorldQuaternion(Q()).invert()), r: fwdW.clone().applyQuaternion(this.thigh.r.getWorldQuaternion(Q()).invert()) };
    const dW = this.dwn.clone().applyQuaternion(pelQ), fW = this.fwd.clone().applyQuaternion(pelQ);
    for (const t of ['l', 'r'] as const) {
      const d = this.calf[t].getWorldPosition(V()).sub(this.thigh[t].getWorldPosition(V()));
      this.thighRest[t] = Math.atan2(d.dot(fW), d.dot(dW));
    }
    const latW = this.lat.clone().applyQuaternion(pelQ).normalize();
    const cap: Record<Side, [THREE.Vector3, THREE.Vector3]> = { l: [V(), V()], r: [V(), V()] };
    for (const t of ['l', 'r'] as const) this.capsule(t, cap[t][0], cap[t][1]);
    for (const s of ['l', 'r'] as const) {
      const bones: THREE.Object3D[] = [];
      for (let k = 0; ; k++) { const b = B.get('skirt_' + s + (k ? k : '')); if (!b) break; bones.push(b); }
      if (!bones.length || bones[0].parent !== this.pelvis) continue;
      const heads = bones.map(b => b.getWorldPosition(V())), n = bones.length;
      const end = n > 1 ? heads[n - 1].clone().multiplyScalar(2).sub(heads[n - 2]) : heads[0].clone().add(new THREE.Vector3(0, -0.1, 0));
      const pw = [...heads, end];
      const rest = pw.map(p => p.clone().applyMatrix4(pelInv));
      const len: number[] = [], th0: number[] = [];
      for (let k = 1; k < pw.length; k++) {
        len.push(pw[k].distanceTo(pw[k - 1]));
        const d = rest[k].clone().sub(rest[k - 1]);
        th0.push(Math.atan2(d.dot(this.fwd), d.dot(this.dwn)));     // rest angle, 0 = down the body
      }
      const dirL: THREE.Vector3[] = [], restQ: THREE.Quaternion[] = [];
      for (let k = 0; k < n; k++) {
        dirL.push(new THREE.Vector3().subVectors(pw[k + 1], pw[k]).normalize().applyQuaternion(bones[k].getWorldQuaternion(Q()).invert()));
        restQ.push(bones[k].quaternion.clone());
      }
      // per particle, per row sample, per thigh: the capsule radius, capped by the bind distance (the rest pose is free)
      const sign = s === 'l' ? 1 : -1;
      const row = Array.isArray(cfg.row) && cfg.row.length ? cfg.row : SKIRT.row;
      const thighs: Side[] = cfg.split ? [s] : ['l', 'r'];
      const rad = pw.map(p => row.map(dx => {
        const q = p.clone().addScaledVector(latW, dx * sign), c: Record<Side, number> = { l: 0, r: 0 };
        for (const t of thighs) c[t] = Math.min(SKIRT.thighRadius + SKIRT.clearance, q.distanceTo(closestOnSegment(q, cap[t][0], cap[t][1], V())));
        return c;
      }));
      const follow = Array.isArray(cfg.follow) && cfg.follow.length ? cfg.follow : null;
      this.chains.push({ side: s, sign, bones, rest, len, th0, dirL, restQ, rad, row, thighs, follow, ang: new Array(pw.length).fill(0),
        x: pw.map(p => p.clone()), xp: pw.map(p => p.clone()) });
    }
  }
  // the trouser capsule of a thigh in the current pose: the thigh -> knee segment moved thighFront along the
  // thigh's own forward direction
  private capsule(t: Side, a: THREE.Vector3, b: THREE.Vector3) {
    const th = this.thigh[t];
    a.setFromMatrixPosition(th.matrixWorld); b.setFromMatrixPosition(this.calf[t].matrixWorld);
    const off = _c.copy(this.frontL[t]).applyQuaternion(worldQ(th, _q2)).normalize().multiplyScalar(SKIRT.thighFront);
    a.add(off); b.add(off);
  }
  private targets(ch: SkirtChain, out: THREE.Vector3[]) {
    const M = this.pelvis.matrixWorld;
    for (let k = 0; k < ch.rest.length; k++) out[k].copy(ch.rest[k]).applyMatrix4(M);
  }
  // how far the apron row of segment k, laid from x0 at angle a (in the chain plane), reaches into the thigh capsules
  private overlap(ch: SkirtChain, k: number, x0: THREE.Vector3, a: number): number {
    const L = ch.len[k - 1];
    _e.copy(_dW).multiplyScalar(Math.cos(a)).addScaledVector(_fW, Math.sin(a));
    let o = 0;
    for (let fi = 0; fi < 2; fi++) {
      const f = fi ? 1 : 0.5;
      for (let i = 0; i < ch.row.length; i++) {
        _a.copy(x0).addScaledVector(_e, L * f).addScaledVector(_lW, ch.row[i] * ch.sign);
        for (const t of ch.thighs) {
          const r = fi ? ch.rad[k][i][t] : 0.5 * (ch.rad[k - 1][i][t] + ch.rad[k][i][t]);
          const d = _a.distanceTo(closestOnSegment(_a, this.ta[t], this.tb[t], _b));
          if (d < r) o += r - d;
        }
      }
    }
    return o;
  }
  private step(ch: SkirtChain, h: number, dynamic: boolean) {
    const n = ch.x.length, tg = _tg;
    this.targets(ch, tg);
    const g = SKIRT.gravity * h * h;
    ch.x[0].copy(tg[0]); ch.xp[0].copy(tg[0]);
    for (let k = 1; k < n; k++) {                          // Verlet prediction: inertia, gravity, stiffness
      const x = ch.x[k], xp = ch.xp[k];
      _v.subVectors(x, xp).multiplyScalar(dynamic ? SKIRT.damping : 0);
      xp.copy(x);
      x.add(_v); x.y -= g;
      x.lerp(tg[k], SKIRT.stiffness[Math.min(k - 1, SKIRT.stiffness.length - 1)]);
    }
    this.solve(ch);
  }
  // lay the chain out from the waist at the CURRENT pose (also once per frame after the fixed substeps, so the
  // rendered pose is collision free even when the frame time left a partial substep)
  private solve(ch: SkirtChain) {
    const n = ch.x.length;
    this.targets(ch, _tg);
    ch.x[0].copy(_tg[0]);
    const step = SKIRT.angleStep * DEG, amax = SKIRT.maxAngle * DEG;
    let lift = 0;
    if (ch.follow) for (const t of ch.thighs) {
      _v.setFromMatrixPosition(this.calf[t].matrixWorld).sub(_a.setFromMatrixPosition(this.thigh[t].matrixWorld));
      lift = Math.max(lift, Math.atan2(_v.dot(_fW), _v.dot(_dW)) - this.thighRest[t]);
    }
    for (let k = 1; k < n; k++) {                          // follow the leader, waist down
      const x0 = ch.x[k - 1], x = ch.x[k];
      _v.subVectors(x, x0);
      const top = k > 1 ? Math.min(amax, ch.ang[k - 1] + SKIRT.maxBend * DEG) : amax;
      let a = Math.max(Math.atan2(_v.dot(_fW), _v.dot(_dW)), ch.th0[k - 1] - SKIRT.backAngle * DEG);
      if (lift > 0 && ch.follow) a = Math.max(a, ch.th0[k - 1] + lift * ch.follow[Math.min(k - 1, ch.follow.length - 1)]);
      a = Math.min(a, top);
      let best = a, bestO = Infinity;
      for (let b = a; b <= top + 1e-9; b += step) {        // turn forward / up until the segment clears the thighs
        const o = this.overlap(ch, k, x0, b);
        if (o < bestO - 1e-5) { bestO = o; best = b; }
        if (o <= 0) break;
      }
      if (best > Math.PI) best = Math.PI;
      ch.ang[k] = best;
      x.copy(x0).addScaledVector(_dW, ch.len[k - 1] * Math.cos(best)).addScaledVector(_fW, ch.len[k - 1] * Math.sin(best));
      if (x.y < this.floorY + SKIRT.floor) x.y = this.floorY + SKIRT.floor;
    }
  }
  private floorY = 0;
  reset() {
    for (const ch of this.chains) { this.targets(ch, ch.x); for (let k = 0; k < ch.x.length; k++) ch.xp[k].copy(ch.x[k]); }
    this.acc = 0; this.live = true;
  }
  /** After the pose, with the pelvis' and legs' world matrices up to date. floorY: the floor under the kid (world). */
  update(dt: number, floorY: number) {
    this.floorY = floorY;
    if (!this.live) this.reset();
    const pq = worldQ(this.pelvis, this.pq);
    _dW.copy(this.dwn).applyQuaternion(pq); _fW.copy(this.fwd).applyQuaternion(pq); _lW.copy(this.lat).applyQuaternion(pq);
    for (const t of ['l', 'r'] as const) this.capsule(t, this.ta[t], this.tb[t]);
    this.acc = Math.min(this.acc + dt, SKIRT.step * SKIRT.maxSubsteps);
    while (this.acc >= SKIRT.step) { for (const ch of this.chains) this.step(ch, SKIRT.step, true); this.acc -= SKIRT.step; }
    for (const ch of this.chains) { this.solve(ch); writeChain(ch.bones, ch.restQ, ch.dirL, ch.x, pq); }
  }
}

// ---------------------------------------------------------------- spring chains
interface Chain {
  bones: THREE.Object3D[]; anchor: THREE.Object3D; depth: number;
  restA: THREE.Vector3[];      // joints (+ tip) at rest, in the anchor's frame
  dirA: THREE.Vector3[];       // unit rest direction of each segment, anchor frame (the cone axes)
  cosMax: number[]; sinMax: number[];
  restQ: THREE.Quaternion[]; dirL: THREE.Vector3[]; len: number[];
  p: THREE.Vector3[]; q: THREE.Vector3[]; t: THREE.Vector3[];
  l0: THREE.Vector3[]; l1: THREE.Vector3[]; // the last two solved shapes, anchor frame: the pose shows a blend of them
  stiff: number[];             // per particle (1..n-1): share of the way back to the rest shape per 1/60 s
  keep: number;                // velocity kept per step
  grav: number;                // x 9.81 m/s2
  radius: number; collide: boolean;
  aq: THREE.Quaternion;        // the anchor's world rotation at the last solve
  back: THREE.Vector3;         // the kid's backward direction (-Z of the pack) in the anchor's frame at bind
  behind: boolean;             // a tail: no segment may point forward of the anchor's own side-to-side plane
  hangs: boolean;              // its anchor is a bone of another chain
}
interface Collider { bone: THREE.Object3D; local: THREE.Vector3; r: number; w: THREE.Vector3 }
interface Spin { node: THREE.Object3D; q0: THREE.Quaternion; axis: THREE.Vector3; idle: number; run: number; max: number; up: number; rpm: number; angle: number }

const blenderToGl = (a: number[]) => new THREE.Vector3(a[0], a[2], -a[1]);
const arr = (v: number | number[] | undefined, i: number, d: number) => (Array.isArray(v) ? (v[Math.min(i, v.length - 1)] ?? d) : (v ?? d));

export class KidDyn {
  private skirt: Skirt | null = null;
  private chains: Chain[] = [];
  private colliders: Collider[] = [];
  private spins: Spin[] = [];
  private path: THREE.Object3D[] = [];    // the bones whose world matrices the solvers read and their ancestors up to the root, parents first
  private root: THREE.Object3D;
  private acc = 0; private live = false; private since = 0;
  private last = new THREE.Vector3(); private anchor0: THREE.Object3D | null = null;
  /** anything to do at all */
  readonly active: boolean;
  /** what was found, for the harness and the report */
  readonly info: { skirt: number; chains: string[][]; spins: string[]; colliders: number };
  /** dev: time spent in update() since it was last cleared (ms), and calls */
  static ms = 0; static calls = 0; static profile = false;

  /** root: the kid's own scene clone in its bind pose (world matrices are refreshed here). */
  constructor(root: THREE.Object3D, bones: Bones, rt: KidRuntime) {
    root.updateMatrixWorld(true);
    this.root = root;
    const need = new Set<THREE.Object3D>();
    // skirt
    if (bones.get('pelvis') && bones.get('thigh_l') && bones.get('thigh_r') && bones.get('calf_l') && bones.get('calf_r') && (bones.get('skirt_l') || bones.get('skirt_r'))) {
      const s = new Skirt(root, bones, rt.skirt ?? {});
      if (s.chains.length) { this.skirt = s; for (const n of ['pelvis', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r']) need.add(bones.get(n)!); }
    }
    // spring chains: the pack's own lists first, then every spring_ bone not in one of them
    const used = new Set<THREE.Object3D>();
    const add = (spec: ChainSpec, kind: 'hair' | 'tail' | 'spring') => {
      const bs = spec.bones.map(n => bones.get(n)).filter((b): b is THREE.Object3D => !!b);
      if (!bs.length || bs.length !== spec.bones.length || !bs[0].parent || bs.some(b => used.has(b))) return;
      for (const b of bs) used.add(b);
      const anchor = bs[0].parent;
      const J = bs.map(b => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld));
      const last = J[J.length - 1];
      let tip: THREE.Vector3;
      if (spec.tip?.length === 3) tip = (kind === 'hair' ? blenderToGl(spec.tip) : new THREE.Vector3(spec.tip[0], spec.tip[1], spec.tip[2])).applyMatrix4(root.matrixWorld);
      else if (J.length > 1) tip = last.clone().multiplyScalar(2).sub(J[J.length - 2]);
      else tip = new THREE.Vector3(0, 0.06, 0).applyMatrix4(bs[0].matrixWorld); // a lone bone: 6 cm along its own axis
      J.push(tip);
      const n = J.length, inv = new THREE.Matrix4().copy(anchor.matrixWorld).invert();
      const aq = anchor.getWorldQuaternion(new THREE.Quaternion()).invert();
      const dirL: THREE.Vector3[] = [], len: number[] = [], dirA: THREE.Vector3[] = [], cosMax: number[] = [], sinMax: number[] = [];
      for (let i = 0; i < bs.length; i++) {
        const d = J[i + 1].clone().sub(J[i]);
        len.push(Math.max(1e-4, d.length())); d.normalize();
        dirL.push(d.clone().applyQuaternion(bs[i].getWorldQuaternion(new THREE.Quaternion()).invert()));
        dirA.push(d.clone().applyQuaternion(aq));
        const ang = Math.min(120, Math.max(2, arr(spec.max_angle, i, SPRING.maxAngle))) * DEG;
        cosMax.push(Math.cos(ang)); sinMax.push(Math.sin(ang));
      }
      const stiff: number[] = [0];
      for (let i = 1; i < n; i++) {
        const f = (i - 1) / Math.max(1, n - 2);
        // hair: root value -> tip value; a tail lists one value per segment
        const k = Array.isArray(spec.stiffness) ? arr(spec.stiffness, i - 1, SPRING.stiffness)
          : (spec.stiffness ?? SPRING.stiffness) + ((spec.stiffness_tip ?? Math.min(spec.stiffness ?? SPRING.stiffness, SPRING.stiffnessTip)) - (spec.stiffness ?? SPRING.stiffness)) * f;
        stiff.push(Math.min(1, Math.max(0.01, k)));
      }
      // the two art modules write damping and gravity differently: hair_rt as (share of velocity lost, x g),
      // costume_rt as (share of velocity kept, m/s2)
      const keep = kind === 'tail' ? Math.min(0.98, Math.max(0, spec.damping ?? 0.9)) : 1 - Math.min(1, Math.max(0.02, spec.damping ?? SPRING.damping));
      const grav = kind === 'tail' ? (spec.gravity ?? 9.81) / 9.81 : (spec.gravity ?? SPRING.gravity);
      let depth = 0; for (let o: THREE.Object3D | null = anchor; o && o !== root; o = o.parent) depth++;
      this.chains.push({
        bones: bs, anchor, depth, restA: J.map(v => v.clone().applyMatrix4(inv)), dirA, cosMax, sinMax,
        restQ: bs.map(b => b.quaternion.clone()), dirL, len,
        p: J.map(v => v.clone()), q: J.map(v => v.clone()), t: J.map(v => v.clone()),
        l0: J.map(v => v.clone().applyMatrix4(inv)), l1: J.map(v => v.clone().applyMatrix4(inv)),
        stiff, keep, grav, radius: arr(spec.radius, 0, SPRING.radius), collide: kind !== 'tail', aq: new THREE.Quaternion(),
        back: new THREE.Vector3(0, 0, -1).transformDirection(root.matrixWorld).applyQuaternion(aq), behind: kind === 'tail', hangs: false,
      });
      need.add(anchor);
    };
    for (const c of rt.hair?.chains ?? []) if (Array.isArray(c?.bones)) add(c, 'hair');
    if (rt.tail && Array.isArray(rt.tail.bones)) add(rt.tail, 'tail');
    for (const c of rt.springs ?? []) if (Array.isArray(c?.bones)) add(c, 'spring');
    const isSpring = (o: THREE.Object3D | null) => !!o && (o as THREE.Bone).isBone && o.name.startsWith('spring_');
    const springKids = (o: THREE.Object3D) => o.children.filter(isSpring);
    for (const b of bones.values()) {
      if (!isSpring(b) || used.has(b)) continue;
      // a chain starts where the parent is not a spring, or where the parent forks
      if (isSpring(b.parent) && springKids(b.parent!).length === 1) continue;
      const list = [b];
      for (let cur = b; ;) { const k = springKids(cur); if (k.length !== 1 || used.has(k[0])) break; cur = k[0]; list.push(cur); }
      add({ bones: list.map(o => o.name) }, 'spring');
    }
    this.chains.sort((a, b) => a.depth - b.depth); // a chain hanging from another chain's bone is solved after it
    for (const ch of this.chains) ch.hangs = used.has(ch.anchor);
    for (const k of rt.hair?.colliders ?? []) {
      const b = bones.get(k.bone);
      if (!b || !Array.isArray(k.c) || !(k.r > 0)) continue;
      const cw = blenderToGl(k.c).applyMatrix4(root.matrixWorld);
      this.colliders.push({ bone: b, local: cw.applyMatrix4(new THREE.Matrix4().copy(b.matrixWorld).invert()), r: k.r, w: new THREE.Vector3() });
      need.add(b);
    }
    // spinning props: the pack's list, and any node that is simply named prop_spin
    const spun = new Set<THREE.Object3D>();
    const spin = (node: THREE.Object3D | undefined, s: NonNullable<KidRuntime['spin']>[number] | null) => {
      if (!node || spun.has(node)) return;
      spun.add(node);
      const ax = s?.axis === 'x' ? new THREE.Vector3(1, 0, 0) : s?.axis === 'z' ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
      this.spins.push({ node, q0: node.quaternion.clone(), axis: ax, idle: s?.rpm_idle ?? SPIN.rpmIdle, run: s?.rpm_run ?? SPIN.rpmRun, max: s?.rpm_max ?? SPIN.rpmMax,
        up: Math.max(0.05, s?.spin_up_s ?? SPIN.spinUp), rpm: s?.rpm_idle ?? SPIN.rpmIdle, angle: 0 });
    };
    for (const s of rt.spin ?? []) if (s?.bone) root.traverse(o => { if (o.name === s.bone) spin(o, s); });
    root.traverse(o => { if (o.name === 'prop_spin') spin(o, null); });
    const depthOf = (o: THREE.Object3D) => { let d = 0; for (let x: THREE.Object3D | null = o; x && x !== root; x = x.parent) d++; return d; };
    const path = new Set<THREE.Object3D>();
    for (const b of need) for (let o: THREE.Object3D | null = b; o && o !== root; o = o.parent) path.add(o);
    this.path = [...path].sort((a, b) => depthOf(a) - depthOf(b));
    this.anchor0 = this.skirt ? bones.get('pelvis')! : this.chains[0]?.anchor ?? null;
    this.active = !!this.skirt || this.chains.length > 0 || this.spins.length > 0;
    this.info = { skirt: this.skirt ? this.skirt.chains.length : 0, chains: this.chains.map(c => c.bones.map(b => b.name)), spins: this.spins.map(s => s.node.name), colliders: this.colliders.length };
  }

  /** Forget all motion: the next update starts from the rest shape (respawn, teleport, a kid taken from the pool). */
  reset() {
    this.live = false; this.acc = 0; this.since = 0;
    if (this.skirt) this.skirt.live = false;
    for (const s of this.spins) { s.rpm = s.idle; }
  }

  private targets(ch: Chain) {
    const M = ch.anchor.matrixWorld;
    for (let i = 0; i < ch.t.length; i++) ch.t[i].copy(ch.restA[i]).applyMatrix4(M);
  }
  private stepChain(ch: Chain, h: number, aq: THREE.Quaternion) {
    const n = ch.p.length, g = -9.81 * ch.grav * h * h; // (h is always SPRING.step: stiff is per step as it stands)
    if (ch.behind) _b.copy(ch.back).applyQuaternion(aq);
    ch.p[0].copy(ch.t[0]); ch.q[0].copy(ch.t[0]);
    for (let i = 1; i < n; i++) {
      const p = ch.p[i], q = ch.q[i];
      _v.subVectors(p, q).multiplyScalar(ch.keep);
      q.copy(p);
      p.add(_v); p.y += g;
      p.lerp(ch.t[i], ch.stiff[i]);
    }
    // (a second pass only when a collider pushed something: without one the first pass is already exact, each
    // particle laid out from the one before it)
    let hit = false;
    for (let it = 0; it < SPRING.iterations && (it === 0 || hit); it++) {
      for (let i = 1; i < n; i++) {
        const p = ch.p[i], p0 = ch.p[i - 1];
        if (ch.collide) for (const c of this.colliders) {
          const R = c.r + ch.radius, d2 = _v.subVectors(p, c.w).lengthSq();
          if (d2 < R * R && d2 > 1e-12) { p.copy(c.w).addScaledVector(_v, R / Math.sqrt(d2)); hit = true; }
        }
        // fixed length, inside the cone round the rest direction (carried by the anchor)
        _v.subVectors(p, p0);
        const d = _v.length();
        _a.copy(ch.dirA[i - 1]).applyQuaternion(aq);
        if (d < 1e-6) _v.copy(_a); else _v.multiplyScalar(1 / d);
        const c = _v.dot(_a);
        if (c < ch.cosMax[i - 1]) {
          _w.copy(_v).addScaledVector(_a, -c);
          const l = _w.length();
          if (l < 1e-6) _v.copy(_a); else _v.copy(_a).multiplyScalar(ch.cosMax[i - 1]).addScaledVector(_w, ch.sinMax[i - 1] / l);
        }
        if (ch.behind) {
          // a tail stays behind its kid in every pose: each segment points backward of (or along) the pelvis's
          // own side-to-side plane, so no joint of it can come forward of where it leaves the body
          const b = _v.dot(_b);
          if (b < 0) { _v.addScaledVector(_b, -b); const l = _v.length(); if (l < 1e-6) _v.copy(_b); else _v.multiplyScalar(1 / l); }
        }
        p.copy(p0).addScaledVector(_v, ch.len[i - 1]);
      }
    }
  }

  /**
   * Once per posed frame, after the last procedural layer.
   * dt: the pose's own time step (0 never arrives: a held frame does not call); speed: ground speed, m/s;
   * floorY: the floor under the kid, world; simulate: false = far away, chains rest in their rest shape.
   */
  update(dt: number, speed: number, floorY: number, simulate: boolean) {
    if (!this.active) return;
    const t0 = KidDyn.profile ? performance.now() : 0;
    // propellers
    for (const s of this.spins) {
      const target = speed < 0.05 ? s.idle : Math.min(s.max, s.idle + (s.run - s.idle) * speed / SPIN.runSpeed);
      s.rpm += (target - s.rpm) * (1 - Math.exp(-dt * 3 / s.up));
      s.angle = (s.angle + s.rpm / 60 * Math.PI * 2 * dt) % (Math.PI * 2);
      s.node.quaternion.copy(s.q0).multiply(_q.setFromAxisAngle(s.axis, s.angle));
    }
    if (this.skirt || this.chains.length) {
      if (!simulate) {
        // out of sight or too far to see it move: the rest shape (the bones are already there, the pose put them back)
        this.live = false; if (this.skirt) this.skirt.live = false;
      } else {
        // chains: whole fixed steps of the time that has come in; a frame that brings no whole step (a fast display,
        // slow motion) simulates nothing and only shows the blend
        let steps = 0;
        if (this.chains.length) {
          this.acc = Math.min(this.acc + dt, SPRING.step * SPRING.maxSubsteps);
          while (this.acc >= SPRING.step) { steps++; this.acc -= SPRING.step; }
        }
        this.since += dt;
        const sim = !!this.skirt || steps > 0 || !this.live;
        if (sim) {
          // world matrices of what the solvers read, each once, parents first
          this.root.updateWorldMatrix(true, false);
          for (const o of this.path) { o.updateMatrix(); o.matrixWorld.multiplyMatrices(o.parent!.matrixWorld, o.matrix); }
          if (this.anchor0) {
            // a jump no kid makes on foot or in a cart (a respawn, a restage): start again from the rest shape
            _c.setFromMatrixPosition(this.anchor0.matrixWorld);
            const far = SPRING.teleport + SPRING.maxSpeed * this.since;
            if (this.live && _c.distanceToSquared(this.last) > far * far) this.reset();
            this.last.copy(_c); this.since = 0;
          }
          if (this.skirt) this.skirt.update(dt, floorY);
        }
        if (this.chains.length) {
          const fresh = !this.live;
          if (sim) for (const c of this.colliders) c.w.copy(c.local).applyMatrix4(c.bone.matrixWorld);
          const alpha = this.acc / SPRING.step;
          for (const ch of this.chains) {
            const n = ch.p.length;
            if (steps > 0 || fresh) {
              if (ch.hangs) ch.anchor.updateWorldMatrix(true, false); // it hangs from a chain just written
              this.targets(ch);
              const aq = worldQ(ch.anchor, ch.aq);
              if (fresh) for (let i = 0; i < n; i++) { ch.p[i].copy(ch.t[i]); ch.q[i].copy(ch.t[i]); ch.l0[i].copy(ch.restA[i]); ch.l1[i].copy(ch.restA[i]); }
              if (steps > 0) {
                _m.copy(ch.anchor.matrixWorld).invert();
                for (let s = 0; s < steps; s++) {
                  this.stepChain(ch, SPRING.step, aq);
                  for (let i = 0; i < n; i++) { ch.l0[i].copy(ch.l1[i]); ch.l1[i].copy(ch.p[i]).applyMatrix4(_m); }
                }
              }
            }
            // the pose: between the last two solved shapes, in the anchor's own frame (it rides the anchor exactly,
            // whatever the frame rate; the pose put the bones back to rest, so they are written every frame)
            for (let i = 0; i < n; i++) _tg[i].lerpVectors(ch.l0[i], ch.l1[i], alpha);
            writeChain(ch.bones, ch.restQ, ch.dirL, _tg, _qI);
          }
        }
        this.live = true;
      }
    }
    if (KidDyn.profile) { KidDyn.ms += performance.now() - t0; KidDyn.calls++; }
  }

  /** dev: per chain as last solved: how far its tip is from its rest position (m), its largest angle off the rest
   *  direction (deg), and how far its tip is behind (+) the anchor along the anchor's bind-pose back axis (m).
   *  Empty while the chains are not being simulated. */
  debug(): { name: string; tip: number; ang: number; behind: number }[] {
    if (!this.live) return [];
    return this.chains.map(ch => {
      const n = ch.p.length;
      let ang = 0;
      for (let i = 1; i < n; i++) {
        const d = ch.p[i].clone().sub(ch.p[i - 1]).normalize();
        ang = Math.max(ang, Math.acos(Math.min(1, d.dot(ch.dirA[i - 1].clone().applyQuaternion(ch.aq)))) / DEG);
      }
      // the anchor's frame at bind is the pack's (+Z forward): its back axis now, in the world
      const back = ch.back.clone().applyQuaternion(ch.aq);
      return { name: ch.bones[0].name, tip: ch.p[n - 1].distanceTo(ch.t[n - 1]), ang, behind: ch.p[n - 1].clone().sub(ch.p[0]).dot(back) };
    });
  }
}
