// Shader-patch composer: several independent onBeforeCompile patches on one material.
//
// three.js gives a material one onBeforeCompile hook and one customProgramCacheKey. Assigning them directly
// means the second system to patch a material silently replaces the first. addPatch keeps an ordered list of
// named patches per material, runs them in order from a single onBeforeCompile, and reports a cache key that
// names every patch ('cutout', 'cutout|wet'), so three compiles one program per combination.
//
//   addPatch(mat, 'wet', sh => {
//     sh.uniforms.uWet = wetUniform;
//     sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'uniform float uWet;');
//   });
//
// The key is a promise about the code. three shares one compiled program between all materials whose cache
// keys (and other parameters) match, and runs onBeforeCompile's source edits only for the first of them; the
// uniforms each material's patch assigns are still its own. So two patches that write different shader text
// need different keys: put build-time variants into the key ('dither:4') and keep run-time values in uniforms.
// Don't assign onBeforeCompile directly on a patched material; if something does, the next addPatch keeps
// that function and runs it first.
import * as THREE from 'three';

declare const DEV: boolean;

export type ShaderPatch = (shader: THREE.WebGLProgramParametersWithUniforms, renderer: THREE.WebGLRenderer) => void;

interface PatchState {
  keys: string[];
  fns: Map<string, ShaderPatch>;
  /** a hook that was on the material before addPatch took over (own property); runs before the patches */
  base: ShaderPatch | null;
  /** that hook's part of the cache key: the material's own customProgramCacheKey, else the hook's text (three's default) */
  baseKey: (() => string) | null;
  dispatch: ShaderPatch;
  key: () => string;
  /** what to put back when the last patch is removed */
  restore: { hook?: ShaderPatch; key?: () => string; hadHook: boolean; hadKey: boolean };
}

const STATE = new WeakMap<THREE.Material, PatchState>();
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const devWarn = (msg: string) => { if (typeof DEV !== 'undefined' && DEV) console.warn(msg); };

/** Take the material's current own hook/key as the base layer. */
function adoptBase(mat: THREE.Material, st: PatchState) {
  const m = mat as any;
  const hook = own(m, 'onBeforeCompile') && typeof m.onBeforeCompile === 'function' && m.onBeforeCompile !== st.dispatch ? m.onBeforeCompile as ShaderPatch : null;
  const key = own(m, 'customProgramCacheKey') && typeof m.customProgramCacheKey === 'function' && m.customProgramCacheKey !== st.key ? m.customProgramCacheKey as () => string : null;
  st.base = hook;
  if (key) st.baseKey = () => String(key.call(mat));
  else if (hook) { const text = hook.toString(); st.baseKey = () => text; }
  else st.baseKey = null;
}

function install(mat: THREE.Material): PatchState {
  const m = mat as any;
  let st = STATE.get(mat);
  if (!st) {
    const s = {
      keys: [], fns: new Map(), base: null, baseKey: null,
      restore: { hook: m.onBeforeCompile, key: m.customProgramCacheKey, hadHook: own(m, 'onBeforeCompile'), hadKey: own(m, 'customProgramCacheKey') },
    } as unknown as PatchState;
    s.dispatch = (shader, renderer) => {
      if (s.base) s.base.call(mat, shader, renderer);
      for (const k of s.keys) s.fns.get(k)!.call(mat, shader, renderer);
    };
    s.key = () => (s.baseKey ? [s.baseKey(), ...s.keys] : s.keys).join('|');
    adoptBase(mat, s);
    STATE.set(mat, s);
    st = s;
  } else if (m.onBeforeCompile !== st.dispatch || m.customProgramCacheKey !== st.key) {
    // someone assigned the hook directly since: keep what they put there as the new base layer
    devWarn('[patch] onBeforeCompile was replaced outside addPatch; keeping it as the first layer');
    adoptBase(mat, st);
  }
  m.onBeforeCompile = st.dispatch;
  m.customProgramCacheKey = st.key;
  return st;
}

/**
 * Add a named shader patch to a material, or replace the patch with that key in place.
 * Patches run in the order they were first added, after any hook the material already had.
 * Works before or after the material's first compile (it flags the material for a rebuild).
 * Returns the material: `const m = addPatch(new THREE.MeshStandardMaterial(...), 'k', fn)`.
 */
export function addPatch<M extends THREE.Material>(material: M, key: string, fn: ShaderPatch): M {
  if (!key || key.includes('|')) throw new Error(`addPatch: bad key "${key}" (non-empty, no "|")`);
  const st = install(material);
  if (!st.fns.has(key)) st.keys.push(key);
  st.fns.set(key, fn);
  material.needsUpdate = true;
  return material;
}

/** Remove a patch. When none are left the material gets back the hook and key it had before. Returns whether it was there. */
export function removePatch(material: THREE.Material, key: string): boolean {
  const st = STATE.get(material);
  if (!st || !st.fns.has(key)) return false;
  st.fns.delete(key);
  st.keys.splice(st.keys.indexOf(key), 1);
  if (!st.keys.length) {
    const m = material as any;
    if (st.base) m.onBeforeCompile = st.base;
    else if (st.restore.hadHook) m.onBeforeCompile = st.restore.hook;
    else delete m.onBeforeCompile;
    if (st.restore.hadKey) m.customProgramCacheKey = st.restore.key;
    else delete m.customProgramCacheKey;
    STATE.delete(material);
  }
  material.needsUpdate = true;
  return true;
}

export function hasPatch(material: THREE.Material, key: string): boolean {
  return !!STATE.get(material)?.fns.has(key);
}

/** The keys of a material's patches, in the order they run. */
export function patchKeys(material: THREE.Material): readonly string[] {
  return STATE.get(material)?.keys.slice() ?? [];
}

/** Put `from`'s patches on `to` (Material.clone() and copy() leave onBeforeCompile behind). Returns `to`. */
export function copyPatches<M extends THREE.Material>(from: THREE.Material, to: M): M {
  const st = STATE.get(from);
  if (st) for (const k of st.keys) addPatch(to, k, st.fns.get(k)!);
  return to;
}

/**
 * Insert GLSL at an anchor such as '#include <common>' (its first occurrence).
 * 'after' (default) gives `anchor\ncode`, 'before' gives `code\nanchor`, 'replace' gives `code`.
 * No `$` substitution happens, unlike String.replace. A missing anchor leaves the source alone and warns
 * in dev builds: three renames chunks between releases, and a patch that silently does nothing is the symptom.
 */
export function inject(src: string, anchor: string, code: string, where: 'after' | 'before' | 'replace' = 'after'): string {
  const i = src.indexOf(anchor);
  if (i < 0) { devWarn(`[patch] anchor not found: ${anchor}`); return src; }
  const out = where === 'after' ? anchor + '\n' + code : where === 'before' ? code + '\n' + anchor : code;
  return src.slice(0, i) + out + src.slice(i + anchor.length);
}
