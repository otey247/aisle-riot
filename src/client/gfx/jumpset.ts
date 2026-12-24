// The set for the Big Jump: a ramp the size of a van, lead-in lights down the run-up, a tape measure painted across the
// Demo Court, a row of bop bags with nothing going on behind the eyes, and a flag in the jump to beat.
import * as THREE from 'three';
import type { World } from '../../sim/world';
import type { BigJump, Segment } from '../../sim/state';
import { SHOW_RAMP, T } from '../../sim/defs';
import { FOOT, JUMP_DIR, LIP, RUN, course } from '../../sim/bigjump';
import { clamp } from '../../sim/util';
import { Batch } from './batch';
import { DISPLAY_FONT, contestantColor } from './textures';

const L = SHOW_RAMP.d, W = SHOW_RAMP.w, H = SHOW_RAMP.top, SLANT = Math.atan2(H, L), DECK = Math.hypot(L, H);
const UP = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _a = new THREE.Vector3(), _c = new THREE.Color();
const yawOf = (dir: number) => -Math.atan2(JUMP_DIR[dir][1], JUMP_DIR[dir][0]);
const YELLOW = 0xf5c400, INK = 0x0b0c0f, RED = 0xd5202c, CREAM = 0xf4f1e6;

function canvas(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
/** the running surface, foot at the bottom: chevrons all the way up and the one word of advice anybody needs */
const deckTex = () => canvas(768, 1088, g => {
  g.fillStyle = '#101216'; g.fillRect(0, 0, 768, 1088);
  for (let i = 0; i < 6; i++) {
    const y = 1010 - i * 176;
    g.fillStyle = i < 2 ? '#f4f1e6' : i < 4 ? '#f5c400' : '#ff5a1f';
    g.beginPath(); g.moveTo(70, y); g.lineTo(384, y - 150); g.lineTo(698, y); g.lineTo(698, y - 66); g.lineTo(384, y - 216); g.lineTo(70, y - 66); g.closePath(); g.fill();
  }
  g.fillStyle = '#101216'; g.fillRect(120, 430, 528, 236);
  g.fillStyle = '#ffffff'; g.font = `212px ${DISPLAY_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('KICK!', 384, 560);
  for (let i = 0; i < 12; i++) { g.fillStyle = i & 1 ? '#0b0c0f' : '#ffffff'; g.fillRect(i * 64, 0, 64, 30); g.fillStyle = i & 1 ? '#ffffff' : '#0b0c0f'; g.fillRect(i * 64, 30, 64, 30); }
});
/** what the court sees: the back of it */
const boardTex = () => canvas(1024, 448, g => {
  g.fillStyle = '#d5202c'; g.fillRect(0, 0, 1024, 448);
  g.save(); g.beginPath(); g.rect(0, 0, 1024, 448); g.clip(); g.fillStyle = '#b8141f'; for (let i = -6; i < 16; i += 2) { g.beginPath(); g.moveTo(i * 80, 448); g.lineTo(i * 80 + 80, 448); g.lineTo(i * 80 + 340, 0); g.lineTo(i * 80 + 260, 0); g.closePath(); g.fill(); } g.restore();
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `96px ${DISPLAY_FONT}`; g.fillStyle = '#ffffff'; g.fillText('THE', 512, 74);
  g.font = `262px ${DISPLAY_FONT}`; g.fillStyle = '#0b0c0f'; g.fillText('BIG JUMP', 520, 276); g.fillStyle = '#f5c400'; g.fillText('BIG JUMP', 512, 266);
});
const LANE = 22, LANE_W = 4.6;
/** the tape measure: a line every metre, a number every five, read by somebody flying over it */
const laneTex = () => canvas(448, 2144, g => {
  const m = 2144 / LANE;
  g.clearRect(0, 0, 448, 2144);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (let i = 1; i < LANE; i++) {
    const y = 2144 - i * m, five = i % 5 === 0;
    g.fillStyle = five ? '#f5c400' : 'rgba(255,255,255,.72)';
    if (five) g.fillRect(0, y - 7, 448, 14); else { g.fillRect(0, y - 3, 54, 6); g.fillRect(394, y - 3, 54, 6); }
    if (five) { g.font = `190px ${DISPLAY_FONT}`; g.fillStyle = '#ffffff'; g.fillText(String(i), 224, y - 118); }
  }
});

let shared: { frame: THREE.Material; deck: THREE.Material; board: THREE.Material; bulbs: THREE.MeshBasicMaterial[] } | null = null;
function mats() {
  return shared ??= {
    frame: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.05 }),
    deck: new THREE.MeshStandardMaterial({ map: deckTex(), roughness: 0.6, emissive: 0xffffff, emissiveMap: null, emissiveIntensity: 0 }),
    board: new THREE.MeshStandardMaterial({ map: boardTex(), roughness: 0.5 }),
    bulbs: [0, 1].map(() => new THREE.MeshBasicMaterial({ color: 0xffd98a })),
  };
}
/** The ramp itself, centred on the piece, pointing along +x until it is turned. (Materials are shared: free the geometry only.) */
export function buildShowRamp(dir: number): THREE.Group {
  const M = mats(), b = new Batch(), g = new THREE.Group(), x0 = -L / 2, x1 = L / 2, hw = W / 2;
  const wedge = (h: number, z0: number, z1: number, c: THREE.ColorRepresentation, a = x0, lift = 0) => {
    const sh = new THREE.Shape(); sh.moveTo(a, 0); sh.lineTo(x1, 0); sh.lineTo(x1, h + lift); sh.lineTo(a, lift); sh.closePath();
    const e = new THREE.ExtrudeGeometry(sh, { depth: z1 - z0, bevelEnabled: false }).translate(0, 0, z0); b.add(e, new THREE.Matrix4(), c); e.dispose();
  };
  wedge(H - 0.02, -hw + 0.1, hw - 0.1, 0x1c1e24);
  for (const s of [-1, 1]) {
    // side skirts: a yellow cheek with a run of ink stripes climbing it
    const z0 = s < 0 ? -hw : hw - 0.1, z1 = z0 + 0.1;
    wedge(H, z0, z1, YELLOW, x0, 0.1);
    for (let i = 0; i < 6; i++) {
      const u = 0.5 + i * 0.62, yTop = (u + 0.3) * (H / L), z = s * (hw + 0.004);
      const p = [[x0 + u, 0.02], [x0 + u + 0.3, 0.02], [x0 + u + 0.3 + yTop * 0.5, yTop], [x0 + u + yTop * 0.5, yTop - 0.06]].map(q => [Math.min(x1 - 0.02, q[0]), q[1]]);
      const o = new THREE.BufferGeometry(), ix = s > 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      o.setAttribute('position', new THREE.Float32BufferAttribute(ix.flatMap(k => [p[k][0], p[k][1], z]), 3)); o.computeVertexNormals(); b.add(o, new THREE.Matrix4(), INK); o.dispose();
    }
    // a padded rail up each edge
    const r = new THREE.CapsuleGeometry(0.075, DECK - 0.05, 4, 12).rotateZ(-Math.PI / 2).rotateZ(SLANT).translate(0, H / 2 + 0.14, s * (hw - 0.05)); b.add(r, new THREE.Matrix4(), RED); r.dispose();
    // a mast on each corner of the lip, a ball on top, a pennant pointing the way
    const mast = new THREE.CylinderGeometry(0.035, 0.045, 1.5, 8).translate(x1 - 0.06, H + 0.75, s * (hw - 0.05)); b.add(mast, new THREE.Matrix4(), CREAM); mast.dispose();
    const ball = new THREE.SphereGeometry(0.1, 12, 8).translate(x1 - 0.06, H + 1.56, s * (hw - 0.05)); b.add(ball, new THREE.Matrix4(), RED); ball.dispose();
    for (let i = 0; i < 2; i++) {
      const fy = H + 1.44 - i * 0.42, fx = x1 - 0.08, z = s * (hw - 0.05), f = new THREE.BufferGeometry();
      f.setAttribute('position', new THREE.Float32BufferAttribute([fx, fy, z, fx - 0.62, fy - 0.18, z, fx, fy - 0.36, z, fx, fy, z, fx, fy - 0.36, z, fx - 0.62, fy - 0.18, z], 3)); f.computeVertexNormals(); b.add(f, new THREE.Matrix4(), i ? CREAM : YELLOW); f.dispose();
    }
  }
  g.add(b.mesh(M.frame));
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.24, DECK).rotateZ(-Math.PI / 2).rotateX(-Math.PI / 2).rotateZ(SLANT).translate(0, H / 2 + 0.008, 0), M.deck); deck.receiveShadow = true;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.14, H - 0.06).rotateY(Math.PI / 2).translate(x1 + 0.012, H / 2, 0), M.board); board.receiveShadow = true;
  g.add(deck, board);
  // bulbs up both rails, across the lip and round the board: two circuits, so they can chase
  const set = [new Batch(), new Batch()]; let n = 0;
  const bulb = (x: number, y: number, z: number) => { const s = new THREE.SphereGeometry(0.052, 8, 6).translate(x, y, z); set[n++ & 1].add(s, new THREE.Matrix4(), 0xffffff); s.dispose(); };
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) { const u = (i + 0.5) / 9; bulb(x0 + u * L, u * H + 0.24, s * (hw - 0.05)); }
  for (let i = 0; i < 10; i++) bulb(x1 + 0.03, H - 0.02, -hw + 0.16 + i * (W - 0.32) / 9);
  set.forEach((s, i) => g.add(s.mesh(M.bulbs[i], false)));
  g.rotation.y = yawOf(dir);
  return g;
}

// A bop bag: a vinyl skittle with sand in its foot. Hit it, it goes over, it comes back up with the same expression.
function bagGeo(): { skin: THREE.BufferGeometry; trim: THREE.BufferGeometry } {
  const prof = [[0, 0.02], [0.3, 0.05], [0.41, 0.16], [0.45, 0.36], [0.42, 0.6], [0.33, 0.8], [0.27, 0.9], [0.3, 1.0], [0.315, 1.12], [0.28, 1.25], [0.17, 1.34], [0, 1.37]].map(p => new THREE.Vector2(p[0], p[1]));
  const skin = new THREE.LatheGeometry(new THREE.SplineCurve(prof).getPoints(30), 22);
  const b = new Batch(), I = new THREE.Matrix4(), ball = (r: number, x: number, y: number, z: number, c: number, sx = 1, sy = 1, sz = 1) => { const s = new THREE.SphereGeometry(r, 12, 9).scale(sx, sy, sz).translate(x, y, z); b.add(s, I, c); s.dispose(); };
  const ring = (y0: number, y1: number, r0: number, r1: number, c: number) => { const s = new THREE.CylinderGeometry(r1, r0, y1 - y0, 22, 1, true).translate(0, (y0 + y1) / 2, 0); b.add(s, I, c); s.dispose(); };
  ring(0.0, 0.17, 0.33, 0.425, INK); // the heavy end
  ring(0.855, 0.925, 0.3, 0.29, INK); // a collar
  // it faces +x: big white eyes that do not agree with each other, a nose, a grin
  for (const s of [-1, 1]) { ball(0.088, 0.262, 1.155, s * 0.1, 0xffffff, 0.55, 1.15, 1); ball(0.036, 0.316, 1.15 + (s > 0 ? 0.03 : -0.02), s * 0.092 + 0.012, INK, 0.5, 1, 1); }
  ball(0.055, 0.33, 1.05, 0, RED);
  const grin = new THREE.TorusGeometry(0.13, 0.021, 7, 16, Math.PI * 0.8).rotateZ(Math.PI * 1.1).rotateY(Math.PI / 2).translate(0.285, 1.055, 0); b.add(grin, I, INK); grin.dispose();
  // a bow tie, for television
  for (const s of [-1, 1]) { const k = new THREE.ConeGeometry(0.075, 0.15, 4).rotateX(s * -Math.PI / 2).translate(0.32, 0.86, s * 0.085); b.add(k, I, 0xffffff); k.dispose(); }
  ball(0.035, 0.335, 0.86, 0, 0xffffff);
  return { skin, trim: b.geometry() };
}
const BAG_COL = [0xffc21a, 0xff5a1f, 0x1fa8e0, 0xe8357f, 0x3fb54a, 0x7a4fd0];
/** how far over a bag is, this long after being hit at v m/s: down fast, back up slowly, two or three nods */
const nod = (t: number, v: number) => { const a = clamp(v * 0.17, 0.35, 1.42); return t < 0.09 ? a * Math.sin(t / 0.09 * Math.PI / 2) : a * Math.exp(-(t - 0.09) * 2.1) * Math.cos((t - 0.09) * 6.4); };

export class JumpSet {
  group = new THREE.Group();
  private lane: THREE.Mesh; private laneMat: THREE.MeshStandardMaterial;
  private studs: THREE.InstancedMesh; private skin: THREE.InstancedMesh; private trim: THREE.InstancedMesh;
  private flag = new THREE.Group(); private pole: THREE.Mesh; private plate: THREE.Sprite; private pc: HTMLCanvasElement; private pt: THREE.CanvasTexture; private said = '';
  private n = -1; private k = 0; private flagT = 0; private drop = 0; private N: number;
  private junk: { dispose(): void }[] = [];
  constructor() {
    const keep = <X extends { dispose(): void }>(x: X) => { this.junk.push(x); return x; };
    this.laneMat = keep(new THREE.MeshStandardMaterial({ map: keep(laneTex()), transparent: true, opacity: 0, roughness: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    this.lane = new THREE.Mesh(keep(new THREE.PlaneGeometry(LANE_W, LANE).rotateZ(-Math.PI / 2).rotateX(-Math.PI / 2).translate(LANE / 2, 0.012, 0)), this.laneMat); this.lane.receiveShadow = true; this.lane.renderOrder = 1;
    this.N = Math.floor((FOOT - RUN) / 1.2);
    this.studs = new THREE.InstancedMesh(keep(new THREE.CylinderGeometry(0.075, 0.1, 0.04, 10).translate(0, 0.02, 0)), keep(new THREE.MeshBasicMaterial({ color: 0xffffff })), this.N * 2);
    const bg = bagGeo(); keep(bg.skin); keep(bg.trim);
    this.skin = new THREE.InstancedMesh(bg.skin, keep(new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.34, clearcoat: 0.7, clearcoatRoughness: 0.25 })), BAG_COL.length);
    this.trim = new THREE.InstancedMesh(bg.trim, keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4 })), BAG_COL.length);
    BAG_COL.forEach((c, i) => this.skin.setColorAt(i, _c.set(c)));
    for (const m of [this.studs, this.skin, this.trim]) m.frustumCulled = false;
    this.skin.castShadow = this.trim.castShadow = true;
    // the flag in the jump to beat: a pole in the holder's colour and the number on a board you can read from the ramp
    this.pc = document.createElement('canvas'); this.pc.width = 320; this.pc.height = 160; this.pt = keep(new THREE.CanvasTexture(this.pc)); this.pt.colorSpace = THREE.SRGBColorSpace;
    this.pole = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.03, 0.03, 2, 8).translate(0, 1, 0)), keep(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45 }))); this.pole.castShadow = true;
    const foot = new THREE.Mesh(keep(new THREE.CylinderGeometry(0.26, 0.3, 0.05, 20).translate(0, 0.025, 0)), this.pole.material);
    this.plate = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: this.pt, transparent: true, fog: false }))); this.plate.scale.set(1.5, 0.75, 1); this.plate.position.y = 2.3;
    // stood right beside it, the board would be all you could see: it thins out as the camera comes up to it
    this.plate.onBeforeRender = (_r, _scene, cam) => { this.plate.material.opacity = clamp((_p.setFromMatrixPosition(this.plate.matrixWorld).distanceTo(_s.setFromMatrixPosition(cam.matrixWorld)) - 3) / 3.5, 0, 1); };
    this.flag.add(this.pole, foot, this.plate);
    this.group.add(this.lane, this.studs, this.skin, this.trim, this.flag); this.group.visible = false;
  }
  private label(j: BigJump, who: number) {
    const key = j.best.toFixed(1) + who; if (key === this.said) return; this.said = key; this.flagT = 0;
    const g = this.pc.getContext('2d')!; g.clearRect(0, 0, 320, 160); g.fillStyle = '#0b0c0f'; g.beginPath(); g.roundRect(4, 4, 312, 152, 14); g.fill();
    g.fillStyle = '#ffffff'; g.font = `118px ${DISPLAY_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(j.best.toFixed(1), 160, 88); this.pt.needsUpdate = true;
    (this.pole.material as THREE.MeshStandardMaterial).color.copy(contestantColor(who));
  }
  update(w: World, seg: Segment | null, time: number, dt: number, calm: boolean) {
    const j = seg?.jump; const M = shared;
    if (M) { const on = calm ? 0.5 : Math.floor(time * 5) & 1; M.bulbs[0].color.setRGB(1.7, 1.25, 0.6).multiplyScalar(on === 0.5 ? 1 : on ? 1.35 : 0.35); M.bulbs[1].color.setRGB(1.7, 1.25, 0.6).multiplyScalar(on === 0.5 ? 1 : on ? 0.35 : 1.35); }
    if (!j || !seg) { this.group.visible = false; this.n = -1; return; }
    const warn = seg.phase === 'warn', done = seg.phase === 'done';
    if (this.n !== seg.n) {
      this.n = seg.n; this.said = ''; this.k = 0; this.drop = 0;
      const o = course(j.dir, LIP); this.lane.position.set(o.x, 0, o.y); this.lane.rotation.y = yawOf(j.dir);
      for (let i = 0; i < this.N; i++) for (const s of [0, 1]) { const p = course(j.dir, FOOT - 0.5 - i * 1.2, s ? 1.62 : -1.62); this.studs.setMatrixAt(i * 2 + s, _m.makeTranslation(p.x, 0, p.y)); }
      this.studs.instanceMatrix.needsUpdate = true;
    }
    this.group.visible = true;
    const show = done ? clamp(1 - (seg.t - T.segDone + 1.1) / 0.9, 0, 1) : warn ? clamp((seg.t - 0.6) / 1.2, 0, 1) : 1;
    this.k += (show - this.k) * Math.min(1, dt * 8); this.laneMat.opacity = this.k * 0.92; this.lane.visible = this.k > 0.01;
    // lead-in lights run towards the ramp, and faster once it is on
    const v = warn ? 5 : 11;
    for (let i = 0; i < this.N; i++) {
      const on = calm ? 0.7 : Math.pow(0.5 + 0.5 * Math.cos((i + time * v) * 0.9), 6), lit = warn ? clamp(seg.t * 6 - (this.N - i) * 0.55, 0, 1) : 1;
      _c.setRGB(1.6, 1.1, 0.35).multiplyScalar((0.14 + 1.25 * on) * lit * show); this.studs.setColorAt(i * 2, _c); this.studs.setColorAt(i * 2 + 1, _c);
    }
    this.studs.instanceColor!.needsUpdate = true; this.studs.visible = show > 0.01;
    // the bags: blown up one after another during the call, let down when it is over
    const face = _q2.setFromAxisAngle(UP, yawOf(j.dir) + Math.PI);
    j.bags.forEach((b, i) => {
      const t0 = 3.1 + i * 0.42, u = warn ? clamp((seg.t - t0) / 0.7, 0, 1) : done ? clamp(1 - (seg.t - 2.6 - i * 0.12) / 0.6, 0, 1) : 1;
      const puff = u <= 0 ? 0 : u >= 1 ? 1 : u + Math.sin(u * Math.PI) * 0.22;
      const lean = nod(w.time - b.t, b.n) + (done ? (1 - u) * 1.1 : 0) + 0.02 * Math.sin(time * 1.7 + i * 2);
      _q.setFromAxisAngle(_a.set(b.uy, 0, -b.ux).normalize(), lean).multiply(face);
      _s.set(0.55 + 0.45 * puff, Math.max(0.02, puff), 0.55 + 0.45 * puff); if (u <= 0) _s.setScalar(0);
      _m.compose(_p.set(b.x, 0, b.y), _q, _s); this.skin.setMatrixAt(i, _m); this.trim.setMatrixAt(i, _m);
    });
    this.skin.instanceMatrix.needsUpdate = this.trim.instanceMatrix.needsUpdate = true;
    // the flag
    this.flag.visible = seg.holder >= 0 && j.best > 0;
    if (this.flag.visible) {
      this.label(j, seg.holder); this.flagT += dt; const u = clamp(this.flagT / 0.35, 0, 1);
      this.flag.position.set(j.bx, (1 - u) * 1.4, j.by); this.flag.scale.set(1, 0.4 + 0.6 * u + Math.sin(u * Math.PI) * 0.25, 1); if (done && show < 0.05) this.flag.visible = false;
    }
  }
  dispose() { for (const d of this.junk) d.dispose(); for (const m of [this.studs, this.skin, this.trim]) m.dispose(); }
}
