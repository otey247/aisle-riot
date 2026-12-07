// Visual harness for the interface: real World, mock host and camera. Bundled with tools/build.mjs.
import { knockout } from '../src/sim/shopper';
import { World } from '../src/sim/world';
import { T, ITEMS } from '../src/sim/defs';
import { Loc } from '../src/sim/state';
import { createUi } from '../src/client/ui/index';
import type { UiHost, FrameInfo, ViewApi, Ui } from '../src/client/api';
import { defaultSettings, defaultProfile, awardMatch, Action, DEFAULT_KEYS, DEFAULT_PAD } from '../src/client/settings';
import { keyLabel, padLabel } from '../src/client/ui/dom';

const app = document.getElementById('app')!;
const bg = document.createElement('div');
bg.style.cssText = 'position:absolute;inset:0;background:' +
  'radial-gradient(60% 40% at 50% 8%, #fff9e6 0, rgba(255,249,230,0) 70%),' +
  'linear-gradient(180deg,#aeb6c0 0,#c9ccd0 30%,#7f8a94 46%,#d9d4c6 47%,#e9e4d6 100%)';
app.appendChild(bg);
// fake shelving so text sits on busy colour
for (let i = 0; i < 9; i++) {
  const s = document.createElement('div');
  const hue = [208, 28, 356, 48, 96, 322, 190, 268, 142][i];
  s.style.cssText = `position:absolute;left:${i * 11.5 - 1}%;top:${22 + (i % 3) * 3}%;width:9%;height:${26 - (i % 3) * 3}%;background:repeating-linear-gradient(90deg,hsl(${hue} 80% 50%) 0 18px,hsl(${(hue + 40) % 360} 85% 60%) 18px 30px,hsl(${hue} 60% 30%) 30px 44px);box-shadow:0 30px 40px rgba(0,0,0,.25)`;
  app.appendChild(s);
}
const uiRoot = document.createElement('div');
uiRoot.style.cssText = 'position:absolute;inset:0';
app.appendChild(uiRoot);

const settings = defaultSettings();
const profile = defaultProfile();
let device: 'kbm' | 'pad' = 'kbm';
const glyphFor = (a: Action, d: 'kbm' | 'pad') => (d === 'kbm' ? keyLabel(settings.keys[a][0] ?? '') : settings.pad[a] < 0 ? 'L STICK' : padLabel(settings.pad[a]));
const log: string[] = [];
const host: UiHost = {
  settings, profile,
  applySettings() { log.push('apply'); },
  saveProfile() { log.push('saveProfile'); },
  startMatch(req) { log.push('start ' + JSON.stringify(req)); },
  resume() { log.push('resume'); ui.hidePause(); },
  restart() { log.push('restart'); },
  quitToMenu() { log.push('quit'); ui.showTitle(); },
  sound(id) { log.push('snd ' + id); },
  captureKey: () => new Promise(res => { const h = (e: KeyboardEvent) => { window.removeEventListener('keydown', h); res(e.code === 'Escape' ? null : e.code); }; window.addEventListener('keydown', h); }),
  captureButton: () => new Promise(res => setTimeout(() => res(null), 1500)),
  glyphFor,
  padConnected: () => false,
};
void DEFAULT_KEYS; void DEFAULT_PAD;
const ui: Ui = createUi(uiRoot, host);

let w: World = new World({ mode: 'toyrun', seed: 7, duration: 600, shoppers: 16, humans: [], skill: 0.6, skipIntro: true });
const me = 0;
let watch = 0;
let camYaw = 0;
const view: ViewApi = {
  project(x, y, z, out) {
    const s = w.shoppers[watch];
    const dx = x - s.x, dy = y - s.y;
    const f = dx * Math.cos(camYaw) + dy * Math.sin(camYaw) + 4.5, r = -dx * Math.sin(camYaw) + dy * Math.cos(camYaw);
    const k = view.width * 0.62;
    if (f < 0.4) { out.x = view.width / 2 - (r / 0.4) * k; out.y = view.height / 2; return false; }
    out.x = view.width / 2 + (r / f) * k; out.y = view.height / 2 - ((z - 1.7) / f) * k;
    return true;
  },
  get camYaw() { return camYaw; },
  get width() { return window.innerWidth; }, get height() { return window.innerHeight; },
} as ViewApi;
let cinematic = false, paused = false;
const frameInfo = (dt: number): FrameInfo => ({ w, me, watch, view, dt, device, glyph: (a: Action) => glyphFor(a, device), cinematic, paused, fps: 60 });

function run(seconds: number, frames = true) {
  const n = Math.round(seconds * 60);
  for (let i = 0; i < n; i++) {
    if (w.ms.phase === 'ended') break;
    w.step();
    const f = frameInfo(1 / 60);
    for (const ev of w.events) { if (ev.type === 'pa') ui.caption(ev.s!, ev.k ?? 'host'); else ui.event(ev, f); }
    if (frames && (n - i) < 600) ui.frame(f);
  }
  camYaw = w.shoppers[watch].yaw;
}
function fresh(mode: 'toyrun' | 'lss' | 'practice', seed = 7, shoppers = 16) {
  w = new World({ mode, seed, duration: 600, shoppers: mode === 'practice' ? 2 : shoppers, humans: [], skill: 0.6, skipIntro: true });
  watch = 0; cinematic = false; paused = false;
  ui.showPlay(w, me);
}
function giveTote(kinds: string[]) {
  const s = w.shoppers[me];
  for (const id of s.tote.slice()) w.toGround(w.items[id], s.x, s.y, 0, 0, 0, 0);
  for (const k of kinds) { const it = w.items.find(i => i.kind === k && i.loc === Loc.Bay); if (it) w.moveItem(it, Loc.Tote, me); }
}

let live = false;
let last = performance.now();
function loop(t: number) {
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  if (live && !paused) { w.step(); const f = frameInfo(dt); for (const ev of w.events) { if (ev.type === 'pa') ui.caption(ev.s!, ev.k ?? 'host'); else ui.event(ev, f); } camYaw = w.shoppers[watch].yaw; }
  ui.frame(frameInfo(dt));
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

const click = (sel: string, n = 0) => { const e = document.querySelectorAll<HTMLElement>(sel)[n]; if (e) e.click(); else console.error('no element ' + sel); };

(window as any).__log = log;
(window as any).__ui = (state: string, arg?: any) => {
  live = false;
  switch (state) {
    case 'title': ui.showTitle(); break;
    case 'title-vet': profile.practiceDone = true; profile.xp = 1930; profile.matches = 14; profile.wins = 3; profile.bestToyRun = 31; profile.bestPlace = 1; profile.stamps = ['first-win', 'podium', 'architect', 'graduate']; ui.showTitle(); click('.mode', 0); break;
    case 'settings': ui.showTitle(); click('.subnav .btn', 1); click('.tab', arg ?? 0); break;
    case 'settings-pad': ui.showTitle(); click('.subnav .btn', 1); click('.tab', 0); click('.bind-top .seg-o', 1); break;
    case 'locker': profile.practiceDone = true; profile.xp = 1930; profile.matches = 14; profile.wins = 3; profile.bestToyRun = 31; profile.bestPlace = 1; profile.stamps = ['first-win', 'podium', 'architect', 'graduate']; ui.showTitle(); click('.subnav .btn', 0); break;
    case 'how': ui.showTitle(); click('.subnav .btn', 2); break;
    case 'countdown': w = new World({ mode: 'toyrun', seed: 7, duration: 600, shoppers: 16, humans: [], skill: 0.6, skipIntro: true }); ui.showPlay(w, me); run(1.2); break;
    case 'play30': fresh('toyrun'); run(30); break;
    case 'mid': {
      fresh('toyrun', 11); run(232);
      const s = w.shoppers[me];
      // stage a theft on the local cart and a hit from behind
      if (s.cartId >= 0) {
        const c = w.carts[s.cartId];
        if (s.state === 'cart') { s.state = 'foot'; c.driver = -1; }
        const th = w.shoppers[4];
        th.x = c.x - 1; th.y = c.y + 0.4; th.state = 'foot';
        c.thief = th.id; th.act = { kind: 'retag', t: 1.25, dur: 2, a: c.id, seq: 1, x: 0, y: 0, rot: 0, sx: th.x, sy: th.y };
        s.x = c.x + 9; s.y = c.y + 3;
      }
      const f = frameInfo(1 / 60);
      ui.event({ type: 'hurt', a: 6, b: me, n: 25, x: 1, y: 0, k: 'bat' }, f);
      ui.event({ type: 'ko', a: 2, b: 9, k: 'bat' }, f);
      ui.event({ type: 'retagDone', a: 5, b: 3, n: 7, k: '8' }, f);
      ui.event({ type: 'buildDone', a: 12, b: 0, k: 'bin' }, f);
      ui.event({ type: 'score', a: me, n: s.score, b: 2 }, f);
      s.comp = 27; s.gadget = { kind: 'blaster', ammo: 4, reload: 0 }; s.hands = false;
      ui.caption('Restock in fifteen seconds. Demo Court feature display.', 'host');
      for (let i = 0; i < 12; i++) ui.frame(frameInfo(1 / 60));
      break;
    }
    case 'prompt': {
      fresh('toyrun', 7); run(6);
      const s = w.shoppers[me];
      s.verb = { tap: 'grab', hold: 'sweep', label: 'Grab · hold to sweep', name: 'Game Case · 1 bulk' };
      s.act = { kind: 'sweep', t: 0.3, dur: 0.5, a: 0, seq: 1, x: 0, y: 0, rot: 0, sx: s.x, sy: s.y };
      if (arg === 'blocked') { s.act = null; s.verb = { label: '', name: "Jules's cart", blocked: 'Tag locked — shove from the side' }; }
      if (arg === 'idle') { s.act = null; }
      if (arg === 'build') { s.act = null; giveTote(['bricks']); s.preview = { item: s.tote[0], rot: 0, x: s.x + 2, y: s.y, ok: false, reason: 'Blocks a marked aisle' }; }
      for (let i = 0; i < 5; i++) ui.frame(frameInfo(1 / 60));
      break;
    }
    case 'wheel': {
      fresh('toyrun', 7); run(20);
      const s = w.shoppers[me];
      giveTote(['bricks', 'game', arg === 'few' ? 'surprise' : 'game']);
      s.gadget = { kind: 'bat', ammo: 0, reload: 0 };
      if (s.cartId >= 0 && arg !== 'few') { const c = w.carts[s.cartId]; if (s.state === 'cart') { s.state = 'foot'; c.driver = -1; } c.x = s.x + 1; c.y = s.y; for (const k of ['blaster', 'tent', 'plush', 'track', 'surprise', 'surprise']) { const it = w.items.find(i => i.kind === k && i.loc === Loc.Bay); if (it) w.moveItem(it, Loc.Cart, c.id); } }
      const f = frameInfo(1 / 60);
      ui.frame(f); ui.wheelOpen(f); ui.wheelMove(arg === 'few' ? 60 : 70, arg === 'few' ? -50 : 60);
      break;
    }
    case 'map': fresh('lss', 5); run(200); w.closed[0] = true; w.closed[1] = true; w.warn[2] = 17; w.warn[5] = 17; ui.frame(frameInfo(0.02)); ui.setMap(true); break;
    case 'scores': fresh('toyrun', 11); run(240); ui.frame(frameInfo(0.02)); ui.setScores(true); break;
    case 'lss': fresh('lss', 5); run(arg ?? 195); break;
    case 'lss-out': { fresh('lss', 5); run(150); const s = w.shoppers[me]; if (s.state !== 'out' && s.state !== 'ko') { s.protect = 0; knockout(w, s, 3, 'bat'); for (const ev of w.events) ui.event(ev, frameInfo(1 / 60)); } run(0.5); watch = (w.shoppers.find(x => x.state !== 'out' && x.id !== me) ?? w.shoppers[me]).id; run(arg ?? 1.5); break; }
    case 'ko': { fresh('toyrun', 7); run(40); const s = w.shoppers[me]; s.state = 'ko'; s.koT = 3.2; s.comp = 0; for (let i = 0; i < 5; i++) ui.frame(frameInfo(1 / 60)); break; }
    case 'pause': fresh('toyrun', 11); run(60); ui.showPause(); if (arg === 'quit') click('.plist .btn', 4); break;
    case 'results-toyrun': { fresh('toyrun', arg ?? 11); run(700, false); const p = profile; p.xp = 1100; p.stamps = []; const rw = awardMatch(p, w, me); ui.showResults(w, me, rw); break; }
    case 'results-win': { fresh('toyrun', 11); run(700, false); const top = w.shoppers.slice().sort((a, b) => b.score - a.score)[0]; const mine = w.shoppers[me]; const t = { s: top.score, a: top.sTote, b: top.sCart, c: top.sBin, p: top.place }; top.score = mine.score; top.sTote = mine.sTote; top.sCart = mine.sCart; top.sBin = mine.sBin; top.place = mine.place; mine.score = t.s; mine.sTote = t.a; mine.sCart = t.b; mine.sBin = t.c; mine.place = 1; w.ms.winners = [me]; mine.stat.kos = 3; mine.stat.stolen = 9; const p = profile; p.xp = 1100; p.stamps = []; const rw = awardMatch(p, w, me); ui.showResults(w, me, rw); break; }
    case 'results-lss': { fresh('lss', 5); run(700, false); const rw = awardMatch(profile, w, me); ui.showResults(w, me, rw); break; }
    case 'practice': fresh('practice', 3); run(arg ?? 4); break;
    case 'cinematic': fresh('toyrun'); cinematic = true; ui.caption('Welcome to The Big Box. Sixteen shoppers, ten minutes.', 'host'); break;
    case 'live': fresh(arg ?? 'toyrun'); live = true; break;
    case 'pad': device = 'pad'; break;
    case 'kbm': device = 'kbm'; break;
    case 'hudscale': settings.hudScale = arg ?? 1.3; break;
    case 'toast': ui.toast('CONTROLLER CONNECTED'); break;
  }
  return w.time;
};
(window as any).__nav = (k: any) => ui.nav(k);
(window as any).__world = () => w;
void T; void ITEMS;
