// The television studio layered over the store: audience galleries, the host's booth, camera platforms and a jib,
// the lighting rig, signs, a hanging scoreboard, and the gunk plumbing. Everything here sits above head height or
// on top of existing walls, so the simulation's floor plan and navigation are untouched.
import * as THREE from 'three';
import type { World } from '../../sim/world';
import type { SimEvent } from '../../sim/state';
import type { StoreMap } from '../../sim/map';
import { CONTESTANTS } from '../../sim/defs';
import { Batch } from './batch';
import { addPatch } from './patch';
import { Quality, atLeast } from './quality';
import { MIRROR_HIDE } from './store';
import type { Occluder } from './mirror';
import * as MT from './materials';
import { studioAtlas, Scoreboard, BANNER_CELLS, LOGO_CELL, GUNK_CELL, HOST_CELL, APPLAUSE_CELL, ONAIR_CELL, Cell, BoardRow } from './studiotex';

const STEEL = 0x596373, STEEL_DK = 0x343c49, INK = 0x14161b, ROYAL = 0x2452c4, ROYAL_DK = 0x1b3a8f, YELLOW = 0xf5c400, CARPET = 0x232a3a;
const GUNK = 0x62c234, GUNK_DK = 0x3e8a20, RED = 0xc4202e;
const H0 = 4.95; // gallery deck: just clear of the doorway headers
const RING_R = 9.6, RING_Y = 9.0, CX = 42, CZ = 42;
const PIPE_Y = 9.7;

// One wall of the Demo Court. u runs along the wall, v is the distance from the court face (negative = over the court).
interface Side { alongX: boolean; face: number; out: number; }
const SIDES: Side[] = [
  { alongX: true, face: 28.5, out: -1 }, // north
  { alongX: true, face: 55.5, out: 1 }, // south
  { alongX: false, face: 28.5, out: -1 }, // west
  { alongX: false, face: 55.5, out: 1 }, // east
];
const P = (s: Side, u: number, v: number, h: number): [number, number, number] => (s.alongX ? [u, h, s.face + s.out * v] : [s.face + s.out * v, h, u]);
const GALLERY_U = [[30.0, 36.6], [47.4, 54.0]];

/**
 * The audience galleries on the court walls, as the floor's worked-out lamp reflections see them
 * (FloorMirror.setOccluders): boxes from the floor, since the wall under each one stands almost as high as its deck.
 * The tiers top out at 6.4 m, the back wall at 7.55 m. The host's booth and the camera platforms bridge doorways and
 * are left out, like the store's doorway headers.
 */
export function studioOccluders(): Occluder[] {
  const out: Occluder[] = [];
  const add = (s: Side, u0: number, u1: number, v0: number, v1: number, top: number) => {
    const a = P(s, u0, v0, 0), c = P(s, u1, v1, 0);
    out.push({ x0: Math.min(a[0], c[0]), z0: Math.min(a[2], c[2]), x1: Math.max(a[0], c[0]), z1: Math.max(a[2], c[2]), top });
  };
  for (const s of SIDES) for (const [u0, u1] of GALLERY_U) { add(s, u0 - 0.08, u1 + 0.08, -0.85, 1.95, 6.4); add(s, u0 - 0.06, u1 + 0.06, 1.5, 1.96, 7.55); }
  return out;
}
const NRM = (s: Side): [number, number] => (s.alongX ? [0, s.out] : [s.out, 0]); // outward normal in (x, z)
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0), _one = new THREE.Vector3(1, 1, 1);

function sbox(b: Batch, s: Side, u0: number, u1: number, v0: number, v1: number, h0: number, h1: number, color: THREE.ColorRepresentation, shade?: number) {
  const a = P(s, u0, v0, h0), c = P(s, u1, v1, h1);
  b.box(Math.min(a[0], c[0]), h0, Math.min(a[2], c[2]), Math.max(a[0], c[0]), h1, Math.max(a[2], c[2]), color, { bottom: true, shade });
}
// A textured quad centred at (cx, cy, cz) facing the horizontal normal (nx, nz).
function quad(b: Batch, cx: number, cy: number, cz: number, nx: number, nz: number, w: number, h: number, uv: Cell, color: THREE.ColorRepresentation = 0xffffff) {
  const rx = nz, rz = -nx; // viewer's right when looking at the face: (-n) × up
  const hw = w / 2, hh = h / 2;
  b.plane([cx - rx * hw, cy - hh, cz - rz * hw], [cx + rx * hw, cy - hh, cz + rz * hw], [cx + rx * hw, cy + hh, cz + rz * hw], [cx - rx * hw, cy + hh, cz - rz * hw], color, uv);
}
// Local-space builder: geometry placed in a frame at `base`, with local +z pointing along (fx, fz).
function frame(base: [number, number, number], fx: number, fz: number): THREE.Matrix4 {
  return new THREE.Matrix4().makeTranslation(base[0], base[1], base[2]).multiply(new THREE.Matrix4().makeRotationY(Math.atan2(fx, fz)));
}
const at = (f: THREE.Matrix4, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) =>
  _m.copy(f).multiply(_m2.compose(_v.set(x, y, z), _q.setFromEuler(new THREE.Euler(rx, ry, rz)), _v2.set(sx, sy, sz)));
function rod(b: Batch, ax: number, ay: number, az: number, bx: number, by: number, bz: number, r: number, color: THREE.ColorRepresentation) {
  _v.set(bx - ax, by - ay, bz - az); const len = _v.length(); if (len < 1e-4) return;
  _q.setFromUnitVectors(_Y, _v.normalize());
  b.add(new THREE.CylinderGeometry(r, r, len, 6, 1, true), _m.compose(_v2.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), _q, _one), color);
}

// A standing adult in a few primitives (camera operators, the host): local +z is the way they face.
function person(b: Batch, f: THREE.Matrix4, shirt: number, hair: number, skin: number, opts: { headset?: boolean; blazer?: boolean } = {}) {
  b.add(new THREE.CylinderGeometry(0.2, 0.17, 0.62, 10), at(f, 0, 1.22, 0), shirt);
  b.add(new THREE.SphereGeometry(0.2, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), at(f, 0, 1.53, 0, 0, 0, 0, 1.12, 0.5, 0.9), shirt);
  b.add(new THREE.CylinderGeometry(0.17, 0.15, 0.9, 8), at(f, 0, 0.46, 0), 0x252a35);
  b.add(new THREE.SphereGeometry(0.15, 12, 8), at(f, 0, 1.78, 0.01), skin);
  b.add(new THREE.SphereGeometry(0.16, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), at(f, 0, 1.8, -0.02, -0.25, 0, 0), hair);
  if (opts.blazer) { b.add(new THREE.BoxGeometry(0.1, 0.34, 0.02), at(f, 0, 1.34, 0.185), 0xf2f2f2); b.add(new THREE.BoxGeometry(0.05, 0.26, 0.022), at(f, 0, 1.32, 0.19), YELLOW); }
  if (opts.headset) { b.add(new THREE.TorusGeometry(0.16, 0.018, 5, 10, Math.PI), at(f, 0, 1.79, 0), 0x111317); b.add(new THREE.BoxGeometry(0.05, 0.08, 0.08), at(f, 0.16, 1.78, 0), 0x111317); }
}
// A studio pedestal camera, lens along local +z, base at local origin.
function tvCamera(b: Batch, f: THREE.Matrix4, glow: Batch) {
  b.add(new THREE.CylinderGeometry(0.32, 0.4, 0.14, 12), at(f, 0, 0.07, 0), 0x2a2f39);
  b.add(new THREE.CylinderGeometry(0.09, 0.12, 1.1, 10), at(f, 0, 0.66, 0), STEEL);
  b.add(new THREE.BoxGeometry(0.42, 0.44, 0.86), at(f, 0, 1.44, 0.1), 0x1c1f26);
  b.add(new THREE.BoxGeometry(0.44, 0.1, 0.5), at(f, 0, 1.71, 0.0), 0x2c313c);
  b.add(new THREE.CylinderGeometry(0.15, 0.19, 0.36, 12), at(f, 0, 1.44, 0.7, Math.PI / 2), 0x0f1115);
  b.add(new THREE.BoxGeometry(0.36, 0.3, 0.06), at(f, 0, 1.52, -0.38), 0x0c0d10);
  b.add(new THREE.BoxGeometry(0.03, 0.03, 0.7), at(f, 0.3, 1.2, -0.3, 0.5), STEEL); // pan handle
  glow.add(new THREE.BoxGeometry(0.07, 0.07, 0.03), at(f, 0, 1.71, 0.54), new THREE.Color(2.4, 0.2, 0.2)); // tally light
  glow.add(new THREE.BoxGeometry(0.3, 0.22, 0.01), at(f, 0, 1.52, -0.412), new THREE.Color(0.35, 0.5, 0.7));
}

interface Pop { t: number; amt: number; }

export class StudioGfx {
  group = new THREE.Group();
  private crowd: THREE.InstancedMesh | null = null;
  private crowdRows: number[] = []; // instances per quality tier: all rows, two rows, one row
  private uTime = { value: 0 }; private uPop = { value: 0 };
  private beams: THREE.Mesh; private beamOp = { value: 0.2 };
  private applauseMat: THREE.MeshBasicMaterial; private onAirMat: THREE.MeshBasicMaterial;
  private board = new Scoreboard(); private boardT = 0;
  private sealed = false;
  /** The board keeps the result to itself (the staged ending, until the winner is called). */
  seal(on: boolean) { if (on !== this.sealed) { this.sealed = on; this.boardT = 0; } }
  private jib = new THREE.Group();
  private liquid: THREE.Mesh; private level = 0.82; private levelTo = 0.82;
  private pop = 0; private hold = 0; private applause = 0;
  private w: World | null = null; private me = -1;
  private quality: Quality = 'high';
  private carpetSlot: MT.Slot;
  private pops: Pop[] = [];

  constructor(_map: StoreMap, aniso: number) {
    const carpet = new Batch(1); // gallery tiers: stage carpet, UVs in metres for the carpet scan
    const st = new Batch(), glow = new Batch(), sign = new Batch(), lit = new Batch(), air = new Batch(), jibB = new Batch(), beam = new Batch();
    const atlas = studioAtlas(); atlas.anisotropy = Math.min(8, aniso);
    const seats: { p: [number, number, number]; fx: number; fz: number; row: number }[] = [];

    // ---------- audience galleries on the court walls, sponsor banners on their backs ----------
    let ban = 0;
    for (const s of SIDES) {
      const [nx, nz] = NRM(s);
      for (const [u0, u1] of GALLERY_U) {
        sbox(st, s, u0 - 0.05, u1 + 0.05, -0.75, 1.9, H0 - 0.14, H0, STEEL_DK);
        for (let k = 0; k < 3; k++) sbox(carpet, s, u0, u1, -0.7 + k * 0.85, 1.9, H0, H0 + 0.1 + k * 0.45, CARPET, 0.8);
        // front board with a rail and a light strip under it
        sbox(st, s, u0 - 0.06, u1 + 0.06, -0.82, -0.72, H0 - 0.5, H0 + 0.6, ROYAL);
        sbox(st, s, u0 - 0.08, u1 + 0.08, -0.85, -0.69, H0 + 0.6, H0 + 0.67, YELLOW);
        { const a = P(s, u0 + 0.2, -0.8, H0 - 0.55), c = P(s, u1 - 0.2, -0.74, H0 - 0.5); glow.box(Math.min(a[0], c[0]), a[1], Math.min(a[2], c[2]), Math.max(a[0], c[0]), c[1], Math.max(a[2], c[2]), new THREE.Color(1.5, 1.4, 1.2), { bottom: true, shade: 1 }); }
        // back wall and stepped end walls
        sbox(st, s, u0 - 0.06, u1 + 0.06, 1.86, 1.95, H0 - 0.32, 7.55, 0x1b2230);
        for (const ue of [u0 - 0.06, u1]) for (let k = 0; k < 3; k++) sbox(st, s, ue, ue + 0.06, -0.72 + k * 0.85, k === 2 ? 1.86 : -0.72 + (k + 1) * 0.85, H0, H0 + 0.85 + k * 0.45, ROYAL_DK);
        // brackets down to the wall top
        for (const ub of [u0 + 0.5, (u0 + u1) / 2, u1 - 0.5]) {
          sbox(st, s, ub - 0.07, ub + 0.07, 0.15, 0.85, 3.8, H0 - 0.14, STEEL);
          const a = P(s, ub, 0.1, 4.05), c = P(s, ub, -0.7, H0 - 0.16), a2 = P(s, ub, 0.9, 4.05), c2 = P(s, ub, 1.85, H0 - 0.16);
          rod(st, a[0], a[1], a[2], c[0], c[1], c[2], 0.045, STEEL); rod(st, a2[0], a2[1], a2[2], c2[0], c2[1], c2[2], 0.045, STEEL);
        }
        // banner facing the neighbouring department
        { const c = P(s, (u0 + u1) / 2, 1.96, 6.22); quad(sign, c[0], c[1], c[2], nx, nz, 6.6, 2.3, BANNER_CELLS[ban++ % 8]); }
        // seats
        for (let k = 0; k < 3; k++) {
          const n = Math.floor((u1 - u0 - 0.5) / 0.62);
          for (let i = 0; i < n; i++) seats.push({ p: P(s, u0 + 0.42 + i * 0.62 + (k % 2) * 0.12, -0.7 + k * 0.85 + 0.48, H0 + 0.1 + k * 0.45), fx: -nx, fz: -nz, row: k });
        }
      }
    }

    // ---------- the host's booth over the north doorway ----------
    {
      const s = SIDES[0], [nx, nz] = NRM(s);
      sbox(st, s, 39.2, 44.8, -0.62, 1.2, 4.8, H0, STEEL_DK);
      sbox(st, s, 39.7, 44.3, -0.58, -0.08, H0, 5.98, INK);
      sbox(st, s, 39.6, 44.4, -0.62, -0.04, 5.98, 6.05, YELLOW);
      { const c = P(s, 42, -0.59, 5.46); quad(sign, c[0], c[1], c[2], -nx, -nz, 3.8, 0.95, LOGO_CELL); }
      sbox(st, s, 39.2, 44.8, 1.1, 1.2, H0, 7.7, ROYAL_DK);
      { const c = P(s, 43.3, 1.09, 6.95); quad(sign, c[0], c[1], c[2], -nx, -nz, 2.2, 1.1, HOST_CELL); }
      for (const u of [39.35, 44.65]) {
        sbox(st, s, u - 0.12, u + 0.12, -0.5, -0.26, H0, 7.3, INK);
        const a = P(s, u - 0.05, -0.53, 5.2), c = P(s, u + 0.05, -0.5, 7.2);
        glow.box(Math.min(a[0], c[0]), a[1], Math.min(a[2], c[2]), Math.max(a[0], c[0]), c[1], Math.max(a[2], c[2]), new THREE.Color(1.8, 1.5, 0.5), { bottom: true, shade: 1 });
      }
      // the host: loud blazer, big hair, one arm up with the microphone
      const f = frame(P(s, 41.3, 0.42, H0), -nx, -nz);
      person(st, f, 0xc81f6e, 0x3a2414, 0xe8b48c, { blazer: true });
      st.add(new THREE.SphereGeometry(0.19, 10, 6), at(f, 0, 1.9, -0.05, 0, 0, 0, 1.05, 0.7, 1.0), 0x3a2414);
      st.add(new THREE.CylinderGeometry(0.055, 0.05, 0.5, 6), at(f, 0.27, 1.42, 0.12, -1.1, 0, -0.25), 0xc81f6e);
      st.add(new THREE.CylinderGeometry(0.02, 0.02, 0.2, 6), at(f, 0.2, 1.68, 0.3, -0.5), 0x111317);
      st.add(new THREE.SphereGeometry(0.045, 8, 6), at(f, 0.2, 1.77, 0.35), 0x30343c);
      st.add(new THREE.CylinderGeometry(0.055, 0.05, 0.5, 6), at(f, -0.27, 1.25, 0.1, -0.7, 0, 0.2), 0xc81f6e);
      // cue cards and a desk microphone
      st.add(new THREE.BoxGeometry(0.3, 0.02, 0.2), at(f, -0.5, 1.115, 0.72, 0, 0.3), 0xf1ede2);
      st.add(new THREE.CylinderGeometry(0.012, 0.012, 0.3, 5), at(f, 0.55, 1.25, 0.75, 0.5), 0x111317);
    }

    // ---------- camera platforms over the west and east doorways, a jib over the south one ----------
    for (const si of [2, 3, 1]) {
      const s = SIDES[si], [nx, nz] = NRM(s);
      sbox(st, s, 40.0, 44.0, -0.6, 1.15, 4.8, 4.93, STEEL_DK);
      // guard rail on the three open sides
      for (const [a0, a1, b0, b1] of [[40.0, 44.0, -0.6, -0.56], [40.0, 40.04, -0.6, 1.15], [43.96, 44.0, -0.6, 1.15]]) sbox(st, s, a0, a1, b0, b1, 5.86, 5.92, YELLOW);
      for (const u of [40.02, 42, 43.98]) { const a = P(s, u, -0.58, 4.93); rod(st, a[0], a[1], a[2], a[0], 5.9, a[2], 0.025, STEEL); }
      for (const u of [40.02, 43.98]) { const a = P(s, u, 1.12, 4.93); rod(st, a[0], a[1], a[2], a[0], 5.9, a[2], 0.025, STEEL); }
      if (si !== 1) {
        const f = frame(P(s, 42.6, 0.0, 4.93), -nx, -nz);
        tvCamera(st, f, glow);
        person(st, frame(P(s, 42.6, 0.62, 4.93), -nx, -nz), si === 2 ? 0x2d3340 : 0x3a2f4d, 0x1d1a17, si === 2 ? 0x8d5a3c : 0xe6b790, { headset: true });
        // an equipment case and a cable drum
        st.add(new THREE.BoxGeometry(0.7, 0.4, 0.45), at(frame(P(s, 40.8, 0.5, 4.93), -nx, -nz), 0, 0.2, 0), 0x22262e);
        st.add(new THREE.CylinderGeometry(0.22, 0.22, 0.26, 10), at(frame(P(s, 41.5, 0.75, 4.93), -nx, -nz), 0, 0.13, 0), 0x8a5a2b);
      } else {
        // jib: column and pivot here, the arm itself swings in update()
        const base = P(s, 42, 0.35, 4.93);
        st.add(new THREE.CylinderGeometry(0.16, 0.22, 1.7, 10), _m.makeTranslation(base[0], base[1] + 0.85, base[2]), STEEL);
        st.add(new THREE.BoxGeometry(0.9, 0.12, 0.9), _m.makeTranslation(base[0], base[1] + 0.06, base[2]), 0x2a2f39);
        this.jib.position.set(base[0], base[1] + 1.75, base[2]);
        person(st, frame(P(s, 43.1, 0.75, 4.93), -nx, -nz), 0x2d3340, 0x6b4a2a, 0xd9a47c, { headset: true });
        // arm along local +z (into the court), tipped up a little
        const tilt = -0.14, f = new THREE.Matrix4().makeRotationX(tilt);
        jibB.add(new THREE.BoxGeometry(0.16, 0.2, 8.6), at(f, 0, 0, 2.7), 0xd9dde3);
        jibB.add(new THREE.BoxGeometry(0.05, 0.05, 8.2), at(f, 0, 0.36, 2.7), STEEL);
        for (let k = 0; k < 8; k++) jibB.add(new THREE.BoxGeometry(0.04, 0.38, 0.04), at(f, 0, 0.17, -1.2 + k * 1.1, k % 2 ? 0.3 : -0.3), STEEL);
        jibB.add(new THREE.BoxGeometry(0.5, 0.5, 0.6), at(f, 0, -0.1, -1.5), 0x1b1e25); // counterweight
        jibB.add(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 6), at(f, 0, -0.3, 6.9), STEEL);
        jibB.add(new THREE.BoxGeometry(0.34, 0.3, 0.6), at(f, 0, -0.66, 6.95, -tilt + 0.35), 0x1c1f26);
        jibB.add(new THREE.CylinderGeometry(0.11, 0.14, 0.26, 10), at(f, 0, -0.76, 7.33, -tilt + 0.35 + Math.PI / 2), 0x0f1115);
        this.jib.rotation.y = Math.atan2(-nx, -nz);
      }
    }

    // ---------- ON AIR boxes facing each department that borders the court ----------
    for (let si = 0; si < 4; si++) {
      const s = SIDES[si], [nx, nz] = NRM(s);
      const h = si === 0 ? 6.5 : 5.42, v = si === 0 ? 1.21 : 1.16;
      const c = P(s, 42, v + 0.09, h);
      sbox(st, s, 40.75, 43.25, v, v + 0.08, si === 0 ? h - 0.36 : 4.8, h + 0.36, INK);
      quad(air, c[0], c[1], c[2], nx, nz, 2.4, 0.6, ONAIR_CELL);
    }

    // ---------- on the ring truss: applause signs, coloured cans and their beams, scoreboards, the gunk tank ----------
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI / 2, cx = CX + Math.cos(a) * RING_R, cz = CZ + Math.sin(a) * RING_R, nx = Math.cos(a), nz = Math.sin(a);
      const f = frame([cx, 8.32, cz], nx, nz);
      st.add(new THREE.BoxGeometry(2.8, 0.82, 0.16), at(f, 0, 0, 0), INK);
      quad(lit, cx + nx * 0.09, 8.32, cz + nz * 0.09, nx, nz, 2.6, 0.65, APPLAUSE_CELL);
      quad(lit, cx - nx * 0.09, 8.32, cz - nz * 0.09, -nx, -nz, 2.6, 0.65, APPLAUSE_CELL);
      for (const o of [-1.2, 1.2]) rod(st, cx - nz * o, 8.73, cz + nx * o, cx - nz * o, RING_Y, cz + nx * o, 0.02, STEEL);
    }
    const CAN: [number, number, number][] = [[2.6, 0.25, 1.9], [0.3, 1.9, 2.4], [2.4, 1.5, 0.3], [0.5, 2.3, 0.5]];
    for (let k = 0; k < 8; k++) {
      const a = Math.PI / 8 + k * Math.PI / 4, cx = CX + Math.cos(a) * RING_R, cz = CZ + Math.sin(a) * RING_R;
      const tx = CX + Math.cos(a + 0.55) * 3.6, tz = CZ + Math.sin(a + 0.55) * 3.6;
      const col = CAN[k % 4];
      _v.set(cx - tx, RING_Y - 0.4, cz - tz); const L = _v.length(); _v.normalize(); // floor → can
      _q.setFromUnitVectors(_Y, _v);
      st.add(new THREE.CylinderGeometry(0.2, 0.26, 0.5, 10, 1, true), _m.compose(_v2.set(cx, RING_Y - 0.4, cz), _q, _one), 0x16181d);
      st.add(new THREE.BoxGeometry(0.06, 0.4, 0.5), _m.makeTranslation(cx, RING_Y - 0.14, cz), STEEL);
      glow.add(new THREE.CircleGeometry(0.24, 10).rotateX(Math.PI / 2), _m.compose(_v2.set(cx - _v.x * 0.26, RING_Y - 0.4 - _v.y * 0.26, cz - _v.z * 0.26), _q, _one), new THREE.Color(col[0], col[1], col[2]));
      // the beam: a narrow cone of haze from the can to the floor, brighter at the lamp
      const g = new THREE.CylinderGeometry(0.2, 1.35, L, 14, 1, true).toNonIndexed();
      const pos = g.getAttribute('position'), cols = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) { const top = pos.getY(i) > 0 ? 0.5 : 0.05; cols[i * 3] = col[0] * top; cols[i * 3 + 1] = col[1] * top; cols[i * 3 + 2] = col[2] * top; }
      g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
      g.applyMatrix4(_m.compose(_v2.set((cx + tx) / 2, (RING_Y - 0.4) / 2, (cz + tz) / 2), _q, _one));
      const base = beam.pos.length / 3, gp = g.getAttribute('position'), gn = g.getAttribute('normal'), gc = g.getAttribute('color');
      for (let i = 0; i < gp.count; i++) { beam.pos.push(gp.getX(i), gp.getY(i), gp.getZ(i)); beam.nor.push(gn.getX(i), gn.getY(i), gn.getZ(i)); beam.col.push(gc.getX(i), gc.getY(i), gc.getZ(i)); beam.uv.push(0, 0); beam.idx.push(base + i); }
      g.dispose();
    }
    const boardB = new Batch();
    for (const k of [0, 1, 3]) {
      const a = Math.PI / 4 + k * Math.PI / 2, nx = Math.cos(a), nz = Math.sin(a), cx = CX + nx * RING_R, cz = CZ + nz * RING_R;
      st.add(new THREE.BoxGeometry(4.24, 2.5, 0.16), at(frame([cx, 7.3, cz], nx, nz), 0, 0, 0), INK);
      quad(boardB, cx + nx * 0.09, 7.3, cz + nz * 0.09, nx, nz, 4.0, 2.25, [0, 0, 1, 1]);
      quad(boardB, cx - nx * 0.09, 7.3, cz - nz * 0.09, -nx, -nz, 4.0, 2.25, [0, 0, 1, 1]);
      for (const o of [-1.8, 1.8]) rod(st, cx - nz * o, 8.55, cz + nx * o, cx - nz * o, RING_Y, cz + nx * o, 0.025, STEEL);
    }
    // the tank: glass, a steel frame, a funnel and nozzle, a level gauge facing the court
    const ta = Math.PI / 4 + Math.PI, tx = CX + Math.cos(ta) * RING_R, tz = CZ + Math.sin(ta) * RING_R, T0 = 6.4, T1 = 8.72;
    {
      st.add(new THREE.CylinderGeometry(1.34, 1.34, 0.14, 20), _m.makeTranslation(tx, T0 - 0.07, tz), STEEL);
      st.add(new THREE.CylinderGeometry(1.34, 1.34, 0.14, 20), _m.makeTranslation(tx, T1 + 0.07, tz), STEEL);
      st.add(new THREE.CylinderGeometry(1.25, 0.26, 0.9, 20, 1, true), _m.makeTranslation(tx, T0 - 0.59, tz), 0x8791a0);
      st.add(new THREE.CylinderGeometry(0.22, 0.26, 0.5, 12, 1, true), _m.makeTranslation(tx, T0 - 1.28, tz), GUNK_DK);
      st.add(new THREE.TorusGeometry(0.3, 0.035, 6, 14), _m.makeTranslation(tx, T0 - 1.0, tz + 0.3), RED);
      for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4, x = tx + Math.cos(a) * 1.31, z = tz + Math.sin(a) * 1.31; rod(st, x, T0 - 0.1, z, x, RING_Y + 0.7, z, 0.045, STEEL); }
      for (const h of [T0 + 0.75, T0 + 1.55]) st.add(new THREE.TorusGeometry(1.29, 0.03, 5, 24).rotateX(Math.PI / 2), _m.makeTranslation(tx, h, tz), STEEL);
      // gauge on the side that faces the court
      const gx = -Math.cos(ta), gz = -Math.sin(ta), f = frame([tx + gx * 1.33, T0, tz + gz * 1.33], gx, gz);
      st.add(new THREE.BoxGeometry(0.2, T1 - T0 - 0.1, 0.04), at(f, 0, (T1 - T0) / 2, 0), 0xe9ecef);
      for (let k = 1; k < 8; k++) st.add(new THREE.BoxGeometry(k % 2 ? 0.08 : 0.14, 0.025, 0.05), at(f, k % 2 ? -0.05 : -0.02, k * (T1 - T0) / 8, 0.01), 0x111317);
      // stencilled plates under the tank, toward the court and away from it
      quad(sign, tx + gx * 0.9, T0 - 1.75, tz + gz * 0.9, gx, gz, 1.7, 0.85, GUNK_CELL);
      quad(sign, tx - gx * 0.9, T0 - 1.75, tz - gz * 0.9, -gx, -gz, 1.7, 0.85, GUNK_CELL);
      st.add(new THREE.BoxGeometry(1.76, 0.9, 1.74), at(frame([tx, T0 - 1.75, tz], gx, gz), 0, 0, 0), 0x2a2f39);
      // feed: up from the lid, across to the north main
      rod(st, tx, T1 + 0.1, tz, tx, PIPE_Y, tz, 0.11, GUNK); rod(st, tx, PIPE_Y, tz, CX, PIPE_Y, tz, 0.11, GUNK);
    }

    // ---------- gunk mains under the roof: a loop through the outer departments, spurs to the court, drop nozzles ----------
    const pipe = (ax: number, az: number, bx: number, bz: number) => {
      rod(st, ax, PIPE_Y, az, bx, PIPE_Y, bz, 0.1, GUNK);
      const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / 7));
      for (let i = 0; i <= n; i++) {
        const t = i / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        st.add(new THREE.CylinderGeometry(0.135, 0.135, 0.14, 8), _m.compose(_v2.set(x, PIPE_Y, z), _q.setFromUnitVectors(_Y, _v.set(bx - ax, 0, bz - az).normalize()), _one), GUNK_DK);
        if (i > 0 && i < n) { // drop nozzle and a hanger up to the steel
          rod(st, x, PIPE_Y, z, x, PIPE_Y - 0.45, z, 0.06, GUNK);
          st.add(new THREE.CylinderGeometry(0.07, 0.17, 0.2, 8, 1, true), _m.makeTranslation(x, PIPE_Y - 0.55, z), 0x8791a0);
          rod(st, x, PIPE_Y + 0.1, z, x, 11.3, z, 0.012, 0x7f8a98);
        }
      }
    };
    pipe(14, 14, 70, 14); pipe(70, 14, 70, 70); pipe(70, 70, 14, 70); pipe(14, 70, 14, 14);
    pipe(42, 14, 42, tz); pipe(42, 70, 42, CZ + RING_R + 0.2); pipe(14, 42, CX - RING_R - 0.2, 42); pipe(70, 42, CX + RING_R + 0.2, 42);
    for (const [x, z] of [[14, 14], [70, 14], [14, 70], [70, 70]]) {
      st.add(new THREE.CylinderGeometry(0.5, 0.5, 0.8, 14), _m.makeTranslation(x, PIPE_Y + 0.55, z), 0x8791a0);
      st.add(new THREE.SphereGeometry(0.5, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2), _m.makeTranslation(x, PIPE_Y + 0.95, z), 0x8791a0);
      st.add(new THREE.CylinderGeometry(0.52, 0.52, 0.24, 14, 1, true), _m.makeTranslation(x, PIPE_Y + 0.55, z), GUNK);
    }

    // ---------- meshes ----------
    const stMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.68, metalness: 0.12 });
    const add = (m: THREE.Mesh, hide = true) => { m.castShadow = false; m.receiveShadow = false; m.matrixAutoUpdate = false; this.group.add(m); if (hide) MIRROR_HIDE.push(m); return m; };
    add(st.mesh(stMat, false));
    // the gallery tiers are carpeted: the carpet scan swaps in by tier (materials.ts), plain colour on low
    const carpetMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    const carpetMesh = add(carpet.mesh(carpetMat, false));
    this.carpetSlot = MT.slot([carpetMesh], carpetMat, () => ['carpet'], (_lvl, sets) => {
      const sm = sets.carpet;
      if (!sm) return null;
      const m = new THREE.MeshStandardMaterial({ vertexColors: true });
      return { mat: m, own: MT.applySet(m, sm, { rough: 0.92, ao: 0.8 }) };
    }, { owner: this });
    add(glow.mesh(new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, fog: false }), false));
    add(sign.mesh(new THREE.MeshStandardMaterial({ map: atlas, vertexColors: true, roughness: 0.78, metalness: 0 }), false));
    this.applauseMat = new THREE.MeshBasicMaterial({ map: atlas, toneMapped: false, fog: false });
    this.onAirMat = new THREE.MeshBasicMaterial({ map: atlas, toneMapped: false, fog: false });
    add(lit.mesh(this.applauseMat, false)); add(air.mesh(this.onAirMat, false));
    add(boardB.mesh(new THREE.MeshBasicMaterial({ map: this.board.tex, toneMapped: false, fog: false, color: new THREE.Color(1.15, 1.15, 1.15) }), false));
    const jm = jibB.mesh(stMat, false); jm.castShadow = false; jm.receiveShadow = false; this.jib.add(jm); this.group.add(this.jib); MIRROR_HIDE.push(this.jib);
    // haze cones: additive, and faded where the surface turns edge-on so they read as light, not as solid shapes
    const beamMat = new THREE.ShaderMaterial({
      uniforms: { uOp: this.beamOp }, vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
      vertexShader: 'varying vec3 vC; varying vec3 vN; varying vec3 vP; void main(){ vC = color; vN = normalMatrix * normal; vec4 mv = modelViewMatrix * vec4(position, 1.0); vP = mv.xyz; gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform float uOp; varying vec3 vC; varying vec3 vN; varying vec3 vP; void main(){ float f = abs(dot(normalize(vN), normalize(-vP))); gl_FragColor = vec4(vC * uOp * f * f * f, 1.0); }',
    });
    this.beams = add(beam.mesh(beamMat, false)); this.beams.renderOrder = 4;
    // tank contents and glass
    this.liquid = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 1, 20).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: GUNK, emissive: 0x1d5a06, emissiveIntensity: 0.9, roughness: 0.22, metalness: 0 }));
    this.liquid.position.set(tx, T0, tz); this.liquid.scale.y = (T1 - T0) * this.level; this.liquid.castShadow = false; this.group.add(this.liquid); MIRROR_HIDE.push(this.liquid);
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(1.26, 1.26, T1 - T0, 20, 1, true), new THREE.MeshStandardMaterial({ color: 0xd6ecff, transparent: true, opacity: 0.2, roughness: 0.05, metalness: 0, depthWrite: false, side: THREE.DoubleSide }));
    glass.position.set(tx, (T0 + T1) / 2, tz); glass.renderOrder = 3; add(glass);

    this.buildCrowd(seats);
  }

  // ---------- the audience: one instanced mesh, animated in the vertex shader ----------
  private buildCrowd(seats: { p: [number, number, number]; fx: number; fz: number; row: number }[]) {
    // parts are tagged in uv.x (0 skin, 1 shirt, 2 hair) and uv.y (1 = arm, raised when the room pops)
    const parts: THREE.BufferGeometry[] = [];
    const tag = (g: THREE.BufferGeometry, part: number, arm = 0) => {
      const ng = g.index ? g.toNonIndexed() : g; const n = ng.getAttribute('position').count, uv = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { uv[i * 2] = part; uv[i * 2 + 1] = arm; }
      ng.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); parts.push(ng);
    };
    tag(new THREE.BoxGeometry(0.38, 0.46, 0.22).translate(0, 0.23, 0), 1);
    tag(new THREE.BoxGeometry(0.09, 0.34, 0.1).translate(-0.245, 0.27, 0.03), 1, 1);
    tag(new THREE.BoxGeometry(0.09, 0.34, 0.1).translate(0.245, 0.27, 0.03), 1, 1);
    tag(new THREE.IcosahedronGeometry(0.15, 1).translate(0, 0.63, 0.01), 0);
    tag(new THREE.SphereGeometry(0.162, 8, 3, 0, Math.PI * 2, 0, Math.PI * 0.52).rotateX(-0.3).translate(0, 0.64, 0), 2);
    let total = 0; for (const g of parts) total += g.getAttribute('position').count;
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), uv = new Float32Array(total * 2), col = new Float32Array(total * 3).fill(1);
    let o = 0;
    for (const g of parts) {
      const p = g.getAttribute('position'), n = g.getAttribute('normal'), u = g.getAttribute('uv');
      pos.set(p.array as Float32Array, o * 3); nor.set(n.array as Float32Array, o * 3); uv.set(u.array as Float32Array, o * 2); o += p.count; g.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

    // front rows first, so lower tiers can simply draw fewer instances
    seats.sort((a, b) => a.row - b.row);
    const N = seats.length;
    this.crowdRows = [N, seats.filter(s => s.row < 2).length, seats.filter(s => s.row < 1).length];
    const tint = new Float32Array(N * 3), hair = new Float32Array(N * 3), seed = new Float32Array(N * 4);
    const SHIRTS = [0xd5202c, 0x2452c4, 0xf5c400, 0x1f9d55, 0xe8e8ea, 0x7b3fc4, 0xf07a1a, 0x18a8b8, 0x20242c, 0xe0559a, 0x8a94a3, 0x5b3a22];
    const HAIRS = [0x1b1512, 0x3a2414, 0x6b4a2a, 0xb98b4a, 0x8a2f18, 0x9aa0a8, 0x101114];
    let sd = 20231;
    const rnd = () => { sd = (sd * 1664525 + 1013904223) >>> 0; return sd / 4294967296; };
    const c = new THREE.Color();
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const uTime = this.uTime, uPop = this.uPop;
    addPatch(mat, 'studio-crowd', (sh) => {
      sh.uniforms.uTime = uTime; sh.uniforms.uPop = uPop;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aTint; attribute vec3 aHair; attribute vec4 aSeed; uniform float uTime; uniform float uPop;')
        .replace('#include <color_vertex>', `#include <color_vertex>
  { vec3 skin = mix(vec3(0.93, 0.70, 0.54), vec3(0.36, 0.22, 0.15), aSeed.z);
    vColor.rgb = uv.x < 0.5 ? skin : (uv.x < 1.5 ? aTint : aHair); }`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
  { float ex = uPop * (0.45 + 0.55 * aSeed.y);
    float bob = sin(uTime * (2.2 + aSeed.y * 5.5) + aSeed.x);
    transformed.y += (0.012 + 0.07 * ex) * bob + ex * 0.2 * aSeed.w;
    transformed.x += 0.02 * sin(uTime * 1.3 + aSeed.x * 2.0);
    if (uv.y > 0.5) { transformed.y += ex * (0.36 + 0.12 * sin(uTime * 11.0 + aSeed.x * 3.0)); transformed.x *= 1.0 + ex * 0.25; } }`);
    });
    const mesh = new THREE.InstancedMesh(geo, mat, N);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    seats.forEach((s, i) => {
      const adult = rnd() < 0.42, k = adult ? 1.0 + rnd() * 0.14 : 0.74 + rnd() * 0.14;
      q.setFromAxisAngle(_Y, Math.atan2(s.fx, s.fz) + (rnd() - 0.5) * 0.3);
      m.compose(p.set(s.p[0], s.p[1], s.p[2]), q, sc.set(k * (0.95 + rnd() * 0.15), k, k));
      mesh.setMatrixAt(i, m);
      c.set(SHIRTS[(rnd() * SHIRTS.length) | 0]); tint[i * 3] = c.r; tint[i * 3 + 1] = c.g; tint[i * 3 + 2] = c.b;
      c.set(HAIRS[(rnd() * HAIRS.length) | 0]); hair[i * 3] = c.r; hair[i * 3 + 1] = c.g; hair[i * 3 + 2] = c.b;
      seed[i * 4] = rnd() * 6.283; seed[i * 4 + 1] = adult ? rnd() * 0.6 : 0.4 + rnd() * 0.6; seed[i * 4 + 2] = rnd() < 0.5 ? rnd() * 0.3 : 0.35 + rnd() * 0.65; seed[i * 4 + 3] = rnd() < 0.55 ? 1 : 0;
    });
    geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(tint, 3));
    geo.setAttribute('aHair', new THREE.InstancedBufferAttribute(hair, 3));
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = false; mesh.receiveShadow = false; mesh.frustumCulled = false;
    this.crowd = mesh; this.group.add(mesh); MIRROR_HIDE.push(mesh);
  }

  setQuality(q: Quality) {
    this.quality = q;
    if (this.crowd) this.crowd.count = this.crowdRows[atLeast(q, 'high') ? 0 : q === 'medium' ? 1 : 2];
    // the floor mirror toggles `visible` on everything it hides, so tiers are done with the draw range instead
    const n = this.beams.geometry.index ? this.beams.geometry.index.count : 0;
    this.beams.geometry.setDrawRange(0, atLeast(q, 'high') ? n : q === 'medium' ? n / 2 : 0);
  }
  setWorld(w: World | null, me: number) {
    this.w = w; this.me = me; this.pop = 0; this.hold = 0; this.applause = 0; this.boardT = 0; this.level = this.levelTo = 0.82; this.pops.length = 0;
  }

  // the room reacts: `amt` is how big, `hold` keeps everyone on their feet for a while (the buzzer)
  private react(amt: number, hold = 0, delay = 0) {
    if (delay > 0) { this.pops.push({ t: delay, amt }); return; }
    this.pop = Math.max(this.pop, Math.min(1, amt)); this.hold = Math.max(this.hold, hold);
    if (amt >= 0.45) this.applause = Math.max(this.applause, 1.4 + amt);
  }
  event(ev: SimEvent, w: World, me: number) {
    const mine = me >= 0 && (ev.a === me || ev.b === me);
    const k = mine ? 1 : 0.7;
    switch (ev.type) {
      case 'ko': this.react(0.9 * k + 0.1); this.levelTo = Math.max(0.18, this.levelTo - 0.13); break;
      case 'eliminated': this.react(0.9); this.levelTo = Math.max(0.18, this.levelTo - 0.1); break;
      case 'knockdown': this.react(mine ? 0.6 : 0.3); break; // dozens a match: only the local ones lift the room
      case 'tackleHit': this.react(0.75 * k); break;
      case 'tackleMiss': this.react(0.55 * k, 0, 0.2); break;
      case 'jabHit': if ((ev.n ?? 1) >= 3) this.react(0.65 * k); break;
      case 'guardBreak': this.react(0.7 * k); break;
      case 'chargeHit': this.react(0.4 * k); break;
      case 'batHit': if (ev.n === 1) this.react(0.7 * k); break; // home run
      case 'ram': this.react(((ev.n ?? 0) >= 100 ? 0.95 : 0.55) * k); break;
      case 'slip': case 'gunked': this.react(0.75 * k, 0, 0.15); break;
      case 'taunt': this.react(0.35 * k); break;
      case 'gadgetBreak': this.react(0.5 * k, 0, 0.2); break;
      case 'broadside': this.react(0.6); break;
      case 'strike': case 'slam': this.react(1 * k); break;
      case 'trick': this.react(0.8 * k); break;
      case 'wipeout': this.react(0.9 * k, 0, 0.1); break;
      case 'rampUp': this.react(0.7); break;
      case 'bop': this.react((ev.n ?? 0) > 70 ? 0.35 * k : 0); break;
      case 'jumpScore': this.react(ev.k === 'lead' ? 1 : 0.45 * k, ev.k === 'lead' ? 0.6 : 0); break;
      case 'bigAir': this.react((ev.s === 'record' ? 0.9 : 0.5) * k); break;
      case 'bowl': case 'ballCatch': this.react(0.7 * k); break;
      case 'spill': if ((ev.n ?? 0) >= 3) this.react(0.4); break;
      case 'retagDone': if ((ev.k ?? '-1') !== '-1' && (ev.n ?? 0) >= 2) this.react((ev.s ? 0.85 : 0.5) * k); break;
      case 'segWarn': this.react(0.7); break;
      case 'segEnd': this.react((ev.n ?? 0) > 0 ? 0.95 : 0.3, (ev.n ?? 0) > 0 ? 1.4 : 0); break;
      case 'goldGrab': case 'goldDrop': case 'bountyHit': this.react(0.6 * k); break;
      case 'dump': this.react(1, 1.6); this.levelTo = Math.max(0.05, this.levelTo - 0.45); break;
      case 'payback': this.react(0.75 * k); break;
      case 'restock': this.react(0.8); break;
      case 'leader': this.react(0.7); break;
      case 'horn': this.react(1, 2.5); break;
      case 'count': if (ev.k === 'end') this.react(0.35 + (10 - (ev.n ?? 10)) * 0.05); break;
      case 'buzzer': case 'end': this.react(1, 7); break;
    }
    void w;
  }

  update(w: World | null, time: number, dt: number, _cam: THREE.Camera) {
    // texture upgrades (materials.ts) hold their big uploads and new programs while a contestant's match is being
    // played (dt is 0 while paused; the title's attract match has no contestant), and go ahead between frames otherwise
    MT.setPlaying(this.me >= 0 && !!w && w.ms.phase !== 'ended' && dt > 0);
    MT.pumpSwaps();
    this.uTime.value = time;
    for (let i = this.pops.length - 1; i >= 0; i--) { const p = this.pops[i]; p.t -= dt; if (p.t <= 0) { this.pops.splice(i, 1); this.react(p.amt); } }
    if (this.hold > 0) this.hold -= dt; else this.pop = Math.max(0, this.pop - dt * 0.55);
    // idle fidget: the room is never perfectly still
    this.uPop.value += (Math.max(this.pop, 0.06) - this.uPop.value) * Math.min(1, dt * 9);
    // APPLAUSE flashes while the floor manager wants noise; ON AIR glows whenever tape is rolling
    this.applause = Math.max(0, this.applause - dt);
    const on = this.applause > 0 && (Math.floor(time * 5) & 1) === 0;
    this.applauseMat.color.setScalar(this.applause > 0 ? (on ? 1.8 : 0.7) : 0.16);
    const live = !!w && (w.ms.phase === 'play' || w.ms.phase === 'countdown' || w.ms.phase === 'intro');
    this.onAirMat.color.setScalar(live ? 1.35 + 0.25 * Math.sin(time * 2.4) : 0.2);
    this.beamOp.value = 0.2 + 0.03 * Math.sin(time * 0.7) + 0.16 * this.uPop.value;
    this.jib.children[0].rotation.y = Math.sin(time * 0.21) * 0.4;
    // tank level: every knockout draws it down, the pumps top it back up
    this.levelTo = Math.min(0.82, this.levelTo + dt * 0.012);
    this.level += (this.levelTo - this.level) * Math.min(1, dt * 1.6);
    this.liquid.scale.y = (8.72 - 6.4) * this.level;

    // scoreboard: once a second is plenty
    this.boardT -= dt;
    if (this.boardT <= 0) {
      this.boardT = 1;
      if (!w) this.board.draw('AISLE RIOT', '', 'STAND BY', []);
      else if (this.sealed) this.board.draw(w.mode === 'lss' ? 'LAST SHOPPER STANDING' : 'TOY RUN', '', 'WHO WON?', []);
      else {
        const ms = w.ms, lss = w.mode === 'lss';
        const mm = (s: number) => { s = Math.max(0, Math.ceil(s)); return ((s / 60) | 0) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60); };
        const clock = ms.phase === 'play' ? (w.mode === 'toyrun' ? mm(ms.duration - w.time) : mm(w.time)) : ms.phase === 'ended' ? 'FINAL' : '';
        if (ms.phase === 'intro' || ms.phase === 'countdown') this.board.draw(lss ? 'LAST SHOPPER STANDING' : w.mode === 'practice' ? 'PRACTICE AISLE' : 'TOY RUN', '', 'LIVE IN ' + Math.max(1, Math.ceil(ms.phase === 'countdown' ? 3 - ms.t : 3)), []);
        else if (ms.seg?.jump && ms.seg.phase !== 'warn') {
          // while there is a ramp in the building it is the only score anybody wants
          const j = ms.seg.jump, rows = w.shoppers.filter(s => j.mine[s.id] > 0).sort((a, b) => j.mine[b.id] - j.mine[a.id] || a.id - b.id).slice(0, 3).map(s => { const cc = CONTESTANTS[s.id % CONTESTANTS.length]; return { name: s.id === this.me ? 'YOU' : s.name, score: j.mine[s.id].toFixed(1), hue: cc.hue, sat: cc.sat, lit: cc.lit }; });
          this.board.draw('THE BIG JUMP', ms.seg.phase === 'live' ? mm(ms.seg.len - ms.seg.t) : 'FINAL', 'WHO IS FIRST?', rows);
        } else {
          const rows: BoardRow[] = [];
          const list = w.shoppers.filter(s => (lss ? s.state !== 'out' : !s.gone)).sort((a, b) => (lss ? b.comp - a.comp || b.stat.kos - a.stat.kos : b.score - a.score) || a.id - b.id);
          for (const s of list.slice(0, 3)) { const cc = CONTESTANTS[s.id % CONTESTANTS.length]; rows.push({ name: s.id === this.me ? 'YOU' : s.name, score: lss ? Math.round(s.comp) : s.score, hue: cc.hue, sat: cc.sat, lit: cc.lit }); }
          this.board.draw(lss ? `${list.length} STANDING` : 'TOY RUN', clock, '', rows);
        }
      }
    }
  }

  dispose() {
    this.carpetSlot.dispose(); MT.cancelSwaps(this);
    this.group.traverse(o => {
      const i = MIRROR_HIDE.indexOf(o); if (i >= 0) MIRROR_HIDE.splice(i, 1);
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) { (mat as THREE.MeshStandardMaterial).map?.dispose(); mat.dispose(); }
      if ((m as THREE.InstancedMesh).isInstancedMesh) (m as THREE.InstancedMesh).dispose();
    });
  }
}
