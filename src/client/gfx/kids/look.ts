// Runtime materials for the skinned kids: one recipe per part (skin, eyes, lashes, hair, cloth), the cheap
// subsurface approximation on skin and the show's gunk coat on every skinned material.
//
// The art pipeline writes its runtime recipe into each glTF material (extras.aisleRiot: kind, envMapIntensity,
// sss {wrap, scatterColor, scatterStrength, normalBlend}, alphaToCoverage) next to the physical extensions
// (clearcoat cornea, cloth sheen, hair anisotropy) and the core alpha modes. A material that carries it is rendered
// the way the pack says (the art track's runtime recipe: notes/characters-appeal-report.md section 6, kidmat.js):
// what the extras leave out stays as the glTF loaded it. RECIPE fills in for packs without extras and is the single
// place to retune those by hand.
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
    sssNormalBlend: 0.55,    // diffuse lighting uses a normal this far from the normal map toward the smooth one
  },
  eyes: { roughness: 0.07, envMapIntensity: 1.5, specularIntensity: 1.0 }, // wet cornea: a crisp catchlight
  lashes: { alphaTest: 0.3, envMapIntensity: 0.3 },
  hair: { alphaTest: 0.4, envMapIntensity: 0.45, roughnessMin: 0.45 },
  cloth: { envMapIntensity: 0.4, roughnessMin: 0.62 },
  gunk: { color: 0x4fdc22, roughness: 0.14, emissive: 0.1 },
};

/** The recipe a pack wrote into a material (glTF extras, which GLTFLoader puts in userData). */
interface PackLook {
  kind?: string; envMapIntensity?: number; alphaToCoverage?: boolean;
  sss?: { wrap?: number; scatterColor?: number[]; scatterStrength?: number; normalBlend?: number };
}
const packLook = (m: THREE.Material): PackLook | null => {
  const x = (m.userData as { aisleRiot?: unknown }).aisleRiot;
  return x && typeof x === 'object' ? x as PackLook : null;
};

export function partOf(mat: THREE.Material): KidPart {
  const k = packLook(mat)?.kind;
  if (k === 'skin' || k === 'eyes' || k === 'lashes' || k === 'hair' || k === 'cloth') return k;
  const n = mat.name.toLowerCase();
  for (const p of ['skin', 'eyes', 'lashes', 'hair', 'cloth'] as const) if (n.endsWith('_' + p) || n === p) return p;
  return 'other';
}

type Std = THREE.MeshStandardMaterial & Partial<THREE.MeshPhysicalMaterial>;

/** Shape a pack's source material in place (once per pack; instances clone it). */
export function applyRecipe(mat: THREE.Material, part: KidPart) {
  const m = mat as Std;
  if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;
  const x = packLook(m);
  switch (part) {
    case 'skin': {
      const r = RECIPE.skin, s = x?.sss;
      m.envMapIntensity = x?.envMapIntensity ?? r.envMapIntensity;
      if (!x) {
        m.roughness = Math.min(1, m.roughness * r.roughnessMul);
        if (m.normalMap) m.normalScale.setScalar(r.normalScale);
      }
      const col = (s?.scatterColor?.length === 3 ? s.scatterColor : r.sssColor) as [number, number, number];
      const u = sssUniforms(s?.wrap ?? r.sssWrap, col, s?.scatterStrength ?? 1, s?.normalBlend ?? (x ? 0 : r.sssNormalBlend));
      addPatch(m, 'kid-sss', sh => skinPatch(sh, u));
      break;
    }
    case 'eyes': {
      if (x) { if (x.envMapIntensity !== undefined) m.envMapIntensity = x.envMapIntensity; break; } // the pack's clearcoat cornea
      const r = RECIPE.eyes;
      m.roughness = r.roughness; m.envMapIntensity = r.envMapIntensity;
      if (m.specularIntensity !== undefined) m.specularIntensity = r.specularIntensity;
      break;
    }
    case 'lashes':
      m.side = THREE.DoubleSide;
      if (x) {
        // the pack's way: blended cards that write no depth (soft lash and brow edges; they sit in front of the
        // opaque face, so the only sorting is against other kids' transparent bits), or alpha-to-coverage if it asks
        if (x.alphaToCoverage) m.alphaToCoverage = true;
        if (x.envMapIntensity !== undefined) m.envMapIntensity = x.envMapIntensity;
        break;
      }
      // no recipe in the pack: alpha-tested, with MSAA alpha-to-coverage for the soft edge
      m.alphaTest = RECIPE.lashes.alphaTest; m.transparent = false; m.depthWrite = true;
      m.alphaToCoverage = true;
      m.envMapIntensity = RECIPE.lashes.envMapIntensity;
      break;
    case 'hair': {
      const r = RECIPE.hair;
      // alpha-tested and depth-writing: no sorting against itself, crisp cards at every distance
      m.alphaTest = x && m.alphaTest > 0 ? m.alphaTest : r.alphaTest; m.transparent = false; m.depthWrite = true; m.side = THREE.DoubleSide;
      m.alphaToCoverage = x ? !!x.alphaToCoverage : false;
      m.envMapIntensity = x?.envMapIntensity ?? r.envMapIntensity;
      if (!x) m.roughness = Math.max(m.roughness, r.roughnessMin);
      break;
    }
    case 'cloth':
      if (x) { if (x.envMapIntensity !== undefined) m.envMapIntensity = x.envMapIntensity; break; } // sheen and ORM from the pack
      m.envMapIntensity = RECIPE.cloth.envMapIntensity;
      m.roughness = Math.max(m.roughness, RECIPE.cloth.roughnessMin);
      break;
  }
}

// ---- skin: wrapped diffuse with a red terminator (cheap subsurface) ----
// Direct lights only (the environment light is already soft). The diffuse term uses a normal blended from the
// normal-mapped one toward the smooth vertex normal (light bleeds over pores), and the part of the wrapped
// falloff beyond plain Lambert is tinted red:
//   E_diffuse = light * (lambert + scatterColor * max(wrap - lambert, 0))
interface SssUniforms { kidSssWrap: { value: number }; kidSssColor: { value: THREE.Vector3 }; kidSssBlend: { value: number } }
const SSS_ALL = new Set<SssUniforms>();
function sssUniforms(wrap: number, color: [number, number, number], strength: number, blend: number): SssUniforms {
  const u = { kidSssWrap: { value: wrap }, kidSssColor: { value: new THREE.Vector3(...color).multiplyScalar(strength) }, kidSssBlend: { value: blend } };
  SSS_ALL.add(u);
  return u;
}
let sssChunk: string | null = null;
function skinChunk(): string {
  if (sssChunk !== null) return sssChunk;
  let c = THREE.ShaderChunk.lights_physical_pars_fragment;
  const b = 'reflectedLight.directDiffuse += irradiance * diffuseBRDF * ( 1.0 - F );';
  if (c.split(b).length === 2) {
    c = c.replace(b, [
      '{',
      '  vec3 kidN = normalize( mix( geometryNormal, kidVN, kidSssBlend ) );',
      '  float kidNL = dot( kidN, directLight.direction );',
      '  float kidLam = saturate( kidNL );',
      '  float kidWrap = saturate( ( kidNL + kidSssWrap ) / ( 1.0 + kidSssWrap ) );',
      '  vec3 kidE = ( vec3( kidLam ) + kidSssColor * max( kidWrap - kidLam, 0.0 ) ) * directLight.color;',
      '  #ifdef USE_SHEEN',
      '    kidE *= sheenEnergyComp;',
      '  #endif',
      '  reflectedLight.directDiffuse += kidE * diffuseBRDF * ( 1.0 - F );',
      '}',
    ].join('\n'));
  } else c = ''; // three moved the lighting code: plain skin rather than a broken shader
  return (sssChunk = c);
}
function skinPatch(shader: THREE.WebGLProgramParametersWithUniforms, u: SssUniforms) {
  const c = skinChunk();
  if (!c) return;
  Object.assign(shader.uniforms, u);
  shader.fragmentShader = inject(shader.fragmentShader, '#include <common>', 'uniform float kidSssWrap;\nuniform vec3 kidSssColor;\nuniform float kidSssBlend;\nvec3 kidVN;');
  shader.fragmentShader = inject(shader.fragmentShader, '#include <lights_physical_pars_fragment>', c, 'replace');
  shader.fragmentShader = inject(shader.fragmentShader, '#include <normal_fragment_begin>', 'kidVN = normal;');
}
/** Live retune hook (dev console): kids.sss(0.5, [0.55, 0.2, 0.12], 0.55) */
export function setSss(wrap: number, color?: [number, number, number], blend?: number) {
  for (const u of SSS_ALL) {
    u.kidSssWrap.value = wrap; if (color) u.kidSssColor.value.set(...color);
    if (blend !== undefined) u.kidSssBlend.value = blend;
  }
}

// ---- gunk: a glossy green coat poured from the top of the head, with runs down the body ----
// The mask lives in bind-pose space (the mesh before skinning), so the coat sticks to the body through
// every pose: a head covered while standing stays covered lying down.
export interface GunkUniforms { kidGunk: { value: number }; kidGunkTop: { value: number }; kidGunkCol: { value: THREE.Color } }
export function gunkUniforms(top: number): GunkUniforms {
  return { kidGunk: { value: 0 }, kidGunkTop: { value: top }, kidGunkCol: { value: new THREE.Color(RECIPE.gunk.color) } };
}
export function addGunk<M extends THREE.Material>(mat: M, u: GunkUniforms): M {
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
  return mat;
}
