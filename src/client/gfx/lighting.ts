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
import { inject, addPatch } from './patch';

declare const DEV: boolean;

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
   * The contestant alcoves' light bars: their downward faces are linear LED diffusers, and what lights an alcove (see
   * the fixture field). At 7000 cd/m2 an alcove's walls take about the light of the store's: the chase start's wall
   * reads as it did under the old even light (median 138 against 133 at 1600x900 on high; 171 at 15 000, 93 unlit).
   * The rest of the bar is a sign at glowGain.
   */
  barNits: 7000,
  /**
   * Additive haze (the court cans' beam cones, the skylight shafts) adds light on top of the room, so it scales
   * with the room: the photometric room is brighter in scene units than the old hand-set one, and at 1 the beams
   * all but vanish. 1.7 gave the cones back the presence they had; with the fixture light darkening the galleries
   * and the set's upper walls, 1.35 keeps them as visible against a darker ground without the disco look.
   */
  hazeGain: 1.35,
  /**
   * air in an 84 m hall: ~11% veil at 80 m. (It was 19%: with the scanned materials in, that much read as a game's
   * distance haze, greying the far wall's signs and stock; the fixture light already darkens what is far up.)
   */
  fogColor: 0xc3c6c9, fogDensity: 0.0042,
  /**
   * The grade's contrast (GRADE_GLSL): luminance l -> 0.3 (l / 0.3)^contrast before the tone curve. A broadcast
   * camera's gamma is steeper than the eye's; shadows under fixtures go deep, highlights stay crisp. It eases off
   * in the deepest shadows (below l = 0.1), which it would otherwise crush to black.
   */
  contrast: 1.12,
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
  /**
   * Fixture light (see the fixture field below): how bright each kind of source is relative to one high bay (lamps
   * are cos^2 downlights, skylights, the oculus and the alcoves' light bars Lambertian diffusers; the oculus also
   * loses light down its drum; bar 1 is the bars' real luminance x area against a lens's), how much of the probe's
   * diffuse light follows the field (the rest is bounce, which is smoother), and the clamps: the key's diffuse
   * never goes above keyCap times the floor's mean, the probe's stays in probeMin..probeMax. The contestants, their
   * carts and rides are never lit below actorFloor times the mean (see markActor).
   */
  fixture: { lamp: 1, sky: 0.8, oculus: 7.5, bar: 1, probe: 0.9, keyCap: 2.0, probeMin: 0.2, probeMax: 1.4, shadowUp: 0.2, shadowSide: 0.4, actorFloor: 0.85 },
};

// ---------- fixture light ----------
// One directional key lights every box from the same side and every square metre of floor the same: the look of
// a game. The store's light really comes from its fixtures, laid out on a grid (store.ts): 68 high bays at 9.3 m
// (x = 7 + 14 i, z = 3.5 + 7 j, none over the oculus), 32 skylights at 13 m (x, z = 7 + 14 i, none near the
// oculus), the oculus over the Demo Court and, outside the walls, two light bars in each contestant alcove
// (store.ts registers them, setFixtureBars). The light all of them put on a surface is summed once, at boot, into
// the fixture field: an ambient cube (the irradiance on faces turned +x, -x, +z, -z and up; nothing shines from
// below) every metre over the floor plan, alcoves included, and every metre from the floor to the roof. A shader
// reads it with two trilinear fetches and blends the five faces by the normal's squares: exact for the boxes the
// store is built of, smooth on everything else. (It used to sum, per pixel, only the few fixtures around the
// pixel; that set changed at cell boundaries, so the light stepped there, by 10% and more at the store's edge and
// round the court, and walls lost the light of every lamp not in the set.) Brighter pools under the lamp rows,
// walls bright at the bottom and falling off above the lamps, scallops where a lamp hangs near a wall, a darker
// perimeter, the court a stage brighter than the floor. It lights every MeshStandardMaterial and
// MeshPhysicalMaterial (installed in three's shader chunks, below; a material opts out with
// defines.NO_FIXTURE_LIGHT): the store, its stock and props, the contestants and the effects alike.
//   - the key keeps its direction for specular highlights and its shadow map, but its diffuse light is the
//     field's, scaled so the floor's mean stays the key's old floor light: sides of boxes are lit by the lamps
//     they face, not by which way the one key points. Skinned meshes (the contestants, whose skin wraps the key's
//     light with its own subsurface term) keep the key's shading, scaled by the field on the floor they stand on.
//   - the probe's diffuse light (captured at one spot) follows the field by LOOK.fixture.probe, relative to the
//     mean for that orientation; faces turned down (ceilings, undersides) are bounce-lit and keep the probe.
//   - the contestants (skinned, or rigid and marked by markActor: view.ts marks the cast's materials) take the
//     field no darker than LOOK.fixture.actorFloor times the mean for their orientation, in the key and the probe
//     alike: a kid in a dim corner (the alcoves the matches start in are about half the floor's mean) still reads in
//     its own colours, the way a show lights its players, while the walls around it keep the field's dark.
//   - where the key's shadow map says the lamps overhead are blocked (stock under a shelf deck, the sides of a
//     cubby), the probe's diffuse light is partly blocked too, by shadowSide on sides and less (shadowUp) on faces
//     turned up: one key's shadow falls one way, and the floor's light comes from every lamp around, so a floor
//     dark only on one side of a gondola reads as sunlight (the floor gets its contact shade from the floor map,
//     textures.ts, and from the AO). It fades out toward the edge of the shadow map, which follows the camera.
// Low leaves it out of its main pass, which renders straight to the canvas with tone mapping (TONE_MAPPING is
// defined only there, and three keys programs by it): the plain key and probe. Every render-target pass (the probe's,
// the mirror's) has it on every tier, so the probe low is lit by matches the other tiers'.
/** the high bays' grid (store.ts): lens centres x = x0 + dx i, z = z0 + dz j, the lens's underside at y - 0.03 */
export const FIX_LAMP = { x0: 7, dx: 14, nx: 6, z0: 3.5, dz: 7, nz: 12, y: 9.3, gapI: [2, 3], gapJ: [5, 6] };
/**
 * the hanging department signs (store.ts): an open square of boards w wide, h tall, centred at height y, round the
 * centre of each department (d apart) but the middle one (the court), with a rail rail deep above and below
 */
export const FIX_SIGNS = { d: 28, w: 5.4, h: 1.35, y: 6.5, rail: 0.09, skip: 4 };
/** the skylights (store.ts): centres x, z = x0 + d i, none where i and j are both in gap; their glazing at y - 0.06 */
export const FIX_SKY = { x0: 7, d: 14, n: 6, y: 13, gap: [2, 3] };
/** the oculus: the hole in the roof at y, its glazed top 2.8 m above it */
export const FIX_OCULUS = { x: 42, z: 42, y: 13, r: 8.2 };
/** a high bay's lens, m2 (store.ts): the bars' light is measured against it */
const LENS_AREA = 3.4 * 0.32;
/** the field's grid: x and z from x0 in 1 m steps, n of them (it spans the alcoves outside the walls); heights 0..ny-1 m */
export const FIELD = { x0: -6, n: 97, ny: 14 };
/** a light bar's diffuser: the rectangle (x0, z0)-(x1, z1) at height y, facing down */
export interface FixtureBar { x0: number; z0: number; x1: number; z1: number; y: number }
let fixBars: FixtureBar[] = [];
/** The contestant alcoves' light bars (store.ts draws them, then hands them here): bakes the field. */
export function setFixtureBars(list: FixtureBar[]) { fixBars = list.slice(); updateFixtureLight(); }
/** A light bar over each contestant's rack: on the alcove's back wall, 2.6 m long, its diffuser 4.0 m up. */
export function alcoveBars(spawns: readonly { rackX: number; rackY: number; yaw: number }[]): FixtureBar[] {
  return spawns.map(sp => {
    const fx = Math.cos(sp.yaw), fy = Math.sin(sp.yaw);
    const qx = sp.rackX - fx * 0.27, qy = sp.rackY - fy * 0.27; // just proud of the back wall
    const ex = Math.abs(fy) * 1.3 + Math.abs(fx) * 0.05, ey = Math.abs(fx) * 1.3 + Math.abs(fy) * 0.05;
    return { x0: qx - ex, z0: qy - ey, x1: qx + ex, z1: qy + ey, y: 4.0 };
  });
}

/** Every source, 6 numbers each: x, y, z, weight, kind (0: cos^2 downlight, 1: Lambertian diffuser, 2: the oculus disc), r^2 term. */
function fixtureSources(): Float64Array {
  const W = LOOK.fixture, s: number[] = [];
  for (let i = 0; i < FIX_LAMP.nx; i++) for (let j = 0; j < FIX_LAMP.nz; j++) {
    if (i >= FIX_LAMP.gapI[0] && i <= FIX_LAMP.gapI[1] && j >= FIX_LAMP.gapJ[0] && j <= FIX_LAMP.gapJ[1]) continue;
    s.push(FIX_LAMP.x0 + FIX_LAMP.dx * i, FIX_LAMP.y, FIX_LAMP.z0 + FIX_LAMP.dz * j, W.lamp, 0, 0.5);
  }
  for (let i = 0; i < FIX_SKY.n; i++) for (let j = 0; j < FIX_SKY.n; j++) {
    if (i >= FIX_SKY.gap[0] && i <= FIX_SKY.gap[1] && j >= FIX_SKY.gap[0] && j <= FIX_SKY.gap[1]) continue;
    s.push(FIX_SKY.x0 + FIX_SKY.d * i, FIX_SKY.y, FIX_SKY.x0 + FIX_SKY.d * j, W.sky, 1, 2);
  }
  s.push(FIX_OCULUS.x, FIX_OCULUS.y, FIX_OCULUS.z, W.oculus, 2, FIX_OCULUS.r * FIX_OCULUS.r);
  // a bar is four points along its length, each a quarter of its intensity (luminance x area, in lenses)
  for (const b of fixBars) {
    const w = W.bar * (LOOK.barNits * Math.abs(b.x1 - b.x0) * Math.abs(b.z1 - b.z0)) / (LOOK.highBayNits * LENS_AREA);
    const alongX = Math.abs(b.x1 - b.x0) >= Math.abs(b.z1 - b.z0);
    for (let k = 0; k < 4; k++) {
      const t = (k + 0.5) / 4;
      const x = alongX ? b.x0 + (b.x1 - b.x0) * t : (b.x0 + b.x1) / 2, z = alongX ? (b.z0 + b.z1) / 2 : b.z0 + (b.z1 - b.z0) * t;
      s.push(x, b.y, z, w / 4, 1, 0.3);
    }
  }
  return Float64Array.from(s);
}

/** Irradiance of every source on the faces turned +x, -x, +z, -z and up at (px, py, pz), into out[0..4]. */
function fixtureCube(src: Float64Array, px: number, py: number, pz: number, out: Float64Array) {
  let ax = 0, bx = 0, az = 0, bz = 0, ay = 0;
  for (let i = 0; i < src.length; i += 6) {
    const lx = src[i] - px, ly = src[i + 1] - py, lz = src[i + 2] - pz;
    if (ly <= 0) continue;
    const d2 = lx * lx + ly * ly + lz * lz, kind = src[i + 4];
    let f: number;
    if (kind === 0) { const r2 = d2 + src[i + 5], c = ly / r2; f = c * c / Math.sqrt(r2); } // cos^2 from the nadir x cos of incidence / r^2
    else if (kind === 1) { const r2 = d2 + src[i + 5]; f = ly / (r2 * r2); } // cos x cos / r^2
    else f = ly / (Math.max(d2, 1e-6) * (d2 + src[i + 5])); // a disc: on its axis exactly pi L R^2 / ( h^2 + R^2 )
    f *= src[i + 3];
    if (lx > 0) ax += f * lx; else bx -= f * lx;
    if (lz > 0) az += f * lz; else bz -= f * lz;
    ay += f * ly;
  }
  out[0] = ax; out[1] = bx; out[2] = az; out[3] = bz; out[4] = ay;
}

/** whether the sources are mirror-symmetric about x = 42 and about z = 42 (the store is): a quarter of the field is then enough */
function mirrored(src: Float64Array): boolean {
  const key = (x: number, y: number, z: number, i: number) => [x, y, z, src[i + 3], src[i + 4], src[i + 5]].map(v => v.toFixed(3)).join(',');
  const set = new Set<string>();
  for (let i = 0; i < src.length; i += 6) set.add(key(src[i], src[i + 1], src[i + 2], i));
  for (let i = 0; i < src.length; i += 6) if (!set.has(key(84 - src[i], src[i + 1], src[i + 2], i)) || !set.has(key(src[i], src[i + 1], 84 - src[i + 2], i))) return false;
  return FIELD.x0 + (FIELD.n - 1) / 2 === 42;
}

const fieldData = new Uint16Array(FIELD.n * FIELD.n * FIELD.ny * 2 * 4);
/**
 * The fixture field as the shaders read it: RGBA half floats, x along s, z along t; layers 0..ny-1 hold the faces
 * turned +x, -x, +z, -z at heights 0..ny-1 m, layers ny..2ny-1 the faces turned up (in red). In units of the sales
 * floor's mean. One texture for every program: three deep-copies the uniforms of its built-in materials for each
 * one (UniformsUtils.clone), so this texture and the vectors in FIX_U clone to themselves.
 */
const fieldTex = new THREE.Data3DTexture(fieldData, FIELD.n, FIELD.n, FIELD.ny * 2);
fieldTex.format = THREE.RGBAFormat; fieldTex.type = THREE.HalfFloatType;
fieldTex.minFilter = THREE.LinearFilter; fieldTex.magFilter = THREE.LinearFilter;
fieldTex.wrapS = fieldTex.wrapT = fieldTex.wrapR = THREE.ClampToEdgeWrapping;
fieldTex.generateMipmaps = false; fieldTex.unpackAlignment = 1;
const shared = <T extends object>(v: T): { value: T } => { (v as { clone: () => T }).clone = () => v; return { value: v }; };

/** Sum every fixture into the field; returns the sales floor's mean on the floor and the mean of sides 1.5 m up, unnormalised. */
function bakeField(): { eh: number; ev: number; ms: number } {
  const t0 = performance.now();
  const { n, ny } = FIELD, src = fixtureSources(), sym = mirrored(src), m = (n - 1) / 2;
  const raw = new Float32Array(n * n * ny * 5), c = new Float64Array(5);
  const put = (k: number, j: number, i: number, a: number, b: number, p: number, q: number, u: number) => {
    const o = ((k * n + j) * n + i) * 5;
    raw[o] = a; raw[o + 1] = b; raw[o + 2] = p; raw[o + 3] = q; raw[o + 4] = u;
  };
  for (let k = 0; k < ny; k++) for (let j = 0; j < (sym ? m + 1 : n); j++) for (let i = 0; i < (sym ? m + 1 : n); i++) {
    fixtureCube(src, FIELD.x0 + i, k, FIELD.x0 + j, c);
    put(k, j, i, c[0], c[1], c[2], c[3], c[4]);
    if (!sym) continue;
    // x -> 84 - x swaps the faces turned +x and -x, z -> 84 - z those turned +z and -z
    put(k, j, n - 1 - i, c[1], c[0], c[2], c[3], c[4]);
    put(k, n - 1 - j, i, c[0], c[1], c[3], c[2], c[4]);
    put(k, n - 1 - j, n - 1 - i, c[1], c[0], c[3], c[2], c[4]);
  }
  // means over the sales floor (the Demo Court's department left out): the floor's, facing up, and that of sides
  // 1.5 m up facing the four ways (halfway between two layers, as the shaders read it): what the probe, captured on
  // the sales floor, already holds for a side
  const at = (k: number, x: number, z: number, ch: number) => raw[((k * n + (z - FIELD.x0)) * n + (x - FIELD.x0)) * 5 + ch];
  let h = 0, hn = 0, v = 0, vn = 0;
  for (let x = 1; x < 84; x++) for (let z = 1; z < 84; z++) {
    if (Math.abs(x - 42) < 14 && Math.abs(z - 42) < 14) continue;
    h += at(0, x, z, 4); hn++;
    if (x > 3 && x < 81 && z > 3 && z < 81) for (let ch = 0; ch < 4; ch++) { v += (at(1, x, z, ch) + at(2, x, z, ch)) / 2; vn++; }
  }
  const eh = h / hn, ev = v / vn;
  const half = THREE.DataUtils.toHalfFloat, lay = n * n * 4;
  for (let k = 0; k < ny; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const o = ((k * n + j) * n + i) * 5, d = (k * n + j) * n * 4 + i * 4;
    for (let ch = 0; ch < 4; ch++) fieldData[d + ch] = half(raw[o + ch] / eh);
    fieldData[ny * lay + d] = half(raw[o + 4] / eh);
  }
  fieldTex.needsUpdate = true;
  return { eh, ev, ms: performance.now() - t0 };
}

/**
 * The field as a shader reads it, from the texture's own half floats (trilinear, the faces blended by the normal's
 * squares), in floor means: for tools and tests (tools/lookcheck.cjs).
 */
export function fixtureE(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
  const { n } = FIELD, L = FIELD.ny, f = THREE.DataUtils.fromHalfFloat;
  const sx = Math.min(Math.max(x - FIELD.x0, 0), n - 1), sz = Math.min(Math.max(z - FIELD.x0, 0), n - 1), sy = Math.min(Math.max(y, 0), L - 1);
  const i0 = Math.min(Math.floor(sx), n - 2), j0 = Math.min(Math.floor(sz), n - 2), k0 = Math.min(Math.floor(sy), Math.max(L - 2, 0));
  const fx = sx - i0, fz = sz - j0, fy = sy - k0;
  const tri = (layer0: number, ch: number) => {
    let s = 0;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let e = 0; e < 2; e++) {
      const w = (a ? fx : 1 - fx) * (b ? fz : 1 - fz) * (e ? fy : 1 - fy);
      if (w) s += w * f(fieldData[(((layer0 + k0 + e) * n + j0 + b) * n + i0 + a) * 4 + ch]);
    }
    return s;
  };
  const len = Math.hypot(nx, ny, nz) || 1, ux = nx / len, uy = ny / len, uz = nz / len;
  return ux * ux * tri(0, ux > 0 ? 0 : 1) + uz * uz * tri(0, uz > 0 ? 2 : 3) + (uy > 0 ? uy * uy * tri(L, 0) : 0);
}

const FIX_FN = /* glsl */`
uniform highp sampler3D tFix; // the fixture field: faces turned +x, -x, +z, -z in its lower layers, faces turned up in its upper
uniform vec4 uFix; // x: key diffuse per unit of the field (the floor's mean is 1), y: probe share, z: floor mean, w: sides' mean
uniform vec4 uFixC; // x, y: probe factor range; z: cap on the key's diffuse factor; w: the actors' floor (markActor)
uniform float uFixA; // 1 on the contestants' rigid materials (markActor), else 0: each material's own copy
uniform vec4 uFixS; // x, y: world x and z of the key's shadow map centre; z: its half size (0: no shadows); w: unused
uniform vec2 uFixO; // the probe blocked under the key's shadow: faces turned up, sides
float fixtureE( vec3 P, vec3 N ) {
	vec2 st = ( P.xz - ${FIELD.x0.toFixed(1)} + 0.5 ) / ${FIELD.n.toFixed(1)};
	float k = clamp( P.y, 0.0, ${(FIELD.ny - 1).toFixed(1)} );
	vec4 s = texture( tFix, vec3( st, ( k + 0.5 ) / ${(2 * FIELD.ny).toFixed(1)} ) );
	float u = texture( tFix, vec3( st, ( k + ${(FIELD.ny + 0.5).toFixed(1)} ) / ${(2 * FIELD.ny).toFixed(1)} ) ).r;
	vec3 n2 = N * N;
	return n2.x * ( N.x > 0.0 ? s.r : s.g ) + n2.z * ( N.z > 0.0 ? s.b : s.a ) + ( N.y > 0.0 ? n2.y * u : 0.0 );
}
// how much of the key reaches this face past its shadow map: kept where the face looks toward the key (on faces
// turned away the map holds the object's own front, not a shadow)
float fixtureShadow( const in IncidentLight directLight, const in vec3 keyColor, const in vec3 geometryNormal ) {
	float sh = dot( directLight.color, vec3( 1.0 ) ) / max( dot( keyColor, vec3( 1.0 ) ), 1e-6 );
	return mix( 1.0, sh, smoothstep( 0.0, 0.25, dot( geometryNormal, directLight.direction ) ) );
}
// the key: specular (and clear coat, sheen) from its direction as before; diffuse from the fixtures
void fixtureKey( const in IncidentLight directLight, const in vec3 keyColor, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight, const in float fixE, out float fixSh ) {
	PhysicalMaterial specOnly = material;
	specOnly.diffuseColor = vec3( 0.0 ); specOnly.diffuseContribution = vec3( 0.0 );
	RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, specOnly, reflectedLight );
	fixSh = fixtureShadow( directLight, keyColor, geometryNormal );
	reflectedLight.directDiffuse += keyColor * ( fixSh * min( fixE * uFix.x, uFixC.z ) ) * BRDF_Lambert( material.diffuseContribution );
}
`;
const FIX_DIR_CALL = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
// skinned meshes (and materials that #define FIXTURE_SCALE) keep their own direct light, scaled by the field at their feet
const FIX_KEY_CALL = `#if defined( USE_SKINNING ) || defined( FIXTURE_SCALE )
fixSh = fixtureShadow( directLight, directionalLight.color, geometryNormal );
directLight.color *= fixK;
${FIX_DIR_CALL}
#else
fixtureKey( directLight, directionalLight.color, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight, fixE, fixSh );
#endif`;
/** lights_fragment_begin with the directional lights' call swapped for the fixture key (null if three's chunk changed shape) */
const FIX_BEGIN = (() => {
  const src = THREE.ShaderChunk.lights_fragment_begin;
  const a = src.indexOf('getDirectionalLightInfo( directionalLight, directLight );'), b = src.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  if (a < 0 || b < a) return null;
  const mid = src.slice(a, b);
  if (mid.split(FIX_DIR_CALL).length !== 2) return null;
  return `vec3 fixP = ( ( vec4( - vViewPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
vec3 fixN = inverseTransformDirection( normal, viewMatrix );
float fixE = fixtureE( fixP, fixN ), fixSh = 1.0;
#if defined( USE_SKINNING ) || defined( FIXTURE_SCALE )
float fixK = min( fixtureE( vec3( fixP.x, 0.0, fixP.z ), vec3( 0.0, 1.0, 0.0 ) ) / uFix.z, uFixC.z );
#endif
#ifdef USE_SKINNING
float fixA = uFixC.w;
#else
float fixA = uFixC.w * uFixA;
#endif
fixE = max( fixE, fixA * mix( uFix.w, uFix.z, max( fixN.y, 0.0 ) ) );
#if defined( USE_SKINNING ) || defined( FIXTURE_SCALE )
fixK = max( fixK, fixA );
#endif
` + src.slice(0, a) + mid.replace(FIX_DIR_CALL, FIX_KEY_CALL) + src.slice(b);
})();
// after the probe's diffuse is read: follow the field, relative to the mean for this orientation
const FIX_PROBE = /* glsl */`
#if defined( RE_IndirectDiffuse ) && defined( USE_ENVMAP )
{
	float up = max( fixN.y, 0.0 );
	float m = clamp( fixE / mix( uFix.w, uFix.z, up ), uFixC.x, uFixC.y );
	iblIrradiance *= mix( 1.0, m, uFix.y * ( 1.0 - smoothstep( 0.0, 0.7, - fixN.y ) ) );
	if ( uFixS.z > 0.0 ) { // no shadows (low): nothing is known to be blocked
		float occ = uFixO.x * up + uFixO.y * ( 1.0 - abs( fixN.y ) );
		occ *= 1.0 - smoothstep( 0.7 * uFixS.z, 0.95 * uFixS.z, length( fixP.xz - uFixS.xy ) );
		iblIrradiance *= 1.0 - occ * ( 1.0 - fixSh );
	}
}
#endif`;

const FIX_U = {
  tFix: shared(fieldTex),
  uFix: shared(new THREE.Vector4()), uFixC: shared(new THREE.Vector4()),
  uFixS: shared(new THREE.Vector4(42, 42, 0, 0)), uFixO: shared(new THREE.Vector2()),
};
const KEY_DIR = new THREE.Vector3(9, -30, 6.5).normalize();

const ACTORS = new WeakSet<THREE.Material>();
const NO_HOOK_KEY = (() => { const t = THREE.Material.prototype.onBeforeCompile.toString(); return () => t; })();
const setActor = (sh: { uniforms: Record<string, THREE.IUniform> }) => { if (sh.uniforms.uFixA) sh.uniforms.uFixA.value = 1; };
/**
 * Mark a lit material as one of the contestants' (their rigid parts, carts and rides; a skinned mesh needs no mark):
 * the field never lights it below LOOK.fixture.actorFloor times the mean for its orientation. A uniform, not a
 * define, so the material keeps sharing its program with the store's like-for-like materials and the cast's first
 * draw compiles nothing new (a define cost a cold boot 0.5-0.7 s of extra frozen title): the hook only sets the
 * material's own copy of uFixA, and the program's cache key stays three's own for a material without a hook. A
 * material that has a hook already (patch.ts) takes it as a patch instead, which gives it a program of its own.
 * `renderer` sets the copy of a material that has been drawn already.
 */
export function markActor(mat: THREE.Material, renderer?: THREE.WebGLRenderer) {
  const m = mat as THREE.MeshStandardMaterial;
  if (!m.isMeshStandardMaterial || ACTORS.has(m)) return;
  ACTORS.add(m);
  if (Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile')) addPatch(m, 'actor', setActor);
  else { m.onBeforeCompile = setActor; m.customProgramCacheKey = NO_HOOK_KEY; }
  const drawn = renderer?.properties.get(m) as { uniforms?: Record<string, THREE.IUniform> } | undefined;
  if (drawn?.uniforms) setActor(drawn as { uniforms: Record<string, THREE.IUniform> });
}
/** the last bake: the unnormalised means and how long it took (ms) */
export const fixtureStats = { eh: 0, ev: 0, ms: 0 };
/**
 * Bake the field and set the uniforms from LOOK.fixture (call after changing it). The field is in units of the sales
 * floor's mean; the shaders also get the mean of sides 1.5 m up facing the four ways, what the probe holds for a side.
 */
export function updateFixtureLight(keyDir = KEY_DIR) {
  const W = LOOK.fixture, b = bakeField();
  Object.assign(fixtureStats, b);
  FIX_U.uFix.value.set(-keyDir.y, W.probe, 1, b.ev / b.eh);
  FIX_U.uFixC.value.set(W.probeMin, W.probeMax, W.keyCap, W.actorFloor);
  FIX_U.uFixO.value.set(W.shadowUp, W.shadowSide);
}

/** What the chunk changes below found in three's chunks: false means three changed shape and that change is off. */
export const CHUNKS = { fixture: false, toneCurve: false };
const chunkWarn = (msg: string) => { if (typeof DEV !== 'undefined' && DEV) console.error('[lighting] ' + msg); };
const FIX_GUARD = '#if defined( STANDARD ) && ! defined( TONE_MAPPING ) && ! defined( NO_FIXTURE_LIGHT )';
// installed once, for every program three builds from its physical shader (MeshStandardMaterial and
// MeshPhysicalMaterial #define STANDARD; nothing else does): the functions after the physical lighting code, the
// key and the probe in the light accumulation, the uniforms in the ones three copies for each material
(() => {
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  if (!FIX_BEGIN || typeof C.transmission_pars_fragment !== 'string' || typeof C.lights_fragment_end !== 'string' || !THREE.ShaderLib.physical) {
    chunkWarn('three\'s lighting chunks changed shape: the fixture light is off');
    return;
  }
  C.transmission_pars_fragment = `${FIX_GUARD}\n${FIX_FN}\n#endif\n${C.transmission_pars_fragment}`;
  C.lights_fragment_begin = `${FIX_GUARD}\n${FIX_BEGIN}\n#else\n${C.lights_fragment_begin}\n#endif`;
  C.lights_fragment_end = `${FIX_GUARD}\n${FIX_PROBE}\n#endif\n${C.lights_fragment_end}`;
  // uFixA is a number, so each material gets a copy of its own (markActor)
  Object.assign(THREE.ShaderLib.physical.uniforms, FIX_U, { uFixA: { value: 0 } });
  CHUNKS.fixture = true;
})();

/**
 * The grade, on luminance (hue and saturation stay): saturation; contrast about a mid grey, l -> 0.3 (l / 0.3)^con,
 * eased off below l = 0.1 so it does not crush the deepest shadows to black (the curve stays monotonic); cool
 * shadows, warm highlights, neutral mid-tones. view.ts's post chain runs it on medium and up; on low it is part of
 * the tone curve (installLowToneCurve).
 */
export const GRADE_GLSL = /* glsl */`
vec3 lookGrade( vec3 col, float sat, float con ) {
	float l = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
	col = mix( vec3( l ), col, sat );
	col *= pow( max( l, 1e-4 ) / 0.3, ( con - 1.0 ) * smoothstep( 0.0, 0.1, l ) );
	// cool shadows, warm highlights, neutral mid-tones (the cool side used to reach up to l = 0.9, so faces and every
	// mid-tone took ~6% of blue: skin read grey under the store's lamps)
	col *= mix( mix( vec3( 0.93, 0.98, 1.08 ), vec3( 1.0 ), smoothstep( 0.0, 0.12, l ) ), vec3( 1.05, 1.0, 0.94 ), smoothstep( 0.35, 0.9, l ) );
	return col;
}`;
const TONE_ANCHOR = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
/**
 * Low has no post chain and so no grade: its materials tone-map straight to the screen. Its tone curve
 * (CustomToneMapping, set on low only) runs the grade first, at its resting saturation, then the same Neutral curve,
 * so low keeps the look of the tiers above it at no cost (the curve runs in every lit shader anyway).
 */
export function installLowToneCurve(saturation: number): boolean {
  const C = THREE.ShaderChunk as unknown as Record<string, string>;
  if (CHUNKS.toneCurve) return true;
  if (!C.tonemapping_pars_fragment.includes(TONE_ANCHOR) || !C.tonemapping_pars_fragment.includes('vec3 NeutralToneMapping(')) {
    chunkWarn('three\'s tone mapping chunk changed shape: low has no grade');
    return false;
  }
  C.tonemapping_pars_fragment = inject(C.tonemapping_pars_fragment, TONE_ANCHOR, `${GRADE_GLSL}
vec3 CustomToneMapping( vec3 color ) {
	return NeutralToneMapping( lookGrade( color, ${saturation.toFixed(3)}, ${LOOK.contrast.toFixed(3)} ) );
}`, 'replace');
  return (CHUNKS.toneCurve = true);
}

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
/** The lenses' radiance as calibrateEmissives draws them: the high bays', and the skylights' (the oculus's glazing too). */
export function lensRadiance() {
  const sky = new THREE.Color(1.22, 1.4, 1.68);
  return { lamp: kelvin(LOOK.lampK).multiplyScalar(nits(LOOK.highBayNits)), sky: sky.multiplyScalar(nits(LOOK.skylightNits) / luma(sky)) };
}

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
  private ax = new THREE.Vector3(); private ay = new THREE.Vector3(); readonly dir = new THREE.Vector3(9, -30, 6.5).normalize();
  private texel = 0.03;
  readonly at = { x: 42, z: 42 };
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

  /** The store's own light, 1 = as designed (show segments pull the breaker on the low tier). */
  house(k: number) { this.lit = k; this.key.intensity = lux(LOOK.keyLux) * k; this.scene.environmentIntensity = LOOK.probeIntensity * k; }
  private lit = 1;
  /** what color the key is, on top of its own (strongly: it is only some of the light there is, and has to do it alone) */
  tone(t: THREE.Vector3 | null) { const c = this.key.color.copy(kelvin(LOOK.keyK)); if (t) { c.r *= t.x ** 4; c.g *= t.y ** 4; c.b *= t.z ** 4; } }

  setQuality(q: Quality) {
    const t = tierRender(q), key = this.key;
    key.castShadow = t.shadows;
    if (key.shadow.mapSize.x !== t.shadowSize) { key.shadow.mapSize.set(t.shadowSize, t.shadowSize); key.shadow.map?.dispose(); (key.shadow as any).map = null; }
    const r = t.shadowRange, sc = key.shadow.camera;
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 1; sc.far = 70; sc.updateProjectionMatrix();
    // a wider penumbra where the map is finer, so the softness stays about the same in metres (~8 cm)
    key.shadow.radius = 1.4 + 0.6 * (t.shadowSize / 2048);
    this.texel = (r * 2) / t.shadowSize;
    FIX_U.uFixS.value.z = t.shadows ? r : 0;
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
    FIX_U.uFixS.value.x = _d.x; FIX_U.uFixS.value.y = _d.z;
    this.key.position.copy(_d).addScaledVector(this.dir, -34);
    this.key.target.updateMatrixWorld();
  }

  /**
   * Unlit, vertex-coloured glow panels (MeshBasicMaterial, toneMapped false) are the store's light sources: the
   * high-bay lenses, the skylights, the alcoves' light bars, LED strips and the cans' lenses. Scale them to plausible luminance so they
   * bloom, light the probe and reflect in the floor the way real fixtures do. Additive, vertex-coloured haze
   * (beam cones, shafts) is scaled by LOOK.hazeGain. Runs once per geometry.
   */
  calibrateEmissives(root: THREE.Object3D) {
    // the fixtures are recognised by hue alone: Batch shades a box's faces (the lens is its bottom face, at 0.6)
    const hue = (c: THREE.Color) => c.multiplyScalar(1 / Math.max(1e-4, luma(c)));
    const lamp = hue(new THREE.Color(1.75, 1.66, 1.48)), sky = hue(new THREE.Color(1.22, 1.4, 1.68)), bar = hue(new THREE.Color(1.9, 1.7, 1.1));
    const { lamp: lampCol, sky: skyCol } = lensRadiance();
    const barCol = bar.clone().multiplyScalar(nits(LOOK.barNits)), gOther = LOOK.glowGain;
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
        else if (down && luma(_c) > 0.5 && near(_h, bar)) col.setXYZ(i, barCol.r, barCol.g, barCol.b); // the bar's sign face stays a sign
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
    this.scene.environmentIntensity = LOOK.probeIntensity * this.lit;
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
    const ax = this.at.x, az = this.at.z, k = this.lit;
    let ok = false;
    try {
      this.house(1); // (taken with everything on, however few of the lights are tonight: what it gives is turned down, not what it is)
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
      this.follow(ax, az); this.house(k);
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
