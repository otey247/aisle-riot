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
import { addPatch, inject } from './patch';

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
   * The grade's contrast (view.ts FxShader): luminance l -> 0.3 (l / 0.3)^contrast before the tone curve. A
   * broadcast camera's gamma is steeper than the eye's; shadows under fixtures go deep, highlights stay crisp.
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
   * Fixture-grid light (see fixtureLit below): how bright each kind of source is relative to one high bay (lamps
   * are cos^2 downlights, skylights and the oculus Lambertian diffusers; the oculus also loses light down its
   * drum), how much of the probe's diffuse light follows the grid (the rest is bounce, which is smoother), and the
   * clamps: the key's diffuse never goes above keyCap times the floor's mean, the probe's stays in probeMin..probeMax.
   */
  fixture: { lamp: 1, sky: 0.8, oculus: 7.5, probe: 0.9, keyCap: 2.0, probeMin: 0.2, probeMax: 1.4, shadowUp: 0.2, shadowSide: 0.4 },
};

// ---------- fixture-grid light ----------
// One directional key lights every box from the same side and every square metre of floor the same: the look of
// a game. The store's light really comes from its fixtures, and they are laid out on a grid (store.ts): 68 high
// bays at 9.3 m (x = 7 + 14 i, z = 3.5 + 7 j, none over the oculus), 32 skylights at 13 m (x, z = 7 + 14 i, none
// near the oculus) and the oculus over the Demo Court. fixtureE() sums the illuminance those fixtures put on a
// surface (position and normal) from the ones near it, analytically: brighter pools under the lamp rows, walls
// bright at the bottom and falling off above the lamps, scallops where a lamp hangs near a wall, a darker
// perimeter, the court a stage brighter than the floor. Two uses in every store material's lighting:
//   - the key keeps its direction for specular highlights and its shadow map, but its diffuse light is the
//     grid's, scaled so the floor's mean stays the key's old floor light: sides of boxes are lit by the lamps
//     they face, not by which way the one key points.
//   - the probe's diffuse light (captured at one spot) follows the grid by LOOK.fixture.probe, relative to the
//     mean for that orientation; faces turned down (ceilings, undersides) are bounce-lit and keep the probe.
//   - where the key's shadow map says the lamps overhead are blocked (stock under a shelf deck, the sides of a
//     cubby), the probe's diffuse light is partly blocked too, by shadowSide on sides and less (shadowUp) on faces
//     turned up: one key's shadow falls one way, and the floor's light comes from every lamp around, so a floor
//     dark only on one side of a gondola reads as sunlight (the floor gets its contact shade from the floor map,
//     textures.ts, and from the AO). It fades out toward the edge of the shadow map, which follows the camera.
// No texture reads; a dozen light evaluations' worth of ALU per pixel, so low leaves it out: low renders straight
// to the canvas with tone mapping (TONE_MAPPING is defined only there, and three keys programs by it), keeping the
// plain key and probe its weak GPUs can afford. Medium and up, and every render-target pass (probe, mirror), have it.
const FIX_LAMP = { x0: 7, dx: 14, nx: 6, z0: 3.5, dz: 7, nz: 12, y: 9.3, gapI: [2, 3], gapJ: [5, 6] };
const FIX_SKY = { x0: 7, d: 14, n: 6, y: 13, gap: [2, 3] };
const FIX_OCULUS = { x: 42, z: 42, y: 13, r: 8.2 };
const FIX_FN = /* glsl */`
uniform vec4 uFix; // x: key diffuse per unit of fixtureE, y: probe share, z: floor mean E, w: wall mean E
uniform vec4 uFixW; // x: lamp, y: skylight, z: oculus weight, w: cap on the key's diffuse factor
uniform vec2 uFixC; // probe factor range
uniform vec4 uFixS; // x, y: world x and z of the key's shadow map centre; z: its half size (0: no shadows); w: unused
uniform vec2 uFixO; // the probe blocked under the key's shadow: faces turned up, sides
float fixtureE( vec3 P, vec3 N ) {
	float e = 0.0, s = 0.0;
	// the high bays of the two lamp columns and four rows around P: the set changes where the dropped and the
	// added lamp are the same distance away, so the sum is continuous
	float ci = floor( ( P.x - ${FIX_LAMP.x0.toFixed(1)} ) / ${FIX_LAMP.dx.toFixed(1)} ), rj = floor( ( P.z - ${FIX_LAMP.z0.toFixed(1)} ) / ${FIX_LAMP.dz.toFixed(1)} );
	for ( int a = 0; a < 2; a ++ ) {
		for ( int b = - 1; b < 3; b ++ ) {
			float i = ci + float( a ), j = rj + float( b );
			if ( i < - 0.5 || i > ${(FIX_LAMP.nx - 0.5).toFixed(1)} || j < - 0.5 || j > ${(FIX_LAMP.nz - 0.5).toFixed(1)} || ( i > ${(FIX_LAMP.gapI[0] - 0.5).toFixed(1)} && i < ${(FIX_LAMP.gapI[1] + 0.5).toFixed(1)} && j > ${(FIX_LAMP.gapJ[0] - 0.5).toFixed(1)} && j < ${(FIX_LAMP.gapJ[1] + 0.5).toFixed(1)} ) ) continue;
			vec3 L = vec3( ${FIX_LAMP.x0.toFixed(1)} + ${FIX_LAMP.dx.toFixed(1)} * i, ${FIX_LAMP.y.toFixed(2)}, ${FIX_LAMP.z0.toFixed(1)} + ${FIX_LAMP.dz.toFixed(1)} * j ) - P;
			float r2 = dot( L, L ) + 0.5, c = max( L.y, 0.0 ) / r2;
			e += c * c * max( dot( N, L ), 0.0 ) * inversesqrt( r2 ); // cos^2 from the nadir x cos of incidence / r^2
		}
	}
	// the skylights of the two columns and rows around P
	float si = floor( ( P.x - ${FIX_SKY.x0.toFixed(1)} ) / ${FIX_SKY.d.toFixed(1)} ), sj = floor( ( P.z - ${FIX_SKY.x0.toFixed(1)} ) / ${FIX_SKY.d.toFixed(1)} );
	for ( int a = 0; a < 2; a ++ ) {
		for ( int b = 0; b < 2; b ++ ) {
			float i = si + float( a ), j = sj + float( b );
			if ( i < - 0.5 || i > ${(FIX_SKY.n - 0.5).toFixed(1)} || j < - 0.5 || j > ${(FIX_SKY.n - 0.5).toFixed(1)} || ( i > ${(FIX_SKY.gap[0] - 0.5).toFixed(1)} && i < ${(FIX_SKY.gap[1] + 0.5).toFixed(1)} && j > ${(FIX_SKY.gap[0] - 0.5).toFixed(1)} && j < ${(FIX_SKY.gap[1] + 0.5).toFixed(1)} ) ) continue;
			vec3 L = vec3( ${FIX_SKY.x0.toFixed(1)} + ${FIX_SKY.d.toFixed(1)} * i, ${FIX_SKY.y.toFixed(1)}, ${FIX_SKY.x0.toFixed(1)} + ${FIX_SKY.d.toFixed(1)} * j ) - P;
			float r2 = dot( L, L ) + 2.0;
			s += max( L.y, 0.0 ) * max( dot( N, L ), 0.0 ) / ( r2 * r2 );
		}
	}
	// the oculus, a Lambertian disc: on its axis this is exactly pi L R^2 / ( h^2 + R^2 )
	vec3 L = vec3( ${FIX_OCULUS.x.toFixed(1)}, ${FIX_OCULUS.y.toFixed(1)}, ${FIX_OCULUS.z.toFixed(1)} ) - P;
	float r2 = dot( L, L );
	float o = max( L.y, 0.0 ) * max( dot( N, L ), 0.0 ) / ( r2 * ( r2 + ${(FIX_OCULUS.r * FIX_OCULUS.r).toFixed(2)} ) );
	return uFixW.x * e + uFixW.y * s + uFixW.z * o;
}
// the key: specular (and clear coat, sheen) from its direction as before; diffuse from the fixtures. Its shadow is
// kept where the face looks toward it (on faces turned away the map holds the object's own front, not a shadow).
void fixtureKey( const in IncidentLight directLight, const in vec3 keyColor, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight, const in float fixE, inout float fixSh ) {
	PhysicalMaterial specOnly = material;
	specOnly.diffuseColor = vec3( 0.0 ); specOnly.diffuseContribution = vec3( 0.0 );
	RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, specOnly, reflectedLight );
	float sh = dot( directLight.color, vec3( 1.0 ) ) / max( dot( keyColor, vec3( 1.0 ) ), 1e-6 );
	sh = mix( 1.0, sh, smoothstep( 0.0, 0.25, dot( geometryNormal, directLight.direction ) ) );
	fixSh = sh;
	reflectedLight.directDiffuse += keyColor * ( sh * min( fixE * uFix.x, uFixW.w ) ) * BRDF_Lambert( material.diffuseContribution );
}
`;
const FIX_DIR_CALL = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
/** lights_fragment_begin with the directional lights' call swapped for fixtureKey (null if three's chunk changed shape) */
const FIX_BEGIN = (() => {
  const src = THREE.ShaderChunk.lights_fragment_begin;
  const a = src.indexOf('getDirectionalLightInfo( directionalLight, directLight );'), b = src.indexOf('#if ( NUM_RECT_AREA_LIGHTS > 0 )');
  if (a < 0 || b < a) return null;
  const mid = src.slice(a, b);
  if (mid.split(FIX_DIR_CALL).length !== 2) return null;
  return `vec3 fixP = ( ( vec4( - vViewPosition, 1.0 ) - viewMatrix[ 3 ] ) * viewMatrix ).xyz;
vec3 fixN = inverseTransformDirection( normal, viewMatrix );
float fixE = fixtureE( fixP, fixN ), fixSh = 1.0;
` + src.slice(0, a) + mid.replace(FIX_DIR_CALL, 'fixtureKey( directLight, directionalLight.color, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight, fixE, fixSh );') + src.slice(b);
})();
// after the probe's diffuse is read: follow the grid, relative to the mean for this orientation
const FIX_PROBE = /* glsl */`
#if defined( RE_IndirectDiffuse ) && defined( USE_ENVMAP ) && ! defined( TONE_MAPPING )
{
	float up = max( fixN.y, 0.0 );
	float m = clamp( fixE / mix( uFix.w, uFix.z, up ), uFixC.x, uFixC.y );
	iblIrradiance *= mix( 1.0, m, uFix.y * ( 1.0 - smoothstep( 0.0, 0.7, - fixN.y ) ) );
	float occ = uFixO.x * up + uFixO.y * ( 1.0 - abs( fixN.y ) );
	occ *= 1.0 - smoothstep( 0.7 * uFixS.z, 0.95 * uFixS.z, length( fixP.xz - uFixS.xy ) );
	iblIrradiance *= 1.0 - occ * ( 1.0 - fixSh );
}
#endif`;

/** fixtureE() in JS (same sources, same neighbourhoods), for the means the shader normalises by */
function fixtureE(px: number, py: number, pz: number, nx: number, ny: number, nz: number): number {
  const W = LOOK.fixture;
  let e = 0, s = 0;
  const ci = Math.floor((px - FIX_LAMP.x0) / FIX_LAMP.dx), rj = Math.floor((pz - FIX_LAMP.z0) / FIX_LAMP.dz);
  for (let a = 0; a < 2; a++) for (let b = -1; b < 3; b++) {
    const i = ci + a, j = rj + b;
    if (i < 0 || i >= FIX_LAMP.nx || j < 0 || j >= FIX_LAMP.nz || (i >= FIX_LAMP.gapI[0] && i <= FIX_LAMP.gapI[1] && j >= FIX_LAMP.gapJ[0] && j <= FIX_LAMP.gapJ[1])) continue;
    const lx = FIX_LAMP.x0 + FIX_LAMP.dx * i - px, ly = FIX_LAMP.y - py, lz = FIX_LAMP.z0 + FIX_LAMP.dz * j - pz;
    const r2 = lx * lx + ly * ly + lz * lz + 0.5, c = Math.max(ly, 0) / r2;
    e += c * c * Math.max(nx * lx + ny * ly + nz * lz, 0) / Math.sqrt(r2);
  }
  const si = Math.floor((px - FIX_SKY.x0) / FIX_SKY.d), sj = Math.floor((pz - FIX_SKY.x0) / FIX_SKY.d);
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
    const i = si + a, j = sj + b;
    if (i < 0 || i >= FIX_SKY.n || j < 0 || j >= FIX_SKY.n || (i >= FIX_SKY.gap[0] && i <= FIX_SKY.gap[1] && j >= FIX_SKY.gap[0] && j <= FIX_SKY.gap[1])) continue;
    const lx = FIX_SKY.x0 + FIX_SKY.d * i - px, ly = FIX_SKY.y - py, lz = FIX_SKY.x0 + FIX_SKY.d * j - pz;
    const r2 = lx * lx + ly * ly + lz * lz + 2;
    s += Math.max(ly, 0) * Math.max(nx * lx + ny * ly + nz * lz, 0) / (r2 * r2);
  }
  const lx = FIX_OCULUS.x - px, ly = FIX_OCULUS.y - py, lz = FIX_OCULUS.z - pz, r2 = lx * lx + ly * ly + lz * lz;
  const o = Math.max(ly, 0) * Math.max(nx * lx + ny * ly + nz * lz, 0) / (r2 * (r2 + FIX_OCULUS.r * FIX_OCULUS.r));
  return W.lamp * e + W.sky * s + W.oculus * o;
}

const FIX_U = {
  uFix: { value: new THREE.Vector4() }, uFixW: { value: new THREE.Vector4() }, uFixC: { value: new THREE.Vector2() },
  uFixS: { value: new THREE.Vector4(42, 42, 0, 0) }, uFixO: { value: new THREE.Vector2() },
};
/**
 * Recompute the means and weights from LOOK.fixture (call after changing it; the shaders read uniforms).
 * Means over the sales floor (the Demo Court's department left out): the floor's, facing up, and the mean of
 * walls' and fixtures' sides 1.5 m up facing the four ways, which is what the probe (captured on the sales floor)
 * already holds for a side.
 */
export function updateFixtureLight(keyDir = new THREE.Vector3(9, -30, 6.5).normalize()) {
  const W = LOOK.fixture;
  let h = 0, hn = 0, v = 0, vn = 0;
  for (let x = 0.5; x < 84; x += 1) for (let z = 0.5; z < 84; z += 1) {
    if (Math.abs(x - 42) < 14 && Math.abs(z - 42) < 14) continue;
    h += fixtureE(x, 0, z, 0, 1, 0); hn++;
    if (x > 3 && x < 81 && z > 3 && z < 81) { v += fixtureE(x, 1.5, z, 1, 0, 0) + fixtureE(x, 1.5, z, -1, 0, 0) + fixtureE(x, 1.5, z, 0, 0, 1) + fixtureE(x, 1.5, z, 0, 0, -1); vn += 4; }
  }
  const eh = h / hn, ev = v / vn;
  FIX_U.uFix.value.set(-keyDir.y / eh, W.probe, eh, ev);
  FIX_U.uFixW.value.set(W.lamp, W.sky, W.oculus, W.keyCap);
  FIX_U.uFixC.value.set(W.probeMin, W.probeMax);
  FIX_U.uFixO.value.set(W.shadowUp, W.shadowSide);
}
updateFixtureLight();

/**
 * Light a store material by its fixtures (see above). Standard and physical materials only; others are left as
 * they are. Upgrades made with copyPatches() carry it. Returns the material.
 */
export function fixtureLit<M extends THREE.Material>(mat: M): M {
  if (!FIX_BEGIN || !(mat as unknown as THREE.MeshStandardMaterial).isMeshStandardMaterial) return mat;
  return addPatch(mat, 'fixture-light', sh => {
    Object.assign(sh.uniforms, FIX_U);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_physical_pars_fragment>', FIX_FN);
    sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_fragment_begin>', `#ifdef TONE_MAPPING\n#include <lights_fragment_begin>\n#else\n${FIX_BEGIN}\n#endif`, 'replace');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <lights_fragment_end>', FIX_PROBE, 'before');
  });
}
/** fixtureLit on every lit mesh material under `root` (unlit glow panels, haze and sprites are skipped). */
export function fixtureLitAll(root: THREE.Object3D) {
  root.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) if (mat) fixtureLit(mat);
  });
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
