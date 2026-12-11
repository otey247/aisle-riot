// Unit checks for src/client/gfx/patch.ts (no GPU needed).
//   npx esbuild tools/selftest-patch.ts --bundle --platform=node --outfile=out/selftest-patch.cjs --log-level=error && node out/selftest-patch.cjs
import * as THREE from 'three';
import { addPatch, removePatch, hasPatch, patchKeys, copyPatches, inject } from '../src/client/gfx/patch';

let fails = 0;
const ok = (cond: unknown, what: string) => { if (!cond) { fails++; console.log('FAIL', what); } else console.log('ok  ', what); };
const shader = () => ({ uniforms: {}, vertexShader: 'v', fragmentShader: '#include <common>\nvoid main(){}' }) as unknown as THREE.WebGLProgramParametersWithUniforms;
const run = (m: THREE.Material) => { const sh = shader(); m.onBeforeCompile(sh, null as unknown as THREE.WebGLRenderer); return sh; };
const defaultKey = new THREE.MeshBasicMaterial().customProgramCacheKey();

// single patch: key is exactly the patch key (keeps program cache keys of single-patch materials unchanged)
const m = new THREE.MeshStandardMaterial();
const v0 = m.version;
const log: string[] = [];
addPatch(m, 'a', () => log.push('a'));
ok(m.customProgramCacheKey() === 'a', 'single patch key is the bare key');
ok(m.version > v0, 'addPatch flags needsUpdate');
run(m); ok(log.join() === 'a', 'single patch runs');

// composition, order, replace in place
addPatch(m, 'b', () => log.push('b'));
ok(m.customProgramCacheKey() === 'a|b', 'two patches merge keys in order');
log.length = 0; run(m); ok(log.join() === 'a,b', 'patches run in insertion order');
addPatch(m, 'a', () => log.push('a2'));
log.length = 0; run(m); ok(log.join() === 'a2,b' && m.customProgramCacheKey() === 'a|b', 'same key replaces in place');
ok(hasPatch(m, 'b') && !hasPatch(m, 'z') && patchKeys(m).join() === 'a,b', 'hasPatch / patchKeys');

// removal restores three's defaults
ok(removePatch(m, 'a') && m.customProgramCacheKey() === 'b', 'remove one');
ok(!removePatch(m, 'a'), 'remove missing returns false');
removePatch(m, 'b');
ok(!Object.prototype.hasOwnProperty.call(m, 'onBeforeCompile') && !Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey'), 'last remove deletes own hook and key');
ok(m.customProgramCacheKey() === defaultKey, 'default cache key is back');

// an existing hook becomes the first layer, and its default key (function text) stays in the key
const m2 = new THREE.MeshLambertMaterial();
const f0 = (sh: THREE.WebGLProgramParametersWithUniforms) => { (sh.uniforms as any).f0 = true; log.push('f0'); };
m2.onBeforeCompile = f0;
addPatch(m2, 'x', () => log.push('x'));
log.length = 0; run(m2);
ok(log.join() === 'f0,x', 'pre-existing hook runs first');
ok(m2.customProgramCacheKey() === f0.toString() + '|x', 'pre-existing hook text is part of the key');
removePatch(m2, 'x');
ok(m2.onBeforeCompile === f0, 'pre-existing hook restored');

// an existing own customProgramCacheKey is kept in the key
const m3 = new THREE.MeshLambertMaterial();
m3.onBeforeCompile = () => log.push('h');
m3.customProgramCacheKey = () => 'legacy';
addPatch(m3, 'p', () => log.push('p'));
ok(m3.customProgramCacheKey() === 'legacy|p', 'own cache key kept as the base key');

// direct assignment after patching is adopted on the next addPatch
const m4 = new THREE.MeshLambertMaterial();
addPatch(m4, 'p', () => log.push('p'));
const g = () => log.push('g');
m4.onBeforeCompile = g;
addPatch(m4, 'q', () => log.push('q'));
log.length = 0; run(m4);
ok(log.join() === 'g,p,q', 'directly assigned hook adopted as first layer');
ok(m4.customProgramCacheKey() === g.toString() + '|p|q', 'adopted hook in key');

// clone loses patches; copyPatches brings them over
const m5 = new THREE.MeshStandardMaterial();
addPatch(m5, 'c1', () => log.push('c1')); addPatch(m5, 'c2', () => log.push('c2'));
const cl = m5.clone();
ok(cl.customProgramCacheKey() === defaultKey, 'clone has no patches (three behaviour)');
copyPatches(m5, cl);
log.length = 0; run(cl);
ok(log.join() === 'c1,c2' && cl.customProgramCacheKey() === 'c1|c2', 'copyPatches');

// key validation
let threw = false; try { addPatch(m5, 'a|b', () => {}); } catch { threw = true; }
ok(threw, 'keys with | are rejected');

// inject
const src = 'A\n#include <common>\nB\n#include <common>\n';
ok(inject(src, '#include <common>', 'X') === 'A\n#include <common>\nX\nB\n#include <common>\n', 'inject after, first occurrence only');
ok(inject(src, '#include <common>', 'X', 'before') === 'A\nX\n#include <common>\nB\n#include <common>\n', 'inject before');
ok(inject(src, '#include <common>', 'X', 'replace') === 'A\nX\nB\n#include <common>\n', 'inject replace');
ok(inject('a$b', 'a', '$&$1') === 'a\n$&$1$b', 'inject does no $ substitution');
ok(inject(src, '#include <nope>', 'X') === src, 'missing anchor leaves source unchanged');

// a realistic stack: two patches editing the same chunk compose
const m6 = new THREE.MeshStandardMaterial();
addPatch(m6, 'u1', sh => { sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'uniform float u1;'); });
addPatch(m6, 'u2', sh => { sh.fragmentShader = inject(sh.fragmentShader, '#include <common>', 'uniform float u2;'); });
const out = run(m6).fragmentShader;
ok(out === '#include <common>\nuniform float u2;\nuniform float u1;\nvoid main(){}', 'two patches on one chunk both land');

console.log(fails ? `${fails} FAILED` : 'all patch checks passed');
process.exit(fails ? 1 : 0);
