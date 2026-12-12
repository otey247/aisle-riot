// Reflections for the polished sales floor.
//
// Every tier: the floor's image-based reflection is parallax-corrected ("box-projected") against the store's
// volume, so the rows of high-bay lamps reflect under the lamps instead of sliding along with the camera.
// Low, medium and high: that is all the floor reflects. The probe sees the fixtures overhead - high bays, skylights,
// the oculus - from one point and blurs them, so on its own it gives a dull sheen where the lamps should run down
// the floor as bright streaks. Medium and high (TierRender.floorLamps) swap the probe's share of them for the
// lenses themselves, worked out from their grids (LAMP_FN) and seen through the floor's own lobe; low keeps the
// probe's sheen, and its floor programs leave that code out (FloorMirror.setLamps). What stands on the floor hides
// them the way it does in the mirror: a horizon map baked from the store's fixtures (bakeHorizon) says, for every
// quarter metre of floor and every direction, how high the reflection must climb to clear them.
// Ultra: the scene is also rendered from a camera mirrored through y = 0. The floor takes that image as
// its incoming specular light, and three's split-sum BRDF applies Fresnel and roughness to it exactly as it does
// to the probe, so nothing is counted twice. The image is read from its mip chain at a level set by how far the
// reflected surface stands off the floor and by the floor's roughness: a cart's wheels reflect crisp, the shelf
// tops 2 m up go soft, the lamps 9 m up are long soft streaks - the way polished concrete reads in a photograph.
// The distances come from a half-size, filtered copy of the mirror's depth (log2 of view depth), so the blur
// changes smoothly across a silhouette instead of stepping from a crisp foreground to a soft background.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { addPatch } from './patch';
import { FIX_LAMP, FIX_SKY, FIX_OCULUS, FIX_SIGNS, lensRadiance } from './lighting';

const _n = new THREE.Vector3(0, 1, 0), _cp = new THREE.Vector3(), _look = new THREE.Vector3(), _up = new THREE.Vector3(), _rot = new THREE.Matrix4();

/** Something standing on the sales floor, as the floor's worked-out reflections see it: a box (world x, z) from the floor up to top (m). */
export interface Occluder { x0: number; z0: number; x1: number; z1: number; top: number }

// The occluders' horizon: over the sales floor, a quarter-metre grid; at each cell and in each of 32 directions (k:
// azimuth 2 pi k / 32 from +x toward +z) the elevation above which a ray from the floor clears everything standing on
// it, in quarter turns, 8 bits. Eight layers of RGBA, direction k in layer k / 4, channel k % 4, laid out in one
// texture four layers across and two down. (A quarter metre, not a half: at a half the near face of a gondola can
// sit a quarter metre off in the grid, and with 16 directions the horizon past a gondola's end blurs over 22 degrees;
// both let a lamp through low down the aisle. Measured against rays cast at the boxes themselves, the error is
// 0.6 degrees median, 3 at the 90th percentile.)
export const HORIZON = { x0: -1, cell: 0.25, n: 344, dirs: 32 };
// How the floor reads it (lampClear). Each of the two directions either side of a ray's azimuth is read on a ray
// parallel to its own, from the point where that ray meets the reflected one at the distance out to which an occluder
// `height` tall can still hide the lobe (no further than `cap`), and three times across it (1/4, 1/2, 1/4: on it and
// `soft` times the lobe's spread across either side), so a streak fades out at a gondola's end instead of stopping
// on a cell's edge; each read is a smoothstep from `below` times the lobe's spread in elevation under the horizon to
// `above` times it over. Read at the floor point
// itself, a ray 11 degrees round from one running down an aisle meets the end of the gondola that the reflected ray
// clears: in the lab's aisle view on high, 56% of what the planar mirror adds was at pixels where the lamps added
// nothing (2% on head), and the streaks down the aisle broke into stubs. Read this way, 21%, and the lamps' light
// where the mirror adds none went from 16.5% of theirs to 10%; the lab's nine other views move by under a point.
// The map's 32 directions and 25 cm cells still left the streaks' sides in steps (the two directions' edges sit apart
// and each is a digital line), which crawled as the camera moved; read three times across and softer in elevation
// the steps melt into the fade the planar mirror shows. Softer both ways (twice the lobe's spread under the horizon
// as well as over it) let a lamp up to 16 degrees behind a low occluder through: faint streak light on open floor
// where the mirror has none (lab, high, the lamps' light where the mirror's lamps add none, frame / away from the
// frame's edge: season 14.6 / 0.5% at one tap to 26.4 / 20.4%, gondola 16.6 / 5.1 to 21.6 / 16.9). So the fade is
// one-sided: the lobe's own spread under the horizon, twice it over. Season 14.0 / 3.5%, gondola 15.0 / 7.7,
// checkout 15.4 / 6.5 (was 15.5 / 6.3 at one tap), gallery 10.5 / 2.7 (10.8 / 2.5); the mirror's lamp light the
// lamps miss stays under the one-tap read's in all sixteen views (aisle 40% at one tap, 23% softened both ways,
// 28% so), and a hidden streak still does not leave the floor darker than with the lamps off.
export const HORIZON_LOOKUP = { height: 1.75, cap: 12, soft: 1.4, below: 1, above: 2 };
// the lenses' plane: nothing above it stands between the floor and a lamp, so taller things count as this tall and
// the horizon is exact for the high bays (the skylights and the oculus sit higher still, over the same floor)
const LENS_Y = FIX_LAMP.y - 0.03;

/**
 * Bake the horizon (HORIZON) of a set of occluders, as the texture's bytes (4 n x 2 n texels, RGBA), at once (lookcheck;
 * the game bakes it off the main thread: bakeAsync). Each direction is
 * swept along digital lines across the grid, from the far end back, keeping the upper convex hull of the profile
 * passed so far: the steepest line from a cell to that hull is its horizon, so a cell costs a few comparisons whatever
 * the distance to what hides it (45-60 ms for the store, 75-90 ms on the first call while the code is still cold). A
 * box covers the cells whose centres it covers; one thinner than a cell, the cells along its middle. Cells under an
 * occluder take their neighbours' horizon, so the floor's bilinear lookup is not pulled up toward the top of a wall
 * at its foot.
 */
export function bakeHorizon(occ: Occluder[]): Uint8Array {
  const job = horizonJob(occ, HORIZON.x0, HORIZON.cell, HORIZON.n, HORIZON.dirs, LENS_Y);
  for (;;) { const r = job.step(); if (r) return r; }
}

// The bake as a job: step() sweeps one direction and returns null, then the texture's bytes. It refers to nothing
// outside its own text: the horizon worker is made from that text (bakeAsync), and the main thread's fallback runs
// it a few steps at a time. Its loops are plain functions, which the engine optimises as they run.
function horizonJob(occ: Occluder[], X0: number, C: number, N: number, K: number, lensY: number): { step(): Uint8Array | null } {
  const NN = N * N, HZ_Q = 255 / (Math.PI / 2);
  // One digital line of the sweep, from its far end (k0) back: the cell of step k is b * bStride + a * aStride with
  // b = q + rT[k], a = sg * (tLo + k). Each open cell's horizon goes to out[at + 4 c] (quarter turns in 255ths); a
  // cell under an occluder is left for the fill. The hull is kept in stS (distance along the ray) and stH (height).
  // Its own function: called a few thousand times, it is optimised early.
  function sweepLine(H: Float32Array, out: Uint8ClampedArray, at: number, stS: Float64Array, stH: Float64Array, rT: Int32Array, N: number,
    q: number, k0: number, tLo: number, sg: number, ds: number, bStride: number, aStride: number) {
    let top = 0;
    for (let k = k0; k >= 0; k--) {
      const b = q + rT[k];
      if (b < 0 || b >= N) break; // b runs one way: once off the grid it stays off
      const t = tLo + k, c = b * bStride + sg * t * aStride, s = t * ds, h = H[c];
      // pop the hull points that the next one along hides from here
      while (top >= 2 && (stH[top - 1] - h) * (stS[top - 2] - s) <= (stH[top - 2] - h) * (stS[top - 1] - s)) top--;
      if (top && h === 0) {
        // atan of the slope to the hull, for x >= 0 to 0.0015 rad (the texture keeps 0.006)
        const x = (stH[top - 1] - h) / (stS[top - 1] - s);
        let e = 0;
        if (x > 0) {
          const y = x <= 1 ? x : 1 / x, a = y * (0.7853982 - (y - 1) * (0.2447 + 0.0663 * y));
          e = x <= 1 ? a : 1.5707963 - a;
        }
        out[at + 4 * c] = e * HZ_Q;
      }
      stS[top] = s; stH[top] = h; top++;
    }
  }
  // the occluders' tops on the grid
  function heights(): Float32Array {
    const H = new Float32Array(NN);
    const cellOf = (v: number) => Math.floor((v - X0) / C);
    for (const o of occ) {
      const top = Math.min(o.top, lensY);
      if (!(top > 0)) continue;
      let i0 = Math.ceil((o.x0 - X0) / C - 0.5), i1 = Math.floor((o.x1 - X0) / C - 0.5);
      let j0 = Math.ceil((o.z0 - X0) / C - 0.5), j1 = Math.floor((o.z1 - X0) / C - 0.5);
      if (i1 < i0) i0 = i1 = cellOf((o.x0 + o.x1) / 2);
      if (j1 < j0) j0 = j1 = cellOf((o.z0 + o.z1) / 2);
      for (let j = Math.max(0, j0); j <= Math.min(N - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(N - 1, i1); i++) {
        const c = j * N + i;
        if (H[c] < top) H[c] = top;
      }
    }
    return H;
  }
  // the cells under an occluder that take their open neighbours' mean, three cells deep, in order (worked out once)
  const H = heights(), fill = new Int32Array(NN), fillNb = new Int32Array(4 * NN);
  let nf = 0;
  (() => {
    const done = new Uint8Array(NN), add = new Int32Array(NN);
    for (let c = 0; c < NN; c++) done[c] = H[c] > 0 ? 0 : 1;
    for (let pass = 0; pass < 3; pass++) {
      let na = 0;
      for (let c = 0; c < NN; c++) {
        if (done[c]) continue;
        const i = c % N, j = (c - i) / N;
        const n0 = i > 0 && done[c - 1] ? c - 1 : -1, n1 = i < N - 1 && done[c + 1] ? c + 1 : -1;
        const n2 = j > 0 && done[c - N] ? c - N : -1, n3 = j < N - 1 && done[c + N] ? c + N : -1;
        if (n0 < 0 && n1 < 0 && n2 < 0 && n3 < 0) continue;
        add[na++] = c; fill[nf] = c;
        fillNb[4 * nf] = n0; fillNb[4 * nf + 1] = n1; fillNb[4 * nf + 2] = n2; fillNb[4 * nf + 3] = n3;
        nf++;
      }
      for (let k = 0; k < na; k++) done[add[k]] = 1;
    }
  })();
  // quantised as it goes: the clamped array rounds and clamps on assignment
  const out = new Uint8ClampedArray(NN * K);
  const stS = new Float64Array(N + 1), stH = new Float64Array(N + 1), rT = new Int32Array(N);
  function direction(d: number) {
    const at = (d >> 2) * NN * 4 + (d & 3); // cell c of direction d is out[at + 4 c]
    const az = (d / K) * Math.PI * 2, ux = Math.cos(az), uz = Math.sin(az);
    // march along the major axis one cell a step; the minor axis follows at m cells a step (|m| <= 1)
    const xMajor = Math.abs(ux) >= Math.abs(uz), ua = xMajor ? ux : uz, ub = xMajor ? uz : ux;
    const sg = ua >= 0 ? 1 : -1, m = ub / Math.abs(ua), ds = C / Math.abs(ua);
    // a cell's major index a lies on line q with minor index b = q + round(m t), t = sg a counting along the ray;
    // the lines q = b - round(m t) partition the grid. Far end first: t from its largest down.
    const tLo = sg > 0 ? 0 : 1 - N;
    for (let k = 0; k < N; k++) rT[k] = Math.round(m * (tLo + k));
    const rMin = Math.min(rT[0], rT[N - 1]), rMax = Math.max(rT[0], rT[N - 1]);
    for (let q = -rMax; q <= N - 1 - rMin; q++) {
      // rT runs one way, so the line is on the grid for one run of k: find its far end
      const lim = m >= 0 ? N - 1 - q : -q;
      let lo = 0, hi = N - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (m >= 0 ? rT[mid] <= lim : rT[mid] >= lim) lo = mid; else hi = mid - 1; }
      sweepLine(H, out, at, stS, stH, rT, N, q, lo, tLo, sg, ds, xMajor ? N : 1, xMajor ? 1 : N);
    }
    for (let f = 0; f < nf; f++) {
      let sum = 0, k = 0;
      for (let e = 4 * f; e < 4 * f + 4; e++) { const n = fillNb[e]; if (n >= 0) { sum += out[at + 4 * n]; k++; } }
      out[at + 4 * fill[f]] = sum / k;
    }
  }
  // the eight layers into the texture, four across and two down
  function atlas(): Uint8Array {
    const A = new Uint8Array(NN * K), row = 4 * N;
    for (let L = 0; L < K / 4; L++) for (let j = 0; j < N; j++) {
      const from = (L * NN + j * N) * 4;
      A.set(out.subarray(from, from + row), (((L >> 2) * N + j) * 4 * N + (L & 3) * N) * 4);
    }
    return A;
  }
  let d = 0;
  return { step: () => (d < K ? (direction(d++), null) : atlas()) };
}

// The horizon worker: one a page, made at the first bake from horizonJob's own text through a blob URL (the build
// is one file). Where none can be made or it fails (a policy without blob: workers), or it has not answered in 4 s
// of the page's own time, the bake runs on the main thread instead, a few ms at a time between frames. Those 4 s
// are counted in quarter-second ticks, each for no more than it asked: while the page is stopped (a driver finishing
// programs for seconds at boot, where it does not compile in parallel) the worker's answer waits in the queue behind
// that, and a wall-clock timer would fire first and throw a finished bake away. done gets the texture's bytes.
let hzWorker: Worker | null | undefined;
const HZ_PATIENCE = 4000, HZ_TICK = 250;
function bakeAsync(occ: Occluder[], done: (data: Uint8Array) => void) {
  const P = { occ, x0: HORIZON.x0, cell: HORIZON.cell, n: HORIZON.n, dirs: HORIZON.dirs, lensY: LENS_Y };
  const sliced = () => {
    const job = horizonJob(occ, P.x0, P.cell, P.n, P.dirs, P.lensY);
    const run = () => {
      const t0 = performance.now();
      for (;;) { const r = job.step(); if (r) { done(r); return; } if (performance.now() - t0 > 6) break; }
      setTimeout(run, 0);
    };
    setTimeout(run, 0);
  };
  if (hzWorker === undefined) {
    hzWorker = null;
    try {
      const src = `const job = ${horizonJob.toString()};\nonmessage = (e) => { const p = e.data, j = job(p.occ, p.x0, p.cell, p.n, p.dirs, p.lensY); let r = j.step(); while (!r) r = j.step(); postMessage(r, [r.buffer]); };`;
      hzWorker = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    } catch { hzWorker = null; }
  }
  const w = hzWorker;
  if (!w) { sliced(); return; }
  let settled = false, waited = 0, last = performance.now(), timer = 0;
  const finish = (data: Uint8Array | null) => {
    if (settled) return;
    settled = true; clearTimeout(timer);
    w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr);
    if (data) { done(data); return; }
    if (hzWorker === w) { hzWorker = null; w.terminate(); }
    sliced();
  };
  const onMsg = (e: MessageEvent) => finish(e.data instanceof Uint8Array ? e.data : null);
  const onErr = (e: Event) => { e.preventDefault(); finish(null); };
  const tick = () => {
    const now = performance.now();
    waited += Math.min(now - last, HZ_TICK * 1.2); last = now;
    if (waited >= HZ_PATIENCE) finish(null); else timer = setTimeout(tick, HZ_TICK) as unknown as number;
  };
  timer = setTimeout(tick, HZ_TICK) as unknown as number;
  w.addEventListener('message', onMsg); w.addEventListener('error', onErr);
  w.postMessage(P);
}

// The fixtures overhead, worked out: for a gaussian footprint on a fixture's plane, the share of it that falls on
// a lens. Separable: along each axis a row of fixtures, the ones within a cell and a half of the footprint summed
// exactly (error functions), the rest of the row at its mean density; each near one fades into that mean between
// 0.5 and 1.5 cells, so the sum stays continuous as the nearest fixture changes, and a footprint wider than the grid
// comes out as the mean. The ones over the oculus (the gap) are taken out as the product of their rows.
const L = FIX_LAMP, S = FIX_SKY, O = FIX_OCULUS, G = FIX_SIGNS, f1 = (v: number) => v.toFixed(2), f3 = (v: number) => v.toFixed(3);
/** how many doorway headers the floor tests a lamp's ray against (FloorMirror.setHeaders; the store has twelve) */
export const HEADS = 12;
// a row: pitch, first centre, count, half-size
const row = (d: number, c0: number, n: number, h: number) => `vec4( ${f1(d)}, ${f1(c0)}, ${f1(n)}, ${f1(h)} )`;
const LAMP_FN = /* glsl */`
#ifdef FLOOR_LAMPS
  uniform vec3 uLampL, uSkyL; uniform float uLampOn; uniform vec4 uHeads[ ${HEADS} ]; uniform vec2 uHeadY;
  float lampErf( float x ) { return tanh( clamp( 1.2025 * x, -9.0, 9.0 ) ); }
  // a row along one axis (g: pitch, first centre, count, half-size; gap: the gap's first and last index), the
  // footprint centred at h with deviation s. x: the whole row, y: the gap's fixtures alone
  vec2 lampRow( float h, float s, vec4 g, vec2 gap ) {
    float T = g.x, c0 = g.y, n = g.z, a = g.w;
    float k = 0.70711 / max( s, 1e-3 ), rho = 2.0 * a / T, u = ( h - c0 ) / T, i0 = floor( u + 0.5 );
    vec2 f = 0.5 * rho * vec2(
      lampErf( ( c0 + ( n - 0.5 ) * T - h ) * k ) - lampErf( ( c0 - 0.5 * T - h ) * k ),
      lampErf( ( c0 + ( gap.y + 0.5 ) * T - h ) * k ) - lampErf( ( c0 + ( gap.x - 0.5 ) * T - h ) * k ) );
    float eb = lampErf( ( c0 + ( i0 - 1.5 ) * T - h ) * k );
    for ( int d = -1; d <= 1; d++ ) {
      float i = i0 + float( d ), c = c0 + i * T, ee = lampErf( ( c + 0.5 * T - h ) * k );
      // this one exactly, less the mean density over its cell
      float w = ( lampErf( ( c + a - h ) * k ) - lampErf( ( c - a - h ) * k ) - rho * ( ee - eb ) )
        * ( 1.0 - smoothstep( 0.5, 1.5, abs( u - i ) ) ) * step( -0.5, i ) * step( i, n - 0.5 );
      f += 0.5 * w * vec2( 1.0, step( gap.x - 0.5, i ) * step( i, gap.y + 0.5 ) );
      eb = ee;
    }
    return f;
  }
  float gridCover( vec2 h, vec2 s, vec4 gx, vec4 gz, vec2 gapX, vec2 gapZ ) {
    vec2 fx = lampRow( h.x, s.x, gx, gapX ), fz = lampRow( h.y, s.y, gz, gapZ );
    return max( fx.x * fz.x - fx.y * fz.y, 0.0 );
  }
  float discCover( vec2 h, vec2 s, float r ) {
    return 0.5 - 0.5 * lampErf( ( length( h - vec2( ${f1(O.x)}, ${f1(O.z)} ) ) - r ) * 1.41421 / max( s.x + s.y, 1e-3 ) );
  }
  // a lobe of angular deviation along (in the vertical plane of d) and across, from o along d to the plane y:
  // where it meets the plane (xy) and its deviations along x and z there (zw)
  vec4 lampHit( vec3 o, vec3 d, float y, float along, float across ) {
    float dy = max( d.y, 0.02 ), t = ( y - o.y ) / dy, sa = t * along / dy, sc = t * across;
    vec2 u = d.xz * inversesqrt( max( dot( d.xz, d.xz ), 1e-8 ) );
    return vec4( o.xz + d.xz * t, sqrt( sa * sa * u * u + sc * sc * u.yx * u.yx ) );
  }
  // a pixel's footprint where a ray from o along d meets the lamps' plane (xy) and the skylights' (zw)
  vec4 fixturesFootprint( vec3 o, vec3 d ) {
    return vec4( fwidth( lampHit( o, d, ${f1(L.y - 0.03)}, 0.0, 0.0 ).xy ), fwidth( lampHit( o, d, ${f1(S.y - 0.06)}, 0.0, 0.0 ).xy ) );
  }
  // the radiance of the fixtures overhead (high bays, skylights, the oculus) seen from o along d through that lobe,
  // no finer than the footprint fw (fixturesFootprint, or 0)
  vec3 fixturesSeen( vec3 o, vec3 d, float along, float across, vec4 fw ) {
    vec4 hl = lampHit( o, d, ${f1(L.y - 0.03)}, along, across ), hs = lampHit( o, d, ${f1(S.y - 0.06)}, along, across );
    vec4 hc = lampHit( o, d, ${f1(O.y)}, along, across ), ht = lampHit( o, d, ${f1(O.y + 2.8)}, along, across );
    vec2 fl = fw.xy, fs = fw.zw;
    float lamps = gridCover( hl.xy, sqrt( hl.zw * hl.zw + 0.25 * fl * fl ), ${row(L.dx, L.x0, L.nx, 1.7)}, ${row(L.dz, L.z0, L.nz, 0.16)},
      vec2( ${f1(L.gapI[0])}, ${f1(L.gapI[1])} ), vec2( ${f1(L.gapJ[0])}, ${f1(L.gapJ[1])} ) );
    float sky = gridCover( hs.xy, sqrt( hs.zw * hs.zw + 0.25 * fs * fs ), ${row(S.d, S.x0, S.n, 2.6)}, ${row(S.d, S.x0, S.n, 1.25)},
      vec2( ${f1(S.gap[0])}, ${f1(S.gap[1])} ), vec2( ${f1(S.gap[0])}, ${f1(S.gap[1])} ) );
    // the oculus: its glazed top, seen through the hole in the roof
    sky += discCover( hc.xy, hc.zw, ${f1(O.r)} ) * discCover( ht.xy, ht.zw, ${f1(O.r)} );
    return uLampL * lamps + uSkyL * sky;
  }
  // the horizon (bakeHorizon) in direction k at uv on the floor's grid (kept half a texel inside, so the bilinear
  // lookup never reads the next layer over). It shares tMirrorLogD's sampler: the floor reads the horizon only with
  // the mirror off and the mirror's depth only with it on (uMirrorK), and on ultra the floor's program is at WebGL's
  // 16 samplers already (FloorMirror.render binds the one it is reading)
  float horizonAt( vec2 uv, float k ) {
    float layer = floor( k * 0.25 );
    vec4 v = texture( tMirrorLogD, ( vec2( mod( layer, 4.0 ), floor( layer * 0.25 ) ) + uv ) * vec2( 0.25, 0.5 ) );
    return 1.5708 * dot( v, step( abs( vec4( 0.0, 1.0, 2.0, 3.0 ) - mod( k, 4.0 ) ), vec4( 0.5 ) ) );
  }
  vec2 horizonUv( vec2 xz ) {
    return clamp( ( xz - ${f1(HORIZON.x0)} ) / ${f1(HORIZON.n * HORIZON.cell)}, ${(0.5 / HORIZON.n).toFixed(6)}, ${(1 - 0.5 / HORIZON.n).toFixed(6)} );
  }
  // the share of a lobe at elevation e, its spread in elevation hw, that clears the horizon in direction k at xz:
  // no light from further under the horizon than the lobe reaches, a softer rise over it (HORIZON_LOOKUP)
  float clearOf( vec2 xz, float k, float e, float hw ) {
    float h = horizonAt( horizonUv( xz ), k );
    return smoothstep( h - ${f1(HORIZON_LOOKUP.below)} * hw, h + ${f1(HORIZON_LOOKUP.above)} * hw, e );
  }
  // the share of a lobe toward d (its spread in elevation hw, across it the angle across) that clears what stands on
  // the floor at p: taken in the two directions either side of d's azimuth, bilinear over the floor, and blended. The
  // share is blended, not the horizon: past the end of a gondola the horizon drops at once, and a blended horizon
  // would hide a lamp down the aisle behind a gondola that only the next direction round meets. Each direction is read
  // on a ray parallel to its own that meets d's at r, the distance out to which a shelf-high occluder can still hide
  // the lobe, and at w either side of that ray, the lobe's spread across at r (HORIZON_LOOKUP)
  float lampClear( vec3 p, vec3 d, float hw, float across ) {
    float f = mod( atan( d.z, d.x + 1e-6 ) * ${(HORIZON.dirs / (2 * Math.PI)).toFixed(6)} + ${f1(HORIZON.dirs)}, ${f1(HORIZON.dirs)} );
    float i0 = floor( f ), i1 = i0 > ${f1(HORIZON.dirs - 1.5)} ? 0.0 : i0 + 1.0, e = asin( clamp( d.y, 0.0, 1.0 ) );
    float l = max( length( d.xz ), 1e-4 ), r = min( ${f1(HORIZON_LOOKUP.cap)}, ${f1(HORIZON_LOOKUP.height)} / max( d.y / l, 0.02 ) );
    float w = ${f1(HORIZON_LOOKUP.soft)} * r * across / l;
    float a0 = i0 * ${(2 * Math.PI / HORIZON.dirs).toFixed(6)}, a1 = i1 * ${(2 * Math.PI / HORIZON.dirs).toFixed(6)};
    vec2 o = p.xz + r * d.xz / l, c0 = vec2( cos( a0 ), sin( a0 ) ), c1 = vec2( cos( a1 ), sin( a1 ) );
    vec2 q0 = o - r * c0, q1 = o - r * c1, s0 = w * vec2( - c0.y, c0.x ), s1 = w * vec2( - c1.y, c1.x );
    float g0 = 0.25 * ( clearOf( q0 + s0, i0, e, hw ) + clearOf( q0 - s0, i0, e, hw ) ) + 0.5 * clearOf( q0, i0, e, hw );
    float g1 = 0.25 * ( clearOf( q1 + s1, i1, e, hw ) + clearOf( q1 - s1, i1, e, hw ) ) + 0.5 * clearOf( q1, i1, e, hw );
    return mix( g0, g1, f - i0 );
  }
  // the share of a lobe from p along d that passes the hanging signs (FIX_SIGNS: an open square of boards round each
  // department's centre, too high for the horizon, which stands everything on the floor). The ray meets a board
  // where it crosses the square's edge between the boards' foot and top; that is softened over the lobe's spread
  // in elevation hw taken as a height at the boards (a quarter of it: half of it blurred the gap the forced mirror
  // shows in the floor's streaks past the boards), and a ray that only clips a corner hides the lamp in part
  float signsClear( vec3 p, vec3 d, float hw ) {
    vec2 dh = d.xz / max( d.y, 0.02 ), dir = vec2( dh.x < 0.0 ? -1.0 : 1.0, dh.y < 0.0 ? -1.0 : 1.0 );
    vec2 inv = dir / max( abs( dh ), 1e-4 );
    float run = length( dh ), sw = clamp( ${f1(G.y)} * hw * ( run + 1.0 / max( run, 0.05 ) ) * 0.25, 0.06, 1.5 );
    float y0 = ${f3(G.y - G.h / 2 - G.rail)} - p.y, y1 = ${f3(G.y + G.h / 2 + G.rail)} - p.y, clear = 1.0;
    // (the bound is a uniform, 1 here, so the D3D compiler keeps a loop instead of unrolling it: unrolled, this loop
    // and the headers' cost the floor's program 0.3 s and 0.5 s of compile, and it is the last one the boot waits for)
    for ( int i = 0; i < 9 * int( uLampOn ); i++ ) {
      if ( i == ${G.skip} ) continue;
      vec2 c = ( vec2( mod( float( i ), 3.0 ), floor( float( i ) / 3.0 ) ) + 0.5 ) * ${f1(G.d)} - p.xz;
      vec2 t0 = ( c - ${f3(G.w / 2)} ) * inv, t1 = ( c + ${f3(G.w / 2)} ) * inv;
      vec2 lo = min( t0, t1 ), hi = max( t0, t1 );
      // the heights over p where the ray's run enters the square and leaves it
      float yin = max( lo.x, lo.y ), yout = min( hi.x, hi.y );
      float bin = smoothstep( y0 - sw, y0 + sw, yin ) * ( 1.0 - smoothstep( y1 - sw, y1 + sw, yin ) );
      float bout = smoothstep( y0 - sw, y0 + sw, yout ) * ( 1.0 - smoothstep( y1 - sw, y1 + sw, yout ) );
      clear *= 1.0 - smoothstep( - sw, sw, yout - yin ) * max( bin, bout );
    }
    return clear;
  }
  // the share of a lobe from p along d that passes the doorway headers (uHeads: each slab's plan, x0 z0 x1 z1; uHeadY
  // its foot and top; store.ts storeHeaders). They hang over the lanes, so the horizon leaves them out, and a lamp
  // beyond a doorway showed in the floor where the planar mirror shows the header. The ray is over a slab's plan
  // between two heights; it is hidden where the middle of those lies between the slab's foot and top (softened like
  // the signs) and its run over the plan is more than a cell's width
  float headsClear( vec3 p, vec3 d, float hw ) {
    vec2 dh = d.xz / max( d.y, 0.02 ), dir = vec2( dh.x < 0.0 ? -1.0 : 1.0, dh.y < 0.0 ? -1.0 : 1.0 );
    vec2 inv = dir / max( abs( dh ), 1e-4 );
    float run = length( dh ), y0 = uHeadY.x - p.y, y1 = uHeadY.y - p.y, clear = 1.0;
    float sw = clamp( 0.5 * ( uHeadY.x + uHeadY.y ) * hw * ( run + 1.0 / max( run, 0.05 ) ) * 0.25, 0.06, 0.6 );
    for ( int i = 0; i < ${HEADS} * int( uLampOn ); i++ ) { // a uniform bound: kept a loop, as in signsClear
      vec2 t0 = ( uHeads[ i ].xy - p.xz ) * inv, t1 = ( uHeads[ i ].zw - p.xz ) * inv;
      vec2 lo = min( t0, t1 ), hi = max( t0, t1 );
      float yin = max( lo.x, lo.y ), yout = min( hi.x, hi.y ), ym = 0.5 * ( yin + yout );
      clear *= 1.0 - smoothstep( - 0.25, 0.25, ( yout - yin ) * run ) * smoothstep( y0 - sw, y0 + sw, ym ) * ( 1.0 - smoothstep( y1 - sw, y1 + sw, ym ) );
    }
    return clear;
  }
#endif
`;

// the floor's IBL radiance, parallax-corrected against the store box; same lobe and mip choice as three's
// getIBLRadiance(). Where the planar mirror does not cover the floor (medium, low), the lobe is also stretched
// toward the viewer the way a rough floor's is at a grazing view (~1 / n.v, as the mirror path does): lamps reflect
// as soft streaks running down the floor, not as round puddles in a grid. Five lookups along the reflection's
// elevation, each as soft as the lobe is wide and no further apart than that, so they blend into one streak.
const BOX_FN = /* glsl */`
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  uniform vec3 uProbePos, uBoxMin, uBoxMax; uniform float uBoxOn;
  vec3 floorBoxDir( vec3 r ) {
    if ( uBoxOn < 0.5 ) return r;
    vec3 rs = vec3( r.x >= 0.0 ? max( r.x, 1e-4 ) : min( r.x, -1e-4 ), r.y >= 0.0 ? max( r.y, 1e-4 ) : min( r.y, -1e-4 ), r.z >= 0.0 ? max( r.z, 1e-4 ) : min( r.z, -1e-4 ) );
    vec3 t3 = ( mix( uBoxMin, uBoxMax, step( vec3( 0.0 ), rs ) ) - vFloorWorld ) / rs;
    float t = max( min( min( t3.x, t3.y ), t3.z ), 0.0 );
    return normalize( vFloorWorld + r * t - uProbePos );
  }
  vec3 floorEnv( vec3 r, float mip ) {
    r.y = max( r.y, 0.01 ); // a stretched tap never dips under the floor
    return textureLod( envMap, envMapRotation * floorBoxDir( normalize( r ) ), mip ).rgb;
  }
${LAMP_FN}
  vec3 floorIBLRadiance( const in vec3 viewDir, const in vec3 normal, const in float roughness ) {
    vec3 r = reflect( - viewDir, normal );
    r = normalize( mix( r, normal, pow4( roughness ) ) );
    r = transformDirectionByInverseViewMatrix( r, viewMatrix );
    float mip = roughnessToMip( roughness );
    // one exit: an early return made the D3D compiler warn of an uninitialised result (X4000)
    vec3 c = vec3( 0.0 );
    if ( uMirrorK > 0.999 ) {
      c = textureLod( envMap, envMapRotation * floorBoxDir( r ), mip ).rgb;
    } else {
      vec3 n = transformDirectionByInverseViewMatrix( normal, viewMatrix );
      float st = clamp( 1.0 / max( dot( normal, viewDir ), 0.05 ), 1.0, 3.0 ) - 1.0;
      vec3 e = n - r * dot( n, r ); // across the reflection, toward the normal
      e *= inversesqrt( max( dot( e, e ), 1e-8 ) );
      // taps 0.45 alpha apart per unit of stretch (the reflected lobe's half width is ~1.3 alpha), each read a little
      // rougher the longer the streak, so they blend into one streak instead of a string of beads
      vec3 o = e * ( 0.45 * roughness * roughness * st );
      float ms = roughnessToMip( min( 1.0, roughness * ( 1.0 + 0.15 * st ) ) );
      c = ( 3.0 * floorEnv( r, ms ) + 2.0 * ( floorEnv( r + o, ms ) + floorEnv( r - o, ms ) )
        + floorEnv( r + 2.0 * o, ms ) + floorEnv( r - 2.0 * o, ms ) ) / 9.0;
#ifdef FLOOR_LAMPS
      if ( uLampOn > 0.5 ) {
        // the fixtures through the floor's own lobe, taken off the floor's plane (the normal map's grain would scatter
        // a thin streak into glitter; the mirror ignores it too) at the floor's broad roughness (floorLampR: the
        // painted map's, not the concrete's grain). A reflection turns within the plane of the view by twice its
        // microfacet's tilt and across it by that times n.r, so on a fixture's plane a lens spreads far toward the
        // viewer and little across: a streak running down the floor. Along the view the lobe is GGX's core (0.6
        // alpha, half its ~1.2 alpha gaussian fit), so a row of lamps breaks into one highlight per lamp as the
        // mirror shows them; across it is as soft as the mirror's (2 alpha n.r).
        vec3 vw = normalize( vFloorWorld - cameraPosition ), rf = vec3( vw.x, - vw.y, vw.z );
        float a = pow2( floorLampR );
        // what the lookups above already hold of them: seen from the probe, through its lobe (the level's GGX, the
        // capture's 0.04 rad blur, the five taps' stretch), where the box projection reads them - displaced and
        // wide. They are swapped for the sharp ones, not added to them. Off the floor's plane too: taken along the
        // normal map's grain, the model's sharper edges would overshoot the probe's own and pepper the floor dark.
        vec3 dp = floorBoxDir( rf );
        float sp = sqrt( pow2( 1.2 * pow2( min( 1.0, roughness * ( 1.0 + 0.15 * st ) ) ) ) + 0.0016 );
        float spAlong = sqrt( sp * sp + pow2( 0.52 * roughness * roughness * st ) );
        vec4 fw = fixturesFootprint( vFloorWorld, rf );
        // the sharp ones (i = 0) and the probe's (i = 1) through one copy of fixturesSeen: the loop's bound is a
        // uniform (uLampOn is 1 here), so the D3D compiler keeps a loop instead of inlining the function twice, which
        // doubled the time it spent on this code
        vec3 sharp = vec3( 0.0 ), wide = vec3( 0.0 );
        for ( int i = 0; i <= int( uLampOn ); i++ ) {
          bool w = i == 1;
          vec3 f = fixturesSeen( w ? uProbePos : vFloorWorld, w ? dp : rf, w ? spAlong : 0.6 * a, w ? sp : 2.0 * a * rf.y, w ? vec4( 0.0 ) : fw );
          if ( w ) wide = f; else sharp = f;
        }
        wide *= step( 0.02, dp.y ) * uBoxOn;
        // what stands on the floor hides the fixtures behind it: the share of the lobe's spread in elevation (0.6
        // alpha, its gaussian taken as a smoothstep 1.9 deviations wide) that clears the horizon.
        // The sharp lamps are swapped in for the probe's copy by that share: where they are hidden the probe's soft
        // copy stays, so a hidden streak fades to the lamps-off floor instead of a hole darker than it (HORIZON_LOOKUP)
        float clr = lampClear( vFloorWorld, rf, 1.14 * a + 0.03, 2.0 * a * rf.y );
        // polished floor only (carpet and grime keep the probe's), and none outside the walls: they are in the way
        vec2 q = min( vFloorWorld.xz, ${f1(L.x0 + L.dx * (L.nx - 0.5))} - vFloorWorld.xz );
        float k = smoothstep( -0.3, 0.3, min( q.x, q.y ) ) * ( 1.0 - smoothstep( 0.35, 0.6, roughness ) );
        vec3 swap = k * clr * ( sharp - wide );
        // the hanging signs and the doorway headers are tested (a loop each) only where there is a streak to hide:
        // most of the floor lies outside every lamp's reflection
        if ( abs( swap.x ) + abs( swap.y ) + abs( swap.z ) > 1e-4 )
          swap *= signsClear( vFloorWorld, rf, 1.14 * a + 0.03 ) * headsClear( vFloorWorld, rf, 1.14 * a + 0.03 );
        c = max( c + swap, 0.3 * c );
      }
#endif
    }
    return c * envMapIntensity;
  }
#endif
`;

// mip level of the mirror image at uv: how far behind the floor (in the mirrored view) the reflected surface lies,
// times the lobe's spread k, in mirror texels at that surface's depth
const MIRROR_FN = /* glsl */`
uniform sampler2D tMirror, tMirrorLogD; uniform float uMirrorK, uMirrorProj; varying vec4 vMirrorUv; varying vec3 vFloorWorld;
float floorLampR; // the floor's roughness before the concrete's grain (set ahead of roughnessmap_fragment)
float mirrorLod( const in vec2 uv, const in float k ) {
  float d = exp2( texture( tMirrorLogD, uv ).r );
  return clamp( log2( max( max( d - vMirrorUv.w, 0.0 ) * k / max( d, 0.2 ), 1.0 ) ), 0.0, 4.5 );
}
`;

const MIRROR_FRAG = /* glsl */`
#if defined( RE_IndirectSpecular )
  if ( uMirrorK > 0.001 ) {
    vec2 muv = vMirrorUv.xy / vMirrorUv.w;
    // the GGX lobe opens ~2 alpha per metre travelled
    float k = 2.0 * material.roughness * material.roughness * uMirrorProj;
    vec2 ts = 1.0 / vec2( textureSize( tMirror, 0 ) );
    // the level is averaged over a ring about as wide as the blur, so a soft background spills a little over a
    // crisp foreground's edge the way a rough reflection's lobe does
    float l0 = mirrorLod( muv, k ), rr = clamp( exp2( l0 ) * 0.5, 2.0, 12.0 ), l = l0;
    l += mirrorLod( muv + vec2( rr, 0.0 ) * ts, k ) + mirrorLod( muv - vec2( rr, 0.0 ) * ts, k );
    l += mirrorLod( muv + vec2( 0.5, 0.866 ) * rr * ts, k ) + mirrorLod( muv - vec2( 0.5, 0.866 ) * rr * ts, k );
    l += mirrorLod( muv + vec2( -0.5, 0.866 ) * rr * ts, k ) + mirrorLod( muv - vec2( -0.5, 0.866 ) * rr * ts, k );
    l /= 7.0;
    // the lobe's footprint stretches toward the viewer as the view grazes the floor (~1 / n.v): lamps reflect as
    // long streaks running down the floor, not as round discs. Five taps along the image's vertical, at the
    // across-the-view level, spaced closer than that level's footprint so they blend into one streak
    vec3 mr = textureLod( tMirror, muv, l ).rgb;
    if ( l > 0.5 ) {
      float st = clamp( 1.0 / max( dot( geometryNormal, geometryViewDir ), 0.05 ), 1.0, 4.0 );
      vec2 o = vec2( 0.0, exp2( l ) * 0.5 * ( st - 1.0 ) * ts.y );
      mr = ( 3.0 * mr + 2.0 * ( textureLod( tMirror, muv - 0.5 * o, l ).rgb + textureLod( tMirror, muv + 0.5 * o, l ).rgb )
        + textureLod( tMirror, muv - o, l ).rgb + textureLod( tMirror, muv + o, l ).rgb ) / 9.0;
    }
    // the mirror only knows what was on screen: hand back to the probe at the frame's edges
    vec2 e = smoothstep( vec2( 0.0 ), vec2( 0.06 ), muv ) * smoothstep( vec2( 1.0 ), vec2( 0.94 ), muv );
    radiance = mix( radiance, mr, e.x * e.y * uMirrorK );
  }
#endif
`;

// mirror depth -> log2 of view depth, at half size: each output texel averages the 2x2 it covers
const LOGD = {
  uniforms: { tDepth: { value: null as THREE.Texture | null }, uNF: { value: new THREE.Vector2(0.1, 100) }, uTexel: { value: new THREE.Vector2() } },
  vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDepth; uniform vec2 uNF, uTexel; varying vec2 vUv;
    float logD( vec2 uv ) {
      float z = texture( tDepth, uv ).x * 2.0 - 1.0;
      return log2( clamp( 2.0 * uNF.x * uNF.y / ( uNF.y + uNF.x - z * ( uNF.y - uNF.x ) ), 0.05, uNF.y * 0.5 ) );
    }
    void main() {
      float s = logD( vUv + uTexel * vec2( -0.5, -0.5 ) ) + logD( vUv + uTexel * vec2( 0.5, -0.5 ) )
        + logD( vUv + uTexel * vec2( -0.5, 0.5 ) ) + logD( vUv + uTexel * vec2( 0.5, 0.5 ) );
      gl_FragColor = vec4( s * 0.25, 0.0, 0.0, 1.0 );
    }`,
};

export class FloorMirror {
  rt: THREE.WebGLRenderTarget;
  private logD: THREE.WebGLRenderTarget;
  private logDMat = new THREE.ShaderMaterial({ ...LOGD, uniforms: THREE.UniformsUtils.clone(LOGD.uniforms), depthTest: false, depthWrite: false });
  private quad = new FullScreenQuad(this.logDMat);
  cam = new THREE.PerspectiveCamera();
  matrix = new THREE.Matrix4();
  uniforms = {
    tMirror: { value: null as THREE.Texture | null }, tMirrorLogD: { value: null as THREE.Texture | null },
    uMirrorMatrix: { value: this.matrix }, uMirrorK: { value: 0 }, uMirrorProj: { value: 1 },
    uProbePos: { value: new THREE.Vector3(42, 3, 19) }, uBoxMin: { value: new THREE.Vector3(0, 0, 0) }, uBoxMax: { value: new THREE.Vector3(84, 10, 84) }, uBoxOn: { value: 0 },
    /** the fixtures' worked-out reflection (no mirror): on (setLamps), and the high bays' and skylights' lens radiance */
    uLampOn: { value: 0 }, uLampL: { value: new THREE.Vector3() }, uSkyL: { value: new THREE.Vector3() },
    // the doorway headers (setHeaders); a slab that is not there lies far off, where no ray up from the floor meets it
    uHeads: { value: Array.from({ length: HEADS }, () => new THREE.Vector4(1e5, 1e5, 1e5, 1e5)) }, uHeadY: { value: new THREE.Vector2(3, 4.8) },
  };
  enabled = false;
  /** the materials carrying the floor's patch, and the copies made of them (follow) */
  private patched = new Set<THREE.Material>();
  private occluders: Occluder[] = [];
  private horizonDue = false;
  /** the bake in flight (bakeAsync), and its number: a later bake (bakeNow) makes its result stale */
  private baking: Promise<void> | null = null;
  private bakeId = 0;
  /** ms the last horizon bake took, worker start and all (look development) */
  horizonMs = 0;
  /** what hides the worked-out lamps (bakeHorizon), read through tMirrorLogD while the mirror is off; until it is baked, nothing */
  private horizon = horizonTexture(new Uint8Array(4 * 2 * 4), 1);

  constructor(w: number, h: number) {
    this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true, samples: 0 });
    this.rt.texture.minFilter = THREE.LinearMipmapLinearFilter; this.rt.texture.generateMipmaps = true;
    this.rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
    this.rt.depthTexture.minFilter = this.rt.depthTexture.magFilter = THREE.NearestFilter;
    this.logD = new THREE.WebGLRenderTarget(Math.max(1, w >> 1), Math.max(1, h >> 1), { type: THREE.HalfFloatType, depthBuffer: false });
    this.uniforms.tMirror.value = this.rt.texture;
    this.uniforms.tMirrorLogD.value = this.horizon; // the mirror is off until render() finds it on
    this.logDMat.uniforms.tDepth.value = this.rt.depthTexture;
    const { lamp, sky } = lensRadiance();
    this.uniforms.uLampL.value.set(lamp.r, lamp.g, lamp.b); this.uniforms.uSkyL.value.set(sky.r, sky.g, sky.b);
  }
  setSize(w: number, h: number) {
    w = Math.max(2, w); h = Math.max(2, h);
    this.rt.setSize(w, h); this.logD.setSize(w >> 1, h >> 1);
  }

  /** Where the store probe was captured and the box its floor reflections are corrected against. */
  setProbe(pos: THREE.Vector3, boxMin: THREE.Vector3, boxMax: THREE.Vector3) {
    const u = this.uniforms;
    u.uProbePos.value.copy(pos); u.uBoxMin.value.copy(boxMin); u.uBoxMax.value.copy(boxMax); u.uBoxOn.value = 1;
  }

  /**
   * The fixtures' worked-out reflection on or off (TierRender.floorLamps). Off, the floor's programs leave its code
   * out (FLOOR_LAMPS), so low does not spend 0.2-0.3 s compiling, twice, code it never runs (cold, D3D11). Low's
   * programs differ from every other tier's anyway (no shadows, its own tone mapping), so a switch to or from low
   * compiles no more than it did; medium, high and ultra all keep the code, so switching among them compiles nothing.
   */
  setLamps(on: boolean) {
    this.uniforms.uLampOn.value = on ? 1 : 0;
    for (const m of this.patched) this.lampDefine(m);
  }

  /**
   * What stands on the sales floor (store.ts storeOccluders, studio.ts studioOccluders): it hides the worked-out
   * reflections behind it. Its horizon is baked by bakeIfDue, once the reflections are on, so low never pays for it.
   */
  setOccluders(occ: Occluder[]) {
    this.occluders = occ; this.horizonDue = true;
  }

  /**
   * The doorway headers (store.ts storeHeaders), in plan, with their foot and top: slabs that hang over the lanes,
   * so the horizon cannot hold them; the floor tests a lamp's ray against each (headsClear). At most HEADS of them.
   */
  setHeaders(boxes: { x0: number; z0: number; x1: number; z1: number }[], y0: number, y1: number) {
    const u = this.uniforms.uHeads.value;
    if (boxes.length > HEADS) console.warn(`floor: ${boxes.length} doorway headers, ${HEADS} tested`);
    for (let i = 0; i < HEADS; i++) { const b = boxes[i]; if (b) u[i].set(b.x0, b.z0, b.x1, b.z1); else u[i].set(1e5, 1e5, 1e5, 1e5); }
    this.uniforms.uHeadY.value.set(y0, y1);
  }

  /**
   * Start baking the occluders' horizon if it is wanted and stale: in the horizon worker (bakeAsync), so its 50-110 ms
   * never hold a frame. render() calls it; the view's boot and a tier change first (horizonReady), and hold the frame
   * until it is in, so the lamps never show through what should hide them. Ultra bakes it too, though its mirror
   * replaces it: the watchdog's step down to high then finds it ready.
   */
  bakeIfDue() {
    if (!this.horizonDue || this.uniforms.uLampOn.value < 0.5 || this.baking) return;
    this.horizonDue = false;
    const id = ++this.bakeId, t0 = performance.now();
    this.baking = new Promise<void>((resolve) => bakeAsync(this.occluders, (data) => {
      if (id === this.bakeId) { this.horizonMs = performance.now() - t0; this.install(data); this.baking = null; }
      resolve();
      this.bakeIfDue(); // the occluders changed while it baked
    }));
  }

  /** Bake on this thread now if a bake is due or in flight (a view drawn without its boot hold: the dev harnesses). */
  bakeNow() {
    if (this.uniforms.uLampOn.value < 0.5 || (!this.horizonDue && !this.baking)) return;
    this.horizonDue = false; this.bakeId++; this.baking = null;
    const t0 = performance.now();
    this.install(bakeHorizon(this.occluders));
    this.horizonMs = performance.now() - t0;
  }

  private install(data: Uint8Array) {
    this.horizon.dispose();
    this.horizon = horizonTexture(data, HORIZON.n);
    if (this.uniforms.uMirrorK.value < 0.5) this.uniforms.tMirrorLogD.value = this.horizon;
  }

  /** Resolves once the horizon the lamps need is in (at once with the lamps off, or baked already). */
  horizonReady(): Promise<void> {
    this.bakeIfDue();
    return this.baking ?? Promise.resolve();
  }

  /**
   * A copy of a patched material follows setLamps too. three's clone() keeps the patches (copyPatches) but resets a
   * MeshStandardMaterial's defines, so whatever copies the floor's material (its detail levels) must call this.
   */
  follow(mat: THREE.Material) {
    if (this.patched.has(mat)) return;
    this.patched.add(mat);
    mat.addEventListener('dispose', () => this.patched.delete(mat));
    this.lampDefine(mat);
  }

  private lampDefine(m: THREE.Material) {
    const d = (m.defines ??= {}), on = this.uniforms.uLampOn.value > 0.5;
    if (('FLOOR_LAMPS' in d) === on) return;
    if (on) d.FLOOR_LAMPS = ''; else delete d.FLOOR_LAMPS;
    m.needsUpdate = true;
  }

  patch(mat: THREE.MeshStandardMaterial) {
    // the old mirror was added on top of the probe's reflection, so the floor took the probe at half strength;
    // this one replaces the probe's specular where it has an image, so the floor takes full image-based light
    mat.envMapIntensity = 1;
    this.follow(mat);
    const maps = THREE.ShaderChunk.lights_fragment_maps;
    const call = 'getIBLRadiance( geometryViewDir, geometryNormal, material.roughness )';
    const boxMaps = maps.includes(call) ? maps.replace(call, 'floorIBLRadiance( geometryViewDir, geometryNormal, material.roughness )') : maps;
    addPatch(mat, 'floor-mirror', (sh) => {
      const u = this.uniforms;
      Object.assign(sh.uniforms, { tMirror: u.tMirror, tMirrorLogD: u.tMirrorLogD, uMirrorMatrix: u.uMirrorMatrix, uMirrorK: u.uMirrorK, uMirrorProj: u.uMirrorProj, uProbePos: u.uProbePos, uBoxMin: u.uBoxMin, uBoxMax: u.uBoxMax, uBoxOn: u.uBoxOn, uLampOn: u.uLampOn, uLampL: u.uLampL, uSkyL: u.uSkyL, uHeads: u.uHeads, uHeadY: u.uHeadY });
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform mat4 uMirrorMatrix; varying vec4 vMirrorUv; varying vec3 vFloorWorld;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvec4 floorW = modelMatrix * vec4(transformed, 1.0); vFloorWorld = floorW.xyz; vMirrorUv = uMirrorMatrix * floorW;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\n' + MIRROR_FN)
        .replace('#include <envmap_physical_pars_fragment>', '#include <envmap_physical_pars_fragment>\n' + BOX_FN)
        .replace('#include <roughnessmap_fragment>', '#ifdef USE_ROUGHNESSMAP\nfloorLampR = roughness * texture2D( roughnessMap, vRoughnessMapUv ).g;\n#else\nfloorLampR = roughness;\n#endif\n#include <roughnessmap_fragment>')
        .replace('#include <lights_fragment_maps>', boxMaps)
        .replace('#include <lights_fragment_end>', MIRROR_FRAG + '\n#include <lights_fragment_end>');
    });
  }

  // Render the mirrored view. Call before the main pass; `hide` are objects that must not appear (the floor itself).
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, hide: THREE.Object3D[]) {
    this.bakeIfDue();
    // the floor reads tMirrorLogD as the mirror's depth with uMirrorK on and as the lamps' horizon with it off
    if (!this.enabled) { this.uniforms.uMirrorK.value = 0; this.uniforms.tMirrorLogD.value = this.horizon; return; }
    const c = this.cam;
    _cp.setFromMatrixPosition(camera.matrixWorld);
    _rot.extractRotation(camera.matrixWorld);
    _look.set(0, 0, -1).applyMatrix4(_rot).add(_cp);
    _up.set(0, 1, 0).applyMatrix4(_rot);
    // reflect through y = 0
    c.position.set(_cp.x, -_cp.y, _cp.z);
    _look.y = -_look.y; _up.reflect(_n);
    c.up.copy(_up); c.lookAt(_look);
    c.near = camera.near; c.far = camera.far; c.fov = camera.fov; c.aspect = camera.aspect;
    c.updateProjectionMatrix(); c.updateMatrixWorld(); c.matrixWorldInverse.copy(c.matrixWorld).invert();
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.matrix.multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    const u = this.uniforms;
    u.uMirrorProj.value = 0.5 * c.projectionMatrix.elements[5] * this.rt.height;
    for (const o of hide) o.visible = false;
    const prevRT = renderer.getRenderTarget(), prevShadow = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(this.rt);
    renderer.clear();
    renderer.render(scene, c);
    const lu = this.logDMat.uniforms;
    lu.uNF.value.set(c.near, c.far); lu.uTexel.value.set(1 / this.rt.width, 1 / this.rt.height);
    renderer.setRenderTarget(this.logD);
    this.quad.render(renderer);
    renderer.setRenderTarget(prevRT);
    renderer.shadowMap.autoUpdate = prevShadow;
    for (const o of hide) o.visible = true;
    u.uMirrorK.value = 1; u.tMirrorLogD.value = this.logD.texture;
  }
  dispose() { this.rt.depthTexture?.dispose(); this.rt.dispose(); this.logD.dispose(); this.logDMat.dispose(); this.quad.dispose(); this.horizon.dispose(); }
}

// the horizon's texture: its eight layers of n x n, four across and two down (bakeHorizon)
function horizonTexture(data: Uint8Array, n: number) {
  const t = new THREE.DataTexture(data, 4 * n, 2 * n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.needsUpdate = true;
  return t;
}
