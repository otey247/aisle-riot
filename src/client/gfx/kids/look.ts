// Runtime materials for the skinned kids: one recipe per part (skin, eyes, lashes, mouth, hair, cloth), the cheap
// subsurface approximation on skin, the eye catchlight, the strand shading on hair, per-fabric cloth finishes, the
// locker's jersey recolour and the show's gunk coat on every skinned material.
//
// This file is the game's port of the art track's look-dev runtime (J:/aisle-riot-work/ship/characters/scripts):
//   anim_test/kidmat.js       prepareKid: skin SSS, eye catchlight, lash / hair / mouth set-up      -> applyRecipe
//   items/hair/hair_rt.js     hair is plain PBR now: the final cast bakes its colour response into the pack (scene
//                             extras hair.look). hairPatch / hairTangents (colour floor and lift, Kajiya-Kay strands)
//                             stay for a pack without a baked look
//   anim_test/costume_rt.js   applyClothFx: per-fabric clearcoat and sheen lookups                  -> clothFx
// The GLSL is the art modules' text, composed through gfx/patch.ts instead of a bare onBeforeCompile so the gunk
// coat can share the material. Motion from the same modules (skirt chains, tails, propeller) is in dyn.ts, the
// face in kid.ts. When a pack lands that those modules render differently, the port to re-check is here.
//
// The art pipeline writes its runtime recipe into each glTF material (extras.aisleRiot: kind, envMapIntensity,
// sss {wrap, scatterColor, scatterStrength, normalBlend}, alphaToCoverage) next to the physical extensions
// (clearcoat cornea, cloth sheen, hair anisotropy) and the core alpha modes. A material that carries it is rendered
// the way the pack says (the art track's runtime recipe: notes/characters-appeal-report.md section 6, kidmat.js):
// what the extras leave out stays as the glTF loaded it. RECIPE fills in for packs without extras and is the single
// place to retune those by hand.
import * as THREE from 'three';
import { addPatch, inject } from '../patch';
import { KID_MARK } from '../ao';

export type KidPart = 'skin' | 'eyes' | 'lashes' | 'mouth' | 'hair' | 'cloth' | 'other';

export const RECIPE = {
  skin: {
    envMapIntensity: 0.55,   // skin is a poor mirror; the env probe mostly adds sheen on the cheeks and nose
    roughnessMul: 1.0,
    normalScale: 0.55,       // pores read as noise at game distances
    sssWrap: 0.5,            // diffuse wraps this far past the terminator...
    sssColor: [0.55, 0.2, 0.12] as [number, number, number], // ...and the wrapped light is this red (linear)
    sssNormalBlend: 0.55,    // diffuse lighting uses a normal this far from the normal map toward the smooth one
    fill: 0.15,              // camera fill: this much of the skin's own colour, facing the lens...
    fillDeep: 2.8,           // ...times this for the deepest tones (eased back to 1 by mid tones)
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
  catchlight?: { dir?: number[]; intensity?: number; power?: number };
}
const packLook = (m: THREE.Material): PackLook | null => {
  const x = (m.userData as { aisleRiot?: unknown }).aisleRiot;
  return x && typeof x === 'object' ? x as PackLook : null;
};

export function partOf(mat: THREE.Material): KidPart {
  const k = packLook(mat)?.kind;
  if (k === 'skin' || k === 'eyes' || k === 'lashes' || k === 'mouth' || k === 'hair' || k === 'cloth') return k;
  const n = mat.name.toLowerCase();
  for (const p of ['skin', 'eyes', 'lashes', 'mouth', 'hair', 'cloth'] as const) if (n.endsWith('_' + p) || n === p) return p;
  return 'other';
}

type Std = THREE.MeshStandardMaterial & Partial<THREE.MeshPhysicalMaterial>;

/** Shape a pack's source material in place (once per pack; instances clone it). hairShade: the pack's own strand
 *  parameters (scene extras aisleRiot.hair.shade), over HAIR_SHADE. hairBaked: the pack's hair colours are final
 *  (scene extras aisleRiot.hair.look): no colour lift, no strand shading on top. */
export function applyRecipe(mat: THREE.Material, part: KidPart, hairShade?: Partial<HairShade> | null, hairBaked = false) {
  const m = mat as Std;
  if (!(m as THREE.MeshStandardMaterial).isMeshStandardMaterial) return;
  const x = packLook(m);
  // body and clothes mark their pixels in the colour buffer's alpha, and the scene pass keeps most of its screen-space
  // occlusion off them (ao.ts): a crease between two legs, or under a seat, is not drawn as a dark line. Only while
  // the material is opaque: a blended or alpha-to-coverage one needs its alpha for itself
  if (part === 'skin' || part === 'cloth') addPatch(m, 'kid-ao-mark', sh => {
    sh.fragmentShader = inject(sh.fragmentShader, '#include <dithering_fragment>', `#ifdef OPAQUE\n  gl_FragColor.a = ${KID_MARK};\n#endif`);
  });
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
      if (x) {
        // the pack's clearcoat cornea, plus its catchlight: a soft box beside the camera mirrored in the cornea
        if (x.envMapIntensity !== undefined) m.envMapIntensity = x.envMapIntensity;
        if (x.catchlight) eyePatch(m, x.catchlight);
        break;
      }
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
      // one grey sheet x the kid's colour x vertex colour. The final cast bakes the lift into those three (the
      // runtime adding its own would lift twice): plain PBR. An earlier pack that says kind 'hair' without a baked
      // look gets the strand shading; one with a painted hair texture keeps plain PBR.
      else if (x.kind === 'hair' && !hairBaked) hairPatch(m, hairShade ?? null);
      break;
    }
    case 'mouth':
      // teeth, tongue and the mouth bag: as the glTF says, dimmer in the probe if the pack asks
      if (x?.envMapIntensity !== undefined) m.envMapIntensity = x.envMapIntensity;
      break;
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
  // a soft fill from the camera, as a studio show lights its contestants: skin turned to the lens never falls to
  // black under a cap or with the key light behind it. Deep skin tones take more of it (the same light leaves them
  // two stops under a pale face, and their features went unread at 6 m).
  shader.fragmentShader = inject(shader.fragmentShader, '#include <emissivemap_fragment>', [
    '{',
    '  float kidLum = dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) );',
    `  float kidFill = ${RECIPE.skin.fill.toFixed(3)} * mix( ${RECIPE.skin.fillDeep.toFixed(3)}, 1.0, smoothstep( 0.05, 0.3, kidLum ) );`,
    '  totalEmissiveRadiance += diffuseColor.rgb * kidFill * ( 0.3 + 0.7 * max( dot( kidVN, normalize( vViewPosition ) ), 0.0 ) );',
    '}',
  ].join('\n'));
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
    // before the alpha map: after the base colour whichever patch wrote it (hair replaces color_fragment)
    shader.fragmentShader = inject(shader.fragmentShader, '#include <alphamap_fragment>', 'float kidGm = kidGunkMask();\ndiffuseColor.rgb = mix( diffuseColor.rgb, kidGunkCol, kidGm );', 'before');
    shader.fragmentShader = inject(shader.fragmentShader, '#include <roughnessmap_fragment>', `roughnessFactor = mix( roughnessFactor, ${RECIPE.gunk.roughness.toFixed(3)}, kidGm );`);
    shader.fragmentShader = inject(shader.fragmentShader, '#include <metalnessmap_fragment>', 'metalnessFactor *= 1.0 - kidGm;');
    shader.fragmentShader = inject(shader.fragmentShader, '#include <emissivemap_fragment>', `totalEmissiveRadiance += kidGunkCol * ${RECIPE.gunk.emissive.toFixed(3)} * kidGm;`);
  });
  return mat;
}

// ---- eyes: catchlight (kidmat.js patchEyes) ----
// A small, bright reflection of a soft box beside the camera (dir: view space, +z toward the camera; a TV studio's
// key lights sit next to the cameras), a Blinn lobe on the cornea normal added after the lighting. Unshadowed: the
// lid shadow of the scene's key light otherwise leaves the cornea without any highlight.
function eyePatch(mat: THREE.Material, cl: { dir?: number[]; intensity?: number; power?: number }) {
  const d = cl.dir?.length === 3 ? cl.dir : [-0.35, 0.42, 1];
  const uni = {
    kidCatchDir: { value: new THREE.Vector3(d[0], d[1], d[2]).normalize() },
    kidCatchI: { value: cl.intensity ?? 1.4 }, kidCatchPow: { value: cl.power ?? 1400 },
  };
  addPatch(mat, 'kid-catch', sh => {
    Object.assign(sh.uniforms, uni);
    sh.fragmentShader = inject(sh.fragmentShader, 'void main() {', 'uniform vec3 kidCatchDir;\nuniform float kidCatchI;\nuniform float kidCatchPow;', 'before');
    sh.fragmentShader = inject(sh.fragmentShader, '#include <opaque_fragment>', [
      '{',
      '  vec3 kV = normalize( vViewPosition );',
      '  vec3 kH = normalize( kidCatchDir + kV );',
      '  outgoingLight += vec3( kidCatchI * pow( saturate( dot( normalize( normal ), kH ) ), kidCatchPow ) );',
      '}',
    ].join('\n'), 'before');
  });
}

// ---- hair: colour floor and lift, strand highlights (hair_rt.js patchHairMaterial, 'kid-hair-kk-v4') ----
// Every hair material is the shared grey hair sheet x the kid's colour x vertex colour. It gets:
//  - a luminance floor on the colour (near-black hair keeps readable mid-tones), keeping the hue;
//  - for light and dyed colours (blond, pink) a lift: the sheet's shading is mixed toward 1 instead of only
//    multiplied, so lit mid-tones reach about 80 % of the nominal colour instead of a muddy mauve;
//  - a Kajiya-Kay / Scheuermann strand highlight on every direct light: a tinted primary lobe and a whiter, wider,
//    shifted secondary lobe along the strand direction (dP/dv of the sheet), jittered per strand by the sheet's grey.
//    Regions of the sheet without one strand direction (cap, coils, stubble) get a soft isotropic sheen instead.
export interface HairShade {
  floorL: number; lift: number | null;
  spec1: number; exp1: number; shift1: number; spec2: number; exp2: number; shift2: number;
  tint1: number; tint2: number; jitter: number; iso: number; isoExp: number; isoTex: number; wrap: number;
}
export const HAIR_SHADE: HairShade = {
  floorL: 0.032,        // luminance floor of the kid's colour (linear): mid-tone texels reach sRGB 38
  lift: null,           // null = from the colour (dyed 0.5, light natural 0.15, dark 0)
  spec1: 0.12, exp1: 200, shift1: -0.06,    // primary lobe (tinted toward the hair colour), about 8 degrees wide
  spec2: 0.06, exp2: 40, shift2: 0.12,      // secondary lobe (whiter, wider, shifted, sparkly)
  tint1: 0.6, tint2: 0.3,                   // lobe colour = mix(white, hair colour, tint)
  jitter: 0.45,         // per-strand shift jitter from the sheet grey
  iso: 0.05, isoExp: 12, // isotropic sheen where the sheet has no strand direction
  isoTex: 0.0,          // 0..1: the isotropic sheen follows the sheet grey (curls: on the coils, none in the gaps)
  wrap: 0.35,           // soft terminator of the highlight term
};
// shared hair sheet regions in glTF UV: which ones have a strand direction
const HAIR_ANISO = `
  float hairRegionAniso( vec2 uv ) {
    float right = step( 0.5, uv.x );
    float cards = right * step( uv.y, 0.5 );                                   // cards 0-7
    float comb = right * step( 0.5, uv.y ) * step( uv.y, 0.75 );               // combed
    float line = right * step( uv.x, 0.75 ) * step( 0.75, uv.y );              // fuzz.hairline
    return max( max( cards, comb ), 0.85 * line );                             // cap_short, curls, fuzz.buzz: 0
  }`;
const luma = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
/** Default lift from the colour: dyed hues (outside the natural 10-58 degree band, saturated) 0.5; light natural 0.15. */
export function hairLift(color: THREE.Color): number {
  const hsl = { h: 0, s: 0, l: 0 };
  color.clone().convertLinearToSRGB().getHSL(hsl);
  const hue = hsl.h * 360, L = luma(color);
  const natural = hue >= 10 && hue <= 58;
  if (!natural && hsl.s > 0.3 && L > 0.08) return 0.5;
  if (L > 0.3) return 0.15;
  return 0.0;
}
const HAIR_KK_ANCHOR = 'reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;';
function hairPatch(mat: Std, shade: Partial<HairShade> | null) {
  const S = { ...HAIR_SHADE, ...(shade ?? {}) };
  const base = mat.color.clone();
  const L = luma(base);
  const floorScale = L > 1e-5 ? Math.max(1, S.floorL / L) : 1;
  const col = base.clone().multiplyScalar(floorScale);
  mat.color.copy(col);
  const lift = S.lift == null ? hairLift(base) : S.lift;
  const peak = 1 / Math.max(1e-4, Math.max(col.r, col.g, col.b));
  const tint1 = new THREE.Color(1, 1, 1).lerp(col.clone().multiplyScalar(peak), S.tint1);
  const tint2 = new THREE.Color(1, 1, 1).lerp(col.clone().multiplyScalar(peak), S.tint2);
  // dark hair absorbs what enters the fibre, so its secondary lobe is weak; the primary stays narrow and a little
  // lower on dark hair (a broad white primary over a near-black base reads as grey hair)
  const tr = Math.min(1, Math.max(0.15, Math.sqrt(L / 0.2)));
  const uni = {
    hairSpec: { value: new THREE.Vector4(S.spec1 * (0.55 + 0.45 * tr), S.spec2 * tr, S.exp1, S.exp2) },
    hairShape: { value: new THREE.Vector4(S.shift1, S.shift2, S.iso, S.isoExp) },
    hairTint1: { value: new THREE.Vector3(tint1.r, tint1.g, tint1.b) },
    hairTint2: { value: new THREE.Vector3(tint2.r, tint2.g, tint2.b) },
    hairMix: { value: new THREE.Vector3(lift, S.jitter, S.wrap) },
    hairIsoTex: { value: S.isoTex },
  };
  // (no KID_HAIR define round the strand block, as the viewer has: Material.clone() drops a material's defines, and
  // every kid draws with clones; the patch itself is only ever on hair)
  mat.userData.kidHair = { base, floorScale, lift, tr };
  addPatch(mat, 'kid-hair', sh => {
    const pars = THREE.ShaderChunk.lights_physical_pars_fragment;
    if (!pars.includes(HAIR_KK_ANCHOR)) return; // three moved the lighting code: plain hair rather than a broken shader
    Object.assign(sh.uniforms, uni);
    const decl = 'uniform vec4 hairSpec;\nuniform vec4 hairShape;\nuniform vec3 hairTint1;\nuniform vec3 hairTint2;\nuniform vec3 hairMix;\nuniform float hairIsoTex;\n' +
      `vec3 hairT = vec3( 0.0, 1.0, 0.0 );\nfloat hairAniso = 0.0;\nfloat hairJit = 0.0;\nfloat hairMask2 = 1.0;\nfloat hairIsoM = 1.0;\n${HAIR_ANISO}\n`;
    const kk = `${HAIR_KK_ANCHOR}
      {
        vec3 hH = normalize( directLight.direction + geometryViewDir );
        float hNL = dot( geometryNormal, directLight.direction );
        float hW = saturate( ( hNL + hairMix.z ) / ( 1.0 + hairMix.z ) );
        vec3 hT = hairT - geometryNormal * dot( hairT, geometryNormal );
        hT = hT / max( length( hT ), 1e-4 );
        vec3 t1 = normalize( hT + ( hairShape.x + hairJit ) * geometryNormal );
        vec3 t2 = normalize( hT + ( hairShape.y + hairJit ) * geometryNormal );
        float d1 = dot( t1, hH ), d2 = dot( t2, hH );
        float s1 = pow( max( 0.0, 1.0 - d1 * d1 ), 0.5 * hairSpec.z ) * ( 0.55 + 0.45 * hairMask2 );
        float s2 = pow( max( 0.0, 1.0 - d2 * d2 ), 0.5 * hairSpec.w ) * hairMask2;
        float si = pow( saturate( dot( geometryNormal, hH ) ), hairShape.w );
        vec3 kk = hairTint1 * ( hairSpec.x * s1 ) + hairTint2 * ( hairSpec.y * s2 );
        reflectedLight.directSpecular += directLight.color * hW * ( hairAniso * kk + ( 1.0 - hairAniso ) * hairTint1 * ( hairShape.z * si * hairIsoM ) );
      }`;
    let fs = sh.fragmentShader;
    fs = inject(fs, '#include <lights_physical_pars_fragment>', decl + pars.replace(HAIR_KK_ANCHOR, () => kk), 'replace');
    // base colour: grey sheet x vertex colour, lifted toward 1 for light / dyed colours, alpha from both
    fs = inject(fs, '#include <map_fragment>', `
      #ifdef USE_MAP
        vec4 sampledDiffuseColor = texture2D( map, vMapUv );
        float hairG = sampledDiffuseColor.r;
        diffuseColor.a *= sampledDiffuseColor.a;
      #else
        float hairG = 0.75;
      #endif`, 'replace');
    fs = inject(fs, '#include <color_fragment>', `
      vec3 hairS = vec3( hairG );
      #if defined( USE_COLOR_ALPHA )
        hairS *= vColor.rgb; diffuseColor.a *= vColor.a;
      #elif defined( USE_COLOR )
        hairS *= vColor;
      #endif
      diffuseColor.rgb *= mix( hairS, vec3( 1.0 ), hairMix.x );
      hairJit = ( hairG - 0.78 ) * hairMix.y;
      hairMask2 = smoothstep( 0.62, 0.92, hairG );
      hairIsoM = mix( 1.0, smoothstep( 0.3, 0.95, hairG ), hairIsoTex );`, 'replace');
    // strand direction (view space): dP/dv of the sheet, toward the tips (sheet +v = glTF -v)
    fs = inject(fs, '#include <normal_fragment_maps>', `
      #if defined( USE_TANGENT ) && defined( USE_MAP )
      {
        // smooth per-vertex strand direction (hairTangents: welded dP/dv), not per-triangle UV derivatives
        vec3 hB = vBitangent;
        float hl = length( hB );
        hairT = hl > 1e-6 ? - hB / hl : vec3( 0.0, 1.0, 0.0 );
        hairAniso = hl > 1e-6 ? hairRegionAniso( vMapUv ) : 0.0;
      }
      #elif defined( USE_MAP )
      {
        vec3 hq0 = dFdx( - vViewPosition ), hq1 = dFdy( - vViewPosition );
        vec2 hs0 = dFdx( vMapUv ), hs1 = dFdy( vMapUv );
        vec3 hq1p = cross( hq1, nonPerturbedNormal ), hq0p = cross( nonPerturbedNormal, hq0 );
        vec3 hB = hq1p * hs0.y + hq0p * hs1.y;
        float hl = length( hB );
        hairT = hl > 1e-12 ? - hB / hl : vec3( 0.0, 1.0, 0.0 );
        hairAniso = hl > 1e-12 ? hairRegionAniso( vMapUv ) : 0.0;
      }
      #endif`);
    sh.fragmentShader = fs;
  });
}

/** Smooth strand tangents for a hair geometry (hair_rt.js hairTangents): per-face dP/du and dP/dv (normalised, area
 *  weighted) summed over every face that shares a position (welded across the hair sheet's UV seams, which are not
 *  direction changes), made orthogonal to the vertex normal; w = handedness, so three's vBitangent is dP/dv. Without
 *  it the strand highlight follows per-triangle UV derivatives and large cap triangles read as facets. Call once per
 *  source geometry whose hair material has a normal map (clones share the geometry). */
export function hairTangents(geo: THREE.BufferGeometry): boolean {
  const P = geo.attributes.position, N = geo.attributes.normal, U = geo.attributes.uv;
  if (!P || !N || !U || geo.attributes.tangent) return false;
  const n = P.count, idx = geo.index ? geo.index.array : null;
  const nt = idx ? idx.length / 3 : n / 3;
  const key = new Int32Array(n), map = new Map<string, number>();
  let g = 0;
  for (let i = 0; i < n; i++) {
    const k = Math.round(P.getX(i) * 2e4) + ',' + Math.round(P.getY(i) * 2e4) + ',' + Math.round(P.getZ(i) * 2e4);
    let v = map.get(k);
    if (v === undefined) { v = g++; map.set(k, v); }
    key[i] = v;
  }
  const T = new Float64Array(g * 3), B = new Float64Array(g * 3);
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), cr = new THREE.Vector3();
  for (let f = 0; f < nt; f++) {
    const a = idx ? idx[3 * f] : 3 * f, c = idx ? idx[3 * f + 1] : 3 * f + 1, d = idx ? idx[3 * f + 2] : 3 * f + 2;
    p0.fromBufferAttribute(P, a); p1.fromBufferAttribute(P, c); p2.fromBufferAttribute(P, d);
    e1.subVectors(p1, p0); e2.subVectors(p2, p0);
    const du1 = U.getX(c) - U.getX(a), dv1 = U.getY(c) - U.getY(a);
    const du2 = U.getX(d) - U.getX(a), dv2 = U.getY(d) - U.getY(a);
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-14) continue;
    const r = 1 / det;
    t.copy(e1).multiplyScalar(dv2).addScaledVector(e2, -dv1).multiplyScalar(r);
    b.copy(e2).multiplyScalar(du1).addScaledVector(e1, -du2).multiplyScalar(r);
    const area = cr.crossVectors(e1, e2).length();
    if (t.lengthSq() < 1e-20 || b.lengthSq() < 1e-20) continue;
    t.normalize().multiplyScalar(area); b.normalize().multiplyScalar(area);
    for (const v of [a, c, d]) {
      const k = key[v] * 3;
      T[k] += t.x; T[k + 1] += t.y; T[k + 2] += t.z;
      B[k] += b.x; B[k + 1] += b.y; B[k + 2] += b.z;
    }
  }
  const out = new Float32Array(n * 4), nn = new THREE.Vector3(), tt = new THREE.Vector3(), bb = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const k = key[i] * 3;
    nn.fromBufferAttribute(N, i);
    tt.set(T[k], T[k + 1], T[k + 2]); bb.set(B[k], B[k + 1], B[k + 2]);
    tt.addScaledVector(nn, -nn.dot(tt));
    if (tt.lengthSq() < 1e-16) { // fall back to a vector orthogonal to the normal
      tt.set(1, 0, 0).addScaledVector(nn, -nn.x);
      if (tt.lengthSq() < 1e-8) tt.set(0, 1, 0).addScaledVector(nn, -nn.y);
    }
    tt.normalize();
    const w = cr.crossVectors(nn, tt).dot(bb) < 0 ? -1 : 1;
    out[4 * i] = tt.x; out[4 * i + 1] = tt.y; out[4 * i + 2] = tt.z; out[4 * i + 3] = w;
  }
  geo.setAttribute('tangent', new THREE.BufferAttribute(out, 4));
  return true;
}

// ---- cloth: per-fabric clearcoat and sheen (costume_rt.js applyClothFx) ----
// A kid has one cloth material; the shared recipe is one sheen and no clearcoat for every fabric. A pack may list
// finishes per fabric slot (scene extras aisleRiot.cloth_fx = { name: { rect: [u0, v0, u1, v1] on UV1 (the shared
// fabric atlas, v up), clearcoat, clearcoat_roughness, sheen: [r, g, b] linear, sheen_roughness } }). The slots sit on
// a 1/8 grid, so two 8 x 8 nearest-filtered lookups on UV1 carry them: A (r clearcoat, g clearcoat roughness,
// a sheen roughness) and C (rgb sheen colour); the material's own scalars go to 1 (the maps multiply them).
export interface ClothFx { rect: number[]; clearcoat?: number; clearcoat_roughness?: number; sheen?: number[]; sheen_roughness?: number }
export function clothFx(root: THREE.Object3D, fx: Record<string, ClothFx> | null | undefined): THREE.Texture[] {
  if (!fx || !Object.keys(fx).length) return [];
  const mats = new Set<THREE.MeshPhysicalMaterial>();
  root.traverse(o => {
    const m = o as THREE.Mesh, mat = m.material as THREE.MeshPhysicalMaterial;
    if (m.isMesh && mat && !Array.isArray(mat) && mat.isMeshPhysicalMaterial && partOf(mat) === 'cloth' && m.geometry.attributes.uv1) mats.add(mat);
  });
  if (!mats.size) return [];
  const A = new Uint8Array(8 * 8 * 4), C = new Uint8Array(8 * 8 * 4);
  const m0 = [...mats][0];
  const s0 = m0.sheenColor ? Math.max(m0.sheenColor.r, m0.sheenColor.g, m0.sheenColor.b) * (m0.sheen ?? 1) : 0.2;
  const r0 = m0.sheenRoughness ?? 0.9;
  for (let i = 0; i < 64; i++) { A.set([0, 255, 0, Math.round(r0 * 255)], i * 4); C.set([Math.round(s0 * 255), Math.round(s0 * 255), Math.round(s0 * 255), 255], i * 4); }
  const b8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (const e of Object.values(fx)) {
    if (!Array.isArray(e.rect) || e.rect.length !== 4) continue;
    const [u0, v0, u1, v1] = e.rect;
    for (let cx = Math.round(u0 * 8); cx < Math.round(u1 * 8); cx++) for (let cy = Math.round(v0 * 8); cy < Math.round(v1 * 8); cy++) {
      if (cx < 0 || cx > 7 || cy < 0 || cy > 7) continue;
      const i = ((7 - cy) * 8 + cx) * 4; // glTF UV: v runs down from the top
      A[i] = b8(e.clearcoat || 0); A[i + 1] = b8(e.clearcoat_roughness ?? 0.3);
      if (e.sheen_roughness != null) A[i + 3] = b8(e.sheen_roughness);
      if (e.sheen) { C[i] = b8(e.sheen[0]); C[i + 1] = b8(e.sheen[1]); C[i + 2] = b8(e.sheen[2]); }
    }
  }
  const tex = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data, 8, 8, THREE.RGBAFormat);
    t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false; t.channel = 1; t.needsUpdate = true;
    return t;
  };
  const tA = tex(A), tC = tex(C);
  const cc = Object.values(fx).some(e => (e.clearcoat || 0) > 0);
  for (const m of mats) {
    if (cc) { m.clearcoat = 1; m.clearcoatMap = tA; m.clearcoatRoughness = 1; m.clearcoatRoughnessMap = tA; }
    m.sheen = 1; m.sheenColor.setRGB(1, 1, 1); m.sheenColorMap = tC; m.sheenRoughness = 1; m.sheenRoughnessMap = tA;
    m.needsUpdate = true;
  }
  return [tA, tC];
}

// ---- the locker's jersey colour ----
// A pack paints its contestant colour into the cloth atlas: the top, and whatever was made to match it (cap, trim,
// laces). An outfit from the locker turns that colour, and only that colour, to its own hue: every texel whose hue
// is near the pack's contestant hue and that has some saturation is rotated, keeping its own saturation and
// lightness, so folds, prints and shading survive. Works on any pack that names its colour (meta contestant_hex).
const tintCache = new Map<string, { tex: THREE.Texture; n: number }>();
function rgb2hsl(r: number, g: number, b: number, out: number[]) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let h = 0, s = 0;
  if (d > 1e-6) {
    s = d / (1 - Math.abs(2 * l - 1) + 1e-9);
    h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  out[0] = h; out[1] = Math.min(1, s); out[2] = l;
}
function hsl2rgb(h: number, s: number, l: number, out: number[]) {
  const c = (1 - Math.abs(2 * l - 1)) * s, hp = (((h % 360) + 360) % 360) / 60, x = c * (1 - Math.abs((hp % 2) - 1)), m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (hp < 1) { r = c; g = x; } else if (hp < 2) { r = x; g = c; } else if (hp < 3) { g = c; b = x; } else if (hp < 4) { g = x; b = c; } else if (hp < 5) { r = x; b = c; } else { r = c; b = x; }
  out[0] = r + m; out[1] = g + m; out[2] = b + m;
}
/** Hue of an sRGB hex colour ('ffce0a'), degrees; null when it has none (grey). */
export function hueOfHex(hex: string | null | undefined): number | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return null;
  const v = parseInt(m[1], 16), o = [0, 0, 0];
  rgb2hsl((v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, o);
  return o[1] > 0.12 ? o[0] : null;
}
/** A copy of a cloth atlas with the pack's contestant hue turned to `to` (degrees). Cached per source image and hue
 *  pair and counted: give each result back with releaseTint. Null when the image cannot be read (no 2D canvas). */
export function tintAtlas(src: THREE.Texture, from: number, to: number): THREE.Texture | null {
  const img = src.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!img || !img.width || typeof document === 'undefined') return null;
  const key = src.source.uuid + ':' + Math.round(from) + '>' + Math.round(to);
  const have = tintCache.get(key);
  if (have) { have.n++; return have.tex; }
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(img, 0, 0);
  let px: ImageData;
  try { px = g.getImageData(0, 0, c.width, c.height); } catch { return null; }
  const d = px.data, hsl = [0, 0, 0], rgb = [0, 0, 0], turn = to - from;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255, gg = d[i + 1] / 255, b = d[i + 2] / 255;
    if (Math.max(r, gg, b) - Math.min(r, gg, b) < 0.07) continue; // greys, whites, blacks: not the jersey
    rgb2hsl(r, gg, b, hsl);
    const dh = Math.abs(((hsl[0] - from + 540) % 360) - 180);
    if (dh > 34) continue;
    // all of it within 20 degrees of the contestant hue, fading out to 34; nothing below a fifth saturation
    const w = Math.min(1, (34 - dh) / 14) * Math.min(1, Math.max(0, (hsl[1] - 0.18) / 0.14));
    if (w <= 0) continue;
    hsl2rgb(hsl[0] + turn, hsl[1], hsl[2], rgb);
    d[i] = Math.round((r + (rgb[0] - r) * w) * 255); d[i + 1] = Math.round((gg + (rgb[1] - gg) * w) * 255); d[i + 2] = Math.round((b + (rgb[2] - b) * w) * 255);
  }
  g.putImageData(px, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.flipY = src.flipY; t.colorSpace = src.colorSpace; t.wrapS = src.wrapS; t.wrapT = src.wrapT; t.channel = src.channel;
  t.magFilter = src.magFilter; t.minFilter = src.minFilter; t.generateMipmaps = src.generateMipmaps; t.anisotropy = src.anisotropy;
  t.offset.copy(src.offset); t.repeat.copy(src.repeat); t.name = src.name + ':tint';
  t.userData.tintKey = key;
  tintCache.set(key, { tex: t, n: 1 });
  return t;
}
export function releaseTint(t: THREE.Texture | null) {
  const key = t?.userData.tintKey as string | undefined, e = key ? tintCache.get(key) : undefined;
  if (!t || !key || !e) return;
  if (--e.n <= 0) { tintCache.delete(key); t.dispose(); }
}
