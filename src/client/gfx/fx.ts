// Props and effects that hang off match state: build pieces, the build ghost, dropped gadgets, projectiles,
// focus highlights, retag dials, particles and comic impact words.
import * as THREE from 'three';
import type { World } from '../../sim/world';
import type { SimEvent, Piece, Shopper } from '../../sim/state';
import { launchVz, newArc, trace } from '../../sim/ramps';
import { ITEMS, PIECES, TICK, T, PieceKind } from '../../sim/defs';
import { footprint, handlePos } from '../../sim/interact';
import { clamp } from '../../sim/util';
import { Batch, applyCutout } from './batch';
import { contestantColor, DISPLAY_FONT } from './textures';
import { buildShowRamp } from './jumpset';
import type { Interp } from './interp';
import { GUNK, trickKind, type ActorsGfx } from './actors';
import { CEIL } from './store';
import { GlowPool, RingPool, CardboardPool, litPuffMaterial, SPARK, DOT, GLINT, FLASH } from './particles';
import { TIERS, HEAVY, KO, type Hit } from './impact';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const UP = new THREE.Vector3(0, 1, 0);
const _hp = new THREE.Vector3(), _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const fp = { x0: 0, y0: 0, x1: 0, y1: 0 }, hp = { x: 0, y: 0 };
const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];

export interface Feedback { shake(a: number): void; hitFlash(a: number): void; }

const WORDS = ['POW!', 'BONK!', 'THWIP!', 'BOING!', 'CRASH!', 'SPILL!', 'TAGGED!', 'K.O.!', 'BLOCK!', 'SNATCH!', 'BUILT!', 'OOF!', 'SMASH!', 'RESTOCK!'] as const;
type Word = typeof WORDS[number];

// Comic words read as printed stickers slapped on the scene: chunky display type, a thick ink outline, a stepped
// drop "extrusion" down and to the right, and a fill that is lighter at the top.
const shade = (hex: string, to: string, k: number) => '#' + new THREE.Color(hex).lerp(new THREE.Color(to), k).getHexString();
// The ink silhouette (outline and body) is rasterised once on a scratch canvas and stamped down the extrusion:
// three text rasters per word instead of twenty, so a word's first appearance costs about what the old flat one did.
let inkCanvas: HTMLCanvasElement | null = null;
function wordTex(text: string, fill: string): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 208;
  const g = c.getContext('2d')!;
  let size = 148;
  g.font = `${size}px ${DISPLAY_FONT}`;
  const wide = g.measureText(text).width;
  if (wide > 430) { size = Math.floor(size * 430 / wide); g.font = `${size}px ${DISPLAY_FONT}`; }
  const ink = inkCanvas ??= document.createElement('canvas');
  ink.width = 512; ink.height = 208; // also clears it and resets its state
  const k = ink.getContext('2d')!;
  k.font = g.font; k.textAlign = 'center'; k.textBaseline = 'middle';
  k.translate(250, 98); k.rotate(-0.07);
  k.lineJoin = 'round'; k.lineCap = 'round';
  k.strokeStyle = k.fillStyle = '#0b0c0f'; k.lineWidth = 23;
  k.strokeText(text, 0, 0); k.fillText(text, 0, 0);
  // down and to the right along the word's own tilt
  for (let i = 8; i >= 0; i--) g.drawImage(ink, i * 1.26, i * 1.47);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.translate(250, 98); g.rotate(-0.07);
  const grad = g.createLinearGradient(0, -size * 0.42, 0, size * 0.42);
  grad.addColorStop(0, shade(fill, '#ffffff', 0.55)); grad.addColorStop(0.45, fill); grad.addColorStop(1, shade(fill, '#000000', 0.2));
  g.fillStyle = grad; g.fillText(text, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const MAXC = 520, MAXP = 220;
// brawling pools
const MAXPUD = 56, MARB_PER = 16, MAXMARB = MARB_PER * 12, MAXGUNKP = 24, MAXSTREAK = 56, MAXSKID = 120, NDUMP = 4, NSPILL = 28;
const NOZZLE_Y = 5.4;
const MAXDEB = 8, DEB_LIFE = 1.1, BAT_FOAM = 0x7fd13b, NOODLE_FOAM = 0xff3fa4;
const MARBLE_COLS = [0x7fe3ff, 0xff5a4f, 0xf5f5f5, 0xffd23a, 0x8dff7a, 0xc48bff];
const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

// An irregular domed splat: a lobed disc with a few satellite droplets. Unit radius, lying on y = 0.
function splatGeo(): THREE.BufferGeometry {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const hi = new THREE.Color(0x8dff4a), mid = new THREE.Color(GUNK), rim = new THREE.Color(0x238c0c), gl = new THREE.Color(0xe4ffd0);
  const put = (x: number, y: number, z: number, c: THREE.Color) => { pos.push(x, y, z); col.push(c.r, c.g, c.b); };
  // rings: [radius fraction, height fraction, colour]
  const disc = (cx: number, cz: number, rad: number, lob: number, seed: number, h: number, seg: number, rings: [number, number, THREE.Color][], centre: THREE.Color, y0 = 0) => {
    const base = pos.length / 3;
    put(cx, y0 + h, cz, centre);
    const R = (a: number) => rad * (1 + lob * (0.5 * Math.sin(a * 3 + seed) + 0.3 * Math.sin(a * 5 + seed * 2.1) + 0.2 * Math.sin(a * 8 + seed * 0.7)));
    for (const [rf, hf, c] of rings) for (let i = 0; i < seg; i++) { const a = (i / seg) * Math.PI * 2, r = R(a) * rf; put(cx + Math.cos(a) * r, y0 + h * hf, cz + Math.sin(a) * r, c); }
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg; idx.push(base, base + 1 + j, base + 1 + i);
      for (let k = 0; k + 1 < rings.length; k++) { const a = base + 1 + k * seg, b = a + seg; idx.push(a + i, a + j, b + j, a + i, b + j, b + i); }
    }
  };
  disc(0, 0, 0.84, 0.2, 1.3, 0.04, 40, [[0.6, 0.9, hi], [0.9, 0.6, mid], [1, 0, rim]], hi);
  for (let i = 0; i < 7; i++) { const a = i * 0.9 + 0.4, d = 0.93 + 0.1 * Math.sin(i * 2.7); disc(Math.cos(a) * d, Math.sin(a) * d, 0.05 + 0.05 * Math.abs(Math.sin(i * 1.9)), 0.12, i, 0.022, 10, [[0.6, 0.8, mid], [1, 0, rim]], hi); }
  // painted gloss: a couple of pale streaks riding on top
  for (const [gx, gz, gr] of [[-0.28, -0.22, 0.13], [0.1, -0.38, 0.06], [0.3, 0.22, 0.08]]) disc(gx, gz, gr, 0.35, gx * 9, 0.004, 10, [[1, 0, hi]], gl, 0.04);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

interface Dump { chase: boolean; g: THREE.Group; pipe: THREE.Mesh; nozzle: THREE.Mesh; col: THREE.Mesh; crown: THREE.Mesh; t: number; id: number; x: number; y: number; hit: boolean; }

export class FxGfx {
  group = new THREE.Group();
  private me = 0;
  // particles
  private chips: THREE.InstancedMesh; private cp = new Float32Array(MAXC * 3); private cv = new Float32Array(MAXC * 3); private cl = new Float32Array(MAXC); private cs = new Float32Array(MAXC); private cr = new Float32Array(MAXC); private ci = 0;
  private puffs: THREE.InstancedMesh; private pp = new Float32Array(MAXP * 3); private pv = new Float32Array(MAXP * 3); private pl = new Float32Array(MAXP); private pm = new Float32Array(MAXP); private ps = new Float32Array(MAXP); private pi = 0;
  private stars: THREE.InstancedMesh;
  private words: { sp: THREE.Sprite; t: number; x: number; y: number; z: number; prio: number; life: number; rot: number; side: number }[] = [];
  /** the picture in CSS pixels, and the parts of it the HUD is using: words keep off those */
  readonly screen = { w: 1280, h: 720, rects: [] as { x0: number; y0: number; x1: number; y1: number }[] };
  private scrapAt = -99; private meAt = new THREE.Vector3(1e9, 0, 0);
  private puffA: THREE.InstancedBufferAttribute;
  // impacts (see impacts()): additive glow sprites, shock rings, cardboard debris, squash springs per shopper
  private glow = new GlowPool(360);
  private ringP = new RingPool(16);
  private board = new CardboardPool(84);
  private sq: Float32Array; private sqv: Float32Array;
  private bright: number[] = []; // real times of recent bright flashes (no more than three a second)
  private rclock = 0;
  /** reduce motion: no impact flashes, gentler word pops */
  calm = false;
  private wordTex = new Map<string, THREE.Texture>();
  // props
  private darts: THREE.InstancedMesh; private balls: THREE.InstancedMesh;
  private drops = new Map<number, THREE.Group>();
  // the ring under a dropped gadget: one geometry and one material for all of them, freed with the match
  private haloGeo = new THREE.RingGeometry(0.34, 0.4, 28).rotateX(-Math.PI / 2);
  private haloMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.7, 0.1), transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false });
  private pieces = new Map<number, { g: THREE.Group; hitT: number }>();
  private pieceMat: THREE.Material;
  private flatBy = -1; private flatAt = -9; // whose cart last landed on somebody
  private ghost: THREE.Mesh; private ghostEdge: THREE.LineSegments; private ghostGeo: THREE.BufferGeometry[] = []; private ghostArrow: THREE.Mesh;
  // a jump drawn out: the flight as a dotted line and a ring where it comes down
  private arc = newArc(); private arcDots: THREE.InstancedMesh; private landRing: THREE.Mesh;
  private ring: THREE.Mesh; private frame: THREE.Mesh;
  private steer: THREE.Mesh; private steerA = 0;
  private dials: THREE.Mesh[] = [];
  private emitT = 0;
  private disposables: { dispose(): void }[] = [];
  // hazards and gunk
  private puddles!: THREE.InstancedMesh; private marbles!: THREE.InstancedMesh; private gunkProj!: THREE.InstancedMesh;
  private skit = new Map<number, { k: number; v: number }>();
  private spills: { x: number; y: number; r: number; age: number; life: number }[] = [];
  private dumps: Dump[] = []; private dumpAt = new Map<number, number>(); private clock = 0;
  // streaks, rings, skid marks
  private streaks!: THREE.InstancedMesh; private sp = new Float32Array(MAXSTREAK * 3); private sd = new Float32Array(MAXSTREAK * 3); private sl = new Float32Array(MAXSTREAK); private sm = new Float32Array(MAXSTREAK); private slen = new Float32Array(MAXSTREAK); private si2 = 0;
  private skids!: THREE.InstancedMesh; private kx = new Float32Array(MAXSKID * 5); private kl = new Float32Array(MAXSKID); private km = new Float32Array(MAXSKID); private ki = 0;
  private boostFx: number[] = [];
  // snapped foam: the two halves of a worn-out bat or noodle
  private debris!: THREE.InstancedMesh;
  private deb: { t: number; x: number; y: number; z: number; vx: number; vy: number; vz: number; ax: number; az: number; a: number; w: number; sx: number; sy: number }[] = [];
  private lastRam = -9; private lastImpact = { tick: -9, slot: -1 };

  constructor(w: World, private actors: ActorsGfx) {
    const quad = new THREE.PlaneGeometry(1, 1);
    // chips are physical bits (confetti, foam, gunk, card): lit, so they flicker as they tumble
    this.chips = new THREE.InstancedMesh(quad, new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), MAXC);
    this.chips.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXC * 3).fill(1), 3);
    // dust puffs are shaded like little spheres lit from above (see particles.ts)
    const puffGeo = new THREE.PlaneGeometry(1, 1);
    this.puffA = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 2), 2); this.puffA.setUsage(THREE.DynamicDrawUsage);
    puffGeo.setAttribute('aPuff', this.puffA);
    this.puffs = new THREE.InstancedMesh(puffGeo, litPuffMaterial(), MAXP);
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
    this.initBrawl(w);
    this.group.add(this.glow.mesh, this.ringP.mesh, this.board.mesh);
    this.board.mesh.castShadow = true;
    this.sq = new Float32Array(w.shoppers.length); this.sqv = new Float32Array(w.shoppers.length);

    this.pieceMat = applyCutout(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68 }));

    // build ghost
    this.ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: 0xf5c400, transparent: true, opacity: 0.28, depthWrite: false, toneMapped: false }));
    this.ghostEdge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0)), new THREE.LineBasicMaterial({ color: 0xf5c400, toneMapped: false }));
    { // the ramp's own ghost: a wedge, low end at +z, so which way it throws is plain before it is built
      const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), a = g.getAttribute('position'); for (let i = 0; i < a.count; i++) if (a.getZ(i) > 0 && a.getY(i) > 0.5) a.setY(i, 0.04);
      this.ghostGeo = [this.ghost.geometry, this.ghostEdge.geometry, g, new THREE.EdgesGeometry(g)];
    }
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
    this.arcDots = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.055, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), 32);
    this.arcDots.frustumCulled = false; this.arcDots.renderOrder = 8;
    this.landRing = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }));
    this.landRing.renderOrder = 8; this.arcDots.visible = this.landRing.visible = false;
    this.group.add(this.ghost, this.ghostEdge, this.ghostArrow, this.ring, this.frame, this.arcDots, this.landRing);
    // retag dials
    for (let i = 0; i < 4; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: { uK: { value: 0 }, uCol: { value: new THREE.Color(1, 1, 1) } }, transparent: true, depthWrite: false, depthTest: false,
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `uniform float uK; uniform vec3 uCol; varying vec2 vUv;
          float seg(vec2 p, vec2 a, vec2 b){ vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }
          float cart(vec2 p){ float t = (p.y + 0.055) / 0.14, e = 0.008;
            float b = smoothstep(-e, e, p.y + 0.055) * (1.0 - smoothstep(0.085 - e, 0.085 + e, p.y)) * smoothstep(-e, e, p.x - mix(-0.075, -0.115, t)) * (1.0 - smoothstep(-e, e, p.x - mix(0.13, 0.17, t)));
            float h = min(seg(p, vec2(-0.2, 0.135), vec2(-0.135, 0.135)), seg(p, vec2(-0.135, 0.135), vec2(-0.075, -0.055)));
            float w = min(length(p - vec2(-0.045, -0.115)), length(p - vec2(0.1, -0.115)));
            return max(b, max(1.0 - smoothstep(0.014, 0.024, h), 1.0 - smoothstep(0.024, 0.034, w))); }
          void main(){ vec2 c = vUv - 0.5; float r = length(c) * 2.0; float a = atan(c.x, c.y) / 6.2831853 + 0.5;
            float ringm = smoothstep(0.76, 0.8, r) * (1.0 - smoothstep(0.94, 0.98, r));
            float bg = (1.0 - smoothstep(0.96, 1.0, r));
            vec3 col = mix(vec3(0.05), a < uK ? uCol : vec3(0.28), ringm);
            col = mix(col, vec3(1.0), cart(c));
            gl_FragColor = vec4(col, bg * 0.92); }`,
      });
      const d = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.7), mat); d.visible = false; d.renderOrder = 9;
      this.dials.push(d); this.group.add(d);
    }
    for (let i = 0; i < 10; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: false }));
      sp.visible = false; sp.renderOrder = 10;
      this.words.push({ sp, t: 9, x: 0, y: 0, z: 0, prio: 0, life: 1, rot: 0, side: 1 }); this.group.add(sp);
    }
  }

  // ---------- brawling: hazards, gunk, streaks ----------
  private initBrawl(w: World) {
    const sh = this.actors.sh;
    const gunkFloor = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.1, metalness: 0, envMapIntensity: 1.2, emissive: 0x123604, emissiveIntensity: 0.35, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.puddles = new THREE.InstancedMesh(splatGeo(), gunkFloor, MAXPUD);
    this.puddles.receiveShadow = true; this.puddles.renderOrder = 2;
    this.marbles = new THREE.InstancedMesh(new THREE.SphereGeometry(0.038, 10, 8), new THREE.MeshStandardMaterial({ roughness: 0.04, metalness: 0.25, envMapIntensity: 2.4 }), MAXMARB);
    this.marbles.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXMARB * 3).fill(1), 3);
    for (let i = 0; i < MAXMARB; i++) this.marbles.setColorAt(i, _c.set(MARBLE_COLS[i % MARBLE_COLS.length]));
    this.gunkProj = new THREE.InstancedMesh(sh.balloon, sh.gunkM, MAXGUNKP);
    this.gunkProj.castShadow = true;
    this.streaks = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }), MAXSTREAK);
    this.streaks.renderOrder = 5;
    this.skids = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), MAXSKID);
    this.skids.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXSKID * 3).fill(0), 3);
    this.skids.renderOrder = 2;
    const foam = new THREE.CapsuleGeometry(0.08, 0.26, 4, 10);
    this.debris = new THREE.InstancedMesh(foam, new THREE.MeshStandardMaterial({ roughness: 0.6 }), MAXDEB);
    this.debris.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXDEB * 3).fill(1), 3);
    this.debris.castShadow = true; this.debris.frustumCulled = false; this.debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debris.count = 0; this.group.add(this.debris);
    for (let i = 0; i < MAXDEB; i++) this.deb.push({ t: 9, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ax: 1, az: 0, a: 0, w: 0, sx: 1, sy: 1 });
    for (const im of [this.puddles, this.marbles, this.gunkProj, this.streaks, this.skids]) {
      im.frustumCulled = false; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < im.count; i++) im.setMatrixAt(i, ZERO);
      im.count = 0; this.group.add(im);
    }
    this.streaks.count = MAXSTREAK; this.skids.count = MAXSKID;
    // gunk dumpers: a nozzle on a drop pipe, the pour, and the splash crown
    const metal = new THREE.MeshStandardMaterial({ color: 0x2b2f38, roughness: 0.45, metalness: 0.6 });
    const crownM = new THREE.MeshStandardMaterial({ color: GUNK, roughness: 0.1, emissive: 0x123604, emissiveIntensity: 0.5, side: THREE.DoubleSide });
    const pipeGeo = new THREE.CylinderGeometry(0.07, 0.07, 1, 8).translate(0, 0.5, 0);
    const nozGeo = new THREE.CylinderGeometry(0.16, 0.5, 0.42, 16, 1, true).translate(0, 0.21, 0);
    // the pour: helical ridges on the column, so spinning it reads as gunk running downwards
    const colGeo = new THREE.CylinderGeometry(1, 1.3, 1, 18, 28, true).translate(0, -0.5, 0);
    {
      const p = colGeo.getAttribute('position'), cols = new Float32Array(p.count * 3), lo = new THREE.Color(0x2fae14), hi = new THREE.Color(0xa4ff5c);
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x);
        const ridge = 0.5 + 0.5 * Math.sin(a * 2 + y * 30) * (0.6 + 0.4 * Math.sin(a * 3 - y * 17)), k = 1 + 0.22 * (ridge - 0.5);
        p.setXYZ(i, x * k, y, z * k);
        _c.copy(lo).lerp(hi, ridge); cols[i * 3] = _c.r; cols[i * 3 + 1] = _c.g; cols[i * 3 + 2] = _c.b;
      }
      colGeo.setAttribute('color', new THREE.BufferAttribute(cols, 3)); colGeo.computeVertexNormals();
    }
    const colM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.14, envMapIntensity: 1.3, emissive: 0x123604, emissiveIntensity: 0.3 });
    const crownGeo = new THREE.CylinderGeometry(1.3, 0.75, 0.5, 18, 1, true).translate(0, 0.25, 0);
    for (let i = 0; i < NDUMP; i++) {
      const g = new THREE.Group();
      const pipe = new THREE.Mesh(pipeGeo, metal), nozzle = new THREE.Mesh(nozGeo, metal), col = new THREE.Mesh(colGeo, colM.clone()), crown = new THREE.Mesh(crownGeo, crownM);
      (nozzle.material as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
      g.add(pipe, nozzle, col, crown); g.visible = false; this.group.add(g);
      this.dumps.push({ chase: false, g, pipe, nozzle, col, crown, t: 9, id: -1, x: 0, y: 0, hit: false });
    }
    for (let i = 0; i < NSPILL; i++) this.spills.push({ x: 0, y: 0, r: 1, age: 99, life: 0 });
    for (const s of w.shoppers) this.boostFx[s.id] = 9;
    this.disposables.push(gunkFloor, metal, crownM, colM, pipeGeo, nozGeo, colGeo, crownGeo);
  }
  private streak(x: number, y: number, z: number, dx: number, dy: number, dz: number, len: number, life: number) {
    const i = this.si2 = (this.si2 + 1) % MAXSTREAK, k = i * 3;
    this.sp[k] = x; this.sp[k + 1] = y; this.sp[k + 2] = z; this.sd[k] = dx; this.sd[k + 1] = dy; this.sd[k + 2] = dz; this.sl[i] = this.sm[i] = life; this.slen[i] = len;
  }
  // speed lines trailing something that moves along (dirX, dirZ) in render space
  private speedLines(x: number, y: number, z: number, dirX: number, dirZ: number, n: number, spread = 0.5) {
    for (let i = 0; i < n; i++) {
      const o = (Math.random() - 0.5) * 2 * spread, h = 0.25 + Math.random() * 1.3, back = 0.3 + Math.random() * 0.9;
      this.streak(x - dirX * back - dirZ * o, y + h, z - dirZ * back + dirX * o, dirX, 0, dirZ, 0.7 + Math.random() * 0.9, 0.16 + Math.random() * 0.12);
    }
  }
  /** the jump ahead of us: while placing a ramp (from its lip, at a dash) and while in the air (from here) */
  private drawJump(w: World, s: Shopper | undefined, time: number) {
    const a = this.arc; let on = false, dots = false;
    const o = s && s.state === 'cart' ? w.carts[s.cartId] : s && s.state === 'ride' ? w.rides[s.rideId] : null;
    if (o && o.fly > 0) { trace(w, o.x, o.y, o.z, o.vx, o.vy, o.vz, a); on = true; }
    else if (s && s.state === 'foot' && s.preview && ITEMS[w.items[s.preview.item].kind].build === 'ramp') {
      const pv = s.preview, d = (pv.rot + 1) % 4, ux = [1, 0, -1, 0][d], uy = [0, 1, 0, -1][d], c = s.cartId >= 0 ? w.carts[s.cartId] : null, v = T.rampTop - 0.3, half = PIECES.ramp.d / 2;
      trace(w, pv.x + ux * half, pv.y + uy * half, PIECES.ramp.top, ux * v, uy * v, launchVz(v, c ? w.bulkOf(c.items) / T.cartCap : 0), a); on = dots = true;
    }
    this.landRing.visible = on; this.arcDots.visible = dots;
    if (!on) return;
    const m = this.landRing.material as THREE.MeshBasicMaterial, bad = a.wall, k = a.n - 1;
    m.color.setHex(bad ? 0xd5202c : dots ? 0xf5c400 : 0xffffff);
    this.landRing.position.set(a.x, bad ? Math.max(0.05, a.pts[k * 3 + 1]) : w.groundAt(a.x, a.y, 1.2, true) + 0.05, a.y);
    this.landRing.scale.setScalar(bad ? 0.7 : T.slamR * (1 + Math.sin(time * 9) * 0.03));
    if (!dots) return;
    (this.arcDots.material as THREE.MeshBasicMaterial).color.setHex(bad ? 0xd5202c : 0xf5c400);
    const run = (time * 10) % 2; let n = 0; // the dots run along it, the way the cart will
    for (let i = run; i < k && n < 32; i += 2) { const j = Math.floor(i), f = i - j; _p.set(a.pts[j * 3] + (a.pts[j * 3 + 3] - a.pts[j * 3]) * f, a.pts[j * 3 + 1] + (a.pts[j * 3 + 4] - a.pts[j * 3 + 1]) * f + 0.35, a.pts[j * 3 + 2] + (a.pts[j * 3 + 5] - a.pts[j * 3 + 2]) * f); this.arcDots.setMatrixAt(n++, _m.makeTranslation(_p.x, _p.y, _p.z)); }
    this.arcDots.count = n; this.arcDots.instanceMatrix.needsUpdate = true;
  }
  private ringFx(x: number, y: number, z: number, r0: number, r1: number, life: number, col: THREE.ColorRepresentation, floor: boolean, width = 0.3) {
    this.ringP.spawn(x, y, z, r0, r1, life, col, floor, width);
  }
  private skid(x: number, z: number, yaw: number, len: number, width: number, col: THREE.ColorRepresentation, life = 5) {
    const i = this.ki = (this.ki + 1) % MAXSKID, k = i * 5;
    this.kx[k] = x; this.kx[k + 1] = z; this.kx[k + 2] = yaw; this.kx[k + 3] = len; this.kx[k + 4] = width;
    this.kl[i] = this.km[i] = life;
    this.skids.setColorAt(i, _c.set(col)); if (this.skids.instanceColor) this.skids.instanceColor.needsUpdate = true;
  }
  private spill(x: number, y: number, r: number, life: number) {
    let best = this.spills[0];
    for (const sp of this.spills) if (sp.age - sp.life > best.age - best.life) best = sp;
    best.x = x; best.y = y; best.r = r; best.age = 0; best.life = life;
  }
  // the show's signature: whoever goes down gets gunked from the ceiling
  // chase: the whole tank, called down by the cord. It follows its victim until it lands, on the simulation's cue.
  /** the staged ending: pours are solid (nobody has to see through them), and only the show's own confetti falls */
  staged = false;
  /** A jump cut: words, pours and everything thrown in the air belong to the last shot. */
  cut() {
    for (const w of this.words) { w.sp.visible = false; w.t = 9; }
    for (const d of this.dumps) { d.g.visible = false; d.t = 9; }
    this.dumpAt.clear(); this.cl.fill(0); this.pl.fill(0);
  }
  /** One confetti cannon: a cone of paper fired up from (x, y) at height z, leaning (ux, uy). */
  cannon(x: number, y: number, z: number, ux: number, uy: number, n = 70) {
    if (this.calm) n = Math.round(n * 0.5);
    for (let i = 0; i < n; i++) {
      const sp = 6.5 + Math.random() * 5, a = Math.random() * 6.283, r = Math.random() * 1.7;
      _c.setHSL(Math.random(), 0.9, 0.55);
      this.chip(x, z, y, ux * sp * 0.4 + Math.cos(a) * r, sp, uy * sp * 0.4 + Math.sin(a) * r, 0.09 + Math.random() * 0.07, _c, 1.8 + Math.random() * 1.4);
    }
    this.puff(x, z + 0.2, y, ux, 2.2, uy, 0.7, 0.4, 0xffffff);
  }
  /** Paper drifting down over (x, y): call it every frame it should fall. */
  rain(x: number, y: number, z: number, r: number, n: number) {
    for (let i = 0; i < n; i++) { _c.setHSL(Math.random(), 0.9, 0.55); this.chip(x + (Math.random() - 0.5) * r * 2, z + Math.random(), y + (Math.random() - 0.5) * r * 2, (Math.random() - 0.5), -0.6, (Math.random() - 0.5), 0.09 + Math.random() * 0.06, _c, 2.2); }
  }
  private startDump(id: number, x: number, y: number, chase = false) {
    if (id < 0 && !chase) return;
    const last = this.dumpAt.get(id);
    if (!chase && last !== undefined && this.clock - last < 3.5) return;
    this.dumpAt.set(id, this.clock);
    let best = this.dumps[0];
    for (const d of this.dumps) if (d.t > best.t) best = d;
    best.t = chase ? 0.52 - T.dumpDelay : 0; best.chase = chase; best.id = id; best.x = x; best.y = y; best.hit = false; best.g.visible = true; best.g.scale.set(chase ? 1.7 : 1, 1, chase ? 1.7 : 1);
  }
  // cartoon impact stars: hot sparks that arc and fall, with a few twinkling glints among them
  private stars3(x: number, y: number, z: number, n: number, speed: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, sp = speed * (0.5 + Math.random() * 0.5), g = 0.78 + Math.random() * 0.2;
      if (i % 3 === 2) this.glow.spawn(GLINT, x, y, z, Math.cos(a) * sp * 0.55, 1 + Math.random() * speed * 0.5, Math.sin(a) * sp * 0.55, 0.15 + Math.random() * 0.08, 0.34 + Math.random() * 0.2, 2.5, 2.1 * g, 0.55, 5, 2);
      else this.glow.spawn(SPARK, x, y, z, Math.cos(a) * sp, 1 + Math.random() * speed * 0.7, Math.sin(a) * sp, 0.028 + Math.random() * 0.02, 0.28 + Math.random() * 0.24, 2.8, 2.3 * g, 0.6, 12, 0.8);
    }
  }
  /** hot metal sparks thrown out from a point (cart crashes, rams) */
  private sparks(x: number, y: number, z: number, n: number, speed: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, sp = speed * (0.4 + Math.random() * 0.8), hot = Math.random();
      this.glow.spawn(SPARK, x, y, z, Math.cos(a) * sp, 0.8 + Math.random() * speed * 0.6, Math.sin(a) * sp, 0.016 + Math.random() * 0.012, 0.14 + Math.random() * 0.22, 3.2, 2.1 + hot * 0.8, 0.7 + hot * 0.7, 14, 1.2);
    }
  }

  /**
   * The world side of tiered hits (impact.ts): a small flash at the point of contact, sparks thrown along the blow,
   * a shock ring, squash on the victim and a stretch on a heavy hitter. The camera side lives in the view.
   * Flashes are capped for photosensitivity: at most three bright ones in any second, never more than a fifth of
   * the frame, none at all with reduce motion. A hit with no point of contact (closing time, a hazard) gets no
   * flash, sparks or air ring: a knockout of that kind keeps only its floor ring.
   * follow: the shopper the chase camera looks over the shoulder of (-1 for none). Their own body sits between the
   * lens and a blow they land or take, so the flash and air ring of those are drawn in front of them.
   */
  impacts(hits: Hit[], w: World, rs: Interp, me: number, cam: THREE.Camera, follow = -1) {
    const pc = cam as THREE.PerspectiveCamera;
    for (const h of hits) {
      const f = TIERS[h.tier]; if (!f || !h.tier) continue;
      const v = rs.shoppers[h.b], vs = w.shoppers[h.b]; if (!v || !vs) continue;
      const a = h.a >= 0 && h.a !== h.b ? rs.shoppers[h.a] : null;
      let ux = h.ux, uy = h.uy;
      if (!ux && !uy && a && h.contact) { const dx = v.x - a.x, dy = v.y - a.y, d = Math.hypot(dx, dy) || 1; ux = dx / d; uy = dy / d; }
      // contact: the side of the victim facing the blow, chest high (render space)
      const px = v.x - ux * 0.3, pz = v.y - uy * 0.3, py = v.z + (vs.state === 'cart' ? 1.05 : 1.12);
      const near = h.a === me || h.b === me;
      if (h.contact) {
        // in front of the followed shopper: as far toward the lens as it takes to clear their chest by 0.55 m
        let pull = 0;
        const fp = follow >= 0 && (h.a === follow || h.b === follow) ? rs.shoppers[follow] : null;
        if (fp) pull = Math.max(0, cam.position.distanceTo(_p.set(px, py, pz)) - cam.position.distanceTo(_p.set(fp.x, fp.z + 1.1, fp.y)) + 0.55);
        if (!this.calm && f.flash > 0) {
          while (this.bright.length && this.rclock - this.bright[0] > 1) this.bright.shift();
          const bright = f.bright && this.bright.length < 3;
          if (bright) this.bright.push(this.rclock);
          const d = cam.position.distanceTo(_p.set(px, py, pz));
          const cap = 2 * d * Math.tan(THREE.MathUtils.degToRad(pc.fov || 70) / 2) * 0.2;
          const size = Math.min(f.flash * (bright ? 1 : 0.6), cap), k = bright ? 1 : 0.4;
          this.glow.spawn(FLASH, px, py, pz, 0, 0, 0, size, bright ? 0.15 : 0.1, 2.3 * k, 2.0 * k, 1.5 * k, 0, 0, pull);
          this.glow.spawn(DOT, px, py, pz, 0, 0, 0, size * 0.42, 0.08, 2.4 * k, 2.3 * k, 2.1 * k, 0, 0, pull);
        }
        const n = Math.round(f.sparks * (near ? 1 : 0.6));
        const base = ux || uy ? Math.atan2(uy, ux) : Math.random() * 6.283, spread = ux || uy ? 0.55 + 0.18 * h.tier : 3.2;
        for (let i = 0; i < n; i++) {
          const ang = base + (Math.random() - 0.5) * 2 * spread, sp = (2.6 + 1.6 * h.tier) * (0.45 + Math.random() * 0.75), hot = Math.random();
          this.glow.spawn(SPARK, px, py, pz, Math.cos(ang) * sp, (Math.random() - 0.2) * (1.6 + h.tier), Math.sin(ang) * sp, 0.02 + 0.006 * h.tier * Math.random(), 0.14 + Math.random() * 0.2, 3.0, 2.2 + hot * 0.6, 0.9 + hot * 0.7, 9, 1.6);
        }
        if (f.ring > 0) {
          // the air ring faces the lens; held to a third of the view so a close camera is not swallowed by it
          const d = cam.position.distanceTo(_p.set(px, py, pz)), cap = d * Math.tan(THREE.MathUtils.degToRad(pc.fov || 70) / 2) * 0.34;
          this.ringP.spawn(px, py, pz, 0.1, Math.min(f.ring, cap), 0.16 + 0.025 * h.tier, h.tier >= HEAVY ? _c.setRGB(1.25, 1.15, 0.92) : _c.setRGB(0.95, 0.9, 0.78), false, h.tier >= HEAVY ? 0.3 : 0.24, pull);
        }
      }
      if (h.tier >= KO) this.ringP.spawn(v.x, v.z + 0.05, v.y, 0.3, 2.9, 0.45, 0xffffff, true, 0.16);
      // squash the one who took it; a heavy hitter stretches into the follow-through
      if (h.b < this.sq.length) { this.sq[h.b] = Math.max(this.sq[h.b], f.squash); this.sqv[h.b] = 0; }
      if (h.tier >= HEAVY && h.a >= 0 && h.a < this.sq.length && h.a !== h.b) { this.sq[h.a] = Math.min(this.sq[h.a], -f.squash * 0.45); this.sqv[h.a] = 0; }
    }
  }

  /** sparkle and confetti: score pops, wins */
  private sparkle(x: number, y: number, z: number, glints: number, confetti: number, spread: number) {
    for (let i = 0; i < glints; i++) { const a = Math.random() * 6.283, sp = spread * (0.4 + Math.random() * 0.8); this.glow.spawn(GLINT, x, y, z, Math.cos(a) * sp, 1.2 + Math.random() * 1.8, Math.sin(a) * sp, 0.14 + Math.random() * 0.12, 0.45 + Math.random() * 0.35, 2.5, 2.1, 0.8, 2.6, 2.4); }
    for (let i = 0; i < confetti; i++) { const a = Math.random() * 6.283, sp = spread * (0.3 + Math.random() * 0.9); _c.setHSL(Math.random(), 0.9, 0.56); this.chip(x, y, z, Math.cos(a) * sp, 2.4 + Math.random() * 2.4, Math.sin(a) * sp, 0.07 + Math.random() * 0.04, _c, 1.4 + Math.random() * 0.8); }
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
  /**
   * A comic word. prio: 1 light (BAP!), 2 ordinary, 3 heavy (WHAM!), 4 knockout. One word per spot: a new word
   * within two metres of a showing one takes its place, unless that one popped in the last 0.3 s and is stronger,
   * in which case the new one is dropped.
   */
  private word(text: Word | string, x: number, y: number, z: number, fill = '#f5c400', scale = 1, slot = -1, prio = 2): number {
    // words are local colour: nothing pops for a scuffle three departments away
    if (this.camAt.x < 1e8 && Math.hypot(x - this.camAt.x, z - this.camAt.z) > 19) return -1;
    // in a scrap of our own, somebody else's is background noise (a knockout still counts)
    const away = this.meAt.x < 1e8 ? Math.hypot(x - this.meAt.x, z - this.meAt.z) : 0;
    if (away > 4.5 && prio < 4) { if (this.rclock - this.scrapAt < 3) return -1; scale *= 0.75; }
    let best = slot >= 0 ? this.words[slot] : null;
    if (!best) for (const wd of this.words) {
      if (!wd.sp.visible || Math.hypot(wd.x - x, wd.z - z) > 2 || Math.abs(wd.y - y) > 1.6) continue;
      if (wd.t <= 0.3 && prio < wd.prio) return -1;
      best = wd; break;
    }
    if (!best) { best = this.words[0]; for (const wd of this.words) if (wd.t > best.t) best = wd; }
    const key = text + fill;
    let tex = this.wordTex.get(key);
    if (!tex) { tex = wordTex(text, fill); this.wordTex.set(key, tex); }
    const mat = best.sp.material as THREE.SpriteMaterial;
    mat.map = tex; mat.needsUpdate = true;
    best.rot = (Math.random() - 0.5) * 0.28; mat.rotation = best.rot;
    best.t = 0; best.x = x; best.y = y; best.z = z; best.sp.userData.scale = scale;
    best.prio = prio; best.life = 0.78 + 0.1 * prio;
    best.side = away < 0.6 ? -1 : 1; // over the shoulder: ours to the left of us, theirs to the right of them
    best.sp.visible = true; best.sp.scale.set(0.001, 0.001, 1);
    return this.words.indexOf(best);
  }

  /** Beside the kid rather than across their face, and off anything the HUD is saying. */
  private clearOf(sp: THREE.Sprite, side: number, sc: number, d: number, wide: number, cam: THREE.PerspectiveCamera) {
    const e = cam.matrixWorld.elements, S = this.screen, px = S.w / wide; // pixels to the metre, out there
    const hw = 0.85 * sc * px, hh = 0.36 * sc * px;
    _p.copy(sp.position).project(cam);
    if (_p.z > 1) return;
    const x0 = (_p.x * 0.5 + 0.5) * S.w, y0 = (0.5 - _p.y * 0.5) * S.h;
    let x = x0 + side * hw * 0.75, y = y0;
    x = clamp(x, hw + 8, S.w - hw - 8); y = clamp(y, hh + 8, S.h - hh - 8);
    for (let k = 0; k < 3; k++) for (const r of S.rects) {
      if (x + hw < r.x0 || x - hw > r.x1 || y + hh < r.y0 || y - hh > r.y1) continue;
      // the shortest way out that leads toward the middle
      const dx = r.x0 + r.x1 < S.w ? r.x1 + hw + 6 - x : r.x0 - hw - 6 - x, dy = r.y0 + r.y1 < S.h ? r.y1 + hh + 6 - y : r.y0 - hh - 6 - y;
      if (Math.abs(dx) < Math.abs(dy)) x += dx; else y += dy;
    }
    const mx = (x - x0) / px, my = (y0 - y) / px;
    sp.position.x += e[0] * mx + e[4] * my; sp.position.y += e[1] * mx + e[5] * my; sp.position.z += e[2] * mx + e[6] * my;
  }

  /** What flies off a blow going home. Once: when it is seen to land, or, if nothing was shown of that, when the match says
   *  what came of it. */
  private smack(ev: SimEvent, k: string, step: number, rs: Interp) {
    const v = rs.shoppers[ev.b ?? -1], a = rs.shoppers[ev.a ?? -1]; if (!v) return;
    const dx = a ? a.x - v.x : 0, dy = a ? a.y - v.y : 0, d = Math.hypot(dx, dy) || 1, hx = v.x + (dx / d) * 0.28, hz = v.y + (dy / d) * 0.28;
    switch (k) {
      case 'jab': if (step < 3) { this.stars3(hx, v.z + 1.3, hz, 3, 2.2); this.puff(hx, v.z + 1.3, hz, 0, 0.3, 0, 0.28, 0.14, 0xffffff); } break;
      case 'haymaker': this.stars3(hx, v.z + 1.35, hz, 10, 3.6); break;
      case 'charge': this.stars3(v.x, v.z + 1.2, v.y, 10, 4); this.burst(v.x, v.z + 1.1, v.y, 8, 4, 0xffffff, 0.06); break;
      case 'tackle': this.stars3(v.x, v.z + 1.0, v.y, 12, 4.2); break;
      case 'bat': case 'homer': {
        const big = k === 'homer', known = ev.type === 'batHit', x = known ? ev.x! : v.x, y = known ? ev.y! : v.y;
        this.burst(x, 1.3, y, big ? 12 : 6, big ? 5 : 3.2, BAT_FOAM, 0.06); this.stars3(x, 1.4, y, big ? 12 : 5, big ? 4.5 : 2.8); break;
      }
      case 'noodle': this.burst(v.x, v.z + 1.25, v.y, 5, 2.6, 0xff6fbd, 0.05); this.puff(v.x, v.z + 1.25, v.y, 0, 0.3, 0, 0.32, 0.16, 0xffffff); break;
    }
  }

  // ---------- events ----------
  event(ev: SimEvent, w: World, rs: Interp, me: number, fb: Feedback) {
    this.me = me;
    { const m = me >= 0 ? rs.shoppers[me] : null; if (m) this.meAt.set(m.x, m.z, m.y); else this.meAt.x = 1e9; }
    if (ev.type === 'hurt' && me >= 0 && (ev.a === me || ev.b === me)) this.scrapAt = this.rclock;
    if (!this.fbShake) this.fbShake = (a: number) => fb.shake(a);
    const S = (id: number | undefined) => (id !== undefined && id >= 0 ? rs.shoppers[id] : null);
    const mine = (id: number | undefined) => id === me;
    switch (ev.type) {
      case 'grab': case 'pickup': {
        const it = w.items[ev.b!];
        if (it && ev.x !== undefined) { _c.setHSL(ITEMS[it.kind].hue / 360, 0.8, 0.6); for (let i = 0; i < 3; i++) this.chip(ev.x, (ev.z ?? 1) + 0.2, ev.y!, (Math.random() - 0.5) * 2, 1.5 + Math.random(), (Math.random() - 0.5) * 2, 0.05, _c, 0.6); }
        break;
      }
      case 'spill': { const c = rs.carts[ev.a!]; if (c) { this.burst(c.x, c.z + 0.9, c.y, 8, 4.5, 0xc9a26f); this.board.burst(c.x, c.z + 0.9, c.y, 6, 3.6, 2); this.dust(c.x, c.z + 0.2, c.y, 6, 1.6); this.word('SPILL!', c.x, c.z + 1.9, c.y, '#ffffff', 1.1); } break; }
      case 'shoveHit': { const v = S(ev.b); if (v) { this.dust(v.x, v.z + 1.1, v.y, 4, 1.2, 0.35); if (ev.n === 2 || mine(ev.b) || mine(ev.a)) this.word('OOF!', v.x, v.z + 2.4, v.y, '#ffffff', 0.8, -1, 2); } break; }
      case 'batHit': {
        // n 1 is the wound-up home-run swing
        // (the flash, sparks, ring, shake and hit-stop come from the hit's tier: see impacts())
        const big = ev.n === 1;
        if (!ev.felt) this.smack(ev, big ? 'homer' : 'bat', 0, rs);
        if (big) this.dust(ev.x!, 0.25, ev.y!, 8, 2.6, 0.6);
        this.word(big ? 'KA-BONK!' : 'BONK!', ev.x!, big ? 2.3 : 2.1, ev.y!, big && mine(ev.b) ? '#ff4136' : '#f5c400', big ? 1.45 : 1, -1, big ? 3 : 2);
        break;
      }
      case 'dartHit': {
        // foam dart: orange crumbs and a soft puff where it struck
        const z = ev.z ?? 1.2;
        if (ev.b !== undefined && ev.b >= 0) { this.burst(ev.x!, z, ev.y!, 5, 2, 0xff7a1a, 0.04); this.puff(ev.x!, z, ev.y!, 0, 0.3, 0, 0.26, 0.22, 0xffd8b0); if (mine(ev.b) || mine(ev.a)) this.word('THWIP!', ev.x!, 2.0, ev.y!, '#ffffff', 0.7, -1, 1); }
        else { this.puff(ev.x!, z, ev.y!, 0, 0.3, 0, 0.3, 0.3); this.burst(ev.x!, z, ev.y!, 3, 1.4, 0xff7a1a, 0.035); }
        break;
      }
      case 'ballHit': this.burst(ev.x!, ev.z ?? 1.2, ev.y!, 6, 3, 0xd5202c, 0.07); this.word('BOING!', ev.x!, 2.1, ev.y!, '#ffffff', 0.9, -1, 2); break;
      case 'ballBounce': this.puff(ev.x!, 0.15, ev.y!, 0, 0.4, 0, 0.35, 0.3); break;
      case 'ko': {
        this.burst(ev.x!, 1.2, ev.y!, 22, 5, null, 0.09); this.dust(ev.x!, 0.3, ev.y!, 8, 2.2, 0.7);
        this.word('K.O.!', ev.x!, 2.05, ev.y!, '#f5c400', 1.5, -1, 4);
        if (ev.b !== undefined) this.startDump(ev.b, ev.x!, ev.y!);
        break;
      }
      case 'impact': {
        this.burst(ev.x!, 1.0, ev.y!, 10, 4, 0xffffff, 0.07);
        // a ram this tick already said CRUNCH
        if (this.lastRam !== w.tick) this.lastImpact = { tick: w.tick, slot: this.word('POW!', ev.x!, 2.1, ev.y!, '#f5c400', 1.2, -1, 3) };
        break;
      }
      // ----- brawling -----
      case 'contact': this.smack(ev, ev.k!, ev.n ?? 1, rs); break;
      case 'jabHit': {
        const v = S(ev.b), n = ev.n ?? 1;
        if (!v) break;
        if (!ev.felt) this.smack(ev, n >= 3 ? 'haymaker' : 'jab', n, rs);
        const involved = mine(ev.a) || mine(ev.b);
        if (n >= 3) {
          this.dust(v.x, v.z + 0.2, v.y, 6, 2.0, 0.5);
          this.word('WHAM!', v.x, v.z + 2.4, v.y, mine(ev.b) ? '#ff4136' : '#f5c400', 1.3, -1, 3);
        } else if (involved) this.word(n === 2 ? 'BIFF!' : 'BAP!', v.x, v.z + 2.3, v.y, '#ffffff', 0.7, -1, 1);
        break;
      }
      case 'evade': {
        const v = S(ev.b); if (!v) break;
        if (mine(ev.a)) this.word('MISSED!', v.x, v.z + 2.2, v.y, '#ffffff', 0.95, -1, 3); else if (mine(ev.b)) { const o = S(ev.a); if (o) this.word('TOO SLOW!', o.x, o.z + 2.2, o.y, '#ffffff', 0.8, -1, 2); }
        break;
      }
      case 'chargeStart': { const v = S(ev.a); if (v) this.dust(v.x, v.z + 0.1, v.y, 4, 0.8, 0.3); break; }
      case 'chargeHit': {
        const v = S(ev.b); if (!v) break;
        if (!ev.felt) this.smack(ev, 'charge', 0, rs);
        this.dust(v.x, v.z + 0.2, v.y, 8, 2.6, 0.6);
        // n 1: the guard broke, and that already said CRACK!
        if (ev.n !== 1) this.word('BLAM!', v.x, v.z + 2.4, v.y, mine(ev.b) ? '#ff4136' : '#f5c400', 1.25, -1, 3);
        break;
      }
      case 'guardBreak': {
        const v = S(ev.b); if (!v) break;
        this.ringFx(v.x, v.z + 1.1, v.y, 0.3, 2.3, 0.34, 0xffffff, true); this.ringFx(v.x, v.z + 1.15, v.y, 0.2, 1.4, 0.22, 0xfff2b0, false);
        this.burst(v.x, v.z + 1.15, v.y, 12, 4.5, 0xffffff, 0.07);
        this.word('CRACK!', v.x, v.z + 2.45, v.y, mine(ev.b) ? '#ff4136' : '#ffffff', 1.15, -1, 3);
        break;
      }
      case 'tackle': { const v = S(ev.a); if (v) { this.dust(v.x, v.z + 0.12, v.y, 6, 1.8, 0.45); if (mine(ev.a)) fb.shake(0.12); } break; }
      case 'tackleHit': {
        const v = S(ev.b); if (!v) break;
        if (!ev.felt) this.smack(ev, 'tackle', 0, rs);
        this.dust(v.x, v.z + 0.2, v.y, 9, 2.6, 0.7);
        this.word('OOMPH!', v.x, v.z + 2.4, v.y, mine(ev.b) ? '#ff4136' : '#f5c400', 1.25, -1, 3);
        break;
      }
      case 'tackleMiss': {
        const v = S(ev.a), sh = ev.a !== undefined ? w.shoppers[ev.a] : null; if (!v || !sh) break;
        const cx = Math.cos(sh.yaw), cy = Math.sin(sh.yaw);
        this.dust(v.x + cx * 0.6, v.z + 0.1, v.y + cy * 0.6, 7, 1.8, 0.5); this.skid(v.x + cx * 0.2, v.y + cy * 0.2, sh.yaw, 1.5, 0.34, 0x30333a, 3.5);
        if (mine(ev.a)) { this.word('WHIFF!', v.x, v.z + 1.7, v.y, '#ffffff', 0.85); fb.shake(0.16); }
        break;
      }
      case 'knockdown': {
        const v = S(ev.a); if (!v) break;
        this.ringFx(v.x, v.z + 0.05, v.y, 0.3, 1.25, 0.28, 0xffffff, true, 0.2); this.dust(v.x, v.z + 0.12, v.y, 7, 2.2, 0.55);
        break;
      }
      case 'gadgetBreak': {
        // worn-out foam: crumbs at the hands, the two halves tumbling off, the kid left holding nothing
        const v = S(ev.a); if (!v) break;
        const noodle = ev.k === 'noodle', col = noodle ? NOODLE_FOAM : BAT_FOAM;
        const fx = Math.cos(v.yaw), fy = Math.sin(v.yaw), hx = v.x + fx * 0.45, hy = v.y + fy * 0.45, hz = v.z + 1.0;
        this.burst(hx, hz, hy, 14, 3.4, col, 0.05); this.burst(hx, hz, hy, 5, 2.4, 0xffffff, 0.035);
        for (let k = 0; k < 2; k++) {
          let d = this.deb[0];
          for (const o of this.deb) if (o.t > d.t) d = o;
          const sd = k ? 1 : -1, sp = 2.2 + Math.random() * 1.4;
          d.t = 0; d.x = hx; d.y = hz + 0.1; d.z = hy;
          d.vx = fx * sp * 0.6 - fy * sd * sp; d.vz = fy * sp * 0.6 + fx * sd * sp; d.vy = 3.2 + Math.random() * 1.6;
          const ra = Math.random() * 6.283; d.ax = Math.cos(ra); d.az = Math.sin(ra); d.a = Math.random() * 6.283; d.w = (9 + Math.random() * 8) * sd;
          d.sx = noodle ? 0.68 : 1; d.sy = noodle ? 1.5 : 1;
          this.debris.setColorAt(this.deb.indexOf(d), _c.set(col));
        }
        this.debris.instanceColor!.needsUpdate = true;
        this.word('SNAP!', hx, v.z + 2.35, hy, mine(ev.a) ? '#ff4136' : '#ffffff', mine(ev.a) ? 1.15 : 0.9);
        if (mine(ev.a)) fb.shake(0.22);
        break;
      }
      case 'hazardEnd': {
        // a spent hazard leaves with a small pop instead of blinking out
        if (ev.x === undefined || ev.y === undefined) break;
        if (ev.k === 'marbles') for (let i = 0; i < 6; i++) { const a = Math.random() * 6.283; this.chip(ev.x, 0.08, ev.y, Math.cos(a) * 2.2, 1.6 + Math.random() * 1.4, Math.sin(a) * 2.2, 0.045, _c.set(MARBLE_COLS[i % MARBLE_COLS.length]), 0.6); }
        else this.burst(ev.x, 0.1, ev.y, 5, 1.6, GUNK, 0.05);
        break;
      }
      case 'getUp': { const v = S(ev.a); if (v) this.dust(v.x, v.z + 0.1, v.y, 3, 1.2, 0.35); break; }
      case 'taunt': {
        const v = S(ev.a); if (!v) break;
        this.word(['NYAH!', 'WIGGLE!', 'FLEX!', 'HA HA!'][(ev.n ?? 0) & 3], v.x, v.z + 2.45, v.y, '#ffffff', 0.8);
        break;
      }
      case 'tauntDone': {
        const v = S(ev.a); if (!v) break;
        const col = contestantColor(ev.a!);
        for (let i = 0; i < 12; i++) { const a = Math.random() * 6.283; this.chip(v.x + Math.cos(a) * 0.4, v.z + 1.0 + Math.random(), v.y + Math.sin(a) * 0.4, Math.cos(a) * 0.8, 2.2 + Math.random() * 1.5, Math.sin(a) * 0.8, 0.06, col, 1.0); }
        if (mine(ev.a)) this.word('+' + T.tauntHeal, v.x, v.z + 2.3, v.y, '#f5c400', 0.8);
        break;
      }
      case 'crowdPay': {
        const v = S(ev.a); if (v && mine(ev.a)) this.word('+' + ev.n, v.x, v.z + 2.3, v.y, '#f5c400', 0.8);
        break;
      }
      case 'noodleHit': {
        const v = S(ev.b); if (!v) break;
        if (!ev.felt) this.smack(ev, 'noodle', 0, rs);
        if (mine(ev.a) || mine(ev.b)) this.word('THWAP!', v.x, v.z + 2.3, v.y, '#ffffff', 0.8, -1, 1);
        break;
      }
      case 'gunkSplat': {
        const x = ev.x!, y = ev.y!, z = ev.z ?? 0;
        this.burst(x, z + 0.25, y, 20, 4.2, GUNK, 0.09);
        for (let i = 0; i < 6; i++) { const a = i * 1.05 + Math.random() * 0.5; this.puff(x + Math.cos(a) * 0.3, z + 0.3, y + Math.sin(a) * 0.3, Math.cos(a) * 2.6, 0.9, Math.sin(a) * 2.6, 0.55, 0.38, 0x6ee83a); }
        this.ringFx(x, z + 0.06, y, 0.3, T.gunkRadius, 0.3, 0x9dff6a, true);
        // flung droplets land past the puddle's rim as small splats that dry off in a few seconds
        if (z < 0.6) for (let i = 0; i < 4; i++) { const a = Math.random() * 6.283, r = T.gunkRadius * (1.0 + Math.random() * 0.55); this.spill(x + Math.cos(a) * r, y + Math.sin(a) * r, 0.12 + Math.random() * 0.16, 2.4 + Math.random() * 2); }
        this.word('SPLAT!', x, z + 1.7, y, '#7dff3a', 1.1);
        const d = S(me); if (d) fb.shake(clamp(0.45 - Math.hypot(d.x - x, d.y - y) / 14, 0, 0.4));
        break;
      }
      case 'gunked': {
        const v = S(ev.a); if (!v) break;
        this.burst(v.x, v.z + 1.5, v.y, 12, 3, GUNK, 0.08);
        if (v.z < 0.5) for (let i = 0; i < 2; i++) this.spill(v.x + (Math.random() - 0.5) * 0.8, v.y + (Math.random() - 0.5) * 0.8, 0.14 + Math.random() * 0.1, 2.5 + Math.random());
        if (mine(ev.a)) fb.shake(0.35);
        break;
      }
      case 'marbles': {
        const x = ev.x!, y = ev.y!;
        for (let i = 0; i < 9; i++) { const a = Math.random() * 6.283; _c.set(MARBLE_COLS[i % MARBLE_COLS.length]); this.chip(x, 0.3, y, Math.cos(a) * 2.2, 1 + Math.random(), Math.sin(a) * 2.2, 0.04, _c, 0.5); }
        // glass catching the light as it scatters
        for (let i = 0; i < 6; i++) { const a = Math.random() * 6.283, sp = 1 + Math.random() * 1.8; this.glow.spawn(GLINT, x, 0.12, y, Math.cos(a) * sp, 0.6 + Math.random(), Math.sin(a) * sp, 0.12 + Math.random() * 0.06, 0.3 + Math.random() * 0.2, 2.0, 2.2, 2.5, 6, 3); }
        this.puff(x, 0.15, y, 0, 0.3, 0, 0.4, 0.3);
        break;
      }
      case 'slip': {
        const v = S(ev.a), sh = ev.a !== undefined ? w.shoppers[ev.a] : null; if (!v || !sh) break;
        const gunk = ev.k !== 'marbles', yaw = Math.hypot(sh.vx, sh.vy) > 0.5 ? Math.atan2(sh.vy, sh.vx) : sh.yaw, cx = Math.cos(yaw), cy = Math.sin(yaw);
        this.skid(v.x + cx * 0.5, v.y + cy * 0.5, yaw, 1.7, gunk ? 0.3 : 0.12, gunk ? 0x2f8a12 : 0x30333a, 4.5);
        this.skid(v.x + cx * 0.5 - cy * 0.16, v.y + cy * 0.5 + cx * 0.16, yaw, 1.2, gunk ? 0.14 : 0.1, gunk ? 0x2f8a12 : 0x30333a, 4.5);
        if (gunk) this.burst(v.x, v.z + 0.2, v.y, 10, 3, GUNK, 0.07); else for (const h of w.hazards) if (h.kind === 'marbles' && Math.hypot(h.x - v.x, h.y - v.y) < h.r + 1.2) { const sk = this.skit.get(h.id); if (sk) sk.v += 1.5; }
        this.dust(v.x, v.z + 0.1, v.y, 5, 1.8, 0.45);
        this.word('WHOOPS!', v.x, v.z + 2.35, v.y, mine(ev.a) ? '#ff4136' : '#ffffff', 1.0, -1, 3);
        break;
      }
      case 'ram': {
        const x = ev.x!, y = ev.y!, sp = (ev.n ?? 80) / 10, k = clamp((sp - 6) / 6, 0, 1);
        this.lastRam = w.tick;
        this.stars3(x, 1.0, y, 10 + Math.round(k * 8), 4 + k * 2); this.burst(x, 0.9, y, 8, 5, 0xd9dde2, 0.05); this.dust(x, 0.3, y, 8, 2.6, 0.7);
        this.ringFx(x, 0.06, y, 0.3, 1.8 + k * 0.6, 0.32, 0xffffff, true, 0.22);
        this.sparks(x, 0.55, y, 8 + Math.round(k * 10), 3 + k * 3);
        const a = S(ev.a); if (a) this.speedLines(x, 0, y, Math.cos(a.yaw), Math.sin(a.yaw), 8, 0.7);
        if (sp >= T.ramBig) {
          // full speed: boxes in the air, dust off the floor and a second ring chasing the first
          this.burst(x, 1.1, y, 16, 7, 0xc9a26f, 0.1); this.board.burst(x, 1.0, y, 12, 5.6, 4); this.dust(x, 0.2, y, 10, 3.6, 0.9);
          this.ringFx(x, 0.07, y, 0.6, 3.4, 0.5, 0xffd24a, true, 0.16);
          const d = S(me); if (d) fb.shake(clamp(0.9 - Math.hypot(d.x - x, d.y - y) / 13, 0, 0.75));
        }
        this.word(sp >= T.ramBig ? 'KER-SMASH!' : 'CRUNCH!', x, 2.2, y, mine(ev.b) ? '#ff4136' : '#f5c400', 1.25 + k * 0.35, this.lastImpact.tick === w.tick ? this.lastImpact.slot : -1, 3);
        break;
      }
      case 'bowl': {
        this.stars3(ev.x!, 1.0, ev.y!, 8, 3.4); this.dust(ev.x!, 0.2, ev.y!, 6, 2.4, 0.6); this.ringFx(ev.x!, 0.06, ev.y!, 0.3, 1.5, 0.28, 0xffffff, true, 0.2);
        this.word('BOWLED!', ev.x!, 2.2, ev.y!, mine(ev.b) ? '#ff4136' : '#ffffff', 1.05, -1, 3);
        break;
      }
      case 'strike': {
        const n = ev.n ?? 2;
        this.stars3(ev.x!, 1.3, ev.y!, 18, 5.5); this.burst(ev.x!, 1.4, ev.y!, 16, 5, 0xffc21a, 0.07); this.ringFx(ev.x!, 0.07, ev.y!, 0.4, 3, 0.45, 0xffd24a, true, 0.18);
        this.word(n > 3 ? 'WIPEOUT!' : n > 2 ? 'TRIPLE!' : 'STRIKE!', ev.x!, this.flatBy === ev.a && w.time - this.flatAt < 0.3 ? 4.1 : 3.0, ev.y!, '#f5c400', 1.7, -1, 5);
        if (mine(ev.a)) fb.shake(0.35);
        break;
      }
      case 'rattled': { const v = S(ev.a); if (v) { this.stars3(v.x, v.z + 1.6, v.y, 6, 2.2); if (mine(ev.a) || mine(ev.b)) this.word('WOOZY!', v.x, v.z + 2.6, v.y, mine(ev.a) ? '#ff4136' : '#ffffff', 0.85, -1, 2); } break; }
      case 'stagger': { const v = S(ev.a); if (v) this.dust(v.x, v.z + 0.1, v.y, 4, 1.6, 0.4); break; }
      case 'ballCatch': { const v = S(ev.a); if (v) { this.burst(v.x, (ev.z ?? 1.2), v.y, 8, 2.6, 0xffffff, 0.05); this.ringFx(v.x, ev.z ?? 1.2, v.y, 0.15, 0.9, 0.24, 0xffffff, false, 0.2); this.word('CAUGHT!', v.x, v.z + 2.5, v.y, mine(ev.b) ? '#ff4136' : '#f5c400', 1.15, -1, 4); } break; }
      case 'standGrab': { this.burst(ev.x!, 1.2, ev.y!, 7, 2.4, 0xf5c400, 0.05); if (mine(ev.a)) this.word('YOINK!', ev.x!, 2.1, ev.y!, '#f5c400', 0.95, -1, 2); break; }
      case 'standStock': this.puff(ev.x!, 0.95, ev.y!, 0, 0.5, 0, 0.42, 0.3); break;
      case 'boost': {
        const v = S(ev.a); if (!v || ev.a === undefined) break;
        this.boostFx[ev.a] = 0;
        const cx = Math.cos(v.yaw), cy = Math.sin(v.yaw);
        this.dust(v.x - cx * 0.4, v.z + 0.1, v.y - cy * 0.4, 6, 1.6, 0.5);
        if (mine(ev.a)) fb.shake(0.14);
        break;
      }
      case 'broadside': {
        this.burst(ev.x!, 0.9, ev.y!, 14, 6, 0xc9a26f, 0.1); this.burst(ev.x!, 0.9, ev.y!, 10, 5, 0xd9dde2, 0.05); this.dust(ev.x!, 0.3, ev.y!, 8, 2.4, 0.8);
        this.board.burst(ev.x!, 0.9, ev.y!, 10, 4.8, 3); this.sparks(ev.x!, 0.6, ev.y!, 10, 4.5);
        this.word('CRASH!', ev.x!, 2.3, ev.y!, '#f5c400', 1.5, -1, 3);
        const d = S(me); if (d) fb.shake(clamp(1.1 - Math.hypot(d.x - ev.x!, d.y - ev.y!) / 12, 0, 0.9));
        break;
      }
      case 'cartCrash': {
        const n = ev.n ?? 2;
        // a hard knock: wire on steel throws a few sparks, scuffed wheels leave a short mark
        if (n > 3.2) { this.dust(ev.x!, 0.4, ev.y!, 3, 1.2, 0.4); this.burst(ev.x!, 0.6, ev.y!, 3, 2.5, 0xd9dde2, 0.04); this.sparks(ev.x!, 0.45, ev.y!, 3 + Math.round(clamp((n - 3.2) / 4, 0, 1) * 9), 2.5 + n * 0.3); }
        const cc = ev.a !== undefined && ev.a >= 0 ? rs.carts[ev.a] : null;
        if (cc && n > 2.6) this.skid(cc.x, cc.y, cc.yaw + Math.PI / 2 * (Math.random() < 0.5 ? 1 : -1) * 0.35, 0.5 + Math.min(0.6, n * 0.06), 0.07, 0x23252b, 3.5);
        const my = w.shoppers[me]; if (my && my.state === 'cart' && my.cartId === ev.a) fb.shake(clamp(n * 0.06, 0.05, 0.5));
        break;
      }
      case 'cartLand': {
        // off a ramp it comes down like a filing cabinet; a hop off a kerb is only dust
        const x = ev.x ?? rs.carts[ev.a!]?.x, y = ev.y ?? rs.carts[ev.a!]?.y; if (x === undefined || y === undefined) break;
        const far = (ev.n ?? 0) / 10, my = w.shoppers[me], ours = mine(ev.b) || (!!my && my.state === 'cart' && my.cartId === ev.a);
        if (far > 4) {
          this.dust(x, 0.12, y, 14, 3.4, 0.8); this.ringFx(x, 0.05, y, 0.4, T.slamR + 0.7, 0.34, 0xffffff, true, 0.16); this.sparks(x, 0.15, y, 10, 4); this.board.burst(x, 0.6, y, 4, 2.6, 0);
          const c = ev.a !== undefined && ev.a >= 0 ? rs.carts[ev.a] : null; if (c) this.skid(c.x, c.y, c.yaw, 1.5, 0.5, 0x23252b, 6);
        } else this.dust(x, 0.15, y, 6, 1.8, 0.5);
        if (ours) fb.shake(far > 4 ? 0.62 : 0.22);
        else if (my && far > 4) fb.shake(clamp(0.45 - Math.hypot(my.x - x, my.y - y) / 20, 0, 0.45));
        break;
      }
      case 'launch': {
        this.dust(ev.x!, 1.0, ev.y!, 10, 2.6, 0.7); this.sparks(ev.x!, 1.05, ev.y!, 14, 4.5); this.burst(ev.x!, 1.1, ev.y!, 8, 3.6, 0xf5c400, 0.06);
        if (mine(ev.a)) fb.shake(0.3);
        break;
      }
      case 'trickGo': { const v = S(ev.a), o = w.shoppers[ev.a!]; if (v && o) this.word(['SPIN!', 'BACKFLIP!', 'BARREL ROLL!'][trickKind(o.state === 'cart' ? o.cartId : o.rideId + 40, ev.b ?? 0)], v.x + Math.cos(v.yaw) * 5, v.z + 2.2, v.y + Math.sin(v.yaw) * 5, '#ffffff', mine(ev.a) ? 1.3 : 1.05, -1, 3); break; }
      case 'trick': { const v = S(ev.a); if (v) { this.stars3(v.x, v.z + 1.0, v.y, 10, 3.4); this.ringFx(v.x, v.z + 0.8, v.y, 0.3, 1.8, 0.3, 0xffd24a, false, 0.16); } break; }
      case 'slam': {
        const v = S(ev.b); if (!v) break;
        const twice = this.flatBy === ev.a && w.time - this.flatAt < 0.05; this.flatBy = ev.a ?? -1; this.flatAt = w.time; // (two under one cart: one word)
        this.stars3(v.x, v.z + 1.1, v.y, 14, 4.6); this.ringFx(v.x, 0.06, v.y, 0.3, 2.4, 0.34, 0xffffff, true, 0.2); this.burst(v.x, 0.9, v.y, 12, 5, 0xffffff, 0.06);
        if (!twice) this.word('FLATTENED!', v.x, v.z + 2.4, v.y, mine(ev.b) ? '#ff4136' : '#f5c400', 1.45, -1, 4);
        if (mine(ev.a) || mine(ev.b)) fb.shake(0.8);
        break;
      }
      case 'smash': this.burst(ev.x!, 1, ev.y!, 14, 6, 0xc9a26f, 0.1); if (mine(ev.a)) fb.shake(0.4); break;
      case 'wipeout': { this.word(ev.k === 'sign' ? 'BONK!' : 'ATE IT!', ev.x!, 2.6, ev.y!, mine(ev.a) ? '#ff4136' : '#ffffff', 1.4, -1, 4); this.dust(ev.x!, 0.3, ev.y!, 12, 3, 0.9); if (mine(ev.a)) fb.shake(0.9); break; }
      case 'rampUp': {
        this.dust(ev.x!, 0.2, ev.y!, 22, 4.2, 1.1); this.burst(ev.x!, 1.4, ev.y!, 22, 5, 0xf5c400, 0.07); this.ringFx(ev.x!, 0.05, ev.y!, 0.6, 4.2, 0.5, 0xffffff, true, 0.2);
        const v = S(me); if (v) fb.shake(clamp(0.5 - Math.hypot(v.x - ev.x!, v.y - ev.y!) / 40, 0, 0.5));
        break;
      }
      case 'cartDrop': this.dust(ev.x!, 0.2, ev.y!, 9, 2.4, 0.7); if (mine(ev.a)) { this.ringFx(ev.x!, 0.05, ev.y!, 0.3, 2, 0.4, 0xffffff, true, 0.2); this.sparkle(ev.x!, 1.2, ev.y!, 5, 9, 1.4); } break;
      case 'bop': { const hard = (ev.n ?? 0) > 60; this.stars3(ev.x!, 1.0, ev.y!, hard ? 7 : 3, 3); if (hard || mine(ev.a)) this.word('BOP!', ev.x!, 2.0, ev.y!, '#ffffff', mine(ev.a) ? 1.0 : 0.75, -1, 1); if (mine(ev.a)) fb.shake(0.12); break; }
      case 'jumpScore': {
        const lead = ev.k === 'lead', m = `${((ev.n ?? 0) / 10).toFixed(1)} M!`;
        if (lead || mine(ev.a)) this.word(m, ev.x!, 3.0, ev.y!, lead ? '#f5c400' : '#ffffff', mine(ev.a) ? 1.8 : 1.4, -1, 5);
        if (lead) { this.burst(ev.x!, 1.6, ev.y!, 26, 6, null, 0.08); this.ringFx(ev.x!, 0.06, ev.y!, 0.4, 3.4, 0.5, 0xffd24a, true); }
        break;
      }
      case 'bigAir': {
        if (w.pieces[ev.b!]?.show) break; // (measured above)
        if ((ev.z ?? 0) <= 0 && ev.s !== 'record' && !mine(ev.a)) break;
        // (landing on somebody has its own word at the same spot: the distance is in the HUD's alert)
        if (this.flatBy !== ev.a || w.time - this.flatAt > 0.3) this.word(`${((ev.n ?? 0) / 10).toFixed(1)} M!`, ev.x!, 2.9, ev.y!, '#f5c400', mine(ev.a) ? 1.7 : 1.1, -1, 4);
        if ((ev.z ?? 0) >= T.flyerStamps) { this.burst(ev.x!, 1.6, ev.y!, 26, 6, null, 0.08); this.stars3(ev.x!, 1.5, ev.y!, 16, 5); }
        break;
      }
      case 'buildDone': { this.dust(ev.x!, 0.3, ev.y!, 10, 2.4, 0.8); this.burst(ev.x!, 0.8, ev.y!, 8, 3, 0xc9a26f, 0.07); if (mine(ev.a)) this.word('BUILT!', ev.x!, 2.2, ev.y!, '#ffffff', 1.0); break; }
      case 'pieceHit': { this.burst(ev.x!, 0.8, ev.y!, 4, 3, 0xc9a26f, 0.07); this.board.burst(ev.x!, 0.8, ev.y!, 3, 2.6, 0); const pc = this.pieces.get(ev.b!); if (pc) pc.hitT = 0; break; }
      case 'pieceBreak': { this.burst(ev.x!, 0.8, ev.y!, 12, 5.5, 0xc9a26f, 0.12); this.board.burst(ev.x!, 0.8, ev.y!, 14, 4.6, 5); this.dust(ev.x!, 0.4, ev.y!, 8, 2.6, 0.9); if (ev.s === 'break') this.word('SMASH!', ev.x!, 2.2, ev.y!, '#f5c400', 1.2, -1, 3); break; }
      case 'retagDone': {
        const c = rs.carts[ev.b!];
        if (c) { const col = contestantColor(ev.a!); for (let i = 0; i < 14; i++) { const a = Math.random() * 6.283; this.chip(c.x, c.z + 1.4, c.y, Math.cos(a) * 2.5, 2 + Math.random() * 2.5, Math.sin(a) * 2.5, 0.07, col, 1.3); } this.word(ev.s === 'back' ? 'GOT IT BACK!' : ev.s === 'loose' ? 'JACKED!' : 'TAGGED!', c.x, c.z + 2.3, c.y, ev.k === String(me) ? '#ff4136' : ev.s && mine(ev.a) ? '#f5c400' : '#ffffff', ev.s ? 1.3 : 1.1, -1, ev.s ? 3 : 2); if (ev.s && mine(ev.a)) this.ringFx(c.x, 0.06, c.y, 0.4, 2.4, 0.4, 0xffd24a, true); }
        if (ev.k === String(me) && ev.a !== me) fb.shake(0.4);
        break;
      }
      case 'snatch': case 'binTake': { const v = S(ev.a); if (v && (ev.k === String(me) || mine(ev.a))) this.word('SNATCH!', v.x, v.z + 2.5, v.y, ev.k === String(me) ? '#ff4136' : '#ffffff', 0.9); break; }
      case 'braceBlock': { const v = S(ev.b); if (v) { this.word('BLOCK!', v.x, v.z + 2.4, v.y, '#ffffff', 0.9, -1, 3); this.burst(v.x, v.z + 1.1, v.y, 4, 2, 0xffffff, 0.05); } break; }
      case 'respawn': this.dust(ev.x!, 0.4, ev.y!, 10, 2.2, 0.7); this.burst(ev.x!, 1, ev.y!, 10, 3, null, 0.06); break;
      case 'eliminated': { const v = S(ev.b); if (v) { this.dust(v.x, v.z + 0.5, v.y, 12, 2.6, 1.0); this.startDump(ev.b!, v.x, v.y); } break; }
      // --- show segments ---
      case 'goldGrab': { const v = S(ev.a); if (v) { this.burst(v.x, v.z + 1.9, v.y, 20, 3.6, 0xffc21a, 0.07); this.ringFx(v.x, 0.06, v.y, 0.3, 1.8, 0.35, 0xffd24a, true); this.word('GOT IT!', v.x, v.z + 2.9, v.y, '#f5c400', 1.1, -1, 3); } if (mine(ev.a)) fb.shake(0.2); break; }
      case 'goldDrop': { this.burst(ev.x!, 1.6, ev.y!, 18, 4.5, 0xffc21a, 0.07); this.word('LOOSE!', ev.x!, 2.8, ev.y!, '#ffffff', 1.1, -1, 3); break; }
      case 'glowGrab': { this.burst(ev.x!, 0.6, ev.y!, 10, 2.8, 0x8df3ff, 0.05); break; }
      case 'glowSpill': { this.burst(ev.x!, 1, ev.y!, 8 + (ev.n ?? 1) * 4, 4, 0x8df3ff, 0.06); this.word('SPILL!', ev.x!, 2.5, ev.y!, '#ffffff', 1.0, -1, 2); break; }
      case 'bountyHit': { this.burst(ev.x!, 1.8, ev.y!, 26, 5, 0xffc21a, 0.08); this.word('PAID!', ev.x!, 3.0, ev.y!, '#f5c400', 1.35, -1, 3); break; }
      case 'payback': { this.word('PAYBACK!', ev.x!, 3.1, ev.y!, '#ffffff', 1.35, -1, 4); this.stars3(ev.x!, 1.4, ev.y!, 14, 4); break; }
      case 'dump': this.startDump(ev.b ?? -1, ev.x!, ev.y!, true); break;
      case 'segStart': if (ev.k === 'lights') { const v = S(me); if (v && Math.floor(v.x / 28) + Math.floor(v.y / 28) * 3 === ev.n) fb.shake(0.25); } break;
      case 'segEnd': {
        const v = S(ev.a); if (!v || !(ev.n ?? 0)) break;
        for (let i = 0; i < 3; i++) this.burst(v.x, v.z + 1.6 + i * 0.4, v.y, 16, 4 + i, null, 0.08);
        this.ringFx(v.x, 0.06, v.y, 0.4, 3, 0.55, 0xffd24a, true);
        break;
      }
      case 'land': { const v = S(ev.a); if (v && (ev.n ?? 0) > 6) { this.dust(v.x, v.z + 0.1, v.y, 5, 1.6, 0.45); if (mine(ev.a) && (ev.n ?? 0) > 9) fb.shake(0.1); } break; }
      case 'vault': { const v = S(ev.a); if (v) this.puff(v.x, v.z + 0.2, v.y, 0, 0.6, 0, 0.4, 0.35); break; }
      case 'dodge': { const v = S(ev.a); if (v) this.dust(v.x, v.z + 0.15, v.y, 4, 1.5, 0.4); break; }
      case 'restock': this.burst(42, 3, 42, 30, 6, null, 0.1); this.word('RESTOCK!', 42, 3.2, 42, '#f5c400', 2.0); break;
      case 'close': fb.shake(0.22); break;
      case 'horn': fb.shake(0.2); break;
      case 'buzzer': fb.shake(0.3); break;
      case 'open': case 'equip': {
        const v = S(ev.a); if (!v) break;
        // a sealed box bursts open: flaps and torn card at the hands
        if (ev.type === 'open') { const hx = v.x + Math.cos(v.yaw) * 0.4, hy = v.y + Math.sin(v.yaw) * 0.4; this.board.burst(hx, v.z + 1.1, hy, 4, 2.4, 2); this.burst(hx, v.z + 1.1, hy, 4, 2.5, 0xc9a26f, 0.05); }
        else this.burst(v.x, v.z + 1.1, v.y, 6, 2.5, 0xc9a26f, 0.06);
        break;
      }
      case 'score': {
        // our own haul grows: a little sparkle over the head, more for a bigger jump
        const d = ev.b ?? 0;
        if (ev.a !== me || d <= 0 || w.ms.phase !== 'play') break;
        this.actors.headPos(me, _hp);
        this.sparkle(_hp.x, _hp.y + 0.45, _hp.z, Math.min(9, 3 + d * 2), Math.min(14, 3 + d * 3), 1.1);
        break;
      }
      case 'end': {
        for (const id of w.ms.winners) { const v = S(id); if (!v) continue; this.sparkle(v.x, v.z + 1.6, v.y, 16, 46, 2.6); this.ringFx(v.x, v.z + 0.06, v.y, 0.4, 3.2, 0.6, 0xffe27a, true, 0.2); }
        break;
      }
      case 'dart': if (ev.x !== undefined) this.puff(ev.x, 1.35, ev.y!, 0, 0.2, 0, 0.22, 0.12, 0xffd08a); break;
    }
  }

  // ---------- pieces ----------
  private buildPiece(w: World, p: Piece): THREE.Group {
    if (p.show) { const g = new THREE.Group(); g.add(buildShowRamp((p.rot + 1) % 4)); g.position.set(p.x, 0, p.y); return g; }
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
      // the booster strip: chevrons pointing off the lip, between two rows of rollers
      const quad = (u0: number, u1: number, v0: number, v1: number, lift: number, c: THREE.ColorRepresentation, skew = 0) => {
        const s = H / L, g = new THREE.BufferGeometry(), y = (u: number) => u * s + lift;
        const P = [[u0, v0], [u1, v0], [u1 + skew, v1], [u0 + skew, v1]];
        g.setAttribute('position', new THREE.Float32BufferAttribute([0, 3, 2, 0, 2, 1].flatMap(i => [P[i][0], y(P[i][0]), P[i][1]]), 3)); g.computeVertexNormals();
        b.add(g, m, c); g.dispose();
      };
      quad(0.12, L - 0.1, W / 2 - 0.46, W / 2 + 0.46, 0.012, 0x15161a);
      for (let i = 0; i < 5; i++) { const u = 0.2 + i * 0.52; quad(u, u + 0.24, W / 2 - 0.38, W / 2, 0.02, 0xf5c400, 0.24); quad(u + 0.24, u + 0.48, W / 2, W / 2 + 0.38, 0.02, 0xf5c400, -0.24); }
      for (const v of [W / 2 - 0.62, W / 2 + 0.62]) for (let i = 0; i < 9; i++) quad(0.2 + i * 0.31, 0.32 + i * 0.31, v - 0.08, v + 0.08, 0.02, 0xd9dde2);
      // a painted lip, and a pennant on each corner so it can be found from across a room
      quad(L - 0.1, L - 0.005, 0.1, W - 0.1, 0.022, 0xffffff);
      for (const v of [0.04, W - 0.04]) {
        const pole = new THREE.CylinderGeometry(0.022, 0.022, 0.95, 6).translate(L - 0.06, H + 0.5, v); b.add(pole, m, 0xd9dde2); pole.dispose();
        const fl = new THREE.BufferGeometry(); const fy = H + 0.96, fx = L - 0.08;
        fl.setAttribute('position', new THREE.Float32BufferAttribute([fx, fy, v, fx - 0.42, fy - 0.13, v, fx, fy - 0.26, v, fx, fy, v, fx, fy - 0.26, v, fx - 0.42, fy - 0.13, v], 3)); fl.computeVertexNormals(); b.add(fl, m, col); fl.dispose();
      }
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
  /** dt: world time (0 while a hit-stop holds, scaled in slow motion); rdt: real time, for words, flashes and rings */
  update(w: World, rs: Interp, time: number, dt: number, cam: THREE.Camera, me: number, rdt = dt) {
    this.camAt.copy(cam.position);
    this.me = me;
    this.rclock += rdt;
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
    const pa = this.puffA.array as Float32Array;
    for (let i = 0; i < MAXP; i++) {
      if (this.pl[i] <= 0) continue;
      const k = i * 3;
      this.pl[i] -= dt;
      if (this.pl[i] <= 0) { this.puffs.setMatrixAt(i, ZERO); continue; }
      const drag = Math.exp(-3 * dt);
      this.pv[k] *= drag; this.pv[k + 2] *= drag; this.pv[k + 1] *= Math.exp(-1.2 * dt);
      this.pp[k] += this.pv[k] * dt; this.pp[k + 1] += this.pv[k + 1] * dt; this.pp[k + 2] += this.pv[k + 2] * dt;
      const u = 1 - this.pl[i] / this.pm[i];
      // billows out fast, then thins away rather than shrinking
      const sz = this.ps[i] * (0.55 + 1.25 * (1 - (1 - u) * (1 - u)));
      pa[i * 2] = 0.72 * Math.min(1, u / 0.08) * (1 - u) * (1 - u * 0.4); pa[i * 2 + 1] = (i * 0.618) % 1;
      _p.set(this.pp[k], this.pp[k + 1], this.pp[k + 2]); _s.set(sz, sz, sz);
      this.puffs.setMatrixAt(i, _m.compose(_p, camQ, _s));
    }
    this.puffs.instanceMatrix.needsUpdate = true; if (this.puffs.instanceColor) this.puffs.instanceColor.needsUpdate = true; this.puffA.needsUpdate = true;

    // continuous emitters
    this.emitT += dt;
    const tick = this.emitT > 0.06;
    if (tick) this.emitT = 0;
    let si = 0;
    for (const s of w.shoppers) {
      const p = rs.shoppers[s.id];
      const flat = s.downT > 0 && s.state === 'foot';
      const dizzy = (s.stun > 0 || s.rattle > 0 || s.state === 'ko' || flat) && s.state !== 'out';
      const hk = dizzy ? this.actors.headFx(s.id) : 1; // the ring and its stars, sized to the head they circle
      if (dizzy) this.actors.headPos(s.id, _hp);
      for (let k = 0; k < 3; k++) {
        if (dizzy) {
          // circling the head, wherever the head has ended up
          const a = time * 5 + k * 2.094 + s.id;
          _p.set(_hp.x + Math.cos(a) * 0.32 * hk, _hp.y + 0.36 + Math.sin(a * 2) * 0.03, _hp.z + Math.sin(a) * 0.32 * hk); _s.set(hk, hk, hk);
          this.stars.setMatrixAt(si++, _m.compose(_p, camQ, _s));
        } else this.stars.setMatrixAt(si++, ZERO);
      }
      if (tick && (s.state === 'cart' || s.state === 'ride')) {
        const o = s.state === 'cart' ? w.carts[s.cartId] : w.rides[s.rideId], sp = Math.hypot(o.vx, o.vy) || 1, ux = o.vx / sp, uy = o.vy / sp;
        if (o.fly > 0) { this.speedLines(p.x, p.z - 0.2, p.y, ux, uy, 1, 0.55); }
        else if (o.ramp >= 0 && sp > T.rampCatch) for (const sd of [-0.45, 0.45]) this.chip(o.x - uy * sd, o.z + 0.06, o.y + ux * sd, -ux * 2.5 + (Math.random() - 0.5), 1.6 + Math.random() * 1.6, -uy * 2.5 + (Math.random() - 0.5), 0.045, _c.setRGB(1, 0.8, 0.12), 0.4);
      }
      if (tick && s.state === 'foot' && s.speed > 6.4 && Math.random() < 0.5) this.puff(p.x - Math.cos(p.yaw) * 0.2, p.z + 0.08, p.y - Math.sin(p.yaw) * 0.2, 0, 0.25, 0, 0.3, 0.35);
      // brawling trails: speed lines off a tackle, sparks while a charge builds, gunk dripping off the gunked
      if (s.tackleT > 0 && s.state === 'foot') { const sp = Math.hypot(s.vx, s.vy) || 1; this.speedLines(p.x, p.z, p.y, s.vx / sp, s.vy / sp, dt > 0 ? 1 : 0, 0.45); }
      if (tick && s.charge > 0 && s.state === 'foot') {
        const k = clamp(s.charge / T.chargeMax, 0, 1), a = Math.random() * 6.283, col = s.charge >= T.chargeMin ? _c.setRGB(1, 0.85, 0.2) : _c.setRGB(1, 1, 1);
        for (let i = 0; i < 1 + Math.round(k * 2); i++) this.chip(p.x + Math.cos(a + i * 2.1) * 0.5, p.z + 0.1, p.y + Math.sin(a + i * 2.1) * 0.5, -Math.cos(a + i * 2.1) * 0.8, 2.6 + k * 2, -Math.sin(a + i * 2.1) * 0.8, 0.04 + k * 0.03, col, 0.45);
      }
      if (tick && s.state !== 'out' && (s.gunkT > 0 || this.actors.rigs[s.id].gunk > 0.35) && Math.random() < 0.55) {
        this.actors.headPos(s.id, _hp); _c.set(GUNK);
        const hw = 0.4 * this.actors.headFx(s.id);
        this.chip(_hp.x + (Math.random() - 0.5) * hw, _hp.y + 0.05, _hp.z + (Math.random() - 0.5) * hw, (Math.random() - 0.5) * 0.5, 0.2, (Math.random() - 0.5) * 0.5, 0.06, _c, 0.55);
      }
      if (this.boostFx[s.id] < 0.4) {
        this.boostFx[s.id] += dt;
        if (s.state === 'cart' && dt > 0) this.speedLines(p.x, p.z, p.y, Math.cos(p.yaw), Math.sin(p.yaw), 1, 0.6);
      }
    }
    this.stars.instanceMatrix.needsUpdate = true;
    if (tick) for (const c of w.carts) {
      if (c.skid > 0.45 && c.speed > 3) {
        const p = rs.carts[c.id], cx = Math.cos(p.yaw), cy = Math.sin(p.yaw);
        this.puff(p.x - cx * 0.4, 0.08, p.y - cy * 0.4, 0, 0.3, 0, 0.4 + c.skid * 0.3, 0.4);
        // rubber on the polish: a short stroke under each back wheel, laid along the slide
        if (p.z < 0.1) {
          const along = Math.atan2(c.vy, c.vx), len = Math.min(0.9, c.speed * 0.065 + 0.1);
          for (const sd of [-1, 1]) this.skid(p.x - cx * 0.42 - cy * 0.27 * sd, p.y - cy * 0.42 + cx * 0.27 * sd, along, len, 0.055, 0x1f2126, 3.2);
        }
      }
    }
    if (w.ms.phase === 'ended' && tick && !this.staged) for (const id of w.ms.winners) {
      const p = rs.shoppers[id];
      for (let i = 0; i < 3; i++) { _c.setHSL(Math.random(), 0.9, 0.55); this.chip(p.x + (Math.random() - 0.5) * 5, p.z + 4.5 + Math.random(), p.y + (Math.random() - 0.5) * 5, (Math.random() - 0.5), -0.5, (Math.random() - 0.5), 0.09, _c, 2.6); }
      if (Math.random() < 0.5) this.glow.spawn(GLINT, p.x + (Math.random() - 0.5) * 3, p.z + 1 + Math.random() * 2.5, p.y + (Math.random() - 0.5) * 3, 0, 0.2, 0, 0.2 + Math.random() * 0.12, 0.5, 2.4, 2.1, 0.9);
    }

    // words
    // (on real time: a word slams in during the hit-stop it belongs to)
    for (const wd of this.words) {
      if (!wd.sp.visible) continue;
      wd.t += rdt;
      if (wd.t > wd.life) { wd.sp.visible = false; wd.t = 9; continue; }
      const t = wd.t, out = clamp((wd.life - t) / 0.2, 0, 1);
      // elastic pop: overshoots to 1.32 in 70 ms, settles with one quick wobble; a gentle ease with reduce motion
      const pop = this.calm ? 0.75 + 0.25 * Math.min(1, t / 0.12) : t < 0.07 ? 0.2 + 1.12 * (t / 0.07) : 1 + 0.32 * Math.exp(-(t - 0.07) * 13) * Math.cos((t - 0.07) * 28);
      const d = cam.position.distanceTo(_p.set(wd.x, wd.y, wd.z));
      // world-sized from 4 m out to 20 m; closer than that it keeps its size on screen, so a push-in does not blow it up
      // (and never wider than a sixth of the picture)
      const pc = cam as THREE.PerspectiveCamera, wide = 2 * d * Math.tan(THREE.MathUtils.degToRad(pc.fov || 70) / 2) * pc.aspect;
      const sc = pop * Math.min((0.86 + 0.14 * out) * (wd.sp.userData.scale ?? 1) * clamp(d / 9, 0.44, 2.2), wide * 0.16 / 1.9);
      wd.sp.scale.set(1.9 * sc, 0.77 * sc, 1);
      wd.sp.position.set(wd.x, wd.y + Math.min(t, 0.25) * 0.6 + (1 - out) * 0.3, wd.z);
      this.clearOf(wd.sp, wd.side, sc / pop, d, wide, pc);
      const mat = wd.sp.material as THREE.SpriteMaterial;
      mat.rotation = wd.rot + (this.calm ? 0 : Math.sin(t * 34) * 0.08 * Math.exp(-t * 6));
      mat.opacity = out;
    }

    // projectiles (extrapolated back to the render instant)
    let di = 0, bi = 0;
    const back = (rs.alpha - 1) * TICK;
    for (const p of w.projs) {
      if (p.dead) continue;
      const x = p.x + p.vx * back, y = p.y + p.vy * back, z = p.z + p.vz * back;
      if (p.kind === 'dart') { if (di < 96) { _e.set(0, -Math.atan2(p.vy, p.vx), Math.atan2(p.vz, Math.hypot(p.vx, p.vy)), 'YZX'); _q.setFromEuler(_e); _p.set(x, z, y); _s.set(1.5, 1, 1); this.darts.setMatrixAt(di++, _m.compose(_p, _q, _s)); } }
      else if (p.kind === 'gunk') continue; // drawn with the hazards
      else if (bi < 48) { const sp = Math.hypot(p.vx, p.vy, p.vz); _e.set(0, -Math.atan2(p.vy, p.vx), 0); _q.setFromEuler(_e); _p.set(x, z, y); const st = clamp(sp / 40, 0, 0.25); _s.set(1 + st, 1 - st * 0.5, 1 - st * 0.5); this.balls.setMatrixAt(bi++, _m.compose(_p, _q, _s)); }
    }
    this.darts.count = di; this.balls.count = bi;
    this.darts.instanceMatrix.needsUpdate = true; this.balls.instanceMatrix.needsUpdate = true;
    this.updateBrawl(w, rs, time, dt, cam, back, tick);
    this.glow.update(dt, rdt, cam); this.ringP.update(rdt, cam); this.board.update(dt);
    this.squash(dt, rs);

    // dropped gadgets
    for (const d of w.drops) {
      if (d.stand !== undefined) continue; // on its spring: see stands.ts
      let g = this.drops.get(d.id);
      if (!d.alive) { if (g) { this.group.remove(g); this.drops.delete(d.id); } continue; }
      if (!g) {
        g = new THREE.Group();
        const sh = this.actors.sh;
        const kd = d.g.kind;
        const mesh = new THREE.Mesh(kd === 'bat' ? sh.bat : kd === 'blaster' ? sh.blaster : kd === 'noodle' ? sh.noodleFull : kd === 'gunk' ? sh.balloon : kd === 'marbles' ? sh.bag : sh.ball, kd === 'balls' ? sh.ballM : kd === 'gunk' ? sh.gunkM : sh.gadget);
        if (kd === 'bat') { mesh.rotation.z = 1.1; mesh.position.set(0.2, -0.2, 0); }
        else if (kd === 'noodle') { mesh.rotation.z = 1.25; mesh.position.set(0.5, -0.3, 0); mesh.scale.setScalar(0.8); }
        else if (kd === 'marbles') { mesh.position.y = 0.08; mesh.scale.setScalar(1.6); }
        else if (kd === 'gunk') mesh.scale.setScalar(1.3);
        mesh.castShadow = true; if (kd === 'bat' || kd === 'blaster' || kd === 'balls') mesh.scale.setScalar(1.25);
        const halo = new THREE.Mesh(this.haloGeo, this.haloMat);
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
      const pop = p.show ? 0.75 : 0.3;
      if (age < pop) { const u = age / pop; sc = 0.7 + 0.3 * u + Math.sin(u * Math.PI) * 0.12; sy = u * (1 + Math.sin(u * Math.PI) * 0.25); }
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
        const wedge = kind === 'ramp'; this.ghost.geometry = this.ghostGeo[wedge ? 2 : 0]; this.ghostEdge.geometry = this.ghostGeo[wedge ? 3 : 1]; this.ghost.rotation.y = 0;
        if (wedge) { const P = PIECES.ramp, d = (rot + 1) % 4; this.ghost.scale.set(P.w, h * k, P.d); this.ghostEdge.scale.set(P.w, h, P.d); this.ghost.rotation.y = -Math.atan2([0, 1, 0, -1][d], [1, 0, -1, 0][d]) - Math.PI / 2; }
        this.ghostEdge.rotation.y = this.ghost.rotation.y;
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
    this.drawJump(w, s, time);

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
        case 'drop': { const d = w.drops.find(o => o.id === f.id); if (d) setRing(d.x, 0, d.y, d.stand !== undefined ? 0.62 : 0.5); break; }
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
    const dial = (p: THREE.Vector3) => clamp(p.distanceTo(cam.position) / 7.5, 0.3, 1.8); // about the same size on the screen near and far
    for (const c of w.carts) {
      if (c.thief < 0 || dn >= this.dials.length) continue;
      const th = w.shoppers[c.thief];
      if (!th.act || th.act.kind !== 'retag' || th.act.a !== c.id) continue;
      const d = this.dials[dn++], p = rs.carts[c.id];
      d.visible = true; d.position.set(p.x, p.z + 1.75, p.y); d.quaternion.copy(camQ); d.scale.setScalar(dial(d.position));
      const mat = d.material as THREE.ShaderMaterial;
      mat.uniforms.uK.value = clamp(th.act.t / th.act.dur, 0, 1);
      (mat.uniforms.uCol.value as THREE.Color).copy(c.owner === me ? _c.setRGB(1, 0.2, 0.16) : contestantColor(c.thief));
    }
    // and a clock running down over a cart whose driver has just been knocked off it: white to take, red when it is yours
    const my = w.shoppers[me];
    if (my && w.mode === 'toyrun') for (const c of w.carts) {
      const left = c.loose - w.time;
      if (dn >= this.dials.length) break;
      if (left <= 0 || c.driver >= 0 || c.thief >= 0 || c.owner < 0 || !c.items.length || Math.hypot(c.x - my.x, c.y - my.y) > 14) continue;
      const d = this.dials[dn++], p = rs.carts[c.id];
      d.visible = true; d.position.set(p.x, p.z + (c.owner === me ? 2.35 : 1.75), p.y); d.quaternion.copy(camQ); d.scale.setScalar(dial(d.position)); // (ours has its label under it)
      const mat = d.material as THREE.ShaderMaterial;
      mat.uniforms.uK.value = clamp(left / T.looseWindow, 0, 1);
      (mat.uniforms.uCol.value as THREE.Color).setRGB(1, c.owner === me ? 0.2 : 1, c.owner === me ? 0.16 : 1);
    }
    for (; dn < this.dials.length; dn++) this.dials[dn].visible = false;
    void UP; void T;
  }

  // ---------- brawling, per frame ----------
  private updateBrawl(w: World, rs: Interp, time: number, dt: number, cam: THREE.Camera, back: number, tick: boolean) {
    this.clock += dt;
    const camQ = cam.quaternion;
    // snapped foam halves: tumble, one soft bounce, shrink away
    {
      let n = 0;
      for (let i = 0; i < MAXDEB; i++) {
        const d = this.deb[i];
        if (d.t >= DEB_LIFE) { if (i < this.debris.count) this.debris.setMatrixAt(i, ZERO); continue; }
        d.t += dt; d.vy -= 16 * dt; d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt; d.a += d.w * dt;
        if (d.y < 0.08) { d.y = 0.08; if (d.vy < -1) { d.vy *= -0.38; d.w *= 0.5; } else { d.vy = 0; d.w *= Math.max(0, 1 - dt * 6); } d.vx *= Math.max(0, 1 - dt * 5); d.vz *= Math.max(0, 1 - dt * 5); }
        const k = Math.min(1, (DEB_LIFE - d.t) / 0.22);
        _q.setFromAxisAngle(_p.set(d.ax, 0, d.az), d.a);
        this.debris.setMatrixAt(i, _m.compose(_p.set(d.x, d.y, d.z), _q, _s.set(d.sx * k, d.sy * k, d.sx * k)));
        n = i + 1;
      }
      if (n || this.debris.count) { this.debris.count = Math.max(n, 0); this.debris.instanceMatrix.needsUpdate = true; }
    }
    // gunk balloons in flight: knot trailing, wobbling like a bag of jelly
    let gi = 0;
    for (const p of w.projs) {
      if (p.dead || p.kind !== 'gunk' || gi >= MAXGUNKP) continue;
      const x = p.x + p.vx * back, y = p.y + p.vy * back, z = p.z + p.vz * back;
      _p.set(p.vx, p.vz, p.vy); if (_p.lengthSq() < 1e-4) _p.set(0, -1, 0); _p.normalize().negate();
      _q.setFromUnitVectors(UP, _p);
      const wb = Math.sin(time * 26 + p.id) * 0.14;
      _p.set(x, z, y); _s.set(1.25 * (1 + wb), 1.25 * (1 - wb), 1.25 * (1 + wb));
      this.gunkProj.setMatrixAt(gi++, _m.compose(_p, _q, _s));
      if (tick && Math.random() < 0.6) { _c.set(GUNK); this.chip(x, z, y, (Math.random() - 0.5), 0.3, (Math.random() - 0.5), 0.05, _c, 0.4); }
    }
    this.gunkProj.count = gi; this.gunkProj.instanceMatrix.needsUpdate = true;

    // floor hazards: gunk puddles and scattered marbles
    let pi = 0, mi = 0;
    const puddle = (id: number, x: number, y: number, r: number, age: number, left: number) => {
      if (pi >= MAXPUD) return;
      const u = Math.min(1, age / 0.3), grow = 0.15 + 0.85 * (1 + 2.2 * (u - 1) * (u - 1) * (u - 1) + 1.2 * (u - 1) * (u - 1)); // overshoot, then settle
      const end = left < 1 ? left * left * (3 - 2 * left) : 1;
      const wob = Math.sin(time * 1.7 + id * 1.9) * 0.035, sc = r * grow * end;
      _e.set(0, id * 2.399 + Math.sin(time * 0.4 + id) * 0.05, 0); _q.setFromEuler(_e);
      _p.set(x, 0.012 + (id % 7) * 0.0012, y); _s.set(sc * (1 + wob), 1.2 + 0.6 * (1 - u), sc * (1 - wob));
      this.puddles.setMatrixAt(pi++, _m.compose(_p, _q, _s));
    };
    for (const h of w.hazards) {
      if (h.dead || h.life <= 0) { if (this.skit.size) this.skit.delete(h.id); continue; }
      const age = h.max - h.life;
      if (h.kind === 'gunk') puddle(h.id, h.x, h.y, h.r, age, h.life);
      else {
        let sk = this.skit.get(h.id);
        if (!sk) { sk = { k: 0, v: 0 }; this.skit.set(h.id, sk); }
        sk.k += sk.v * dt; sk.v *= Math.exp(-4 * dt);
        const out = Math.min(1, age / 0.32), eo = 1 - (1 - out) * (1 - out), end = h.life < 0.5 ? h.life / 0.5 : 1;
        const n = Math.max(4, Math.min(MARB_PER, Math.round(MARB_PER * (0.4 + 0.6 * h.uses / T.marblesUses))));
        for (let i = 0; i < n && mi < MAXMARB; i++) {
          const a = i * 2.399 + h.id * 1.7, rad = h.r * Math.sqrt((i + 0.5) / MARB_PER) * 0.92 * eo + sk.k * 0.4 * (0.4 + hash(h.id * 31 + i));
          const hop = age < 0.45 ? Math.abs(Math.sin(age * 22 + i)) * 0.12 * (1 - age / 0.45) : sk.v > 0.3 ? Math.abs(Math.sin(time * 30 + i * 1.3)) * 0.03 * sk.v : 0;
          _p.set(h.x + Math.cos(a) * rad, 0.038 + hop, h.y + Math.sin(a) * rad); _s.setScalar((0.75 + hash(i * 7.3 + h.id) * 0.6) * end);
          _q.identity();
          this.marbles.setMatrixAt(mi++, _m.compose(_p, _q, _s));
          // now and then one catches the light
          if (tick && Math.random() < 0.022 && end > 0.5 && Math.abs(_p.x - this.camAt.x) + Math.abs(_p.z - this.camAt.z) < 18) this.glow.spawn(GLINT, _p.x, _p.y + 0.035, _p.z, 0, 0, 0, 0.1 + Math.random() * 0.06, 0.32, 2.2, 2.3, 2.6);
        }
      }
    }
    for (const sp of this.spills) { if (sp.age >= sp.life) continue; sp.age += dt; puddle(sp.x * 13.7 + sp.y, sp.x, sp.y, sp.r, sp.age, sp.life - sp.age); }
    this.puddles.count = pi; this.marbles.count = mi;
    this.puddles.instanceMatrix.needsUpdate = true; this.marbles.instanceMatrix.needsUpdate = true;

    // speed lines: stretched along their direction, turned to face the camera
    for (let i = 0; i < MAXSTREAK; i++) {
      if (this.sl[i] <= 0) continue;
      this.sl[i] -= dt;
      if (this.sl[i] <= 0) { this.streaks.setMatrixAt(i, ZERO); continue; }
      const k = i * 3, u = this.sl[i] / this.sm[i];
      _p.set(this.sd[k], this.sd[k + 1], this.sd[k + 2]);
      _v1.set(this.sp[k], this.sp[k + 1], this.sp[k + 2]);
      _v2.copy(cam.position).sub(_v1); _v3.crossVectors(_p, _v2).normalize(); _v2.crossVectors(_p, _v3);
      const len = this.slen[i] * (0.4 + 0.6 * u), wd = 0.035 * u;
      _m.makeBasis(_p.multiplyScalar(len), _v3.multiplyScalar(wd), _v2); _m.setPosition(_v1);
      this.streaks.setMatrixAt(i, _m);
    }
    this.streaks.instanceMatrix.needsUpdate = true;
    // skid marks
    for (let i = 0; i < MAXSKID; i++) {
      if (this.kl[i] <= 0) continue;
      this.kl[i] -= dt;
      if (this.kl[i] <= 0) { this.skids.setMatrixAt(i, ZERO); continue; }
      const k = i * 5, u = this.kl[i] / this.km[i], grow = Math.min(1, (this.km[i] - this.kl[i]) / 0.18);
      _e.set(0, -this.kx[k + 2], 0); _q.setFromEuler(_e);
      const len = this.kx[k + 3] * grow;
      _p.set(this.kx[k] + Math.cos(this.kx[k + 2]) * (len / 2 - this.kx[k + 3] / 2), 0.014, this.kx[k + 1] + Math.sin(this.kx[k + 2]) * (len / 2 - this.kx[k + 3] / 2));
      _s.set(len, 1, this.kx[k + 4] * Math.min(1, u * 3));
      this.skids.setMatrixAt(i, _m.compose(_p, _q, _s));
    }
    this.skids.instanceMatrix.needsUpdate = true;

    // gunk dumps
    for (const d of this.dumps) {
      if (!d.g.visible) continue;
      d.t += dt;
      const t = d.t;
      if (t > 2.4) { d.g.visible = false; d.t = 9; continue; }
      const v = rs.shoppers[d.id], sh = w.shoppers[d.id];
      if (d.chase && v && t < 0.52) { d.x = v.x; d.y = v.y; }
      // stay over the kid while they lie there (a respawn teleports them away: the pour stays put)
      if (v && sh && (sh.state === 'ko' || sh.state === 'out') && Math.hypot(v.x - d.x, v.y - d.y) < 2.5) { this.actors.headPos(d.id, _hp); d.x = v.x * 0.4 + _hp.x * 0.6; d.y = v.y * 0.4 + _hp.z * 0.6; }
      const dropK = t < 0 ? 0 : t < 0.3 ? 1 - (1 - t / 0.3) * (1 - t / 0.3) : t > 1.95 ? 1 - (t - 1.95) / 0.45 : 1;
      const ny = CEIL - 0.6 - (CEIL - 0.6 - NOZZLE_Y) * dropK;
      d.g.position.set(d.x, 0, d.y);
      d.nozzle.position.y = ny; d.pipe.position.y = ny + 0.4; d.pipe.scale.y = Math.max(0.01, CEIL - ny - 0.4);
      const T0 = 0.3, T1 = 0.52, T2 = 1.5, T3 = 1.78, ground = 0.05;
      const top = t < T2 ? ny + 0.05 : Math.max(ground, ny - (ny - ground) * ((t - T2) / (T3 - T2)));
      const bottom = t < T0 ? ny : t < T1 ? ny - (ny - ground) * ((t - T0) / (T1 - T0)) : ground;
      const pour = t >= T0 && t < T3 && top - bottom > 0.02;
      d.col.visible = pour;
      if (pour) {
        // see through it when it lands on you, or between you and everything else
        const cd = Math.hypot(cam.position.x - d.x, cam.position.z - d.y), cm = d.col.material as THREE.MeshStandardMaterial;
        cm.opacity = this.staged ? 1 : d.id === this.me ? 0.38 : clamp((cd - 1) / 4.5, 0.22, 1); cm.transparent = cm.opacity < 0.99;
        const wb = Math.sin(time * 23) * 0.07, rad = 0.34 * Math.min(1, (t - T0) / 0.1) * (t > T2 ? 1 - 0.5 * (t - T2) / (T3 - T2) : 1);
        d.col.position.y = top; d.col.scale.set(rad * (1 + wb), top - bottom, rad * (1 - wb)); d.col.rotation.y = -time * 11;
      }
      if (!d.hit && t >= T1) {
        d.hit = true;
        this.burst(d.x, 0.5, d.y, d.chase ? 60 : 30, d.chase ? 8 : 5.5, GUNK, d.chase ? 0.13 : 0.1);
        this.ringFx(d.x, 0.06, d.y, 0.4, d.chase ? 3.6 : 2.3, 0.4, 0x9dff6a, true);
        this.spill(d.x, d.y, d.chase ? 2.4 : 1.75, 9);
        this.actors.coat(d.id, 8);
        if (d.id >= 0 || d.chase) this.word('GUNKED!', d.x, 3.2, d.y, '#7dff3a', d.chase ? 1.9 : 1.35);
        if (this.fbShake) this.fbShake(d.id === this.me ? 0.6 : clamp(0.3 - Math.hypot(this.camAt.x - d.x, this.camAt.z - d.y) / 40, 0, 0.3));
      }
      // splash crown: thrown up on impact, collapsing as the pour settles
      const ct = t - T1;
      d.crown.visible = ct >= 0 && ct < 0.42;
      if (d.crown.visible) { const u = ct / 0.42; d.crown.position.y = 0.05; d.crown.scale.set(0.45 + 0.95 * u, Math.max(0.02, Math.sin(u * Math.PI) * 1.5), 0.45 + 0.95 * u); }
      if (tick && pour && t > T1) { _c.set(GUNK); for (let i = 0; i < 3; i++) { const a = Math.random() * 6.283; this.chip(d.x + Math.cos(a) * 0.3, 0.4, d.y + Math.sin(a) * 0.3, Math.cos(a) * 2.6, 2 + Math.random() * 2, Math.sin(a) * 2.6, 0.08, _c, 0.6); } }
      // a last drip off the nozzle
      if (tick && t > T3 && t < 2.2 && Math.random() < 0.5) { _c.set(GUNK); this.chip(d.x, ny, d.y, 0, 0, 0, 0.07, _c, 0.9); }
    }
  }
  private fbShake: ((a: number) => void) | null = null;

  // squash springs: snap to the hit's depth, hold through the hit-stop (dt 0), then wobble back out
  private squash(all: number, rs: Interp) {
    const sq = this.sq, sv = this.sqv, n = sq.length;
    if (all > 0) for (let i = 0; i < n; i++) {
      const dt = all * (rs.pace[i] ?? 1);
      if ((!sq[i] && !sv[i]) || dt <= 0) continue;
      const om = 30, ze = 0.32;
      let left = Math.min(dt, 0.05);
      while (left > 1e-6) { const h = Math.min(left, 1 / 240); left -= h; sv[i] += (-om * om * sq[i] - 2 * ze * om * sv[i]) * h; sq[i] += sv[i] * h; }
      if (Math.abs(sq[i]) < 0.002 && Math.abs(sv[i]) < 0.05) { sq[i] = 0; sv[i] = 0; }
    }
    // on top of the rig's own pose (actors.ts sets the body's scale afresh every frame it is shown)
    for (let i = 0; i < n; i++) {
      if (!sq[i]) continue;
      const r = this.actors.rigs[i];
      if (!r || !r.root.visible) continue;
      const y = 1 - clamp(sq[i], -0.24, 0.3), xz = 1 / Math.sqrt(y);
      r.body.scale.x *= xz; r.body.scale.y *= y; r.body.scale.z *= xz;
    }
  }

  dispose() {
    for (const t of this.wordTex.values()) t.dispose();
    for (const d of this.disposables) d.dispose();
    for (const pc of this.pieces.values()) pc.g.traverse(o => (o as THREE.Mesh).geometry?.dispose());
    for (const im of [this.chips, this.puffs, this.stars, this.darts, this.balls]) { im.geometry.dispose(); (im.material as THREE.Material).dispose(); im.dispose(); }
    for (const im of [this.puddles, this.marbles, this.streaks, this.skids]) { im.geometry.dispose(); if (im !== this.puddles) (im.material as THREE.Material).dispose(); im.dispose(); }
    this.debris.geometry.dispose(); (this.debris.material as THREE.Material).dispose(); this.debris.dispose();
    this.gunkProj.dispose(); // its geometry and material belong to the actors
    // the build ghost, the focus ring and frame, the steering chevron and the retag dials are this match's own
    for (const m of [this.ghost, this.ghostEdge, this.ghostArrow, this.ring, this.steer, this.frame, ...this.dials]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    (this.frame.material as THREE.MeshBasicMaterial).map?.dispose(); // a material does not dispose its map
    this.haloGeo.dispose(); this.haloMat.dispose(); for (const g of this.ghostGeo) g.dispose();
    this.glow.dispose(); this.ringP.dispose(); this.board.dispose();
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
