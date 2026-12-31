// The model of a cart: chrome wire and plastic (the same for all of them, so they are drawn in one go), and what is in
// its owner's color, the trim and the flag. In its own frame: +X the way it goes, 0 the floor.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { Batch } from './batch';

/** the basket: from the back to the front, from its floor to its rim, and half its width at the back and at the front */
export const X0 = -0.44, X1 = 0.5, Y0 = 0.42, Y1 = 0.94, ZR = 0.28, ZF = 0.225;

export interface CartGeo { chrome: THREE.BufferGeometry; plastic: THREE.BufferGeometry; trim: THREE.BufferGeometry; flag: THREE.BufferGeometry }
export function cartGeo(): CartGeo {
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

  return { chrome: chrome.geometry(), plastic: plastic.geometry(), trim: trim.geometry(), flag: flag.geometry() };
}
export const chromeMat = () => new THREE.MeshStandardMaterial({ color: 0xd9dde2, metalness: 0.92, roughness: 0.24, envMapIntensity: 1.6 });
export const plasticMat = () => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
