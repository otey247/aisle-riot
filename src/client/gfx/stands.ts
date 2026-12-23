// TRY ME stands: a heavy foot, a fat coil spring, a sign box that shouts, and an unboxed toy weapon turning on top.
// The spring is real enough to nod when somebody brushes past, whip when the weapon is snatched and pop when the
// store puts another one out.
import * as THREE from 'three';
import type { World } from '../../sim/world';
import type { SimEvent } from '../../sim/state';
import type { GadgetKind } from '../../sim/defs';
import { clamp } from '../../sim/util';
import { Batch } from './batch';
import { DISPLAY_FONT } from './textures';
import type { ActorsGfx } from './actors';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const YELLOW = 0xf5c400, INK = 0x15171c, RED = 0xd5202c;
const SPRING_Y = 0.12, SPRING_H = 0.38, COILS = 5; // the spring runs from the foot to the bottom of the sign box
const BOX = 0.6, BOX_H = 0.33;

function signFace(text: string, bg: string, fg: string): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 256; c.height = 140;
  const g = c.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, 256, 140);
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  let fs = 104; g.font = `${fs}px ${DISPLAY_FONT}`;
  while (g.measureText(text).width > 224 && fs > 30) { fs -= 4; g.font = `${fs}px ${DISPLAY_FONT}`; }
  g.fillText(text, 128, 76);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function coil(): THREE.BufferGeometry {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= COILS * 14; i++) { const a = i / 14 * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * 0.1, i / (COILS * 14), Math.sin(a) * 0.1)); }
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), COILS * 18, 0.021, 6, false);
}

interface Node { mesh: THREE.Mesh | null; kind: GadgetKind | ''; ax: number; az: number; vx: number; vz: number; h: number; vh: number; pop: number; spin: number; }

export class StandsGfx {
  group = new THREE.Group();
  private foot: THREE.InstancedMesh; private coils: THREE.InstancedMesh; private full: THREE.InstancedMesh; private empty: THREE.InstancedMesh; private cap: THREE.InstancedMesh;
  private nodes: Node[] = [];
  private junk: { dispose(): void }[] = [];

  constructor(private w: World, private actors: ActorsGfx) {
    const keep = <X extends { dispose(): void }>(x: X) => { this.junk.push(x); return x; };
    const n = Math.max(1, w.stands.length);
    const inst = (g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[]) => {
      const im = new THREE.InstancedMesh(g, m, n); im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; im.count = w.stands.length; this.group.add(im); return im;
    };
    // the foot: cast iron painted black, with a yellow kick ring
    const fb = new Batch();
    const disc = (r0: number, r1: number, y0: number, y1: number, col: number) => { const c = new THREE.CylinderGeometry(r1, r0, y1 - y0, 28); fb.add(c, new THREE.Matrix4().makeTranslation(0, (y0 + y1) / 2, 0), col); c.dispose(); };
    disc(0.36, 0.34, 0, 0.05, INK); disc(0.33, 0.31, 0.05, 0.075, YELLOW); disc(0.15, 0.13, 0.075, SPRING_Y + 0.01, INK);
    this.foot = inst(keep(fb.geometry()), keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.1 })));
    this.coils = inst(keep(coil()), keep(new THREE.MeshStandardMaterial({ color: RED, roughness: 0.28, metalness: 0.25 })));
    // the sign box: a word on each side, so it reads from any aisle
    const box = keep(new THREE.BoxGeometry(BOX, BOX_H, BOX));
    const side = (text: string, bg: string, fg: string, glow: number) => {
      const map = keep(signFace(text, bg, fg));
      const s = keep(new THREE.MeshStandardMaterial({ map, roughness: 0.5, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: glow }));
      const e = keep(new THREE.MeshStandardMaterial({ color: INK, roughness: 0.6 }));
      return [s, s, e, e, s, s];
    };
    this.full = inst(box, side('TRY ME!', '#f5c400', '#0b0c0f', 0.32));
    this.empty = inst(box, side('GONE!', '#1b1e25', '#ffffff', 0.06));
    // a turntable for the toy
    const cb = new Batch();
    { const c = new THREE.CylinderGeometry(0.21, 0.25, 0.05, 24); cb.add(c, new THREE.Matrix4(), RED); c.dispose(); }
    this.cap = inst(keep(cb.geometry()), keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3 })));
    for (const s of w.stands) this.nodes.push({ mesh: null, kind: '', ax: 0, az: 0, vx: 0, vz: 0, h: 0, vh: 0, pop: 1, spin: s.id * 1.3 });
  }

  event(ev: SimEvent, w: World) {
    const n = ev.b !== undefined ? this.nodes[ev.b] : undefined;
    if (!n || (ev.type !== 'standBump' && ev.type !== 'standGrab' && ev.type !== 'standStock')) return;
    if (ev.type === 'standStock') { n.pop = 0; n.vh -= 2.2; return; }
    const s = ev.a !== undefined && ev.a >= 0 ? w.shoppers[ev.a] : null;
    const k = ev.type === 'standGrab' ? 9 : clamp((ev.n ?? 3) * 1.3, 2.5, 12);
    const sp = s ? Math.hypot(s.vx, s.vy) : 0, ux = s && sp > 0.3 ? s.vx / sp : 0.7, uz = s && sp > 0.3 ? s.vy / sp : 0.7;
    n.vx += ux * k; n.vz += uz * k; n.vh += ev.type === 'standGrab' ? 2.4 : 0.6;
  }

  private toy(kind: GadgetKind): THREE.Mesh {
    const sh = this.actors.sh;
    const m = new THREE.Mesh(
      kind === 'bat' ? sh.bat : kind === 'blaster' ? sh.blaster : kind === 'noodle' ? sh.noodleFull : kind === 'gunk' ? sh.balloon : kind === 'marbles' ? sh.bag : sh.ball,
      kind === 'balls' ? sh.ballM : kind === 'gunk' ? sh.gunkM : sh.gadget);
    m.castShadow = true;
    return m;
  }

  update(time: number, dt: number) {
    const w = this.w, h = Math.min(dt, 0.04);
    for (const s of w.stands) {
      const n = this.nodes[s.id], on = s.drop >= 0;
      // two damped springs (lean and squash), stepped twice so a slow frame cannot ring them up
      for (let k = 0; k < 2; k++) {
        const q = h / 2;
        n.vx += (-210 * n.ax - 5.5 * n.vx) * q; n.vz += (-210 * n.az - 5.5 * n.vz) * q; n.vh += (-260 * n.h - 9 * n.vh) * q;
        n.ax = clamp(n.ax + n.vx * q, -0.75, 0.75); n.az = clamp(n.az + n.vz * q, -0.75, 0.75); n.h = clamp(n.h + n.vh * q, -0.16, 0.2);
      }
      n.pop = Math.min(1, n.pop + dt * 3.2); n.spin += dt * 1.5;
      const top = SPRING_Y + SPRING_H + n.h, bend = Math.min(0.24, SPRING_H * 0.6);
      _s.set(1, 1, 1); _q.identity();
      this.foot.setMatrixAt(s.id, _m.compose(_p.set(s.x, 0, s.y), _q, _s));
      // everything above the foot leans about it
      _q.setFromEuler(_e.set(n.az * 0.8, 0, -n.ax * 0.8));
      this.coils.setMatrixAt(s.id, _m.compose(_p.set(s.x, SPRING_Y, s.y), _q, _s.set(1, SPRING_H + n.h, 1)));
      _s.set(1, 1, 1);
      const lx = s.x + n.ax * (bend + 0.1), lz = s.y + n.az * (bend + 0.1), drop = (n.ax * n.ax + n.az * n.az) * 0.12;
      const at = (y: number) => _p.set(lx, 0, lz).add(_v.set(0, y, 0).applyQuaternion(_q)).setY(top - drop + _v.y);
      _m.compose(at(BOX_H / 2), _q, _s);
      this.full.setMatrixAt(s.id, on ? _m : ZERO); this.empty.setMatrixAt(s.id, on ? ZERO : _m);
      this.cap.setMatrixAt(s.id, _m.compose(at(BOX_H + 0.022), _q, _s));
      // the toy
      if (n.kind !== (on ? s.kind : '')) {
        if (n.mesh) this.group.remove(n.mesh);
        n.kind = on ? s.kind : ''; n.mesh = on ? this.toy(s.kind) : null;
        if (n.mesh) this.group.add(n.mesh);
      }
      const m = n.mesh; if (!m) continue;
      const e = 1 - n.pop, k = n.pop <= 0 ? 0.001 : 1 + 2.7 * Math.pow(-e, 3) + 1.7 * e * e; // overshoots as it pops out
      const kd = s.kind, long = kd === 'bat' || kd === 'noodle';
      at(BOX_H + 0.05 + (long ? 0.03 : kd === 'blaster' ? 0.3 : 0.22) + (long ? 0 : Math.sin(time * 2.4 + s.id) * 0.02));
      m.position.copy(_p); m.scale.setScalar(Math.max(0.001, k) * (kd === 'bat' ? 1.35 : kd === 'noodle' ? 0.72 : kd === 'marbles' ? 2.3 : kd === 'gunk' ? 2 : kd === 'blaster' ? 1.75 : 1.5));
      _q2.setFromEuler(_e.set(0, n.spin, long ? 0.16 : 0)); m.quaternion.copy(_q).multiply(_q2);
    }
    for (const im of [this.foot, this.coils, this.full, this.empty, this.cap]) im.instanceMatrix.needsUpdate = true;
  }

  dispose() { for (const n of this.nodes) if (n.mesh) this.group.remove(n.mesh); for (const im of [this.foot, this.coils, this.full, this.empty, this.cap]) im.dispose(); for (const d of this.junk) d.dispose(); }
}
const _v = new THREE.Vector3(), _q2 = new THREE.Quaternion();
