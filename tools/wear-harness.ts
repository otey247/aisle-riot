// Every hat on every head (src/client/gfx/kids/wear.ts), for tools/wear-page.cjs: a plain room with nothing in it but
// heads, so that all of them can be looked at, and rays from every side that say whether a hat hides what it should.
//   node tools/build.mjs tools/wear-harness.ts out/wear.html --dev
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { assets } from '../src/client/assets';
import { kidLib, kidName, type KidPack } from '../src/client/gfx/kids/pack';
import { SkinnedKid } from '../src/client/gfx/kids/kid';
import { partOf } from '../src/client/gfx/kids/look';
import { BARE, OWN, PAPER, headOf, wear } from '../src/client/gfx/kids/wear';
import { CAST, buildPack } from '../src/client/gfx/charkit';
import { BACKS, Back, CART_PARTS, cartParts, trophy } from '../src/client/gfx/gear';

(async () => {
  await document.fonts.load('40px Anton'); await assets.init();
  const W = window as any, kids: SkinnedKid[] = [], packs: KidPack[] = [];
  for (let i = 0; i < 16; i++) { const p = await kidLib.load(kidName(i)); if (!p) throw new Error('no pack for ' + i); packs.push(p); kids.push(new SkinnedKid(p, i)); }
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05; document.getElementById('app')!.append(r.domElement); r.domElement.style.cssText = 'position:fixed;left:0;top:0';
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x8b919b); scene.environment = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.75;
  const sun = new THREE.DirectionalLight(0xffffff, 1.7); sun.position.set(1.2, 2.5, 2); scene.add(sun);
  const cam = new THREE.PerspectiveCamera(24, 1, 0.05, 10), fresh = () => new Promise<void>(d => setTimeout(d, 0));
  /** rows of [who, hat] by [views]: one picture */
  W.sheet = async (rows: [number, number][][], size: number, views: number[], lod = 0) => {
    const cols = Math.max(...rows.map(x => x.length)) * views.length; r.setPixelRatio(1); r.setSize(cols * size, rows.length * size); r.setScissorTest(true); r.shadowMap.enabled = false;
    for (let y = 0; y < rows.length; y++) for (let x = 0; x < rows[y].length; x++) {
      const [who, hat] = rows[y][x], k = kids[who]; k.wear(hat); await fresh(); await fresh();
      const h = headOf(packs[who]); k.holder.visible = true; k.holder.rotation.set(0, 0, 0); scene.add(k.holder); (k as any).setLod(lod); k.holder.updateMatrixWorld(true);
      views.forEach((a, v) => {
        const px = (x * views.length + v) * size, py = (rows.length - 1 - y) * size, up = a >= 900 ? 1 : 0, t = ((a % 900) * Math.PI) / 180, d = 1.08;
        cam.position.set(h.c.x + Math.sin(t) * d * (up ? 0.5 : 1), h.c.y + (up ? 0.85 : 0.22), h.c.z + Math.cos(t) * d * (up ? 0.5 : 1)); cam.lookAt(h.c.x, h.c.y + 0.03, h.c.z);
        r.setViewport(px, py, size, size); r.setScissor(px, py, size, size); r.render(scene, cam);
      });
      scene.remove(k.holder);
    }
  };
  /** From every side, at this head in this hat: how much skin is seen where there should be hair or hat, and how much hair or skin is outside a hat that is over it. */
  W.look = (who: number, hat: number) => {
    const on = packs[who], from = hat >= 0 && hat < PAPER ? packs[hat] : null, h = headOf(on), w = hat === who || hat === OWN ? null : wear(on, hat, from), ray = new THREE.Raycaster(), group = new THREE.Group(), list: THREE.Mesh[] = [];
    const add = (g: THREE.BufferGeometry | null | undefined, kind: string) => { if (!g) return; const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })); m.userData.kind = kind; m.updateMatrixWorld(true); list.push(m); group.add(m); };
    on.scene.traverse(o => { const m = o as THREE.SkinnedMesh; if (!m.isSkinnedMesh || /LOD1/i.test((m.parent?.name ?? '') + m.name)) return; const part = partOf(m.material as THREE.Material); if (part === 'skin' || part === 'hair' || part === 'cloth') add(w?.swap.get(m.geometry) ?? m.geometry, part); });
    if (w) { add(w.hat[0], 'hat'); add(w.cap?.[0], 'cap'); }
    let bald = 0, through = 0, n = 0; const o = new THREE.Vector3(), d = new THREE.Vector3(), where: number[][] = [];
    for (let e = 0; e < 12; e++) for (let a = 0; a < 30; a++) {
      const el = -0.35 + (e / 11) * 1.85, az = ((a + 0.5) / 30) * Math.PI * 2; d.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
      const A = Math.abs(az > Math.PI ? az - Math.PI * 2 : az) / Math.PI, line = A < 0.18 ? 0.8 : A < 0.42 ? 0.55 : A < 0.62 ? 0.42 : -0.2; if (el < line) continue; n++;
      o.copy(h.c).addScaledVector(d, 0.6); ray.set(o, d.clone().negate()); const hit = ray.intersectObjects(list, false); if (!hit.length) continue;
      const first = hit[0].object.userData.kind; if (first === 'skin') { bald++; where.push([Math.round(az * 57), Math.round(el * 57), 0]); }
      if (first === 'skin' || ((first === 'hair' || first === 'cap') && !w?.open)) { const over = hit.find(x => x.object.userData.kind === 'hat'); if (over && over.distance - hit[0].distance < 0.05 && over.distance - hit[0].distance > 0.001) { through++; where.push([Math.round(az * 57), Math.round(el * 57), 1]); } }
    }
    return { bald: bald / n, through: through / n, fit: w?.fit, where: where.slice(0, 12), cap: !!h.cap?.[0] };
  };
  /** what there is to be had, each by itself, on one sheet: the pictures in the locker (src/client/ui/things.ts) */
  W.things = async (cell: number, cols: number) => {
    const c = document.createElement('canvas'), n = 17 + CART_PARTS + BACKS + 2; c.width = cols * cell; c.height = Math.ceil(n / cols) * cell; const g = c.getContext('2d')!; r.setPixelRatio(1); r.setSize(cell * 2, cell * 2); r.setScissorTest(false); r.setViewport(0, 0, cell * 2, cell * 2);
    const bg = scene.background, tone = r.toneMapping; r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 0.92; scene.background = null; r.setClearColor(0, 0); g.imageSmoothingQuality = 'high';
    const red = new THREE.Color(0xd5202c), mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
    /** from where: round it, and how far up. (0 is the front of a cart, and of whoever carries it) */
    const from3 = [[0.5, 0.27], ...[[2.5, 0.2], [0.75, 0.3], [2.75, 0.2], [-0.95, 0.3], [0.6, 0.3], [0.6, 0.3], [0.7, 0.35], [-1.3, 0.12]], ...[[2.4, 0.1], [2.75, 0.15], [2.2, 0.35], [2.3, 0.3], [2.5, 0.12], [2.6, 0.15]], [0.7, 0.25], [2.5, 0.45]];
    for (let i = 0; i < n; i++) {
      const m = new THREE.Group(), pts: THREE.Vector3[] = [], v = new THREE.Vector3(), k = i - 17, [round, high] = from3[k < 0 ? 0 : k + 1];
      if (k < 0) {
        const on = i === 0 ? 1 : 0, w = wear(packs[on], i, i < PAPER ? packs[i] : null), base = (kids[on] as any).lod0[0] as THREE.SkinnedMesh, hat = new THREE.SkinnedMesh(w.hat[0]!, w.mat!), h = kids[on].holder; kids[on].wear(OWN); h.visible = true; h.rotation.set(0, 0, 0); scene.add(h); h.updateMatrixWorld(true); hat.bind(base.skeleton, base.bindMatrix); hat.bindMode = base.bindMode; hat.frustumCulled = false; scene.remove(h); m.add(hat);
        const p = hat.geometry.getAttribute('position'); for (let j = 0; j < p.count; j++) pts.push(new THREE.Vector3().fromBufferAttribute(p, j));
      } else {
        const back = k >= CART_PARTS && k < CART_PARTS + BACKS ? new Back(mat) : null; if (back) { back.wear(k - CART_PARTS + 1, red); m.add(back.root); for (let j = 0; j < 90; j++) back.update(1 / 60, 1.5, false, 0); } else {
          const g = k < CART_PARTS ? cartParts(1 << k, red) : k === CART_PARTS + BACKS ? trophy() : buildPack(CAST[0], new THREE.Color(0xf5c400)), q = g.getAttribute('position'), near = [0.24, 0, 0.175, 0, 0.1][k] ?? 0; // (what comes in pairs: closer together than on a cart, or there is nothing to be seen but what is between them)
          if (near) for (let j = 0; j < q.count; j++) q.setZ(j, q.getZ(j) - Math.sign(q.getZ(j)) * near); m.add(new THREE.Mesh(g, mat));
        }
        m.updateMatrixWorld(true); m.traverse(o => { const g = (o as THREE.Mesh).geometry; if (!g) return; const p = g.getAttribute('position'); for (let j = 0; j < p.count; j++) pts.push(new THREE.Vector3().fromBufferAttribute(p, j).applyMatrix4(o.matrixWorld)); });
      }
      scene.add(m); const mid = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3()), d = 3; let R = 0;
      // (a hat looks along +Z, and a cart along +X)
      const from = k < 0 ? new THREE.Vector3(Math.sin(round) * d, high * d, Math.cos(round) * d) : new THREE.Vector3(Math.cos(round) * d, high * d, Math.sin(round) * d); cam.position.copy(mid).add(from); cam.lookAt(mid); cam.aspect = 1; cam.fov = 20; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
      if (k >= 0) { sun.position.copy(from).normalize().multiplyScalar(2.6).add(new THREE.Vector3(0.6, 1.6, 0.8)); } else sun.position.set(1.2, 2.5, 2);
      let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const q of pts) { v.copy(q).project(cam); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
      R = Math.max(x1 - x0, y1 - y0) / 1.86; const P = cam.projectionMatrix; P.elements[8] += (x0 + x1) / 2; P.elements[9] += (y0 + y1) / 2; P.premultiply(new THREE.Matrix4().makeScale(1 / R, 1 / R, 1)); cam.projectionMatrixInverse.copy(P).invert();
      r.render(scene, cam);
      // (what a material leaves in the fourth channel is a mark for the frame's own effects and not how much of it there is: the most there is of it is all of it)
      const S = cell * 2, raw = new Uint8Array(S * S * 4), im = new ImageData(S, S), gl = r.getContext(); gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, raw); let most = 1; for (let k = 3; k < raw.length; k += 4) most = Math.max(most, raw[k]);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const s = ((S - 1 - y) * S + x) * 4, d = (y * S + x) * 4, a = raw[s + 3] / most; for (let q = 0; q < 3; q++) im.data[d + q] = a ? raw[s + q] / a : 0; im.data[d + 3] = a * 255; }
      const one = document.createElement('canvas'); one.width = one.height = S; one.getContext('2d')!.putImageData(im, 0, 0);
      g.drawImage(one, 0, 0, S, S, (i % cols) * cell, Math.floor(i / cols) * cell, cell, cell); scene.remove(m);
    }
    scene.background = bg; r.toneMapping = tone; r.toneMappingExposure = 1.05; cam.fov = 24; cam.updateProjectionMatrix(); return c.toDataURL('image/webp', 0.9);
  };
  document.getElementById('boot')?.remove();
  W.PAPER = PAPER; W.BARE = BARE; W.ready = true;
})();
