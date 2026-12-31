// Geometry batching: thousands of coloured boxes collapse into a handful of draw calls.
import * as THREE from 'three';
import { addPatch } from './patch';
import { STORE } from '../../sim/defs';

const _c = new THREE.Color();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();

// Where what is being added stands tonight: an upright quarter turn or a mirroring in plan, or nothing (see `placed`).
let _at: THREE.Matrix4 | null = null, _flip = false;
const _an = new THREE.Matrix3();
/**
 * Whatever `draw` adds to any batch goes where `at` puts it: a fixture is drawn where it was designed and lands in the
 * room it has tonight. A mirroring turns the faces' winding round, and leaves print the right way round (plane()).
 */
export function placed(at: THREE.Matrix4 | null, draw: () => void) {
  if (!at) { draw(); return; }
  _at = at; _an.setFromMatrix4(at); _flip = at.determinant() < 0;
  try { draw(); } finally { _at = null; _flip = false; }
}

/** in the middle of a `placed`, something that has already been put where it belongs */
export function outside(draw: () => void) { const a = _at, f = _flip; _at = null; _flip = false; try { draw(); } finally { _at = a; _flip = f; } }
/** a turn of the whole hall about its middle, clockwise seen from above: north to east, once for each `k` */
export const quarterTurns = (k: number) => new THREE.Matrix4().makeTranslation(STORE / 2, 0, STORE / 2).multiply(new THREE.Matrix4().makeRotationY(-k * Math.PI / 2)).multiply(new THREE.Matrix4().makeTranslation(-STORE / 2, 0, -STORE / 2));

export class Batch {
  pos: number[] = []; nor: number[] = []; col: number[] = []; uv: number[] = []; idx: number[] = [];
  /**
   * World-planar UVs: with planar > 0, box() faces get UVs in world units × planar (unless a call passes its own
   * uvScale) and add() projects each triangle onto the plane its normal faces most, so tiling detail textures
   * keep one scale across every part. 0 (default) keeps 0..1 per face and the geometry's own UVs.
   */
  constructor(public planar = 0) {}

  private quad(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, dx: number, dy: number, dz: number, nx: number, ny: number, nz: number, r: number, g: number, b: number, u0 = 0, v0 = 0, u1 = 1, v1 = 1) {
    const i = this.pos.length / 3;
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(r, g, b, r, g, b, r, g, b, r, g, b);
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    if (_at) this.move(i, 4);
    if (_flip) this.idx.push(i, i + 2, i + 1, i, i + 3, i + 2); else this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** the last `n` corners, from `i`, to where they stand tonight */
  private move(i: number, n: number) {
    for (let k = i * 3; k < (i + n) * 3; k += 3) {
      _v.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]).applyMatrix4(_at!); this.pos[k] = _v.x; this.pos[k + 1] = _v.y; this.pos[k + 2] = _v.z;
      _n.set(this.nor[k], this.nor[k + 1], this.nor[k + 2]).applyMatrix3(_an); this.nor[k] = _n.x; this.nor[k + 1] = _n.y; this.nor[k + 2] = _n.z;
    }
  }

  // Axis-aligned box in render space (y up). Bottom face omitted unless asked.
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: THREE.ColorRepresentation, o: { bottom?: boolean; shade?: number; uvScale?: number } = {}) {
    _c.set(color);
    const r = _c.r, g = _c.g, b = _c.b;
    const sh = o.shade ?? 0.86; // fake AO: sides slightly darker than the top
    const us = o.uvScale ?? this.planar;
    const U = (a: number, c: number) => (us ? [a * us, c * us] : [0, 1]);
    const [ux0, ux1] = us ? [x0 * us, x1 * us] : [0, 1], [uy0, uy1] = us ? [y0 * us, y1 * us] : [0, 1], [uz0, uz1] = us ? [z0 * us, z1 * us] : [0, 1];
    void U;
    this.quad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, 0, 1, 0, r, g, b, ux0, uz0, ux1, uz1); // top
    this.quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1, r * sh, g * sh, b * sh, ux0, uy0, ux1, uy1); // +z
    this.quad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, 0, 0, -1, r * sh, g * sh, b * sh, ux0, uy0, ux1, uy1); // -z
    this.quad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, 1, 0, 0, r * sh, g * sh, b * sh, uz0, uy0, uz1, uy1); // +x
    this.quad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, -1, 0, 0, r * sh, g * sh, b * sh, uz0, uy0, uz1, uy1); // -x
    if (o.bottom) this.quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, 0, -1, 0, r * 0.6, g * 0.6, b * 0.6);
  }

  // Gable roof prism along the x axis (ridge runs in x) or z axis.
  roof(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, alongX: boolean, color: THREE.ColorRepresentation) {
    _c.set(color);
    const r = _c.r, g = _c.g, b = _c.b;
    if (alongX) {
      const zm = (z0 + z1) / 2, h = y1 - y0, hw = (z1 - z0) / 2, l = Math.hypot(h, hw);
      this.quad(x0, y0, z1, x1, y0, z1, x1, y1, zm, x0, y1, zm, 0, hw / l, h / l, r, g, b);
      this.quad(x1, y0, z0, x0, y0, z0, x0, y1, zm, x1, y1, zm, 0, hw / l, -h / l, r * 0.9, g * 0.9, b * 0.9);
      this.tri(x0, y0, z0, x0, y0, z1, x0, y1, zm, -1, 0, 0, r * 0.8, g * 0.8, b * 0.8);
      this.tri(x1, y0, z1, x1, y0, z0, x1, y1, zm, 1, 0, 0, r * 0.8, g * 0.8, b * 0.8);
    } else {
      const xm = (x0 + x1) / 2, h = y1 - y0, hw = (x1 - x0) / 2, l = Math.hypot(h, hw);
      this.quad(x1, y0, z1, x1, y0, z0, xm, y1, z0, xm, y1, z1, h / l, hw / l, 0, r, g, b);
      this.quad(x0, y0, z0, x0, y0, z1, xm, y1, z1, xm, y1, z0, -h / l, hw / l, 0, r * 0.9, g * 0.9, b * 0.9);
      this.tri(x0, y0, z1, x1, y0, z1, xm, y1, z1, 0, 0, 1, r * 0.8, g * 0.8, b * 0.8);
      this.tri(x1, y0, z0, x0, y0, z0, xm, y1, z0, 0, 0, -1, r * 0.8, g * 0.8, b * 0.8);
    }
  }
  private tri(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, nx: number, ny: number, nz: number, r: number, g: number, b: number) {
    const i = this.pos.length / 3;
    this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.col.push(r, g, b, r, g, b, r, g, b);
    this.uv.push(0, 0, 1, 0, 0.5, 1);
    if (_at) this.move(i, 3);
    if (_flip) this.idx.push(i, i + 2, i + 1); else this.idx.push(i, i + 1, i + 2);
  }
  // Textured vertical or horizontal quad given four corners (counter-clockwise from outside).
  plane(a: number[], b: number[], c: number[], d: number[], color: THREE.ColorRepresentation = 0xffffff, uv: [number, number, number, number] = [0, 0, 1, 1]) {
    _c.set(color);
    _v.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); _n.set(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    _v.cross(_n).normalize();
    this.quad(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2], _v.x, _v.y, _v.z, _c.r, _c.g, _c.b, _flip ? uv[2] : uv[0], uv[1], _flip ? uv[0] : uv[2], uv[3]);
  }

  // Append any geometry with a transform and flat colour.
  add(geo: THREE.BufferGeometry, m: THREE.Matrix4, color: THREE.ColorRepresentation) {
    _c.set(color);
    const g = geo.index ? geo.toNonIndexed() : geo;
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), u = g.getAttribute('uv');
    _nm.getNormalMatrix(m);
    const base = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i).applyMatrix4(m);
      this.pos.push(_v.x, _v.y, _v.z);
      _n.fromBufferAttribute(n, i).applyMatrix3(_nm).normalize();
      this.nor.push(_n.x, _n.y, _n.z);
      this.col.push(_c.r, _c.g, _c.b);
      if (this.planar <= 0) { if (u) this.uv.push(u.getX(i), u.getY(i)); else this.uv.push(0, 0); }
      if (!_flip) this.idx.push(base + i); else if (i % 3 === 2) this.idx.push(base + i - 2, base + i, base + i - 1);
    }
    if (_at) this.move(base, p.count);
    if (this.planar > 0) {
      // per triangle, so a face never mixes two projections
      const P = this.pos, k = this.planar;
      for (let t = base; t + 2 < base + p.count; t += 3) {
        const ax = P[t * 3], ay = P[t * 3 + 1], az = P[t * 3 + 2];
        _v.set(P[t * 3 + 3] - ax, P[t * 3 + 4] - ay, P[t * 3 + 5] - az);
        _n.set(P[t * 3 + 6] - ax, P[t * 3 + 7] - ay, P[t * 3 + 8] - az);
        _v.cross(_n);
        const nx = Math.abs(_v.x), ny = Math.abs(_v.y), nz = Math.abs(_v.z);
        for (let j = 0; j < 3; j++) {
          const x = P[(t + j) * 3], y = P[(t + j) * 3 + 1], z = P[(t + j) * 3 + 2];
          if (ny >= nx && ny >= nz) this.uv.push(x * k, z * k); else if (nx >= nz) this.uv.push(z * k, y * k); else this.uv.push(x * k, y * k);
        }
      }
    }
    if (g !== geo) g.dispose();
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
  mesh(mat: THREE.Material, shadows = true): THREE.Mesh {
    const m = new THREE.Mesh(this.geometry(), mat);
    m.castShadow = shadows; m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    return m;
  }
  get empty() { return this.pos.length === 0; }
}

// ---------- see-through cut-out ----------
// Fixtures between the camera and the local player dissolve in a dithered disc, so a shelf never
// hides your own shopper while everything beyond the player stays concealed.
export const cutUniforms = { uCutView: { value: new THREE.Vector3(0, 0, -5) }, uCutR: { value: 1.25 }, uCutOn: { value: 1 } };

export function applyCutout<M extends THREE.Material>(mat: M): M {
  return addPatch(mat, 'cutout', (shader) => {
    shader.uniforms.uCutView = cutUniforms.uCutView;
    shader.uniforms.uCutR = cutUniforms.uCutR;
    shader.uniforms.uCutOn = cutUniforms.uCutOn;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uCutView; uniform float uCutR; uniform float uCutOn;
float bayer4(vec2 p){ vec2 a=floor(mod(p,4.0)); float i=a.x+a.y*4.0;
  float m[16]; m[0]=0.;m[1]=8.;m[2]=2.;m[3]=10.;m[4]=12.;m[5]=4.;m[6]=14.;m[7]=6.;m[8]=3.;m[9]=11.;m[10]=1.;m[11]=9.;m[12]=15.;m[13]=7.;m[14]=13.;m[15]=5.;
  return (m[int(i)]+0.5)/16.0; }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  if (uCutOn > 0.5) {
    vec3 fp = -vViewPosition;
    float L = length(uCutView);
    vec3 dir = uCutView / max(L, 0.001);
    float t = dot(fp, dir);
    if (t < L - 0.45 && t > 0.0) {
      float perp = length(fp - dir * t);
      float a = smoothstep(uCutR * 0.55, uCutR, perp);
      if (a < bayer4(gl_FragCoord.xy)) discard;
    }
  }`);
  });
}
