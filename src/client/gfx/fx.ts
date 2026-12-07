// Props and effects that hang off match state: build pieces, the build ghost, dropped gadgets, projectiles,
// focus highlights, retag dials, particles and comic impact words.
import * as THREE from 'three';
import type { World } from '../../sim/world';
import type { SimEvent, Piece } from '../../sim/state';
import { ITEMS, PIECES, TICK, T, PieceKind } from '../../sim/defs';
import { footprint, handlePos } from '../../sim/interact';
import { clamp } from '../../sim/util';
import { Batch, applyCutout } from './batch';
import { contestantColor, softDot, DISPLAY_FONT } from './textures';
import type { Interp } from './interp';
import type { ActorsGfx } from './actors';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const fp = { x0: 0, y0: 0, x1: 0, y1: 0 }, hp = { x: 0, y: 0 };
const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];

export interface Feedback { shake(a: number): void; hitFlash(a: number): void; }

const WORDS = ['POW!', 'BONK!', 'THWIP!', 'BOING!', 'CRASH!', 'SPILL!', 'TAGGED!', 'K.O.!', 'BLOCK!', 'SNATCH!', 'BUILT!', 'OOF!', 'SMASH!', 'RESTOCK!'] as const;
type Word = typeof WORDS[number];

function wordTex(text: string, fill: string): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 192;
  const g = c.getContext('2d')!;
  g.font = `150px ${DISPLAY_FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.translate(256, 100); g.rotate(-0.07);
  g.lineJoin = 'round'; g.strokeStyle = '#0b0c0f'; g.lineWidth = 26; g.strokeText(text, 0, 0);
  g.fillStyle = fill; g.fillText(text, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const MAXC = 520, MAXP = 220;

export class FxGfx {
  group = new THREE.Group();
  private me = 0;
  // particles
  private chips: THREE.InstancedMesh; private cp = new Float32Array(MAXC * 3); private cv = new Float32Array(MAXC * 3); private cl = new Float32Array(MAXC); private cs = new Float32Array(MAXC); private cr = new Float32Array(MAXC); private ci = 0;
  private puffs: THREE.InstancedMesh; private pp = new Float32Array(MAXP * 3); private pv = new Float32Array(MAXP * 3); private pl = new Float32Array(MAXP); private pm = new Float32Array(MAXP); private ps = new Float32Array(MAXP); private pi = 0;
  private stars: THREE.InstancedMesh;
  private words: { sp: THREE.Sprite; t: number; x: number; y: number; z: number }[] = [];
  private wordTex = new Map<string, THREE.Texture>();
  // props
  private darts: THREE.InstancedMesh; private balls: THREE.InstancedMesh;
  private drops = new Map<number, THREE.Group>();
  private pieces = new Map<number, { g: THREE.Group; hitT: number }>();
  private pieceMat: THREE.Material;
  private ghost: THREE.Mesh; private ghostEdge: THREE.LineSegments; private ghostArrow: THREE.Mesh;
  private ring: THREE.Mesh; private frame: THREE.Mesh;
  private steer: THREE.Mesh; private steerA = 0;
  private dials: THREE.Mesh[] = [];
  private emitT = 0;
  private disposables: { dispose(): void }[] = [];

  constructor(w: World, private actors: ActorsGfx) {
    const quad = new THREE.PlaneGeometry(1, 1);
    this.chips = new THREE.InstancedMesh(quad, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), MAXC);
    this.chips.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXC * 3).fill(1), 3);
    const dot = softDot();
    this.puffs = new THREE.InstancedMesh(quad, new THREE.MeshBasicMaterial({ map: dot, transparent: true, depthWrite: false, opacity: 0.6 }), MAXP);
    this.puffs.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 3).fill(1), 3);
    const starShape = new THREE.Shape();
    for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * Math.PI / 5, r = k % 2 ? 0.045 : 0.11; if (k) starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r); else starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    this.stars = new THREE.InstancedMesh(new THREE.ShapeGeometry(starShape), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.9, 0.2), side: THREE.DoubleSide, toneMapped: false }), w.shoppers.length * 3);
    this.darts = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.035, 0.34, 3, 8).rotateZ(Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 0.9, 0.15), toneMapped: false }), 96);
    this.balls = new THREE.InstancedMesh(new THREE.SphereGeometry(0.16, 14, 10), new THREE.MeshStandardMaterial({ color: 0xd5202c, roughness: 0.4 }), 48);
    for (const im of [this.chips, this.puffs, this.stars, this.darts, this.balls]) {
      im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < im.count; i++) im.setMatrixAt(i, ZERO);
      this.group.add(im);
    }
    this.balls.castShadow = true;
    this.puffs.renderOrder = 5;
    this.disposables.push(dot);

    this.pieceMat = applyCutout(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68 }));

    // build ghost
    this.ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: 0xf5c400, transparent: true, opacity: 0.28, depthWrite: false, toneMapped: false }));
    this.ghostEdge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)), new THREE.LineBasicMaterial({ color: 0xf5c400, toneMapped: false }));
    this.ghostArrow = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.5, 4).rotateZ(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
    this.ghost.visible = this.ghostEdge.visible = this.ghostArrow.visible = false; this.ghost.renderOrder = 8;
    // focus highlight
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.0, 0.1), transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
    // steering chevron at the front casters of the cart the local shopper is driving
    {
      const sh = new THREE.Shape(); sh.moveTo(0.34, 0); sh.lineTo(-0.1, 0.3); sh.lineTo(-0.1, 0.13); sh.lineTo(0.12, 0); sh.lineTo(-0.1, -0.13); sh.lineTo(-0.1, -0.3); sh.closePath();
      const g = new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2);
      this.steer = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 2.0, 0.1), transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
      this.steer.visible = false; this.steer.renderOrder = 4; this.group.add(this.steer);
    }
    this.frame = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: bracketTex(), transparent: true, depthWrite: false, toneMapped: false, color: new THREE.Color(2.4, 1.9, 0.1), side: THREE.DoubleSide }));
    this.ring.visible = this.frame.visible = false; this.ring.renderOrder = 7; this.frame.renderOrder = 7;
    this.group.add(this.ghost, this.ghostEdge, this.ghostArrow, this.ring, this.frame);
    // retag dials
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uK: { value: 0 }, uCol: { value: new THREE.Color(1, 1, 1) } }, transparent: true, depthWrite: false, depthTest: false,
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `uniform float uK; uniform vec3 uCol; varying vec2 vUv;
          void main(){ vec2 c = vUv - 0.5; float r = length(c) * 2.0; float a = atan(c.x, c.y) / 6.2831853 + 0.5;
            float ringm = smoothstep(0.62, 0.66, r) * (1.0 - smoothstep(0.94, 0.98, r));
            float bg = (1.0 - smoothstep(0.96, 1.0, r));
            vec3 col = mix(vec3(0.05), a < uK ? uCol : vec3(0.28), ringm);
            gl_FragColor = vec4(col, bg * 0.92); }`,
      });
      const d = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), mat); d.visible = false; d.renderOrder = 9;
      this.dials.push(d); this.group.add(d);
    }
    for (let i = 0; i < 10; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false }));
      sp.visible = false; sp.renderOrder = 10;
      this.words.push({ sp, t: 9, x: 0, y: 0, z: 0 }); this.group.add(sp);
    }
  }

  // ---------- emitters ----------
  private chip(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, col: THREE.Color, life: number) {
    const i = this.ci = (this.ci + 1) % MAXC, k = i * 3;
    this.cp[k] = x; this.cp[k + 1] = y; this.cp[k + 2] = z; this.cv[k] = vx; this.cv[k + 1] = vy; this.cv[k + 2] = vz;
    this.cl[i] = life; this.cs[i] = size; this.cr[i] = Math.random() * 6;
    this.chips.setColorAt(i, col);
  }
  private burst(x: number, y: number, z: number, n: number, speed: number, col: THREE.ColorRepresentation | null, size = 0.09) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, sp = speed * (0.35 + Math.random() * 0.65), up = 1.5 + Math.random() * speed * 0.8;
      if (col === null) _c.setHSL(Math.random(), 0.85, 0.55); else { _c.set(col); _c.offsetHSL(0, 0, (Math.random() - 0.5) * 0.12); }
      this.chip(x, y, z, Math.cos(a) * sp, up, Math.sin(a) * sp, size * (0.6 + Math.random() * 0.8), _c, 0.9 + Math.random() * 0.9);
    }
  }
  private puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number, col: THREE.ColorRepresentation = 0xe8e2d4) {
    const i = this.pi = (this.pi + 1) % MAXP, k = i * 3;
    this.pp[k] = x; this.pp[k + 1] = y; this.pp[k + 2] = z; this.pv[k] = vx; this.pv[k + 1] = vy; this.pv[k + 2] = vz;
    this.pl[i] = life; this.pm[i] = life; this.ps[i] = size;
    this.puffs.setColorAt(i, _c.set(col));
  }
  private dust(x: number, y: number, z: number, n: number, spread: number, size = 0.5) {
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + Math.random(); this.puff(x, y, z, Math.cos(a) * spread, 0.3 + Math.random() * 0.5, Math.sin(a) * spread, size * (0.7 + Math.random() * 0.6), 0.45 + Math.random() * 0.3); }
  }
  private camAt = new THREE.Vector3(1e9, 0, 0);
  private word(text: Word | string, x: number, y: number, z: number, fill = '#f5c400', scale = 1) {
    // words are local colour: nothing pops for a scuffle three departments away
    if (this.camAt.x < 1e8 && Math.hypot(x - this.camAt.x, z - this.camAt.z) > 19) return;
    let best = this.words[0];
    for (const wd of this.words) if (wd.t > best.t) best = wd;
    const key = text + fill;
    let tex = this.wordTex.get(key);
    if (!tex) { tex = wordTex(text, fill); this.wordTex.set(key, tex); }
    const mat = best.sp.material as THREE.SpriteMaterial;
    mat.map = tex; mat.needsUpdate = true; mat.rotation = (Math.random() - 0.5) * 0.3;
    best.t = 0; best.x = x; best.y = y; best.z = z; best.sp.userData.scale = scale;
    best.sp.visible = true;
  }

  // ---------- events ----------
  event(ev: SimEvent, w: World, rs: Interp, me: number, fb: Feedback) {
    this.me = me;
    const S = (id: number | undefined) => (id !== undefined && id >= 0 ? rs.shoppers[id] : null);
    const mine = (id: number | undefined) => id === me;
    switch (ev.type) {
      case 'grab': case 'pickup': {
        const it = w.items[ev.b!];
        if (it && ev.x !== undefined) { _c.setHSL(ITEMS[it.kind].hue / 360, 0.8, 0.6); for (let i = 0; i < 3; i++) this.chip(ev.x, (ev.z ?? 1) + 0.2, ev.y!, (Math.random() - 0.5) * 2, 1.5 + Math.random(), (Math.random() - 0.5) * 2, 0.05, _c, 0.6); }
        break;
      }
      case 'spill': { const c = rs.carts[ev.a!]; if (c) { this.burst(c.x, c.z + 0.9, c.y, 16, 4.5, 0xc9a26f); this.dust(c.x, c.z + 0.2, c.y, 6, 1.6); this.word('SPILL!', c.x, c.z + 1.9, c.y, '#ffffff', 1.1); } break; }
      case 'shoveHit': { const v = S(ev.b); if (v) { this.dust(v.x, v.z + 1.1, v.y, 4, 1.2, 0.35); if (ev.n === 2 || mine(ev.b) || mine(ev.a)) this.word('OOF!', v.x, v.z + 2.0, v.y, '#ffffff', 0.8); } if (mine(ev.a)) fb.shake(0.16); break; }
      case 'batHit': { this.burst(ev.x!, 1.3, ev.y!, 8, 3.2, 0xf5c400, 0.07); this.word('BONK!', ev.x!, 2.1, ev.y!); if (mine(ev.a)) fb.shake(0.3); break; }
      case 'dartHit': if (ev.b !== undefined && ev.b >= 0) { this.burst(ev.x!, ev.z ?? 1.2, ev.y!, 4, 2, 0xff7a1a, 0.05); if (mine(ev.b) || mine(ev.a)) this.word('THWIP!', ev.x!, 2.0, ev.y!, '#ffffff', 0.7); } else this.puff(ev.x!, ev.z ?? 1.2, ev.y!, 0, 0.3, 0, 0.3, 0.3); break;
      case 'ballHit': this.burst(ev.x!, ev.z ?? 1.2, ev.y!, 6, 3, 0xd5202c, 0.07); this.word('BOING!', ev.x!, 2.1, ev.y!, '#ffffff', 0.9); if (mine(ev.a)) fb.shake(0.2); break;
      case 'ballBounce': this.puff(ev.x!, 0.15, ev.y!, 0, 0.4, 0, 0.35, 0.3); break;
      case 'hurt': if (mine(ev.b)) { fb.shake(0.3 + (ev.n ?? 10) / 50); fb.hitFlash(0.5 + (ev.n ?? 10) / 40); } break;
      case 'ko': {
        this.burst(ev.x!, 1.2, ev.y!, 22, 5, null, 0.09); this.dust(ev.x!, 0.3, ev.y!, 8, 2.2, 0.7);
        this.word('K.O.!', ev.x!, 2.3, ev.y!, '#f5c400', 1.5);
        if (mine(ev.b)) fb.shake(0.9); else if (mine(ev.a)) fb.shake(0.35);
        break;
      }
      case 'impact': this.burst(ev.x!, 1.0, ev.y!, 10, 4, 0xffffff, 0.07); this.word('POW!', ev.x!, 2.1, ev.y!, '#f5c400', 1.2); if (mine(ev.b)) fb.shake(0.7); else if (mine(ev.a)) fb.shake(0.4); break;
      case 'broadside': {
        this.burst(ev.x!, 0.9, ev.y!, 26, 6, 0xc9a26f, 0.1); this.burst(ev.x!, 0.9, ev.y!, 10, 5, 0xd9dde2, 0.05); this.dust(ev.x!, 0.3, ev.y!, 8, 2.4, 0.8);
        this.word('CRASH!', ev.x!, 2.3, ev.y!, '#f5c400', 1.5);
        const d = S(me); if (d) fb.shake(clamp(1.1 - Math.hypot(d.x - ev.x!, d.y - ev.y!) / 12, 0, 0.9));
        break;
      }
      case 'cartCrash': {
        const n = ev.n ?? 2;
        if (n > 3.2) { this.dust(ev.x!, 0.4, ev.y!, 3, 1.2, 0.4); this.burst(ev.x!, 0.6, ev.y!, 3, 2.5, 0xd9dde2, 0.04); }
        const my = w.shoppers[me]; if (my && my.state === 'cart' && my.cartId === ev.a) fb.shake(clamp(n * 0.06, 0.05, 0.5));
        break;
      }
      case 'cartLand': { const c = rs.carts[ev.a!]; if (c) this.dust(c.x, 0.15, c.y, 6, 1.8, 0.5); const my = w.shoppers[me]; if (my && my.state === 'cart' && my.cartId === ev.a) fb.shake(0.35); break; }
      case 'buildDone': { this.dust(ev.x!, 0.3, ev.y!, 10, 2.4, 0.8); this.burst(ev.x!, 0.8, ev.y!, 8, 3, 0xc9a26f, 0.07); if (mine(ev.a)) this.word('BUILT!', ev.x!, 2.2, ev.y!, '#ffffff', 1.0); break; }
      case 'pieceHit': { this.burst(ev.x!, 0.8, ev.y!, 5, 3, 0xc9a26f, 0.07); const pc = this.pieces.get(ev.b!); if (pc) pc.hitT = 0; break; }
      case 'pieceBreak': { this.burst(ev.x!, 0.8, ev.y!, 24, 5.5, 0xc9a26f, 0.12); this.dust(ev.x!, 0.4, ev.y!, 8, 2.6, 0.9); if (ev.s === 'break') this.word('SMASH!', ev.x!, 2.2, ev.y!, '#f5c400', 1.2); break; }
      case 'retagDone': {
        const c = rs.carts[ev.b!];
        if (c) { const col = contestantColor(ev.a!); for (let i = 0; i < 14; i++) { const a = Math.random() * 6.283; this.chip(c.x, c.z + 1.4, c.y, Math.cos(a) * 2.5, 2 + Math.random() * 2.5, Math.sin(a) * 2.5, 0.07, col, 1.3); } this.word('TAGGED!', c.x, c.z + 2.3, c.y, ev.k === String(me) ? '#ff4136' : '#ffffff', 1.1); }
        if (ev.k === String(me) && ev.a !== me) { fb.shake(0.4); fb.hitFlash(0.4); }
        break;
      }
      case 'snatch': case 'binTake': { const v = S(ev.a); if (v && (ev.k === String(me) || mine(ev.a))) this.word('SNATCH!', v.x, v.z + 2.2, v.y, ev.k === String(me) ? '#ff4136' : '#ffffff', 0.9); break; }
      case 'braceBlock': { const v = S(ev.b); if (v) { this.word('BLOCK!', v.x, v.z + 2.1, v.y, '#ffffff', 0.9); this.burst(v.x, v.z + 1.1, v.y, 4, 2, 0xffffff, 0.05); } break; }
      case 'respawn': this.dust(ev.x!, 0.4, ev.y!, 10, 2.2, 0.7); this.burst(ev.x!, 1, ev.y!, 10, 3, null, 0.06); break;
      case 'eliminated': { const v = S(ev.b); if (v) { this.dust(v.x, v.z + 0.5, v.y, 12, 2.6, 1.0); } break; }
      case 'land': { const v = S(ev.a); if (v && (ev.n ?? 0) > 6) { this.dust(v.x, v.z + 0.1, v.y, 5, 1.6, 0.45); if (mine(ev.a)) fb.shake(0.18); } break; }
      case 'vault': { const v = S(ev.a); if (v) this.puff(v.x, v.z + 0.2, v.y, 0, 0.6, 0, 0.4, 0.35); break; }
      case 'dodge': { const v = S(ev.a); if (v) this.dust(v.x, v.z + 0.15, v.y, 4, 1.5, 0.4); break; }
      case 'restock': this.burst(42, 3, 42, 30, 6, null, 0.1); this.word('RESTOCK!', 42, 3.2, 42, '#f5c400', 2.0); break;
      case 'close': fb.shake(0.22); break;
      case 'horn': fb.shake(0.2); break;
      case 'buzzer': fb.shake(0.3); break;
      case 'open': case 'equip': { const v = S(ev.a); if (v) this.burst(v.x, v.z + 1.1, v.y, 6, 2.5, 0xc9a26f, 0.06); break; }
      case 'dart': if (ev.x !== undefined) this.puff(ev.x, 1.35, ev.y!, 0, 0.2, 0, 0.22, 0.12, 0xffd08a); break;
    }
  }

  // ---------- pieces ----------
  private buildPiece(w: World, p: Piece): THREE.Group {
    const b = new Batch();
    const col = contestantColor(p.owner), dark = col.clone().multiplyScalar(0.55), cream = new THREE.Color(0xefe9da), kraft = new THREE.Color(0xc9a26f);
    const lx = p.x1 - p.x0, ly = p.y1 - p.y0;
    const cx = (p.x0 + p.x1) / 2, cy = (p.y0 + p.y1) / 2;
    // geometry is authored around the piece centre so it can pop and shake in place
    const box = (x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, c: THREE.ColorRepresentation) => b.box(x0 - cx, z0, y0 - cy, x1 - cx, z1, y1 - cy, c, { bottom: true });
    if (p.kind === 'wall') {
      const alongX = lx >= ly, L = alongX ? lx : ly;
      for (let row = 0; row < 2; row++) {
        const n = 3, off = row ? 0.5 : 0;
        for (let i = -1; i < n; i++) {
          let a = i * (L / n) + off * (L / n), e = a + L / n;
          a = Math.max(0, a) + 0.012; e = Math.min(L, e) - 0.012;
          if (e - a < 0.1) continue;
          const c = (i + row) % 3 === 0 ? col : (i + row) % 3 === 1 ? cream : dark;
          if (alongX) box(p.x0 + a, p.y0 + 0.02, p.x0 + e, p.y1 - 0.02, row * 0.5, row * 0.5 + 0.49, c); else box(p.x0 + 0.02, p.y0 + a, p.x1 - 0.02, p.y0 + e, row * 0.5, row * 0.5 + 0.49, c);
          if (row === 1) for (let k = 0; k < 2; k++) { const u = a + (e - a) * (0.3 + 0.4 * k); if (alongX) box(p.x0 + u - 0.1, cy - 0.1, p.x0 + u + 0.1, cy + 0.1, 0.99, 1.06, c); else box(cx - 0.1, p.y0 + u - 0.1, cx + 0.1, p.y0 + u + 0.1, 0.99, 1.06, c); }
        }
      }
    } else if (p.kind === 'ramp') {
      const sl = w.dynSlopes[p.slope];
      const dir = sl ? sl.dir : 0;
      const horiz = dir === 0 || dir === 2;
      const L = horiz ? lx : ly, W = horiz ? ly : lx, H = p.top;
      const m = new THREE.Matrix4();
      // local (u = run, y = up, v = across) → world
      const ux = dir === 0 ? 1 : dir === 2 ? -1 : 0, uz = dir === 1 ? 1 : dir === 3 ? -1 : 0;
      const vx = -uz, vz = ux; // u × up
      const ox = (dir === 0 ? p.x0 : dir === 2 ? p.x1 : dir === 1 ? p.x1 : p.x0) - cx, oz = (dir === 1 ? p.y0 : dir === 3 ? p.y1 : dir === 0 ? p.y0 : p.y1) - cy;
      m.set(ux, 0, vx, ox, 0, 1, 0, 0, uz, 0, vz, oz, 0, 0, 0, 1);
      const wedge = (h: number, v0: number, v1: number, c: THREE.ColorRepresentation, lift = 0) => {
        const sh = new THREE.Shape(); sh.moveTo(0, lift); sh.lineTo(L, lift); sh.lineTo(L, h + lift); sh.closePath();
        const g = new THREE.ExtrudeGeometry(sh, { depth: v1 - v0, bevelEnabled: false }).translate(0, 0, v0);
        b.add(g, m, c); g.dispose();
      };
      wedge(H, 0.08, W - 0.08, 0x2a2c31);
      wedge(H + 0.1, 0, 0.08, col); wedge(H + 0.1, W - 0.08, W, col);
      wedge(H * 0.012 + H, W / 2 - 0.06, W / 2 + 0.06, 0xf5c400, 0.012);
      for (const q of [0.25, 0.75]) wedge(H, W * q - 0.03, W * q + 0.03, 0xffffff, 0.01);
    } else if (p.kind === 'screen') {
      const alongX = lx >= ly;
      const th = 0.14;
      if (alongX) {
        box(p.x0, p.y0, p.x1, p.y1, 0, 0.12, 0x2a2c31);
        box(p.x0 + 0.04, cy - th, p.x1 - 0.04, cy + th, 0.12, p.top - 0.3, col);
        for (let i = 0; i < 3; i++) { const a = p.x0 + 0.18 + i * (lx - 0.36) / 3, e = a + (lx - 0.36) / 3 - 0.12; box(a + 0.06, cy - th - 0.02, e, cy + th + 0.02, 1.25, 1.95, 0x1b2a44); box(a, cy - th - 0.035, e + 0.06, cy + th + 0.035, 1.95, 2.02, cream); box(a, cy - th - 0.035, e + 0.06, cy + th + 0.035, 1.18, 1.25, cream); b.roof(a - cx - 0.06, p.top - 0.3, cy - th - 0.04 - cy, e + 0.12 - cx, p.top, cy + th + 0.04 - cy, false, dark); }
        box(cx - 0.3, cy - th - 0.03, cx + 0.3, cy + th + 0.03, 0.12, 1.0, cream);
      } else {
        box(p.x0, p.y0, p.x1, p.y1, 0, 0.12, 0x2a2c31);
        box(cx - th, p.y0 + 0.04, cx + th, p.y1 - 0.04, 0.12, p.top - 0.3, col);
        for (let i = 0; i < 3; i++) { const a = p.y0 + 0.18 + i * (ly - 0.36) / 3, e = a + (ly - 0.36) / 3 - 0.12; box(cx - th - 0.02, a + 0.06, cx + th + 0.02, e, 1.25, 1.95, 0x1b2a44); box(cx - th - 0.035, a, cx + th + 0.035, e + 0.06, 1.95, 2.02, cream); box(cx - th - 0.035, a, cx + th + 0.035, e + 0.06, 1.18, 1.25, cream); b.roof(cx - th - 0.04 - cx, p.top - 0.3, a - cy - 0.06, cx + th + 0.04 - cx, p.top, e + 0.12 - cy, true, dark); }
        box(cx - th - 0.03, cy - 0.3, cx + th + 0.03, cy + 0.3, 0.12, 1.0, cream);
      }
    } else {
      // display bin: tiers rising away from the opening, authored in a local frame with +x out of the opening
      const g = new THREE.Group();
      const lb = new Batch();
      const bb = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, c: THREE.ColorRepresentation) => lb.box(x0, y0, z0, x1, y1, z1, c, { bottom: true });
      bb(0.22, -1, 0.8, 1, 0, 0.2, kraft); bb(-0.28, -1, 0.22, 1, 0, 0.38, kraft); bb(-0.72, -1, -0.28, 1, 0, 0.55, kraft);
      bb(-0.8, -1, -0.72, 1, 0, 1.0, col);
      bb(-0.8, -1, 0.5, -0.94, 0, 0.62, col); bb(-0.8, 0.94, 0.5, 1, 0, 0.62, col);
      bb(0.76, -1, 0.8, 1, 0.2, 0.3, dark);
      bb(-0.84, -0.7, -0.76, 0.7, 1.0, 1.32, 0x17181c); bb(-0.86, -0.72, -0.74, 0.72, 1.32, 1.38, 0xf5c400);
      const mesh = lb.mesh(this.pieceMat);
      mesh.rotation.y = -Math.atan2(p.oy, p.ox); mesh.matrixAutoUpdate = true;
      g.add(mesh); g.position.set(cx, 0, cy);
      return g;
    }
    const g = new THREE.Group();
    const mesh = b.mesh(this.pieceMat); g.add(mesh); g.position.set(cx, 0, cy);
    return g;
  }

  // ---------- frame ----------
  update(w: World, rs: Interp, time: number, dt: number, cam: THREE.Camera, me: number) {
    this.camAt.copy(cam.position);
    this.me = me;
    const camQ = cam.quaternion;
    // chips
    for (let i = 0; i < MAXC; i++) {
      if (this.cl[i] <= 0) continue;
      const k = i * 3;
      this.cl[i] -= dt;
      if (this.cl[i] <= 0) { this.chips.setMatrixAt(i, ZERO); continue; }
      this.cv[k + 1] -= 15 * dt;
      this.cp[k] += this.cv[k] * dt; this.cp[k + 1] += this.cv[k + 1] * dt; this.cp[k + 2] += this.cv[k + 2] * dt;
      if (this.cp[k + 1] < 0.03) { this.cp[k + 1] = 0.03; this.cv[k + 1] *= -0.35; this.cv[k] *= 0.6; this.cv[k + 2] *= 0.6; }
      const spin = Math.abs(this.cv[k + 1]) > 0.5 ? 1 : 0.05;
      this.cr[i] += dt * 9 * spin;
      _e.set(this.cr[i], this.cr[i] * 0.7, 0); _q.setFromEuler(_e);
      const sz = this.cs[i] * Math.min(1, this.cl[i] * 4);
      _p.set(this.cp[k], this.cp[k + 1], this.cp[k + 2]); _s.set(sz, sz * 0.7, sz);
      this.chips.setMatrixAt(i, _m.compose(_p, _q, _s));
    }
    this.chips.instanceMatrix.needsUpdate = true; if (this.chips.instanceColor) this.chips.instanceColor.needsUpdate = true;
    // puffs
    for (let i = 0; i < MAXP; i++) {
      if (this.pl[i] <= 0) continue;
      const k = i * 3;
      this.pl[i] -= dt;
      if (this.pl[i] <= 0) { this.puffs.setMatrixAt(i, ZERO); continue; }
      const drag = Math.exp(-3 * dt);
      this.pv[k] *= drag; this.pv[k + 2] *= drag;
      this.pp[k] += this.pv[k] * dt; this.pp[k + 1] += this.pv[k + 1] * dt; this.pp[k + 2] += this.pv[k + 2] * dt;
      const u = 1 - this.pl[i] / this.pm[i];
      const sz = this.ps[i] * (0.5 + u * 1.3) * (u > 0.6 ? (1 - u) / 0.4 : 1);
      _p.set(this.pp[k], this.pp[k + 1], this.pp[k + 2]); _s.set(sz, sz, sz);
      this.puffs.setMatrixAt(i, _m.compose(_p, camQ, _s));
    }
    this.puffs.instanceMatrix.needsUpdate = true; if (this.puffs.instanceColor) this.puffs.instanceColor.needsUpdate = true;

    // continuous emitters
    this.emitT += dt;
    const tick = this.emitT > 0.06;
    if (tick) this.emitT = 0;
    let si = 0;
    for (const s of w.shoppers) {
      const p = rs.shoppers[s.id];
      const dizzy = (s.stun > 0 || s.state === 'ko') && s.state !== 'out';
      for (let k = 0; k < 3; k++) {
        if (dizzy) {
          const a = time * 5 + k * 2.094 + s.id;
          const hy = s.state === 'ko' ? 0.75 : 2.0;
          const hx = s.state === 'ko' ? p.x - Math.cos(p.yaw) * 1.3 : p.x, hz = s.state === 'ko' ? p.y - Math.sin(p.yaw) * 1.3 : p.y;
          _p.set(hx + Math.cos(a) * 0.3, p.z + hy + Math.sin(a * 2) * 0.03, hz + Math.sin(a) * 0.3); _s.set(1, 1, 1);
          this.stars.setMatrixAt(si++, _m.compose(_p, camQ, _s));
        } else this.stars.setMatrixAt(si++, ZERO);
      }
      if (tick && s.state === 'foot' && s.speed > 6.4 && Math.random() < 0.5) this.puff(p.x - Math.cos(p.yaw) * 0.2, p.z + 0.08, p.y - Math.sin(p.yaw) * 0.2, 0, 0.25, 0, 0.3, 0.35);
    }
    this.stars.instanceMatrix.needsUpdate = true;
    if (tick) for (const c of w.carts) {
      if (c.skid > 0.45 && c.speed > 3) { const p = rs.carts[c.id]; this.puff(p.x - Math.cos(p.yaw) * 0.4, 0.08, p.y - Math.sin(p.yaw) * 0.4, 0, 0.3, 0, 0.4 + c.skid * 0.3, 0.4); }
    }
    if (w.ms.phase === 'ended' && tick) for (const id of w.ms.winners) {
      const p = rs.shoppers[id];
      for (let i = 0; i < 3; i++) { _c.setHSL(Math.random(), 0.9, 0.55); this.chip(p.x + (Math.random() - 0.5) * 5, p.z + 4.5 + Math.random(), p.y + (Math.random() - 0.5) * 5, (Math.random() - 0.5), -0.5, (Math.random() - 0.5), 0.09, _c, 2.6); }
    }

    // words
    for (const wd of this.words) {
      if (!wd.sp.visible) continue;
      wd.t += dt;
      const life = 0.85;
      if (wd.t > life) { wd.sp.visible = false; wd.t = 9; continue; }
      const u = wd.t / life;
      const pop = u < 0.16 ? 0.4 + 0.75 * (u / 0.16) : 1.15 - 0.15 * Math.min(1, (u - 0.16) / 0.15);
      const d = cam.position.distanceTo(_p.set(wd.x, wd.y, wd.z));
      const sc = pop * (wd.sp.userData.scale ?? 1) * clamp(d / 9, 0.75, 2.2);
      wd.sp.scale.set(1.9 * sc, 0.71 * sc, 1);
      wd.sp.position.set(wd.x, wd.y + u * 0.5, wd.z);
      (wd.sp.material as THREE.SpriteMaterial).opacity = u > 0.7 ? (1 - u) / 0.3 : 1;
    }

    // projectiles (extrapolated back to the render instant)
    let di = 0, bi = 0;
    const back = (rs.alpha - 1) * TICK;
    for (const p of w.projs) {
      if (p.dead) continue;
      const x = p.x + p.vx * back, y = p.y + p.vy * back, z = p.z + p.vz * back;
      if (p.kind === 'dart') { if (di < 96) { _e.set(0, -Math.atan2(p.vy, p.vx), Math.atan2(p.vz, Math.hypot(p.vx, p.vy)), 'YZX'); _q.setFromEuler(_e); _p.set(x, z, y); _s.set(1.5, 1, 1); this.darts.setMatrixAt(di++, _m.compose(_p, _q, _s)); } }
      else if (bi < 48) { const sp = Math.hypot(p.vx, p.vy, p.vz); _e.set(0, -Math.atan2(p.vy, p.vx), 0); _q.setFromEuler(_e); _p.set(x, z, y); const st = clamp(sp / 40, 0, 0.25); _s.set(1 + st, 1 - st * 0.5, 1 - st * 0.5); this.balls.setMatrixAt(bi++, _m.compose(_p, _q, _s)); }
    }
    this.darts.count = di; this.balls.count = bi;
    this.darts.instanceMatrix.needsUpdate = true; this.balls.instanceMatrix.needsUpdate = true;

    // dropped gadgets
    for (const d of w.drops) {
      let g = this.drops.get(d.id);
      if (!d.alive) { if (g) { this.group.remove(g); this.drops.delete(d.id); } continue; }
      if (!g) {
        g = new THREE.Group();
        const sh = this.actors.sh;
        const mesh = new THREE.Mesh(d.g.kind === 'bat' ? sh.bat : d.g.kind === 'blaster' ? sh.blaster : sh.ball, d.g.kind === 'balls' ? sh.ballM : sh.gadget);
        if (d.g.kind === 'bat') { mesh.rotation.z = 1.1; mesh.position.set(0.2, -0.2, 0); }
        mesh.castShadow = true; mesh.scale.setScalar(1.25);
        const halo = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.4, 28).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.7, 0.1), transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false }));
        halo.position.y = -0.52; halo.name = 'halo';
        g.add(mesh, halo); this.group.add(g); this.drops.set(d.id, g);
      }
      g.position.set(d.x, 0.56 + Math.sin(time * 3 + d.id) * 0.06, d.y);
      g.children[0].rotation.y = time * 1.8;
    }
    for (const [id, g] of this.drops) if (!w.drops.some(d => d.id === id && d.alive)) { this.group.remove(g); this.drops.delete(id); }

    // build pieces
    for (const p of w.pieces) {
      let pc = this.pieces.get(p.id);
      if (!p.alive) { if (pc) { this.group.remove(pc.g); pc.g.traverse(o => (o as THREE.Mesh).geometry?.dispose()); this.pieces.delete(p.id); } continue; }
      if (!pc) { pc = { g: this.buildPiece(w, p), hitT: 9 }; this.group.add(pc.g); this.pieces.set(p.id, pc); }
      const age = w.time - p.born;
      let sc = 1, sy = 1;
      if (age < 0.3) { const u = age / 0.3; sc = 0.7 + 0.3 * u + Math.sin(u * Math.PI) * 0.12; sy = u * (1 + Math.sin(u * Math.PI) * 0.25); }
      pc.hitT += dt;
      const sh = pc.hitT < 0.25 ? (1 - pc.hitT / 0.25) : 0;
      pc.g.scale.set(sc, Math.max(0.02, sy), sc);
      pc.g.rotation.z = sh * Math.sin(time * 60) * 0.035; pc.g.rotation.x = sh * Math.cos(time * 53) * 0.035;
    }

    // local player: build ghost + focus highlight
    const s = w.shoppers[me];
    let ghost = false;
    if (s && s.state === 'foot' && (s.preview || (s.act && s.act.kind === 'build'))) {
      const building = s.act && s.act.kind === 'build';
      const it = w.items[building ? s.act!.a : s.preview!.item];
      const kind = it ? ITEMS[it.kind].build : undefined;
      if (kind) {
        const x = building ? s.act!.x : s.preview!.x, y = building ? s.act!.y : s.preview!.y, rot = building ? s.act!.rot : s.preview!.rot;
        footprint(kind as PieceKind, x, y, rot, fp);
        const h = PIECES[kind as PieceKind].top;
        const ok = building || s.preview!.ok;
        const k = building ? clamp(s.act!.t / s.act!.dur, 0.02, 1) : 1;
        this.ghost.position.set((fp.x0 + fp.x1) / 2, 0.01, (fp.y0 + fp.y1) / 2); this.ghost.scale.set(fp.x1 - fp.x0, h * k, fp.y1 - fp.y0);
        this.ghostEdge.position.copy(this.ghost.position); this.ghostEdge.scale.set(fp.x1 - fp.x0, h, fp.y1 - fp.y0);
        const gm = this.ghost.material as THREE.MeshBasicMaterial, em = this.ghostEdge.material as THREE.LineBasicMaterial;
        gm.color.setHex(building ? 0xffffff : ok ? 0xf5c400 : 0xd5202c); gm.opacity = building ? 0.55 : 0.24 + 0.06 * Math.sin(time * 8);
        em.color.setHex(ok ? 0xf5c400 : 0xd5202c);
        const showArrow = kind === 'ramp' || kind === 'bin';
        this.ghostArrow.visible = showArrow;
        if (showArrow) {
          const dir = kind === 'ramp' ? (rot + 1) % 4 : -1;
          const ax = kind === 'ramp' ? [1, 0, -1, 0][dir] : DX[rot], ay = kind === 'ramp' ? [0, 1, 0, -1][dir] : DY[rot];
          const reach = kind === 'ramp' ? 0 : (Math.abs(ax) ? (fp.x1 - fp.x0) / 2 : (fp.y1 - fp.y0) / 2) + 0.45;
          this.ghostArrow.position.set(this.ghost.position.x + ax * reach, kind === 'ramp' ? h + 0.45 : 0.4, this.ghost.position.z + ay * reach);
          this.ghostArrow.rotation.y = -Math.atan2(ay, ax);
        }
        ghost = true;
      }
    }
    this.ghost.visible = this.ghostEdge.visible = ghost; if (!ghost) this.ghostArrow.visible = false;

    let ringOn = false, frameOn = false;
    const f = s ? s.focus : null;
    if (s && f && !ghost && s.verb && w.ms.phase === 'play') {
      const pulse = 1 + Math.sin(time * 7) * 0.04;
      const blocked = !!s.verb.blocked;
      const setRing = (x: number, z: number, y: number, r: number) => { this.ring.position.set(x, z + 0.04, y); this.ring.scale.setScalar(r * pulse); ringOn = true; };
      switch (f.kind) {
        case 'bay': {
          const b = w.map.bays[f.id];
          if (b.nx || b.ny) {
            const hgt = b.levels * 0.78 - 0.06;
            this.frame.position.set(b.x + b.nx * 0.03, b.z + hgt / 2, b.y + b.ny * 0.03);
            this.frame.rotation.y = Math.atan2(b.nx, b.ny); this.frame.scale.set(b.len * pulse, hgt * pulse, 1);
            frameOn = true;
          } else setRing(b.x, b.z, b.y, Math.min(1.15, b.len / 2 + 0.25));
          break;
        }
        case 'item': { const it = w.items[f.id]; setRing(it.x, it.z, it.y, 0.42); break; }
        case 'drop': { const d = w.drops.find(o => o.id === f.id); if (d) setRing(d.x, 0, d.y, 0.5); break; }
        case 'handle': { const c = w.carts[f.id]; handlePos(c, hp); setRing(hp.x, c.z, hp.y, 0.36); break; }
        case 'side': { const c = rs.carts[f.id]; setRing(c.x, c.z, c.y, 0.8); break; }
        case 'bin': case 'piece': { const p = w.pieces[f.id]; setRing(p.x, 0, p.y, Math.max(p.x1 - p.x0, p.y1 - p.y0) / 2 + 0.25); break; }
        case 'rack': { const sp = w.map.spawns[f.id]; setRing(sp.rackX, 0, sp.rackY, 1.0); break; }
        case 'ride': { const r = rs.rides[f.id]; setRing(r.x, r.z, r.y, 1.0); break; }
      }
      const col = blocked ? _c.setRGB(2.4, 0.25, 0.2) : _c.setRGB(2.6, 2.0, 0.1);
      (this.ring.material as THREE.MeshBasicMaterial).color.copy(col); (this.frame.material as THREE.MeshBasicMaterial).color.copy(col);
    }
    this.ring.visible = ringOn; this.frame.visible = frameOn;

    // caster chevron: where the cart is being steered, not just where it points
    {
      const sp = me >= 0 ? w.shoppers[me] : null;
      const c = sp && sp.state === 'cart' && sp.cartId >= 0 ? w.carts[sp.cartId] : null;
      this.steer.visible = !!c && w.ms.phase === 'play';
      if (c) {
        const p = rs.carts[c.id];
        this.steerA += (c.steer * 0.55 - this.steerA) * Math.min(1, dt * 14);
        const a = p.yaw + this.steerA, f = 1.02;
        this.steer.position.set(p.x + Math.cos(p.yaw) * f + Math.cos(a) * 0.32, p.z + 0.03, p.y + Math.sin(p.yaw) * f + Math.sin(a) * 0.32);
        this.steer.rotation.y = -a;
        (this.steer.material as THREE.MeshBasicMaterial).opacity = 0.35 + 0.55 * Math.min(1, Math.abs(c.speed) / 4 + Math.abs(c.steer));
      }
    }

    // retag dials above carts being claimed
    let dn = 0;
    for (const c of w.carts) {
      if (c.thief < 0 || dn >= this.dials.length) continue;
      const th = w.shoppers[c.thief];
      if (!th.act || th.act.kind !== 'retag' || th.act.a !== c.id) continue;
      const d = this.dials[dn++], p = rs.carts[c.id];
      d.visible = true; d.position.set(p.x, p.z + 1.75, p.y); d.quaternion.copy(camQ);
      const mat = d.material as THREE.ShaderMaterial;
      mat.uniforms.uK.value = clamp(th.act.t / th.act.dur, 0, 1);
      (mat.uniforms.uCol.value as THREE.Color).copy(c.owner === me ? _c.setRGB(1, 0.2, 0.16) : contestantColor(c.thief));
    }
    for (; dn < this.dials.length; dn++) this.dials[dn].visible = false;
    void UP; void T;
  }

  dispose() {
    for (const t of this.wordTex.values()) t.dispose();
    for (const d of this.disposables) d.dispose();
    for (const pc of this.pieces.values()) pc.g.traverse(o => (o as THREE.Mesh).geometry?.dispose());
    for (const im of [this.chips, this.puffs, this.stars, this.darts, this.balls]) { im.geometry.dispose(); (im.material as THREE.Material).dispose(); im.dispose(); }
    this.pieceMat.dispose();
  }
}

function bracketTex(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);
  g.strokeStyle = '#fff'; g.lineWidth = 7; g.lineCap = 'square';
  const L = 30, P = 5;
  for (const [x, y, sx, sy] of [[P, P, 1, 1], [128 - P, P, -1, 1], [P, 128 - P, 1, -1], [128 - P, 128 - P, -1, -1]]) { g.beginPath(); g.moveTo(x + sx * L, y); g.lineTo(x, y); g.lineTo(x, y + sy * L); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  return t;
}
