// Dev harness for the skinned kids: stages contestants with hand-set state, renders stills, times frames.
//   node tools/build.mjs tools/chars-harness.ts out/chars.html --dev   then serve out/ and drive it (tools/chars-capture.cjs)
// URL: ?q=<tier>  ?kids=off|stress (see kids/pack.ts)
import { View } from '../src/client/gfx/view';
import { World } from '../src/sim/world';
import { defaultSettings, defaultProfile } from '../src/client/settings';
import { assets } from '../src/client/assets';
import { kidLib } from '../src/client/gfx/kids/pack';
import { REST_PLAIN, REST_BAKED } from '../src/client/gfx/kids/kid';
import { setSss, RECIPE } from '../src/client/gfx/kids/look';

(async () => {
  await Promise.all([document.fonts.load('40px Anton'), document.fonts.load('600 40px "Barlow Condensed"'), document.fonts.load('40px "Inter Tight"')]);
  await assets.init();
  const q = new URLSearchParams(location.search);
  const s = defaultSettings();
  s.quality = (q.get('q') as any) || 'high';
  const view = new View(document.getElementById('app')!, s);
  const W = window as any;
  const V = view as any;
  let w = new World({ mode: 'toyrun', seed: 7, duration: 600, shoppers: 16, humans: [], skill: 0.6, skipIntro: true });
  view.setWorld(w, 0, defaultProfile());
  W.view = view; W.kidLib = kidLib;
  W.kidLook = { REST_PLAIN, REST_BAKED, setSss, RECIPE }; // live look tuning
  Object.defineProperty(W, 'world', { get: () => w });
  W.rig = (i: number) => V.actors.rigs[i];
  W.ev = (e: any) => view.event(e, w, 0);
  W.live = () => V.actors.rigs.map((r: any) => (r.kid ? (r.kid.live ? 'L' : 'c') : '-')).join('');
  // render until every contestant that has a pack wears it (loads, warms shaders, swaps)
  W.warm = async (maxMs = 30000) => {
    const want = V.actors.rigs.filter((r: any) => kidLib.nameFor(r.id)).length;
    const t0 = performance.now();
    while (performance.now() - t0 < maxMs) {
      view.render(w, 0, 0, 1 / 60, false);
      if (V.actors.rigs.filter((r: any) => r.kid?.live).length >= want) break;
      await new Promise(r => setTimeout(r, 30));
    }
    return { want, live: W.live(), ms: Math.round(performance.now() - t0) };
  };
  W.newMatch = (mode = 'toyrun', seed = 7) => {
    w = new World({ mode: mode as any, seed, duration: 600, shoppers: 16, humans: [], skill: 0.6, skipIntro: true });
    view.setWorld(w, 0, defaultProfile());
    return w.ms.phase;
  };
  // a clear strip of floor near the middle of the store
  const clear = (x0: number, y0: number, x1: number, y1: number) => !w.map.solids.some((o: any) => o.x1 > x0 && o.x0 < x1 && o.y1 > y0 && o.y0 < y1);
  W.strip = (len: number, depth = 3) => { for (let r = 0; r < 40; r++) for (const [dx, dy] of [[0, r], [0, -r], [r, 0], [-r, 0], [r, r], [-r, -r], [r, -r], [-r, r]]) { const cx = 42 + dx, cy = 42 + dy; if (clear(cx - len / 2 - 1, cy - depth, cx + len / 2 + 1, cy + depth)) return [cx, cy]; } return [42, 42]; };
  // line up the given shoppers along x facing yaw; everyone else parked out of sight
  W.stage = (ids: number[], gap = 1.5, yaw = Math.PI / 2) => {
    const [cx, cy] = W.strip(ids.length * gap + 2);
    w.shoppers.forEach((sh, i) => {
      const k = ids.indexOf(i);
      Object.assign(sh, { x: k >= 0 ? cx + (k - (ids.length - 1) / 2) * gap : -40 - i, y: k >= 0 ? cy : -40, z: 0, vx: 0, vy: 0, vz: 0, kx: 0, ky: 0, yaw, aimYaw: yaw, moveYaw: yaw, speed: 0, state: 'foot', stun: 0, protect: 0, act: null, gadget: null, hands: false, tote: [], downT: 0, tackleT: 0, tauntT: 0, charge: 0, comboT: 0, atkKind: '', atkT: 0, dodgeT: 0, vaultT: 0, brace: false, aiming: false, bot: false });
      if (sh.cartId >= 0 && w.carts[sh.cartId]) { const c = w.carts[sh.cartId]; if (c.driver === sh.id) c.driver = -1; }
    });
    w.carts.forEach((c, i) => { c.x = -60 - i * 2; c.y = -60; c.vx = c.vy = 0; c.speed = 0; });
    view.interp.reset(w);
    return [cx, cy];
  };
  W.cam = (px: number, py: number, pz: number, lx: number, ly: number, lz: number, fov = 45) => { view.setMode('still'); Object.assign(view.still, { px, py, pz, lx, ly, lz, fov }); };
  // still camera on shopper id: d metres away at angle side from its facing, eye height h, looking at height lz
  W.look = (id: number, d = 3.2, side = 0.9, h = 1.5, lz = 0.85, fov = 40) => { const sh = w.shoppers[id]; const a = sh.yaw + side; W.cam(sh.x + Math.cos(a) * d, sh.y + Math.sin(a) * d, h, sh.x, sh.y, lz, fov); };
  // draw n frames without stepping the simulation (hand-set state); dt drives the animation
  W.frames = (n: number, dt = 1 / 60) => { view.interp.blend(w, 1); for (let i = 0; i < n; i++) view.render(w, 0, 0, dt, false); };
  // step the simulation n ticks (events to the view) drawing every frame
  W.play = (n: number, watch = 0, every = 1) => {
    for (let i = 0; i < n; i++) {
      view.interp.pre(w); w.step();
      for (const e of w.events) view.event(e, w, watch);
      if (i % every === every - 1) { view.interp.blend(w, 1); view.render(w, watch, watch, every / 60, false); }
    }
  };
  // follow camera: a still camera that tracks shopper follow.id from a fixed offset (relative to its facing when rel)
  W.follow = { id: -1, d: 3.4, side: 0.9, h: 1.6, lz: 0.85, fov: 40, rel: true, yaw0: 0 };
  const followCam = () => {
    const f = W.follow; if (f.id < 0) return;
    const p = view.interp.shoppers[f.id]; const a = (f.rel ? p.yaw : f.yaw0) + f.side;
    view.setMode('still'); Object.assign(view.still, { px: p.x + Math.cos(a) * f.d, py: p.y + Math.sin(a) * f.d, pz: p.z + f.h, lx: p.x, ly: p.y, lz: p.z + f.lz, fov: f.fov });
  };
  // step and draw every frame until pred(world) returns something (or maxSecs pass); the follow camera tracks
  W.playUntil = (pred: (m: World) => any, maxSecs = 60, watch = 0) => {
    for (let i = 0; i < maxSecs * 60; i++) {
      view.interp.pre(w); w.step();
      for (const e of w.events) view.event(e, w, watch);
      view.interp.blend(w, 1); followCam();
      view.render(w, watch, watch, 1 / 60, false);
      const r = pred(w); if (r !== undefined && r !== null && r !== false) return r;
    }
    return null;
  };
  W.bots = (on = true) => { for (const sh of w.shoppers) sh.bot = on; };
  // step the simulation without drawing
  W.skip =(secs: number) => { for (let i = 0; i < secs * 60; i++) { view.interp.pre(w); w.step(); for (const e of w.events) view.event(e, w, 0); } view.interp.blend(w, 1); };
  W.chase = (id: number, yawOff = 0, pitch = 0.25) => { view.setMode('chase'); view.camYaw = w.shoppers[id].yaw + yawOff; view.camPitch = pitch; for (let i = 0; i < 10; i++) view.render(w, id, id, 1 / 30, false); };
  // CPU timing: n frames of a running bot match with the chase camera on `watch`; actors.update and the whole view.render
  W.time = (n = 600, watch = 0) => {
    for (const sh of w.shoppers) sh.bot = true;
    const A = V.actors, orig = A.update;
    let acc = 0;
    A.update = function (...args: any[]) { const t0 = performance.now(); orig.apply(A, args); acc += performance.now() - t0; };
    const act: number[] = [], tot: number[] = [];
    view.setMode('chase');
    for (let i = 0; i < n; i++) {
      view.interp.pre(w); w.step();
      for (const e of w.events) view.event(e, w, watch);
      view.interp.blend(w, 1);
      view.camYaw = w.shoppers[watch].yaw; view.camPitch = 0.28;
      acc = 0;
      const t0 = performance.now();
      view.render(w, watch, watch, 1 / 60, false);
      tot.push(performance.now() - t0); act.push(acc);
    }
    A.update = orig;
    const st = (a: number[]) => { const b = a.slice(60).sort((x, y) => x - y); const m = b.reduce((s2, x) => s2 + x, 0) / b.length; return { mean: +m.toFixed(3), p50: +b[b.length >> 1].toFixed(3), p95: +b[Math.floor(b.length * 0.95)].toFixed(3), max: +b[b.length - 1].toFixed(3) }; };
    const inf = view.info();
    return { live: W.live(), actors: st(act), render: st(tot), calls: inf.calls, tris: inf.tris, quality: view.quality };
  };
  // CPU cost of the cast, paced by requestAnimationFrame so the GPU never backs up into the timings:
  // actors.update per frame, plus the draw-side cost of the actors group from alternating frames with it hidden.
  W.split = async (n = 600, watch = 0, paced = true) => {
    for (const sh of w.shoppers) sh.bot = true;
    const A = V.actors, orig = A.update;
    let acc = 0;
    A.update = function (...args: any[]) { const t0 = performance.now(); orig.apply(A, args); acc += performance.now() - t0; };
    const up: number[] = [], on: number[] = [], off: number[] = [], gap: number[] = [];
    view.setMode('chase');
    let last = performance.now();
    for (let i = 0; i < n; i++) {
      if (paced) await new Promise(r => requestAnimationFrame(r));
      const now = performance.now(); gap.push(now - last); last = now;
      view.interp.pre(w); w.step();
      for (const e of w.events) view.event(e, w, watch);
      view.interp.blend(w, 1);
      view.camYaw = w.shoppers[watch].yaw; view.camPitch = 0.28;
      const hide = (i & 1) === 1;
      A.group.visible = !hide;
      acc = 0;
      const t0 = performance.now();
      view.render(w, watch, watch, 1 / 60, false);
      const t = performance.now() - t0 - acc;
      if (i >= 60) { up.push(acc); (hide ? off : on).push(t); }
    }
    A.group.visible = true; A.update = orig;
    const mean = (a: number[]) => a.reduce((s2, x) => s2 + x, 0) / a.length;
    const pct = (a: number[], q: number) => { const b = a.slice().sort((x, y) => x - y); return b[Math.floor(b.length * q)]; };
    const r3 = (x: number) => +x.toFixed(3);
    return { live: W.live(), frames: up.length, update: { mean: r3(mean(up)), p95: r3(pct(up, 0.95)) }, drawShown: r3(mean(on)), drawHidden: r3(mean(off)), drawCost: r3(mean(on) - mean(off)), totalKids: r3(mean(up) + mean(on) - mean(off)), frameGap: r3(mean(gap)), quality: view.quality };
  };
  // where a skinned kid's update goes: wraps its stages, runs a live match for n frames, returns ms per frame (all kids)
  W.kidBench = (n = 300, watch = 0) => {
    for (const sh of w.shoppers) sh.bot = true;
    const kids = V.actors.rigs.map((r: any) => r.kid).filter((k: any) => k && k.live);
    const parts = ['choose', 'blend', 'flinches', 'post', 'faceUpdate', 'holderPose', 'updateBounds'];
    const acc: Record<string, number> = { mixer: 0, total: 0 };
    const undo: (() => void)[] = [];
    for (const k of kids) {
      for (const p of parts) {
        const f = k[p]; acc[p] = 0;
        k[p] = function (...a: any[]) { const t0 = performance.now(); const r = f.apply(k, a); acc[p] += performance.now() - t0; return r; };
        undo.push(() => { delete k[p]; });
      }
      const mu = k.mixer.update; k.mixer.update = function (d: number) { const t0 = performance.now(); const r = mu.call(k.mixer, d); acc.mixer += performance.now() - t0; return r; };
      undo.push(() => { delete k.mixer.update; });
      const up = k.update; k.update = function (c: any) { const t0 = performance.now(); const r = up.call(k, c); acc.total += performance.now() - t0; return r; };
      undo.push(() => { delete k.update; });
    }
    view.setMode('chase');
    for (let i = 0; i < n; i++) {
      view.interp.pre(w); w.step();
      for (const e of w.events) view.event(e, w, watch);
      view.interp.blend(w, 1); view.camYaw = w.shoppers[watch].yaw; view.camPitch = 0.28;
      view.render(w, watch, watch, 1 / 60, false);
    }
    for (const u of undo) u();
    const out: Record<string, number> = {};
    for (const k2 of Object.keys(acc)) out[k2] = +(acc[k2] / n).toFixed(3);
    return { kids: kids.length, perFrameMs: out };
  };
  document.getElementById('boot')?.remove();
  W.ready = true;
})();
