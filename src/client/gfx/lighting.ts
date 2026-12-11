// Store and studio lighting: the photometric scale, the camera-following key light, the Demo Court's show
// lights, the store's own light probe (image-based light captured from the store) and the calibration of the
// emissive fixtures.
//
// Photometric scale. The renderer works in scene units where 1.0 is the radiance of a white diffuse surface
// under the store's design illuminance, FLOOR_LUX. lux(), nits() and cd() turn real photometric quantities
// into scene units, so lamps, lights and painted surfaces keep plausible ratios to each other:
//   white card under 800 lx = 1.0,  high-bay lens 15 000 cd/m2 = 58.9,  skylight diffuser 2500 cd/m2 = 9.8.
// The camera then exposes for that scale (renderer.toneMappingExposure ~1), the way a broadcast camera is
// exposed for the floor and lets the fixtures clip and bloom.
import * as THREE from 'three';
import { Quality, tierRender } from './quality';

export const FLOOR_LUX = 800;
const K = Math.PI / FLOOR_LUX;
/** illuminance (lux) to a directional / hemisphere light intensity */
export const lux = (e: number) => e * K;
/** luminance (cd/m2) to an emissive / unlit colour scale */
export const nits = (l: number) => l * K;
/** luminous intensity (candela) to a point / spot light intensity (physical decay 2) */
export const cd = (i: number) => i * K;
const luma = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

function blackbody(t: number, out: THREE.Color): THREE.Color {
  const k = t / 100, c = (v: number) => Math.min(255, Math.max(1, v)) / 255;
  let r: number, g: number, b: number;
  if (k <= 66) { r = 255; g = 99.4708025861 * Math.log(k) - 161.1195681661; b = k <= 19 ? 0 : 138.5177312231 * Math.log(k - 10) - 305.0447927307; }
  else { r = 329.698727446 * Math.pow(k - 60, -0.1332047592); g = 288.1221695283 * Math.pow(k - 60, -0.0755148492); b = 255; }
  return out.setRGB(c(r), c(g), c(b), THREE.SRGBColorSpace);
}
const _wb = new THREE.Color();
/**
 * Colour of a light sold by its CCT, as the camera sees it: white-balanced to LOOK.whiteK (a light at whiteK is
 * neutral, warmer ones read amber, cooler ones blue), in the linear working space, normalised to luminance 1.
 */
export function kelvin(t: number, out = new THREE.Color()): THREE.Color {
  blackbody(t, out); blackbody(LOOK.whiteK, _wb);
  out.setRGB(out.r / _wb.r, out.g / _wb.g, out.b / _wb.b);
  return out.multiplyScalar(1 / Math.max(1e-4, luma(out)));
}

// ---- the look, in one place (see notes/wave3-render-report.md, "How to tune") ----
export const LOOK = {
  /** renderer.toneMapping and exposure: Khronos PBR Neutral keeps packaging hues and saturation */
  toneMapping: THREE.NeutralToneMapping as THREE.ToneMapping,
  exposure: 1.0,
  /** the broadcast camera's white balance, kelvin: the store's LED lamps are 5000 K */
  whiteK: 5000,
  /** the share of the floor's light that comes straight from the lamp rows as one soft, shadowing key */
  keyLux: 230, keyK: 5300,
  /** the store probe is scaled by this; 1 is physically right (it is the store's own radiance) */
  probeIntensity: 1.0,
  /** where the probe is captured, and the box its floor reflections are parallax-corrected against */
  probePos: new THREE.Vector3(42, 3.0, 19),
  boxMin: new THREE.Vector3(-0.5, 0, -0.5), boxMax: new THREE.Vector3(84.5, 10.4, 84.5),
  /**
   * Emitter luminance, cd/m2. The game hangs one long high-bay every 98 m2 where a real store hangs three or four,
   * so each lens carries their light: ~15 000 cd/m2 over its 1.1 m2. The camera is white-balanced to the lamps
   * (lampK), so they read white and the skylights read a little cool. Every other unlit glow panel x glowGain.
   * Only the downward faces of the lens and skylight boxes are the diffusers; their thin sides are the fixture's
   * rim, at lensEdgeNits: seen from up near the roof they read as a light line on a dark housing, not a bar.
   */
  highBayNits: 15000, lampK: 5300, skylightNits: 2500, glowGain: 2.6, lensEdgeNits: 300,
  /**
   * Additive haze (the court cans' beam cones, the skylight shafts) adds light on top of the room, so it scales
   * with the room: the photometric room is brighter in scene units than the old hand-set one, and at 1 the beams
   * all but vanish. 1.7 gives the cones back the presence they had (more washes the set out).
   */
  hazeGain: 1.7,
  /** air in an 84 m hall: ~19% veil at 80 m */
  fogColor: 0xc3c6c9, fogDensity: 0.0058,
  /** lens fall-off toward the corners (FxShader uVig): about half a stop, a real wide zoom's worth */
  vignette: 0.3,
  /** meshes whose lowest point hangs above this (m) cast no key shadow (see LightRig.liftHighCasters) */
  highCasterY: 4.5,
  /**
   * Radiance of the plain grey environment the first probe pass is lit by (instead of nothing). At 0.75 one pass
   * lands within 1% of the converged probe (six passes) on both high and low, measured as frame luminance over
   * three views (at 0.5 it was 5-7% dark). It also gives every lit program its final environment settings from the
   * first draw, so none compiles twice at boot.
   */
  seedRadiance: 0.75,
  /** the probe is retaken once the store has stopped changing for this long (s) */
  probeQuiet: 1.0,
};

// Demo Court show rig: these mirror the ring and the cans studio.ts builds (RING_R, RING_Y, CX/CZ, CAN colours).
const RING_R = 9.6, RING_Y = 9.0, CX = 42, CZ = 42;
const CAN: [number, number, number][] = [[2.6, 0.25, 1.9], [0.3, 1.9, 2.4], [2.4, 1.5, 0.3], [0.5, 2.3, 0.5]];
/**
 * The show rig. Two of studio.ts's eight cans really light the court: each wash sits in its can and lands inside
 * that can's haze beam (which ends 3.6 m from the centre, turned 0.55 rad from the can), so the pool is where the
 * beam is seen to land. `can` is studio.ts's index k (bearing pi/8 + k pi/4, colour CAN[k % 4]); `twist` (rad)
 * turns the landing further round, to keep a pool off a demo table (the four tables stand 6.4 m out on the
 * diagonals). Washes: cd on axis, how far toward white the gel is (0 = the can's colour), cone and penumbra (the
 * beam's own cone is 0.12 rad). Keys: 3400 K fresnels that carry the set.
 */
export const SHOW = {
  washes: [{ can: 0, twist: 0.2 }, { can: 5, twist: 0 }],
  washCd: 90000, washWhite: 0.3, washCone: 0.17, washPenumbra: 0.6, keyCd: 30000,
};

const _c = new THREE.Color(), _w = new THREE.Color(1, 1, 1), _d = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _m = new THREE.Matrix4();

export class LightRig {
  group = new THREE.Group();
  /** soft key: the lamp rows' direct light as one shadow-casting directional, following the camera */
  key: THREE.DirectionalLight;
  /**
   * A dim sky/floor fill, lit only if the probe cannot be made. Otherwise it stays in the scene at intensity 0:
   * the number of lights of each kind is compiled into every lit shader, so at run time lights are dimmed, never
   * added or removed (the show lights change only with the tier, see quality.ts).
   */
  private fill: THREE.HemisphereLight;
  private show: THREE.SpotLight[] = [];
  /** kept between captures: its cube target and its filter programs serve every retake */
  private pmrem: THREE.PMREMGenerator | null = null;
  private probeRT: THREE.WebGLRenderTarget | null = null;
  /** light-space axes of the key's shadow camera, for texel snapping */
  private ax = new THREE.Vector3(); private ay = new THREE.Vector3(); private dir = new THREE.Vector3(9, -30, 6.5).normalize();
  private texel = 0.03;
  private at = { x: 42, z: 42 };
  // retakes: what the probe is a picture of, its signature when last taken, when it was found changed
  private watched: THREE.Object3D[] = [];
  private sig = 0; private sigT = -1; private staleT = -1;

  constructor(private scene: THREE.Scene) {
    const key = this.key = new THREE.DirectionalLight(kelvin(LOOK.keyK), lux(LOOK.keyLux));
    key.castShadow = true;
    key.shadow.bias = -0.0004; key.shadow.normalBias = 0.03; key.shadow.radius = 2.2;
    this.group.add(key, key.target);
    this.fill = new THREE.HemisphereLight(kelvin(6500), kelvin(4000).multiplyScalar(0.45), 0);
    this.group.add(this.fill);
    // the shadow camera looks along `dir` with world-up as up: its x/y axes never change, so snapping the
    // followed point to whole texels along them keeps every shadow edge still while the camera moves
    _m.lookAt(_z.set(0, 0, 0), this.dir, _y.set(0, 1, 0));
    this.ax.setFromMatrixColumn(_m, 0); this.ay.setFromMatrixColumn(_m, 1);

    // ---- Demo Court: two coloured washes and two warm keys from the ring ----
    // Four lights, not one per can: every lit shader unrolls every spot light, so each costs compile time and a
    // little per pixel across the whole store. The other cans keep their haze beams only.
    // The washes are tight pools on the court floor, clear of the demo tables, so white counter tops stay white
    // and yellow pedestals yellow; the keys light the set.
    for (const { can, twist } of SHOW.washes) {
      const a = Math.PI / 8 + can * Math.PI / 4, col = CAN[can % 4], t = a + 0.55 + twist;
      _c.setRGB(col[0], col[1], col[2]); _c.multiplyScalar(1 / luma(_c)).lerp(_w, SHOW.washWhite); _c.multiplyScalar(1 / luma(_c));
      const s = new THREE.SpotLight(_c.clone(), cd(SHOW.washCd), 40, SHOW.washCone, SHOW.washPenumbra, 2);
      s.position.set(CX + Math.cos(a) * RING_R, RING_Y - 0.4, CZ + Math.sin(a) * RING_R);
      s.target.position.set(CX + Math.cos(t) * 3.6, 0, CZ + Math.sin(t) * 3.6);
      this.show.push(s);
    }
    for (const a of [Math.PI * 0.75, -Math.PI * 0.25]) {
      // 3400 K fresnels on the ring: the set reads warmer and brighter than the sales floor (~300 lx more)
      const s = new THREE.SpotLight(kelvin(3400), cd(SHOW.keyCd), 40, 0.62, 0.85, 2);
      s.position.set(CX + Math.cos(a) * RING_R, RING_Y + 0.2, CZ + Math.sin(a) * RING_R);
      s.target.position.set(CX - Math.cos(a) * 2, 0.8, CZ - Math.sin(a) * 2);
      this.show.push(s);
    }
    for (const s of this.show) { s.castShadow = false; this.group.add(s, s.target); s.target.updateMatrixWorld(); }
    this.scene.add(this.group);
  }

  setQuality(q: Quality) {
    const t = tierRender(q), key = this.key;
    key.castShadow = t.shadows;
    if (key.shadow.mapSize.x !== t.shadowSize) { key.shadow.mapSize.set(t.shadowSize, t.shadowSize); key.shadow.map?.dispose(); (key.shadow as any).map = null; }
    const r = t.shadowRange, sc = key.shadow.camera;
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 1; sc.far = 70; sc.updateProjectionMatrix();
    // a wider penumbra where the map is finer, so the softness stays about the same in metres (~8 cm)
    key.shadow.radius = 1.4 + 0.6 * (t.shadowSize / 2048);
    this.texel = (r * 2) / t.shadowSize;
    // the light set changes only between low and the rest (see quality.ts): medium, high and ultra share programs
    for (const s of this.show) s.visible = t.showLights;
  }

  /** Key light over (cx, cz), the point the camera looks at, snapped to whole shadow texels in light space. */
  follow(cx: number, cz: number) {
    const t = this.texel;
    this.at.x = cx; this.at.z = cz;
    _d.set(cx, 0, cz);
    const u = _d.dot(this.ax), v = _d.dot(this.ay);
    _d.addScaledVector(this.ax, Math.round(u / t) * t - u).addScaledVector(this.ay, Math.round(v / t) * t - v);
    this.key.target.position.copy(_d);
    this.key.position.copy(_d).addScaledVector(this.dir, -34);
    this.key.target.updateMatrixWorld();
  }

  /**
   * Unlit, vertex-coloured glow panels (MeshBasicMaterial, toneMapped false) are the store's light sources: the
   * high-bay lenses, the skylights, LED strips and the cans' lenses. Scale them to plausible luminance so they
   * bloom, light the probe and reflect in the floor the way real fixtures do. Additive, vertex-coloured haze
   * (beam cones, shafts) is scaled by LOOK.hazeGain. Runs once per geometry.
   */
  calibrateEmissives(root: THREE.Object3D) {
    // the fixtures are recognised by hue alone: Batch shades a box's faces (the lens is its bottom face, at 0.6)
    const hue = (c: THREE.Color) => c.multiplyScalar(1 / Math.max(1e-4, luma(c)));
    const lamp = hue(new THREE.Color(1.75, 1.66, 1.48)), sky = hue(new THREE.Color(1.22, 1.4, 1.68));
    const lampCol = kelvin(LOOK.lampK).multiplyScalar(nits(LOOK.highBayNits));
    const skyCol = sky.clone().multiplyScalar(nits(LOOK.skylightNits)), gOther = LOOK.glowGain;
    // the boxes' sides and tops: the fixture's rim, lit by its own lens edge, not a second diffuser
    const lampRim = kelvin(LOOK.lampK).multiplyScalar(nits(LOOK.lensEdgeNits)), skyRim = sky.clone().multiplyScalar(nits(LOOK.lensEdgeNits));
    const near = (a: THREE.Color, b: THREE.Color) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 0.02;
    const _h = new THREE.Color();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      const mat = m.material as THREE.MeshBasicMaterial;
      if (!m.isMesh || !mat || Array.isArray(mat) || !mat.vertexColors) return;
      const col = m.geometry.getAttribute('color') as THREE.BufferAttribute | undefined;
      if (!col || m.geometry.userData.lumCalibrated) return;
      if (mat.blending === THREE.AdditiveBlending) {
        const g = LOOK.hazeGain;
        for (let i = 0; i < col.count; i++) col.setXYZ(i, col.getX(i) * g, col.getY(i) * g, col.getZ(i) * g);
        col.needsUpdate = true;
        m.geometry.userData.lumCalibrated = true;
        return;
      }
      if (!(mat as any).isMeshBasicMaterial || mat.toneMapped !== false || mat.transparent || mat.map) return;
      // downward faces are the diffusers (Batch writes face normals; geometry without them is all diffuser)
      const nrm = m.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined;
      for (let i = 0; i < col.count; i++) {
        _c.setRGB(col.getX(i), col.getY(i), col.getZ(i));
        hue(_h.copy(_c));
        const down = !nrm || nrm.getY(i) < -0.5;
        if (luma(_c) > 0.5 && near(_h, lamp)) { const c = down ? lampCol : lampRim; col.setXYZ(i, c.r, c.g, c.b); }
        else if (luma(_c) > 0.5 && near(_h, sky)) { const c = down ? skyCol : skyRim; col.setXYZ(i, c.r, c.g, c.b); }
        else col.setXYZ(i, _c.r * gOther, _c.g * gOther, _c.b * gOther);
      }
      col.needsUpdate = true;
      m.geometry.userData.lumCalibrated = true;
    });
  }

  /**
   * Props hung high over the floor (the court's rocket) throw no shadow anyone could see in a store lit by
   * hundreds of fixtures around and below them; under the one key they would drop a dark blot on the floor.
   * They stop casting; everything that stands on the floor keeps its shadow.
   */
  liftHighCasters(root: THREE.Object3D, minY = LOOK.highCasterY) {
    const box = new THREE.Box3();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.castShadow || (m as THREE.InstancedMesh).isInstancedMesh) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      if (box.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld).min.y > minY) m.castShadow = false;
    });
  }

  /**
   * Before the first capture: light the scene with a plain grey environment the size of the probe (LOOK.seedRadiance).
   * Every lit program depends on the environment's presence and size, so from here on each compiles once, for the
   * probe it will finally use, and the first pass sees indirect light instead of none. False if it cannot be made.
   */
  seedEnvironment(renderer: THREE.WebGLRenderer): boolean {
    try {
      const pm = this.pmrem ??= new THREE.PMREMGenerator(renderer);
      const s = new THREE.Scene();
      s.background = kelvin(LOOK.whiteK).multiplyScalar(LOOK.seedRadiance);
      this.setProbe(pm.fromScene(s, 0, 0.1, 10, { size: 256 }));
      return true;
    } catch {
      this.fill.intensity = lux(420);
      return false;
    }
  }

  private setProbe(rt: THREE.WebGLRenderTarget) {
    this.probeRT?.dispose(); // the previous capture lit this one; it is done with
    this.probeRT = rt;
    this.scene.environment = rt.texture;
    this.scene.environmentIntensity = LOOK.probeIntensity;
    this.fill.intensity = 0;
  }

  /**
   * Capture the store's own radiance at LOOK.probePos into a prefiltered cube map and light everything with it.
   * Each pass sees the store under the key and the previous probe, so two passes from the seed (boot) carry the
   * bright floor's bounce to shelf faces and ceilings, and a retake needs one. `hide` (shoppers, carts, effects)
   * stay out of it. The key's shadow is drawn once, over the probe, for every face of every pass, and the key is
   * put back over the camera's subject afterwards.
   */
  captureProbe(renderer: THREE.WebGLRenderer, hide: THREE.Object3D[], passes = 1): boolean {
    // fog and shadows stay as they are: toggling either would compile every material once more
    const scene = this.scene, vis = hide.map(o => o.visible), sm = renderer.shadowMap, auto = sm.autoUpdate;
    const ax = this.at.x, az = this.at.z;
    let ok = false;
    try {
      for (const o of hide) o.visible = false;
      this.follow(LOOK.probePos.x, LOOK.probePos.z);
      sm.autoUpdate = false; sm.needsUpdate = true;
      const pm = this.pmrem ??= new THREE.PMREMGenerator(renderer);
      for (let i = 0; i < passes; i++) this.setProbe(pm.fromScene(scene, 0.04, 0.3, 200, { size: 256, position: LOOK.probePos }));
      ok = true;
    } catch {
      // no probe: the hemisphere fill comes on and the floor reflects nothing but the mirror
      this.fill.intensity = lux(420);
    } finally {
      hide.forEach((o, i) => { o.visible = vis[i]; });
      // the next render draws the shadow again, over the camera's subject
      sm.autoUpdate = auto; sm.needsUpdate = true;
      this.follow(ax, az);
    }
    this.sig = this.signature(); this.staleT = -1;
    return ok;
  }

  /** The probe is a picture of these (the store and the studio): when their meshes or materials change, it is retaken. */
  watch(...roots: THREE.Object3D[]) { this.watched = roots; this.sig = this.signature(); }
  /** Mark the probe out of date: it is retaken once nothing has changed for LOOK.probeQuiet (see probeDue). */
  invalidateProbe(now: number) { this.staleT = now; }

  // meshes, their geometry and their materials, by id: a material swapped in (a texture set arriving, a tier's
  // material set) or a mesh added changes it; poses, colours and visibility do not
  private signature(): number {
    let h = 0;
    for (const r of this.watched) r.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material;
      h = (Math.imul(h, 31) + m.id) | 0;
      h = (Math.imul(h, 31) + m.geometry.id) | 0;
      if (Array.isArray(mat)) { for (const x of mat) h = (Math.imul(h, 31) + x.id) | 0; } else if (mat) h = (Math.imul(h, 31) + mat.id) | 0;
    });
    return h;
  }

  /**
   * Whether to retake the probe now: the watched store changed (checked four times a second) and has since been
   * still for LOOK.probeQuiet, and `ok` (the camera is on a shot where one longer frame goes unseen).
   */
  probeDue(now: number, ok: boolean): boolean {
    if (this.watched.length && (now - this.sigT >= 0.25 || now < this.sigT)) {
      this.sigT = now;
      const s = this.signature();
      if (s !== this.sig) { this.sig = s; this.staleT = now; }
    }
    return ok && this.staleT >= 0 && now - this.staleT >= LOOK.probeQuiet;
  }

  dispose() { this.probeRT?.dispose(); this.pmrem?.dispose(); this.key.shadow.map?.dispose(); }
}
