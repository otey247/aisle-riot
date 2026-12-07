// Contestants, carts and ride-on cars. Everything is built from primitives and animated procedurally
// from simulation state: there are no authored clips, so every pose blends with every other.
import * as THREE from 'three';
import type { World } from '../../sim/world';
import type { Shopper, SimEvent } from '../../sim/state';
import { T, CONTESTANTS } from '../../sim/defs';
import { clamp, wrapAngle } from '../../sim/util';
import type { Settings, Profile } from '../settings';
import { Batch } from './batch';
import { nameTagTex, numberTex, contestantColor, contestantCss, DISPLAY_FONT } from './textures';
import type { Interp } from './interp';

const SKIN = [0xf2c9a4, 0xd9a273, 0xb07a4e, 0x8a5a36, 0x5e3b24];
const HAIR = [0x1c1a19, 0x4a2c17, 0x8a5a2b, 0xd8b25a, 0xb8421e, 0xe9e6df];
const INK = 0x22252b;

// joint indices
const BY = 0, LEAN = 1, ROLL = 2, TP = 3, TW = 4, HY = 5, HP = 6, ALS = 7, ALA = 8, EL = 9, ARS = 10, ARA = 11, ER = 12, LLS = 13, KL = 14, LRS = 15, KR = 16, BX = 17, SQ = 18, NJ = 19;

interface Shared {
  torso: THREE.BufferGeometry; hips: THREE.BufferGeometry; head: THREE.BufferGeometry; upper: THREE.BufferGeometry; fore: THREE.BufferGeometry;
  hand: THREE.BufferGeometry; thigh: THREE.BufferGeometry; shin: THREE.BufferGeometry; shoe: THREE.BufferGeometry; eye: THREE.BufferGeometry;
  brow: THREE.BufferGeometry; smile: THREE.BufferGeometry; mouthO: THREE.BufferGeometry;
  tote: THREE.BufferGeometry; ring: THREE.BufferGeometry; plate: THREE.BufferGeometry;
  bat: THREE.BufferGeometry; blaster: THREE.BufferGeometry; ball: THREE.BufferGeometry;
  hair: THREE.BufferGeometry[];
  skin: THREE.Material[]; hairM: THREE.Material[]; ink: THREE.Material; white: THREE.Material; gadget: THREE.Material; ballM: THREE.Material;
}

function makeShared(): Shared {
  const std = (c: number, r = 0.6) => new THREE.MeshStandardMaterial({ color: c, roughness: r });
  // tote: open-topped bag, modelled once with vertex colours
  const tb = new Batch();
  tb.box(-0.26, 0, -0.27, -0.02, 0.03, 0.27, INK, { bottom: true });
  tb.box(-0.28, 0, -0.27, -0.26, 0.36, 0.27, INK, { bottom: true }); tb.box(-0.02, 0, -0.27, 0, 0.3, 0.27, INK, { bottom: true });
  tb.box(-0.28, 0, -0.29, 0, 0.36, -0.27, INK, { bottom: true }); tb.box(-0.28, 0, 0.27, 0, 0.36, 0.29, INK, { bottom: true });
  const bat = new Batch(), m = new THREE.Matrix4();
  bat.add(new THREE.CapsuleGeometry(0.075, 0.62, 4, 10), m.makeTranslation(0, 0.5, 0), 0x7fd13b);
  bat.add(new THREE.CylinderGeometry(0.035, 0.035, 0.26, 8), m.makeTranslation(0, 0.04, 0), 0x1d1f24);
  bat.add(new THREE.TorusGeometry(0.076, 0.012, 6, 14).rotateX(Math.PI / 2), m.makeTranslation(0, 0.55, 0), 0xffffff);
  const bl = new Batch();
  bl.box(-0.06, -0.05, -0.045, 0.34, 0.07, 0.045, 0xff6a13, { bottom: true });
  bl.box(0.34, -0.02, -0.03, 0.5, 0.04, 0.03, 0xffffff, { bottom: true });
  bl.box(-0.04, -0.2, -0.035, 0.05, -0.05, 0.035, 0x1d1f24, { bottom: true });
  bl.box(0.1, -0.16, -0.04, 0.2, -0.05, 0.04, 0xf5c400, { bottom: true });
  bl.box(-0.1, 0.07, -0.03, 0.1, 0.11, 0.03, 0x1d1f24, { bottom: true });
  const hair: THREE.BufferGeometry[] = [];
  { // 0 cap with brim
    const b = new Batch();
    b.add(new THREE.SphereGeometry(0.212, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), m.identity(), 0xffffff);
    b.add(new THREE.CylinderGeometry(0.15, 0.15, 0.025, 14, 1, false, -Math.PI / 2 - 0.9 + Math.PI / 2, 1.8).scale(1.35, 1, 1), m.makeTranslation(0.12, 0.05, 0), 0xcccccc);
    hair.push(b.geometry());
  }
  { const b = new Batch(); b.add(new THREE.SphereGeometry(0.22, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), new THREE.Matrix4().makeRotationZ(0.42), 0xffffff); hair.push(b.geometry()); }
  { const b = new Batch(); b.add(new THREE.SphereGeometry(0.212, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.45), m.identity(), 0xffffff);
    for (let i = 0; i < 5; i++) b.add(new THREE.ConeGeometry(0.06, 0.16, 6), new THREE.Matrix4().makeRotationZ(0.5 - i * 0.28).multiply(new THREE.Matrix4().makeTranslation(0, 0.25, 0)), 0xffffff);
    hair.push(b.geometry()); }
  { const b = new Batch(); b.add(new THREE.SphereGeometry(0.215, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), new THREE.Matrix4().makeRotationZ(0.3), 0xffffff);
    b.add(new THREE.SphereGeometry(0.1, 12, 8), m.makeTranslation(-0.06, 0.25, 0), 0xffffff); hair.push(b.geometry()); }
  { const b = new Batch(); b.add(new THREE.SphereGeometry(0.214, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), new THREE.Matrix4().makeRotationZ(0.35), 0xffffff);
    b.add(new THREE.CapsuleGeometry(0.055, 0.2, 3, 8), new THREE.Matrix4().makeTranslation(-0.24, -0.02, 0).multiply(new THREE.Matrix4().makeRotationZ(-0.5)), 0xffffff); hair.push(b.geometry()); }
  return {
    torso: new THREE.CapsuleGeometry(0.2, 0.26, 6, 14).scale(0.86, 1, 1.12).translate(0, 0.3, 0),
    hips: new THREE.CapsuleGeometry(0.18, 0.08, 4, 12).scale(0.88, 1, 1.1),
    head: new THREE.SphereGeometry(0.2, 20, 14),
    upper: new THREE.CapsuleGeometry(0.068, 0.2, 4, 8).translate(0, -0.13, 0),
    fore: new THREE.CapsuleGeometry(0.058, 0.18, 4, 8).translate(0, -0.12, 0),
    hand: new THREE.SphereGeometry(0.075, 10, 8),
    thigh: new THREE.CapsuleGeometry(0.09, 0.24, 4, 8).translate(0, -0.2, 0),
    shin: new THREE.CapsuleGeometry(0.075, 0.24, 4, 8).translate(0, -0.19, 0),
    shoe: new THREE.CapsuleGeometry(0.08, 0.14, 4, 8).rotateZ(Math.PI / 2).scale(1, 0.85, 1).translate(0.05, 0, 0),
    eye: new THREE.SphereGeometry(0.027, 10, 8).scale(0.6, 1.3, 1),
    brow: new THREE.BoxGeometry(0.016, 0.013, 0.062),
    // the grin is a half torus wrapped onto the face, facing +X
    smile: new THREE.TorusGeometry(0.046, 0.0085, 5, 12, Math.PI).rotateZ(Math.PI).rotateY(Math.PI / 2).translate(0, 0.02, 0),
    mouthO: new THREE.SphereGeometry(0.03, 10, 8).scale(0.5, 1.15, 0.9),
    tote: tb.geometry(), ring: new THREE.RingGeometry(0.4, 0.47, 32).rotateX(-Math.PI / 2), plate: new THREE.PlaneGeometry(0.3, 0.3),
    bat: bat.geometry(), blaster: bl.geometry(), ball: new THREE.SphereGeometry(0.15, 14, 10), hair,
    skin: SKIN.map(c => std(c, 0.62)), hairM: HAIR.map(c => std(c, 0.8)), ink: std(INK, 0.75), white: std(0xf4f2ec, 0.5),
    gadget: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), ballM: std(0xd5202c, 0.45),
  };
}

class Rig {
  root = new THREE.Group();
  body = new THREE.Group(); torso = new THREE.Group(); head = new THREE.Group();
  armL = new THREE.Group(); foreL = new THREE.Group(); armR = new THREE.Group(); foreR = new THREE.Group();
  legL = new THREE.Group(); shinL = new THREE.Group(); legR = new THREE.Group(); shinR = new THREE.Group();
  tote = new THREE.Group(); toteAnchor = new THREE.Group();
  ring: THREE.Mesh; tag: THREE.Sprite | null = null; bar: THREE.Group | null = null; barFill: THREE.Mesh | null = null;
  bat: THREE.Mesh; blaster: THREE.Mesh; ball: THREE.Mesh;
  jersey: THREE.MeshStandardMaterial;
  cur = new Float32Array(NJ); tgt = new Float32Array(NJ);
  phase = 0; anim = ''; animT = 9; recoil = 0; hurtT = 9; grabT = 9; grabArm = 0; landT = 9; cheer = 0;
  vis = 1; lastState = ''; blink = 0; idleSeed: number;
  eyeL!: THREE.Mesh; eyeR!: THREE.Mesh; browL!: THREE.Mesh; browR!: THREE.Mesh; mouth!: THREE.Mesh; mouthO!: THREE.Mesh;
  face = 0; // -1 dazed .. 0 neutral .. 1 effort
  mats: THREE.Material[] = [];

  constructor(id: number, sh: Shared, isMe: boolean) {
    this.idleSeed = id * 1.731;
    const col = contestantColor(id);
    const jersey = this.jersey = new THREE.MeshStandardMaterial({ color: col, roughness: 0.55 });
    const dark = new THREE.MeshStandardMaterial({ color: col.clone().multiplyScalar(0.42), roughness: 0.7 });
    this.mats.push(jersey, dark);
    const skin = sh.skin[(id * 7 + 2) % sh.skin.length];
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, x = 0, y = 0, z = 0) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m;
    };
    this.root.add(this.body);
    // hips and legs
    add(sh.hips, dark, this.body, 0, 0.9, 0);
    for (const side of [-1, 1]) {
      const leg = side < 0 ? this.legL : this.legR, shin = side < 0 ? this.shinL : this.shinR;
      leg.position.set(0, 0.86, side * 0.105); this.body.add(leg);
      add(sh.thigh, dark, leg);
      shin.position.set(0, -0.4, 0); leg.add(shin);
      add(sh.shin, skin, shin);
      add(sh.shoe, sh.white, shin, 0, -0.39, 0);
    }
    // torso
    this.torso.position.set(0, 0.9, 0); this.body.add(this.torso);
    add(sh.torso, jersey, this.torso);
    this.head.position.set(0.01, 0.74, 0); this.torso.add(this.head);
    add(sh.head, skin, this.head);
    this.eyeL = add(sh.eye, sh.ink, this.head, 0.18, -0.018, -0.076); this.eyeR = add(sh.eye, sh.ink, this.head, 0.18, -0.018, 0.076);
    this.eyeL.castShadow = this.eyeR.castShadow = false;
    // brows and mouth carry the expression: grin, gritted effort, shocked O
    this.browL = add(sh.brow, sh.ink, this.head, 0.186, 0.034, -0.078); this.browR = add(sh.brow, sh.ink, this.head, 0.186, 0.034, 0.078);
    this.mouth = add(sh.smile, sh.ink, this.head, 0.176, -0.098, 0); this.mouthO = add(sh.mouthO, sh.ink, this.head, 0.172, -0.1, 0);
    for (const m of [this.browL, this.browR, this.mouth, this.mouthO]) m.castShadow = false;
    this.mouthO.visible = false;
    const style = isMe ? 0 : (id * 3 + 1) % sh.hair.length;
    const hm = style === 0 ? jersey : sh.hairM[(id * 5 + 1) % sh.hairM.length];
    add(sh.hair[style], hm, this.head, 0, 0.012, 0);
    if (style !== 0) { const band = add(new THREE.TorusGeometry(0.203, 0.022, 6, 20).rotateX(Math.PI / 2), jersey, this.head, 0, 0.07, 0); band.castShadow = false; }
    for (const side of [-1, 1]) {
      const arm = side < 0 ? this.armL : this.armR, fore = side < 0 ? this.foreL : this.foreR;
      arm.position.set(0, 0.5, side * 0.255); this.torso.add(arm);
      add(sh.upper, jersey, arm);
      fore.position.set(0, -0.27, 0); arm.add(fore);
      add(sh.fore, skin, fore);
      add(sh.hand, skin, fore, 0, -0.27, 0);
    }
    // gadgets ride in the right hand
    this.bat = add(sh.bat, sh.gadget, this.foreR, 0.02, -0.27, 0); this.bat.rotation.z = -Math.PI / 2 - 0.2;
    this.blaster = add(sh.blaster, sh.gadget, this.foreR, 0.02, -0.3, 0); this.blaster.rotation.z = -Math.PI / 2;
    this.ball = add(sh.ball, sh.ballM, this.foreR, 0.05, -0.36, 0);
    this.bat.visible = this.blaster.visible = this.ball.visible = false;
    // tote on the back
    this.tote.position.set(-0.17, 0.08, 0); this.torso.add(this.tote);
    add(sh.tote, sh.ink, this.tote);
    const rim = add(new THREE.BoxGeometry(0.31, 0.035, 0.6), jersey, this.tote, -0.14, 0.36, 0); rim.castShadow = false;
    const plate = add(sh.plate, new THREE.MeshStandardMaterial({ map: numberTex(id + 1, CONTESTANTS[id % 16].hue, CONTESTANTS[id % 16].sat, CONTESTANTS[id % 16].lit), roughness: 0.6 }), this.tote, -0.285, 0.17, 0);
    plate.rotation.y = -Math.PI / 2; plate.castShadow = false;
    this.toteAnchor.position.set(-0.02, 0.03, 0); this.tote.add(this.toteAnchor);
    // ground ring
    const ringM = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: isMe ? 0.95 : 0.7, depthWrite: false, toneMapped: false });
    this.mats.push(ringM);
    this.ring = new THREE.Mesh(sh.ring, ringM); this.ring.position.y = 0.03; this.ring.renderOrder = 4;
    if (isMe) this.ring.scale.setScalar(1.12);
    this.root.add(this.ring);
    if (!isMe) {
      const tm = new THREE.SpriteMaterial({ map: nameTagTex(CONTESTANTS[id % 16].name, contestantCss(id)), transparent: true, depthWrite: false });
      this.mats.push(tm);
      this.tag = new THREE.Sprite(tm); this.tag.scale.set(1.28, 0.32, 1); this.tag.position.y = 2.2; this.tag.renderOrder = 6;
      this.root.add(this.tag);
      // composure bar under the tag, shown once they have taken a hit
      this.bar = new THREE.Group(); this.bar.position.y = 2.0;
      const bg = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.07), new THREE.MeshBasicMaterial({ color: 0x0c0d10, depthWrite: false }));
      const fill = this.barFill = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.04).translate(0.33, 0, 0), new THREE.MeshBasicMaterial({ color: 0xffffff, depthWrite: false, toneMapped: false }));
      fill.position.set(-0.33, 0, 0.001); bg.renderOrder = 6; fill.renderOrder = 7;
      this.bar.add(bg, fill); this.root.add(this.bar);
    }
    this.cur[BY] = 0; this.tgt.fill(0);
  }

  apply() {
    const j = this.cur;
    this.body.position.set(j[BX], j[BY], 0);
    this.body.rotation.set(j[ROLL], 0, -j[LEAN]);
    const sq = j[SQ];
    this.body.scale.set(1 + sq * 0.5, 1 - sq, 1 + sq * 0.5);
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

const CART_CAP = 96;

export class ActorsGfx {
  group = new THREE.Group();
  sh = makeShared();
  rigs: Rig[] = [];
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
      this.cartMat.push(new THREE.Matrix4()); this.sway.push(0); this.cartTilt.push({ roll: 0, pitch: 0, bounce: 0, bv: 0 }); this.cartOwner.push(-99);
    }
    this.cartChrome.count = this.cartPlastic.count = Math.min(n, CART_CAP);
  }
  private cartMat: THREE.Matrix4[] = []; private sway: number[] = []; private cartTilt: { roll: number; pitch: number; bounce: number; bv: number }[] = [];
  private flags: THREE.Mesh[] = []; private trims: THREE.Mesh[] = []; private cartOwner: number[] = [];
  private rides: THREE.Group[] = [];
  private blob: THREE.InstancedMesh;
  private me: number;
  private settings: Settings;
  private disposables: { dispose(): void }[] = [];

  constructor(w: World, me: number, settings: Settings, profile: Profile) {
    this.me = me; this.settings = settings;
    for (const s of w.shoppers) { const r = new Rig(s.id, this.sh, s.id === me); this.rigs.push(r); this.group.add(r.root); }

    // ----- carts: two instanced meshes (chrome wire, plastic) + per-cart owner trim and flag -----
    const chrome = new Batch(), plastic = new Batch(), trim = new Batch(), flag = new Batch();
    const wire = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => chrome.box(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1), 0xffffff, { bottom: true, shade: 1 });
    const t = 0.012, X0 = -0.44, X1 = 0.48, Y0 = 0.42, Y1 = 0.94, ZR = 0.28, ZF = 0.235;
    const zAt = (x: number) => ZR + (ZF - ZR) * ((x - X0) / (X1 - X0));
    for (const y of [Y0, Y0 + 0.17, Y0 + 0.34, Y1]) {
      const tt = y === Y1 ? 0.02 : t;
      for (const side of [-1, 1]) { const n = 6; for (let i = 0; i < n; i++) { const xa = X0 + (X1 - X0) * i / n, xb = X0 + (X1 - X0) * (i + 1) / n; const z = side * (zAt(xa) + zAt(xb)) / 2; wire(xa, y - tt / 2, z - tt / 2, xb, y + tt / 2, z + tt / 2); } }
      wire(X0 - tt / 2, y - tt / 2, -ZR, X0 + tt / 2, y + tt / 2, ZR); wire(X1 - tt / 2, y - tt / 2, -ZF, X1 + tt / 2, y + tt / 2, ZF);
    }
    for (let x = X0; x <= X1 + 0.001; x += (X1 - X0) / 11) for (const side of [-1, 1]) wire(x - t / 2, Y0, side * zAt(x) - t / 2, x + t / 2, Y1, side * zAt(x) + t / 2);
    for (let i = 0; i <= 6; i++) { const zr = -ZR + (2 * ZR * i) / 6, zf = -ZF + (2 * ZF * i) / 6; wire(X0 - t / 2, Y0, zr - t / 2, X0 + t / 2, Y1, zr + t / 2); wire(X1 - t / 2, Y0, zf - t / 2, X1 + t / 2, Y1, zf + t / 2); }
    for (let i = 0; i <= 5; i++) { const z = -0.22 + 0.44 * i / 5; wire(X0, Y0 - t / 2, z - t / 2, X1, Y0 + t / 2, z + t / 2); }
    for (let i = 0; i <= 9; i++) { const x = X0 + (X1 - X0) * i / 9; wire(x - t / 2, Y0 - t / 2, -zAt(x), x + t / 2, Y0 + t / 2, zAt(x)); }
    // frame
    for (const side of [-1, 1]) {
      wire(-0.5, 0.15, side * 0.27 - 0.016, 0.46, 0.185, side * 0.27 + 0.016);
      wire(-0.5, 0.15, side * 0.27 - 0.016, -0.468, 1.04, side * 0.27 + 0.016);
      wire(0.2, 0.17, side * 0.25 - 0.012, 0.224, Y0, side * 0.25 + 0.012);
      wire(-0.62, 1.0, side * 0.27 - 0.016, -0.468, 1.032, side * 0.27 + 0.016);
    }
    wire(-0.5, 0.15, -0.27, -0.468, 0.185, 0.27); wire(0.43, 0.15, -0.27, 0.46, 0.185, 0.27);
    // plastic: wheels, lower tray, child-seat flap
    const m = new THREE.Matrix4();
    for (const [x, z] of [[-0.42, -0.25], [-0.42, 0.25], [0.4, -0.22], [0.4, 0.22]]) {
      plastic.add(new THREE.CylinderGeometry(0.07, 0.07, 0.045, 14).rotateX(Math.PI / 2), m.makeTranslation(x, 0.07, z), 0x17181b);
      plastic.add(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 8).rotateX(Math.PI / 2), m.makeTranslation(x, 0.07, z), 0x9aa0a8);
      plastic.box(x - 0.012, 0.07, z - 0.03, x + 0.012, 0.16, z + 0.03, 0x70757d, { bottom: true });
    }
    plastic.box(-0.44, 0.2, -0.24, 0.42, 0.215, 0.24, 0x2a2c31, { bottom: true });
    plastic.box(X0 + 0.01, Y1 - 0.2, -0.2, X0 + 0.03, Y1 - 0.02, 0.2, 0xd5202c, { bottom: true });
    plastic.box(X1 - 0.01, Y0 + 0.02, -ZF, X1 + 0.02, Y0 + 0.16, ZF, 0x2a2c31, { bottom: true });
    // owner trim: handle grip, rear plate, corner bumpers
    trim.add(new THREE.CylinderGeometry(0.028, 0.028, 0.5, 10).rotateX(Math.PI / 2), m.makeTranslation(-0.62, 1.016, 0), 0xffffff);
    trim.box(X0 - 0.02, Y0 + 0.2, -0.17, X0 - 0.005, Y0 + 0.36, 0.17, 0xffffff, { bottom: true });
    for (const side of [-1, 1]) { trim.box(X1 - 0.02, Y1 - 0.04, side * ZF - 0.03, X1 + 0.04, Y1 + 0.02, side * ZF + 0.03, 0xffffff, { bottom: true }); trim.box(X0 - 0.04, Y1 - 0.04, side * ZR - 0.03, X0 + 0.02, Y1 + 0.02, side * ZR + 0.03, 0xffffff, { bottom: true }); }
    // flag: pole + pennant
    flag.box(X0 - 0.012, Y1, ZR - 0.012, X0 + 0.012, 2.02, ZR + 0.012, 0xdddddd, { bottom: true });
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
    w.rides.forEach((r, i) => {
      const b = new Batch();
      b.box(-0.62, 0.16, -0.36, 0.66, 0.42, 0.36, rideCol[i % 4], { bottom: true });
      b.box(0.2, 0.42, -0.33, 0.62, 0.56, 0.33, rideCol[i % 4]);
      b.box(-0.62, 0.42, -0.36, -0.5, 0.74, 0.36, rideCol[i % 4]);
      b.box(-0.5, 0.42, -0.3, 0.18, 0.46, 0.3, 0x1d1f24);
      b.box(0.64, 0.22, -0.3, 0.7, 0.34, 0.3, 0xe9e6de);
      b.box(-0.7, 0.24, -0.34, -0.62, 0.34, 0.34, 0x1d1f24);
      for (const [x, z] of [[-0.4, -0.4], [-0.4, 0.4], [0.42, -0.4], [0.42, 0.4]]) {
        b.add(new THREE.CylinderGeometry(0.18, 0.18, 0.14, 16).rotateX(Math.PI / 2), m.makeTranslation(x, 0.18, z), 0x17181b);
        b.add(new THREE.CylinderGeometry(0.08, 0.08, 0.15, 10).rotateX(Math.PI / 2), m.makeTranslation(x, 0.18, z), 0xf5c400);
      }
      b.add(new THREE.TorusGeometry(0.13, 0.025, 6, 14).rotateY(Math.PI / 2), new THREE.Matrix4().makeTranslation(0.16, 0.74, 0).multiply(new THREE.Matrix4().makeRotationZ(-0.5)), 0x1d1f24);
      b.box(0.17, 0.5, -0.02, 0.21, 0.74, 0.02, 0x1d1f24);
      for (const side of [-1, 1]) b.add(new THREE.SphereGeometry(0.06, 10, 8), m.makeTranslation(0.68, 0.36, side * 0.24), 0xfff6c8);
      const mesh = b.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.05 }));
      mesh.matrixAutoUpdate = true;
      const g = new THREE.Group(); g.add(mesh);
      this.rides.push(g); this.group.add(g);
      void r;
    });

    // soft contact shadows under everything that moves (works on every quality tier)
    const blobTex = softBlob();
    this.blob = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, opacity: 0.42, depthWrite: false, color: 0x000000 }), w.shoppers.length + CART_CAP + w.rides.length);
    this.blob.frustumCulled = false; this.blob.renderOrder = 3; this.blob.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.blob);
    this.disposables.push(blobTex);
  }

  toteMatrix(id: number) { return this.rigs[id].toteAnchor.matrixWorld; }
  cartMatrix(id: number) { return this.cartMat[id]; }
  cartSway(id: number) { return this.sway[id]; }
  headPos(id: number, out: THREE.Vector3) { return out.setFromMatrixPosition(this.rigs[id].head.matrixWorld); }

  event(ev: SimEvent, w: World, me: number) {
    const r = ev.a !== undefined && ev.a >= 0 ? this.rigs[ev.a] : null;
    switch (ev.type) {
      case 'shove': if (r) { r.anim = 'shove'; r.animT = 0; } break;
      case 'swing': if (r) { r.anim = ev.k === 'bat' ? 'bat' : 'throw'; r.animT = 0; } break;
      case 'dart': if (r) r.recoil = 1; break;
      case 'grab': case 'pickup': case 'binTake': case 'snatch': if (r) { r.grabT = 0; r.grabArm ^= 1; } break;
      case 'load': case 'binLoad': if (r) { r.grabT = 0; r.grabArm ^= 1; } break;
      case 'hurt': { const v = ev.b !== undefined && ev.b >= 0 ? this.rigs[ev.b] : null; if (v) v.hurtT = 0; break; }
      case 'land': if (r) r.landT = 0; break;
      case 'impact': { const v = ev.b !== undefined && ev.b >= 0 ? this.rigs[ev.b] : null; if (v) v.hurtT = 0; break; }
      case 'cartLand': if (ev.a !== undefined && this.cartTilt[ev.a]) this.cartTilt[ev.a].bv = -3.5; break;
      case 'cartCrash': if (ev.a !== undefined && ev.a >= 0 && this.cartTilt[ev.a]) this.cartTilt[ev.a].bv = -Math.min(3, (ev.n ?? 2) * 0.5); break;
    }
    void me;
  }

  private pose(s: Shopper, r: Rig, w: World, time: number, dt: number) {
    const t = r.tgt; t.fill(0);
    const speed = s.speed;
    const ended = w.ms.phase === 'ended';
    const armedKind = s.gadget && !s.hands ? s.gadget.kind : '';
    r.bat.visible = armedKind === 'bat'; r.blaster.visible = armedKind === 'blaster'; r.ball.visible = armedKind === 'balls';
    let rate = 20;

    // locomotion
    const moving = clamp(speed / 5, 0, 1.25);
    const stride = 2.1 + 0.12 * speed;
    r.phase += (speed * Math.PI * 2 / stride) * dt;
    const ph = r.phase, sn = Math.sin(ph), cs = Math.cos(ph);
    const A = 0.82 * Math.min(1.15, moving);
    t[LLS] = A * sn; t[LRS] = -A * sn;
    t[KL] = 1.45 * Math.min(1, moving) * Math.max(0, cs * 0.9 + 0.1) + 0.06; t[KR] = 1.45 * Math.min(1, moving) * Math.max(0, -cs * 0.9 + 0.1) + 0.06;
    t[BY] = -Math.cos(ph * 2) * 0.035 * Math.min(1, moving);
    t[LEAN] = 0.05 + 0.2 * Math.min(1.3, moving);
    t[TW] = 0.16 * sn * Math.min(1, moving);
    t[ALS] = -0.75 * A * sn; t[ARS] = 0.75 * A * sn;
    t[EL] = 0.25 + 1.0 * Math.min(1, moving); t[ER] = t[EL];
    t[ALA] = 0.1; t[ARA] = 0.1;
    // idle breathing and glances
    const idle = 1 - Math.min(1, moving);
    t[TP] += Math.sin(time * 1.7 + r.idleSeed) * 0.02 * idle;
    t[ALA] += 0.06 * idle; t[ARA] += 0.06 * idle;
    // head follows the aim
    const rel = wrapAngle(s.aimYaw - s.yaw);
    t[HY] = -clamp(rel, -1.1, 1.1) * 0.8;
    t[HP] = -0.05;

    if (armedKind === 'blaster') {
      const up = s.aiming || s.fireCd > 0 || s.cmd.attack ? 1 : 0.35;
      t[ARS] = 0.55 + 0.95 * up + r.recoil * 0.25; t[ER] = 1.2 - 1.05 * up; t[ARA] = -0.12;
      t[ALS] = 0.5 + 0.7 * up; t[EL] = 1.3 - 0.6 * up; t[ALA] = -0.5 * up;
      if (up === 1) { t[TW] *= 0.3; t[LEAN] *= 0.6; }
    } else if (armedKind === 'bat') { t[ARS] = 0.5 + t[ARS] * 0.3; t[ER] = 1.25; t[ARA] = 0.05; }
    else if (armedKind === 'balls') { t[ARS] = 0.25 + t[ARS] * 0.4; t[ER] = 1.0; }

    if (s.state === 'cart') {
      // both hands on the handle, weight into the push
      t[ALS] = t[ARS] = 0.62; t[EL] = t[ER] = 0.82; t[ALA] = t[ARA] = -0.02;
      t[LEAN] = 0.16 + 0.26 * clamp(speed / 9, 0, 1.2); t[TW] *= 0.3;
      const c = w.carts[s.cartId];
      if (c) t[ROLL] = clamp(c.yawRate * speed * 0.02, -0.25, 0.25);
    } else if (s.state === 'ride') {
      t[BY] = -0.42; t[BX] = -0.12; t[LLS] = t[LRS] = 1.35; t[KL] = t[KR] = 1.2; t[ALS] = t[ARS] = 1.0; t[EL] = t[ER] = 0.5; t[LEAN] = -0.05; t[TW] = 0;
    }

    if (s.brace) {
      t[BY] = -0.2; t[LLS] = 0.75; t[LRS] = 0.5; t[KL] = 1.35; t[KR] = 1.25; t[LEAN] = 0.34;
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
      } else if (k === 'build' || k === 'dismantle') {
        const h = Math.sin(time * 15);
        t[BY] = -0.24; t[LLS] = 0.9; t[KL] = 1.6; t[LRS] = -0.2; t[KR] = 1.3; t[LEAN] = 0.42;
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

    if (s.dodgeT > 0) { t[LEAN] = 0.95; t[BY] = -0.28; t[LLS] = 1.1; t[LRS] = 0.9; t[KL] = t[KR] = 1.7; t[ALS] = t[ARS] = -0.9; t[SQ] = -0.12; rate = 55; }
    if (s.vaultT > 0) { t[LEAN] = 0.55; t[LLS] = 1.3; t[LRS] = 1.0; t[KL] = t[KR] = 1.7; t[ALS] = t[ARS] = 1.05; t[EL] = t[ER] = 0.3; rate = 34; }
    else if (s.state === 'foot' && s.vz < -1.5) { t[ALS] = t[ARS] = 2.4; t[ALA] = t[ARA] = 0.5; t[KL] = t[KR] = 0.5; }
    if (s.stun > 0 && s.state !== 'ko') {
      t[ROLL] += Math.sin(time * 11) * 0.16; t[TP] += 0.2; t[HP] = 0.35; t[HY] = Math.sin(time * 7) * 0.5;
      t[ALA] = t[ARA] = 0.5; t[ALS] = Math.sin(time * 9) * 0.3; t[ARS] = -Math.sin(time * 9) * 0.3;
    }
    if (r.hurtT < 0.22) { t[SQ] = 0.16 * (1 - r.hurtT / 0.22); t[LEAN] -= 0.3; rate = 50; }
    if (r.landT < 0.18) { t[SQ] = 0.14 * (1 - r.landT / 0.18); t[BY] -= 0.1; }

    if (s.state === 'ko' || s.state === 'out') {
      t.fill(0);
      t[LEAN] = -Math.PI / 2 + 0.06; t[BY] = 0.16; t[BX] = -0.2;
      t[ALA] = t[ARA] = 1.2; t[ALS] = 0.2; t[ARS] = -0.2; t[EL] = t[ER] = 0.4;
      t[LLS] = 0.5 + Math.sin(time * 6) * 0.15; t[LRS] = 0.3 - Math.sin(time * 6) * 0.15; t[KL] = 0.7; t[KR] = 0.5; t[HP] = -0.3;
      rate = 12;
    } else if (ended && s.state !== 'ride') {
      const win = w.ms.winners.includes(s.id);
      if (win) {
        const hop = Math.abs(Math.sin(time * 6.5 + r.idleSeed));
        t[BY] = hop * 0.28; t[ALS] = t[ARS] = 2.9; t[ALA] = t[ARA] = 0.35; t[EL] = t[ER] = 0.2 + 0.3 * hop; t[KL] = t[KR] = 0.6 * (1 - hop); t[HP] = -0.25; t[LEAN] = -0.05;
      } else if (s.place > 0 && s.place <= 3) {
        const cl = Math.sin(time * 14);
        t[ALS] = t[ARS] = 1.25; t[ALA] = t[ARA] = -0.5 - 0.12 * cl; t[EL] = t[ER] = 1.1; t[LEAN] = 0.05;
      } else { t[TP] = 0.35; t[HP] = 0.45; t[ALA] = t[ARA] = 0.05; t[EL] = t[ER] = 0.1; t[LEAN] = 0.08; }
    }
    const k = 1 - Math.exp(-rate * dt);
    const c = r.cur;
    for (let i = 0; i < NJ; i++) c[i] += (t[i] - c[i]) * k;
  }

  update(w: World, rs: Interp, time: number, dt: number, cam: THREE.Camera, me: number, watch: number) {
    let bi = 0;
    const blob = this.blob;
    const blobAt = (x: number, y: number, z: number, sx: number, sz: number, yaw: number) => {
      if (bi >= blob.instanceMatrix.count) return;
      _e.set(0, -yaw, 0); _q.setFromEuler(_e); _p.set(x, z + 0.025, y); _s.set(sx, 1, sz); _m.compose(_p, _q, _s); blob.setMatrixAt(bi++, _m);
    };
    // ----- shoppers -----
    for (const s of w.shoppers) {
      const r = this.rigs[s.id], p = rs.shoppers[s.id];
      if (s.state !== r.lastState) { if (s.state === 'ko' || s.state === 'out') r.vis = 1; r.lastState = s.state; }
      // eliminated shoppers leave the floor after a beat
      let scale = 1;
      if (s.state === 'out') { const gone = (w.tick - s.outAt) / 60; scale = w.mode === 'lss' && s.outAt >= 0 ? clamp(1 - (gone - 2.2) / 0.4, 0, 1) : 1; }
      r.root.visible = scale > 0.01;
      if (!r.root.visible) { blobAt(0, 0, -50, 0.01, 0.01, 0); continue; }
      // level of detail: a shopper two departments away is a blob shadow and nothing else
      const camD = Math.hypot(cam.position.x - p.x, cam.position.z - p.y);
      r.body.visible = camD < 48 || s.id === watch;
      const faceOn = camD < 15;
      r.eyeL.visible = r.eyeR.visible = r.browL.visible = r.browR.visible = faceOn;
      r.root.position.set(p.x, p.z, p.y);
      r.root.rotation.y = -p.yaw;
      r.root.scale.setScalar(scale);
      this.pose(s, r, w, time, dt);
      r.apply();
      // face: blink, flinch, dazed, effort
      {
        if (!faceOn) { r.mouth.visible = r.mouthO.visible = false; }
        const dazed = s.state === 'ko' || s.stun > 0, flinch = r.hurtT < 0.45;
        const effort = !!s.act || s.speed > 6.2;
        r.blink -= dt; if (r.blink < -0.11) r.blink = 1.6 + ((s.id * 37 + Math.floor(time * 3)) % 23) * 0.13;
        const lid = dazed ? 0.16 : flinch ? 0.3 : r.blink < 0 ? 0.12 : 1;
        r.eyeL.scale.set(1, lid, dazed || flinch ? 1.5 : 1); r.eyeR.scale.copy(r.eyeL.scale);
        const shock = flinch || dazed;
        r.mouthO.visible = shock && faceOn; r.mouth.visible = !shock && faceOn;
        if (shock) r.mouthO.scale.setScalar(dazed ? 0.8 + 0.12 * Math.sin(time * 5 + s.id) : 1.15);
        // brows: angry-determined when working or fighting, raised when hit
        const tb = shock ? -0.5 : effort || s.gadget ? 0.42 : 0.08;
        r.face += (tb - r.face) * Math.min(1, dt * 12);
        r.browL.rotation.x = -r.face; r.browR.rotation.x = r.face;
        r.browL.position.y = r.browR.position.y = 0.034 + (shock ? 0.014 : 0) - Math.max(0, r.face) * 0.008;
        r.mouth.scale.set(1, effort ? 0.45 : 1, effort ? 0.8 : 1);
      }
      // respawn protection blinks
      const prot = s.protect > 0 && s.state !== 'ko';
      r.body.visible = (camD < 48 || s.id === watch) && (!prot || this.settings.reduceMotion || Math.sin(time * 26) > -0.3);
      const ringM = r.ring.material as THREE.MeshBasicMaterial;
      r.ring.visible = s.state !== 'ride';
      r.ring.scale.setScalar((s.id === me ? 1.12 : 1) * (prot ? 1.25 + 0.1 * Math.sin(time * 10) : 1));
      ringM.opacity = s.state === 'ko' ? 0.25 : s.id === me ? 0.95 : 0.7;
      if (r.tag) {
        const d = cam.position.distanceTo(r.root.position);
        const show = d < 26 && s.state !== 'out';
        r.tag.visible = show;
        { const k = clamp(d / 7.5, 0.42, 1.5); r.tag.scale.set(1.28 * k, 0.32 * k, 1); }
        const hurtShow = show && s.comp < T.composure - 0.5 && s.state !== 'ko' && d < 18;
        r.bar!.visible = hurtShow;
        if (hurtShow) {
          r.bar!.quaternion.copy(cam.quaternion); // root yaw is undone below by parenting order: bar is a root child
          r.bar!.quaternion.premultiply(_q.setFromAxisAngle(_p.set(0, 1, 0), p.yaw));
          const f = clamp(s.comp / T.composure, 0, 1);
          r.barFill!.scale.x = Math.max(0.001, f);
          (r.barFill!.material as THREE.MeshBasicMaterial).color.setRGB(1, f > 0.35 ? 1 : 0.18, f > 0.35 ? 1 : 0.15);
        }
        r.tag.position.y = (s.state === 'ko' ? 1.0 : 2.2) + (hurtShow ? 0.08 : 0);
      }
      blobAt(p.x, p.y, w.groundAt(s.x, s.y, s.z, false), s.state === 'ko' ? 1.5 : 0.95, 0.95, p.yaw);
      r.root.updateMatrixWorld(true);
    }
    // ----- carts -----
    this.fitCarts(w.carts.length);
    for (const c of w.carts) {
      const p = rs.carts[c.id], tl = this.cartTilt[c.id];
      const latG = clamp(c.yawRate * c.speed * 0.016, -0.2, 0.2);
      tl.roll += (latG + (c.skid > 0.3 ? Math.sin(time * 40) * 0.03 * c.skid : 0) - tl.roll) * Math.min(1, dt * 10);
      // suspension bounce
      tl.bv += (-tl.bounce * 260 - tl.bv * 14) * dt; tl.bounce += tl.bv * dt;
      const rattle = c.rattle * 0.012 * Math.sin(time * 61 + c.id);
      _e.set(tl.roll + rattle, -p.yaw, tl.bounce * 0.4 + (c.air ? -0.12 : 0), 'YXZ'); _q.setFromEuler(_e);
      _p.set(p.x, p.z + Math.max(-0.05, tl.bounce * 0.08), p.y); _s.set(1, 1, 1);
      const cm = this.cartMat[c.id]; cm.compose(_p, _q, _s);
      if (c.id < CART_CAP) { this.cartChrome.setMatrixAt(c.id, cm); this.cartPlastic.setMatrixAt(c.id, cm); }
      this.trims[c.id].matrix.copy(cm); this.flags[c.id].matrix.copy(cm);
      this.trims[c.id].matrixWorldNeedsUpdate = true; this.flags[c.id].matrixWorldNeedsUpdate = true;
      this.sway[c.id] += (clamp(-c.yawRate * c.speed * 0.012, -0.12, 0.12) + rattle * 2 - this.sway[c.id]) * Math.min(1, dt * 8);
      if (this.cartOwner[c.id] !== c.owner) {
        this.cartOwner[c.id] = c.owner;
        const col = c.owner >= 0 ? contestantColor(c.owner) : _c.set(0x8c9199);
        const tm = this.trims[c.id].material as THREE.MeshStandardMaterial, fm = this.flags[c.id].material as THREE.MeshStandardMaterial;
        tm.color.copy(col);
        if (c.owner === me) { fm.map = this.flags[c.id].userData.decal; fm.color.set(0xffffff); } else { fm.map = c.owner >= 0 ? this.numberFlag(c.owner) : null; fm.color.copy(col); }
        fm.needsUpdate = true;
      }
      blobAt(p.x, p.y, w.groundAt(c.x, c.y, c.z, true), 1.5, 1.05, p.yaw);
    }
    this.cartChrome.instanceMatrix.needsUpdate = true; this.cartPlastic.instanceMatrix.needsUpdate = true;
    // ----- rides -----
    for (const rd of w.rides) {
      const g = this.rides[rd.id], p = rs.rides[rd.id];
      g.position.set(p.x, p.z, p.y); g.rotation.y = -p.yaw;
      blobAt(p.x, p.y, 0, 1.9, 1.3, p.yaw);
    }
    blob.count = bi; blob.instanceMatrix.needsUpdate = true;
    void watch;
  }

  dispose() {
    for (const r of this.rigs) for (const m of r.mats) m.dispose();
    for (const d of this.disposables) d.dispose();
    this.cartChrome.dispose(); this.cartPlastic.dispose(); this.blob.dispose();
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
