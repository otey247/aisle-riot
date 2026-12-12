// Dev harness for the skinned kids: stages contestants with hand-set state, renders stills, times frames.
//   node tools/build.mjs tools/chars-harness.ts out/chars.html --dev   then serve out/ and drive it (tools/chars-capture.cjs)
// URL: ?q=<tier>  ?kids=off|stress|<pack>,<pack>,... (see kids/pack.ts)
import { View } from '../src/client/gfx/view';
import { World } from '../src/sim/world';
import { defaultSettings, defaultProfile } from '../src/client/settings';
import { assets } from '../src/client/assets';
import { kidLib } from '../src/client/gfx/kids/pack';
import { REST_PLAIN, FACE_PRESETS } from '../src/client/gfx/kids/kid';
import { setSss, RECIPE } from '../src/client/gfx/kids/look';
import { KidDyn } from '../src/client/gfx/kids/dyn';
import { CONTESTANTS } from '../src/sim/defs';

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
  W.kidLook = { REST_PLAIN, FACE_PRESETS, setSss, RECIPE }; // live look tuning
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
  // ---------- motion checks (fix round) ----------
  // Yaw of the pelvis (legs), chest (spine_03) and head about the vertical, from each bone's bind-pose forward
  // (+Z of the pack), in degrees; null while lying (a forward that points up or down has no yaw).
  const fwdCache = new WeakMap<any, Map<string, number[]>>();
  const bindFwd = (k: any, name: string): number[] | null => {
    let m = fwdCache.get(k);
    if (!m) { m = new Map(); fwdCache.set(k, m); }
    if (m.has(name)) return m.get(name)!;
    const mesh = k.lod0[0] ?? k.lod1[0], sk = mesh?.skeleton;
    if (!sk) return null;
    const i = sk.bones.findIndex((b: any) => b.name === name);
    if (i < 0) return null;
    const M = sk.boneInverses[i].clone().invert(), e = M.elements;
    // rotation part of the bind matrix (columns normalised), then its inverse applied to +Z
    const c0 = [e[0], e[1], e[2]], c1 = [e[4], e[5], e[6]], c2 = [e[8], e[9], e[10]];
    const nrm = (v: number[]) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return v.map(x => x / l); };
    const a = nrm(c0), b = nrm(c1), c = nrm(c2);
    const f = [a[2], b[2], c[2]]; // R^T * (0,0,1)
    m.set(name, f);
    return f;
  };
  const yawOf = (k: any, name: string): number | null => {
    const b = k.bones.get(name), f = bindFwd(k, name);
    if (!b || !f) return null;
    const qs = k.scene.getWorldQuaternion(new (k.scene.quaternion.constructor)()).invert();
    const q = b.getWorldQuaternion(new (b.quaternion.constructor)()).premultiply(qs);
    const v = new (b.position.constructor)(f[0], f[1], f[2]).applyQuaternion(q);
    if (Math.abs(v.y) > 0.85) return null;
    return Math.atan2(v.x, v.z) * 180 / Math.PI;
  };
  const wrapDeg = (d: number) => ((d + 540) % 360) - 180;
  W.kidAng = (id: number) => {
    const k = V.actors.rigs[id].kid; if (!k?.live) return null;
    const p = yawOf(k, 'pelvis'), c = yawOf(k, 'spine_03'), h = yawOf(k, 'head');
    if (p === null || c === null || h === null) return null;
    return { headLegs: wrapDeg(h - p), chestLegs: wrapDeg(c - p), headChest: wrapDeg(h - c), legs: p };
  };
  // A bot match for `secs`, every live kid every frame: how often the head (or chest) is twisted past the limits
  // against the legs. ok is false when any head-to-legs twist passes 100 degrees.
  W.spinCheck = (secs = 60, watch = 0) => {
    for (const sh of w.shoppers) sh.bot = true;
    view.setMode('chase');
    let frames = 0, head100 = 0, head110 = 0, chest100 = 0, maxHead = 0, maxChest = 0;
    const hit = new Set<number>(), worst: any[] = [];
    for (let i = 0; i < secs * 60; i++) {
      view.interp.pre(w); w.step();
      for (const e of w.events) view.event(e, w, watch);
      view.interp.blend(w, 1); view.camYaw = w.shoppers[watch].yaw; view.camPitch = 0.28;
      view.render(w, watch, watch, 1 / 60, false);
      for (const r of V.actors.rigs) {
        const a = W.kidAng(r.id); if (!a) continue;
        frames++;
        const hh = Math.abs(a.headLegs), cc = Math.abs(a.chestLegs);
        if (hh > 100) head100++; if (hh > 110) head110++; if (cc > 100) chest100++;
        if (hh > 110 || cc > 100) hit.add(r.id);
        if (hh > maxHead) { maxHead = hh; worst.push({ t: i, id: r.id, state: w.shoppers[r.id].state, sp: +w.shoppers[r.id].speed.toFixed(2), head: +hh.toFixed(0), chest: +cc.toFixed(0) }); }
        maxChest = Math.max(maxChest, cc);
      }
    }
    return { ok: maxHead <= 100, frames, head100, head110, chest100, maxHead: +maxHead.toFixed(1), maxChest: +maxChest.toFixed(1), kidsHit: hit.size, worst: worst.slice(-4) };
  };
  // Largest single-frame change of any bone's local rotation (degrees) on kid id, and which bone.
  const lastQ = new WeakMap<any, Float32Array>();
  W.boneDelta = (id: number) => {
    const k = V.actors.rigs[id].kid; if (!k) return null;
    const bones = [...k.bones.values()] as any[];
    let prev = lastQ.get(k); const cur = new Float32Array(bones.length * 4);
    bones.forEach((b, i) => b.quaternion.toArray(cur, i * 4));
    let max = 0, which = '';
    if (prev) for (let i = 0; i < bones.length; i++) {
      const a = cur.subarray(i * 4, i * 4 + 4), b = prev.subarray(i * 4, i * 4 + 4);
      const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]) / (Math.hypot(a[0], a[1], a[2], a[3]) * Math.hypot(b[0], b[1], b[2], b[3]) || 1);
      const ang = 2 * Math.acos(Math.min(1, d)) * 180 / Math.PI;
      if (ang > max) { max = ang; which = bones[i].name; }
    }
    lastQ.set(k, cur);
    return { max: +max.toFixed(1), bone: which };
  };
  // Drive staged shopper id by hand for n frames: f(i, s) may change its state each frame (speed, yaw, aim...),
  // the shopper moves along moveYaw at its speed. Returns per-frame records: the biggest bone change and the
  // planted-foot speed over the floor.
  W.drive = (id: number, n: number, f: (i: number, s: any) => void, dt = 1 / 60) => {
    const s = w.shoppers[id], k = V.actors.rigs[id].kid;
    const out: any[] = [];
    let pf: any = null;
    for (let i = 0; i < n; i++) {
      view.interp.pre(w);
      f(i, s);
      const ddt = dt;
      s.x += Math.cos(s.moveYaw) * s.speed * ddt; s.y += Math.sin(s.moveYaw) * s.speed * ddt;
      view.interp.blend(w, 1);
      followCam();
      view.render(w, 0, 0, ddt, false);
      const bd = W.boneDelta(id);
      const rec: any = { i, d: bd?.max ?? 0, bone: bd?.bone ?? '' };
      if (k?.live) {
        const fp = ['ball_l', 'ball_r'].map(n2 => { const b = k.bones.get(n2); return b ? b.getWorldPosition(new (b.position.constructor)()) : null; });
        if (fp[0] && fp[1]) {
          const lo = fp[0].y < fp[1].y ? 0 : 1;
          rec.footY = +fp[lo].y.toFixed(3);
          if (pf && ddt > 0) {
            const a = fp[lo], b = pf[lo];
            rec.slip = Math.hypot(a.x - b.x, a.z - b.z) / ddt;
            rec.lo = lo;
          }
          pf = fp;
        }
        const a = W.kidAng(id); if (a) { rec.head = +a.headLegs.toFixed(1); rec.chest = +a.chestLegs.toFixed(1); }
      }
      out.push(rec);
    }
    return out;
  };
  // Median planted-foot speed (m/s) for a shopper moving at v along moveYaw while facing yaw: the lower foot's
  // speed over the floor on frames where it is within 2.5 cm of its lowest point (the stance phase).
  W.footSlip = (id: number, v: number, relDeg: number, secs = 3, extra: any = {}) => {
    const s = w.shoppers[id];
    const yaw = s.yaw, rel = relDeg * Math.PI / 180;
    const recs = W.drive(id, Math.round(secs * 60), (_i: number, sh: any) => { Object.assign(sh, { speed: v, yaw, aimYaw: yaw, moveYaw: yaw + rel, state: 'foot' }, extra); });
    const used = recs.slice(60).filter((r: any) => r.slip !== undefined);
    const minY = Math.min(...used.map((r: any) => r.footY));
    const st = used.filter((r: any) => r.footY < minY + 0.025).map((r: any) => r.slip).sort((a: number, b: number) => a - b);
    const med = st.length ? st[st.length >> 1] : NaN;
    const maxD = Math.max(...recs.slice(30).map((r: any) => r.d));
    return { v, relDeg, plantedMed: +med.toFixed(3), ratio: +(med / Math.max(0.01, v)).toFixed(2), stanceFrames: st.length, maxBoneDeg: maxD, maxHead: Math.max(...recs.slice(30).map((r: any) => Math.abs(r.head ?? 0))) };
  };
  // Hit-stop: run frames normally, then n frames at dt = 0; returns the largest change of any bone (deg) during
  // the frozen frames (0 means the pose holds).
  W.holdCheck = (id: number, setup: (s: any) => void, n = 15, warm = 60) => {
    const s = w.shoppers[id];
    W.drive(id, warm, (_i: number, sh: any) => setup(sh));
    const k = V.actors.rigs[id].kid;
    const bones = [...k.bones.values()] as any[];
    const q0 = bones.map(b => b.quaternion.clone());
    let worst = 0, which = '';
    const recs = W.drive(id, n, (_i: number, sh: any) => setup(sh), 0);
    // exact comparison first: the mixer's quaternions are not quite unit length, so angleTo() of a quaternion with
    // itself reads about half a degree
    bones.forEach((b, i) => { const ang = b.quaternion.equals(q0[i]) ? 0 : b.quaternion.clone().normalize().angleTo(q0[i].clone().normalize()) * 180 / Math.PI; if (ang > worst) { worst = ang; which = b.name; } });
    void recs; void s;
    return { frozenFrames: n, maxDriftDeg: +worst.toFixed(2), bone: which };
  };
  // Lowest point of the hands (finger tips included) against the floor, metres; over n frames of the given setup.
  W.handFloor = (id: number, n: number, setup: (i: number, s: any) => void) => {
    const k = V.actors.rigs[id].kid; let min = 9, at = -1, bone = '';
    const names = [...k.bones.keys()].filter((x: string) => /^(hand|thumb|index|middle|ring|pinky)_/.test(x));
    for (let i = 0; i < n; i++) {
      W.drive(id, 1, (_j: number, sh: any) => { setup(i, sh); });
      for (const nm of names) { const b = k.bones.get(nm); const p = b.getWorldPosition(new (b.position.constructor)()); if (p.y < min) { min = p.y; at = i; bone = nm; } }
    }
    return { min: +min.toFixed(3), at, bone };
  };
  // ---------- second pass: secondary motion, rigid props, gunk, memory ----------
  W.KidDyn = KidDyn;
  // the locker's jersey colour on contestant 0 (what main.ts's applyOutfit sets from the chosen outfit)
  W.outfitHue = (hue: number) => { CONTESTANTS[0].hue = hue; };
  W.dynInfo = () => V.actors.rigs.map((r: any) => (r.kid ? { id: r.id, pack: r.kid.pack.name, live: r.kid.live, ...r.kid.dyn.info } : null)).filter(Boolean);
  // CPU cost of secondary motion: n frames of a bot match, ms per frame for all kids together (update calls a frame)
  W.dynBench = (n = 600, watch = 0, dt = 1 / 60) => {
    for (const sh of w.shoppers) sh.bot = true;
    view.setMode('chase');
    KidDyn.profile = true; KidDyn.ms = 0; KidDyn.calls = 0;
    let peak = 0;
    for (let i = 0; i < n; i++) {
      view.interp.pre(w); w.step();
      for (const e of w.events) view.event(e, w, watch);
      view.interp.blend(w, 1); view.camYaw = w.shoppers[watch].yaw; view.camPitch = 0.28;
      const m0 = KidDyn.ms;
      view.render(w, watch, watch, dt, false);
      peak = Math.max(peak, KidDyn.ms - m0);
    }
    KidDyn.profile = false;
    return { frames: n, msPerFrame: +(KidDyn.ms / n).toFixed(4), peakMs: +peak.toFixed(3), callsPerFrame: +(KidDyn.calls / n).toFixed(1) };
  };
  // Worst case for secondary motion: all 16 in view within 10 m, running on the spot and turning, so every kid is
  // simulated every frame. ms per frame for all kids together.
  W.dynWorst = (n = 600, dt = 1 / 60) => {
    const ids = [...Array(16).keys()];
    W.stage(ids, 0.8); const s0 = w.shoppers[8]; W.cam(s0.x - 0.4, s0.y + 7.5, 2.2, s0.x - 0.4, s0.y, 0.8, 80);
    for (const sh of w.shoppers) { sh.speed = 5; sh.moveYaw = sh.yaw; }
    W.frames(60);
    KidDyn.profile = true; KidDyn.ms = 0; KidDyn.calls = 0;
    let peak = 0;
    for (let i = 0; i < n; i++) { const m0 = KidDyn.ms; for (const sh of w.shoppers) { sh.yaw += 0.02; sh.aimYaw = sh.moveYaw = sh.yaw; } W.frames(1, dt); peak = Math.max(peak, KidDyn.ms - m0); }
    KidDyn.profile = false;
    return { frames: n, msPerFrame: +(KidDyn.ms / n).toFixed(4), peakMs: +peak.toFixed(3), callsPerFrame: +(KidDyn.calls / n).toFixed(1) };
  };
  // Parts that must ride rigidly on their parent bone (hats, boxes, bags, rings): the largest angle (degrees) any
  // of them turns away from its bind rotation relative to the parent over a bot match, per bone name. 0 = rigid.
  const RIGID = /^(hat|robot_box|pack_bag|duck_ring(_\d+)?)$/;
  W.rigidCheck = (secs = 20, watch = 0) => {
    for (const sh of w.shoppers) sh.bot = true;
    view.setMode('chase');
    const track: { b: any; q0: any; name: string; pack: string }[] = [];
    for (const r of V.actors.rigs) if (r.kid?.live) for (const [name, b] of r.kid.bones) if (RIGID.test(name)) track.push({ b, q0: null, name, pack: r.kid.pack.name });
    const worst: Record<string, number> = {};
    for (let i = 0; i < secs * 60; i++) {
      view.interp.pre(w); w.step();
      for (const e of w.events) view.event(e, w, watch);
      view.interp.blend(w, 1); view.camYaw = w.shoppers[watch].yaw; view.camPitch = 0.28;
      view.render(w, watch, watch, 1 / 60, false);
      for (const t of track) {
        if (!t.q0) { t.q0 = t.b.quaternion.clone(); continue; }
        const ang = t.b.quaternion.equals(t.q0) ? 0 : t.b.quaternion.angleTo(t.q0) * 180 / Math.PI;
        const key = t.pack + ':' + t.name;
        if (!(key in worst) || ang > worst[key]) worst[key] = +ang.toFixed(3);
      }
    }
    return { tracked: track.length, worstDeg: worst };
  };
  // Spring chains over a bot match, as solved: the largest angle off the rest direction per chain kind (must stay
  // inside the cone), the largest tip offset (m), how far a tail's tip stays behind the pelvis (m, least), any NaN.
  // dt is the frame step (1/60, or 1/10 for the low-frame-rate test).
  W.springCheck = (secs = 20, watch = 0, dt = 1 / 60) => {
    for (const sh of w.shoppers) sh.bot = true;
    view.setMode('chase');
    const kids = V.actors.rigs.map((r: any) => r.kid).filter((k: any) => k?.live && k.dyn.info.chains.length);
    const maxAng: Record<string, number> = {};
    let maxTip = 0, nan = 0, samples = 0, tailBehindMin = 9;
    const stepN = Math.max(1, Math.round(dt * 60)), hold = Math.max(1, Math.round(1 / (60 * dt))); // slow motion: a tick every few frames
    for (let i = 0; i < secs / dt; i++) {
      if (i % hold === 0) for (let j = 0; j < stepN; j++) { view.interp.pre(w); w.step(); for (const e of w.events) view.event(e, w, watch); }
      view.interp.blend(w, 1); view.camYaw = w.shoppers[watch].yaw; view.camPitch = 0.28;
      view.render(w, watch, watch, dt, false);
      for (const k of kids) for (const d of k.dyn.debug()) {
        samples++;
        if (!isFinite(d.ang) || !isFinite(d.tip)) { nan++; continue; }
        const kind = d.name.replace(/(_[lr])?_\d+$/, '');
        maxAng[kind] = Math.max(maxAng[kind] ?? 0, +d.ang.toFixed(1)); maxTip = Math.max(maxTip, d.tip);
        if (d.name.startsWith('tail')) tailBehindMin = Math.min(tailBehindMin, d.behind);
      }
      for (const k of kids) for (const b of k.bones.values()) if (!isFinite(b.quaternion.x + b.quaternion.w)) nan++;
    }
    return { kids: kids.length, samples, maxAngDeg: maxAng, maxTipM: +maxTip.toFixed(3), tailBehindMinM: +tailBehindMin.toFixed(3), nan };
  };
  // Frame time and program count round an event: draws `before` frames, runs fn, draws `after` frames one by one
  W.spike = (fn: () => void, before = 30, after = 30) => {
    const R = V.renderer ?? view.renderer;
    const one = () => { const t0 = performance.now(); view.interp.blend(w, 1); view.render(w, 0, 0, 1 / 60, false); R.getContext().finish(); return performance.now() - t0; };
    const pre: number[] = []; for (let i = 0; i < before; i++) pre.push(one());
    const p0 = R.info.programs.length;
    fn();
    const post: number[] = []; for (let i = 0; i < after; i++) post.push(one());
    const med = (a: number[]) => a.slice().sort((x, y) => x - y)[a.length >> 1];
    return { medBefore: +med(pre).toFixed(2), first: +post[0].toFixed(2), second: +post[1].toFixed(2), maxAfter: +Math.max(...post).toFixed(2), programsBefore: p0, programsAfter: R.info.programs.length };
  };
  // GPU memory: renderer counts, and the bytes of every texture the kids' materials hold (RGBA8, with mips)
  W.mem = () => {
    const R = V.renderer ?? view.renderer;
    const seen = new Map<string, number>();
    for (const r of V.actors.rigs) if (r.kid) r.kid.holder.traverse((o: any) => {
      if (!o.isMesh) return;
      for (const m of [o.material, ...(r.kid.swaps ?? []).filter((x: any) => x.mesh === o).flatMap((x: any) => [x.clean, x.own])]) {
        for (const v of Object.values(m ?? {})) {
          const t = v as any;
          if (!t || !t.isTexture || !t.image) continue;
          const wd = t.image.width ?? 0, ht = t.image.height ?? 0;
          seen.set(t.source.uuid, wd * ht * 4 * (t.generateMipmaps === false ? 1 : 4 / 3));
        }
      }
    });
    let bytes = 0; for (const b of seen.values()) bytes += b;
    const heap = (performance as any).memory?.usedJSHeapSize ?? 0;
    return { kidTextures: seen.size, kidTextureMiB: +(bytes / 1048576).toFixed(1), geometries: R.info.memory.geometries, textures: R.info.memory.textures, programs: R.info.programs.length, heapMiB: +(heap / 1048576).toFixed(1) };
  };

  // ---------- final fix round: the seat and rise of the leg garments, measured on the posed mesh ----------
  // Cloth vertices of kid id at LOD lod, as posed right now, taken back into the pelvis bone's bind frame (a
  // vertex that is rigid on the pelvis reads its bind position): [bx, by, bz, u, v, px, py, pz] per vertex, and the
  // triangles. three's own CPU skinning (SkinnedMesh.getVertexPosition), so it is what the GPU draws.
  W.clothPosed = (id: number, lod = 0) => {
    const k = V.actors.rigs[id].kid; if (!k) return null;
    const mesh = (lod ? k.lod1 : k.lod0).find((m: any) => /cloth/.test(m.material.name || '') || /cloth/.test(m.name || ''));
    if (!mesh) return null;
    k.holder.updateWorldMatrix(true, true);
    const sk = mesh.skeleton, pi = sk.bones.findIndex((b: any) => b.name === 'pelvis');
    const M = new (mesh.matrixWorld.constructor)().copy(mesh.matrixWorld).invert().multiply(sk.bones[pi].matrixWorld).multiply(sk.boneInverses[pi]).invert();
    const pos = mesh.geometry.getAttribute('position'), uv = mesh.geometry.getAttribute('uv'), n = pos.count;
    const out = new Float32Array(n * 8), v = new (k.holder.position.constructor)();
    for (let i = 0; i < n; i++) {
      mesh.getVertexPosition(i, v); v.applyMatrix4(M);
      out.set([pos.getX(i), pos.getY(i), pos.getZ(i), uv.getX(i), uv.getY(i), v.x, v.y, v.z], i * 8);
    }
    return { name: k.pack.name, verts: Array.from(out, x => +x.toFixed(4)), index: Array.from(mesh.geometry.index.array as ArrayLike<number>) };
  };
  document.getElementById('boot')?.remove();
  W.ready = true;
})();
