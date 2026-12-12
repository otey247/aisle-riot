// The look track's own checks, in node (no browser): node tools/lookcheck.cjs
//   - three's shader chunks still have the shape the fixture light and the low tier's tone curve are spliced into
//     (gfx/lighting.ts CHUNKS), and the spliced chunks hold what they should;
//   - the fixture field, as the shaders read it (the texture's own half floats, trilinear), against an independent
//     sum over every fixture: over the floor, over walls 1.2 m up, on every face of the map's solids, and across the
//     old neighbourhood boundaries (where the model used to step);
//   - the same face test for the old neighbourhood model (the one the field replaced), for comparison;
//   - the grade's tone curve (gfx/lighting.ts GRADE_GLSL) is monotonic, and what it does to the deep shadows;
//   - the floor's worked-out fixture reflection (gfx/mirror.ts lampRow) against the sum over every lens;
//   - the horizon map that hides those reflections behind what stands on the floor (gfx/mirror.ts bakeHorizon, read
//     the way the shader reads it) against rays cast at the occluders themselves, and how long the bake takes;
//   - the share of a lamp's lobe the floor lets through down an aisle (lampClear: each direction read on parallel
//     rays, HORIZON_LOOKUP) against the same share from the exact horizon, next to reading the map at the point itself.
// Exits 1 if a check fails.
const path = require('path');
const fs = require('fs');
const root = path.resolve(__dirname, '..');
const esbuild = require(path.join(root, 'node_modules/esbuild'));

// three's chunks as they are before gfx/lighting.ts changes them (this module is evaluated first)
const ORIG = `import * as THREE from 'three'; export const origBegin = THREE.ShaderChunk.lights_fragment_begin;`;
const ENTRY = `
import { origBegin } from 'lookcheck:orig';
import * as THREE from 'three';
import { CHUNKS, installLowToneCurve, setFixtureBars, alcoveBars, fixtureE, fixtureStats, FIELD, LOOK } from './src/client/gfx/lighting';
import { bakeHorizon, HORIZON, HORIZON_LOOKUP, HEADS } from './src/client/gfx/mirror';
import { storeOccluders, storeHeaders, HEADER } from './src/client/gfx/store';
import { studioOccluders } from './src/client/gfx/studio';
import { buildMap } from './src/sim/map';
const map = buildMap();
setFixtureBars(alcoveBars(map.spawns));
const occluders = [...storeOccluders(map), ...studioOccluders()];
module.exports = { origBegin, THREE, CHUNKS, installLowToneCurve, fixtureE, fixtureStats, FIELD, LOOK, map, bars: alcoveBars(map.spawns), bakeHorizon, HORIZON, HORIZON_LOOKUP, occluders, HEADS, heads: storeHeaders(map), HEADER };
`;

(async () => {
  const res = await esbuild.build({
    stdin: { contents: ENTRY, resolveDir: root, loader: 'ts', sourcefile: 'lookcheck-entry.ts' },
    bundle: true, platform: 'node', format: 'cjs', write: false, define: { DEV: 'true' }, logLevel: 'error',
    plugins: [{ name: 'orig', setup(b) {
      b.onResolve({ filter: /^lookcheck:orig$/ }, () => ({ path: 'orig', namespace: 'lookcheck' }));
      b.onLoad({ filter: /.*/, namespace: 'lookcheck' }, () => ({ contents: ORIG, resolveDir: root, loader: 'ts' }));
    } }],
  });
  const out = path.join(root, 'out', 'lookcheck.cjs');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, res.outputFiles[0].text);
  const L = require(out);
  const fails = [];
  const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fails.push(msg); };

  // ---- chunks ----
  const C = L.THREE.ShaderChunk;
  check(L.CHUNKS.fixture, 'fixture light installed in three\'s chunks');
  check(L.installLowToneCurve(1.08) && L.CHUNKS.toneCurve, 'low tier tone curve installed');
  check(C.transmission_pars_fragment.includes('float fixtureE( vec3 P, vec3 N )') && C.transmission_pars_fragment.includes('uniform highp sampler3D tFix;'), 'transmission_pars_fragment carries the field reader');
  const begin = C.lights_fragment_begin;
  check(begin.includes('fixtureKey( directLight,') && begin.includes('directLight.color *= fixK;'), 'lights_fragment_begin: fixture key (rigid) and scaled key (skinned)');
  // three's chunk calls RE_Direct once per kind of light; the fixture branch keeps every call (the directional one
  // for the scaled key) and the #else branch (low's main pass, opted-out materials) is three's chunk unchanged
  const call = 'RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
  const tail = '\n#else\n' + L.origBegin + '\n#endif', fixBranch = begin.slice(0, begin.length - tail.length);
  const calls = [fixBranch, L.origBegin].map(h => h.split(call).length - 1);
  check(begin.endsWith(tail) && calls[0] === calls[1] && calls[0] >= 3, `lights_fragment_begin: three's chunk kept whole in the #else branch, its ${calls[1]} light calls all kept in the fixture branch`);
  check(C.lights_fragment_end.includes('iblIrradiance *= mix( 1.0, m,') && C.lights_fragment_end.includes('if ( uFixS.z > 0.0 )'), 'lights_fragment_end: probe follows the field; shadow occlusion skipped without shadows');
  check(C.tonemapping_pars_fragment.includes('vec3 lookGrade(') && C.tonemapping_pars_fragment.includes('NeutralToneMapping( lookGrade('), 'tonemapping_pars_fragment: CustomToneMapping = grade + Neutral');
  const U = L.THREE.ShaderLib.physical.uniforms, cl = L.THREE.UniformsUtils.clone(U);
  check(['tFix', 'uFix', 'uFixC', 'uFixS', 'uFixO'].every(k => U[k] && cl[k].value === U[k].value), 'fixture uniforms shared, not copied, by every program\'s uniforms');
  // the contestants' floor (markActor): a per-material copy, so a marked material shares the store's programs
  check(U.uFixA && cl.uFixA && cl.uFixA !== U.uFixA && cl.uFixA.value === 0 && begin.includes('float fixA = uFixC.w * uFixA;') && begin.includes('fixK = max( fixK, fixA );'), 'actors\' floor: each material its own uFixA (0 unless marked), skinned meshes always');

  // ---- the field against an independent sum ----
  const st = L.fixtureStats;
  console.log(`bake: ${st.ms.toFixed(1)} ms, floor mean ${st.eh.toExponential(4)}, sides' mean ${st.ev.toExponential(4)} (${(st.ev / st.eh).toFixed(3)} of the floor's)`);
  const W = L.LOOK.fixture, lamps = [], skies = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 12; j++) if (!(i >= 2 && i <= 3 && j >= 5 && j <= 6)) lamps.push([7 + 14 * i, 9.3, 3.5 + 7 * j]);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) if (!(i >= 2 && i <= 3 && j >= 2 && j <= 3)) skies.push([7 + 14 * i, 13, 7 + 14 * j]);
  check(lamps.length === 68 && skies.length === 32 && L.bars.length === 16, `sources: ${lamps.length} high bays, ${skies.length} skylights, the oculus, ${L.bars.length} light bars`);
  function lampsE(px, py, pz, nx, ny, nz, sel) {
    let e = 0;
    for (const [x, y, z] of sel || lamps) {
      const lx = x - px, ly = y - py, lz = z - pz, r2 = lx * lx + ly * ly + lz * lz + 0.5, c = Math.max(ly, 0) / r2;
      e += W.lamp * c * c * Math.max(nx * lx + ny * ly + nz * lz, 0) / Math.sqrt(r2);
    }
    return e;
  }
  function skyE(px, py, pz, nx, ny, nz, sel) {
    let s = 0;
    for (const [x, y, z] of sel || skies) {
      const lx = x - px, ly = y - py, lz = z - pz, r2 = lx * lx + ly * ly + lz * lz + 2;
      s += W.sky * Math.max(ly, 0) * Math.max(nx * lx + ny * ly + nz * lz, 0) / (r2 * r2);
    }
    return s;
  }
  function ocE(px, py, pz, nx, ny, nz) {
    const lx = 42 - px, ly = 13 - py, lz = 42 - pz, r2 = Math.max(lx * lx + ly * ly + lz * lz, 1e-6);
    return W.oculus * Math.max(ly, 0) * Math.max(nx * lx + ny * ly + nz * lz, 0) / (r2 * (r2 + 8.2 * 8.2));
  }
  function barE(px, py, pz, nx, ny, nz) {
    let b = 0;
    for (const B of L.bars) {
      const w = W.bar * L.LOOK.barNits * Math.abs(B.x1 - B.x0) * Math.abs(B.z1 - B.z0) / (L.LOOK.highBayNits * 3.4 * 0.32);
      // integrate along the bar finely (the field uses four points)
      const K = 32, alongX = Math.abs(B.x1 - B.x0) > Math.abs(B.z1 - B.z0);
      for (let k = 0; k < K; k++) {
        const t = (k + 0.5) / K, x = alongX ? B.x0 + (B.x1 - B.x0) * t : (B.x0 + B.x1) / 2, z = alongX ? (B.z0 + B.z1) / 2 : B.z0 + (B.z1 - B.z0) * t;
        const lx = x - px, ly = B.y - py, lz = z - pz, r2 = lx * lx + ly * ly + lz * lz + 0.3;
        b += w / K * Math.max(ly, 0) * Math.max(nx * lx + ny * ly + nz * lz, 0) / (r2 * r2);
      }
    }
    return b;
  }
  const full = (x, y, z, nx, ny, nz) => (lampsE(x, y, z, nx, ny, nz) + skyE(x, y, z, nx, ny, nz) + ocE(x, y, z, nx, ny, nz) + barE(x, y, z, nx, ny, nz)) / st.eh;
  // the field's ambient cube is exact for faces turned along an axis; compare those
  const N5 = { up: [0, 1, 0], px: [1, 0, 0], nx: [-1, 0, 0], pz: [0, 0, 1], nz: [0, 0, -1] };
  function compare(label, pts, floorRel) {
    let worst = 0, at = null, sum = 0, n = 0;
    for (const [x, y, z, nn] of pts) {
      const n3 = N5[nn], f = full(x, y, z, ...n3); if (f < 1e-3) continue;
      const t = L.fixtureE(x, y, z, ...n3), e = (t - f) / Math.max(f, floorRel);
      sum += Math.abs(e); n++; if (Math.abs(e) > Math.abs(worst)) { worst = e; at = [x, y, z, nn]; }
    }
    console.log(`     ${label}: mean |err| ${(100 * sum / n).toFixed(2)}%, worst ${(100 * worst).toFixed(1)}% at ${JSON.stringify(at)} (${n} points)`);
    return { mean: sum / n, worst: Math.abs(worst) };
  }
  const floorPts = [], wallPts = [];
  for (let x = 0.25; x < 84; x += 0.5) for (let z = 0.25; z < 84; z += 0.5) floorPts.push([x, 0, z, 'up']);
  for (let x = 0.5; x < 84; x += 1.5) for (let z = 0.5; z < 84; z += 1.5) for (const nn of ['px', 'nx', 'pz', 'nz']) wallPts.push([x, 1.2, z, nn]);
  // errors relative to the light there, or to a third of the sides' mean where that is less (a face turned almost
  // edge-on to a lamp row: the field's 1 m interpolation rounds the kink where the row's light starts)
  const a = compare('floor, every 0.5 m', floorPts, 0), b = compare('sides 1.2 m up, every 1.5 m', wallPts, st.ev / st.eh / 3);
  check(a.mean < 0.01 && a.worst < 0.05, 'field matches the sum over every fixture on the floor (mean < 1%, worst < 5%)');
  check(b.mean < 0.02 && b.worst < 0.2, 'field matches the sum over every fixture on sides (mean < 2%, worst < 20%)');

  // the map's solids: each side at mid-height (up to 1.2 m) and each top, against every fixture; the old
  // neighbourhood model (2 lamp columns x 4 rows, 2 x 2 skylights, the oculus) on the same faces
  function oldE(px, py, pz, nx, ny, nz) {
    const ci = Math.floor((px - 7) / 14), rj = Math.floor((pz - 3.5) / 7), ls = [];
    for (let a = 0; a < 2; a++) for (let b = -1; b < 3; b++) { const i = ci + a, j = rj + b; if (i < 0 || i > 5 || j < 0 || j > 11 || (i >= 2 && i <= 3 && j >= 5 && j <= 6)) continue; ls.push([7 + 14 * i, 9.3, 3.5 + 7 * j]); }
    const si = Math.floor((px - 7) / 14), sj = Math.floor((pz - 7) / 14), ss = [];
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { const i = si + a, j = sj + b; if (i < 0 || i > 5 || j < 0 || j > 5 || (i >= 2 && i <= 3 && j >= 2 && j <= 3)) continue; ss.push([7 + 14 * i, 13, 7 + 14 * j]); }
    return lampsE(px, py, pz, nx, ny, nz, ls) + skyE(px, py, pz, nx, ny, nz, ss) + ocE(px, py, pz, nx, ny, nz);
  }
  const allNoBars = (x, y, z, nx, ny, nz) => lampsE(x, y, z, nx, ny, nz) + skyE(x, y, z, nx, ny, nz) + ocE(x, y, z, nx, ny, nz);
  const faces = [];
  for (const s of L.map.solids) {
    if (s.x0 < -0.01 || s.y0 < -0.01 || s.x1 > 84.01 || s.y1 > 84.01) continue; // the alcoves' own walls: the old model had no light there at all
    const xm = (s.x0 + s.x1) / 2, zm = (s.y0 + s.y1) / 2, y = (s.base || 0) + Math.min(1.2, (s.top - (s.base || 0)) / 2);
    faces.push([s.x1 + 0.01, y, zm, 'px'], [s.x0 - 0.01, y, zm, 'nx'], [xm, y, s.y1 + 0.01, 'pz'], [xm, y, s.y0 - 0.01, 'nz']);
    if (s.top < 8) faces.push([xm, s.top + 0.01, zm, 'up']);
  }
  const tally = (fn, ref) => { let lo = 0, zero = 0, hi = 0, n = 0; for (const [x, y, z, nn] of faces) { const n3 = N5[nn], r = ref(x, y, z, ...n3); if (r <= 0) continue; const q = fn(x, y, z, ...n3) / r; n++; if (q <= 1e-6) zero++; if (q < 0.7) lo++; if (q > 1.3) hi++; } return { n, lo, zero, hi }; };
  // each as its shader saw it: divided by its own floor mean
  let ho = 0, hn = 0;
  for (let x = 0.5; x < 84; x += 1) for (let z = 0.5; z < 84; z += 1) { if (Math.abs(x - 42) < 14 && Math.abs(z - 42) < 14) continue; ho += oldE(x, 0, z, 0, 1, 0) / st.eh; hn++; }
  const oldMean = ho / hn;
  const told = tally((x, y, z, nx, ny, nz) => oldE(x, y, z, nx, ny, nz) / st.eh / oldMean, (x, y, z, nx, ny, nz) => allNoBars(x, y, z, nx, ny, nz) / st.eh);
  const tnew2 = tally((x, y, z, nx, ny, nz) => L.fixtureE(x, y, z, nx, ny, nz), (x, y, z, nx, ny, nz) => full(x, y, z, nx, ny, nz));
  console.log(`     faces of the map's solids: old model ${told.lo}/${told.n} under 0.7x every fixture's light (${told.zero} at zero), ${told.hi} over 1.3x; field ${tnew2.lo}/${tnew2.n} under, ${tnew2.hi} over`);
  check(tnew2.lo === 0 && tnew2.hi === 0, 'field: no face of a solid under 0.7x or over 1.3x the light of every fixture');

  // steps where the old neighbourhood set changed (x = 7, 21, ...; z = 3.5, 10.5, ...): the change over 2 cm
  // across the line against the change over the 2 cm beside it (a step is many times the local gradient; the old
  // model's ran to 10% and more at the store's edge and round the court)
  let jump = 0, jat = null, stepOld = 0, soat = null;
  const scan = (fn, rec) => {
    for (const nn of ['up', 'px', 'nx', 'pz', 'nz']) {
      const y = nn === 'up' ? 0 : 1.2, n3 = N5[nn];
      const lines = [];
      for (const xb of [7, 21, 35, 49, 63, 77]) for (let z = 0.5; z < 84; z += 0.5) lines.push([xb, z, 1, 0]);
      for (const zb of [3.5, 10.5, 17.5, 24.5, 31.5, 38.5, 45.5, 52.5, 59.5, 66.5, 73.5, 80.5, 7, 21, 35, 49, 63, 77]) for (let x = 0.5; x < 84; x += 0.5) lines.push([x, zb, 0, 1]);
      for (const [x, z, dx, dz] of lines) {
        const e = (k) => fn(x + dx * k, y, z + dz * k, ...n3);
        const p = e(-0.01), q = e(0.01), m = (p + q) / 2;
        if (m < 0.02) continue;
        const local = Math.max(Math.abs(e(-0.01) - e(-0.03)), Math.abs(e(0.03) - e(0.01)));
        rec(Math.max(0, Math.abs(q - p) - 2 * local) / m, [nn, dx ? 'x' : 'z', dx ? x : z, dx ? z : x]);
      }
    }
  };
  scan(L.fixtureE, (r, at) => { if (r > jump) { jump = r; jat = at; } });
  scan((x, y, z, nx, ny, nz) => oldE(x, y, z, nx, ny, nz) / st.eh / oldMean, (r, at) => { if (r > stepOld) { stepOld = r; soat = at; } });
  console.log(`     worst step (beyond twice the local gradient) across the old boundaries: old model ${(100 * stepOld).toFixed(1)}% at ${JSON.stringify(soat)}, field ${(100 * jump).toFixed(2)}%`);
  check(jump < 0.005, 'field continuous across the old boundaries (no step over 0.5%)');
  // the alcoves (the chase starts in one): lit by their bars, not left in the dark
  const sideMean = st.ev / st.eh, oldRel = (x, y, z, n, mean) => oldE(x, y, z, ...n) / st.eh / oldMean / mean;
  const AP = [[86.5, 0, 17, [0, 1, 0], 1], [86.5, 1.5, 13.1, [0, 0, 1], sideMean], [86.5, 1.5, 20.9, [0, 0, -1], sideMean]];
  const alc = AP.map(([x, y, z, n, mean]) => L.fixtureE(x, y, z, ...n) / mean), alcOld = AP.map(([x, y, z, n, mean]) => oldRel(x, y, z, n, mean));
  console.log(`     east alcove (x 84-89, z 13-21): floor ${alc[0].toFixed(2)} of the floor's mean (old model ${alcOld[0].toFixed(2)}); side walls ${alc[1].toFixed(2)}, ${alc[2].toFixed(2)} of the sides' mean (old ${alcOld[1].toFixed(2)}, ${alcOld[2].toFixed(2)})`);
  check(alc.every(v => v > 0.45), 'alcoves lit (floor and side walls above 0.45 of the store\'s means)');

  // ---- the grade's tone curve ----
  const grade = (l, con, eased = true) => {
    const s = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    const lum = (v) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
    const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    const k = (con - 1) * (eased ? s(0, 0.1, l) : 1);
    const f = Math.pow(Math.max(l, 1e-4) / 0.3, k);
    const tone = mix(mix([0.93, 0.98, 1.08], [1, 1, 1], s(0, 0.12, l)), [1.05, 1, 0.94], s(0.35, 0.9, l));
    return lum(tone) * l * f;
  };
  let mono = true, prev = 0;
  for (let e = -4; e <= 1.3; e += 0.001) { const l = Math.pow(10, e), o = grade(l, L.LOOK.contrast); if (o < prev - 1e-12) mono = false; prev = o; }
  check(mono, 'grade monotonic in luminance over 1e-4..20');
  const row = [0.002, 0.005, 0.01, 0.03, 0.1, 0.3, 1].map(l => `${l}: ${(grade(l, L.LOOK.contrast) / l).toFixed(3)} (was ${(grade(l, L.LOOK.contrast, false) / l).toFixed(3)})`);
  console.log('     grade gain by luminance (output / input), now and with the full contrast:', row.join(', '));

  // ---- the floor's worked-out fixture reflection (mirror.ts LAMP_FN lampRow, the same steps in JS) ----
  // A row of lenses seen through a gaussian footprint: the near ones exactly, the rest at the row's mean density.
  // Against the exact sum over every lens of the row, for footprints from a pixel to the whole store, and for steps.
  {
    const E = (x) => Math.tanh(Math.max(-9, Math.min(9, 1.2025 * x)));
    const sstep = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    const lampRow = (h, s, [T, c0, n, a], [g0, g1]) => {
      const k = 0.70711 / Math.max(s, 1e-3), rho = 2 * a / T, u = (h - c0) / T, i0 = Math.floor(u + 0.5);
      let fx = 0.5 * rho * (E((c0 + (n - 0.5) * T - h) * k) - E((c0 - 0.5 * T - h) * k));
      let fy = 0.5 * rho * (E((c0 + (g1 + 0.5) * T - h) * k) - E((c0 + (g0 - 0.5) * T - h) * k));
      let eb = E((c0 + (i0 - 1.5) * T - h) * k);
      for (let d = -1; d <= 1; d++) {
        const i = i0 + d, c = c0 + i * T, ee = E((c + 0.5 * T - h) * k);
        const w = (E((c + a - h) * k) - E((c - a - h) * k) - rho * (ee - eb)) * (1 - sstep(0.5, 1.5, Math.abs(u - i))) * (i >= -0.5 ? 1 : 0) * (n - 0.5 >= i ? 1 : 0);
        fx += 0.5 * w; fy += 0.5 * w * (i >= g0 - 0.5 && g1 + 0.5 >= i ? 1 : 0);
        eb = ee;
      }
      return [fx, fy];
    };
    const exact = (h, s, [T, c0, n, a], [g0, g1]) => {
      const k = 0.70711 / s; let x = 0, y = 0;
      for (let i = 0; i < n; i++) { const c = c0 + i * T, v = 0.5 * (E((c + a - h) * k) - E((c - a - h) * k)); x += v; if (i >= g0 && i <= g1) y += v; }
      return [x, y];
    };
    const ROWS = { 'high bays along x': [[14, 7, 6, 1.7], [2, 3]], 'high bays along z': [[7, 3.5, 12, 0.16], [5, 6]], 'skylights along x': [[14, 7, 6, 2.6], [2, 3]], 'skylights along z': [[14, 7, 6, 1.25], [2, 3]] };
    let worst = 0, worstAt = null, sum = 0, cnt = 0, jump = 0, jumpAt = null;
    for (const [name, [g, gap]] of Object.entries(ROWS)) {
      const rho = 2 * g[3] / g[0];
      for (const s of [0.02, 0.05, 0.1, 0.3, 1, 2, 4, 8, 16, 40, 120]) {
        let prev = null;
        for (let h = -12; h <= 96; h += 0.002) {
          const f = lampRow(h, s, g, gap), b = exact(h, s, g, gap);
          const e = Math.max(Math.abs(f[0] - b[0]), Math.abs(f[1] - b[1])) / Math.max(rho, Math.abs(b[0]));
          sum += e; cnt++; if (e > worst) { worst = e; worstAt = [name, s, +h.toFixed(3)]; }
          const d = [f[0] - b[0], f[1] - b[1]];
          if (prev) { const j = Math.max(Math.abs(d[0] - prev[0]), Math.abs(d[1] - prev[1])) / rho; if (j > jump) { jump = j; jumpAt = [name, s, +h.toFixed(3)]; } }
          prev = d;
        }
      }
    }
    console.log(`     fixture reflection rows vs every lens: mean |err| ${(100 * sum / cnt).toFixed(3)}%, worst ${(100 * worst).toFixed(2)}% at ${JSON.stringify(worstAt)} (of the row's mean density or the value); largest step of the error between 2 mm samples ${(100 * jump).toFixed(3)}% at ${JSON.stringify(jumpAt)}`);
    check(sum / cnt < 0.01 && worst < 0.05, 'fixture reflection: the near-lens-exact, far-mean row matches the sum over every lens (mean < 1%, worst < 5%)');
    check(jump < 0.002, 'fixture reflection: continuous as the nearest lens changes (no step over 0.2% of the mean density)');
  }

  // ---- the floor's horizon (mirror.ts bakeHorizon) against rays cast at the boxes ----
  {
    const occ = L.occluders, { x0: X0, cell: C, n: N, dirs: K } = L.HORIZON, LY = 9.27;
    check(occ.length > 200 && occ.every(o => o.x0 < o.x1 && o.z0 < o.z1 && o.top > 0), `horizon: ${occ.length} occluders, every one a box with a top`);
    const ms = [];
    let data;
    for (let k = 0; k < 4; k++) { const t0 = performance.now(); data = L.bakeHorizon(occ); ms.push(performance.now() - t0); }
    console.log(`     horizon bake: ${ms.map(v => v.toFixed(0)).join(', ')} ms (the first cold), ${data.length} bytes`);
    check(data.length === 4 * N * 2 * N * 4 && K === 32, 'horizon: 32 directions in one texture, eight layers of RGBA four across and two down');
    check(Math.min(...ms.slice(1)) < 250, 'horizon: a warm bake under 250 ms (node)');
    // the exact horizon: the steepest line from the point over any box along the azimuth (tops at the lenses' plane)
    const exact = (px, pz, az) => {
      const ux = Math.cos(az), uz = Math.sin(az); let best = 0;
      for (const o of occ) {
        let t0 = 0, t1 = 1e9;
        for (const [p, u, a, b] of [[px, ux, o.x0, o.x1], [pz, uz, o.z0, o.z1]]) {
          if (Math.abs(u) < 1e-12) { if (p < a || p > b) { t0 = 1; t1 = 0; } continue; }
          let ta = (a - p) / u, tb = (b - p) / u; if (ta > tb) [ta, tb] = [tb, ta];
          t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        }
        if (t1 >= t0) best = Math.max(best, Math.atan2(Math.min(o.top, LY), Math.max(t0, 1e-3)));
      }
      return best;
    };
    // the baked one as the shader reads it: bilinear over the floor, linear between the two directions either side
    const at = (d, i, j) => { i = Math.max(0, Math.min(N - 1, i)); j = Math.max(0, Math.min(N - 1, j)); const L8 = d >> 2; return data[(((L8 >> 2) * N + j) * 4 * N + (L8 & 3) * N + i) * 4 + (d & 3)] / 255 * Math.PI / 2; };
    const baked = (x, z, az) => {
      const f = ((az / (2 * Math.PI)) * K % K + K) % K, i0 = Math.floor(f), i1 = (i0 + 1) % K, t = f - i0;
      const u = (x - X0) / C - 0.5, v = (z - X0) / C - 0.5, iu = Math.floor(u), iv = Math.floor(v), fu = u - iu, fv = v - iv;
      const bil = d => (at(d, iu, iv) * (1 - fu) + at(d, iu + 1, iv) * fu) * (1 - fv) + (at(d, iu, iv + 1) * (1 - fu) + at(d, iu + 1, iv + 1) * fu) * fv;
      return bil(i0) * (1 - t) + bil(i1) * t;
    };
    let seed = 12345; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const far = [], near = []; let bias = 0;
    while (far.length + near.length < 3000) {
      const x = 0.3 + rnd() * 83.4, z = 0.3 + rnd() * 83.4, az = rnd() * Math.PI * 2;
      let dn = 1e9;
      for (const o of occ) dn = Math.min(dn, Math.hypot(Math.max(o.x0 - x, 0, x - o.x1), Math.max(o.z0 - z, 0, z - o.z1)));
      if (dn === 0) continue; // under a box
      const d = baked(x, z, az) - exact(x, z, az);
      (dn >= 1 ? far : near).push(Math.abs(d) * 180 / Math.PI); bias += d;
    }
    const q = (a, p) => { const s = [...a].sort((u, v) => u - v); return s[Math.floor(p * (s.length - 1))]; };
    bias *= 180 / Math.PI / (far.length + near.length);
    console.log(`     horizon vs rays cast at the boxes, ${far.length} points a metre or more from one: |error| median ${q(far, 0.5).toFixed(1)} deg, 90th percentile ${q(far, 0.9).toFixed(1)}, 99th ${q(far, 0.99).toFixed(1)}; ${near.length} nearer: median ${q(near, 0.5).toFixed(1)}, 90th ${q(near, 0.9).toFixed(1)}; mean signed error ${bias.toFixed(1)} deg`);
    check(q(far, 0.5) < 1.5 && q(far, 0.9) < 6 && Math.abs(bias) < 2, 'horizon: matches rays cast at the boxes a metre or more away (median under 1.5 deg, 90th percentile under 6, no bias over 2)');

    // down an aisle: the floor the envshots/lab aisle view sees (camera rays cast at the boxes; one that holds the
    // camera is skipped), reflected rays 8-30 degrees up. The share of a lobe (floor alpha 0.1) that clears, read the
    // way lampClear does (each direction on rays parallel to its own; with and without its taps across: on the ray and
    // either side, 1/4 1/2 1/4, each a smoothstep from `below` lobe spreads under the horizon to `above` over it) and
    // read at the point itself (as before), against the share from the exact horizon at the ray's own azimuth
    const LK = L.HORIZON_LOOKUP, a = 0.1, hw = 1.14 * a + 0.03;
    const ss = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    const bilAt = (d, x, z) => {
      const u = Math.min(N - 1, Math.max(0, (x - X0) / C - 0.5)), v = Math.min(N - 1, Math.max(0, (z - X0) / C - 0.5));
      const iu = Math.floor(u), iv = Math.floor(v), fu = u - iu, fv = v - iv;
      return (at(d, iu, iv) * (1 - fu) + at(d, iu + 1, iv) * fu) * (1 - fv) + (at(d, iu, iv + 1) * (1 - fu) + at(d, iu + 1, iv + 1) * fu) * fv;
    };
    const share = (x, z, az, e, parallel, soft, below = 1, above = 1) => {
      const f = ((az / (2 * Math.PI)) * K % K + K) % K, i0 = Math.floor(f), i1 = (i0 + 1) % K, t = f - i0, lo = below * hw, hi = above * hw;
      const r = Math.min(LK.cap, LK.height / Math.max(Math.tan(e), 0.02)), w = soft * r * 2 * a * Math.sin(e) / Math.cos(e);
      const one = (k) => {
        if (!parallel) { const h = bilAt(k, x, z); return ss(h - hw, h + hw, e); }
        const ak = k / K * 2 * Math.PI, cx = Math.cos(ak), cz = Math.sin(ak);
        const qx = x + r * (Math.cos(az) - cx), qz = z + r * (Math.sin(az) - cz), sx = -cz * w, sz = cx * w;
        if (!soft) { const h = bilAt(k, qx, qz); return ss(h - hw, h + hw, e); }
        const h0 = bilAt(k, qx, qz), h1 = bilAt(k, qx + sx, qz + sz), h2 = bilAt(k, qx - sx, qz - sz);
        return 0.5 * ss(h0 - lo, h0 + hi, e) + 0.25 * (ss(h1 - lo, h1 + hi, e) + ss(h2 - lo, h2 + hi, e));
      };
      return one(i0) * (1 - t) + one(i1) * t;
    };
    const seen = (P, D, tMax) => {
      for (const o of occ) {
        if (o.x0 < P[0] && P[0] < o.x1 && o.z0 < P[2] && P[2] < o.z1) continue;
        let t0 = 0, t1 = tMax;
        for (const [p, u, lo, hi] of [[P[0], D[0], o.x0, o.x1], [P[1], D[1], 0, o.top], [P[2], D[2], o.z0, o.z1]]) {
          if (Math.abs(u) < 1e-12) { if (p < lo || p > hi) { t0 = 1; t1 = 0; } continue; }
          let ta = (lo - p) / u, tb = (hi - p) / u; if (ta > tb) [ta, tb] = [tb, ta];
          t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        }
        if (t1 > t0) return false;
      }
      return true;
    };
    const pos = [13.9, 1.55, 56.2], fwd = (() => { const d = [0, 0.95 - 1.55, 44 - 56.2], l = Math.hypot(...d); return d.map(v => v / l); })();
    const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const rt = (() => { const c = cross(fwd, [0, 1, 0]), l = Math.hypot(...c); return c.map(v => v / l); })(), up = cross(rt, fwd), th = Math.tan(32 * Math.PI / 180);
    const tot = { ex: 0, pt: [0, 0], par: [0, 0], tap: [0, 0], both: [0, 0] };
    let n2 = 0;
    for (let sy = 4; sy < 900; sy += 8) for (let sx = 4; sx < 1600; sx += 8) {
      const D = fwd.map((v, i) => v + rt[i] * (sx / 800 - 1) * th * 16 / 9 + up[i] * (1 - sy / 450) * th), dl = Math.hypot(...D);
      for (let i = 0; i < 3; i++) D[i] /= dl;
      if (D[1] >= 0) continue;
      const t = -pos[1] / D[1];
      if (!seen(pos, D, t)) continue;
      const x = pos[0] + D[0] * t, z = pos[2] + D[2] * t, e = Math.asin(-D[1]), az = Math.atan2(D[2], D[0]);
      if (e < 8 * Math.PI / 180 || e > 30 * Math.PI / 180) continue;
      const h = exact(x, z, az), ex = ss(h - hw, h + hw, e);
      tot.ex += ex; n2++;
      for (const [key, par, soft, below, above] of [['pt', false, 0, 1, 1], ['par', true, 0, 1, 1], ['tap', true, LK.soft, LK.below, LK.above], ['both', true, LK.soft, LK.above, LK.above]]) {
        const v = share(x, z, az, e, par, soft, below, above);
        tot[key][0] += Math.max(0, ex - v); tot[key][1] += Math.max(0, v - ex);
      }
    }
    const pc = (v) => (100 * v / tot.ex).toFixed(1);
    console.log(`     down an aisle (the aisle view, ${n2} floor points it sees): of the light the exact horizon lets through, read at the point the map hides ${pc(tot.pt[0])}% and adds ${pc(tot.pt[1])}%; on parallel rays ${pc(tot.par[0])}% and ${pc(tot.par[1])}%; as shipped, three taps across, each from ${LK.below} lobe spread under the horizon to ${LK.above} over it, ${pc(tot.tap[0])}% and ${pc(tot.tap[1])}% (${LK.above} both ways: ${pc(tot.both[0])}% and ${pc(tot.both[1])}%)`);
    check(n2 > 1000 && tot.par[0] < 0.5 * tot.pt[0] && tot.par[1] < tot.pt[1] + 0.01 * tot.ex, 'horizon: read on parallel rays, the floor down an aisle hides under half of what reading at the point hid, and adds no more');
    const src = fs.readFileSync(path.join(root, 'src/client/gfx/mirror.ts'), 'utf8');
    const body = (src.match(/float lampClear\([\s\S]*?\n  }/) || [''])[0];
    check(/o - r \* c0/.test(body) && /clearOf\( q0 \+ s0/.test(body) && /clearOf\( q1 - s1/.test(body) && /0\.5 \* clearOf\( q0, i0/.test(body) && /0\.5 \* clearOf\( q1, i1/.test(body), 'horizon: the shader reads each direction on parallel rays, three taps across (the lookup tested above)');
    // the doorway headers hang over the lanes: the horizon leaves them out and the floor tests each slab itself
    const heads = L.heads, hy = L.HEADER;
    check(heads.length > 0 && heads.length <= L.HEADS && heads.every(b => b.x1 > b.x0 && b.z1 > b.z0) && hy.y0 > 2.5 && hy.y1 > hy.y0
      && !occ.some(o => o.top > hy.y0 && heads.some(b => o.x0 < b.x1 - 0.2 && o.x1 > b.x0 + 0.2 && o.z0 < b.z1 - 0.6 && o.z1 > b.z0 + 0.6)),
      `horizon: ${heads.length} doorway headers for the floor to test (it holds ${L.HEADS}), none of them standing in the horizon`);
    check(/\* headsClear\( vFloorWorld, rf/.test(src) && new RegExp('uHeads\\[ \\$\\{HEADS\\} \\]').test(src), 'horizon: the floor tests a lamp against the doorway headers');
    // the shipped read fades one way: no light from further under the horizon than the lobe reaches, a softer rise
    // over it. Against this sharp exact share that gives up light along the streaks' edges on purpose (the lab judges
    // the fade against the planar mirror, where it still misses less than one tap did) and must add next to none:
    // the two taps of 31a3203 added 11.9% here, the fade both ways 15.8%, and that showed as streak light on open
    // floor behind low displays
    check(tot.tap[1] < 0.08 * tot.ex && tot.tap[1] < 0.5 * tot.both[1] && tot.tap[0] < 0.3 * tot.ex, 'horizon: as shipped, the floor down an aisle adds under 8% of what the exact horizon lets through (under half of what fading both ways adds) and hides under 30%');
  }

  console.log(fails.length ? `\n${fails.length} check(s) failed` : '\nall look checks passed');
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
