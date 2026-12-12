// Look-dev parity page: the art track's look-dev viewer scene (ship/characters/scripts/anim_test/lookdev.html: same
// renderer settings, probe, key light, floor and camera presets) with the kid built by the GAME's code path
// (assets loader -> kids/pack.ts -> kids/kid.ts, look.ts, dyn.ts) instead of the viewer's kidmat.js / hair_rt.js.
// A still from this page beside the viewer's still of the same pack, view and light shows what the game's port of
// the look recipes does differently; tools/chars-lookshot.cjs shoots both and measures the difference.
//   node tools/build.mjs tools/chars-look.ts <out>/look.html --dev --assets <assets with the packs>
//   look.html?kids=jules&light=studio|store&view=portrait|tq|chase|full&yaw=deg&face=<preset>&w=&h=&lod=1
// light=store reads ./hdr/empty_warehouse_01_2k.jpg beside the page (copy the viewer's hdr/ folder there).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { UltraHDRLoader } from 'three/examples/jsm/loaders/UltraHDRLoader.js';
import { assets } from '../src/client/assets';
import { kidLib } from '../src/client/gfx/kids/pack';
import { SkinnedKid } from '../src/client/gfx/kids/kid';
import { hasPatch } from '../src/client/gfx/patch';
import { partOf } from '../src/client/gfx/kids/look';

(async () => {
  await assets.init();
  const Q = new URLSearchParams(location.search);
  const KIDS = (Q.get('kids') || 'jules').split(',');
  const LIGHT = Q.get('light') || 'studio', VIEW = Q.get('view') || 'portrait';
  const W = +(Q.get('w') || (VIEW === 'portrait' ? 800 : 1280)), H = +(Q.get('h') || (VIEW === 'portrait' ? 1000 : 720));
  document.body.style.cssText = 'margin:0;background:#202326;overflow:hidden';
  const app = document.getElementById('app'); if (app) app.style.display = 'none';
  document.getElementById('boot')?.remove();
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1); renderer.setSize(W, H);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.style.display = 'block';
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();

  // photometric helpers, as the viewer
  const FLOOR_LUX = 800, WHITE_K = 5000;
  const lux = (l: number) => l / FLOOR_LUX * Math.PI;
  const kelvinRGB = (t: number) => {
    t /= 100;
    const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
    const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    const b = t >= 66 ? 255 : (t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307);
    return [r, g, b].map(v => Math.pow(Math.min(255, Math.max(0, v)) / 255, 2.2));
  };
  const kelvin = (t: number) => { const a = kelvinRGB(t), w = kelvinRGB(WHITE_K), c = a.map((v, i) => v / w[i]), m = Math.max(...c); return new THREE.Color(c[0] / m, c[1] / m, c[2] / m); };
  const pmrem = new THREE.PMREMGenerator(renderer);
  const ENV_TARGET = LIGHT === 'store' ? 0.62 : 0.5;
  const probeCardRadiance = (envTex: THREE.Texture) => {
    const sc = new THREE.Scene(); sc.environment = envTex;
    sc.add(new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 })));
    const cam = new THREE.OrthographicCamera(-1.1, 1.1, 1.1, -1.1, 0.1, 10); cam.position.set(0, 0, 5); cam.lookAt(0, 0, 0);
    const N = 64, rt = new THREE.WebGLRenderTarget(N, N, { type: THREE.FloatType });
    const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(rt); renderer.render(sc, cam); renderer.setRenderTarget(null); renderer.toneMapping = tm;
    const px = (x: number, y: number) => { const b = new Float32Array(4); renderer.readRenderTargetPixels(rt, x, y, 1, 1, b); return 0.2126 * b[0] + 0.7152 * b[1] + 0.0722 * b[2]; };
    const c = N / 2, r = Math.floor(N / 2 / 1.1) - 2;
    const v = [px(c, c + r), px(c - r, c), px(c + r, c), px(c, c)];
    rt.dispose();
    return v.reduce((a, b) => a + b, 0) / v.length;
  };
  if (LIGHT === 'store') {
    const hdr = await new UltraHDRLoader().setDataType(THREE.FloatType).loadAsync('./hdr/empty_warehouse_01_2k.jpg');
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const { data, width, height } = hdr.image as { data: Float32Array; width: number; height: number };
    let sum = 0, wsum = 0;
    for (let y = 0; y < height; y += 2) {
      const lat = Math.PI / 2 - (y + 0.5) / height * Math.PI, cw = Math.cos(lat);
      if (lat < -0.2) continue;
      for (let x = 0; x < width; x += 2) { const i = (y * width + x) * 4; sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) * cw; wsum += cw; }
    }
    const meanL = sum / wsum;
    scene.environment = pmrem.fromEquirectangular(hdr).texture; scene.environmentIntensity = ENV_TARGET / meanL;
    scene.background = hdr; scene.backgroundBlurriness = 0.35; scene.backgroundIntensity = ENV_TARGET / meanL;
  } else {
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = ENV_TARGET / probeCardRadiance(scene.environment);
    scene.background = new THREE.Color(0x6c7077);
  }
  const key = new THREE.DirectionalLight(LIGHT === 'store' ? kelvin(3900) : kelvin(5000), lux(LIGHT === 'store' ? 230 : 320));
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -2.5, right: 2.5, top: 2.5, bottom: -2.5, near: 0.5, far: 20 });
  key.shadow.bias = -0.0003; key.shadow.normalBias = 0.015; key.shadow.radius = 3;
  scene.add(key, key.target);
  if (LIGHT === 'studio') { const rim = new THREE.DirectionalLight(kelvin(5600), lux(160)); rim.position.set(-2.5, 3.2, -3.5); scene.add(rim); }
  {
    const floor = new THREE.Mesh(new THREE.CircleGeometry(12, 64), new THREE.MeshStandardMaterial({ color: LIGHT === 'store' ? 0xb9b4aa : 0x8a8d93, roughness: 0.55 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  }

  // kids, through the game's loader and instance class
  const SPACING = 0.92;
  const kids: { name: string; kid: SkinnedKid; head: THREE.Object3D | null; eyeLocal: THREE.Vector3 }[] = [];
  const report: Record<string, unknown> = {};
  for (let i = 0; i < KIDS.length; i++) {
    const name = KIDS[i], pack = await kidLib.load(name);
    if (!pack) { report[name] = 'no pack'; continue; }
    const kid = new SkinnedKid(pack, i);
    kid.holder.rotation.y = 0; // the pack's own +Z forward, as the viewer shows it
    kid.holder.position.x = VIEW === 'lineup' ? (i - (KIDS.length - 1) / 2) * SPACING : 0;
    kid.holder.visible = true;
    scene.add(kid.holder);
    kid.holder.updateMatrixWorld(true);
    const lod1 = Q.get('lod') === '1';
    let head: THREE.Object3D | null = null, eyeW: THREE.Vector3 | null = null;
    const mats: Record<string, string> = {};
    kid.holder.traverse(o => {
      if ((o as THREE.Bone).isBone && o.name === 'head') head = o;
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.frustumCulled = false;
      const isL1 = /LOD1/.test((m.parent ? m.parent.name : '') + m.name);
      m.visible = isL1 === lod1;
      const mat = m.material as THREE.MeshStandardMaterial, part = partOf(mat);
      mats[mat.name] = [part, hasPatch(mat, 'kid-hair') ? 'hair-kk' : '', hasPatch(mat, 'kid-sss') ? 'sss' : '', hasPatch(mat, 'kid-catch') ? 'catch' : '', mat.transparent ? 'blend' : mat.alphaTest ? 'mask' : 'opaque',
        mat.alphaToCoverage ? 'a2c' : '', m.castShadow ? 'cast' : ''].filter(Boolean).join(' ');
      if (!eyeW && !isL1 && part === 'eyes') {
        const p = m.geometry.attributes.position, v = new THREE.Vector3(), acc = new THREE.Vector3();
        let ymax = -1e9, n = 0;
        for (let j = 0; j < p.count; j++) ymax = Math.max(ymax, p.getY(j));
        for (let j = 0; j < p.count; j++) { v.fromBufferAttribute(p, j); if (v.y > ymax - 0.035) { acc.add(v); n++; } }
        eyeW = m.localToWorld(acc.multiplyScalar(1 / n));
      }
    });
    const eyeLocal = head && eyeW ? (head as THREE.Object3D).worldToLocal((eyeW as THREE.Vector3).clone()) : new THREE.Vector3(0, 0.1, 0.05);
    if (Q.get('face')) kid.snapFace(Q.get('face')!);
    report[name] = { mats, dyn: kid.dyn.info, body: pack.body, hue: pack.hue, restOff: pack.restOff };
    kids.push({ name, kid, head, eyeLocal });
  }

  const cam = new THREE.PerspectiveCamera(27, W / H, 0.05, 200);
  const yaw = THREE.MathUtils.degToRad(+(Q.get('yaw') ?? (VIEW === 'tq' ? 35 : VIEW === 'portrait' ? 12 : VIEW === 'chase' ? 25 : 0)));
  const k0 = kids[0];
  const eye = k0 && k0.head ? k0.head.localToWorld(k0.eyeLocal.clone()) : new THREE.Vector3(0, 1.28, 0.08);
  const dir = (d: number) => new THREE.Vector3(Math.sin(yaw) * d, 0, Math.cos(yaw) * d);
  if (VIEW === 'portrait') { cam.fov = 27; const tgt = eye.clone().add(new THREE.Vector3(0, -0.06, 0)); cam.position.copy(tgt).add(dir(1.2)).add(new THREE.Vector3(0, 0.02, 0)); cam.lookAt(tgt); }
  else if (VIEW === 'tq') { cam.fov = 27; const tgt = new THREE.Vector3(eye.x, eye.y - 0.38, eye.z); cam.position.copy(tgt).add(dir(2.5)).add(new THREE.Vector3(0, 0.25, 0)); cam.lookAt(tgt); }
  else if (VIEW === 'chase') { cam.fov = 64; const tgt = new THREE.Vector3(eye.x, 0.9, eye.z); cam.position.copy(tgt).add(dir(Math.sqrt(36 - 1.2 * 1.2))).add(new THREE.Vector3(0, 1.2, 0)); cam.lookAt(tgt); }
  else if (VIEW === 'lineup') {
    cam.fov = 30; const n = KIDS.length, span = Math.max(1.6, n * SPACING + 0.6);
    const d = Math.max(3.4, span / 2 / Math.tan(THREE.MathUtils.degToRad(cam.fov / 2) * W / H) * 1.08);
    const tgt = new THREE.Vector3(0, 0.78, 0); cam.position.copy(tgt).add(dir(d)).add(new THREE.Vector3(0, 0.15, 0)); cam.lookAt(tgt);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.0, 16), new THREE.MeshStandardMaterial({ color: 0xd9b23a, roughness: 0.5 }));
    post.position.set(-(n / 2) * SPACING - 0.25, 0.5, 0); post.castShadow = true; scene.add(post);
  } else { cam.fov = 37.8; const tgt = new THREE.Vector3(0, 0.74, 0); cam.position.copy(tgt).add(dir(3.2)).add(new THREE.Vector3(0, 0.2, 0)); cam.lookAt(tgt); }
  cam.updateProjectionMatrix();
  const kd = new THREE.Vector3(Math.sin(yaw + 0.75), 0, Math.cos(yaw + 0.75)).multiplyScalar(4);
  key.position.set(eye.x + kd.x, 3.4, eye.z + kd.z); key.target.position.set(eye.x, 0.8, eye.z); key.target.updateMatrixWorld();
  renderer.render(scene, cam);
  const G = window as unknown as Record<string, unknown>;
  G.__info = { kids: KIDS, light: LIGHT, view: VIEW, report, programs: renderer.info.programs?.length, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, gpuTextures: renderer.info.memory.textures };
  G.__kids = kids;
  G.__render = () => renderer.render(scene, cam);
  G.__ready = true;
})();
