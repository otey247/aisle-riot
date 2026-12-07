// Dev harness for the brawling animations: stages kids in a row with hand-set state and renders stills.
import { View } from '../src/client/gfx/view';
import { World } from '../src/sim/world';
import { defaultSettings, defaultProfile } from '../src/client/settings';

(async () => {
  await Promise.all([document.fonts.load('40px Anton'), document.fonts.load('600 40px "Barlow Condensed"'), document.fonts.load('40px "Inter Tight"')]);
  const q = new URLSearchParams(location.search);
  const s = defaultSettings();
  s.quality = (q.get('q') as any) || 'medium';
  const view = new View(document.getElementById('app')!, s);
  const w = new World({ mode: 'toyrun', seed: 7, duration: 600, shoppers: 16, humans: [], skill: 0.6, skipIntro: true });
  view.setWorld(w, 0, defaultProfile());
  const W = window as any;
  W.view = view; W.world = w;
  const V = view as any;
  // find a clear strip of floor (len along x, 5 m deep) near the middle of the store
  const clear = (x0: number, y0: number, x1: number, y1: number) => !w.map.solids.some((o: any) => o.x1 > x0 && o.x0 < x1 && o.y1 > y0 && o.y0 < y1);
  W.strip = (len: number) => { for (let r = 0; r < 40; r++) for (const [dx, dy] of [[0, r], [0, -r], [r, 0], [-r, 0], [r, r], [-r, -r], [r, -r], [-r, r]]) { const cx = 42 + dx, cy = 42 + dy; if (clear(cx - len / 2 - 1, cy - 3, cx + len / 2 + 1, cy + 3)) return [cx, cy]; } return [42, 42]; };
  // line up the first n shoppers along x, facing south (+y); everyone else is parked out of sight
  W.stage = (n: number, gap = 1.5, yaw = Math.PI / 2) => {
    const [cx, cy] = W.strip(n * gap + 2);
    w.shoppers.forEach((sh, i) => {
      Object.assign(sh, { x: i < n ? cx + (i - (n - 1) / 2) * gap : -40 - i, y: i < n ? cy : -40, z: 0, vx: 0, vy: 0, vz: 0, yaw, aimYaw: yaw, speed: 0, state: 'foot', stun: 0, protect: 0, act: null, gadget: null, hands: false, tote: [] });
      if (sh.cartId >= 0 && w.carts[sh.cartId]) { const c = w.carts[sh.cartId]; if (c.driver === sh.id) c.driver = -1; }
    });
    w.carts.forEach((c, i) => { c.x = -60 - i * 2; c.y = -60; c.vx = c.vy = 0; });
    view.interp.reset(w);
    return [cx, cy];
  };
  W.rig = (i: number) => V.actors.rigs[i];
  W.fx = () => V.fx;
  W.ev = (e: any) => view.event(e, w, 0);
  W.cam = (px: number, py: number, pz: number, lx: number, ly: number, lz: number, fov = 45) => { view.setMode('still'); Object.assign(view.still, { px, py, pz, lx, ly, lz, fov }); };
  W.frames = (n: number, dt = 1 / 60) => { view.interp.blend(w, 1); for (let i = 0; i < n; i++) view.render(w, 0, 0, dt, false); };
  // jump every rig straight to its target pose (no blend lag), then draw
  W.snap = (dt = 0.001) => { view.interp.blend(w, 1); view.render(w, 0, 0, dt, false); for (const r of V.actors.rigs) r.cur.set(r.tgt); view.render(w, 0, 0, dt, false); };
  W.chase = (id: number, yawOff = 0, pitch = 0.2) => { view.setMode('chase'); view.camYaw = w.shoppers[id].yaw + yawOff; view.camPitch = pitch; for (let i = 0; i < 6; i++) view.render(w, id, id, 1 / 20, false); };
  // real-sim pass: a bot match stepped at 60 Hz with every event sent to the view; draws one frame every `every` ticks
  W.match = (mode = 'lss', seed = 3) => {
    const m = new World({ mode: mode as any, seed, duration: 240, shoppers: 16, humans: [], skill: 0.7, skipIntro: true });
    view.setWorld(m, 0, defaultProfile());
    W.world = m; W.tally = {}; W.peak = { calls: 0, tris: 0 }; W.seen = {};
    view.setMode('chase');
    return m.ms.phase;
  };
  W.run = (secs: number, every = 6, watch = 0) => {
    const m: World = W.world;
    const n = Math.round(secs * 60);
    for (let i = 0; i < n; i++) {
      view.interp.pre(m); m.step();
      for (const e of m.events) { W.tally[e.type] = (W.tally[e.type] || 0) + 1; view.event(e, m, watch); }
      for (const sh of m.shoppers) { if (sh.atkKind) W.seen[sh.atkKind] = 1; if (sh.downT > 0) W.seen.down = 1; if (sh.gunkT > 0) W.seen.gunked = 1; if (sh.tackleT > 0) W.seen.tackle = 1; if (sh.tauntT > 0) W.seen.taunt = 1; }
      if (i % every === every - 1) {
        view.interp.blend(m, 1);
        view.camYaw = m.shoppers[watch].yaw; view.camPitch = 0.28;
        view.render(m, watch, watch, every / 60, false);
        const inf: any = view.info();
        W.peak.calls = Math.max(W.peak.calls, inf.calls); W.peak.tris = Math.max(W.peak.tris, inf.tris);
      }
    }
    return { t: +m.time.toFixed(1), phase: m.ms.phase, haz: m.hazards.length, tally: W.tally, seen: Object.keys(W.seen), peak: W.peak, hitStop: V.fx.hitStop };
  };
  // step without drawing until pred(world) holds (or maxSecs pass); returns the predicate's value
  W.until = (pred: (m: World) => any, maxSecs = 60, watch = 0) => {
    const m: World = W.world;
    for (let i = 0; i < maxSecs * 60; i++) {
      view.interp.pre(m); m.step();
      for (const e of m.events) { W.tally[e.type] = (W.tally[e.type] || 0) + 1; view.event(e, m, watch); }
      const r = pred(m); if (r !== undefined && r !== null && r !== false) return r;
    }
    return null;
  };
  // still camera looking at shopper id from its right-front
  W.look = (id: number, d = 4.2, h = 1.9, fov = 46) => { const sh = (W.world as World).shoppers[id]; const a = sh.yaw + 1.1; W.cam(sh.x + Math.cos(a) * d, sh.y + Math.sin(a) * d, h, sh.x, sh.y, 0.8, fov); };
  W.info = () => view.info();
  document.getElementById('boot')?.remove();
  W.ready = true;
})();
