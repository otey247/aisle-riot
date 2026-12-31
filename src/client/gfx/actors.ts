// Contestants, carts and ride-on cars. Every kid has a procedural body built from primitives and animated
// from simulation state. A contestant whose skinned pack ships (assets/characters/kids/<name>/) swaps to it
// once it has loaded and its shaders are built (kids/kid.ts); the procedural rig keeps running underneath
// for its timers and slapstick bookkeeping, and stays the body for every kid without a pack.
import * as THREE from 'three';
import type { World } from '../../sim/world';
import type { Shopper, SimEvent } from '../../sim/state';
import { T, CONTESTANTS, PIECES, SHOW_RAMP } from '../../sim/defs';
import { uphill, type Flier } from '../../sim/ramps';
import { clamp, wrapAngle } from '../../sim/util';
import type { Settings, Profile } from '../settings';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Batch } from './batch';
import { Mold, X, sph, cap, cyl, cone, tor, rbox, buildKid, buildPack, faceGeos, faceX, CAST, K, type Look, type Hat } from './charkit';
import { TagPicker, tagScale } from './tags';
import { nameTagTex, numberTex, contestantColor, contestantCss, DISPLAY_FONT } from './textures';
import type { Interp } from './interp';
import type { Quality } from './quality';
import { kidLib, type KidPack } from './kids/pack';
import { SkinnedKid, type KidFrame } from './kids/kid';
import { DRESS } from '../looks';
import { FALL, REELS, HEAVY, reeled, touchTier } from './impact';

const INK = 0x22252b;
export const GUNK = 0x4fdc22; // the show's signature gunk
const NOODLE_R = 0.055, NOODLE_SEG = 0.44;

// joint indices
const BY = 0, LEAN = 1, ROLL = 2, TP = 3, TW = 4, HY = 5, HP = 6, ALS = 7, ALA = 8, EL = 9, ARS = 10, ARA = 11, ER = 12, LLS = 13, KL = 14, LRS = 15, KR = 16, BX = 17, SQ = 18, SPIN = 19, NJ = 20;

interface Shared {
  eyes: THREE.BufferGeometry; brow: THREE.BufferGeometry; smile: THREE.BufferGeometry; mouthO: THREE.BufferGeometry;
  ring: THREE.BufferGeometry; bowl: THREE.BufferGeometry;
  bat: THREE.BufferGeometry; blaster: THREE.BufferGeometry; ball: THREE.BufferGeometry;
  noodleSeg: THREE.BufferGeometry; noodleFull: THREE.BufferGeometry; balloon: THREE.BufferGeometry; bag: THREE.BufferGeometry;
  gunkCap: THREE.BufferGeometry; gunkBody: THREE.BufferGeometry; gunkBlob: THREE.BufferGeometry;
  gunkM: THREE.Material;
  char: THREE.Material; gloss: THREE.Material; ink: THREE.Material; mouth: THREE.Material; glass: THREE.Material;
  gadget: THREE.Material; ballM: THREE.Material;
}

function makeShared(): Shared {
  const std = (c: number, r = 0.6) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
  const f = faceGeos();
  // foam bat: grip at the origin, foam along +Y
  const bat = new Mold();
  bat.add(cap(0.082, 0.56, 14), 0x7fd13b, X(0, 0.53, 0));
  bat.add(cyl(0.036, 0.036, 0.26, 10), 0x1d1f24, X(0, 0.05, 0));
  bat.add(sph(0.045, 10, 8), 0x1d1f24, X(0, -0.08, 0, 0, 0, 0, 1, 0.6, 1));
  bat.add(tor(0.083, 0.013, 6, 16), 0xffffff, X(0, 0.3, 0, Math.PI / 2, 0, 0));
  bat.add(tor(0.083, 0.013, 6, 16), 0xffd23a, X(0, 0.76, 0, Math.PI / 2, 0, 0));
  // toy blaster: muzzle along +X, grip down
  const bl = new Mold();
  bl.add(rbox(0.36, 0.115, 0.085, 0.035), 0xff6a13, X(0.13, 0.012, 0));
  bl.add(cyl(0.032, 0.032, 0.18, 12), 0xf4f2ec, X(0.39, 0.02, 0, 0, 0, Math.PI / 2));
  bl.add(cyl(0.04, 0.04, 0.035, 12), 0xff6a13, X(0.485, 0.02, 0, 0, 0, Math.PI / 2));
  bl.add(rbox(0.075, 0.18, 0.062, 0.022), 0x1d1f24, X(-0.005, -0.115, 0, 0, 0, -0.18));
  bl.add(cyl(0.062, 0.062, 0.075, 14), 0xffd23a, X(0.17, -0.07, 0, Math.PI / 2, 0, 0));
  bl.add(rbox(0.2, 0.04, 0.05, 0.014), 0x2f7de0, X(0.06, 0.088, 0));
  bl.add(rbox(0.09, 0.1, 0.07, 0.025), 0x2f7de0, X(-0.1, 0.02, 0));
  bl.add(tor(0.035, 0.008, 5, 12, Math.PI), 0x1d1f24, X(0.07, -0.05, 0, 0, 0, Math.PI));
  // Mega Noodle: one foam segment (base at the origin, along +Y); three of them chain into a tube that can bend
  const NOODLE = 0xff3fa4, NOODLE_HI = 0xff8fd0;
  const seg = new Mold();
  seg.add(cap(NOODLE_R, NOODLE_SEG, 12), NOODLE, X(0, NOODLE_SEG / 2, 0));
  seg.add(tor(NOODLE_R + 0.002, 0.008, 5, 14), NOODLE_HI, X(0, NOODLE_SEG * 0.5, 0, Math.PI / 2, 0, 0));
  // the whole tube with a lazy curve, for the one lying on the floor
  const nf = new Mold();
  for (let i = 0; i < 3; i++) nf.add(cap(NOODLE_R, NOODLE_SEG, 12), NOODLE, X(Math.sin(i * 0.5) * 0.05 - 0.02, (i + 0.5) * NOODLE_SEG * 0.96, 0, 0, 0, -0.12 * (i - 1)));
  nf.add(tor(NOODLE_R + 0.002, 0.01, 5, 14), NOODLE_HI, X(0.03, NOODLE_SEG * 1.5, 0, Math.PI / 2, 0, 0));
  // gunk balloon: a fat teardrop hanging from its knot (knot at the top, origin at the centre)
  const bal = new Mold();
  bal.add(sph(0.13, 16, 12), 0x57e02a, X(0, -0.012, 0, 0, 0, 0, 1, 1.12, 1));
  bal.add(cone(0.05, 0.1, 10), 0x57e02a, X(0, 0.15, 0));
  bal.add(tor(0.02, 0.011, 5, 10), 0x3fb81a, X(0, 0.2, 0, Math.PI / 2, 0, 0));
  bal.add(sph(0.035, 8, 6), 0xd8ffc4, X(0.07, 0.05, 0.05, 0, 0, 0.5, 0.5, 1, 0.5));
  // marbles: a drawstring pouch with a few glass marbles showing
  const bag = new Mold();
  bag.add(sph(0.105, 14, 10), 0x27408f, X(0, -0.12, 0, 0, 0, 0, 1, 1.12, 0.86));
  bag.add(cyl(0.035, 0.07, 0.07, 10), 0x27408f, X(0, -0.005, 0));
  bag.add(cyl(0.062, 0.03, 0.045, 10, true), 0x2f4da8, X(0, 0.045, 0));
  bag.add(tor(0.037, 0.009, 5, 12), 0xf2c230, X(0, 0.015, 0, Math.PI / 2, 0, 0));
  bag.add(sph(0.03, 8, 6), 0x7fe3ff, X(0.012, 0.062, 0.008)); bag.add(sph(0.026, 8, 6), 0xff5a4f, X(-0.02, 0.058, -0.012)); bag.add(sph(0.022, 8, 6), 0xf5f5f5, X(0.0, 0.07, -0.02));
  bag.add(rbox(0.07, 0.05, 0.006, 0.004), 0xf4f2ec, X(0, -0.12, 0.092));
  // gunk: a cap that sits over the head and runs down the sides, a mantle for the shoulders and pack, a blob for the hat
  const { HA, HB, HC } = K;
  const gc = new Mold();
  { const dome = new THREE.SphereGeometry(1, 18, 8, 0, Math.PI * 2, 0, Math.PI * 0.47); gc.add(dome, 0xffffff, X(0, 0, 0, 0, 0, 0, HA + 0.04, HB + 0.045, HC + 0.04)); }
  for (let i = 0; i < 9; i++) {
    const a = 0.75 + i * 0.6 + Math.sin(i * 2.3) * 0.12; // skip the face
    if (Math.cos(a) > 0.72) continue;
    const len = 0.07 + 0.09 * Math.abs(Math.sin(i * 1.7 + 0.4)), rr2 = 0.03 + 0.012 * Math.abs(Math.cos(i * 2.9));
    const y0 = 0.05, k = Math.sqrt(Math.max(0, 1 - (y0 / (HB + 0.045)) ** 2));
    gc.add(cap(rr2, len, 8), 0xffffff, X(Math.cos(a) * (HA + 0.03) * k, y0 - len / 2, Math.sin(a) * (HC + 0.03) * k));
  }
  gc.add(cap(0.024, 0.05, 8), 0xffffff, X((HA + 0.02) * 0.93, 0.07, 0.15)); // one brave drip down the forehead
  const gb = new Mold();
  for (const side of [-1, 1]) {
    gb.add(sph(0.12, 12, 8), 0xffffff, X(0, K.shoulderY + 0.02, side * (K.shoulderZ - 0.02), 0, 0, 0, 1.05, 0.5, 1.1));
    gb.add(cap(0.03, 0.12, 8), 0xffffff, X(0.09, K.shoulderY - 0.1, side * 0.16));
    gb.add(cap(0.026, 0.09, 8), 0xffffff, X(-0.03, K.shoulderY - 0.13, side * (K.shoulderZ + 0.07)));
  }
  gb.add(sph(0.15, 12, 8), 0xffffff, X(K.toteX - 0.06, K.shoulderY - 0.02, 0, 0, 0, 0, 1.1, 0.42, 1.5));
  gb.add(cap(0.034, 0.16, 8), 0xffffff, X(K.toteX - 0.2, K.shoulderY - 0.15, 0.07)); gb.add(cap(0.028, 0.1, 8), 0xffffff, X(K.toteX - 0.2, K.shoulderY - 0.12, -0.1));
  const blob = new Mold();
  blob.add(sph(0.13, 12, 8), 0xffffff, X(0, 0, 0, 0, 0, 0, 1.15, 0.5, 1.15));
  blob.add(cap(0.03, 0.1, 8), 0xffffff, X(-0.11, -0.06, 0.05)); blob.add(cap(0.026, 0.07, 8), 0xffffff, X(0.03, -0.05, -0.12)); blob.add(cap(0.024, 0.12, 8), 0xffffff, X(-0.04, -0.07, -0.1));
  return {
    noodleSeg: seg.geometry(), noodleFull: nf.geometry(), balloon: bal.geometry(), bag: bag.geometry(),
    gunkCap: gc.geometry(), gunkBody: gb.geometry(), gunkBlob: blob.geometry(),
    gunkM: new THREE.MeshStandardMaterial({ color: GUNK, roughness: 0.12, metalness: 0, envMapIntensity: 1.4, emissive: 0x143a04, emissiveIntensity: 0.3 }),
    eyes: f.eyes, brow: f.brow, smile: f.smile, mouthO: f.mouthO,
    ring: new THREE.RingGeometry(0.4, 0.47, 32).rotateX(-Math.PI / 2), bowl: new THREE.SphereGeometry(0.365, 24, 16),
    bat: bat.geometry(), blaster: bl.geometry(), ball: new THREE.SphereGeometry(0.15, 14, 10),
    char: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.74 }),
    gloss: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.22 }),
    ink: std(INK, 0.75), mouth: std(0x4a1614, 0.6),
    glass: new THREE.MeshStandardMaterial({ color: 0xcfe6ff, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.2, depthWrite: false, envMapIntensity: 2.2 }),
    gadget: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), ballM: std(0xd5202c, 0.45),
  };
}

// The local player's headgear follows the outfit worn.
const OUTFIT_HAT: Record<string, Hat> = { 'outfit-nightshift': 'lamp', 'outfit-mint': 'bobble', 'outfit-royal': 'crown', 'outfit-gold': 'crown' };
// The cartoon body's crown (about 1.73 m) brought down to the skinned kids' (Jules 1.39 m, Nell 1.41 m) in a mixed cast.
const MIXED_SCALE = 0.81;

class Rig {
  root = new THREE.Group();
  body = new THREE.Group(); torso = new THREE.Group(); head = new THREE.Group();
  armL = new THREE.Group(); foreL = new THREE.Group(); armR = new THREE.Group(); foreR = new THREE.Group();
  legL = new THREE.Group(); shinL = new THREE.Group(); legR = new THREE.Group(); shinR = new THREE.Group();
  tote = new THREE.Group(); toteAnchor = new THREE.Group();
  ring: THREE.Mesh; tag: THREE.Sprite | null = null; bar: THREE.Sprite | null = null; barFill: THREE.Sprite | null = null;
  bat: THREE.Mesh; blaster: THREE.Mesh; ball: THREE.Mesh;
  noodle = new THREE.Group(); noodleB = new THREE.Group(); noodleC = new THREE.Group();
  balloon: THREE.Mesh; spare: THREE.Mesh[] = []; bag: THREE.Mesh;
  gunkCap: THREE.Mesh; gunkBody: THREE.Mesh; gunkHat: THREE.Mesh;
  // brawling state that lives on the rig (all cosmetic)
  staggerT = 9; reelT = 9; told = false; boostT = 9; lurchT = 9; prone = 0; downAge = 0; downKind: 'back' | 'slip' | 'ram' | 'face' = 'back'; wasDown = false; upT = 9;
  spin = 0; spinV = 0; flex = 0; flexV = 0; side = 1; coat = 0; gunk = 0; prevCharge = 0; lastAtk = ''; tauntT = -1; tauntN = 0; chargeHeld = 0;
  cur = new Float32Array(NJ); tgt = new Float32Array(NJ);
  phase = 0; anim = ''; animT = 9; recoil = 0; hurtT = 9; grabT = 9; grabArm = 0; landT = 9; cheer = 0;
  vis = 1; lastState = ''; blink = 0; idleSeed: number;
  eyes: THREE.Mesh; browL: THREE.Mesh; browR: THREE.Mesh; mouth: THREE.Mesh; mouthO: THREE.Mesh; number: THREE.Mesh;
  prop: THREE.Mesh | null = null; tails: THREE.Mesh | null = null;
  face = 0; // -1 dazed .. 0 neutral .. 1 effort
  inLens = false;
  tagY = 2.2; browY = K.browY;
  /** body scale: below 1 when skinned kids share the floor, so the cartoon body stands as tall as a real kid */
  scale = 1; hatTop = 0;
  mats: { dispose(): void }[] = []; geos: THREE.BufferGeometry[] = []; // this rig's own (not shared) resources
  casters: THREE.Mesh[] = []; shadowOn = true;
  // the skinned body, once its pack has loaded (null: procedural)
  kid: SkinnedKid | null = null; kidMeshes: THREE.Mesh[] = []; far = false;
  /** there is a model for them, and it has not turned out to be missing */
  modelled = false;
  hurtK = ''; // what hit them last (picks the flinch)
  /** a part in the staged ending (finale.ts): the clip they play, how long for, and the face that goes with it */
  act = ''; actT = 0; mood = ''; hand = false;
  numberM: THREE.Material; look: Look; col: THREE.Color; id: number;

  constructor(id: number, sh: Shared, isMe: boolean, look: Look) {
    this.idleSeed = id * 1.731;
    this.id = id; this.look = look;
    const col = this.col = contestantColor(id);
    const g = buildKid(look, col);
    this.mats.push(g.pelvis, g.thigh, g.shin, g.torso, g.upper, g.fore, g.head);
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0, shadow = true) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = shadow; if (shadow) this.casters.push(m); parent.add(m); return m;
    };
    this.root.add(this.body);
    this.root.matrixWorldAutoUpdate = false; // ActorsGfx.update refreshes every visible rig once a frame
    // hips and legs
    add(g.pelvis, sh.char, this.body, 0, K.pelvis, 0);
    for (const side of [-1, 1]) {
      const leg = side < 0 ? this.legL : this.legR, shin = side < 0 ? this.shinL : this.shinR;
      leg.position.set(0, K.hip, side * K.legZ); this.body.add(leg);
      add(g.thigh, sh.char, leg);
      shin.position.set(0, K.knee, 0); leg.add(shin);
      add(g.shin, sh.char, shin);
    }
    // torso with the backpack basket moulded in
    this.torso.position.set(0, K.torso, 0); this.body.add(this.torso);
    add(g.torso, sh.char, this.torso);
    {
      // race number: big on the backpack, small on the chest
      const nb = new Batch(), c = CONTESTANTS[id % 16];
      const bx = K.toteX - 0.288, y0 = K.toteY + 0.05, y1 = K.toteY + 0.27, h = 0.11;
      nb.plane([bx, y0, -h], [bx, y0, h], [bx, y1, h], [bx, y1, -h]);
      const cx = g.chestX, ch = 0.06;
      nb.plane([cx + 0.008, 0.215, ch], [cx + 0.008, 0.215, -ch], [cx - 0.012, 0.335, -ch], [cx - 0.012, 0.335, ch]);
      const tex = numberTex(id + 1, c.hue, c.sat, c.lit);
      const nm = this.numberM = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 });
      const ng = nb.geometry();
      this.number = add(ng, nm, this.torso, 0, 0, 0, false);
      this.mats.push(tex, nm, ng);
    }
    this.head.position.set(0, K.headY, 0); this.torso.add(this.head);
    add(g.head, sh.char, this.head);
    const fo = g.eyeOut;
    this.eyes = add(sh.eyes, sh.gloss, this.head, fo, K.eyeY, 0, false);
    // brows and mouth carry the expression: grin, gritted effort, shocked O
    const bxx = faceX(K.browY, K.eyeZ) + fo + 0.003, by = Math.atan2(K.eyeZ, bxx);
    this.browL = add(sh.brow, sh.ink, this.head, bxx, K.browY, -K.eyeZ, false); this.browR = add(sh.brow, sh.ink, this.head, bxx, K.browY, K.eyeZ, false);
    this.browL.rotation.y = by; this.browR.rotation.y = -by;
    const mx = faceX(K.mouthY, 0) + fo - 0.008;
    this.mouth = add(sh.smile, sh.mouth, this.head, mx, K.mouthY, 0, false); this.mouthO = add(sh.mouthO, sh.gloss, this.head, mx + 0.004, K.mouthY - 0.004, 0, false);
    this.mouthO.visible = false;
    if (g.prop) {
      const hold = new THREE.Group(); hold.position.copy(g.propAt); hold.rotation.z = g.propTilt; this.head.add(hold);
      this.prop = add(g.prop, sh.char, hold); this.mats.push(g.prop);
    }
    if (g.tails) { this.tails = add(g.tails, sh.char, this.head, -(K.HA + 0.035), 0, 0.03); this.tails.rotation.z = 1.2; this.mats.push(g.tails); }
    if (g.bowl) { const b = add(sh.bowl, sh.glass, this.head, 0, 0.02, 0, false); b.renderOrder = 2; }
    for (const side of [-1, 1]) {
      const arm = side < 0 ? this.armL : this.armR, fore = side < 0 ? this.foreL : this.foreR;
      arm.position.set(0, K.shoulderY, side * K.shoulderZ); this.torso.add(arm);
      add(g.upper, sh.char, arm);
      fore.position.set(0, K.elbow, 0); arm.add(fore);
      add(g.fore, sh.char, fore);
    }
    // gadgets ride in the right hand
    this.bat = add(sh.bat, sh.gadget, this.foreR, 0.02, K.hand, 0); this.bat.rotation.z = -Math.PI / 2 - 0.2;
    this.blaster = add(sh.blaster, sh.gadget, this.foreR, 0.03, K.hand - 0.03, 0); this.blaster.rotation.z = -Math.PI / 2;
    this.ball = add(sh.ball, sh.ballM, this.foreR, 0.05, K.hand - 0.11, 0);
    this.bat.visible = this.blaster.visible = this.ball.visible = false;
    // Mega Noodle: three foam segments chained so the tube can whip
    this.noodle.position.set(0.02, K.hand, 0); this.noodle.rotation.z = -Math.PI / 2 - 0.35; this.foreR.add(this.noodle);
    { const a = add(sh.noodleSeg, sh.gadget, this.noodle, 0, -0.16, 0); void a; this.noodleB.position.set(0, NOODLE_SEG - 0.16, 0); this.noodle.add(this.noodleB); add(sh.noodleSeg, sh.gadget, this.noodleB); this.noodleC.position.set(0, NOODLE_SEG, 0); this.noodleB.add(this.noodleC); add(sh.noodleSeg, sh.gadget, this.noodleC); }
    this.balloon = add(sh.balloon, sh.gunkM, this.foreR, 0.06, K.hand - 0.12, 0); this.balloon.rotation.z = Math.PI;
    for (const z of [-0.09, 0.07]) { const b = add(sh.balloon, sh.gunkM, this.torso, -0.02 + z * 0.3, 0.02, -(K.shoulderZ - 0.03) + z * 0.5, false); b.scale.setScalar(0.62); this.spare.push(b); }
    this.bag = add(sh.bag, sh.gadget, this.foreR, 0.03, K.hand - 0.05, 0);
    this.noodle.visible = this.balloon.visible = this.bag.visible = false; this.spare[0].visible = this.spare[1].visible = false;
    // gunk coat: hidden until the kid gets gunked
    this.gunkCap = add(sh.gunkCap, sh.gunkM, this.head, 0, 0, 0, false);
    this.gunkBody = add(sh.gunkBody, sh.gunkM, this.torso, 0, 0, 0, false);
    this.gunkHat = add(sh.gunkBlob, sh.gunkM, this.head, -0.02, g.hatTop + 0.01, 0, false);
    this.gunkCap.visible = this.gunkBody.visible = this.gunkHat.visible = false;
    // the haul stacks inside the backpack
    this.tote.position.set(K.toteX, K.toteY, 0); this.torso.add(this.tote);
    this.toteAnchor.position.set(-0.02, 0.03, 0); this.tote.add(this.toteAnchor);
    this.hatTop = g.hatTop;
    this.tagY = Math.max(2.2, K.torso + K.headY + g.hatTop + 0.3);
    // ground ring
    const ringM = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: isMe ? 0.95 : 0.7, depthWrite: false, toneMapped: false });
    this.mats.push(ringM);
    this.ring = new THREE.Mesh(sh.ring, ringM); this.ring.position.y = 0.03; this.ring.renderOrder = 4;
    if (isMe) this.ring.scale.setScalar(1.12);
    this.root.add(this.ring);
    if (!isMe) {
      const tm = new THREE.SpriteMaterial({ map: nameTagTex(CONTESTANTS[id % 16].name, contestantCss(id)), transparent: true, depthWrite: false });
      this.mats.push(tm, tm.map!); // the tag's canvas goes with its rig (a material does not dispose its map)
      this.tag = new THREE.Sprite(tm); this.tag.scale.set(1.28, 0.32, 1); this.tag.position.y = this.tagY; this.tag.renderOrder = 6;
      this.root.add(this.tag);
      // composure bar under the tag, shown once they have taken a hit
      // (three sprites on one anchor, set apart by their own centres: always square to the lens and always in line)
      const bar = (color: number, order: number) => { const m = new THREE.SpriteMaterial({ color, transparent: true, depthWrite: false, toneMapped: false }); this.mats.push(m); const sp = new THREE.Sprite(m); sp.renderOrder = order; sp.visible = false; this.root.add(sp); return sp; };
      this.bar = bar(0x0c0d10, 6); this.barFill = bar(0xffffff, 7);
    }
    this.cur[BY] = 0; this.tgt.fill(0);
  }

  /** Scale the cartoon body (about the feet) and float the name tag the same hand's width over it. */
  setScale(f: number) {
    this.scale = f;
    this.tagY = f === 1 ? Math.max(2.2, K.torso + K.headY + this.hatTop + 0.3) : f * (K.torso + K.headY + this.hatTop) + 0.3;
    if (this.tag) this.tag.position.y = this.tagY;
  }

  apply() {
    const j = this.cur, f = this.scale;
    this.body.position.set(j[BX] * f, j[BY] * f, 0);
    this.body.rotation.set(j[ROLL], j[SPIN] + this.spin, -j[LEAN]);
    const sq = j[SQ];
    this.body.scale.set((1 + sq * 0.5) * f, (1 - sq) * f, (1 + sq * 0.5) * f);
    this.torso.rotation.set(0, j[TW], -j[TP]);
    this.head.rotation.set(0, j[HY], -j[HP]);
    this.armL.rotation.set(j[ALA], 0, j[ALS]); this.foreL.rotation.z = j[EL];
    this.armR.rotation.set(-j[ARA], 0, j[ARS]); this.foreR.rotation.z = j[ER];
    this.legL.rotation.z = j[LLS]; this.shinL.rotation.z = -j[KL];
    this.legR.rotation.z = j[LRS]; this.shinR.rotation.z = -j[KR];
  }
}

const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1);
const _c = new THREE.Color();
const _fr = new THREE.Frustum(), _sp = new THREE.Sphere(new THREE.Vector3(), 1.3);
// A rig root opts out of the renderer's matrix walk (matrixWorldAutoUpdate = false), so the shopper loop's own
// refresh is the only one each frame: half the matrix work for a cast of skinned kids.
function refreshRoot(o: THREE.Object3D) {
  o.updateMatrix();
  if (o.parent) o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix); else o.matrixWorld.copy(o.matrix);
  o.matrixWorldNeedsUpdate = false;
  for (const c of o.children) c.updateMatrixWorld(true);
}
// skinned kids outlive a match: the next one (or the title's attract loop) takes them back already built
const kidPool = new Map<string, SkinnedKid>();
/** how much of a frame may go on getting models ready while nobody is on the floor, ms */
const WARM_MS = 10;

const CART_CAP = 96;

const LOD0_MAX = 6;
// ---------- wheels in the air ----------
// Nose up off the lip, level at the top, nose down on the way in; a trick is one full turn on top of that. One that is
// cut short by the floor finishes its turn as a tumble.
interface Flight { pitch: number; lift: number; rot: number; spin: number; kind: number; on: boolean; q: THREE.Quaternion; m: THREE.Matrix4 }
const newFlight = (): Flight => ({ pitch: 0, lift: 0, rot: 0, spin: 0, kind: 0, on: false, q: new THREE.Quaternion(), m: new THREE.Matrix4() });
const TRICK_AXIS = [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)];
const AXLE = 0.5;
const _fq = new THREE.Quaternion(), _fr2 = new THREE.Quaternion(), _fv = new THREE.Vector3(), _fm = new THREE.Matrix4(), UPV = new THREE.Vector3(0, 1, 0), ZV = new THREE.Vector3(0, 0, 1);
/** which trick a throw is: everybody has a favourite, and changes it from ramp to ramp */
export const trickKind = (id: number, ramp: number) => (id * 5 + ramp * 2) % 3;
function fly(w: World, o: Flier, f: Flight, dt: number, id: number) {
  let want = 0;
  if (o.fly > 0) want = clamp(Math.atan2(o.vz, Math.max(4, Math.hypot(o.vx, o.vy))) * 0.8, -0.5, 0.6);
  else if (o.ramp >= 0 && w.pieces[o.ramp]) {
    // on the strip: the uphill axle is on it (or off the end of it), the downhill one may still be on the floor
    const r = w.pieces[o.ramp], slope = r.show ? SHOW_RAMP.top / SHOW_RAMP.d : PIECES.ramp.top / PIECES.ramp.d, u = uphill(r), cx = Math.cos(o.yaw), cy = Math.sin(o.yaw), k = cx * u.x + cy * u.y, up = AXLE * slope * Math.abs(k), sg = k >= 0 ? -1 : 1;
    want = Math.atan2(up + o.z - w.groundAt(o.x + cx * AXLE * sg, o.y + cy * AXLE * sg, o.z, true), 2 * AXLE) * -sg;
  }
  f.pitch += (want - f.pitch) * (1 - Math.exp(-dt * (o.fly > 0 ? 9 : 18)));
  f.lift += ((o.fly > 0 || f.rot > 0 ? 0.75 : 0) - f.lift) * (1 - Math.exp(-dt * 12));
  if (o.trick > 0) {
    if (f.rot === 0) f.kind = trickKind(id, o.ramp);
    const u = 1 - o.trick / T.trickTime, e = u * u * (3 - 2 * u);
    f.rot = Math.max(0.001, e * Math.PI * 2); f.spin = 9;
  } else if (f.rot > 0) { // done (or cut short: the rest of the way round, dying down)
    f.rot += Math.max(3, f.spin) * dt; f.spin *= Math.exp(-dt * 2);
    if (f.rot >= Math.PI * 2 || (o.fly > 0 && f.rot > 5.6)) f.rot = 0;
  }
  f.on = f.rot > 0 || Math.abs(f.pitch) > 0.004;
}
/** the turn as a matrix about the middle of the cart, basket and driver together */
function attitude(f: Flight, x: number, y: number, z: number, yaw: number): THREE.Matrix4 {
  _fq.setFromAxisAngle(UPV, -yaw); f.q.copy(_fq);
  if (f.rot > 0) f.q.multiply(_fr2.setFromAxisAngle(TRICK_AXIS[f.kind], f.rot));
  f.q.multiply(_fr2.setFromAxisAngle(ZV, f.pitch)).multiply(_fq.invert());
  // (on the wheels it pivots on the floor under them, in the air round the driver and the load)
  _fv.set(x, z + f.lift, y);
  f.m.makeRotationFromQuaternion(f.q).premultiply(_fm.makeTranslation(_fv.x, _fv.y, _fv.z)).multiply(_fm.makeTranslation(-_fv.x, -_fv.y, -_fv.z));
  return f.m;
}

export class ActorsGfx {
  group = new THREE.Group();
  sh = makeShared();
  rigs: Rig[] = [];
  readonly tags = new TagPicker();
  chase = false; // a player's camera (not a broadcast shot)
  private cartChrome: THREE.InstancedMesh; private cartPlastic: THREE.InstancedMesh;
  private trimGeo!: THREE.BufferGeometry; private flagGeo!: THREE.BufferGeometry; private decal!: THREE.Texture;
  // rival flags carry the contestant number over their colour
  private flagTexes = new Map<number, THREE.Texture>();
  private numberFlag(owner: number): THREE.Texture {
    let t = this.flagTexes.get(owner);
    if (!t) {
      const c = document.createElement('canvas'); c.width = 128; c.height = 96;
      const g = c.getContext('2d')!;
      g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 96);
      g.fillStyle = 'rgba(8,9,12,0.82)'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `74px ${DISPLAY_FONT}`;
      g.fillText(String(owner + 1).padStart(2, '0'), 64, 52);
      t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
      this.flagTexes.set(owner, t); this.disposables.push(t);
    }
    return t;
  }
  // fresh carts come off the racks mid-match, so cart visuals grow on demand
  private fitCarts(n: number) {
    while (this.cartMat.length < n) {
      const tm = new THREE.Mesh(this.trimGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }));
      const fm = new THREE.Mesh(this.flagGeo, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 }));
      tm.matrixAutoUpdate = fm.matrixAutoUpdate = false; tm.castShadow = fm.castShadow = true;
      fm.userData.decal = this.decal;
      this.trims.push(tm); this.flags.push(fm); this.group.add(tm, fm);
      this.cartMat.push(new THREE.Matrix4()); this.sway.push(0); this.cartTilt.push({ roll: 0, pitch: 0, bounce: 0, bv: 0 }); this.flights.push(newFlight()); this.cartOwner.push(-99);
    }
    this.cartChrome.count = this.cartPlastic.count = Math.min(n, CART_CAP);
  }
  private mixed = false; // the cast is scaled to stand with skinned kids
  private flights: Flight[] = []; private rideFlights: Flight[] = [];
  private cartMat: THREE.Matrix4[] = []; private sway: number[] = []; private cartTilt: { roll: number; pitch: number; bounce: number; bv: number }[] = [];
  private flags: THREE.Mesh[] = []; private trims: THREE.Mesh[] = []; private cartOwner: number[] = [];
  private rides: THREE.Group[] = [];
  private blob: THREE.InstancedMesh;
  private me: number;
  private settings: Settings;
  private disposables: { dispose(): void }[] = [];
  private quality: Quality = 'high';
  private disposed = false;
  // renderer, scene and camera from the first frame that draws this group: skinned kids build their shaders
  // against them before they are shown, so a kid swapping in never stalls a frame
  private gl: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.Camera; target: THREE.WebGLRenderTarget | null } | null = null;
  private kf: KidFrame = { s: null!, r: null!, w: null!, time: 0, dt: 0, every: 1, lod1: false, face: true, dyn: true, shadow: true, cart: null };
  /** test hook (tools/chars-harness): every skinned kid at this LOD (0 or 1) whatever the distance; null = by distance */
  forceLod: number | null = null;
  /** In play at most LOD0_MAX kids show the full mesh: the distance of the last of them, from the frame before. */
  private lod0Cut = Infinity;
  private lodD: number[] = [];
  // first use of the gunk material (a balloon in a fist, a cartoon kid's coat) used to build its program mid-match:
  // a speck of it is drawn for the first frames instead
  private gunkPrimer: THREE.Mesh | null = null; private gunkPrimed = 0;

  constructor(w: World, me: number, settings: Settings, profile: Profile) {
    this.me = me; this.settings = settings;
    for (const s of w.shoppers) {
      let look = CAST[s.id % CAST.length];
      if (s.id === me) look = { ...CAST[0], hat: OUTFIT_HAT[profile.outfit] ?? 'cap' };
      const r = new Rig(s.id, this.sh, s.id === me, look); this.rigs.push(r); this.group.add(r.root);
    }
    // A cast with skinned kids in it: the cartoon bodies of everyone without a pack stand at a real kid's height
    // (about 1.4 m to the crown, not 1.73), so nobody towers over the realistic kids. The whole cast is scaled from
    // the start, so nothing shrinks in front of the camera when the packs come in.
    if (this.rigs.some(r => kidLib.nameFor(r.id))) { this.mixed = true; for (const r of this.rigs) r.setScale(MIXED_SCALE); }

    // ----- carts: two instanced meshes (chrome wire, plastic) + per-cart owner trim and flag -----
    const chrome = new Batch(), plastic = new Batch(), trim = new Batch(), flag = new Batch();
    const m = new THREE.Matrix4();
    const UPV = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), mid = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), tq = new THREE.Quaternion();
    const tube = (b: Batch, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, col: THREE.ColorRepresentation = 0xffffff, seg = 5) => {
      dir.set(bx - ax, by - ay, bz - az); const len = dir.length(); if (len < 1e-5) return;
      const g = new THREE.CylinderGeometry(r, r, len, seg, 1, true);
      tq.setFromUnitVectors(UPV, dir.multiplyScalar(1 / len)); mid.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
      b.add(g, m.compose(mid, tq, one), col); g.dispose();
    };
    const part = (b: Batch, g: THREE.BufferGeometry, mm: THREE.Matrix4, col: THREE.ColorRepresentation) => { b.add(g, mm, col); g.dispose(); };
    const X0 = -0.44, X1 = 0.5, Y0 = 0.42, Y1 = 0.94, ZR = 0.28, ZF = 0.225;
    const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
    // a point on the basket: u rear→front, v bottom→top, side -1/+1 (the basket tapers forwards and flares upwards)
    const P = (u: number, v: number, side: number): [number, number, number] => [lerp(lerp(-0.42, -0.455, v), lerp(0.4, X1, v), u), lerp(Y0, Y1, v), side * lerp(ZR, ZF, u) * lerp(0.93, 1, v)];
    const wire = (a: [number, number, number], b: [number, number, number], r = 0.0045, seg = 5) => tube(chrome, a[0], a[1], a[2], b[0], b[1], b[2], r, 0xffffff, seg);
    const VS = [0, 0.2, 0.4, 0.6, 0.8];
    for (const side of [-1, 1]) {
      for (const v of VS) wire(P(0, v, side), P(1, v, side));
      for (let i = 0; i <= 14; i++) wire(P(i / 14, 0, side), P(i / 14, 1, side));
      wire(P(0, 1, side), P(1, 1, side), 0.013, 8);
    }
    for (const u of [0, 1]) {
      for (const v of VS) wire(P(u, v, -1), P(u, v, 1));
      for (let i = 1; i < 8; i++) { const a = P(u, 0, -1), a2 = P(u, 0, 1), b = P(u, 1, -1), b2 = P(u, 1, 1), k = i / 8; wire([a[0], a[1], lerp(a[2], a2[2], k)], [b[0], b[1], lerp(b[2], b2[2], k)]); }
      wire(P(u, 1, -1), P(u, 1, 1), 0.013, 8);
    }
    for (let i = 1; i < 7; i++) { const k = i / 7, a = P(0, 0, -1), a2 = P(0, 0, 1), b = P(1, 0, -1), b2 = P(1, 0, 1); wire([a[0], a[1], lerp(a[2], a2[2], k)], [b[0], b[1], lerp(b[2], b2[2], k)]); }
    for (let i = 0; i <= 12; i++) wire(P(i / 12, 0, -1), P(i / 12, 0, 1));
    // frame: base rails, uprights sweeping back to the handle, tray under the basket
    const fr = 0.016;
    for (const side of [-1, 1]) {
      tube(chrome, -0.46, 0.17, side * 0.27, 0.44, 0.17, side * 0.2, fr, 0xffffff, 8);
      tube(chrome, -0.46, 0.17, side * 0.27, -0.475, 0.98, side * 0.27, fr, 0xffffff, 8);
      tube(chrome, -0.475, 0.98, side * 0.27, -0.62, 1.016, side * 0.27, fr, 0xffffff, 8);
      tube(chrome, 0.16, 0.17, side * 0.222, 0.2, Y0, side * 0.225, 0.012, 0xffffff, 6);
      tube(chrome, -0.44, 0.17, side * 0.268, -0.4, Y0, side * 0.262, 0.012, 0xffffff, 6);
      part(chrome, new THREE.SphereGeometry(fr * 1.05, 8, 6), m.makeTranslation(-0.475, 0.98, side * 0.27), 0xffffff);
    }
    tube(chrome, -0.46, 0.17, -0.27, -0.46, 0.17, 0.27, fr, 0xffffff, 8); tube(chrome, 0.44, 0.17, -0.2, 0.44, 0.17, 0.2, fr, 0xffffff, 8);
    for (let i = 1; i < 6; i++) { const x = lerp(-0.46, 0.44, i / 6), z = lerp(0.27, 0.2, i / 6); tube(chrome, x, 0.19, -z, x, 0.19, z, 0.005); }
    for (const k of [-0.5, 0, 0.5]) tube(chrome, -0.46, 0.19, 0.27 * k, 0.44, 0.19, 0.2 * k, 0.005);
    // plastic: casters, bumpers, handle end caps
    for (const [x, z] of [[-0.44, -0.27], [-0.44, 0.27], [0.42, -0.2], [0.42, 0.2]]) {
      part(plastic, new THREE.CylinderGeometry(0.066, 0.066, 0.036, 16).rotateX(Math.PI / 2), m.makeTranslation(x - 0.03, 0.066, z), 0x24262b);
      part(plastic, new THREE.TorusGeometry(0.058, 0.012, 6, 16), m.makeTranslation(x - 0.03, 0.066, z), 0x17181b);
      part(plastic, new THREE.CylinderGeometry(0.03, 0.03, 0.044, 10).rotateX(Math.PI / 2), m.makeTranslation(x - 0.03, 0.066, z), 0xb9bec6);
      for (const s2 of [-1, 1]) plastic.box(x - 0.045, 0.06, z + s2 * 0.022 - 0.004, x - 0.008, 0.15, z + s2 * 0.022 + 0.004, 0x8d939c, { bottom: true });
      part(plastic, new THREE.CylinderGeometry(0.022, 0.026, 0.04, 10), m.makeTranslation(x, 0.152, z), 0x70757d);
    }
    for (const side of [-1, 1]) {
      part(plastic, new THREE.SphereGeometry(0.036, 10, 8), m.makeTranslation(-0.62, 1.016, side * 0.285), 0x24262b);
      part(plastic, new THREE.SphereGeometry(0.03, 10, 8).scale(1.2, 1, 1), m.makeTranslation(X1 + 0.004, Y1, side * ZF), 0x24262b);
    }
    plastic.box(0.455, 0.15, -0.21, 0.475, 0.19, 0.21, 0x24262b, { bottom: true });
    // owner trim: chunky handle bar, child-seat flap, front name strip
    part(trim, new THREE.CapsuleGeometry(0.031, 0.5, 5, 12).rotateX(Math.PI / 2), m.makeTranslation(-0.62, 1.016, 0), 0xffffff);
    for (const z of [-0.14, 0.14]) part(trim, new THREE.TorusGeometry(0.033, 0.008, 5, 12).rotateY(Math.PI / 2), m.makeTranslation(-0.62, 1.016, z), 0xdddddd);
    { const g = new RoundedBoxGeometry(0.022, 0.25, 0.42, 2, 0.01); part(trim, g, new THREE.Matrix4().makeTranslation(-0.447, 0.79, 0).multiply(new THREE.Matrix4().makeRotationZ(0.067)), 0xffffff); }
    { const g = new RoundedBoxGeometry(0.03, 0.075, 2 * ZF + 0.03, 2, 0.012); part(trim, g, m.makeTranslation(X1 + 0.006, Y1 - 0.02, 0), 0xffffff); }
    for (const side of [-1, 1]) part(trim, new THREE.SphereGeometry(0.03, 10, 8), m.makeTranslation(-0.455, Y1, side * ZR), 0xffffff);
    // flag: pole + pennant
    tube(flag, X0, Y1, ZR, X0, 2.03, ZR, 0.009, 0xdddddd, 6);
    part(flag, new THREE.SphereGeometry(0.022, 8, 6), m.makeTranslation(X0, 2.04, ZR), 0xdddddd);
    flag.uv.fill(0.02); // the pole samples the flag's plain corner
    flag.plane([X0 - 0.42, 1.72, ZR], [X0, 1.72, ZR], [X0, 2.0, ZR], [X0 - 0.42, 2.0, ZR], 0xffffff, [0, 0, 1, 1]);
    flag.plane([X0, 1.72, ZR], [X0 - 0.42, 1.72, ZR], [X0 - 0.42, 2.0, ZR], [X0, 2.0, ZR], 0xffffff, [0, 0, 1, 1]);

    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 0.92, roughness: 0.24, envMapIntensity: 1.6 });
    const plasticMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
    this.cartChrome = new THREE.InstancedMesh(chrome.geometry(), chromeMat, CART_CAP);
    this.cartPlastic = new THREE.InstancedMesh(plastic.geometry(), plasticMat, CART_CAP);
    for (const im of [this.cartChrome, this.cartPlastic]) { im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.count = 0; this.group.add(im); }
    this.trimGeo = trim.geometry(); this.flagGeo = flag.geometry();
    this.decal = decalTex(profile.decal);
    this.disposables.push(this.trimGeo, this.flagGeo, chromeMat, plasticMat, this.decal);
    this.fitCarts(w.carts.length);

    // ----- ride-on cars -----
    const rideCol = [0xd5202c, 0x1f6fe0, 0xf5c400, 0x2eaa55];
    const rideMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.36, metalness: 0.04 });
    this.disposables.push(rideMat);
    w.rides.forEach((r, i) => {
      // a chunky moulded-plastic buggy: rounded tub, bonnet, fat tyres, toy steering wheel
      const c = rideCol[i % 4], dk = 0x1d1f24, lt = 0xe9e6de, hub = c === 0xf5c400 ? lt : 0xf5c400;
      const b = new Mold();
      b.add(rbox(1.36, 0.27, 0.7, 0.11), c, X(0, 0.29, 0));
      b.add(rbox(0.5, 0.22, 0.64, 0.1), c, X(0.43, 0.45, 0));
      b.add(rbox(0.34, 0.014, 0.15, 0.006), lt, X(0.45, 0.561, 0));
      b.add(rbox(0.22, 0.2, 0.64, 0.085), c, X(-0.57, 0.42, 0));
      b.add(rbox(0.6, 0.03, 0.5, 0.012), dk, X(-0.15, 0.415, 0));
      b.add(rbox(0.11, 0.028, 0.76, 0.012), dk, X(-0.67, 0.585, 0));
      b.add(rbox(0.03, 0.14, 0.03, 0.01), dk, X(0.69, 0.4, 0, 0, 0, 0, 1, 1, 8));
      b.add(cap(0.05, 0.58, 10), lt, X(0.69, 0.23, 0, Math.PI / 2));
      b.add(cap(0.05, 0.58, 10), dk, X(-0.69, 0.23, 0, Math.PI / 2));
      for (const side of [-1, 1]) {
        b.add(rbox(0.76, 0.17, 0.1, 0.048), c, X(-0.15, 0.44, side * 0.305));
        b.add(rbox(0.03, 0.1, 0.03, 0.01), dk, X(-0.66, 0.53, side * 0.26));
        b.add(sph(0.07, 12, 10), 0xfff6c8, X(0.665, 0.42, side * 0.22, 0, 0, 0, 0.55, 1, 1));
        b.add(sph(0.045, 10, 8), 0xff3b30, X(-0.675, 0.42, side * 0.24, 0, 0, 0, 0.5, 1, 1));
        for (const x of [-0.42, 0.44]) {
          b.add(tor(0.122, 0.078, 10, 20), 0x17181b, X(x, 0.2, side * 0.385));
          b.add(cyl(0.09, 0.09, 0.172, 14), hub, X(x, 0.2, side * 0.385, Math.PI / 2));
          b.add(sph(0.04, 8, 6), dk, X(x, 0.2, side * 0.47, 0, 0, 0, 1, 1, 0.5));
        }
      }
      b.add(tor(0.125, 0.024, 8, 20), dk, X(0.275, 0.745, 0, 0, 0, -0.5).multiply(X(0, 0, 0, 0, Math.PI / 2, 0)));
      b.add(rbox(0.03, 0.04, 0.24, 0.012), dk, X(0.275, 0.745, 0, 0, 0, -0.5));
      b.add(cyl(0.022, 0.026, 0.27, 8), dk, X(0.34, 0.63, 0, 0, 0, 0.535));
      const geo = b.geometry(); this.disposables.push(geo);
      const mesh = new THREE.Mesh(geo, rideMat); mesh.castShadow = true; mesh.receiveShadow = true;
      const g = new THREE.Group(); g.add(mesh);
      this.rides.push(g); this.group.add(g);
      void r;
    });

    // soft contact shadows under everything that moves (works on every quality tier)
    const blobTex = softBlob();
    this.blob = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, opacity: 0.42, depthWrite: false, color: 0x000000 }), w.shoppers.length + CART_CAP + w.rides.length);
    this.blob.frustumCulled = false; this.blob.renderOrder = 3; this.blob.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // (and the target it draws into: the program variant depends on it, linear and untonemapped for the post chain)
    this.blob.onBeforeRender = (renderer, scene, camera) => {
      if (!(scene as THREE.Scene).isScene) return;
      const g = this.gl ??= { renderer, scene: scene as THREE.Scene, camera, target: null };
      g.camera = camera; g.target = renderer.getRenderTarget();
    };
    this.group.add(this.blob);
    this.disposables.push(blobTex);
    {
      // same program as every gunk mesh (plain, unskinned, no shadow received); under the floor, a millimetre across
      const pm = this.gunkPrimer = new THREE.Mesh(this.sh.balloon, this.sh.gunkM);
      pm.frustumCulled = false; pm.position.set(0, -4, 0); pm.scale.setScalar(0.004);
      pm.onBeforeRender = () => { this.gunkPrimed++; };
      this.group.add(pm);
    }
    this.loadKids();
  }

  // ----- skinned kids -----
  /** Graphics tier: the low tier draws skinned kids at their light LOD. */
  setQuality(q: Quality) { this.quality = q; kidLib.lowTex = q === 'low'; }
  /** The skinned bodies on the floor, whole (both LODs, shown or not). A tier change issues their programs with the
   *  rest of what is drawn (View.issuePrograms): the tier and the distance decide which LOD is drawn next, and a LOD
   *  hidden at the change would otherwise compile at its first frame, after the hold has let go. */
  kidRoots(): THREE.Object3D[] { const out: THREE.Object3D[] = []; for (const r of this.rigs) if (r.kid) out.push(r.kid.holder); return out; }
  /** Contestants whose pack ships get their skinned body as soon as it has loaded (any time, even mid-match). */
  private loadKids() {
    for (const r of this.rigs) {
      const name = kidLib.nameFor(r.id);
      if (!name) continue;
      r.modelled = !kidLib.missing.has(name);
      // (one that has been on the floor before is at hand: they are never seen as anything else)
      const had = kidPool.get(name + '#' + r.id); if (had) { this.attach(r, had.pack); continue; }
      void kidLib.load(name).then(pack => { if (!pack) r.modelled = false; else if (!this.disposed && !r.kid) this.attach(r, pack); });
    }
  }
  /** Whoever's model is still on its way is not there yet, rather than there as the procedural body that keeps their
   *  place. For where nobody can be hurt by not seeing them: the title, the line-up, the opening shot (main.ts). */
  offstage = false;
  /** this one is not to be seen for that reason */
  absent(id: number) { const r = this.rigs[id]; return this.offstage && !!r?.modelled && !r.kid?.live && !kidLib.failed; }
  /** how many of them have a model that is on its way */
  get arriving() { let n = 0; if (!kidLib.failed) for (const r of this.rigs) if (r.modelled && !r.kid?.live && !r.kid?.compiled) n++; return n; }
  private attach(r: Rig, pack: KidPack) {
    const key = pack.name + '#' + r.id;
    const k = r.kid = kidPool.get(key) ?? new SkinnedKid(pack, r.id);
    kidPool.delete(key);
    k.holder.visible = false;
    r.root.add(k.holder);
    // the show's backpack basket in the contestant's colour, the race number on its back
    const pg = buildPack(r.look, r.col);
    const pm = new THREE.Mesh(pg, this.sh.char); pm.castShadow = true;
    const nb = new Batch(), bx = K.toteX - 0.29, y0 = K.toteY + 0.05, y1 = K.toteY + 0.27, h = 0.11;
    nb.plane([bx, y0, -h], [bx, y0, h], [bx, y1, h], [bx, y1, -h]);
    const ng = nb.geometry(), nm = new THREE.Mesh(ng, r.numberM);
    // (a pack that brings the show's bag itself wears that, number and all: the moulded basket and its plate stay off)
    if (k.ownBag) pm.visible = nm.visible = false; else k.back.add(pm, nm);
    r.kidMeshes = [pm, nm]; r.mats.push(pg, ng);
    if (!k.compiled) this.warm(k);
  }
  private warming = new Set<SkinnedKid>();
  private linked = new Set<SkinnedKid>(); // programs built: the warm-up draws are next
  private warmStage = new Map<string, number>(); // per pack: how many of its meshes have had their warm-up draw
  private warmedThisFrame = false;
  private warmTill = 0; // and until then more than one: nobody is moving in the picture (offstage)
  private dressing: Rig | null = null; // whose turn it is
  private warmRT: THREE.WebGLRenderTarget | null = null;
  private warm(k: SkinnedKid) {
    const g = this.gl;
    if (!g || this.warming.has(k)) return; // tried again each frame until something has been drawn
    this.warming.add(k);
    k.holder.updateMatrixWorld(true);
    const done = () => { this.linked.add(k); this.warming.delete(k); };
    const prev = g.renderer.getRenderTarget();
    try { g.renderer.setRenderTarget(g.target); g.renderer.compileAsync(k.holder, g.camera, g.scene).then(done, done); } catch { done(); }
    finally { g.renderer.setRenderTarget(prev); }
  }
  /** A built program still stalls on its first real draw: ANGLE compiles the D3D variant for the mesh's vertex layout,
   *  the textures and the morph-target texture upload, and the shadow pass builds its own depth programs. That is
   *  20-90 ms a mesh, mid-match, the first time a kid nears the camera or the key light. So before a pack's kids go
   *  live (in the intro), each of its meshes (both LODs) is drawn once, one a frame, with the scene's own lights and
   *  shadow, into a 4x4 target. */
  private warmDraw(r: Rig) {
    const k = r.kid!, g = this.gl, i = this.warmStage.get(k.pack.name) ?? 0;
    if (i >= k.meshCount) { this.linked.delete(k); k.compiled = true; return; }
    if (!g || (this.warmedThisFrame && performance.now() > this.warmTill)) return; // one mesh a frame, whichever kid of the pack asks first
    for (let o: THREE.Object3D | null = r.root; o; o = o.parent) if (!o.visible) return; // once its rig is on show
    this.warmedThisFrame = true; this.warmStage.set(k.pack.name, i + 1);
    const R = g.renderer, cam = g.camera, L = 31, mask = cam.layers.mask, lights: THREE.Object3D[] = [];
    g.scene.traverse(o => { if ((o as THREE.Light).isLight && !o.layers.isEnabled(L)) { o.layers.enable(L); lights.push(o); } });
    const undo = k.expose(i, L), prev = R.getRenderTarget();
    try {
      cam.layers.set(L);
      R.setRenderTarget(this.warmRT ??= new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType }));
      R.render(g.scene, cam);
    } catch { /* the kid pays on its first real frame instead */ } finally {
      R.setRenderTarget(prev); undo(); cam.layers.mask = mask;
      for (const o of lights) o.layers.disable(L);
      R.shadowMap.needsUpdate = true; // it drew the key light's map with one mesh alone: the floor mirror reads it next
    }
  }
  /** Swap the procedural body for the skinned one: the gadgets move to its fist, the haul and spares to its back. */
  private goLive(r: Rig) {
    const k = r.kid!;
    k.live = true;
    r.body.visible = false; r.body.removeFromParent(); // out of the per-frame matrix walk
    // From here the rig's "body" is a shell round the skinned kid: what the feel layer does to a body (fx.squash
    // scales it about the feet, after this frame's pose) lands on the real kid, with no change on its side.
    r.body = new THREE.Group(); r.body.add(k.holder); r.root.add(r.body);
    for (const o of [r.bat, r.blaster, r.ball, r.noodle, r.balloon, r.bag]) k.handR.add(o);
    for (const o of r.spare) k.back.add(o);
    k.back.add(r.tote);
    r.tagY = k.tagY;
    if (r.tag) r.tag.position.y = r.tagY;
  }

  // Cosmetic gunk coat (the KO dump): the kid stays green for a while.
  coat(id: number, seconds: number) { const r = this.rigs[id]; if (r) r.coat = Math.max(r.coat, seconds); }
  toteMatrix(id: number) { return this.rigs[id].toteAnchor.matrixWorld; }
  cartMatrix(id: number) { return this.cartMat[id]; }
  cartSway(id: number) { return this.sway[id]; }
  // the effects that circle or drip off a head were tuned on the big cartoon head (the dizzy stars ring 0.36 over this
  // point): on a real kid the point sits so the ring passes just over the top of the head or hat
  headPos(id: number, out: THREE.Vector3) {
    const r = this.rigs[id];
    if (r.kid?.live) { out.setFromMatrixPosition(r.kid.headC.matrixWorld); out.y += r.kid.crown - 0.27; return out; }
    return out.setFromMatrixPosition(r.head.matrixWorld);
  }
  /** How big a head-circling effect is drawn on this kid, against the cartoon head it was tuned on (1): the dizzy
   *  ring's radius and its stars, the spread of the gunk drips. A real kid's head is about 0.62 of the toy's. */
  headFx(id: number) { return this.rigs[id]?.kid?.live ? 0.62 : 1; }

  private camLift = 0;
  private camH = new THREE.Vector3();
  private camAt = new THREE.Vector3(1e9, 0, 0);
  /** Broadcast cameras keep their distance: the height a camera at `pos` needs so that no kid's head is nearer than
   *  about 2.5 m. Boxed in with a kid (a wall behind it, a kid running past) the camera rises over the head, quickly,
   *  and settles back slowly; a cut to somewhere else takes the new height at once. Returns the height to use. */
  camClear(pos: THREE.Vector3, dt: number) {
    const R = 3.0; // a little more than the rule: the rise is eased, and kids run
    let y = pos.y;
    for (let pass = 0; pass < 2; pass++) for (const r of this.rigs) {
      if (!r.root.visible) continue;
      const h = this.headPos(r.id, this.camH), dx = h.x - pos.x, dz = h.z - pos.z, q = R * R - dx * dx - dz * dz;
      if (q <= 0) continue;
      const s = Math.sqrt(q);
      if (y > h.y - s && y < h.y + s) y = h.y + s;
    }
    const want = y - pos.y, cut = this.camAt.distanceToSquared(pos) > 9;
    this.camAt.copy(pos);
    this.camLift = cut ? want : this.camLift + (want - this.camLift) * Math.min(1, dt * (want > this.camLift ? 14 : 1.2));
    return pos.y + this.camLift;
  }
  /** Midpoint of both hands this frame: where a two-handed load sits. */
  handsPos(id: number, out: THREE.Vector3) {
    const r = this.rigs[id];
    if (r.kid?.live && r.kid.handsMid(out)) return out;
    r.root.updateWorldMatrix(true, true);
    out.set(0, K.hand, 0).applyMatrix4(r.foreL.matrixWorld);
    return out.add(_p.set(0, K.hand, 0).applyMatrix4(r.foreR.matrixWorld)).multiplyScalar(0.5);
  }

  event(ev: SimEvent, w: World, me: number) {
    this.happen(ev, w, me);
    // it is known what came of the blow somebody was rocked back by
    if (ev.felt) for (const id of [ev.a, ev.b]) { const r = id !== undefined ? this.rigs[id] : null; if (r) r.told = true; }
  }
  private happen(ev: SimEvent, w: World, me: number) {
    const r = ev.a !== undefined && ev.a >= 0 ? this.rigs[ev.a] : null;
    switch (ev.type) {
      case 'shove': if (r) { r.anim = 'shove'; r.animT = 0; } break;
      case 'swing': if (r) {
        const k = ev.k;
        r.anim = k === 'bat' ? 'bat' : k === 'homer' ? 'homer' : k === 'charge' ? 'blast' : k === 'noodle' ? 'noodle' : k === 'gunk' ? 'lob' : k === 'marbles' ? 'scatter' : 'throw'; r.animT = 0;
        if (k === 'noodle') { r.side = -r.side; r.flexV -= 9 * r.side; }
        if (k === 'homer') { r.spin = 0; }
        if (k === 'bat' || k === 'homer') r.flexV += 8;
      } break;
      case 'jab': if (r) { const n = ev.n ?? 1; r.anim = n >= 3 ? 'hay' : n === 2 ? 'jabR' : 'jabL'; r.animT = 0; } break;
      case 'chargeHit': if (r && (r.anim !== 'blast' || r.animT > 0.3)) { r.anim = 'blast'; r.animT = 0; } break;
      case 'tackle': if (r) { r.anim = 'tackle'; r.animT = 0; r.prone = 0; } break;
      case 'tackleHit': if (r) { r.prone = T.tackleHitProne; r.downKind = 'face'; } break;
      case 'tackleMiss': if (r) { r.prone = T.tackleMissProne; r.downKind = 'face'; } break;
      case 'knockdown': if (r) {
        const k = ev.k ?? '';
        r.downKind = k === 'gunk' || k === 'marbles' || k === 'noodle' ? 'slip' : k === 'ram' || k === 'homer' || k === 'crash' || k === 'bowl' ? 'ram' : 'back';
        r.downAge = reeled(r.reelT) * FALL; r.wasDown = true; r.hurtT = 0; r.hurtK = k; // (on from as far as they had been rocked back)
        r.spinV = r.downKind === 'slip' ? 9 * (ev.a! % 2 ? 1 : -1) : r.downKind === 'ram' ? (k === 'bowl' ? 9 : k === 'homer' ? 18 : 15) * (ev.a! % 2 ? 1 : -1) : 0;
      } break;
      case 'slip': if (r) { r.downKind = 'slip'; if (!r.spinV) r.spinV = 9 * (ev.a! % 2 ? 1 : -1); } break;
      case 'getUp': if (r) r.upT = 0; break;
      case 'guardBreak': { const v = ev.b !== undefined && ev.b >= 0 ? this.rigs[ev.b] : null; if (v) { v.staggerT = 0; v.hurtT = 0; v.hurtK = 'guard'; } break; }
      case 'taunt': if (r) { r.tauntT = 0; r.tauntN = (ev.n ?? 0) & 3; } break;
      case 'boost': if (r) r.boostT = 0; break;
      case 'ram': if (r) r.lurchT = 0; break;
      case 'stagger': if (r) { r.hurtT = 0; r.hurtK = 'guard'; } break;
      case 'standGrab': if (r) { r.grabT = 0; r.grabArm ^= 1; r.kid?.cheer(); } break;
      case 'noodleHit': { const v = ev.b !== undefined && ev.b >= 0 && !ev.felt ? this.rigs[ev.b] : null; if (v) { v.hurtT = 0; v.hurtK = 'noodle'; } break; }
      case 'gunked': if (r) { r.hurtT = 0; r.hurtK = 'gunk'; } break;
      case 'gadgetBreak': if (r) { r.hurtT = 0.12; r.flexV = 0; } break;
      case 'respawn': if (r) { r.coat = 0; r.gunk = 0; r.spin = 0; r.spinV = 0; r.prone = 0; } break;
      case 'dart': if (r) r.recoil = 1; break;
      case 'grab': case 'pickup': case 'binTake': case 'snatch': if (r) { r.grabT = 0; r.grabArm ^= 1; if (ev.type !== 'grab') r.kid?.cheer(); } break;
      case 'score': if (r && (ev.b ?? 0) > 0) r.kid?.cheer(); break;
      case 'load': case 'binLoad': if (r) { r.grabT = 0; r.grabArm ^= 1; } break;
      case 'hurt': case 'contact': { const v = ev.b !== undefined && ev.b >= 0 && !ev.felt ? this.rigs[ev.b] : null; if (v) { v.hurtT = 0; v.hurtK = ev.k ?? ''; if (ev.type === 'contact' && ev.b !== me && touchTier(ev.k!) >= HEAVY) v.reelT = 0; } break; }
      case 'land': if (r) r.landT = 0; break;
      case 'impact': { const v = ev.b !== undefined && ev.b >= 0 ? this.rigs[ev.b] : null; if (v) { v.hurtT = 0; v.hurtK = 'impact'; } break; }
      case 'cartLand': if (ev.a !== undefined && this.cartTilt[ev.a]) this.cartTilt[ev.a].bv = -3.5; break;
      case 'cartCrash': if (ev.a !== undefined && ev.a >= 0 && this.cartTilt[ev.a]) this.cartTilt[ev.a].bv = -Math.min(3, (ev.n ?? 2) * 0.5); break;
    }
    void me;
  }

  /** the staged ending: full bodies for everyone near the lens, no name tags and no floor rings */
  staged = false;
  /** A jump cut: everything still in motion on the kids and the carts is dropped, so the next frame starts clean. */
  cut(only = -1) {
    for (const r of only < 0 ? this.rigs : [this.rigs[only]]) {
      r.anim = ''; r.animT = r.hurtT = r.grabT = r.landT = r.staggerT = r.reelT = r.boostT = r.lurchT = r.upT = 9; r.hurtK = ''; r.lastAtk = ''; r.lastState = '';
      r.prone = r.downAge = r.spin = r.spinV = r.flex = r.flexV = r.coat = r.gunk = r.recoil = r.chargeHeld = r.prevCharge = 0; r.wasDown = false; r.tauntT = -1; r.vis = 1;
      r.act = ''; r.actT = 0; r.mood = ''; r.hand = false; r.cur.fill(0);
      r.kid?.cut();
    }
    if (only < 0) { for (const c of this.cartTilt) c.roll = c.bounce = c.bv = 0; for (const f of [...this.flights, ...this.rideFlights]) { f.rot = f.pitch = 0; f.on = false; } }
  }
  /** Give somebody a part: a clip from its start, and a face, and whether they have a hand up. '' hands them back to themselves. */
  direct(id: number, clip: string, mood = '', hand = false) { const r = this.rigs[id]; if (r) { r.act = clip; r.actT = 0; r.mood = mood; r.hand = hand; } }

  private pose(s: Shopper, r: Rig, w: World, time: number, dt: number) {
    const t = r.tgt; t.fill(0);
    r.actT += dt;
    const speed = s.speed;
    const ended = w.ms.phase === 'ended';
    const armedKind = s.gadget && !s.hands && !s.gold ? s.gadget.kind : '';
    r.bat.visible = armedKind === 'bat'; r.blaster.visible = armedKind === 'blaster'; r.ball.visible = armedKind === 'balls';
    r.noodle.visible = armedKind === 'noodle'; r.bag.visible = armedKind === 'marbles';
    const ammo = s.gadget ? s.gadget.ammo : 0;
    // the balloon leaves the hand as it is thrown, and the next one comes off the belt
    r.balloon.visible = armedKind === 'gunk' && !(r.anim === 'lob' && r.animT > T.gunkWind && r.animT < T.gunkWind + 0.25);
    r.spare[0].visible = armedKind === 'gunk' && ammo >= 2; r.spare[1].visible = armedKind === 'gunk' && ammo >= 3;
    const down = s.downT > 0 && s.state !== 'ko' && s.state !== 'out';
    let rate = 20;
    // the simulation's attack state starts the matching animation if no event already did
    if (s.atkKind !== r.lastAtk) {
      const k = r.lastAtk = s.atkKind;
      const want = k === 'jab' ? (s.combo === 2 ? 'jabR' : 'jabL') : k === 'haymaker' ? 'hay' : k === 'tackle' ? 'tackle' : k === 'noodle' ? 'noodle' : k === 'homer' && s.charge <= 0 ? 'homer' : k === 'gunk' ? 'lob' : k === 'marbles' ? 'scatter' : k === 'charge' && s.charge <= 0 ? 'blast' : '';
      if (want && !(r.anim === want && r.animT < 0.12)) { r.anim = want; r.animT = 0; if (want === 'noodle') { r.side = -r.side; r.flexV -= 9 * r.side; } if (want === 'tackle') r.prone = 0; }
    }

    // locomotion
    const moving = clamp(speed / 5, 0, 1.25);
    const stride = 2.1 + 0.12 * speed;
    r.phase += (speed * Math.PI * 2 / stride) * dt;
    const ph = r.phase, sn = Math.sin(ph), cs = Math.cos(ph);
    const A = 0.82 * Math.min(1.15, moving);
    t[LLS] = A * sn; t[LRS] = -A * sn;
    t[KL] = 1.45 * Math.min(1, moving) * Math.max(0, cs * 0.9 + 0.1) + 0.06; t[KR] = 1.45 * Math.min(1, moving) * Math.max(0, -cs * 0.9 + 0.1) + 0.06;
    const mv = Math.min(1, moving);
    t[BY] = -Math.cos(ph * 2) * 0.05 * mv;
    t[SQ] = Math.cos(ph * 2) * 0.03 * mv; // squash on each footfall
    t[LEAN] = 0.04 + 0.2 * Math.min(1.3, moving);
    t[ROLL] = 0.07 * sn * mv; // waddle
    t[TW] = 0.2 * sn * mv;
    t[ALS] = -0.95 * A * sn; t[ARS] = 0.95 * A * sn;
    t[EL] = 0.3 + 1.0 * mv; t[ER] = t[EL];
    t[ALA] = 0.14; t[ARA] = 0.14;
    // idle: breathing, a little sway, weight shifting from foot to foot
    const idle = 1 - mv;
    const br = Math.sin(time * 1.7 + r.idleSeed);
    t[TP] += br * 0.025 * idle;
    t[SQ] += br * 0.012 * idle;
    t[ROLL] += Math.sin(time * 0.9 + r.idleSeed * 2) * 0.03 * idle;
    t[ALA] += (0.1 + br * 0.03) * idle; t[ARA] += (0.1 + br * 0.03) * idle;
    // head follows the aim and bobs against the stride
    const rel = wrapAngle(s.aimYaw - s.yaw);
    t[HY] = -clamp(rel, -1.1, 1.1) * 0.8;
    t[HP] = -0.04 + Math.cos(ph * 2) * 0.06 * mv + Math.sin(time * 0.6 + r.idleSeed) * 0.04 * idle;

    if (armedKind === 'blaster') {
      const up = s.aiming || s.fireCd > 0 || s.cmd.attack ? 1 : 0.35;
      t[ARS] = 0.55 + 0.95 * up + r.recoil * 0.25; t[ER] = 1.2 - 1.05 * up; t[ARA] = -0.12;
      t[ALS] = 0.5 + 0.7 * up; t[EL] = 1.3 - 0.6 * up; t[ALA] = -0.5 * up;
      if (up === 1) { t[TW] *= 0.3; t[LEAN] *= 0.6; }
    } else if (armedKind === 'bat') { t[ARS] = 0.5 + t[ARS] * 0.3; t[ER] = 1.25; t[ARA] = 0.05; }
    else if (armedKind === 'balls') { t[ARS] = 0.25 + t[ARS] * 0.4; t[ER] = 1.0; }
    else if (armedKind === 'noodle') { t[ARS] = 0.75 + t[ARS] * 0.25; t[ER] = 1.15; t[ARA] = -0.3; t[ALS] = 0.7 + t[ALS] * 0.25; t[EL] = 1.3; t[ALA] = -0.5; }
    else if (armedKind === 'gunk') { t[ARS] = 0.2 + t[ARS] * 0.35; t[ER] = 1.75; t[ARA] = 0.25; }
    else if (armedKind === 'marbles') { t[ARS] = 0.15 + t[ARS] * 0.5; t[ER] = 0.45; }

    // the golden box goes overhead in both hands, elbows locked, trotting under the weight
    if (s.gold) { t[ALS] = t[ARS] = 2.78; t[ALA] = t[ARA] = -0.1; t[EL] = t[ER] = 0.2; t[LEAN] *= 0.45; t[TW] *= 0.3; t[HP] = -0.12; t[BY] += Math.abs(cs) * 0.03 * mv; }

    if (s.state === 'cart') {
      // both hands on the handle, weight into the push
      t[LEAN] = 0.1 + 0.2 * clamp(speed / 9, 0, 1.2); t[TW] *= 0.25; t[SQ] *= 0.5;
      const c = w.carts[s.cartId];
      t[ROLL] = c ? clamp(c.yawRate * speed * 0.02, -0.25, 0.25) : 0;
      // reach for the bar: two-bone solve from the shoulder to the handle (kids are short, so it is a stretch up)
      {
        const ln = t[LEAN], sy = K.torso + K.shoulderY;
        const sx = Math.sin(ln) * sy + t[BX], shy = Math.cos(ln) * sy + t[BY];
        const dx = 0.375 / r.scale - sx, dy = 1.03 / r.scale - shy; // the handle is where it is: reach further when small
        const a = -K.elbow, b = -K.hand - 0.02, D = Math.min(a + b - 0.004, Math.hypot(dx, dy));
        const phi = Math.atan2(dx, -dy);
        const A2 = Math.acos(clamp((a * a + D * D - b * b) / (2 * a * D), -1, 1));
        const el = Math.PI - Math.acos(clamp((a * a + b * b - D * D) / (2 * a * b), -1, 1));
        t[ALS] = t[ARS] = phi - A2 - ln; t[EL] = t[ER] = el; t[ALA] = t[ARA] = 0;
      }
    } else if (s.state === 'ride') {
      t[BY] = -0.25; t[BX] = -0.14; t[LLS] = t[LRS] = 1.4; t[KL] = t[KR] = 1.0; t[ALS] = t[ARS] = 1.15; t[EL] = t[ER] = 0.35; t[ALA] = t[ARA] = -0.24; t[LEAN] = -0.05; t[TW] = 0; t[ROLL] = 0; t[SQ] = 0;
    }

    if (s.brace) {
      t[BY] = -0.16; t[LLS] = 0.75; t[LRS] = 0.5; t[KL] = 1.35; t[KR] = 1.25; t[LEAN] = 0.34;
      t[ALS] = t[ARS] = 1.35; t[ALA] = t[ARA] = -0.55; t[EL] = t[ER] = 1.75; t[HP] = 0.15;
    }

    // short actions driven by events
    r.animT += dt; r.grabT += dt; r.hurtT += dt; r.landT += dt;
    r.recoil = Math.max(0, r.recoil - dt * 9);
    if (r.anim === 'shove' && r.animT < 0.42) {
      const u = r.animT < T.shoveWind ? r.animT / T.shoveWind : 1 - (r.animT - T.shoveWind) / 0.32;
      t[ALS] = t[ARS] = 0.5 + 1.05 * u; t[EL] = t[ER] = 1.5 - 1.4 * u; t[ALA] = t[ARA] = -0.2;
      t[LEAN] = 0.2 + 0.3 * u; t[BX] = 0.16 * u; rate = 46;
    } else if (r.anim === 'bat' && r.animT < T.batWind + 0.36) {
      const wind = r.animT < T.batWind;
      const u = wind ? r.animT / T.batWind : Math.min(1, (r.animT - T.batWind) / 0.13);
      if (wind) { t[TW] = -0.95 * u; t[ARS] = 1.4 + 0.6 * u; t[ARA] = 0.9 * u; t[ER] = 0.9; t[ALS] = 1.3; t[ALA] = -0.6; t[EL] = 1.0; rate = 22; }
      else { t[TW] = 1.0; t[ARS] = 1.35; t[ARA] = -0.75; t[ER] = 0.15; t[ALS] = 1.1; t[ALA] = -0.3; t[EL] = 0.8; t[LEAN] = 0.3; t[BX] = 0.1; rate = 50; }
    } else if (r.anim === 'throw' && r.animT < T.ballWind + 0.3) {
      const wind = r.animT < T.ballWind;
      if (wind) { t[ARS] = -1.1; t[ER] = 1.3; t[ARA] = 0.5; t[TW] = -0.6; t[ALS] = 1.0; t[EL] = 0.3; rate = 26; }
      else { t[ARS] = 2.0; t[ER] = 0.15; t[TW] = 0.7; t[LEAN] = 0.35; t[ALS] = -0.4; rate = 50; }
    } else if ((r.anim === 'jabL' || r.anim === 'jabR') && r.animT < T.jabWind + T.jabRecover) {
      // a snappy straight punch: fist out on the wind-up, hip and shoulder behind it, guard hand home
      const left = r.anim === 'jabL', a = r.animT;
      const u = a < T.jabWind ? a / T.jabWind : a < T.jabWind + 0.07 ? 1 : Math.max(0, 1 - (a - T.jabWind - 0.07) / (T.jabRecover - 0.07));
      const S1 = left ? ALS : ARS, E1 = left ? EL : ER, A1 = left ? ALA : ARA, S2 = left ? ARS : ALS, E2 = left ? ER : EL, A2 = left ? ARA : ALA;
      t[S1] = 0.85 + 0.72 * u; t[E1] = 1.9 - 1.88 * u; t[A1] = -0.25 + 0.05 * u;
      t[S2] = 0.85 - 0.25 * u; t[E2] = 1.95; t[A2] = 0.3;
      t[TW] = (left ? -0.55 : 0.8) * u; t[LEAN] = 0.16 + 0.2 * u; t[BX] = (left ? 0.08 : 0.15) * u; t[ROLL] = (left ? -0.06 : 0.08) * u; t[HP] = 0.08;
      if (speed < 1.5) { t[LLS] = left ? 0.5 : 0.2; t[LRS] = left ? -0.3 : -0.45; t[KL] = 0.3; t[KR] = 0.35; t[BY] = -0.04; }
      rate = a < T.jabWind + 0.07 ? 60 : 30;
    } else if (s.gold && r.anim === 'hay' && r.animT < T.haymakerWind + T.haymakerRecover) {
      // with the golden box in hand the haymaker is the box: hoist, then bring it down on somebody
      const a = r.animT;
      if (a < T.haymakerWind) { t[ALS] = t[ARS] = 3.25; t[EL] = t[ER] = 0.55; t[LEAN] = -0.3; t[BY] = 0.1; t[LLS] = 0.4; t[LRS] = -0.4; t[KR] = 0.5; rate = 30; }
      else if (a < T.haymakerWind + 0.16) { t[ALS] = t[ARS] = 1.35; t[EL] = t[ER] = 0.05; t[LEAN] = 0.55; t[BX] = 0.2; t[BY] = -0.12; t[LLS] = 0.8; t[LRS] = -0.5; t[KL] = 0.6; rate = 55; }
      else { t[ALS] = t[ARS] = 1.9; t[EL] = t[ER] = 0.4; t[LEAN] = 0.25; rate = 14; }
    } else if (r.anim === 'hay' && r.animT < T.haymakerWind + T.haymakerRecover) {
      // the big one: wound up behind the ear, a hop, then all the way through
      const a = r.animT;
      if (a < T.haymakerWind) {
        const u = a / T.haymakerWind;
        t[ARS] = 2.75; t[ER] = 1.5; t[ARA] = -0.45; t[TW] = -0.95; t[LEAN] = -0.14; t[BY] = 0.14 * Math.sin(u * Math.PI * 0.9); t[ALS] = 1.2; t[EL] = 0.35; t[ALA] = -0.2; t[HP] = -0.1;
        t[LLS] = 0.3; t[LRS] = -0.5; t[KL] = 0.5; t[KR] = 0.6; rate = 30;
      } else if (a < T.haymakerWind + 0.13) {
        t[ARS] = 1.25; t[ER] = 0.06; t[ARA] = -0.35; t[TW] = 1.15; t[LEAN] = 0.52; t[BX] = 0.24; t[BY] = -0.08; t[ALS] = -0.7; t[EL] = 0.5; t[SQ] = 0.06;
        t[LLS] = 0.75; t[LRS] = -0.6; t[KL] = 0.5; t[KR] = 0.2; rate = 60;
      } else {
        t[ARS] = 0.45; t[ER] = 0.35; t[ARA] = -0.75; t[TW] = 1.35; t[LEAN] = 0.42; t[BX] = 0.12; t[SPIN] = 0.4; t[ALS] = -0.5; t[EL] = 0.6; t[HP] = 0.2;
        t[LLS] = 0.5; t[LRS] = -0.3; t[KL] = 0.4; t[KR] = 0.3; rate = 16;
      }
    } else if (r.anim === 'blast' && r.animT < 0.46) {
      // charged shove: both palms, the whole body thrown behind them
      const a = r.animT, u = a < 0.14 ? 1 : Math.max(0, 1 - (a - 0.14) / 0.32);
      t[ALS] = t[ARS] = 0.6 + 0.98 * u; t[EL] = t[ER] = 1.3 - 1.28 * u; t[ALA] = t[ARA] = -0.18;
      t[LEAN] = 0.2 + 0.45 * u; t[BX] = 0.36 * u; t[BY] = -0.06 * u; t[LLS] = 0.2 + 0.75 * u; t[LRS] = -0.75 * u; t[KL] = 0.55 * u; t[KR] = 0.1; t[HP] = -0.15 * u; t[SQ] = -0.05 * u;
      rate = a < 0.14 ? 65 : 22;
    } else if (r.anim === 'noodle' && r.animT < T.noodleWind + 0.24) {
      // floppy two-hand whip, alternating sides
      const sd = r.side, wind = r.animT < T.noodleWind;
      if (!wind && r.animT - dt < T.noodleWind) r.flexV += 17 * sd; // the tube lags, then cracks through
      if (wind) { t[TW] = -0.85 * sd; t[ARS] = 1.2; t[ARA] = 0.55 * sd; t[ER] = 1.0; t[ALS] = 1.2; t[ALA] = -0.55 * sd - 0.35; t[EL] = 1.1; t[LEAN] = 0.1; rate = 34; }
      else { t[TW] = 0.95 * sd; t[ARS] = 1.3; t[ARA] = -0.6 * sd; t[ER] = 0.25; t[ALS] = 1.15; t[ALA] = 0.45 * sd - 0.45; t[EL] = 0.7; t[LEAN] = 0.3; t[BX] = 0.08; t[ROLL] = 0.08 * sd; rate = 55; }
    } else if (r.anim === 'homer' && r.animT < 0.6) {
      // home-run swing: the bat goes all the way round and takes the kid with it
      const a = r.animT;
      t[TW] = 1.1; t[ARS] = 1.35; t[ARA] = -0.8; t[ER] = 0.12; t[ALS] = 1.2; t[ALA] = -0.35; t[EL] = 0.6; t[LEAN] = 0.3; t[BX] = 0.12;
      t[LLS] = 0.5; t[LRS] = -0.4; t[KL] = 0.4; t[KR] = 0.5; t[BY] = -0.05; rate = 55;
      const u = clamp(a / 0.5, 0, 1); r.spin = (1 - (1 - u) * (1 - u)) * Math.PI * 2; if (u >= 1) r.spin = 0;
    } else if (r.anim === 'lob' && r.animT < T.gunkWind + 0.32) {
      // overhand lob: lean back, sight along the off arm, then up and over
      const wind = r.animT < T.gunkWind;
      if (wind) { t[ARS] = -0.95; t[ER] = 0.5; t[ARA] = 0.45; t[TW] = -0.6; t[LEAN] = -0.2; t[ALS] = 1.75; t[EL] = 0.1; t[ALA] = -0.1; t[HP] = -0.25; t[LLS] = 0.4; t[LRS] = -0.3; t[KR] = 0.4; rate = 22; }
      else { t[ARS] = 2.55; t[ER] = 0.12; t[TW] = 0.65; t[LEAN] = 0.34; t[ALS] = -0.5; t[EL] = 0.4; t[BX] = 0.1; t[LLS] = -0.2; t[LRS] = 0.55; t[KR] = 0.7; rate = 50; }
    } else if (r.anim === 'scatter' && r.animT < T.marblesWind + 0.3) {
      // underhand scatter, bowled low across the floor
      const wind = r.animT < T.marblesWind;
      t[BY] = -0.17; t[KL] = 0.95; t[KR] = 1.15; t[LLS] = 0.75; t[LRS] = -0.1; t[LEAN] = 0.5;
      if (wind) { t[ARS] = -0.9; t[ER] = 0.2; t[ARA] = 0.2; t[TW] = -0.4; rate = 28; }
      else { t[ARS] = 1.0; t[ER] = 0.1; t[ARA] = 0.5; t[TW] = 0.55; rate = 50; }
    }
    // a wound-up fighter keeps the fists up between combo punches
    if (!armedKind && s.comboT > 0 && s.state === 'foot' && r.animT > T.jabWind + T.jabRecover - 0.02 && !(r.anim === 'hay' && r.animT < T.haymakerWind + T.haymakerRecover)) {
      t[ALS] = 0.9; t[ARS] = 0.8; t[EL] = t[ER] = 1.95; t[ALA] = t[ARA] = 0.3; t[LEAN] = Math.max(t[LEAN], 0.14); t[TW] *= 0.4; t[HP] = 0.08;
    }
    // squaring up to a player: weight back, the arm that is coming drawn right behind them
    if (s.tellK && s.tellT > 0 && s.charge <= 0 && s.state === 'foot' && s.tellK !== 'tackle' && s.tellK !== 'blaster') {
      const k = Math.min(1, (s.tellD - s.tellT) / 0.14), sh3 = Math.sin(time * 40) * 0.03;
      if (armedKind) { t[TW] = -0.6 * k; t[ARS] = 2.3 * k + sh3; t[ER] = 1.2; t[ARA] = 0.5; t[LEAN] = -0.08 * k; t[KL] = 0.4; t[KR] = 0.5; t[BY] = -0.05 * k; }
      else { t[ARS] = -0.95 * k + sh3; t[ER] = 2.1; t[ARA] = 0.3; t[ALS] = 1.1; t[EL] = 1.7; t[ALA] = 0.1; t[TW] = -0.55 * k; t[LEAN] = 0.04; t[KL] = 0.55; t[KR] = 0.7; t[BY] = -0.08 * k; t[HP] = 0.05; }
      rate = 24;
    }
    // holding a charge
    if (s.charge > 0 && s.state === 'foot') {
      r.chargeHeld = s.charge;
      if (armedKind === 'bat') {
        // batter up: side on, bat cocked and waggling
        const k = clamp(s.charge / T.homerMin, 0, 1), wg = Math.sin(time * 9) * 0.12;
        t[SPIN] = -0.75 * k; t[TW] = -0.55 * k; t[ARS] = 1.2 + wg * 0.4; t[ARA] = 0.75; t[ER] = 1.55 + wg; t[ALS] = 1.35; t[ALA] = -0.85; t[EL] = 1.25;
        t[LLS] = 0.25; t[LRS] = -0.25; t[KL] = 0.5; t[KR] = 0.5; t[BY] = -0.08; t[ROLL] = Math.sin(time * 9) * 0.05; t[LEAN] = 0.12; t[HY] += 0.6 * k; rate = 16;
      } else {
        // crouch and load: fists at the hips, trembling harder as the charge builds
        const k = clamp(s.charge / T.chargeMax, 0, 1), sh2 = Math.sin(time * 55) * 0.05 * (0.3 + k), full = s.charge >= T.chargeMin ? 1 : 0.6;
        t[BY] = -0.08 - 0.12 * k; t[KL] = 0.9 + 0.45 * k; t[KR] = 0.85 + 0.45 * k; t[LLS] = 0.8; t[LRS] = 0.55; t[LEAN] = 0.3 + 0.1 * k;
        t[ALS] = -0.75 * full + sh2; t[ARS] = -0.75 * full - sh2; t[EL] = t[ER] = 2.0; t[ALA] = t[ARA] = 0.12 + sh2;
        t[TW] = sh2 * 0.8; t[SQ] = 0.03 * k + sh2 * 0.3; t[HP] = -0.12; t[BX] = -0.05 * k; rate = 26;
      }
    } else if (r.chargeHeld > 0) {
      // released: unless it was knocked out of them, let it fly
      if (!armedKind && r.chargeHeld >= T.chargeMin * 0.9 && r.hurtT > 0.12 && !down && s.stun <= 0 && r.anim !== 'blast') { r.anim = 'blast'; r.animT = 0; }
      r.chargeHeld = 0;
    }

    // sustained interactions
    const act = s.act;
    if (act && s.state === 'foot') {
      const k = act.kind;
      if (k === 'sweep' || k === 'load' || k === 'binload') {
        const u = Math.max(0, 1 - r.grabT / 0.26);
        const reach = 0.9 + 0.55 * Math.sin(Math.min(1, r.grabT / 0.2) * Math.PI);
        if (r.grabArm) { t[ARS] = reach + 0.35; t[ER] = 0.55 - 0.4 * u; t[ALS] = -0.5; t[EL] = 1.5; } else { t[ALS] = reach + 0.35; t[EL] = 0.55 - 0.4 * u; t[ARS] = -0.5; t[ER] = 1.5; }
        t[LEAN] = Math.max(t[LEAN], 0.18); t[TW] = r.grabArm ? 0.3 : -0.3; rate = 30;
      } else if (k === 'cord') {
        // swinging on the cord: hand over hand, feet off the floor
        const h = Math.sin(time * 9), kick = Math.sin(time * 9 + 1.2);
        t[ALS] = 2.62 + 0.24 * h; t[ARS] = 2.62 - 0.24 * h; t[EL] = 0.55 - 0.45 * h; t[ER] = 0.55 + 0.45 * h; t[ALA] = t[ARA] = -0.22;
        t[LEAN] = -0.2 + 0.08 * h; t[BY] = 0.12 + 0.09 * h; t[HP] = -0.35; t[LLS] = 0.7 + 0.5 * kick; t[LRS] = 0.7 - 0.5 * kick; t[KL] = 1.2 - 0.5 * kick; t[KR] = 1.2 + 0.5 * kick; t[SQ] = -0.03 * h; rate = 26;
      } else if (k === 'build' || k === 'dismantle') {
        const h = Math.sin(time * 15);
        t[BY] = -0.19; t[LLS] = 0.9; t[KL] = 1.6; t[LRS] = -0.2; t[KR] = 1.3; t[LEAN] = 0.42;
        t[ARS] = 1.25 + 0.5 * h; t[ER] = 0.6 - 0.3 * h; t[ALS] = 1.0; t[EL] = 0.7; rate = 32;
      } else {
        const h = Math.sin(time * 19);
        t[ALS] = 1.05 + 0.12 * h; t[ARS] = 1.05 - 0.12 * h; t[EL] = t[ER] = 0.85; t[ALA] = t[ARA] = -0.2; t[LEAN] = 0.28; t[HP] = 0.25;
      }
    } else if (r.grabT < 0.22 && s.state !== 'ko') {
      const u = Math.sin((r.grabT / 0.22) * Math.PI);
      if (r.grabArm) { t[ARS] = 0.6 + 0.9 * u; t[ER] = 0.9 - 0.6 * u; } else { t[ALS] = 0.6 + 0.9 * u; t[EL] = 0.9 - 0.6 * u; }
      rate = 34;
    }

    if (s.dodgeT > 0) { t[LEAN] = 0.95; t[BY] = -0.22; t[LLS] = 1.1; t[LRS] = 0.9; t[KL] = t[KR] = 1.7; t[ALS] = t[ARS] = -0.9; t[SQ] = -0.12; rate = 55; }
    if (s.vaultT > 0) { t[LEAN] = 0.55; t[LLS] = 1.3; t[LRS] = 1.0; t[KL] = t[KR] = 1.7; t[ALS] = t[ARS] = 1.05; t[EL] = t[ER] = 0.3; rate = 34; }
    else if (s.state === 'foot' && s.vz < -1.5) { t[ALS] = t[ARS] = 2.4; t[ALA] = t[ARA] = -0.75; t[KL] = t[KR] = 0.5; }
    if (s.stun > 0 && s.state !== 'ko') {
      t[ROLL] += Math.sin(time * 11) * 0.16; t[TP] += 0.2; t[HP] = 0.35; t[HY] = Math.sin(time * 7) * 0.5;
      t[ALA] = t[ARA] = 0.5; t[ALS] = Math.sin(time * 9) * 0.3; t[ARS] = -Math.sin(time * 9) * 0.3;
    }
    // guard broken: arms flung wide, stumbling backwards
    r.staggerT += dt; r.reelT = r.told ? 9 : r.reelT + dt; r.told = false; r.boostT += dt; r.lurchT += dt; r.upT += dt;
    if (r.staggerT < T.guardBreakStun && s.state !== 'ko') {
      const u = 1 - r.staggerT / T.guardBreakStun, st = Math.sin(time * 19);
      t[ALS] = t[ARS] = 2.0 + 0.5 * u; t[ALA] = t[ARA] = -1.0 * u - 0.1; t[EL] = t[ER] = 0.45; t[LEAN] = -0.42 * u; t[TP] = -0.15 * u; t[HP] = -0.35 * u;
      t[LLS] = 0.5 * st * u; t[LRS] = -0.5 * st * u; t[KL] = 0.6 * Math.max(0, st); t[KR] = 0.6 * Math.max(0, -st); t[ROLL] = 0.2 * Math.sin(time * 9) * u; t[BY] = -0.05; rate = 30;
    }
    if (r.reelT < REELS) { const u = reeled(r.reelT) / 0.09; t[LEAN] = -0.4 * u; t[HP] = -0.35 * u; t[TP] = -0.15 * u; t[ALS] = t[ARS] = 0.7 * u; rate = 30; }
    // taunts: four ways to be insufferable
    {
      if (r.tauntT >= 0) { r.tauntT += dt; if (r.tauntT > T.tauntTime || (r.tauntT > 0.06 && s.tauntT <= 0)) r.tauntT = -1; }
      const tt = s.tauntT > 0 ? T.tauntTime - s.tauntT : r.tauntT;
      if (tt >= 0 && s.state === 'foot' && s.stun <= 0 && !down) {
        const n = s.tauntT > 0 ? s.tauntN & 3 : r.tauntN, e = Math.min(1, tt / 0.12) * Math.min(1, Math.max(0, (T.tauntTime - tt) / 0.12));
        t.fill(0);
        if (n === 0) {
          // raspberry: thumbs in the ears, fingers waggling, bottom out
          const wg = Math.sin(time * 26);
          t[ALS] = t[ARS] = 2.5; t[ALA] = t[ARA] = -0.75; t[EL] = 1.8 + wg * 0.3; t[ER] = 1.8 - wg * 0.3;
          t[LEAN] = 0.34; t[TP] = 0.1; t[HP] = -0.42; t[HY] = Math.sin(time * 13) * 0.3; t[ROLL] = Math.sin(time * 13) * 0.14; t[BX] = -0.1;
          t[KL] = t[KR] = 0.5; t[LLS] = t[LRS] = 0.3; t[BY] = -0.05 + Math.abs(Math.sin(time * 13)) * 0.04;
        } else if (n === 1) {
          // the wiggle: stiff arms swinging one way, hips the other
          const a = time * 12, sw = Math.sin(a), cw = Math.cos(a);
          t[ALA] = 0.25 - 0.95 * sw; t[ARA] = 0.25 + 0.95 * sw; t[ALS] = 0.45 + 0.35 * cw; t[ARS] = 0.45 - 0.35 * cw; t[EL] = t[ER] = 0.1;
          t[ROLL] = 0.34 * sw; t[TW] = -0.55 * sw; t[SPIN] = 0.3 * sw; t[BX] = 0; t[BY] = -0.05 - 0.05 * Math.abs(cw); t[KL] = 0.35 + 0.3 * Math.max(0, sw); t[KR] = 0.35 + 0.3 * Math.max(0, -sw);
          t[LLS] = 0.18 * sw; t[LRS] = 0.18 * sw; t[HY] = 0.3 * sw; t[HP] = -0.1;
        } else if (n === 2) {
          // flex: both biceps, pumped twice, a kiss for each
          const pm = Math.sin(time * 11), kiss = Math.sin(time * 5.5) > 0 ? 1 : -1;
          t[ALS] = t[ARS] = 2.2; t[ALA] = t[ARA] = -1.0; t[EL] = t[ER] = 1.5 + 0.4 * pm;
          t[LEAN] = -0.16; t[TP] = -0.18; t[HP] = -0.05; t[HY] = 0.75 * kiss; t[SQ] = -0.04 * pm; t[BY] = 0.03 * pm;
          t[LLS] = 0.25; t[LRS] = -0.25; t[KL] = t[KR] = 0.15; t[ROLL] = 0.05 * kiss;
        } else {
          // point and laugh: one finger out, a hand on the belly, rocking with it
          const hh = Math.abs(Math.sin(time * 15));
          t[ALS] = 1.5 + 0.06 * hh; t[EL] = 0.04; t[ALA] = -0.1; t[ARS] = 0.45; t[ER] = 1.7; t[ARA] = -0.55;
          t[LEAN] = -0.28 + 0.14 * hh; t[TP] = -0.12 + 0.3 * hh; t[HP] = -0.4 + 0.3 * hh; t[BY] = 0.06 * hh; t[SQ] = 0.05 * hh;
          t[LLS] = 0.35; t[LRS] = -0.2; t[KL] = 0.2; t[KR] = 0.45 + 0.3 * hh;
        }
        for (let i = 0; i < NJ; i++) t[i] *= e;
        rate = 26;
      }
    }
    // cart work: kick off for a boost, lurch over the bar on a ram
    if (s.state === 'cart') {
      if (r.boostT < 0.42) { const u = Math.sin(Math.min(1, r.boostT / 0.42) * Math.PI); t[LRS] = -1.25 * u; t[KR] = 0.15; t[LLS] = 0.55 * u; t[KL] = 1.0 * u; t[LEAN] += 0.22 * u; t[BY] -= 0.06 * u; rate = 40; }
      if (r.lurchT < 0.34) { const u = 1 - r.lurchT / 0.34; t[LEAN] += 0.5 * u; t[HP] = -0.45 * u; t[SQ] += 0.1 * u; t[BX] += 0.1 * u; t[LLS] = t[LRS] = -0.5 * u; t[KL] = t[KR] = 0.7 * u; rate = 50; }
    }
    // gunked: arms held away from the mess, a sticky wide-legged trudge
    if (s.gunkT > 0 && s.state === 'foot' && !down) { t[ALA] += 0.55; t[ARA] += 0.55; t[EL] = Math.min(t[EL], 0.5); t[ER] = Math.min(t[ER], 0.5); t[ROLL] *= 2.2; t[HP] += 0.15; t[LEAN] *= 0.6; }
    if (r.hurtT < 0.22) { t[SQ] = 0.16 * (1 - r.hurtT / 0.22); t[LEAN] -= 0.3; rate = 50; }
    if (r.landT < 0.18) { t[SQ] = 0.14 * (1 - r.landT / 0.18); t[BY] -= 0.1; }

    // flying tackle: flat out in the air, then a belly-flop
    const diving = s.tackleT > 0 || (r.anim === 'tackle' && r.animT < T.tackleTime);
    if (diving && s.state !== 'ko') {
      t.fill(0);
      t[LEAN] = 1.42; t[BY] = 0.62; t[BX] = -0.85; t[ALS] = t[ARS] = 2.85; t[ALA] = t[ARA] = -0.15; t[EL] = t[ER] = 0.05;
      t[LLS] = -0.25; t[LRS] = -0.1; t[KL] = 0.1; t[KR] = 0.3; t[HP] = -0.75; t[SQ] = -0.08; rate = 40;
      r.prone = Math.max(r.prone, 0.02);
    } else if ((r.prone > 0 || (down && r.downKind === 'face')) && s.state !== 'ko') {
      // face-plant: starfished on the floor, heels kicking, then a push-up
      if (!down) r.prone -= dt;
      const left = down ? s.downT : r.prone, kick = Math.sin(time * 16);
      t.fill(0);
      if (left > 0.22) {
        t[LEAN] = Math.PI / 2; t[BY] = 0.17; t[BX] = -0.85; t[ALS] = t[ARS] = 2.3; t[ALA] = t[ARA] = -1.0; t[EL] = t[ER] = 0.5;
        t[LLS] = t[LRS] = -0.05; t[KL] = 0.9 + 0.6 * kick; t[KR] = 0.9 - 0.6 * kick; t[HP] = -0.2; rate = 45;
      } else {
        t[LEAN] = 0.95; t[BY] = -0.3; t[BX] = -0.4; t[ALS] = t[ARS] = 0.75; t[EL] = t[ER] = 0.2; t[LLS] = 1.5; t[KL] = 1.9; t[LRS] = 0.4; t[KR] = 1.4; t[HP] = -0.5; rate = 16;
      }
    }
    // knocked down
    if (down && r.downKind !== 'face') {
      if (!r.wasDown) { r.wasDown = true; r.downAge = 0; if (r.anim === 'tackle' && r.animT < 1.2) r.downKind = 'face'; }
      r.downAge += dt;
      const age = r.downAge, kick = Math.sin(time * 13), slip = r.downKind === 'slip';
      t.fill(0);
      if (s.downT < 0.26 && age > 0.3) {
        // scramble: roll up to sitting and push off
        t[LEAN] = -0.3; t[BY] = -0.36; t[LLS] = 1.5; t[LRS] = 1.2; t[KL] = 1.7; t[KR] = 1.4; t[ALS] = t[ARS] = -0.75; t[EL] = t[ER] = 0.25; t[ALA] = t[ARA] = 0.3; t[HP] = 0.25; rate = 14;
      } else if (slip) {
        if (age < 0.24) {
          // feet shoot out in front, arms windmill
          const wm = time * 30;
          t[LEAN] = -1.0; t[BY] = 0.26; t[BX] = 0.35; t[LLS] = 2.0; t[LRS] = 1.75; t[KL] = t[KR] = 0.05; t[ALS] = 1.6 + Math.sin(wm) * 1.2; t[ARS] = 1.6 - Math.sin(wm) * 1.2; t[ALA] = t[ARA] = -0.5; t[HP] = -0.3; rate = 34;
        } else {
          // sat on their bottom, legs straight out, head lolling
          t[LEAN] = -0.3; t[BY] = -0.45; t[LLS] = 1.5 + 0.06 * kick; t[LRS] = 1.42 - 0.06 * kick; t[KL] = t[KR] = 0.12; t[ALS] = t[ARS] = -0.7; t[EL] = t[ER] = 0.18; t[ALA] = t[ARA] = 0.35;
          t[HP] = 0.25; t[HY] = Math.sin(time * 4) * 0.5; t[TP] = 0.12; t[SQ] = age < 0.4 ? 0.2 * (1 - (age - 0.24) / 0.16) : 0; rate = 40;
        }
      } else {
        if (age < 0.2 || s.z > 0.35) {
          // launched: heels over head
          t[LEAN] = -1.15; t[BY] = 0.3; t[BX] = 0.75; t[LLS] = t[LRS] = 1.5; t[KL] = 0.2; t[KR] = 0.5; t[ALS] = t[ARS] = 2.3; t[ALA] = t[ARA] = -0.9; t[HP] = -0.3; t[SQ] = -0.1; rate = 30;
        } else {
          // on the backpack, legs in the air
          t[LEAN] = -Math.PI / 2 + 0.22; t[BY] = 0.17; t[BX] = 0.3; t[ALA] = t[ARA] = 1.3; t[ALS] = 0.3 + 0.2 * kick; t[ARS] = 0.3 - 0.2 * kick; t[EL] = t[ER] = 0.5;
          t[LLS] = 1.55 + 0.3 * kick; t[LRS] = 1.55 - 0.3 * kick; t[KL] = 0.5 + 0.4 * Math.cos(time * 13); t[KR] = 0.5 - 0.4 * Math.cos(time * 13); t[HP] = -0.2; t[HY] = Math.sin(time * 5) * 0.4;
          t[SQ] = age < 0.36 ? 0.22 * (1 - (age - 0.2) / 0.16) : 0; rate = 40;
        }
      }
    } else if (!down) {
      if (r.wasDown) { r.wasDown = false; r.upT = 0; }
      if (r.upT < 0.25) rate = Math.min(rate, 13);
    }
    // turntable spin from a slip or a ram bleeds off; anything left over unwinds once the kid is up
    if (r.spinV) { r.spin += r.spinV * dt; r.spinV *= Math.exp(-(s.z < 0.2 ? 3.2 : 0.8) * dt); if (Math.abs(r.spinV) < 0.3) r.spinV = 0; }
    if (!down && !r.spinV && r.spin && r.anim !== 'homer') { r.spin = wrapAngle(r.spin); r.spin *= Math.exp(-14 * dt); if (Math.abs(r.spin) < 0.01) r.spin = 0; }

    if (s.state === 'ko' || s.state === 'out') {
      t.fill(0);
      // flat on the backpack like an upturned beetle, legs pedalling
      t[LEAN] = -Math.PI / 2 + 0.3; t[BY] = 0.17; t[BX] = -0.2;
      t[ALA] = t[ARA] = 1.25; t[ALS] = 0.2 + Math.sin(time * 5) * 0.2; t[ARS] = -0.2 - Math.sin(time * 5) * 0.2; t[EL] = t[ER] = 0.4;
      t[LLS] = 0.8 + Math.sin(time * 6) * 0.35; t[LRS] = 0.8 - Math.sin(time * 6) * 0.35; t[KL] = 0.9 + Math.cos(time * 6) * 0.4; t[KR] = 0.9 - Math.cos(time * 6) * 0.4; t[HP] = -0.25;
      t[HY] = Math.sin(time * 2.2) * 0.3;
      rate = 12;
    } else if ((ended || r.act) && s.state !== 'ride') {
      const win = r.act ? /^(victory|cheer|dance)/.test(r.act) : w.ms.winners.includes(s.id);
      if (r.act && r.hand) { t[ARS] = 2.95; t[ARA] = 0.12; t[ER] = 0.08; t[ALA] = 0.12; t[EL] = 0.3; t[HP] = -0.06; } // one hand up, and kept there
      else if (r.act && !win && r.act !== 'clapping' && !/fold|cry/.test(r.act)) { const b = Math.sin(time * 3 + r.idleSeed * 5); t[BY] = 0.03 * Math.abs(b); t[ALA] = t[ARA] = 0.2; t[EL] = t[ER] = 0.5; t[LEAN] = 0.04 * b; t[HY] = 0.35 * Math.sin(time * 0.9 + r.idleSeed); }
      else if (win) {
        const hop = Math.abs(Math.sin(time * 6.5 + r.idleSeed));
        t[BY] = hop * 0.28; t[ALS] = t[ARS] = 2.9; t[ALA] = t[ARA] = 0.35; t[EL] = t[ER] = 0.2 + 0.3 * hop; t[KL] = t[KR] = 0.6 * (1 - hop); t[HP] = -0.25; t[LEAN] = -0.05;
      } else if (r.act ? r.act === 'clapping' : s.place > 0 && s.place <= 3) {
        const cl = Math.sin(time * 14);
        t[ALS] = t[ARS] = 1.25; t[ALA] = t[ARA] = -0.5 - 0.12 * cl; t[EL] = t[ER] = 1.1; t[LEAN] = 0.05;
      } else { t[TP] = 0.35; t[HP] = 0.45; t[ALA] = t[ARA] = 0.05; t[EL] = t[ER] = 0.1; t[LEAN] = 0.08; }
    }
    const k = 1 - Math.exp(-rate * dt);
    const c = r.cur;
    for (let i = 0; i < NJ; i++) c[i] += (t[i] - c[i]) * k;
  }

  update(w: World, rs: Interp, now: number, step: number, cam: THREE.Camera, me: number, watch: number) {
    const time = now, dt = step;
    let bi = 0;
    this.warmedThisFrame = false; this.warmTill = this.offstage ? performance.now() + WARM_MS : 0;
    if (this.gunkPrimer && this.gunkPrimed > 3) { this.gunkPrimer.removeFromParent(); this.gunkPrimer = null; }
    // the packs turned out to be missing (no clip files): back to the cartoon cast's own size
    if (this.mixed && kidLib.failed) { this.mixed = false; for (const r of this.rigs) r.setScale(1); }
    const blob = this.blob;
    // (up: how far above the floor its owner is — a shadow draws in as they leave it)
    const blobAt = (x: number, y: number, z: number, sx: number, sz: number, yaw: number, up = 0) => {
      if (bi >= blob.instanceMatrix.count) return;
      _e.set(0, -yaw, 0); _q.setFromEuler(_e); _p.set(x, z + 0.025, y); const k = 1 / (1 + 0.5 * Math.max(0, up)); _s.set(sx * k, 1, sz * k); _m.compose(_p, _q, _s); blob.setMatrixAt(bi++, _m);
    };
    // ----- carts (before the kids: hands go onto this frame's handle) -----
    this.fitCarts(w.carts.length);
    for (const c of w.carts) {
      const p = rs.carts[c.id], tl = this.cartTilt[c.id];
      const latG = clamp(c.yawRate * c.speed * 0.016, -0.2, 0.2);
      tl.roll += (latG + (c.skid > 0.3 ? Math.sin(time * 40) * 0.03 * c.skid : 0) - tl.roll) * Math.min(1, dt * 10);
      // suspension bounce
      tl.bv += (-tl.bounce * 260 - tl.bv * 14) * dt; tl.bounce += tl.bv * dt;
      const rattle = c.rattle * 0.012 * Math.sin(time * 61 + c.id);
      const fl = this.flights[c.id]; fly(w, c, fl, dt, c.id);
      _e.set(tl.roll + rattle, -p.yaw, tl.bounce * 0.4 + (c.air && c.fly <= 0 ? -0.12 : 0), 'YXZ'); _q.setFromEuler(_e);
      _p.set(p.x, p.z + Math.max(-0.05, tl.bounce * 0.08), p.y); _s.set(1, 1, 1);
      const cm = this.cartMat[c.id]; cm.compose(_p, _q, _s);
      if (fl.on) cm.premultiply(attitude(fl, p.x, p.y, p.z, p.yaw));
      if (c.id < CART_CAP) { this.cartChrome.setMatrixAt(c.id, cm); this.cartPlastic.setMatrixAt(c.id, cm); }
      this.trims[c.id].matrix.copy(cm); this.flags[c.id].matrix.copy(cm);
      this.trims[c.id].matrixWorldNeedsUpdate = true; this.flags[c.id].matrixWorldNeedsUpdate = true;
      // a pennant right in front of the lens would fill the frame: drop it when the camera is on top of the cart
      { const dx = cam.position.x - p.x, dy = cam.position.y - (p.z + 1.85), dz = cam.position.z - p.y; this.flags[c.id].visible = dx * dx + dy * dy + dz * dz > 4.4; }
      this.sway[c.id] += (clamp(-c.yawRate * c.speed * 0.012, -0.12, 0.12) + rattle * 2 - this.sway[c.id]) * Math.min(1, dt * 8);
      if (this.cartOwner[c.id] !== c.owner) {
        this.cartOwner[c.id] = c.owner;
        const col = c.owner >= 0 ? contestantColor(c.owner) : _c.set(0x8c9199);
        const tm = this.trims[c.id].material as THREE.MeshStandardMaterial, fm = this.flags[c.id].material as THREE.MeshStandardMaterial;
        tm.color.copy(col);
        if (c.owner === me) { fm.map = this.flags[c.id].userData.decal; fm.color.set(0xffffff); } else { fm.map = c.owner >= 0 ? this.numberFlag(c.owner) : null; fm.color.copy(col); }
        fm.needsUpdate = true;
      }
      { const gz = w.groundAt(c.x, c.y, c.z, true); blobAt(p.x, p.y, gz, 1.5, 1.05, p.yaw, p.z - gz); }
    }
    this.cartChrome.instanceMatrix.needsUpdate = true; this.cartPlastic.instanceMatrix.needsUpdate = true;
    // ----- shoppers -----
    _fr.setFromProjectionMatrix(_m2.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const low = this.quality === 'low';
    // the full mesh for the six nearest kids only (a brawl of sixteen near the lens was 14 full meshes)
    if (this.lodD.length > LOD0_MAX) { this.lodD.sort((x, y) => x - y); this.lod0Cut = this.lodD[LOD0_MAX - 1]; } else this.lod0Cut = Infinity;
    this.lodD.length = 0;
    // whose warm-up draws come next: the kid being followed, then whoever is nearest the lens; one kid is finished first
    if (!this.linked.size) this.dressing = null;
    else if (!this.dressing?.root.visible || !this.linked.has(this.dressing.kid!)) {
      this.dressing = null; let near = Infinity;
      for (const s of w.shoppers) {
        const r = this.rigs[s.id], d = s.id === watch ? 0 : 1 + (s.x - cam.position.x) ** 2 + (s.y - cam.position.z) ** 2;
        if (r.kid && this.linked.has(r.kid) && r.root.visible && d < near) { near = d; this.dressing = r; }
      }
    }
    for (const s of w.shoppers) {
      // (each of them at their own pace: somebody held on a blow stands still in a match that does not, held.ts)
      const r = this.rigs[s.id], p = rs.shoppers[s.id], dt = step * (rs.pace[s.id] ?? 1), time = now - (rs.lag[s.id] ?? 0);
      if (r.kid && !r.kid.live) { if (r.kid.compiled) this.goLive(r); else if (!this.linked.has(r.kid)) this.warm(r.kid); else if (r === this.dressing) do this.warmDraw(r); while (this.linked.has(r.kid) && performance.now() < this.warmTill); }
      const sk = r.kid?.live ? r.kid : null, absent = this.absent(s.id);
      if (s.state !== r.lastState) { if (s.state === 'ko' || s.state === 'out') r.vis = 1; r.lastState = s.state; }
      // eliminated shoppers leave the floor after a beat
      let scale = 1;
      if (s.state === 'out') { const gone = (w.tick - s.outAt) / 60; scale = s.outAt >= 0 ? clamp(1 - (gone - 3.4) / 0.4, 0, 1) : 1; }
      r.root.visible = scale > 0.01;
      if (!r.root.visible) { blobAt(0, 0, -50, 0.01, 0.01, 0); continue; }
      // level of detail: a shopper two departments away is a blob shadow and nothing else
      const camD = Math.hypot(cam.position.x - p.x, cam.position.z - p.y);
      const faceOn = camD < 15;
      if (sk) r.kidMeshes[1].visible = camD < 34;
      else { r.eyes.visible = r.browL.visible = r.browR.visible = faceOn; r.number.visible = camD < 34; }
      // far shoppers keep their blob but drop out of the shadow pass
      const shadowOn = camD < 30 || s.id === watch;
      if (shadowOn !== r.shadowOn) { r.shadowOn = shadowOn; for (const c of r.casters) c.castShadow = shadowOn; }
      r.root.position.set(p.x, p.z, p.y);
      r.root.rotation.set(0, -p.yaw, 0);
      { // up in the air they go wherever the cart (or the ride) goes, trick and all
        const fl = s.state === 'cart' ? this.flights[s.cartId] : s.state === 'ride' ? this.rideFlights[s.rideId] : null;
        if (fl && fl.on) {
          const v = s.state === 'cart' ? rs.carts[s.cartId] : rs.rides[s.rideId];
          r.root.position.applyMatrix4(attitude(fl, v.x, v.y, v.z, v.yaw)); r.root.quaternion.premultiply(fl.q);
        }
      }
      r.root.scale.setScalar(scale);
      this.pose(s, r, w, time, dt);
      if (!sk) r.apply();
      // foam physics for the noodle, gunk coat, balloon wobble
      if (r.noodle.visible) {
        const fdt = Math.min(dt, 0.033);
        r.flexV += (-r.flex * 190 - r.flexV * 8 + Math.sin(r.phase) * 6 * Math.min(1, s.speed / 5)) * fdt; r.flex = clamp(r.flex + r.flexV * fdt, -1.3, 1.3);
        // worn foam (the last third of its hits) goes limp: more whip, and a permanent droop
        const wear = s.gadget ? clamp(1 - s.gadget.ammo / (T.noodleUses / 3), 0, 1) : 0, fl = 1 + wear * 0.7;
        r.noodleB.rotation.x = r.flex * 0.6 * fl; r.noodleC.rotation.x = r.flex * 0.85 * fl; r.noodle.rotation.x = r.flex * 0.2;
        r.noodleB.rotation.z = -wear * 0.5; r.noodleC.rotation.z = -wear * 0.75;
      }
      if (r.bat.visible) {
        // a chewed-up bat: squashed, kinked off its axis, wobbling on the grip
        const wear = s.gadget ? clamp(1 - s.gadget.ammo / (T.batUses / 3), 0, 1) : 0;
        if (wear > 0) {
          const fdt = Math.min(dt, 0.033);
          r.flexV += (-r.flex * 160 - r.flexV * 7 + Math.sin(r.phase) * 5 * Math.min(1, s.speed / 5)) * fdt; r.flex = clamp(r.flex + r.flexV * fdt, -1, 1);
        }
        r.bat.rotation.x = wear * (0.26 + r.flex * 0.5); r.bat.rotation.z = -Math.PI / 2 - 0.2 - wear * 0.22;
        r.bat.scale.set(1 - wear * 0.14, 1 - wear * 0.08, 1 + wear * 0.2);
      }
      if (r.balloon.visible) { const wb = Math.sin(time * 11 + s.id) * 0.06 + Math.min(0.12, s.speed * 0.012) * Math.sin(r.phase * 2); r.balloon.scale.set(1 + wb, 1 - wb, 1 + wb); }
      {
        r.coat = Math.max(0, r.coat - dt);
        const want = s.gunkT > 0 || r.coat > 0 ? 1 : 0;
        r.gunk += (want - r.gunk) * Math.min(1, dt * (want ? 10 : 1.3));
        const on = r.gunk > 0.04;
        if (on !== r.gunkCap.visible) r.gunkCap.visible = r.gunkBody.visible = r.gunkHat.visible = on;
        if (on) {
          const g = r.gunk, wob = 1 + 0.06 * Math.sin(time * 5 + s.id * 1.3), k = 0.86 + 0.14 * g;
          r.gunkCap.scale.set(k, g * wob, k); r.gunkBody.scale.set(k, 0.35 + 0.65 * g * wob, k); r.gunkHat.scale.set(g, g * wob, g);
        }
      }
      if (sk) {
        // the skinned body: LOD1 past ~10 m (with a little hysteresis) and always on the low tier, the face only up
        // close, posing thinned out for kids that are far away or off screen
        const f = this.kf;
        f.s = s; f.r = r; f.w = w; f.time = time; f.dt = dt;
        // (outside play, the title's attract orbit and the results' winner shot, a kid near the lens shows the
        // full mesh and face on every tier)
        const closeUp = camD < 8 && (me < 0 || this.staged || w.ms.phase === 'ended');
        this.lodD.push(camD);
        r.far = closeUp ? false : low || (camD > Math.min(r.far ? 9.5 : 11, this.lod0Cut + (r.far ? 0 : 0.2)) && s.id !== watch);
        if (this.forceLod !== null) r.far = this.forceLod > 0;
        f.lod1 = r.far; f.face = faceOn;
        // skirt chains and spring bones where they can be seen moving
        f.dyn = camD < (low ? 10 : 18) && _fr.intersectsSphere(_sp.set(_p.set(p.x, p.z + 0.8, p.y), 1.3));
        r.body.scale.set(1, 1, 1); // the feel layer's squash multiplies this after the pose
        sk.wear(DRESS[s.id].hat); // (looks.ts; nothing happens while it is what they have on)
        if (s.id === 0) sk.setHue(CONTESTANTS[0].hue); // the locker's jersey colour (no-op while it is the pack's own)
        f.shadow = camD < 20 || s.id === watch;
        _sp.center.set(p.x, p.z + 0.8, p.y);
        const key = s.id === watch || s.id === me;
        f.every = key ? 1 : !_fr.intersectsSphere(_sp) ? 4 : camD > 28 ? 3 : camD > 14 || low ? 2 : 1; // low tier: others pose every 2nd frame
        f.cart = s.state === 'cart' && s.cartId >= 0 && s.cartId < this.cartMat.length ? this.cartMat[s.cartId] : null;
        // the root's own world matrix now (it opts out of the lazy walk): hand IK reads bones in world space
        r.root.updateMatrix(); r.root.matrixWorld.multiplyMatrices(this.group.matrixWorld, r.root.matrix);
        sk.update(f);
      }
      // face: blink, flinch, dazed, effort
      if (!sk) {
        if (!faceOn) { r.mouth.visible = r.mouthO.visible = false; }
        const taunting = s.tauntT > 0 || r.tauntT >= 0;
        const dazed = s.state === 'ko' || s.state === 'out' || s.stun > 0 || s.downT > 0 || r.prone > 0.05 || r.staggerT < T.guardBreakStun, flinch = r.hurtT < 0.45 || (taunting && (s.tauntT > 0 ? s.tauntN & 3 : r.tauntN) !== 2);
        const effort = !!s.act || s.speed > 6.2 || s.charge > 0 || s.comboT > 0 || s.tackleT > 0;
        r.blink -= dt; if (r.blink < -0.11) r.blink = 1.6 + ((s.id * 37 + Math.floor(time * 3)) % 23) * 0.13;
        const lid = dazed ? 0.16 : flinch ? 0.3 : r.blink < 0 ? 0.12 : 1;
        r.eyes.scale.set(1, lid, 1);
        const shock = flinch || dazed;
        r.mouthO.visible = shock && faceOn; r.mouth.visible = !shock && faceOn;
        if (shock) r.mouthO.scale.setScalar(dazed ? 0.8 + 0.12 * Math.sin(time * 5 + s.id) : 1.15);
        // brows: angry-determined when working or fighting, raised when hit
        const tb = shock ? -0.5 : effort || s.gadget ? 0.42 : 0.08;
        r.face += (tb - r.face) * Math.min(1, dt * 12);
        r.browL.rotation.x = -r.face; r.browR.rotation.x = r.face;
        r.browL.position.y = r.browR.position.y = K.browY + (shock ? 0.022 : 0) - Math.max(0, r.face) * 0.014;
        r.mouth.scale.set(1, effort ? 0.45 : 1, effort ? 0.8 : 1);
      }
      // silly headgear has a life of its own
      if (r.prop) r.prop.rotation.y += dt * (2.5 + s.speed * 4.5);
      if (r.tails) { const k = clamp(s.speed / 6, 0, 1); r.tails.rotation.z += ((1.15 - k * 1.0 + Math.sin(time * 17 + s.id) * 0.14 * k) - r.tails.rotation.z) * Math.min(1, dt * 8); }
      // respawn protection blinks
      const prot = s.protect > 0 && s.state !== 'ko';
      // a kid between the lens and the one it follows would fill the frame: out of the picture until they move
      const inLens = this.chase && s.id !== watch && camD < 1.5 && Math.hypot(camD, cam.position.y - p.z - 1.0) < (r.inLens ? 1.35 : 1.15);
      r.inLens = inLens;
      const bodyOn = !inLens && !absent && (camD < 48 || s.id === watch) && (!prot || this.settings.reduceMotion || Math.sin(time * 26) > -0.3);
      if (sk) sk.holder.visible = bodyOn; else r.body.visible = bodyOn; // (a live kid's body is the shell round its holder)
      const ringM = r.ring.material as THREE.MeshBasicMaterial;
      r.ring.visible = s.state !== 'ride' && !this.staged && !absent && !(s.state === 'cart' && w.carts[s.cartId].fly > 0); // (it lies on the floor, not on the air)
      r.ring.scale.setScalar((s.id === me ? 1.12 : 1) * (prot ? 1.25 + 0.1 * Math.sin(time * 10) : 1));
      ringM.opacity = s.state === 'ko' ? 0.25 : s.id === me ? 0.95 : 0.7;
      if (r.tag) {
        const d = cam.position.distanceTo(r.root.position);
        // sized by the distance to the tag itself, so a face full of somebody is not a face full of their name
        const near = Math.hypot(cam.position.x - r.root.position.x, cam.position.y - r.root.position.y - r.tagY, cam.position.z - r.root.position.z);
        const al = this.staged ? 0 : this.tags.alpha[s.id], show = al > 0.02 && d < 30 && near > 0.8 && s.state !== 'out' && !inLens && !absent;
        const k = tagScale(near), hurtShow = show && s.comp < T.composure - 0.5 && s.state !== 'ko' && d < 18;
        const y = (s.state === 'ko' ? 1.25 : r.tagY) + this.tags.lift[s.id] + (hurtShow ? 0.06 * k : 0);
        r.tag.visible = show; r.bar!.visible = r.barFill!.visible = hurtShow;
        if (show) { r.tag.scale.set(1.28 * k, 0.32 * k, 1); r.tag.position.y = y; (r.tag.material as THREE.SpriteMaterial).opacity = al; }
        if (hurtShow) {
          // under the name, as wide as a middling one: the black trough, then what is left of them from the left
          const f = clamp(s.comp / T.composure, 0.02, 1), W = 0.72 * k, H = 0.085 * k, w2 = (W - 0.05 * k) * f, h2 = H - 0.045 * k, drop = 0.175 * k;
          const bar = r.bar!, fill = r.barFill!, fm = fill.material as THREE.SpriteMaterial;
          bar.position.y = fill.position.y = y;
          bar.scale.set(W, H, 1); bar.center.set(0.5, 0.5 + drop / H);
          fill.scale.set(w2, h2, 1); fill.center.set((W - 0.05 * k) / 2 / w2, 0.5 + drop / h2);
          (bar.material as THREE.SpriteMaterial).opacity = al; fm.opacity = al;
          fm.color.setRGB(1, f > 0.35 ? 1 : 0.18, f > 0.35 ? 1 : 0.15);
        }
      }
      { const gz = w.groundAt(s.x, s.y, s.z, false); if (!absent) blobAt(p.x, p.y, gz, s.state === 'ko' ? 1.6 : 1.0, 1.0, p.yaw, p.z - gz); }
      refreshRoot(r.root);
      if (sk) sk.updateBounds();
    }
    // ----- rides -----
    for (const rd of w.rides) {
      const g = this.rides[rd.id], p = rs.rides[rd.id];
      const fl = this.rideFlights[rd.id] ??= newFlight(); fly(w, rd, fl, dt, rd.id + 40);
      g.position.set(p.x, p.z, p.y); g.rotation.set(0, -p.yaw, 0);
      if (fl.on) { g.position.applyMatrix4(attitude(fl, p.x, p.y, p.z, p.yaw)); g.quaternion.premultiply(fl.q); }
      { const gz = w.groundAt(rd.x, rd.y, rd.z, true); blobAt(p.x, p.y, gz, 1.9, 1.3, p.yaw, p.z - gz); }
    }
    blob.count = bi; blob.instanceMatrix.needsUpdate = true;
    void watch;
  }

  dispose() {
    this.disposed = true;
    for (const r of this.rigs) if (r.kid) { r.kid.reset(); kidPool.set(r.kid.pack.name + '#' + r.id, r.kid); r.kid = null; }
    for (const r of this.rigs) { for (const m of r.mats) m.dispose(); for (const g of r.geos) g.dispose(); }
    for (const d of this.disposables) d.dispose();
    this.warmRT?.dispose();
    for (const m of [...this.trims, ...this.flags]) (m.material as THREE.Material).dispose();
    // an InstancedMesh's dispose() leaves its geometry alone
    for (const im of [this.cartChrome, this.cartPlastic, this.blob]) { im.geometry.dispose(); im.dispose(); }
    { const bm = this.blob.material as THREE.MeshBasicMaterial; bm.map?.dispose(); bm.dispose(); }
    for (const d of Object.values(this.sh)) (d as { dispose(): void }).dispose();
  }
}

function softBlob(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.55, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// The player's cart flag carries their chosen decal.
export function decalTex(id: string): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 192; c.height = 128;
  const g = c.getContext('2d')!;
  const me = CONTESTANTS[0];
  const base = `hsl(${me.hue},${me.sat}%,${me.lit}%)`;
  g.fillStyle = base; g.fillRect(0, 0, 192, 128);
  g.fillStyle = '#111';
  if (id === 'decal-checker') { for (let y = 0; y < 4; y++) for (let x = 0; x < 6; x++) if ((x + y) % 2) g.fillRect(x * 32, y * 32, 32, 32); }
  else if (id === 'decal-flames') { g.fillStyle = '#d5202c'; for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(0, i * 26); g.quadraticCurveTo(90, i * 26 - 10, 150 - (i % 2) * 40, i * 26 + 13); g.quadraticCurveTo(90, i * 26 + 20, 0, i * 26 + 26); g.fill(); } }
  else if (id === 'decal-stars') { for (const [x, y, r] of [[52, 64, 34], [124, 40, 20], [136, 92, 16]]) { g.beginPath(); for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.closePath(); g.fill(); } }
  else if (id === 'decal-bolt') { g.beginPath(); g.moveTo(112, 6); g.lineTo(52, 72); g.lineTo(92, 72); g.lineTo(70, 122); g.lineTo(140, 50); g.lineTo(100, 50); g.closePath(); g.fill(); }
  else { g.fillRect(0, 96, 192, 12); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
