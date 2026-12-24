// Every toy in gfx/toys.ts on one sheet, for looking at (dev only): node tools/toy-sheet.cjs out.png [detail 0-2]
import * as THREE from 'three';
import { TOY_KINDS, toy, toyGeometry, toyMaterial, Detail } from '../src/client/gfx/toys';
(window as any).sheet = (q: Detail, cols: number, cell: number) => {
  const n = TOY_KINDS.length, rows = Math.ceil(n / cols), r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  r.setSize(cols * cell, rows * cell); r.toneMapping = THREE.ACESFilmicToneMapping; document.body.appendChild(r.domElement); r.setScissorTest(true);
  const sc = new THREE.Scene(); sc.background = new THREE.Color(0x9aa6b5); sc.add(new THREE.HemisphereLight(0xffffff, 0x556070, 2.2)); const d = new THREE.DirectionalLight(0xffffff, 2.6); d.position.set(2, 4, 3); sc.add(d);
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 50), mat = toyMaterial(), out: Record<string, number> = {};
  TOY_KINDS.forEach((k, i) => {
    const m = new THREE.Mesh(toyGeometry(k, q), mat), t = toy(k, q); sc.add(m); const s = Math.max(t.h, t.w, t.d); out[k] = t.idx.length / 3;
    cam.position.set(s * 1.1, t.h / 2 + s * 0.62, s * 2.0); cam.lookAt(0, t.h / 2, 0);
    const x = (i % cols) * cell, y = (rows - 1 - Math.floor(i / cols)) * cell; r.setViewport(x, y, cell, cell); r.setScissor(x, y, cell, cell); r.render(sc, cam); sc.remove(m);
  });
  return out;
};
