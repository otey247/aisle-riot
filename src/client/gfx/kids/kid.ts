// One skinned kid on the floor: an instance of a pack, posed every frame from simulation state.
//
// Layers, in order:
//   1. base clips through an AnimationMixer, with weights and times set here (no free-running actions):
//      idles, phase-synced locomotion, one-shot actions retimed so their strike frame lands on the sim's
//      window, knockdowns, KOs, results. Weights fade per frame and always sum to one.
//   2. additive flinches (hit-chest, hit-head) through the same mixer.
//   3. override layers sampled outside the mixer for the arms: blaster aim and shot, cart push, grabs, a fist
//      round whatever gadget is in the hand.
//   4. procedural: hips toward the direction of travel, spine aim, head look-at, two-bone IK onto the cart
//      handle and off the floor, spin and squash at the holder (never inside the skeleton).
// Time comes from the same dt the procedural rig gets, so hit-stop freezes these kids too.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Shopper } from '../../../sim/state';
import type { World } from '../../../sim/world';
import { T } from '../../../sim/defs';
import { clamp, wrapAngle } from '../../../sim/util';
import { copyPatches } from '../patch';
import { kidLib, type KidPack, type ClipMeta } from './pack';
import { addGunk, gunkUniforms, partOf, type GunkUniforms } from './look';
import { PoseLayer, armMask, fingerMask, rotateWorld, twoBoneIK } from './pose';

/** The procedural rig's bookkeeping that the skinned kid reads (timers and slapstick state). */
export interface RigState {
  anim: string; animT: number; prone: number; downKind: 'back' | 'slip' | 'ram' | 'face'; downAge: number; upT: number;
  hurtT: number; hurtK: string; grabT: number; grabArm: number; landT: number; staggerT: number; boostT: number; lurchT: number;
  spin: number; tauntT: number; tauntN: number; recoil: number; gunk: number; side: number; chargeHeld: number;
  cur: Float32Array;
}

export interface KidFrame {
  s: Shopper; r: RigState; w: World; time: number; dt: number;
  every: number;        // pose every Nth frame (1 = every frame); the pose holds in between
  lod1: boolean;        // the 4-draw mesh without face shapes
  face: boolean;        // close enough for blinks and expressions to matter
  shadow: boolean;
  cart: THREE.Matrix4 | null; // world matrix of the cart being pushed
}

const UP = new THREE.Vector3(0, 1, 0);
const SPIN = 19; // procedural channel (actors.ts)
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();
const _hl = new THREE.Vector3(), _hr = new THREE.Vector3();
const DEF_META: ClipMeta = { dur: 1, loop: true, speed: 0, phase0: 0, contact: 0.3, pelvisY: 0.72 };

// face shapes (ARKit names); a pack may carry any subset
const FACE = ['eyeBlinkLeft', 'eyeBlinkRight', 'eyeWideLeft', 'eyeWideRight', 'eyeSquintLeft', 'eyeSquintRight', 'browDownLeft', 'browDownRight', 'browInnerUp',
  'browOuterUpLeft', 'browOuterUpRight', 'jawOpen', 'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel', 'mouthPucker',
  'mouthStretchLeft', 'mouthStretchRight', 'cheekPuff'] as const;
type FaceKey = typeof FACE[number];
/** Resting face on top of the mesh: for packs with a neutral basis, and for packs whose basis already smiles. Dev-tunable. */
export const REST_PLAIN: Partial<Record<FaceKey, number>> = { mouthSmileLeft: 0.22, mouthSmileRight: 0.22, eyeSquintLeft: 0.08, eyeSquintRight: 0.08 };
export const REST_BAKED: Partial<Record<FaceKey, number>> = { eyeWideLeft: 0.15, eyeWideRight: 0.15 }; // bright eyes
const F = Object.fromEntries(FACE.map((k, i) => [k, i])) as Record<FaceKey, number>;

// Clean kids of one pack draw with one shared material set (consecutive draws skip the uniform refresh); a kid
// switches to its own copies (same programs) only while it carries gunk, whose amount is a per-kid uniform.
const cleanSets = new WeakMap<KidPack, Map<THREE.Material, THREE.Material>>();
function cleanSet(pack: KidPack): Map<THREE.Material, THREE.Material> {
  let m = cleanSets.get(pack);
  if (!m) { m = new Map(); cleanSets.set(pack, m); }
  return m;
}

interface Slot { act: THREE.AnimationAction; meta: ClipMeta; w: number; tgt: number; t: number; free: boolean; rate: number; playing: boolean }

// Each attack: its clip and the sim's wind-up (the strike lands at its end) and recovery, from the procedural timings.
const ATTACK: Record<string, { clip: string; alt?: string; wind: number; rec: number; end: number }> = {
  shove: { clip: 'two-hand-blast', wind: T.shoveWind, rec: 0.32, end: T.shoveWind + 0.32 },
  bat: { clip: 'two-handed-horizontal-swing', wind: T.batWind, rec: 0.36, end: T.batWind + 0.36 },
  throw: { clip: 'throw-ball', wind: T.ballWind, rec: 0.3, end: T.ballWind + 0.3 },
  jabL: { clip: 'fighting-left-jab', wind: T.jabWind, rec: T.jabRecover, end: T.jabWind + T.jabRecover },
  jabR: { clip: 'fighting-right-jab', wind: T.jabWind, rec: T.jabRecover, end: T.jabWind + T.jabRecover },
  hay: { clip: 'melee-hook', wind: T.haymakerWind, rec: T.haymakerRecover, end: T.haymakerWind + T.haymakerRecover },
  blast: { clip: 'two-hand-blast', wind: 0.14, rec: 0.32, end: 0.46 },
  noodle: { clip: 'two-handed-horizontal-swing', alt: 'two-handed-overhead-slam', wind: T.noodleWind, rec: 0.24, end: T.noodleWind + 0.24 },
  homer: { clip: 'two-handed-horizontal-swing', wind: 0.1, rec: 0.5, end: 0.6 },
  lob: { clip: 'overhandthrow', wind: T.gunkWind, rec: 0.32, end: T.gunkWind + 0.32 },
  scatter: { clip: 'throw-ball', wind: T.marblesWind, rec: 0.3, end: T.marblesWind + 0.3 },
};
// taunts are show-offs, never put-downs (no 'insult' or 'angry': this is a kids' show)
const TAUNT = ['dance-arm-pump', 'dance-simple', 'victory-fist-pump', 'dab'];

export class SkinnedKid {
  /** child of the rig root: turns the pack's +Z-forward into the rig's +X-forward, carries spin and squash */
  readonly holder = new THREE.Group();
  /** the procedural forearm frame, placed in the right fist: gadget props hang here unchanged */
  readonly handR = new THREE.Group();
  /** the procedural torso frame on the upper back: backpack, haul, spare balloons */
  readonly back = new THREE.Group();
  /** centre of the head (fx: dizzy stars, gunk drips) */
  readonly headC = new THREE.Object3D();
  readonly gunkU: GunkUniforms;
  readonly tagY: number;
  readonly pack: KidPack;
  compiled = false; // shaders built (the swap waits for it, so nothing hitches)
  /** dev review: hold this clip at this time instead of what the state machine picks */
  forceClip: { name: string; t: number } | null = null;
  live = false;     // shown instead of the procedural body
  posed = false;
  private scene: THREE.Object3D;
  private lod0: THREE.SkinnedMesh[] = []; private lod1: THREE.SkinnedMesh[] = []; private casters: THREE.SkinnedMesh[] = [];
  private mixer: THREE.AnimationMixer;
  private bones = new Map<string, THREE.Object3D>();
  private B: Record<string, THREE.Object3D> = {};
  private slots = new Map<string, Slot>();
  private flinch = new Map<string, THREE.AnimationAction>();
  private layers = new Map<string, PoseLayer>();
  private mats: THREE.Material[] = [];
  private swaps: { mesh: THREE.SkinnedMesh; clean: THREE.Material; own: THREE.Material }[] = [];
  private gunkOn = false;
  private sphere = new THREE.Sphere(new THREE.Vector3(0, 0.75, 0), 1.15);
  private id: number;
  private fade = 12;
  private phase = 0; private dtAcc = 0; private frame = 0;
  private lod = -1; private shadowOn = true;
  private lastState = ''; private stateT = 0; private endT = -1; private shotT = 9; private lastRecoil = 0;
  private idleVar = ''; private idleVarT = 0; private nextVar: number;
  private faceCur = new Float32Array(FACE.length); private faceTgt = new Float32Array(FACE.length);
  private faceIdx: number[] = [];
  private blinkT = 0; private blinkNext: number; private happyT = 9; private squash = 0;
  private hipYaw = 0;

  constructor(pack: KidPack, id: number) {
    this.pack = pack; this.id = id;
    this.nextVar = 5 + ((id * 7) % 6);
    this.blinkNext = 2 + ((id * 13) % 7) * 0.5;
    this.scene = cloneSkinned(pack.scene);
    this.holder.rotation.y = Math.PI / 2;
    this.holder.add(this.scene);
    this.gunkU = gunkUniforms(pack.headTop);
    this.tagY = Math.max(1.85, pack.headTop + 0.42);
    // skin, hair and cloth: the pack's clean set, plus a per-kid copy for the gunk uniform (same program); eyes and
    // lashes are always shared
    const clean = cleanSet(pack), own = new Map<THREE.Material, THREE.Material>();
    const gunkable = (m: THREE.Material) => { const part = partOf(m); return part === 'skin' || part === 'hair' || part === 'cloth'; };
    const cleanOf = (m: THREE.Material) => {
      let c = clean.get(m);
      if (!c) { c = gunkable(m) ? addGunk(copyPatches(m, m.clone()), gunkUniforms(pack.headTop)) : m; clean.set(m, c); }
      return c;
    };
    const ownOf = (m: THREE.Material) => {
      let c = own.get(m);
      if (!c) { c = gunkable(m) ? addGunk(copyPatches(m, m.clone()), this.gunkU) : cleanOf(m); if (c !== cleanOf(m)) this.mats.push(c); own.set(m, c); }
      return c;
    };
    let skel: THREE.Skeleton | null = null;
    this.scene.traverse(o => {
      if ((o as THREE.Bone).isBone) this.bones.set(o.name, o);
      const m = o as THREE.SkinnedMesh;
      if (!m.isSkinnedMesh) return;
      const src = m.material as THREE.Material; // glTF primitives carry one material each
      this.swaps.push({ mesh: m, clean: cleanOf(src), own: ownOf(src) });
      m.material = cleanOf(src);
      const path = (m.parent ? m.parent.name : '') + '/' + m.name;
      (/LOD1/i.test(path) ? this.lod1 : this.lod0).push(m);
      // one skeleton for every primitive: one bone-texture upload a frame instead of one per material
      if (!skel) skel = m.skeleton; else m.skeleton = skel;
      m.boundingSphere = this.sphere; // follows the pelvis: culling that never pops a limb, no per-frame vertex scan
      const part = partOf(src);
      m.castShadow = part === 'skin' || part === 'cloth' || part === 'hair';
      if (m.castShadow) this.casters.push(m);
      m.receiveShadow = true;
    });
    for (const n of ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r']) {
      const b = this.bones.get(n); if (b) this.B[n] = b;
    }
    const faceMesh = this.lod0.find(m => m.morphTargetDictionary && Object.keys(m.morphTargetDictionary).length);
    if (faceMesh) for (const k of FACE) this.faceIdx.push(faceMesh.morphTargetDictionary![k] ?? -1);
    this.mixer = new THREE.AnimationMixer(this.scene);
    for (const [n, c] of pack.additive) {
      const a = this.mixer.clipAction(c); a.blendMode = THREE.AdditiveAnimationBlendMode; a.weight = 0; a.timeScale = 0; this.flinch.set(n, a);
    }
    const arms = armMask(['l', 'r'], 0.6);
    for (const n of ['pistol-aim-neutral', 'pistol-shoot', 'push', 'pickup-table']) {
      const c = pack.clips.get(n); if (c) this.layers.set(n, new PoseLayer(c, this.bones, arms));
    }
    const fist = pack.clips.get('fighting-idle');
    if (fist) this.layers.set('fist', new PoseLayer(fist, this.bones, fingerMask('r')));
    this.mountFrames();
    this.setLod(0);
  }

  // Frames for the procedural props, measured on the bind pose: the right fist and the upper back.
  private mountFrames() {
    this.scene.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.scene.matrixWorld).invert();
    const P = (n: string) => { const b = this.bones.get(n); return b ? new THREE.Vector3().setFromMatrixPosition(b.matrixWorld).applyMatrix4(inv) : null; };
    const local = (bone: THREE.Object3D, M: THREE.Matrix4, into: THREE.Object3D) => {
      const bw = new THREE.Matrix4().copy(bone.matrixWorld).premultiply(inv).invert();
      M.premultiply(bw).decompose(into.position, into.quaternion, into.scale);
      bone.add(into);
    };
    const hand = this.B.hand_r, h = P('hand_r'), mid = P('middle_01_r'), idx = P('index_01_r'), pinky = P('pinky_01_r');
    if (hand && h && mid && idx && pinky) {
      const f = mid.clone().sub(h).normalize();                                                  // along the fingers
      const l = idx.clone().sub(pinky); l.addScaledVector(f, -l.dot(f)).normalize();             // across the knuckles, to the thumb side
      const palm = new THREE.Vector3().crossVectors(l, f);                                       // out of the palm (right hand)
      // procedural forearm frame: +X out of the thumb side of the fist, +Y back up the arm, +Z the back of the hand
      const R = new THREE.Matrix4().makeBasis(l, f.clone().negate(), palm.clone().negate());
      const S = 0.82, K_HAND = 0.215;                                                            // gadgets scaled to a real kid's hand
      const grip = h.clone().addScaledVector(f, 0.05).addScaledVector(palm, 0.022);
      const o = grip.addScaledVector(f, -K_HAND * S);                                            // the frame's origin sits up the forearm
      local(hand, new THREE.Matrix4().compose(o, new THREE.Quaternion().setFromRotationMatrix(R), new THREE.Vector3(S, S, S)), this.handR);
    }
    const sp = this.B.spine_03, s1 = P('spine_01'), s3 = P('spine_03');
    if (sp && s1 && s3) {
      // the back surface between the shoulder blades, from the clothes in the bind pose
      let backZ = s3.z - 0.07;
      {
        let zb = 1e9;
        for (const m of this.lod1.length ? this.lod1 : this.lod0) {
          const pos = m.geometry.getAttribute('position');
          for (let i = 0; i < pos.count; i++) {
            const y = pos.getY(i);
            if (y < s3.y || y > s3.y + 0.15 || Math.abs(pos.getX(i)) > 0.06) continue;
            zb = Math.min(zb, pos.getZ(i));
          }
        }
        if (zb < 1e8) backZ = zb;
      }
      // procedural torso frame: +X forward (+Z here), +Y up, +Z the kid's right (-X here); the pack is scaled to the
      // kid and its front face (0.158 behind the frame origin) rests on the back
      const S = 0.66;
      const R = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0));
      const o = new THREE.Vector3(0, s1.y + 0.035, backZ - 0.008 + 0.158 * S);
      local(sp, new THREE.Matrix4().compose(o, new THREE.Quaternion().setFromRotationMatrix(R), new THREE.Vector3(S, S, S)), this.back);
    }
    if (this.B.head) { this.headC.position.set(0, 0.09, 0.02); this.B.head.add(this.headC); }
  }

  private setLod(l: number) {
    if (l === this.lod) return;
    this.lod = l;
    for (const m of this.lod0) m.visible = l === 0;
    for (const m of this.lod1) m.visible = l === 1;
  }
  get lodLevel() { return this.lod; }

  // ---------- clips ----------
  private meta(n: string): ClipMeta { return kidLib.meta.get(n) ?? { ...DEF_META, dur: this.pack.clips.get(n)?.duration ?? 1 }; }
  private slot(n: string): Slot | null {
    let s = this.slots.get(n);
    if (!s) {
      const c = this.pack.clips.get(n);
      if (!c) return null;
      const act = this.mixer.clipAction(c);
      act.timeScale = 0; act.weight = 0;
      s = { act, meta: this.meta(n), w: 0, tgt: 0, t: 0, free: true, rate: 1, playing: false };
      this.slots.set(n, s);
    }
    return s;
  }
  /** Ask for clip n at weight w this frame: at time t (seconds), or running free at `rate` when t is undefined. */
  private want(n: string, w: number, t?: number, rate = 1): boolean {
    const s = this.slot(n);
    if (!s) return false;
    if (s.w < 0.002 && s.tgt <= 0 && t === undefined) s.t = s.meta.loop ? (this.id * 0.37) % s.meta.dur : 0; // a fresh start
    s.tgt += w;
    if (t !== undefined) { s.t = clamp(t, 0, s.meta.dur - 1e-3); s.free = false; } else { s.free = true; s.rate = rate; }
    return true;
  }
  /** Sim time a (since the move began) to clip time, so the clip's strike frame lands at the end of the wind-up. */
  private retime(n: string, a: number, wind: number, rec: number, maxRate = 2.4): number {
    const m = this.meta(n), tc = Math.min(m.contact, m.dur);
    const s0 = Math.max(0, tc - wind * maxRate);
    if (a < wind) return s0 + (tc - s0) * (a / Math.max(1e-3, wind));
    const k = clamp((m.dur - tc) / Math.max(0.05, rec), 0.6, maxRate);
    return Math.min(m.dur - 1e-3, tc + (a - wind) * k);
  }

  // ---------- per frame ----------
  /** Returns true when the skeleton was posed this frame (otherwise it holds the last pose and moves with the root). */
  update(c: KidFrame): boolean {
    const { s, r } = c;
    this.frame++;
    this.dtAcc += c.dt;
    if (s.state !== this.lastState) { this.lastState = s.state; this.stateT = 0; } else this.stateT += c.dt;
    if (c.w.ms.phase === 'ended') this.endT = this.endT < 0 ? 0 : this.endT + c.dt; else this.endT = -1;
    if (r.recoil > this.lastRecoil + 0.5) this.shotT = 0; else this.shotT += c.dt;
    this.lastRecoil = r.recoil;
    this.happyT += c.dt;
    this.setLod(c.lod1 ? 1 : 0);
    if (c.shadow !== this.shadowOn) { this.shadowOn = c.shadow; for (const m of this.casters) m.castShadow = c.shadow; }
    this.gunkU.kidGunk.value = r.gunk;
    const gunked = r.gunk > 0.002;
    if (gunked !== this.gunkOn) { this.gunkOn = gunked; for (const x of this.swaps) x.mesh.material = gunked ? x.own : x.clean; }
    this.holderPose(c);
    if (this.posed && (this.frame + this.id) % Math.max(1, c.every) !== 0) return false;
    const dt = this.dtAcc; this.dtAcc = 0;
    this.choose(c, dt);
    this.blend(dt);
    this.flinches(c);
    this.mixer.update(0);
    this.post(c);
    if (c.face && this.lod === 0) this.faceUpdate(c, dt);
    this.posed = true;
    return true;
  }

  /** The culling sphere around the pelvis, in mesh space; call once the root's world matrix is current. */
  updateBounds() {
    const p = this.B.pelvis, m0 = this.lod0[0] ?? this.lod1[0];
    if (!p || !m0) return;
    _m.copy(m0.matrixWorld).invert();
    this.sphere.center.setFromMatrixPosition(p.matrixWorld).applyMatrix4(_m);
  }

  private holderPose(c: KidFrame) {
    const { s, r } = c;
    // slapstick at the root: the turntable spin from slips, rams and the homer, side-on for a cocked bat, impact squash
    const spin = r.spin + (s.charge > 0 && s.gadget?.kind === 'bat' && !s.hands ? r.cur[SPIN] : 0);
    this.holder.rotation.y = Math.PI / 2 + spin;
    let sq = 0;
    if (r.hurtT < 0.22) sq = Math.max(sq, 0.1 * (1 - r.hurtT / 0.22));
    if (r.landT < 0.18) sq = Math.max(sq, 0.09 * (1 - r.landT / 0.18));
    if (s.state === 'cart' && r.lurchT < 0.34) sq = Math.max(sq, 0.05 * (1 - r.lurchT / 0.34));
    this.squash += (sq - this.squash) * Math.min(1, c.dt * 30);
    const q = this.squash;
    this.holder.scale.set(1 + q * 0.4, 1 - q, 1 + q * 0.4);
    // the seat of a ride-on, a skim above the floor in a flying tackle, a lunge behind a charged shove
    let y = 0, x = 0;
    if (s.state === 'ride') { y = 0.47 - this.meta(s.speed > 0.6 ? 'driving' : 'sitting-idle').pelvisY; x = -0.16; }
    else if (this.isDiving(c)) y = 0.38 - this.meta('flying-forward-super').pelvisY;
    else if (r.anim === 'blast' && r.animT < 0.46) x = 0.25 * Math.sin(Math.min(1, r.animT / 0.3) * Math.PI);
    const k = Math.min(1, c.dt * 18);
    this.holder.position.x += (x - this.holder.position.x) * k;
    this.holder.position.y += (y - this.holder.position.y) * k;
  }
  private isDiving(c: KidFrame) { return c.s.state !== 'ko' && (c.s.tackleT > 0 || (c.r.anim === 'tackle' && c.r.animT < T.tackleTime)); }

  // ---------- choosing the base pose ----------
  private choose(c: KidFrame, dt: number) {
    if (this.forceClip) { this.fade = 1000; this.want(this.forceClip.name, 1, this.forceClip.t); return; }
    const { s, r, w, time } = c;
    const ended = w.ms.phase === 'ended';
    const down = s.downT > 0 && s.state !== 'ko' && s.state !== 'out';
    this.fade = 12;
    this.idleTick(dt);

    // knocked out, eliminated
    if (s.state === 'ko') {
      const clip = this.id % 2 ? 'death-b' : 'death-a', m = this.meta(clip);
      this.fade = 10; this.want(clip, 1, Math.min(m.dur - 1e-3, this.stateT * 1.25));
      return;
    }
    if (s.state === 'out') {
      const m = this.meta('death-b');
      if (this.stateT < m.dur + 0.3) { this.fade = 10; this.want('death-b', 1, Math.min(m.dur - 1e-3, this.stateT)); }
      else { this.fade = 4; this.want('sit-ground-crying', 1); }
      return;
    }
    // results: winners celebrate, the podium claps, everyone else sulks
    if (ended && s.state !== 'ride') {
      const win = w.ms.winners.includes(s.id);
      this.fade = 6;
      if (win) {
        const v = this.id % 2 ? 'victory-fist-pump' : 'victory', mv = this.meta(v);
        if (this.endT < mv.dur) this.want(v, 1, this.endT);
        else this.want(this.id % 2 ? 'dance-arm-pump' : 'cheer-two-arms', 1);
      } else if (s.place > 0 && s.place <= 3) this.want('clapping', 1);
      else this.want('idle-foldarms', 1, Math.min(this.meta('idle-foldarms').dur * 0.55, Math.max(0, this.endT)));
      return;
    }

    // flying tackle, the belly-flop, knockdowns and the scramble back up
    if (this.isDiving(c)) { this.fade = 22; this.want('flying-forward-super', 1); return; }
    if (r.prone > 0 || (down && r.downKind === 'face')) {
      const left = down ? s.downT : r.prone;
      this.fade = 14;
      if (left > 0.28) this.want('death-a', 1, this.meta('death-a').dur - 1e-3);
      else this.want('tired-hunched', 1);
      return;
    }
    if (down) {
      const age = r.downAge, left = s.downT;
      if (left < 0.32 && age > 0.3) { this.getUp(1 - left / 0.32, 0); return; }
      if (r.downKind === 'slip') {
        const ms = this.meta('slide-start');
        this.fade = 18;
        if (age < 0.35) this.want('slide-start', 1, (age / 0.35) * ms.dur);
        else this.want('slide', 1);
      } else {
        const mk = this.meta('hit-knockback');
        this.fade = 20;
        this.want('hit-knockback', 1, Math.min(mk.dur - 1e-3, (age / 0.5) * mk.dur * (s.z > 0.35 ? 0.6 : 1)));
      }
      return;
    }
    if (r.upT < 0.4 && s.speed < 1.2) { this.getUp(1, r.upT); return; }

    // a broken guard, a long stun
    if (r.staggerT < T.guardBreakStun || (s.stun > 0.4 && s.state === 'foot')) { this.fade = 14; this.want('dizzy', 1, undefined, 1.4); return; }

    // riding, pushing
    if (s.state === 'ride') { this.fade = 8; this.want(s.speed > 0.6 ? 'driving' : 'sitting-idle', 1); return; }
    if (s.state === 'cart') { this.loco(s.speed, 0, dt, true); return; }

    // taunts
    const tt = s.tauntT > 0 ? T.tauntTime - s.tauntT : r.tauntT;
    if (tt >= 0 && s.state === 'foot' && s.stun <= 0) {
      const n = TAUNT[(s.tauntT > 0 ? s.tauntN : r.tauntN) & 3], m = this.meta(n);
      const rate = clamp(m.dur / 1.15, 1, 1.8);
      this.fade = 16; this.want(n, 1, Math.min(m.dur - 1e-3, tt * rate));
      return;
    }

    // one-shot attacks, retimed onto the sim's windows
    const atk = ATTACK[r.anim];
    if (atk && r.animT < atk.end) {
      const a = r.animT;
      let clip = atk.alt && r.side < 0 ? atk.alt : atk.clip;
      if (!this.pack.clips.has(clip)) clip = atk.clip;
      this.fade = r.anim === 'homer' || r.anim === 'bat' ? 24 : 30;
      if (r.anim === 'hay' && a > atk.wind + 0.16 && this.pack.clips.has('melee-hook-rec')) {
        const mr = this.meta('melee-hook-rec');
        this.want('melee-hook-rec', 1, ((a - atk.wind - 0.16) / Math.max(0.1, atk.end - atk.wind - 0.16)) * mr.dur);
      } else this.want(clip, 1, this.retime(clip, a, atk.wind, atk.rec));
      return;
    }

    // holding a charge: bat cocked at the top of the backswing, or crouched and loading a two-hand shove
    if (s.charge > 0 && s.state === 'foot') {
      this.fade = 14;
      if (s.gadget?.kind === 'bat' && !s.hands) {
        const m = this.meta('two-handed-horizontal-swing');
        this.want('two-handed-horizontal-swing', 1, m.contact * 0.55 + Math.sin(time * 9) * 0.03);
      } else {
        const m = this.meta('power-up'), k = clamp(s.charge / T.chargeMax, 0, 1);
        this.want('power-up', 1, m.contact * (0.35 + 0.65 * k));
      }
      return;
    }

    // sustained interactions
    const act = s.act;
    if (act && s.state === 'foot') {
      const k = act.kind;
      this.fade = 10;
      if (k === 'sweep' || k === 'load' || k === 'binload') { const m = this.meta('pickup-table'); this.want('pickup-table', 1, Math.min(m.dur - 1e-3, m.contact * 0.6 + r.grabT * 1.6)); }
      else if (k === 'build' || k === 'dismantle') { const m = this.meta('pick-up'); this.want('pick-up', 1, clamp(m.contact + Math.sin(time * 15) * 0.12, 0, m.dur)); }
      else this.want('interact', 1);
      return;
    }
    if (s.dodgeT > 0) { this.fade = 30; this.want('shield-dash-rm', 1, 0.05 + (1 - s.dodgeT / T.dodgeTime) * 0.35); return; }
    if (s.vaultT > 0) { this.fade = 24; const m = this.meta('jump-start'); this.want('jump-start', 1, m.dur * (0.45 + 0.35 * (1 - s.vaultT / T.vaultTime))); return; }
    if (s.state === 'foot' && s.vz < -1.5) { this.fade = 10; this.want('freefall', 1); return; }
    if (s.brace) { this.fade = 14; if (s.speed > 0.5) this.loco(s.speed, wrapAngle(s.moveYaw - s.yaw), dt); else this.want('defend', 1); return; }

    // moving and standing
    const fight = (!!s.gadget && !s.hands) || s.comboT > 0 || r.hurtT < 1.6 || (r.anim in ATTACK && r.animT < 1.4) || s.aiming;
    if (s.speed > 0.3) { this.loco(s.speed, wrapAngle(s.moveYaw - s.yaw), dt); return; }
    this.fade = fight ? 10 : 5;
    if (fight) { this.want('fighting-idle', 1); return; }
    if (this.idleVar) {
      const m = this.meta(this.idleVar);
      if (this.idleVarT < m.dur * (this.idleVar === 'idle-foldarms' ? 1.6 : 1)) { this.want(this.idleVar, 1); return; }
      this.idleVar = '';
    }
    this.want('idle-a', 1);
  }

  private getUp(u: number, after: number) {
    const m = this.meta('laytoidle');
    this.fade = 16;
    // from lying back to nearly standing while downT runs out, then the rest quickly
    const t = after > 0 ? 0.86 * m.dur + after * 0.9 : (0.25 + 0.61 * clamp(u, 0, 1)) * m.dur;
    this.want('laytoidle', 1, Math.min(m.dur - 1e-3, t));
  }

  private idleTick(dt: number) {
    if (this.idleVar) { this.idleVarT += dt; return; }
    this.nextVar -= dt;
    if (this.nextVar <= 0) {
      this.idleVar = (this.id + Math.floor(this.frame / 97)) % 2 ? 'idle-shakeoff' : 'idle-foldarms';
      this.idleVarT = 0; this.nextVar = 7 + ((this.id * 5 + this.frame) % 9);
    }
  }

  /** Walk / jog / sprint blended by speed, their cycles phase-locked so the feet never stutter between them. */
  private loco(v: number, rel: number, dt: number, cart = false) {
    const back = Math.abs(rel) > 2.2;
    this.hipYaw = cart || v < 0.5 ? 0 : clamp(back ? wrapAngle(rel - Math.PI) : rel, -1.0, 1.0);
    const sp = (n: string, d: number) => this.meta(n).speed || d;
    const vw = sp('walk', 0.62), vj = sp('jog', 3.65), vs = sp('sprint', 5.47);
    let ww = 0, wj = 0, ws = 0;
    if (v < 1.1) ww = 1; else if (v < 1.9) { wj = (v - 1.1) / 0.8; ww = 1 - wj; }
    else if (v < 3.9) wj = 1; else if (v < 4.8) { ws = (v - 3.9) / 0.9; wj = 1 - ws; } else ws = 1;
    const rate = (vv: number) => clamp(v / vv, 0.55, 1.6);
    const f = (ww ? ww * rate(vw) / this.meta('walk').dur : 0) + (wj ? wj * rate(vj) / this.meta('jog').dur : 0) + (ws ? ws * rate(vs) / this.meta('sprint').dur : 0);
    this.phase = (this.phase + (back ? -f : f) * dt + 4) % 1;
    const at = (n: string) => { const m = this.meta(n); return ((this.phase + m.phase0) % 1) * m.dur; };
    this.fade = 9;
    const idleW = clamp(1 - (v - 0.3) / 0.5, 0, 1); // ease out of standing over the first half metre per second
    if (idleW > 0) {
      if (cart) this.want('push', idleW, 0.4);
      else this.want('idle-a', idleW);
    }
    const k = 1 - idleW;
    if (ww && k) this.want('walk', ww * k, at('walk'));
    if (wj && k) this.want('jog', wj * k, at('jog'));
    if (ws && k) this.want('sprint', ws * k, at('sprint'));
  }

  private blend(dt: number) {
    const k = 1 - Math.exp(-this.fade * dt);
    let sum = 0, top: Slot | null = null;
    for (const s of this.slots.values()) {
      if (s.free) s.t = s.meta.loop ? (s.t + dt * s.rate) % s.meta.dur : Math.min(s.meta.dur - 1e-3, s.t + dt * s.rate);
      s.w += (s.tgt - s.w) * k;
      if (s.tgt <= 0 && s.w < 0.004) s.w = 0;
      sum += s.w;
      if (!top || s.tgt > top.tgt) top = s;
    }
    if (sum < 1e-4 && top) { top.w = 1; sum = 1; }
    for (const s of this.slots.values()) {
      const w = s.w / sum;
      if (w > 0) {
        if (!s.playing) { s.act.play(); s.playing = true; }
        s.act.weight = w; s.act.time = s.t;
      } else if (s.playing) { s.act.stop(); s.playing = false; }
      s.tgt = 0;
    }
  }

  /** Additive flinch: the head snaps back from punches, the chest folds from everything else. */
  private flinches(c: KidFrame) {
    const { s, r } = c;
    const down = s.downT > 0 || r.prone > 0 || s.state === 'ko' || s.state === 'out' || this.isDiving(c);
    const head = r.hurtK === 'jab' || r.hurtK === 'haymaker' || r.hurtK === 'noodle' || r.hurtK === 'dodgeball';
    for (const [n, a] of this.flinch) {
      const d = a.getClip().duration;
      const on = !down && r.hurtT < d && (n === 'hit-head') === head;
      const wgt = on ? Math.min(1, (d - r.hurtT) / 0.12) : 0;
      if (wgt > 0) { if (!a.isRunning()) a.play(); a.weight = wgt * 0.9; a.time = Math.min(r.hurtT, d - 1e-3); }
      else if (a.isRunning()) a.stop();
    }
  }

  // ---------- layers after the mixer ----------
  private post(c: KidFrame) {
    const { s, r } = c;
    const B = this.B;
    const down = s.downT > 0 || r.prone > 0 || s.state === 'ko' || s.state === 'out' || this.isDiving(c);
    // hips toward the direction of travel, the chest stays on the facing
    if (Math.abs(this.hipYaw) > 0.01 && B.pelvis && !down) {
      const h = -this.hipYaw;
      rotateWorld(B.pelvis, UP, h);
      if (B.spine_01) rotateWorld(B.spine_01, UP, -h * 0.4);
      if (B.spine_02) rotateWorld(B.spine_02, UP, -h * 0.3);
      if (B.spine_03) rotateWorld(B.spine_03, UP, -h * 0.3);
    }
    this.hipYaw *= 0.9;

    const armed = s.gadget && !s.hands ? s.gadget.kind : '';
    const inAttack = r.anim in ATTACK && r.animT < (ATTACK[r.anim]?.end ?? 0);
    const busy = s.state !== 'foot' || down || inAttack || s.charge > 0 || !!s.act || s.tauntT > 0;
    // whatever is in the hand is held in a fist
    if (armed && armed !== 'blaster' && !down) this.layers.get('fist')?.apply(0, 1);
    // blaster: arms up on the aim, a kick on every shot
    if (armed === 'blaster' && !busy) {
      const up = s.aiming || s.fireCd > 0 || s.cmd.attack ? 1 : 0.45;
      this.layers.get('pistol-aim-neutral')?.apply(0, up);
      const shoot = this.layers.get('pistol-shoot');
      if (shoot && this.shotT < 0.45) shoot.apply(this.shotT, Math.min(1, (0.45 - this.shotT) / 0.15));
      this.aim(c, 1);
    } else if (s.state === 'foot' && !busy) this.aim(c, 0.35);
    // grab: a quick reach
    if (!s.act && r.grabT < 0.25 && s.state === 'foot' && !down) {
      const L = this.layers.get('pickup-table'), m = this.meta('pickup-table');
      L?.apply(m.contact, Math.sin((r.grabT / 0.25) * Math.PI) * 0.8);
    }
    // cart: arms forward, weight into the bar, then the hands onto the real handle
    if (s.state === 'cart' && c.cart) {
      const lean = clamp(s.speed / 8, 0, 1);
      this.layers.get('push')?.apply(0.4, 1);
      if (B.spine_02) this.pitch(B.spine_02, 0.1 + 0.16 * lean + (r.boostT < 0.42 ? 0.12 : 0) + (r.lurchT < 0.34 ? 0.25 * (1 - r.lurchT / 0.34) : 0));
      // wrists just behind and above the bar so the fingers wrap it
      _hr.set(-0.62 - 0.07, 1.016 + 0.03, 0.15).applyMatrix4(c.cart);
      _hl.set(-0.62 - 0.07, 1.016 + 0.03, -0.15).applyMatrix4(c.cart);
      if (B.upperarm_r && B.lowerarm_r && B.hand_r) twoBoneIK(B.upperarm_r, B.lowerarm_r, B.hand_r, _hr, this.pole('r'), 1);
      if (B.upperarm_l && B.lowerarm_l && B.hand_l) twoBoneIK(B.upperarm_l, B.lowerarm_l, B.hand_l, _hl, this.pole('l'), 1);
    }
    // hands never sink into the floor (slides, getting up, lying about)
    if (down || r.upT < 0.5) {
      const floor = this.holder.parent ? this.holder.parent.getWorldPosition(_v2).y : 0;
      for (const sd of ['l', 'r'] as const) {
        const hand = B['hand_' + sd], fore = B['lowerarm_' + sd], up = B['upperarm_' + sd];
        if (!hand || !fore || !up) continue;
        hand.getWorldPosition(_v);
        if (_v.y < floor + 0.035) { _v.y = floor + 0.035; twoBoneIK(up, fore, hand, _v, null, 1); }
      }
    }
    // the head turns toward the aim
    if (!down && B.head && B.neck_01 && s.state !== 'ride') {
      const rel = -clamp(wrapAngle(s.aimYaw - s.yaw), -1.1, 1.1) * 0.8;
      const k = s.tauntT > 0 || inAttack ? 0.3 : 1;
      rotateWorld(B.neck_01, UP, rel * 0.4 * k);
      rotateWorld(B.head, UP, rel * 0.6 * k);
    }
  }

  /** Turn the chest toward the aim (the blaster's upper-body aim). */
  private aim(c: KidFrame, k: number) {
    const rel = -clamp(wrapAngle(c.s.aimYaw - c.s.yaw), -0.9, 0.9) * 0.5 * k;
    if (Math.abs(rel) < 0.005) return;
    if (this.B.spine_02) rotateWorld(this.B.spine_02, UP, rel * 0.45);
    if (this.B.spine_03) rotateWorld(this.B.spine_03, UP, rel * 0.55);
  }
  /** Bend a spine bone forward by angle a (radians): about the kid's left axis (+X in the pack). */
  private pitch(bone: THREE.Object3D, a: number) {
    this.scene.getWorldQuaternion(_q);
    rotateWorld(bone, _v3.set(1, 0, 0).applyQuaternion(_q).normalize(), a);
  }
  private pole(sd: 'l' | 'r'): THREE.Vector3 {
    this.B['upperarm_' + sd].getWorldPosition(_v2);
    this.scene.getWorldQuaternion(_q);
    // elbows go down, back and out
    return _v2.add(_v.set(sd === 'r' ? -0.25 : 0.25, -0.35, -0.2).applyQuaternion(_q));
  }

  // ---------- face ----------
  /** Something good happened (scored, grabbed loot): smile for a moment. */
  cheer() { this.happyT = 0; }

  private faceUpdate(c: KidFrame, dt: number) {
    if (!this.faceIdx.length) return;
    const { s, r, w } = c;
    const t = this.faceTgt; t.fill(0);
    const set = (k: FaceKey, v: number) => { t[F[k]] = v; };
    const both = (a: FaceKey, b: FaceKey, v: number) => { t[F[a]] = v; t[F[b]] = v; };
    const down = s.downT > 0 || r.prone > 0.05;
    const ended = w.ms.phase === 'ended';
    const taunt = s.tauntT > 0 || r.tauntT >= 0;
    // resting: a gentle smile, soft eyes, relaxed brows (a pack that bakes its own resting face gets only REST_BAKED)
    const rest = this.pack.restBaked ? REST_BAKED : REST_PLAIN;
    for (const k in rest) t[F[k as FaceKey]] = rest[k as FaceKey]!;
    const effort = !!s.act || s.speed > 6.2 || s.charge > 0 || s.comboT > 0 || s.tackleT > 0 || (r.anim in ATTACK && r.animT < 0.5);
    if (s.state === 'ko') { both('eyeBlinkLeft', 'eyeBlinkRight', 0.92); set('jawOpen', 0.22); set('browInnerUp', 0.3); both('mouthSmileLeft', 'mouthSmileRight', 0); }
    else if (s.state === 'out' || (ended && !w.ms.winners.includes(s.id) && !(s.place > 0 && s.place <= 3))) {
      both('mouthFrownLeft', 'mouthFrownRight', 0.75); set('browInnerUp', 0.85); both('eyeBlinkLeft', 'eyeBlinkRight', 0.22); both('mouthSmileLeft', 'mouthSmileRight', 0);
    } else if (ended) {
      both('mouthSmileLeft', 'mouthSmileRight', 1); set('jawOpen', 0.32); both('eyeSquintLeft', 'eyeSquintRight', 0.4); both('browOuterUpLeft', 'browOuterUpRight', 0.45);
    } else if (r.hurtT < 0.45) {
      both('eyeSquintLeft', 'eyeSquintRight', 0.8); both('mouthFrownLeft', 'mouthFrownRight', 0.6); set('jawOpen', 0.25); set('browInnerUp', 0.6);
      both('mouthSmileLeft', 'mouthSmileRight', 0); both('eyeBlinkLeft', 'eyeBlinkRight', 0.3);
    } else if (down || s.stun > 0 || r.staggerT < T.guardBreakStun) {
      const wob = Math.sin(c.time * 5 + this.id);
      set('eyeBlinkLeft', 0.42 + 0.15 * wob); set('eyeBlinkRight', 0.42 - 0.1 * wob); set('jawOpen', 0.18); set('mouthFunnel', 0.25); set('browInnerUp', 0.5);
      both('mouthSmileLeft', 'mouthSmileRight', 0);
    } else if (taunt) {
      const n = (s.tauntT > 0 ? s.tauntN : r.tauntN) & 3;
      if (n === 0) { set('mouthSmileLeft', 0.85); set('mouthSmileRight', 0.6); set('browOuterUpLeft', 0.5); both('eyeSquintLeft', 'eyeSquintRight', 0.3); }
      else if (n === 3) { both('mouthSmileLeft', 'mouthSmileRight', 0.9); set('jawOpen', 0.45); both('eyeSquintLeft', 'eyeSquintRight', 0.6); }
      else { both('mouthSmileLeft', 'mouthSmileRight', 0.8); both('browOuterUpLeft', 'browOuterUpRight', 0.35); }
    } else if (effort) {
      both('browDownLeft', 'browDownRight', 0.65); both('mouthStretchLeft', 'mouthStretchRight', 0.4); set('jawOpen', 0.08); both('eyeSquintLeft', 'eyeSquintRight', 0.3);
      both('mouthSmileLeft', 'mouthSmileRight', 0);
    } else if (this.happyT < 1.2) {
      both('mouthSmileLeft', 'mouthSmileRight', 0.75); both('eyeSquintLeft', 'eyeSquintRight', 0.35); set('jawOpen', 0.1);
    }
    // blinks every 2-6 s; eyes already shut skip them
    this.blinkT += dt;
    if (this.blinkT > this.blinkNext) { this.blinkT = 0; this.blinkNext = 2 + ((this.id * 37 + Math.floor(c.time * 7)) % 41) / 10; }
    const bl = this.blinkT < 0.14 ? Math.sin((this.blinkT / 0.14) * Math.PI) : 0;
    t[F.eyeBlinkLeft] = Math.max(t[F.eyeBlinkLeft], bl); t[F.eyeBlinkRight] = Math.max(t[F.eyeBlinkRight], bl);
    const cur = this.faceCur, kf = 1 - Math.exp(-14 * dt), kb = 1 - Math.exp(-60 * dt);
    for (let i = 0; i < cur.length; i++) cur[i] += (t[i] - cur[i]) * (i <= 1 ? kb : kf);
    for (const m of this.lod0) {
      const inf = m.morphTargetInfluences;
      if (!inf) continue;
      for (let i = 0; i < this.faceIdx.length; i++) { const j = this.faceIdx[i]; if (j >= 0) inf[j] = cur[i]; }
    }
  }

  /** Ready for the next match: nothing playing, nothing attached, shaders still built. */
  reset() {
    this.live = false; this.posed = false;
    this.mixer.stopAllAction();
    for (const s of this.slots.values()) { s.w = 0; s.tgt = 0; s.t = 0; s.playing = false; s.act.weight = 0; }
    for (const a of this.flinch.values()) a.weight = 0;
    this.handR.clear(); this.back.clear();
    this.holder.removeFromParent(); this.holder.visible = false;
    this.holder.position.set(0, 0, 0); this.holder.rotation.set(0, Math.PI / 2, 0); this.holder.scale.set(1, 1, 1);
    this.faceCur.fill(0); this.gunkU.kidGunk.value = 0;
    if (this.gunkOn) { this.gunkOn = false; for (const x of this.swaps) x.mesh.material = x.clean; }
    this.lastState = ''; this.stateT = 0; this.endT = -1; this.shotT = 9; this.lastRecoil = 0;
    this.idleVar = ''; this.idleVarT = 0; this.happyT = 9; this.hipYaw = 0; this.squash = 0; this.phase = 0; this.dtAcc = 0;
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.scene);
    for (const m of this.mats) m.dispose();
    this.holder.removeFromParent();
  }
}
