// One skinned kid on the floor: an instance of a pack, posed every frame from simulation state.
//
// Layers, in order:
//   1. base clips through an AnimationMixer, with weights and times set here (no free-running actions):
//      idles, phase-synced locomotion, one-shot actions retimed so their strike frame lands on the sim's
//      window, knockdowns, KOs, results. Weights fade per frame and always sum to one.
//   2. additive flinches (hit-chest, hit-head) through the same mixer.
//   3. override layers sampled outside the mixer for the arms: blaster aim and shot, cart push, grabs, fists
//      round whatever is held and on the cart bar.
//   4. procedural: hips toward the direction of travel, chest and head toward the aim (never twisted further than
//      a kid can turn), two-bone IK onto the cart handle and off the floor, the gunk trudge, a short stun's
//      wobble, the boost kick, the marbles bowl, the KO's pedalling legs; spin and squash at the holder (never
//      inside the skeleton). Last of all, a kid that is off its feet keeps its legs together (legsTogether).
//   5. secondary motion (dyn.ts): skirt chains, spring bones, the propeller; then the face (the art track's
//      setFace: absolute ARKit weights over a rest level).
// Every posed frame starts again from the mixer's clean output. three's PropertyMixer writes a bone only when its
// mixed value changed since the last frame, so whatever layers 3 and 4 rotate would otherwise stay rotated and
// stack up under a held clip. Layer weights and procedural angles ride on springs: nothing switches on or off
// within one frame.
// Time comes from the same dt the procedural rig gets: a frame with dt = 0 (hit-stop, pause) holds the pose.
import { FALL, REELS, reeled } from '../impact';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Shopper } from '../../../sim/state';
import type { World } from '../../../sim/world';
import { T } from '../../../sim/defs';
import { clamp, wrapAngle } from '../../../sim/util';
import { copyPatches } from '../patch';
import { kidLib, type KidPack, type ClipMeta } from './pack';
import { addGunk, gunkUniforms, partOf, releaseTint, tintAtlas, type GunkUniforms } from './look';
import { KidDyn } from './dyn';
import { OWN, PAPER, wear, type Worn } from './wear';
import { BAG } from '../charkit';
import { PoseLayer, Spring, armMask, fingerMask, rotateWorld, twoBoneIK } from './pose';

/** The procedural rig's bookkeeping that the skinned kid reads (timers and slapstick state). */
export interface RigState {
  anim: string; animT: number; prone: number; downKind: 'back' | 'slip' | 'ram' | 'face'; downAge: number; upT: number;
  hurtT: number; hurtK: string; grabT: number; grabArm: number; landT: number; staggerT: number; reelT: number; boostT: number; lurchT: number;
  spin: number; tauntT: number; tauntN: number; recoil: number; gunk: number; side: number; chargeHeld: number;
  cur: Float32Array;
  act: string; actT: number; mood: string; hand: boolean; // a part in a scene (ActorsGfx.direct)
}

export interface KidFrame {
  s: Shopper; r: RigState; w: World; time: number; dt: number;
  every: number;        // pose every Nth frame (1 = every frame); the pose holds in between
  lod1: boolean;        // the 4-draw mesh without face shapes
  face: boolean;        // close enough for blinks and expressions to matter
  dyn: boolean;         // close enough for skirt chains and spring bones to matter (else they rest)
  shadow: boolean;
  cart: THREE.Matrix4 | null; // world matrix of the cart being pushed
}

const UP = new THREE.Vector3(0, 1, 0);
// legsTogether: how upright the pelvis is (its own up against the world's: 1 standing, 0 lying) where the rule
// starts and where it is in full; how far from the body's centre plane a knee is to sit (m, for the reference
// body: a trouser leg's half width there), and how much either side of that is left alone (as a sine)
const LEGS_UP0 = 0.82, LEGS_UP1 = 0.5, LEGS_KNEE = 0.058, LEGS_SIDE = 0.02;
const SPIN = 19; // procedural channel (actors.ts)
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3(), _m = new THREE.Matrix4();
const _q = new THREE.Quaternion(), _qs = new THREE.Quaternion();
const _hl = new THREE.Vector3(), _hr = new THREE.Vector3();
const _hg = new THREE.Vector3();
const DEF_META: ClipMeta = { dur: 1, loop: true, speed: 0, stride: 0, phase0: 0, contact: 0.3, pelvisD: 0 };

// limits for what the procedural layers add (radians)
const HIP_MAX = 1.83;                   // hips follow the travel direction up to 105 deg off the facing...
const BACK_IN = 1.83, BACK_OUT = 1.31;  // ...beyond that the kid backpedals, until the direction is back under 75
const TWIST_MAX = 1.22;                 // the spine unwinds at most 70 deg of a hip turn
const CHEST_MAX = 1.31;                 // the chest ends no more than 75 deg round from the legs...
const HEAD_MAX = 1.66;                  // ...and the head no more than 95 (unless the clip itself goes further)
const LAYER = 14;                       // spring rate of the arm layers, the chest aim and the cart IK (about 0.3 s)
const CART_BACK = 0.1;                  // a cart's driver stands this much further back than the sim's spot (m)

// Face shapes (ARKit names); a pack may carry any subset. The first two are the blinks (they ease faster).
const FACE = ['eyeBlinkLeft', 'eyeBlinkRight', 'eyeWideLeft', 'eyeWideRight', 'eyeSquintLeft', 'eyeSquintRight', 'browDownLeft', 'browDownRight', 'browInnerUp',
  'browOuterUpLeft', 'browOuterUpRight', 'jawOpen', 'mouthSmileLeft', 'mouthSmileRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel', 'mouthPucker',
  'mouthStretchLeft', 'mouthStretchRight', 'cheekPuff', 'mouthUpperUpLeft', 'mouthUpperUpRight', 'mouthLowerDownLeft', 'mouthLowerDownRight',
  'cheekSquintLeft', 'cheekSquintRight'] as const;
type FaceKey = typeof FACE[number];
type Face = Partial<Record<FaceKey, number>> & { rest: number };
/** Resting face for packs with a neutral basis (no resting_expression in their meta). Dev-tunable. */
export const REST_PLAIN: Partial<Record<FaceKey, number>> = { mouthSmileLeft: 0.22, mouthSmileRight: 0.22, eyeSquintLeft: 0.08, eyeSquintRight: 0.08 };
// The art track's expressions (kidmat.js FACE_PRESETS, same numbers): ABSOLUTE ARKit weights plus a rest level, the
// share of the pack's baked resting expression that stays. The morph weights follow kidmat.js setFace:
//   restOff = 1 - rest,  key = max(0, weight - rest * resting[key])
// so a sad or hurt face loses the resting smile and a cheer does not stack a full smile on top of it.
// 'dizzy' and 'out' are the game's own (a knocked-out kid sees stars with half-open rolling eyes: never eyes shut
// and still; the art track's 'ko' and 'sleep' are here for clips that ask for them), 'smirk' is the first taunt.
// A smile opens the jaw to JAW_SMILE at most (the lips part, the mouth does not gape); only 'shout' goes further.
export const FACE_PRESETS: Record<string, Face> = {
  rest: { rest: 1 },
  happy: { rest: 1, mouthSmileLeft: 0.75, mouthSmileRight: 0.75, cheekSquintLeft: 0.4, cheekSquintRight: 0.4, eyeSquintLeft: 0.35, eyeSquintRight: 0.35, jawOpen: 0.10,
    mouthUpperUpLeft: 0.08, mouthUpperUpRight: 0.08, mouthLowerDownLeft: 0.08, mouthLowerDownRight: 0.08 },
  cheer: { rest: 1, mouthSmileLeft: 0.85, mouthSmileRight: 0.85, cheekSquintLeft: 0.5, cheekSquintRight: 0.5, jawOpen: 0.2, eyeSquintLeft: 0.4, eyeSquintRight: 0.4,
    browOuterUpLeft: 0.45, browOuterUpRight: 0.45, browInnerUp: 0.4, mouthUpperUpLeft: 0.08, mouthUpperUpRight: 0.08, mouthLowerDownLeft: 0.15, mouthLowerDownRight: 0.15 },
  talk: { rest: 1, jawOpen: 0.2, mouthLowerDownLeft: 0.05, mouthLowerDownRight: 0.05 },
  shout: { rest: 0.5, jawOpen: 0.6, browInnerUp: 0.3, mouthUpperUpLeft: 0.1, mouthUpperUpRight: 0.1, mouthLowerDownLeft: 0.25, mouthLowerDownRight: 0.25 },
  ko: { rest: 0.3, eyeBlinkLeft: 1, eyeBlinkRight: 1, eyeSquintLeft: 0.4, eyeSquintRight: 0.4, jawOpen: 0.07, mouthPucker: 0.35, mouthFunnel: 0.25, browInnerUp: 0.6, browOuterUpLeft: 0.25 },
  sleep: { rest: 0.45, eyeBlinkLeft: 1, eyeBlinkRight: 1, jawOpen: 0, browInnerUp: 0.1 },
  smirk: { rest: 1, mouthSmileLeft: 0.85, mouthSmileRight: 0.6, cheekSquintLeft: 0.4, cheekSquintRight: 0.3, browOuterUpLeft: 0.5, eyeSquintLeft: 0.3, eyeSquintRight: 0.3 },
  sad: { rest: 0, mouthFrownLeft: 0.75, mouthFrownRight: 0.75, browInnerUp: 0.85, eyeBlinkLeft: 0.22, eyeBlinkRight: 0.22 },
  hurt: { rest: 0, eyeSquintLeft: 0.8, eyeSquintRight: 0.8, mouthFrownLeft: 0.6, mouthFrownRight: 0.6, jawOpen: 0.1, browInnerUp: 0.6, eyeBlinkLeft: 0.3, eyeBlinkRight: 0.3 },
  effort: { rest: 0, browDownLeft: 0.65, browDownRight: 0.65, mouthStretchLeft: 0.4, mouthStretchRight: 0.4, jawOpen: 0.08, eyeSquintLeft: 0.3, eyeSquintRight: 0.3 },
  dizzy: { rest: 0, eyeBlinkLeft: 0.42, eyeBlinkRight: 0.42, jawOpen: 0.2, mouthFunnel: 0.25, browInnerUp: 0.5 },
  out: { rest: 0, eyeBlinkLeft: 0.3, eyeBlinkRight: 0.26, jawOpen: 0.2, mouthFunnel: 0.2, browInnerUp: 0.55 },
};
const F = Object.fromEntries(FACE.map((k, i) => [k, i])) as Record<FaceKey, number>;
const JAW_SMILE = 0.2;
const LIPS = FACE.map(k => k === 'jawOpen' || k === 'mouthUpperUpLeft' || k === 'mouthUpperUpRight' || k === 'mouthLowerDownLeft' || k === 'mouthLowerDownRight');
const JAW_NO_MOUTH = 0.16; // a pack without a mouth material (no teeth, no mouth bag) keeps its lips nearly together

// Clean kids of one pack draw with one shared material set (consecutive draws skip the uniform refresh); a kid
// switches to its own copies (same programs) only while it carries gunk, whose amount is a per-kid uniform.
const cleanSets = new WeakMap<KidPack, Map<THREE.Material, THREE.Material>>();
function cleanSet(pack: KidPack): Map<THREE.Material, THREE.Material> {
  let m = cleanSets.get(pack);
  if (!m) { m = new Map(); cleanSets.set(pack, m); }
  return m;
}

interface Slot { act: THREE.AnimationAction; meta: ClipMeta; w: number; tgt: number; t: number; free: boolean; rate: number; playing: boolean }
type Side = 'l' | 'r';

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
  // the golden box in hand: the haymaker is the box, hoisted back and brought down on somebody (post() carries the hands)
  goldhay: { clip: 'two-handed-overhead-slam', wind: T.haymakerWind, rec: T.haymakerRecover, end: T.haymakerWind + T.haymakerRecover },
  homer: { clip: 'two-handed-horizontal-swing', wind: 0.1, rec: 0.5, end: 0.6 },
  lob: { clip: 'overhandthrow', wind: T.gunkWind, rec: 0.32, end: T.gunkWind + 0.32 },
  // marbles are bowled underhand: a standing lean (never the deep squat of 'pick-up', which turns the seat to the
  // camera behind), the arm swung through by post()
  scatter: { clip: 'pickup-table', wind: T.marblesWind, rec: 0.3, end: T.marblesWind + 0.3 },
};
// the swings whose marked strike frame is a few frames before the hand or the bat is furthest out: they run this
// much ahead, so the sim's hit tick (and its hit-stop) lands on the stretched pose, not just before it
const LEAD: Record<string, number> = { 'melee-hook': 0.05, 'two-handed-horizontal-swing': 0.05, 'two-handed-overhead-slam': 0.04 };
// taunts are show-offs, never put-downs (no 'insult' or 'angry': this is a kids' show)
const TAUNT = ['dance-arm-pump', 'dance-simple', 'victory-fist-pump', 'dab'];
const TIPS = ['thumb_03', 'index_03', 'middle_03', 'ring_03', 'pinky_03'];

export class SkinnedKid {
  /** child of the rig root: turns the pack's +Z-forward into the rig's +X-forward, carries spin and squash */
  readonly holder = new THREE.Group();
  /** the procedural forearm frame, placed in the right fist: gadget props hang here unchanged */
  readonly handR = new THREE.Group();
  /** the procedural torso frame on the upper back: backpack, haul, spare balloons */
  readonly back = new THREE.Group();
  /** the middle of the outside of that bag, whichever it is, in meters: what hangs on it (../gear.ts) */
  readonly rear = new THREE.Group();
  /** the pack brings the show's bag itself (props.backpack): the game's basket is left off, the haul rides on it */
  ownBag = false;
  /** centre of the head (fx: dizzy stars, gunk drips) */
  readonly headC = new THREE.Object3D();
  /** how far the top of the head (hat included) stands over headC, bind pose (m) */
  crown = 0.12; private crown0 = 0.12;
  readonly gunkU: GunkUniforms;
  tagY: number;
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
  private flinchOn = new Set<string>();
  private layers = new Map<string, PoseLayer>();
  private mats: THREE.Material[] = [];
  private swaps: { mesh: THREE.SkinnedMesh; clean: THREE.Material; own: THREE.Material; cloth: boolean }[] = [];
  /** secondary motion: skirt chains, spring bones, spinning props */
  readonly dyn: KidDyn;
  // the locker's jersey colour: this kid's own cloth materials with a re-tinted atlas (null = the pack's colours)
  private tint: { tex: THREE.Texture; orig: Map<THREE.Material, THREE.Texture | null>; hue: number } | null = null;
  private hasMouth = false;
  private gunkOn = false;
  private sphere = new THREE.Sphere(new THREE.Vector3(0, 0.75, 0), 1.15);
  private id: number;
  private fade = 12;
  private phase = 0; private dtAcc = 0; private frame = 0;
  private lod = -1; private shadowOn = true;
  private lastState = ''; private stateT = 0; private endT = -1; private shotT = 9; private lastRecoil = 0;
  private idleVar = ''; private idleVarT = 0; private nextVar: number;
  // morph weights now and wanted: one per FACE key, then restOff (the art track's setFace output, eased)
  private faceCur = new Float32Array(FACE.length + 1); private faceTgt = new Float32Array(FACE.length + 1);
  private faceRest = new Float32Array(FACE.length); // the pack's baked resting expression (0 for a neutral basis)
  private faceIdx: number[] = []; private restOffIdx = -1;
  /** dev review: hold this expression (a FACE_PRESETS name) instead of what the state picks */
  forceFace: string | null = null;
  private blinkT = 0; private blinkNext: number; private happyT = 9; private squash = 0;
  // the mixer's clean output, put back before every mixer update (see the top of the file)
  private boneArr: THREE.Object3D[] = [];
  private clean = new Float32Array(0);
  private cleanOk = false;
  // bind-pose axes of every bone in its own frame: the pack's forward (+Z) for yaws, its left (+X) for bends
  private fwdL = new Map<THREE.Object3D, THREE.Vector3>();
  private leftL = new Map<THREE.Object3D, THREE.Vector3>();
  private tips: Record<Side, THREE.Object3D[]> = { l: [], r: [] };
  // procedural angles and layer weights
  private hip = new Spring(); private hipTgt = 0; private backMode = false;
  private lookS = new Spring(); private wChest = new Spring(); private wAim = new Spring(); private wFist = new Spring(); private wHand = new Spring();
  private idleW = 0; private idleSlot: Slot | null = null;
  private wCart = new Spring(); private wGuard = new Spring(); private wReach = new Spring(); private wTrudge = new Spring(); private wWobble = new Spring(); private wPedal = new Spring();
  private wBack = new Spring(1); private wLoad = new Spring(); private wCord = new Spring(); private wSwing = new Spring();
  private cartL = new THREE.Vector3(); private cartR = new THREE.Vector3(); private cartSeen = false; // handle points, rig frame
  private backScale = new THREE.Vector3(1, 1, 1);
  // what choose() decided this frame, for post()
  private dizzy = false; private onBack = false; private koLying = false; private lying = false; private wasLying = false; private koFromFloor = false;

  constructor(pack: KidPack, id: number) {
    this.pack = pack; this.id = id;
    this.nextVar = 5 + ((id * 7) % 6);
    this.blinkNext = 2 + ((id * 13) % 7) * 0.5;
    this.scene = cloneSkinned(pack.scene);
    this.holder.rotation.y = Math.PI / 2;
    this.holder.add(this.scene);
    for (const g of [pack.rt.hats, pack.rt.props]) for (const h of Object.values(g ?? {})) {
      if (h?.instead && pack.clips.has(h.instead)) for (const n of h.avoid_clips ?? []) this.subst.set(n, h.instead);
    }
    this.gunkU = gunkUniforms(pack.headTop);
    // the name tag floats a hand's width above the head (hat included)
    this.tagY = pack.headTop + 0.3;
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
      this.swaps.push({ mesh: m, clean: cleanOf(src), own: ownOf(src), cloth: partOf(src) === 'cloth' });
      if (partOf(src) === 'mouth') this.hasMouth = true;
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
    for (const n of ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r',
      'thigh_l', 'thigh_r', 'calf_l', 'calf_r']) {
      const b = this.bones.get(n); if (b) this.B[n] = b;
    }
    for (const sd of ['l', 'r'] as const) for (const t of TIPS) { const b = this.bones.get(`${t}_${sd}`); if (b) this.tips[sd].push(b); }
    this.boneArr = [...this.bones.values()];
    this.clean = new Float32Array(this.boneArr.length * 4);
    const faceMesh = this.lod0.find(m => m.morphTargetDictionary && Object.keys(m.morphTargetDictionary).length);
    if (faceMesh) for (const k of FACE) this.faceIdx.push(faceMesh.morphTargetDictionary![k] ?? -1);
    if (faceMesh && pack.restOff) this.restOffIdx = faceMesh.morphTargetDictionary![pack.restOff] ?? -1;
    for (let i = 0; i < FACE.length; i++) this.faceRest[i] = pack.rest[FACE[i]] ?? 0;
    this.mixer = new THREE.AnimationMixer(this.scene);
    for (const [n, c] of pack.additive) {
      const a = this.mixer.clipAction(c); a.blendMode = THREE.AdditiveAnimationBlendMode; a.weight = 0; a.timeScale = 0; this.flinch.set(n, a);
    }
    const arms = armMask(['l', 'r'], 0.6);
    for (const n of ['pistol-aim-neutral', 'pistol-shoot', 'push', 'pickup-table']) {
      const c = pack.clips.get(n); if (c) this.layers.set(n, new PoseLayer(c, this.bones, arms));
    }
    // fists from the guard of the fighting idle: the right one round whatever is held, both on the cart bar
    const fist = pack.clips.get('fighting-idle');
    if (fist) { this.layers.set('fist', new PoseLayer(fist, this.bones, fingerMask('r'))); this.layers.set('fistL', new PoseLayer(fist, this.bones, fingerMask('l'))); }
    // a hand up, off the top of the winner's leap, over whatever the rest of them is doing
    const leap = pack.clips.get('victory'); if (leap) this.layers.set('hand', new PoseLayer(leap, this.bones, armMask(['r'])));
    this.mountFrames();
    this.bindAxes();
    this.dyn = new KidDyn(this.scene, this.bones, pack.rt);
    this.setLod(0);
  }

  // ---------- what is on their head (wear.ts; looks only) ----------
  /** their own hat (-1), that of contestant 0 to 15, the paper crown, or nothing */
  hat = OWN; private worn: THREE.SkinnedMesh[] = []; private wornSwaps: typeof this.swaps = []; private made = new Map<THREE.SkinnedMesh, THREE.BufferGeometry>();
  wear(hat: number) {
    const from = hat >= 0 && hat < PAPER ? kidLib.nameFor(hat) : null; if (from === this.pack.name || (hat >= 0 && hat < PAPER && !from)) hat = OWN;
    if (hat === this.hat) return; this.hat = hat;
    if (from && hat !== OWN) void kidLib.load(from).then(p => { if (this.hat === hat) this.putOn(p ? wear(this.pack, hat, p) : null); });
    else this.putOn(hat === OWN ? null : wear(this.pack, hat, null));
  }
  private putOn(w: Worn | null) {
    for (const m of this.worn) { m.removeFromParent(); for (const l of [this.lod0, this.lod1, this.casters]) { const i = l.indexOf(m); if (i >= 0) l.splice(i, 1); } }
    for (const x of this.wornSwaps) { x.own.dispose(); this.mats.splice(this.mats.indexOf(x.own), 1); }
    this.swaps = this.swaps.filter(x => !this.wornSwaps.includes(x)); this.worn = []; this.wornSwaps = [];
    for (const [m, g] of this.made) m.geometry = g; this.made.clear();
    this.tagY = (w ? Math.max(w.top, this.pack.headTop - 0.12) : this.pack.headTop) + 0.3; this.crown = this.crown0 + this.tagY - 0.3 - this.pack.headTop;
    if (!w) return;
    const base = this.lod0[0] ?? this.lod1[0], put = (g: THREE.BufferGeometry | null | undefined, src: THREE.Material | null, near: boolean) => {
      if (!g || !src) return;
      const m = new THREE.SkinnedMesh(g, src); m.name = near ? 'worn' : 'worn_LOD1'; m.position.copy(base.position); m.quaternion.copy(base.quaternion); m.scale.copy(base.scale);
      m.bindMode = base.bindMode; m.bind(base.skeleton, base.bindMatrix); m.boundingSphere = this.sphere; m.castShadow = this.shadowOn; m.receiveShadow = true;
      // (one material each: it carries this one's gunk, and is the same program as the clothes')
      const own = addGunk(copyPatches(src, src.clone()), this.gunkU), x = { mesh: m, clean: own, own, cloth: false }; m.material = own; this.mats.push(own); this.swaps.push(x); this.wornSwaps.push(x);
      m.visible = this.lod === (near ? 0 : 1); (near ? this.lod0 : this.lod1).push(m); this.casters.push(m); this.worn.push(m); base.parent!.add(m);
      // (not drawn until its programs are there: a paper crown is made of something that nothing else in the store is)
      if (kidLib.programs) { const on = m.layers.mask, show = () => { m.layers.mask |= on; }; m.layers.disableAll(); kidLib.programs(m).then(show, show); }
    };
    for (const m of [...this.lod0, ...this.lod1]) { const g = w.swap.get(m.geometry); if (g) { this.made.set(m, m.geometry); m.geometry = g; } }
    put(w.hat[0], w.mat, true); put(w.hat[1], w.mat, false); put(w.cap?.[0], w.capM, true); put(w.cap?.[1], w.capM, false);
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
      // procedural torso frame: +X forward (+Z here), +Y up, +Z the kid's right (-X here). The basket is scaled to a
      // child's day pack and hangs from the shoulder blades toward the small of the back, its top well below the
      // neck (so it clears the head of a kid lying face down); its front face (0.158 behind the frame origin)
      // rests on the back.
      const S = 0.56;
      const R = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0));
      const o = new THREE.Vector3(0, s1.y + 0.005, backZ - 0.008 + 0.158 * S);
      // A kid that wears the show's bag from its own pack (props.backpack, built into the kid) has no use for the
      // moulded basket: the frame moves so that the haul stacks on top of that bag, seated 3 cm into its domed top
      // and set back over its rear edge, clear of the neck, the hair and a hat (the bag's number stays in view).
      // (The haul's own origin in the frame is charkit's tote point, 0.19 behind and 0.11 above.)
      let at: THREE.Vector3 | null = null; const q = new THREE.Quaternion();
      const bag = this.pack.rt.props?.backpack, bx = bag?.box, bp = bag?.bind?.position, bq = bag?.bind?.quaternion;
      if (bag?.inline && this.bones.has(bag.inline) && bx?.length === 6 && bp?.length === 3) {
        const top = new THREE.Vector3((bx[0] + bx[3]) / 2, bx[4] - 0.03, bx[2] + (bx[5] - bx[2]) * 0.25);
        if (bq?.length === 4) top.applyQuaternion(new THREE.Quaternion(bq[0], bq[1], bq[2], bq[3]));
        top.add(new THREE.Vector3(bp[0], bp[1], bp[2]));
        o.set(top.x, top.y - 0.11 * S, top.z + 0.19 * S);
        this.ownBag = true; q.multiply(new THREE.Quaternion(bq?.[0] ?? 0, bq?.[1] ?? 0, bq?.[2] ?? 0, bq?.[3] ?? 1)); at = new THREE.Vector3(0, (bx[1] + bx[4]) / 2, bx[2]).applyQuaternion(q).add(new THREE.Vector3(bp[0], bp[1], bp[2]));
      }
      local(sp, new THREE.Matrix4().compose(o, new THREE.Quaternion().setFromRotationMatrix(R), new THREE.Vector3(S, S, S)), this.back);
      this.backScale.copy(this.back.scale);
      local(sp, new THREE.Matrix4().compose(at ?? new THREE.Vector3(BAG.x, BAG.y, 0).applyMatrix4(new THREE.Matrix4().compose(o, new THREE.Quaternion().setFromRotationMatrix(R), new THREE.Vector3(S, S, S))), q.multiply(new THREE.Quaternion().setFromRotationMatrix(R)), new THREE.Vector3(1, 1, 1)), this.rear);
    }
    if (this.B.head) {
      this.headC.position.set(0, 0.09, 0.02); this.B.head.add(this.headC); this.headC.updateMatrixWorld(true);
      this.crown = this.crown0 = this.pack.headTop - new THREE.Vector3().setFromMatrixPosition(this.headC.matrixWorld).applyMatrix4(inv).y;
    }
  }

  /** The pack's forward and left (bind pose) in each bone's own frame. */
  private bindAxes() {
    this.scene.getWorldQuaternion(_qs).invert();
    for (const b of this.bones.values()) {
      b.getWorldQuaternion(_q).premultiply(_qs).invert(); // pack frame -> bone frame
      this.fwdL.set(b, new THREE.Vector3(0, 0, 1).applyQuaternion(_q));
      this.leftL.set(b, new THREE.Vector3(1, 0, 0).applyQuaternion(_q));
    }
  }

  /** The locker's jersey colour: turn the pack's contestant hue in the cloth atlas to `hue` (degrees), or back
   *  (null, or a hue the pack already has). Works on any pack whose meta names its contestant colour. */
  setHue(hue: number | null) {
    const from = this.pack.hue;
    const same = hue === null || from === null || Math.abs(((hue - from + 540) % 360) - 180) < 6;
    if (same ? !this.tint : this.tint?.hue === Math.round(hue!)) return;
    if (this.tint) {
      for (const [m, t] of this.tint.orig) (m as THREE.MeshStandardMaterial).map = t;
      releaseTint(this.tint.tex); this.tint = null;
    }
    if (!same) {
      const orig = new Map<THREE.Material, THREE.Texture | null>();
      let tex: THREE.Texture | null = null;
      for (const x of this.swaps) {
        const m = x.own as THREE.MeshStandardMaterial;
        if (!x.cloth || !m.map || orig.has(m) || m === x.clean) continue;
        tex ??= tintAtlas(m.map, from!, hue!);
        if (!tex) break;
        orig.set(m, m.map); m.map = tex;
      }
      if (tex) this.tint = { tex, orig, hue: Math.round(hue!) };
    }
    for (const x of this.swaps) x.mesh.material = this.matFor(x);
  }
  // a kid wears the pack's shared clean materials, or its own copies while it carries gunk or a locker colour
  private matFor(x: { clean: THREE.Material; own: THREE.Material; cloth: boolean }) { return this.gunkOn || (x.cloth && this.tint) ? x.own : x.clean; }

  private setLod(l: number) {
    if (l === this.lod) return;
    this.lod = l;
    for (const m of this.lod0) m.visible = l === 0;
    for (const m of this.lod1) m.visible = l === 1;
  }
  get lodLevel() { return this.lod; }
  /** Meshes of both LODs, for the warm-up draws. */
  get meshCount() { return this.lod0.length + this.lod1.length; }
  /** For a one-off warm-up draw: mesh i (of both LODs) shown and never culled, casting if it is a caster, on `layer`;
   *  the returned function puts it all back. */
  expose(i: number, layer: number): () => void {
    const m = [...this.lod0, ...this.lod1][i], was = [m.visible, m.castShadow, m.frustumCulled] as const, hv = this.holder.visible;
    this.holder.visible = true;
    m.visible = true; m.frustumCulled = false; m.layers.enable(layer);
    if (this.casters.includes(m)) m.castShadow = true;
    return () => { [m.visible, m.castShadow, m.frustumCulled] = was; m.layers.disable(layer); this.holder.visible = hv; };
  }

  // ---------- clips ----------
  /** Clips this kid's outfit cannot wear (pack: hats / props `avoid_clips`) and what plays in their place. */
  private subst = new Map<string, string>();
  private meta(n: string): ClipMeta { n = this.subst.get(n) ?? n; return kidLib.meta.get(n) ?? { ...DEF_META, dur: this.pack.clips.get(n)?.duration ?? 1 }; }
  /** The point between both hands as posed this frame. False when this body has no hand bones. */
  handsMid(out: THREE.Vector3): boolean {
    const l = this.B.hand_l, r = this.B.hand_r;
    if (!l || !r) return false;
    l.getWorldPosition(out); r.getWorldPosition(_v);
    out.add(_v).multiplyScalar(0.5);
    return true;
  }

  /** Pelvis height at the start of clip n on this kid, metres. */
  private pelvisY(n: string): number { return this.pack.pelvisRestY + this.meta(n).pelvisD * this.pack.legScale; }
  private slot(n: string): Slot | null {
    n = this.subst.get(n) ?? n;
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
    this.setLod(c.lod1 ? 1 : 0);
    if (c.shadow !== this.shadowOn) { this.shadowOn = c.shadow; for (const m of this.casters) m.castShadow = c.shadow; }
    this.gunkU.kidGunk.value = r.gunk;
    const gunked = r.gunk > 0.002;
    if (gunked !== this.gunkOn) { this.gunkOn = gunked; for (const x of this.swaps) x.mesh.material = this.matFor(x); }
    this.holderPose(c);
    // hit-stop and pause: the pose holds exactly where it is
    if (this.posed && c.dt <= 0) return false;
    this.dtAcc += c.dt;
    if (s.state !== this.lastState) { this.lastState = s.state; this.stateT = 0; this.koFromFloor = this.wasLying; } else this.stateT += c.dt;
    if (c.w.ms.phase === 'ended') this.endT = this.endT < 0 ? 0 : this.endT + c.dt; else this.endT = -1;
    if (r.recoil > this.lastRecoil + 0.5) this.shotT = 0; else this.shotT += c.dt;
    this.lastRecoil = r.recoil;
    this.happyT += c.dt;
    if (this.posed && (this.frame + this.id) % Math.max(1, c.every) !== 0) return false;
    const dt = this.dtAcc; this.dtAcc = 0;
    // back to the mixer's clean pose first: actions stopped below put their bones back from there, and the mixer
    // then rewrites only what changed
    if (this.cleanOk) for (let i = 0; i < this.boneArr.length; i++) this.boneArr[i].quaternion.fromArray(this.clean, i * 4);
    this.choose(c, dt);
    if (this.snapIn) { this.snapIn = false; this.fade = 1000; }
    this.wasLying = this.lying;
    this.hip.to(this.hipTgt, 11, dt, 6); // keeps up with a steadily turning travel direction (no lag, no skate)
    this.blend(dt);
    this.flinches(c);
    this.mixer.update(0);
    for (let i = 0; i < this.boneArr.length; i++) this.boneArr[i].quaternion.toArray(this.clean, i * 4);
    this.cleanOk = true;
    this.post(c, dt);
    if (this.dyn.active) this.dyn.update(dt, s.speed, 0, c.dyn);
    if (c.face && this.lod === 0) this.faceUpdate(c, dt);
    this.posed = true;
    return true;
  }

  /** On a stand by themselves, with no match going on (turntable.ts): this clip, and this on their face. */
  stand(dt: number, clip: string, face: string) {
    this.frame++; this.setLod(0);
    if (this.cleanOk) for (let i = 0; i < this.boneArr.length; i++) this.boneArr[i].quaternion.fromArray(this.clean, i * 4);
    this.fade = 7; if (!this.want(clip, 1)) this.want('idle-a', 1);
    this.blend(dt); this.mixer.update(0);
    for (let i = 0; i < this.boneArr.length; i++) this.boneArr[i].quaternion.toArray(this.clean, i * 4);
    this.cleanOk = this.posed = true;
    if (this.dyn.active) this.dyn.update(dt, 0, 0, true);
    this.look(face, 0, 0, dt);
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
    if (s.state === 'ride') { y = 0.47 - this.pelvisY(s.speed > 0.6 ? 'driving' : 'sitting-idle'); x = -0.16; }
    else if (this.isDiving(c)) y = 0.38 - this.pelvisY('flying-forward-super');
    else if (r.anim === 'blast' && r.animT < 0.46) x = 0.25 * Math.sin(Math.min(1, r.animT / 0.3) * Math.PI);
    else if (s.state === 'cart') x = -CART_BACK; // the bar is at a kid's shoulder: stand back so the arms reach out to it
    const k = Math.min(1, c.dt * 18);
    this.holder.position.x += (x - this.holder.position.x) * k;
    this.holder.position.y += (y - this.holder.position.y) * k;
  }
  private isDiving(c: KidFrame) { return c.s.state !== 'ko' && (c.s.tackleT > 0 || (c.r.anim === 'tackle' && c.r.animT < T.tackleTime)); }

  // ---------- choosing the base pose ----------
  private choose(c: KidFrame, dt: number) {
    this.hipTgt = 0; this.dizzy = false; this.onBack = false; this.koLying = false; this.lying = false;
    if (this.forceClip) { this.fade = 1000; this.want(this.forceClip.name, 1, this.forceClip.t); return; }
    const { s, r, w, time } = c;
    const ended = w.ms.phase === 'ended';
    const down = s.downT > 0 && s.state !== 'ko' && s.state !== 'out';
    this.fade = 12;
    this.idleTick(dt);

    // knocked out: thrown onto the back, then flat out and seeing stars, legs pedalling in the air (post()); the
    // eliminated sit up and sulk before they leave
    if (s.state === 'ko' || s.state === 'out') {
      const fall = this.meta('hit-knockback'), t = this.stateT, fell = this.koFromFloor;
      this.lying = true;
      if (!fell && t < fall.dur) { this.fade = 16; this.want('hit-knockback', 1, Math.min(fall.dur - 1e-3, t)); this.onBack = t > 0.12; }
      else if (s.state === 'ko' || t < (fell ? 0 : fall.dur) + 0.7) {
        this.fade = 5; this.want('sleeping', 1); this.onBack = true;
        this.koLying = s.state === 'ko' && t > (fell ? 0.35 : fall.dur + 0.25);
      } else { this.fade = 3; this.lying = false; this.want('sit-ground-crying', 1); }
      return;
    }
    // a part in the staged ending: the clip once through and held, or round and round
    if (r.act && s.state === 'foot') {
      const m = this.meta(r.act);
      this.fade = 7;
      this.want(r.act, 1, m.loop ? (r.actT + this.id * 0.13) % m.dur : Math.min(m.dur - 1e-3, r.actT));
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
      if (left > 0.28) { this.lying = true; this.want('death-a', 1, this.meta('death-a').dur - 1e-3); }
      else {
        // up through the crouch of the get-up clip (feet under the kid, hips low, back to the camera covered by
        // the basket); never 'tired-hunched', which is on all fours with the seat raised
        const m = this.meta('laytoidle');
        this.want('laytoidle', 1, Math.min(m.dur - 1e-3, (0.72 + 0.14 * (1 - left / 0.28)) * m.dur));
      }
      return;
    }
    if (down) {
      const age = r.downAge, left = s.downT;
      if (left < 0.32 && age > 0.3) { this.getUp(1 - left / 0.32, 0); return; }
      this.lying = true; this.onBack = age > 0.12; // thrown onto the back, or sliding along on the backside
      if (r.downKind === 'slip') {
        const ms = this.meta('slide-start');
        this.fade = 18;
        if (age < 0.35) this.want('slide-start', 1, (age / 0.35) * ms.dur);
        else this.want('slide', 1);
      } else {
        const mk = this.meta('hit-knockback');
        this.fade = 20;
        this.want('hit-knockback', 1, Math.min(mk.dur - 1e-3, (age / FALL) * mk.dur * (s.z > 0.35 ? 0.6 : 1)));
      }
      return;
    }

    // rocked back by a blow that may be about to put them down: the start of the same fall
    if (r.reelT < REELS) { this.fade = 30; this.want('hit-knockback', 1, reeled(r.reelT) * this.meta('hit-knockback').dur); return; }
    // a broken guard, a long stun (a short one only wobbles: post())
    if (r.staggerT < T.guardBreakStun || (s.stun > 0.4 && s.state === 'foot')) { this.dizzy = true; this.fade = 14; this.want('dizzy', 1, undefined, 1.4); return; }

    // riding, pushing
    if (s.state === 'ride') { this.fade = 8; this.want(s.speed > 0.6 ? 'driving' : 'sitting-idle', 1); return; }
    if (s.state === 'cart') {
      const c = w.carts[s.cartId];
      // off a ramp: hanging on to the bar with nothing under their feet
      if (c && c.fly > 0) { this.fade = 9; this.want('freefall', 1); return; }
      this.loco(s.speed, 0, dt, true); return;
    }

    // taunts
    const tt = s.tauntT > 0 ? T.tauntTime - s.tauntT : r.tauntT;
    if (tt >= 0 && s.state === 'foot' && s.stun <= 0) {
      const n = TAUNT[(s.tauntT > 0 ? s.tauntN : r.tauntN) & 3], m = this.meta(n);
      const rate = clamp(m.dur / 1.15, 1, 1.8);
      this.fade = 16; this.want(n, 1, Math.min(m.dur - 1e-3, tt * rate));
      return;
    }

    // one-shot attacks, retimed onto the sim's windows (also straight out of a get-up)
    const atk = ATTACK[s.gold && r.anim === 'hay' && this.pack.clips.has('two-handed-overhead-slam') ? 'goldhay' : r.anim];
    if (atk && r.animT < atk.end) {
      const a = r.animT;
      let clip = atk.alt && r.side < 0 ? atk.alt : atk.clip;
      if (!this.pack.clips.has(clip)) clip = atk.clip;
      this.fade = r.anim === 'homer' || r.anim === 'bat' ? 24 : r.anim === 'scatter' ? 18 : 30;
      if (r.anim === 'hay' && !s.gold && a > atk.wind + 0.16 && this.pack.clips.has('melee-hook-rec')) {
        const mr = this.meta('melee-hook-rec');
        this.want('melee-hook-rec', 1, ((a - atk.wind - 0.16) / Math.max(0.1, atk.end - atk.wind - 0.16)) * mr.dur);
      } else this.want(clip, 1, this.retime(clip, a + (LEAD[clip] ?? 0), atk.wind, atk.rec));
      return;
    }

    // holding a charge: bat cocked at the top of the backswing, or crouched and loading a two-hand shove
    if (s.charge > 0 && s.state === 'foot') {
      this.fade = 14;
      if (s.gadget?.kind === 'bat' && !s.hands) {
        const m = this.meta('two-handed-horizontal-swing');
        this.want('two-handed-horizontal-swing', 1, m.contact * 0.55 + Math.sin(time * 9) * 0.03);
      } else {
        // a braced stance that sinks a little as the charge builds: the fighting idle with a part of the power-up
        // crouch mixed in (the clip alone is a wide, deep squat)
        const m = this.meta('power-up'), k = clamp(s.charge / T.chargeMax, 0, 1), sink = 0.16 + 0.18 * k;
        this.want('fighting-idle', 1 - sink);
        this.want('power-up', sink, m.contact * (0.35 + 0.65 * k));
      }
      return;
    }

    // sustained interactions
    const act = s.act;
    if (act && s.state === 'foot') {
      const k = act.kind;
      this.fade = 10;
      if (k === 'sweep' || k === 'load' || k === 'binload') { const m = this.meta('pickup-table'); this.want('pickup-table', 1, Math.min(m.dur - 1e-3, m.contact * 0.6 + r.grabT * 1.6)); }
      // building and taking apart: on the feet, leaning in, the right hand working at bench height (post() pumps
      // it); not the held squat of 'pick-up'
      else if (k === 'build' || k === 'dismantle') this.want('interact', 1, undefined, 1.5);
      // hauling on the cord: the braced stance of a charge, sinking no deeper than that does, into every heave (post()
      // puts both hands on the ring)
      else if (k === 'cord') { const m = this.meta('power-up'), h = 0.5 + 0.5 * Math.sin(time * 7); const sink = 0.14 + 0.16 * h; this.want('fighting-idle', 1 - sink); this.want('power-up', sink, m.contact * 0.8); }
      else this.want('interact', 1);
      return;
    }
    if (s.dodgeT > 0) { this.fade = 30; this.want('shield-dash-rm', 1, 0.05 + (1 - s.dodgeT / T.dodgeTime) * 0.35); return; }
    if (s.vaultT > 0) { this.fade = 24; const m = this.meta('jump-start'); this.want('jump-start', 1, m.dur * (0.45 + 0.35 * (1 - s.vaultT / T.vaultTime))); return; }
    if (s.state === 'foot' && s.vz < -1.5) { this.fade = 10; this.want('freefall', 1); return; }
    // guarding: the fighting stance (or the walk, when moving); post() brings both forearms up in front of the face
    if (s.brace) { this.fade = 14; if (s.speed > 0.5) this.loco(s.speed, wrapAngle(s.moveYaw - s.yaw), dt); else this.want('fighting-idle', 1); return; }
    // the end of a get-up, unless something above wants the kid (a kid can swing straight up off the floor)
    if (r.upT < 0.4 && s.speed < 1.2) { this.getUp(1, r.upT); return; }

    // moving and standing
    const fight = (!!s.gadget && !s.hands) || s.comboT > 0 || r.hurtT < 1.6 || (r.anim in ATTACK && r.animT < 1.4) || s.aiming;
    if (s.speed > 0.3) { this.loco(s.speed, wrapAngle(s.moveYaw - s.yaw), dt); return; }
    this.fade = fight ? 10 : 5;
    if (fight) { this.want('fighting-idle', 1); return; }
    if (s.gold) this.idleVar = ''; // nobody folds their arms with the golden box over their head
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
    // the hips follow the travel direction (post() turns them); past 105 degrees off the facing the kid backpedals
    // instead, until the direction is back under 75 (no flip-flopping round 90)
    const ar = Math.abs(rel);
    if (v < 0.5) this.backMode = ar > Math.PI / 2;
    else if (this.backMode ? ar < BACK_OUT : ar > BACK_IN) this.backMode = !this.backMode;
    const back = this.backMode && !cart;
    const k = clamp((v - 0.3) / 0.5, 0, 1); // ease out of standing over the first half metre per second
    this.hipTgt = cart ? 0 : clamp(back ? wrapAngle(rel - Math.PI) : rel, -HIP_MAX, HIP_MAX) * k;
    let ww = 0, wj = 0, ws = 0;
    if (v < 1.1) ww = 1; else if (v < 1.9) { wj = (v - 1.1) / 0.8; ww = 1 - wj; }
    else if (v < 3.9 || cart) wj = 1; else if (v < 4.8) { ws = (v - 3.9) / 0.9; wj = 1 - ws; } else ws = 1;
    // (behind a cart a kid jogs however fast the cart rolls: the sprint's lean would put the chin on the bar)
    // one cadence for the whole blend: the blend's stride is the weighted mix of the clips' strides (ground covered
    // per cycle), so the planted foot keeps pace with the floor at any speed
    const L = (n: string, d: number) => { const m = this.meta(n); return m.stride || m.speed * m.dur || d; };
    // (the clips' strides are the reference body's: this kid's hips, and so its feet, travel legScale times as far)
    const stride = (ww * L('walk', 1.0) + wj * L('jog', 4.26) + ws * L('sprint', 4.33)) * this.pack.legScale;
    let f = v / Math.max(0.2, stride);
    // a cart at full tilt: the jog tops out at 1.4 times its own cadence, the cart carries the rest
    if (cart) f = Math.min(f, 1.4 / this.meta('jog').dur);
    this.phase = (this.phase + (back ? -f : f) * dt + 4) % 1;
    const at = (n: string) => { const m = this.meta(n); return ((this.phase + m.phase0) % 1) * m.dur; };
    this.fade = 9;
    if (k < 1) this.want('idle-a', 1 - k); // at a cart too: standing at the bar (post() puts the hands on it)
    if (ww && k) this.want('walk', ww * k, at('walk'));
    if (wj && k) this.want('jog', wj * k, at('jog'));
    if (ws && k) this.want('sprint', ws * k, at('sprint'));
  }

  private blend(dt: number) {
    const k = 1 - Math.exp(-this.fade * dt);
    if (!this.idleSlot) this.idleSlot = this.slots.get('idle-a') ?? null;
    this.idleW = 0;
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
      if (s === this.idleSlot) this.idleW = w;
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
      // held actions (timeScale 0) never count as running, so whether each one plays is tracked here
      if (wgt > 0) {
        if (!this.flinchOn.has(n)) { a.play(); this.flinchOn.add(n); }
        a.weight = wgt * 0.9; a.time = Math.min(r.hurtT, d - 1e-3);
      } else if (this.flinchOn.has(n)) { a.stop(); a.weight = 0; this.flinchOn.delete(n); }
    }
  }

  // ---------- layers after the mixer ----------
  private post(c: KidFrame, dt: number) {
    const { s, r, time } = c;
    const B = this.B;
    const ko = s.state === 'ko' || s.state === 'out';
    const down = s.downT > 0 || r.prone > 0 || ko || this.isDiving(c);
    const armed = s.gadget && !s.hands ? s.gadget.kind : '';
    const inAttack = r.anim in ATTACK && r.animT < (ATTACK[r.anim]?.end ?? 0);
    const busy = s.state !== 'foot' || down || inAttack || s.charge > 0 || !!s.act || s.tauntT > 0;
    const upright = !down && s.state !== 'ride' && !this.forceClip;
    const cart = s.state === 'cart';
    this.scene.getWorldQuaternion(_qs).invert(); // yaws below are measured in the pack's frame
    // the clip's own twist, before anything here adds to it: the limits never undo what a clip does by itself
    const p0 = upright ? this.yaw(B.pelvis) : null;
    const c0 = p0 !== null ? this.yaw(B.spine_03) : null, h0 = p0 !== null ? this.yaw(B.head) : null;

    // 1. hips toward the direction of travel, the spine unwinding most of it
    const H = this.hip.x;
    if (Math.abs(H) > 0.003 && upright && B.pelvis) {
      this.turn(B.pelvis, H);
      const tw = clamp(H, -TWIST_MAX, TWIST_MAX);
      this.turn(B.spine_01, -tw * 0.3); this.turn(B.spine_02, -tw * 0.35); this.turn(B.spine_03, -tw * 0.35);
    }
    // 2. the chest toward the aim: all the way with a blaster ready, a little when idle on foot...
    const cw = this.wChest.to(armed === 'blaster' && !busy ? 1 : s.state === 'foot' && !busy ? 0.35 : 0, LAYER, dt);
    if (cw > 0.001) {
      const a = clamp(wrapAngle(s.aimYaw - s.yaw), -0.9, 0.9) * 0.5 * cw;
      this.turn(B.spine_02, a * 0.45); this.turn(B.spine_03, a * 0.55);
    }
    // ...and never further round from the legs than a spine goes
    if (p0 !== null && c0 !== null) {
      const p1 = this.yaw(B.pelvis), c1 = this.yaw(B.spine_03);
      if (p1 !== null && c1 !== null) {
        const lim = Math.max(CHEST_MAX, Math.abs(wrapAngle(c0 - p0))), d = wrapAngle(c1 - p1);
        if (Math.abs(d) > lim) { const e = d - Math.sign(d) * lim; this.turn(B.spine_02, -e * 0.4); this.turn(B.spine_03, -e * 0.6); }
      }
    }

    // the standing idle, calmed: the clip stands braced, feet wide and fists out from the hips. Feet come in under
    // the hips and the arms hang, as much as the idle clip is playing (a line-up of sixteen read as a stand-off)
    const calm = upright && !cart && !armed ? this.idleW : 0;
    if (calm > 0.01 && B.spine_03) {
      const f = this.fwdL.get(B.spine_03);
      if (f) {
        B.spine_03.getWorldQuaternion(_q); _hg.copy(f).applyQuaternion(_q).normalize();
        const leg = 0.085 * calm, arm = 0.13 * calm;
        const y0 = B.foot_l ? B.foot_l.getWorldPosition(_v).y : 0;
        if (B.thigh_l) rotateWorld(B.thigh_l, _hg, -leg); if (B.thigh_r) rotateWorld(B.thigh_r, _hg, leg);
        if (B.foot_l) rotateWorld(B.foot_l, _hg, leg); if (B.foot_r) rotateWorld(B.foot_r, _hg, -leg); // soles stay flat
        if (B.upperarm_l) rotateWorld(B.upperarm_l, _hg, -arm); if (B.upperarm_r) rotateWorld(B.upperarm_r, _hg, arm);
        // straighter legs reach further down: the hips come up by as much, so the soles stay on the floor
        if (B.foot_l && B.pelvis?.parent) {
          const dy = y0 - B.foot_l.getWorldPosition(_v).y;
          B.pelvis.parent.getWorldQuaternion(_q).invert();
          B.pelvis.position.add(_v.set(0, dy, 0).applyQuaternion(_q));
        }
      }
    }

    // 3. arm layers
    // a fist round whatever is held, and round the cart bar
    const fw = this.wFist.to((armed && armed !== 'blaster' && !down) || cart ? 1 : 0, LAYER, dt);
    if (fw > 0.001) this.layers.get('fist')?.apply(0, fw);
    const hw = this.wHand.to(r.act && r.hand && s.state === 'foot' ? 1 : 0, LAYER, dt);
    if (hw > 0.001) this.layers.get('hand')?.apply(0.87, hw);
    // blaster: arms up on the aim, a kick on every shot
    const aw = this.wAim.to(armed === 'blaster' && !busy ? (s.aiming || s.fireCd > 0 || s.cmd.attack ? 1 : 0.45) : 0, LAYER, dt);
    if (aw > 0.001) {
      this.layers.get('pistol-aim-neutral')?.apply(0, aw);
      const shoot = this.layers.get('pistol-shoot');
      if (shoot && this.shotT < 0.45) shoot.apply(this.shotT, Math.min(1, (0.45 - this.shotT) / 0.15) * Math.min(1, aw / 0.45));
    }
    // grab: a quick reach
    if (!s.act && r.grabT < 0.25 && s.state === 'foot' && !down) {
      const L = this.layers.get('pickup-table'), m = this.meta('pickup-table');
      L?.apply(m.contact, Math.sin((r.grabT / 0.25) * Math.PI) * 0.8);
    }
    // sweeping a shelf, loading the cart or a bin: every grab is a real reach, the right hand out to shelf height
    // in front of the kid and back (the clip alone only dips the shoulders)
    const act = s.act && s.state === 'foot' && !down ? s.act.kind : '';
    // (building and taking apart: the same hand hammering away at bench height, twice a second)
    const work = act === 'build' || act === 'dismantle';
    const rw = this.wReach.to(work ? 0.6 + 0.4 * Math.sin(time * 12 + this.id) : (act === 'sweep' || act === 'load' || act === 'binload') && r.grabT < 0.34 ? Math.sin(Math.min(1, r.grabT / 0.34) * Math.PI) : 0, 26, dt);
    if (rw > 0.01 && B.upperarm_r && B.lowerarm_r && B.hand_r && B.spine_03) {
      this.scene.getWorldQuaternion(_q);
      const k = this.pack.headTop / 1.4;
      _hg.copy(this.pole('r')); // (pole() borrows _v, _v2 and _q)
      B.spine_03.getWorldPosition(_v).add(_v3.set(-0.1 * k, (act === 'sweep' ? 0.02 : work ? -0.3 : -0.16) * k, (work ? 0.36 : 0.46) * k).applyQuaternion(_q));
      twoBoneIK(B.upperarm_r, B.lowerarm_r, B.hand_r, _v, _hg, rw);
    }
    // guard: both forearms up in front of the face, chin tucked behind them, whatever the legs are doing
    const gw = this.wGuard.to(s.brace && s.state === 'foot' && !down && !inAttack ? 1 : 0, 18, dt);
    if (gw > 0.01 && B.head && B.spine_03) {
      this.scene.getWorldQuaternion(_q);
      const k = this.pack.headTop / 1.4;
      if (B.spine_02) this.pitch(B.spine_02, 0.1 * gw);
      this.pitch(B.head, 0.14 * gw);
      B.head.getWorldPosition(_v2);
      for (const sd of ['l', 'r'] as const) {
        const up = B['upperarm_' + sd], fore = B['lowerarm_' + sd], hand = B['hand_' + sd];
        if (!up || !fore || !hand) continue;
        _v.copy(_v2).add(_v3.set((sd === 'l' ? 0.085 : -0.085) * k, -0.075 * k, 0.2 * k).applyQuaternion(_q));
        up.getWorldPosition(_hg).add(_v3.set((sd === 'l' ? 0.16 : -0.16) * k, -0.3 * k, 0.1 * k).applyQuaternion(_q)); // elbows down and a little out
        twoBoneIK(up, fore, hand, _v, _hg, gw);
      }
      this.layers.get('fist')?.apply(0, gw); this.layers.get('fistL')?.apply(0, gw);
    }
    // a load overhead: both palms under the golden box, arms nearly locked, riding the step; swung, it goes back over
    // the head and comes down in front
    const lw = this.wLoad.to(s.gold && s.state === 'foot' && !down ? 1 : 0, 16, dt);
    const pw = this.wCord.to(act === 'cord' ? 1 : 0, 16, dt);
    if ((lw > 0.01 || pw > 0.01) && B.upperarm_l && B.upperarm_r && B.lowerarm_l && B.lowerarm_r && B.hand_l && B.hand_r) {
      this.scene.getWorldQuaternion(_q);
      const k = this.pack.headTop / 1.4;
      let a = 1.5, reach = 0.47, wide = 0.17; // angle of the arms in the kid's own side view: 0 straight ahead, pi/2 straight up
      if (lw > 0.01) {
        const g = ATTACK.goldhay, t = r.animT;
        if (r.anim === 'hay' && t < g.end) {
          const up = 1.5, back = 2.15, front = -0.1, ease = (u: number) => u * u * (3 - 2 * u);
          a = t < g.wind ? up + (back - up) * ease(t / g.wind) : t < g.wind + 0.14 ? back + (front - back) * ease((t - g.wind) / 0.14) : front + (up - front) * ease(clamp((t - g.wind - 0.2) / Math.max(0.1, g.rec - 0.2), 0, 1));
        }
        // the head goes down between the arms and the back stays straight under the weight
        if (B.spine_02 && r.anim !== 'hay') this.pitch(B.spine_02, -0.1 * lw);
      } else { a = 1.36; reach = 0.45 - 0.07 * (0.5 + 0.5 * Math.sin(time * 7)); wide = 0.06; if (B.head) this.pitch(B.head, -0.3 * pw); }
      const kk = Math.max(lw, pw);
      for (const sd of ['l', 'r'] as const) {
        const up = B['upperarm_' + sd], sg = sd === 'l' ? 1 : -1;
        up.getWorldPosition(_v4);
        // measured from between the shoulders, so both hands stay level whatever the chest is doing
        B.upperarm_l.getWorldPosition(_v); B.upperarm_r.getWorldPosition(_v2); _v.add(_v2).multiplyScalar(0.5);
        _v.add(_v3.set(sg * wide * k, Math.sin(a) * reach * k, (Math.cos(a) * reach + 0.03) * k).applyQuaternion(_q));
        _hg.copy(_v4).add(_v3.set(sg * 0.42 * k, 0.1 * k, 0.12 * k).applyQuaternion(_q)); // elbows out to the sides
        twoBoneIK(up, B['lowerarm_' + sd], B['hand_' + sd], _v, _hg, kk);
      }
      if (pw > 0.01) { this.layers.get('fist')?.apply(0, pw); this.layers.get('fistL')?.apply(0, pw); }
    }
    // cart: arms forward, weight into the bar, both fists round the real handle; letting go is as smooth
    const root = this.holder.parent;
    if (cart && c.cart && root) {
      // wrists just behind and above the bar so the fingers wrap it, kept in the rig's frame for letting go
      _hr.set(-0.62 - 0.07, 1.016 + 0.03, 0.15).applyMatrix4(c.cart);
      _hl.set(-0.62 - 0.07, 1.016 + 0.03, -0.15).applyMatrix4(c.cart);
      _m.copy(root.matrixWorld).invert();
      this.cartR.copy(_hr).applyMatrix4(_m); this.cartL.copy(_hl).applyMatrix4(_m); this.cartSeen = true;
    } else if (this.cartSeen && root) {
      _hr.copy(this.cartR).applyMatrix4(root.matrixWorld); _hl.copy(this.cartL).applyMatrix4(root.matrixWorld);
    }
    const kw = this.wCart.to(cart && this.cartSeen ? 1 : 0, LAYER, dt);
    if (kw > 0.001 && this.cartSeen) {
      const lean = clamp(s.speed / 8, 0, 1), boost = r.boostT < 0.42 ? Math.sin(Math.min(1, r.boostT / 0.42) * Math.PI) : 0;
      this.layers.get('push')?.apply(0.4, kw);
      this.layers.get('fistL')?.apply(0, kw);
      // a little weight into the bar, the head staying up and well over it (it used to dip to the bar at speed)
      const tip = (0.03 + 0.05 * lean + 0.07 * boost + (r.lurchT < 0.34 ? 0.16 * (1 - r.lurchT / 0.34) : 0)) * kw;
      // (the bar is at 1.05 m and these are children: the jog's own lean comes off again wherever it would bring the
      // chin down to the hands)
      if (B.head && B.spine_01) {
        const hk = this.pack.headTop / 1.4, need = (_hr.y + _hl.y) / 2 + 0.2 * hk - B.head.getWorldPosition(_v).y;
        if (need > 0) this.pitch(B.spine_01, -Math.min(0.32, need / (0.42 * hk)) * kw);
      }
      if (B.spine_02) this.pitch(B.spine_02, tip);
      if (B.neck_01) this.pitch(B.neck_01, -tip * 0.45);
      if (B.head) this.pitch(B.head, -tip * 0.45);
      if (B.upperarm_r && B.lowerarm_r && B.hand_r) twoBoneIK(B.upperarm_r, B.lowerarm_r, B.hand_r, _hr, this.pole('r'), kw);
      if (B.upperarm_l && B.lowerarm_l && B.hand_l) twoBoneIK(B.upperarm_l, B.lowerarm_l, B.hand_l, _hl, this.pole('l'), kw);
    } else if (kw <= 0.001) this.cartSeen = false;

    // 4. procedural extras
    // boost: a scooter kick off the floor, the right foot pushing back
    if (cart && r.boostT < 0.42) {
      const u = Math.sin(Math.min(1, r.boostT / 0.42) * Math.PI);
      this.bend(B.thigh_r, 0.95 * u); this.bend(B.calf_r, 0.3 * u);
      this.bend(B.thigh_l, -0.25 * u); this.bend(B.calf_l, 0.5 * u);
    }
    // marbles: bowled underhand out of the dip, the arm swinging from behind to out in front
    const sc = ATTACK.scatter, sw = this.wSwing.to(r.anim === 'scatter' && r.animT < sc.end && !down ? 1 : 0, 30, dt);
    if (sw > 0.001) {
      const wind = r.animT < sc.wind, u = wind ? r.animT / sc.wind : Math.min(1, (r.animT - sc.wind) / 0.18);
      const a = wind ? 0.8 * u : 0.8 - 1.9 * (1 - (1 - u) * (1 - u)); // back, then through and up to the front
      this.bend(B.upperarm_r, a * sw); this.bend(B.lowerarm_r, -0.25 * sw);
    }
    // gunked: arms held away from the mess, a sticky side-to-side trudge, head down
    const gk = this.wTrudge.to(s.gunkT > 0 && s.state === 'foot' && !down ? 1 : 0, 6, dt);
    if (gk > 0.001) {
      this.abduct(B.upperarm_l, 0.5 * gk); this.abduct(B.upperarm_r, -0.5 * gk);
      if (s.speed > 0.5) this.abduct(B.spine_01, Math.sin(this.phase * Math.PI * 2) * 0.08 * gk);
      if (B.head) this.pitch(B.head, 0.15 * gk);
    }
    // a short stun: a wobble on the spot (a long one plays the dizzy clip)
    const wb = this.wWobble.to(s.stun > 0 && s.state === 'foot' && !down && !this.dizzy ? 1 : 0, 10, dt);
    if (wb > 0.001) {
      this.abduct(B.spine_02, Math.sin(time * 11 + this.id) * 0.1 * wb);
      if (B.spine_02) this.pitch(B.spine_02, 0.1 * wb);
    }
    // out cold, cartoon style: flat on the back, legs pedalling in the air, arms waving
    const pd = this.wPedal.to(this.koLying ? 1 : 0, 3, dt);
    if (pd > 0.001) {
      const a = time * 4.4 + this.id * 1.7, sn = Math.sin(a), cs = Math.cos(a), wa = Math.sin(time * 2.6 + this.id);
      // (heels drumming just off the floor, knees low: legs held up in the air would show the camera at the feet
      // the underside of the rise)
      this.bend(B.thigh_l, -(0.34 + 0.2 * sn) * pd); this.bend(B.thigh_r, -(0.34 - 0.2 * sn) * pd);
      this.bend(B.calf_l, (0.5 + 0.32 * cs) * pd); this.bend(B.calf_r, (0.5 - 0.32 * cs) * pd);
      this.bend(B.upperarm_l, -(0.45 + 0.3 * wa) * pd); this.bend(B.upperarm_r, -(0.45 - 0.3 * wa) * pd);
    }
    // the basket, haul and spares come off while the kid lies on its back, and are back the moment it sits up
    const bv = this.wBack.to(this.onBack ? 0 : 1, 22, dt);
    this.back.scale.copy(this.backScale).multiplyScalar(Math.max(1e-3, bv));
    this.back.visible = this.rear.visible = bv > 0.02;
    // hands and fingers never sink into the floor (slides, getting up, lying about)
    if (down || r.upT < 0.5) {
      const floor = root ? root.getWorldPosition(_v2).y : 0;
      for (const sd of ['l', 'r'] as const) {
        const hand = B['hand_' + sd], fore = B['lowerarm_' + sd], up = B['upperarm_' + sd];
        if (!hand || !fore || !up) continue;
        let low = hand.getWorldPosition(_v).y;
        for (const t of this.tips[sd]) low = Math.min(low, t.getWorldPosition(_v3).y - 0.012); // the pad is past the last joint
        if (low < floor + 0.02) { hand.getWorldPosition(_v); _v.y += floor + 0.02 - low; twoBoneIK(up, fore, hand, _v, null, 1); }
      }
    }

    // 5. the head toward the aim (a short stun shakes it), never further round from the legs than a neck turns
    const want = upright ? clamp(wrapAngle(s.aimYaw - s.yaw), -1.1, 1.1) * 0.8 * (s.tauntT > 0 || inAttack ? 0.3 : 1) : 0;
    const L = this.lookS.to(want, 12, dt) + Math.sin(time * 7 + this.id) * 0.35 * wb;
    if (upright && B.head && B.neck_01) {
      let t = L;
      if (p0 !== null && h0 !== null) {
        const p2 = this.yaw(B.pelvis), hc = this.yaw(B.head);
        if (p2 !== null && hc !== null) {
          const lim = Math.max(HEAD_MAX, Math.abs(wrapAngle(h0 - p0))), d = wrapAngle(hc + L - p2);
          if (Math.abs(d) > lim) t = L - (d - Math.sign(d) * lim);
        }
      }
      t = clamp(t, -1.4, 1.4);
      this.turn(B.neck_01, t * 0.4); this.turn(B.head, t * 0.6);
    }

    // 6. off its feet, a kid keeps its legs together
    this.legsTogether();
  }

  /** A kid lying down, thrown onto its back, diving or tumbling keeps its legs together (child safety: no camera,
   *  however low, gets a view between the legs). How far the pelvis leans from upright sets how much: nothing while
   *  it stands, runs, sits or pushes a cart, all of it from 60 degrees. Each thigh keeps its swing and loses its
   *  spread: seen from the pelvis, its direction turns until the knee sits beside the other one (the hips are
   *  wider apart than two knees side by side, so the thighs close a little toward the knees, as legs laid
   *  together do). Whatever clip, blend or procedural layer set the pose, this comes after it. */
  private legsTogether() {
    const B = this.B, p = B.pelvis, f = p && this.fwdL.get(p), l = p && this.leftL.get(p);
    if (!p || !f || !l) return;
    p.getWorldQuaternion(_q);
    const upY = _v4.copy(f).cross(l).applyQuaternion(_q).normalize().y; // the pelvis's own up, against the world's
    const x = clamp((upY - LEGS_UP1) / (LEGS_UP0 - LEGS_UP1), 0, 1), w = 1 - x * x * (3 - 2 * x);
    if (w < 0.002) return;
    const left = _v3.copy(l).applyQuaternion(_q).normalize();
    if (!B.thigh_l || !B.thigh_r) return;
    const half = 0.5 * Math.abs(B.thigh_l.getWorldPosition(_v).sub(B.thigh_r.getWorldPosition(_v2)).dot(left)); // hip joint to centre plane
    for (const sd of ['l', 'r'] as const) {
      const th = B['thigh_' + sd], ca = B['calf_' + sd];
      if (!th || !ca) continue;
      th.getWorldPosition(_v); ca.getWorldPosition(_v2);
      const len = _v2.sub(_v).length();
      if (len < 1e-4) continue;
      const d = _v2.divideScalar(len); // hip to knee
      // sideways part of that direction, counted outward for either leg, and where it is to be
      const out = sd === 'l' ? 1 : -1, s = d.dot(left) * out;
      const s0 = clamp((LEGS_KNEE * this.pack.legScale - half) / len, -0.35, 0.05), t = clamp(s, s0 - LEGS_SIDE, s0 + LEGS_SIDE);
      if (s === t) continue;
      // the same direction with less of its sideways part: the thigh turns onto it about the axis square to both
      _v.copy(d).addScaledVector(left, (t - s) * w * out).normalize();
      const axis = _v4.copy(d).cross(_v), sin = axis.length();
      if (sin < 1e-5) continue;
      rotateWorld(th, axis.divideScalar(sin), Math.asin(Math.min(1, sin)));
    }
  }

  /** Yaw of a bone's bind-pose forward in the pack's frame (radians, the sim's sense; _qs holds the frame), or null
   *  while that forward points steeply up or down (lying, bent double: more than 58 degrees off level). */
  private yaw(b: THREE.Object3D | undefined): number | null {
    const f = b && this.fwdL.get(b);
    if (!b || !f) return null;
    b.getWorldQuaternion(_q).premultiply(_qs);
    _v.copy(f).applyQuaternion(_q);
    if (Math.abs(_v.y) > 0.85) return null;
    return Math.atan2(-_v.x, _v.z);
  }
  /** Turn a bone about the vertical by a (the sim's sense: positive turns the kid's front toward its right). */
  private turn(b: THREE.Object3D | undefined, a: number) { if (b && a) rotateWorld(b, UP, -a); }
  /** Bend a spine bone forward by angle a (radians): about the kid's left axis (+X in the pack). */
  private pitch(bone: THREE.Object3D, a: number) {
    this.scene.getWorldQuaternion(_q);
    rotateWorld(bone, _v3.set(1, 0, 0).applyQuaternion(_q).normalize(), a);
  }
  /** Swing a limb about the pelvis' own left axis (lying down too): positive takes a hanging limb backwards. */
  private bend(b: THREE.Object3D | undefined, a: number) {
    const p = this.B.pelvis, l = p && this.leftL.get(p);
    if (!b || !l || !a) return;
    p.getWorldQuaternion(_q);
    rotateWorld(b, _v3.copy(l).applyQuaternion(_q).normalize(), a);
  }
  /** Roll a bone about the chest's forward axis: positive lifts a hanging left arm out to the side. */
  private abduct(b: THREE.Object3D | undefined, a: number) {
    const ch = this.B.spine_03, f = ch && this.fwdL.get(ch);
    if (!b || !f || !a) return;
    ch.getWorldQuaternion(_q);
    rotateWorld(b, _v3.copy(f).applyQuaternion(_q).normalize(), a);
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

  // Targets are whole faces. A pack's baked resting face counts as already there (the morphs carry the difference,
  // negative where an expression takes some of it away), so a frown drops the baked smile and a grin does not pile
  // on top of it.
  private faceUpdate(c: KidFrame, dt: number) {
    if (!this.faceIdx.length) return;
    const { s, r, w } = c;
    const down = s.downT > 0 || r.prone > 0.05;
    const ended = w.ms.phase === 'ended';
    const taunt = s.tauntT > 0 || r.tauntT >= 0;
    const effort = !!s.act || s.speed > 6.2 || s.charge > 0 || s.comboT > 0 || s.tackleT > 0 || (r.anim in ATTACK && r.animT < 0.5);
    let name = 'rest', wobL = 0, wobR = 0;
    if (this.forceFace) name = this.forceFace;
    else if (r.mood) name = r.mood;
    else if (s.state === 'ko') { name = 'out'; const wob = Math.sin(c.time * 3 + this.id); wobL = 0.12 * wob; wobR = -0.1 * wob; }
    else if (s.state === 'out' || (ended && !w.ms.winners.includes(s.id) && !(s.place > 0 && s.place <= 3))) name = 'sad';
    else if (ended) name = w.ms.winners.includes(s.id) ? 'cheer' : 'happy';
    else if (r.hurtT < 0.45) name = 'hurt';
    else if (down || s.stun > 0 || r.staggerT < T.guardBreakStun) { name = 'dizzy'; const wob = Math.sin(c.time * 5 + this.id); wobL = 0.15 * wob; wobR = -0.1 * wob; }
    else if (taunt) { const n = (s.tauntT > 0 ? s.tauntN : r.tauntN) & 3; name = n === 0 ? 'smirk' : n === 3 ? 'cheer' : 'happy'; }
    else if (effort) name = 'effort';
    else if (this.happyT < 1.2) name = 'happy';
    // a clip that names its face is played with it (the sulk on the floor is sad whatever else is going on)
    if (!this.forceFace) for (const sl of this.slots.values()) if (sl.w > 0.5 && sl.meta.face && FACE_PRESETS[sl.meta.face]) name = sl.meta.face;
    this.look(name, wobL, wobR, dt);
  }
  /** towards this expression, with a blink every 2-6 s (eyes already shut skip them) */
  private look(name: string, wobL: number, wobR: number, dt: number) {
    this.blinkT += dt;
    if (this.blinkT > this.blinkNext) { this.blinkT = 0; this.blinkNext = 2 + ((this.id * 37 + this.frame) % 41) / 10; }
    const bl = this.blinkT < 0.14 ? Math.sin((this.blinkT / 0.14) * Math.PI) : 0;
    this.faceTarget(FACE_PRESETS[name] ?? FACE_PRESETS.rest, wobL, wobR, bl);
    const cur = this.faceCur, t = this.faceTgt, kf = 1 - Math.exp(-14 * dt), kb = 1 - Math.exp(-60 * dt);
    for (let i = 0; i < cur.length; i++) cur[i] += (t[i] - cur[i]) * (i <= 1 ? kb : kf);
    this.faceWrite();
  }
  // morph weights for an expression: the art track's setFace (kidmat.js)
  private faceTarget(P: Face, wobL: number, wobR: number, bl: number) {
    const lv = P.rest, R = this.faceRest, t = this.faceTgt, n = FACE.length;
    const off = this.restOffIdx >= 0, plain = !this.pack.restBaked;
    for (let i = 0; i < n; i++) {
      let a = P[FACE[i]] ?? 0;
      if (i === 0) a = Math.max(a + wobL, bl); else if (i === 1) a = Math.max(a + wobR, bl);
      else if (i === F.jawOpen) a = Math.min(a, !this.hasMouth ? JAW_NO_MOUTH : P === FACE_PRESETS.shout ? 1 : JAW_SMILE);
      if (plain) a = Math.max(a, lv * (REST_PLAIN[FACE[i]] ?? 0));
      // with a restOff morph: restOff = 1 - rest, key = max(0, weight - rest * resting[key]). Without one (an
      // older pack that bakes its rest): the keys themselves take the rest out again
      // (the lips: the baked rest of most kids parts them on a strip of teeth. An expression that does not open
      // the mouth takes that off again, so a resting kid's mouth is shut: these keys may go under the baked amount)
      if (off && LIPS[i]) t[i] = Math.min(1, a) - lv * R[i];
      else t[i] = off || plain ? Math.max(0, Math.min(1, a) - lv * R[i]) : Math.max(Math.min(1, a), lv * R[i]) - R[i];
    }
    t[n] = off ? 1 - lv : 0;
  }
  private faceWrite() {
    const cur = this.faceCur, n = FACE.length;
    for (const m of this.lod0) {
      const inf = m.morphTargetInfluences;
      if (!inf) continue;
      for (let i = 0; i < this.faceIdx.length; i++) { const j = this.faceIdx[i]; if (j >= 0) inf[j] = cur[i]; }
      if (this.restOffIdx >= 0) inf[this.restOffIdx] = cur[n];
    }
  }
  /** Look-dev and tests: show a FACE_PRESETS expression at once (no easing, no blink). */
  snapFace(name: string) {
    this.faceTarget(FACE_PRESETS[name] ?? FACE_PRESETS.rest, 0, 0, 0);
    this.faceCur.set(this.faceTgt); this.faceWrite();
  }

  private snapIn = false;
  /** A jump cut: the next frame is posed from scratch, with nothing easing in from the last shot. */
  cut() {
    this.posed = false; this.snapIn = true;
    for (const s of this.slots.values()) { s.w = 0; s.tgt = 0; }
    for (const a of this.flinch.values()) a.weight = 0;
    this.flinchOn.clear(); this.dyn.reset();
    this.lastState = ''; this.stateT = 0; this.endT = -1; this.shotT = 9; this.lastRecoil = 0; this.happyT = 9; this.squash = 0; this.dtAcc = 0;
    this.hipTgt = 0; this.wasLying = false; this.koFromFloor = false; this.holder.position.set(0, 0, 0);
    for (const sp of [this.hip, this.lookS, this.wChest, this.wAim, this.wFist, this.wCart, this.wGuard, this.wLoad, this.wCord, this.wReach, this.wTrudge, this.wWobble, this.wPedal, this.wSwing]) sp.set(0);
    this.wBack.set(1);
  }

  /** Ready for the next match: nothing playing, nothing attached, shaders still built. */
  reset() {
    this.live = false; this.posed = false;
    this.mixer.stopAllAction();
    for (const s of this.slots.values()) { s.w = 0; s.tgt = 0; s.t = 0; s.playing = false; s.act.weight = 0; }
    for (const a of this.flinch.values()) a.weight = 0;
    this.flinchOn.clear();
    this.handR.clear(); this.back.clear(); this.rear.clear();
    this.back.scale.copy(this.backScale); this.back.visible = this.rear.visible = true;
    this.holder.removeFromParent(); this.holder.visible = false;
    this.holder.position.set(0, 0, 0); this.holder.rotation.set(0, Math.PI / 2, 0); this.holder.scale.set(1, 1, 1);
    this.faceCur.fill(0); this.forceFace = null; this.gunkU.kidGunk.value = 0;
    for (const m of this.lod0) m.morphTargetInfluences?.fill(0);
    this.gunkOn = false;
    this.setHue(null); this.wear(OWN);
    for (const x of this.swaps) x.mesh.material = x.clean;
    this.dyn.reset();
    this.lastState = ''; this.stateT = 0; this.endT = -1; this.shotT = 9; this.lastRecoil = 0;
    this.idleVar = ''; this.idleVarT = 0; this.happyT = 9; this.squash = 0; this.phase = 0; this.dtAcc = 0;
    this.cleanOk = false; this.cartSeen = false; this.backMode = false; this.hipTgt = 0;
    this.wasLying = false; this.koFromFloor = false;
    for (const sp of [this.hip, this.lookS, this.wChest, this.wAim, this.wFist, this.wCart, this.wGuard, this.wLoad, this.wCord, this.wReach, this.wTrudge, this.wWobble, this.wPedal, this.wSwing]) sp.set(0);
    this.wBack.set(1);
  }

  dispose() {
    this.setHue(null);
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.scene);
    for (const m of this.mats) m.dispose();
    this.holder.removeFromParent();
  }
}
