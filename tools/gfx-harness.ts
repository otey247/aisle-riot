// Dev harness: renders the store with a bot match for screenshot review.
import { View } from '../src/client/gfx/view';
import { World } from '../src/sim/world';
import { defaultSettings, defaultProfile } from '../src/client/settings';

(async () => {
  await Promise.all([document.fonts.load('40px Anton'), document.fonts.load('600 40px "Barlow Condensed"'), document.fonts.load('40px "Inter Tight"')]);
  const q = new URLSearchParams(location.search);
  const s = defaultSettings();
  s.quality = (q.get('q') as any) || 'high';
  const view = new View(document.getElementById('app')!, s);
  const w = new World({ mode: (q.get('mode') as any) || 'toyrun', seed: +(q.get('seed') || 7), duration: 600, shoppers: 16, humans: [], skill: 0.6, skipIntro: true });
  view.setWorld(w, 0, defaultProfile());
  const W = window as any;
  W.view = view; W.world = w;
  W.run = (secs: number) => { for (let i = 0; i < secs * 60; i++) { view.interp.pre(w); w.step(); for (const ev of w.events) view.event(ev, w, 0); } view.interp.blend(w, 1); };
  W.chase = (id: number, yawOff = 0, pitch = 0.3) => { view.setMode('chase'); view.camYaw = w.shoppers[id].yaw + yawOff; view.camPitch = pitch; for (let i = 0; i < 30; i++) view.render(w, id, id, 1 / 60, false); };
  W.still = (px: number, py: number, pz: number, lx: number, ly: number, lz: number, fov = 60) => { view.setMode('still'); Object.assign(view.still, { px, py, pz, lx, ly, lz, fov }); for (let i = 0; i < 3; i++) view.render(w, 0, 0, 1 / 60, false); };
  W.ready = true;
})();
