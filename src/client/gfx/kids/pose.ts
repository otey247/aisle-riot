// Pose helpers for the skinned kids: clip sampling outside the mixer (override layers), two-bone IK and
// rotations about world axes that respect the bone hierarchy.
import * as THREE from 'three';

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3();
const _ac = new THREE.Vector3(), _ab = new THREE.Vector3(), _at = new THREE.Vector3(), _ax0 = new THREE.Vector3(), _ax1 = new THREE.Vector3();
const _ga = new THREE.Quaternion(), _gb = new THREE.Quaternion(), _inv = new THREE.Quaternion(), _ba = new THREE.Vector3(), _bc = new THREE.Vector3(), _tmp = new THREE.Vector3();

/**
 * A value that follows its target on a critically damped spring: it starts and stops smoothly and never
 * overshoots. The step is exact, so it stays stable for any dt (a kid posed every 4th frame gets dt = 4/60).
 * `rate` (1/s) sets the speed: about 4/rate seconds to settle. With `lead`, a target that moves steadily (up to
 * `lead` per second) is followed without lagging behind it; a jump is still eased.
 */
export class Spring {
  x: number; v = 0;
  private last = NaN;
  constructor(x = 0) { this.x = x; }
  to(target: number, rate: number, dt: number, lead = 0): number {
    if (dt <= 0) return this.x;
    let tv = 0;
    if (lead > 0 && this.last === this.last) { const d = target - this.last; if (Math.abs(d) < lead * dt) tv = d / dt; }
    this.last = target;
    // the step in the frame of a target moving at tv
    const y = this.x - target, w = this.v - tv, e = Math.exp(-rate * dt), j = w + rate * y;
    this.x = target + (y + j * dt) * e;
    this.v = tv + (w - rate * j * dt) * e;
    if (!tv && Math.abs(this.x - target) < 1e-5 && Math.abs(this.v) < 1e-4) { this.x = target; this.v = 0; }
    return this.x;
  }
  set(x: number) { this.x = x; this.v = 0; this.last = NaN; }
}

/** Rotate a bone by `angle` about a world-space axis (unit), keeping its parent's frame. */
export function rotateWorld(bone: THREE.Object3D, axis: THREE.Vector3, angle: number) {
  if (!angle || !bone.parent) return;
  bone.parent.getWorldQuaternion(_pq);
  _q.setFromAxisAngle(axis, angle);
  _q2.copy(_pq).invert().multiply(_q).multiply(_pq);
  bone.quaternion.premultiply(_q2);
  // world matrices refresh lazily: every reader here goes through getWorld*(), and the rig root's
  // updateMatrixWorld at the end of the frame settles the rest
}

const angleBetween = (u: THREE.Vector3, v: THREE.Vector3) => {
  const d = u.length() * v.length();
  return d < 1e-9 ? 0 : Math.acos(THREE.MathUtils.clamp(u.dot(v) / d, -1, 1));
};

/**
 * Analytic two-bone IK (shoulder a, elbow b, wrist c) toward a world target, blended by `weight`.
 * `pole` (world point) picks the bend plane: the middle joint ends on its side of the root-target line.
 * Reads world transforms through getWorld*() (which refreshes the chain), writes local rotations only.
 */
export function twoBoneIK(a: THREE.Object3D, b: THREE.Object3D, c: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3 | null, weight = 1) {
  if (weight <= 0) return;
  a.getWorldPosition(_a); b.getWorldPosition(_b); c.getWorldPosition(_c);
  _t.copy(target);
  if (weight < 1) _t.lerp(_c, 1 - weight);
  const lab = _b.distanceTo(_a), lcb = _c.distanceTo(_b);
  const lat = THREE.MathUtils.clamp(_t.distanceTo(_a), 0.01, lab + lcb - 0.002);
  _ac.subVectors(_c, _a); _ab.subVectors(_b, _a); _at.subVectors(_t, _a);
  const ac_ab0 = angleBetween(_ac, _ab);
  const ba_bc0 = angleBetween(_ba.subVectors(_a, _b), _bc.subVectors(_c, _b));
  const ac_at0 = angleBetween(_ac, _at);
  const ac_ab1 = Math.acos(THREE.MathUtils.clamp((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat), -1, 1));
  const ba_bc1 = Math.acos(THREE.MathUtils.clamp((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb), -1, 1));
  // bend axis: the arm's own plane, or the pole's when the arm is straight
  _ax0.crossVectors(_ac, _ab);
  if (_ax0.lengthSq() < 1e-8 && pole) _ax0.crossVectors(_ac, _tmp.copy(pole).sub(_a));
  if (_ax0.lengthSq() < 1e-10) return;
  _ax0.normalize();
  _ax1.crossVectors(_ac, _at);
  a.getWorldQuaternion(_ga); b.getWorldQuaternion(_gb);
  // a_local *= rot(inv(a_world) * axis0, d0); b_local *= rot(inv(b_world) * axis0, d1); a_local *= rot(inv(a_world) * axis1, d2)
  _inv.copy(_ga).invert();
  a.quaternion.multiply(_q.setFromAxisAngle(_tmp.copy(_ax0).applyQuaternion(_inv), ac_ab1 - ac_ab0));
  _inv.copy(_gb).invert();
  b.quaternion.multiply(_q.setFromAxisAngle(_tmp.copy(_ax0).applyQuaternion(_inv), ba_bc1 - ba_bc0));
  if (_ax1.lengthSq() > 1e-10) {
    _ax1.normalize();
    _inv.copy(_ga).invert();
    a.quaternion.multiply(_q.setFromAxisAngle(_tmp.copy(_ax1).applyQuaternion(_inv), ac_at0));
  }
  // with a pole: swing the chain round the root-target line so the middle joint points at the pole's side (the
  // bend plane of the incoming pose can put an elbow up by the ear)
  if (pole) {
    b.getWorldPosition(_b);
    _at.subVectors(_t, _a);
    if (_at.lengthSq() < 1e-8) return;
    _at.normalize();
    _ab.subVectors(_b, _a); _ab.addScaledVector(_at, -_ab.dot(_at));
    _tmp.subVectors(pole, _a); _tmp.addScaledVector(_at, -_tmp.dot(_at));
    if (_ab.lengthSq() < 1e-8 || _tmp.lengthSq() < 1e-8) return;
    let ang = _ab.angleTo(_tmp);
    if (_ax1.crossVectors(_ab, _tmp).dot(_at) < 0) ang = -ang;
    a.getWorldQuaternion(_ga); _inv.copy(_ga).invert();
    a.quaternion.multiply(_q.setFromAxisAngle(_tmp.copy(_at).applyQuaternion(_inv), ang * weight));
  }
}

/** A clip sampled outside the mixer and laid over chosen bones: the upper-body layers (aim, push, holds). */
export class PoseLayer {
  private items: { bone: THREE.Object3D; it: THREE.Interpolant; k: number }[] = [];
  readonly dur: number;
  constructor(clip: THREE.AnimationClip, bones: Map<string, THREE.Object3D>, mask: Record<string, number>) {
    this.dur = clip.duration;
    for (const tr of clip.tracks) {
      const dot = tr.name.lastIndexOf('.'), name = tr.name.slice(0, dot), prop = tr.name.slice(dot + 1);
      const k = mask[name], bone = bones.get(name);
      if (!k || !bone || (prop !== 'quaternion')) continue;
      this.items.push({ bone, it: (tr as unknown as { createInterpolant(): THREE.Interpolant }).createInterpolant(), k });
    }
  }
  /** Blend the bones toward the clip pose at time t (seconds, wrapped) by weight w. */
  apply(t: number, w: number) {
    if (w <= 0.001) return;
    const tt = this.dur > 0 ? ((t % this.dur) + this.dur) % this.dur : 0;
    for (const x of this.items) {
      const r = x.it.evaluate(tt) as unknown as ArrayLike<number>;
      _q.set(r[0], r[1], r[2], r[3]);
      x.bone.quaternion.slerp(_q, Math.min(1, w * x.k));
    }
  }
}

const SIDES = ['l', 'r'] as const;
/** Finger bones of one hand (for a fist taken from a clip). */
export function fingerMask(side: 'l' | 'r'): Record<string, number> {
  const m: Record<string, number> = {};
  for (const f of FINGERS) for (let i = 1; i <= 3; i++) m[`${f}_0${i}_${side}`] = 1;
  return m;
}
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
/** Bone weights for an arm layer: clavicle, arm, hand and fingers on the given sides, plus some upper spine. */
export function armMask(sides: readonly ('l' | 'r')[] = SIDES, spine = 0): Record<string, number> {
  const m: Record<string, number> = {};
  for (const s of sides) {
    for (const b of ['clavicle', 'upperarm', 'lowerarm', 'hand']) m[`${b}_${s}`] = 1;
    for (const f of FINGERS) for (let i = 1; i <= 3; i++) m[`${f}_0${i}_${s}`] = 1;
  }
  if (spine > 0) { m.spine_02 = spine * 0.5; m.spine_03 = spine; }
  return m;
}
