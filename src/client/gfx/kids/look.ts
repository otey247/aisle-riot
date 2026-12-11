// Runtime materials for the skinned kids: one recipe per part (skin, eyes, lashes, hair, cloth), the cheap
// subsurface approximation on skin and the show's gunk coat on every skinned material.
//
// RECIPE is the single place to retune the look. The art track's appeal report, once it exists, is the
// reference: change the numbers here, nothing else needs to know.
import * as THREE from 'three';
import { addPatch, inject } from '../patch';

export type KidPart = 'skin' | 'eyes' | 'lashes' | 'hair' | 'cloth' | 'other';

export const RECIPE = {
  skin: {
    envMapIntensity: 0.55,   // skin is a poor mirror; the env probe mostly adds sheen on the cheeks and nose
    roughnessMul: 1.0,
    normalScale: 0.55,       // pores read as noise at game distances
    sssWrap: 0.5,            // diffuse wraps this far past the terminator...
    sssColor: [0.55, 0.2, 0.12] as [number, number, number], // ...and the wrapped light is this red (linear)
  },
  eyes: { roughness: 0.07, envMapIntensity: 1.5, specularIntensity: 1.0 }, // wet cornea: a crisp catchlight
  lashes: { alphaTest: 0.32, envMapIntensity: 0.3 },
  hair: { alphaTest: 0.4, envMapIntensity: 0.45, roughnessMin: 0.45 },
  cloth: { envMapIntensity: 0.4, roughnessMin: 0.62 },
  gunk: { color: 0x4fdc22, roughness: 0.14, emissive: 0.1 },
};

export function partOf(mat: THREE.Material): KidPart {
  const n = mat.name.toLowerCase();
  for (const p of ['skin', 'eyes', 'lashes', 'hair', 'cloth'] as const) if (n.endsWith('_' + p) || n === p) return p;
  return 'other';
}

type Std = THREE.MeshStandardMaterial & Partial<THREE.MeshPhysicalMaterial>;

/** Shape a pack's source material in place (once per pack; instances clone it). */
export function applyRecipe(mat: THREE.Material, part: KidPart) {
  const m = mat as Std;
  if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;
  switch (part) {
    case 'skin': {
      const r = RECIPE.skin;
      m.envMapIntensity = r.envMapIntensity;
      m.roughness = Math.min(1, m.roughness * r.roughnessMul);
      if (m.normalMap) m.normalScale.setScalar(r.normalScale);
      addPatch(m, 'kid-sss', skinPatch);
      break;
    }
    case 'eyes': {
      const r = RECIPE.eyes;
      m.roughness = r.roughness; m.envMapIntensity = r.envMapIntensity;
      if (m.specularIntensity !== undefined) m.specularIntensity = r.specularIntensity;
      break;
    }
    case 'lashes':
      m.alphaTest = RECIPE.lashes.alphaTest; m.transparent = false; m.side = THREE.DoubleSide; m.envMapIntensity = RECIPE.lashes.envMapIntensity;
      break;
    case 'hair': {
      const r = RECIPE.hair;
      // alpha-tested and depth-writing: no sorting against itself, crisp cards at every distance
      m.alphaTest = r.alphaTest; m.transparent = false; m.side = THREE.DoubleSide;
      m.envMapIntensity = r.envMapIntensity; m.roughness = Math.max(m.roughness, r.roughnessMin);
      break;
    }
    case 'cloth':
      m.envMapIntensity = RECIPE.cloth.envMapIntensity; m.roughness = Math.max(m.roughness, RECIPE.cloth.roughnessMin);
      break;
  }
}

// ---- skin: wrapped diffuse with a red terminator (cheap subsurface) ----
const SSS_U = { kidSssWrap: { value: RECIPE.skin.sssWrap }, kidSssColor: { value: new THREE.Vector3(...RECIPE.skin.sssColor) } };
let sssChunk: string | null = null;
function skinChunk(): string {
  if (sssChunk !== null) return sssChunk;
  let c = THREE.ShaderChunk.lights_physical_pars_fragment;
  const a = 'vec3 irradiance = dotNL * directLight.color;';
  const b = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
  if (c.includes(a) && c.includes(b)) {
    c = inject(c, a, 'float kidWrapNL = saturate( ( dot( geometryNormal, directLight.direction ) + kidSssWrap ) / ( 1.0 + kidSssWrap ) );\nvec3 kidScatter = max( kidWrapNL - dotNL, 0.0 ) * directLight.color * kidSssColor;');
    c = inject(c, b, 'reflectedLight.directDiffuse += kidScatter * diffuseBRDF;');
  } else c = ''; // three moved the lighting code: plain skin rather than a broken shader
  return (sssChunk = c);
}
function skinPatch(shader: THREE.WebGLProgramParametersWithUniforms) {
  const c = skinChunk();
  if (!c) return;
  shader.uniforms.kidSssWrap = SSS_U.kidSssWrap; shader.uniforms.kidSssColor = SSS_U.kidSssColor;
  shader.fragmentShader = inject(shader.fragmentShader, '#include <common>', 'uniform float kidSssWrap;\nuniform vec3 kidSssColor;');
  shader.fragmentShader = inject(shader.fragmentShader, '#include <lights_physical_pars_fragment>', c, 'replace');
}
/** Live retune hook (dev console): kids.sss(0.5, [0.55, 0.2, 0.12]) */
export function setSss(wrap: number, color?: [number, number, number]) {
  SSS_U.kidSssWrap.value = wrap; if (color) SSS_U.kidSssColor.value.set(...color);
}

// ---- gunk: a glossy green coat poured from the top of the head, with runs down the body ----
// The mask lives in bind-pose space (the mesh before skinning), so the coat sticks to the body through
// every pose: a head covered while standing stays covered lying down.
export interface GunkUniforms { kidGunk: { value: number }; kidGunkTop: { value: number }; kidGunkCol: { value: THREE.Color } }
export function gunkUniforms(top: number): GunkUniforms {
  return { kidGunk: { value: 0 }, kidGunkTop: { value: top }, kidGunkCol: { value: new THREE.Color(RECIPE.gunk.color) } };
}
export function addGunk(mat: THREE.Material, u: GunkUniforms) {
  addPatch(mat, 'kid-gunk', (shader) => {
    Object.assign(shader.uniforms, u);
    shader.vertexShader = inject(shader.vertexShader, '#include <common>', 'varying vec3 vKidBind;\nvarying float vKidUp;');
    shader.vertexShader = inject(shader.vertexShader, '#include <begin_vertex>', 'vKidBind = position;\nvKidUp = normal.y;');
    shader.fragmentShader = inject(shader.fragmentShader, '#include <common>', [
      'uniform float kidGunk; uniform float kidGunkTop; uniform vec3 kidGunkCol;',
      'varying vec3 vKidBind; varying float vKidUp;',
      'float kidGunkMask() {',
      '  if ( kidGunk <= 0.001 ) return 0.0;',
      '  vec3 p = vKidBind;',
      '  float ang = atan( p.z, p.x );',
      // runs: a few long streaks of uneven length around the body, longer down the back and sides
      '  float runs = pow( 0.5 + 0.5 * sin( ang * 5.0 + 1.3 ) * sin( ang * 3.0 - 0.4 ), 3.0 );',
      '  float lump = 0.5 + 0.5 * sin( p.x * 41.0 + p.y * 17.0 ) * sin( p.z * 37.0 - p.y * 23.0 );',
      '  float edge = kidGunkTop - kidGunk * ( 0.32 + 0.62 * runs ) - 0.03 * lump;',
      '  float m = smoothstep( edge - 0.02, edge + 0.025, p.y + 0.04 * max( vKidUp, 0.0 ) );',
      '  return m * smoothstep( 0.0, 0.25, kidGunk );',
      '}',
    ].join('\n'));
    shader.fragmentShader = inject(shader.fragmentShader, '#include <color_fragment>', 'float kidGm = kidGunkMask();\ndiffuseColor.rgb = mix( diffuseColor.rgb, kidGunkCol, kidGm );');
    shader.fragmentShader = inject(shader.fragmentShader, '#include <roughnessmap_fragment>', `roughnessFactor = mix( roughnessFactor, ${RECIPE.gunk.roughness.toFixed(3)}, kidGm );`);
    shader.fragmentShader = inject(shader.fragmentShader, '#include <metalnessmap_fragment>', 'metalnessFactor *= 1.0 - kidGm;');
    shader.fragmentShader = inject(shader.fragmentShader, '#include <emissivemap_fragment>', `totalEmissiveRadiance += kidGunkCol * ${RECIPE.gunk.emissive.toFixed(3)} * kidGm;`);
  });
}
