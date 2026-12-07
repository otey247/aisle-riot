// Aisle Riot — match shell. Owns the World, the fixed-tick loop, the camera direction and every hand-off
// between simulation, renderer, interface and audio.
import { World } from '../sim/world';
import { initBot } from '../sim/bots';
import { Commentary } from './commentary';
import { TICK, CONTESTANTS, Mode } from '../sim/defs';
import { emptyCmd, WheelAction } from '../sim/state';
import { clamp, wrapAngle } from '../sim/util';
import { View } from './gfx/view';
import { Input } from './input';
import { createAudio } from './audio';
import { createUi } from './ui/index';
import type { FrameInfo, MatchRequest, UiHost, Ui, AudioCtl } from './api';
import { loadSettings, saveSettings, loadProfile, saveProfile, awardMatch, UNLOCKS, Action, Settings, Profile } from './settings';

declare const DEV: boolean;

const SKILL = [0.3, 0.62, 0.95];
type State = 'title' | 'play' | 'ending' | 'results';

function boot() {
  const app = document.getElementById('app')!;
  const stage = document.createElement('div'); stage.style.cssText = 'position:absolute;inset:0;';
  const uiRoot = document.createElement('div'); uiRoot.style.cssText = 'position:absolute;inset:0;';
  app.append(stage, uiRoot);

  const settings: Settings = loadSettings();
  const profile: Profile = loadProfile();
  const applyOutfit = () => { const u = UNLOCKS.find(o => o.id === profile.outfit); if (u && u.hue !== undefined) CONTESTANTS[0].hue = u.hue; };
  applyOutfit();

  let view: View;
  try { view = new View(stage, settings); }
  catch (e) {
    app.innerHTML = '<div style="position:absolute;inset:0;display:grid;place-items:center;text-align:center;font:600 20px \'Barlow Condensed\',sans-serif;letter-spacing:.04em"><div><div style="font:400 64px Anton,sans-serif">AISLE RIOT</div><p>This device could not start WebGL, which the game needs to draw the store.</p></div></div>';
    return;
  }
  const input = new Input(view.renderer.domElement, settings);
  const audio: AudioCtl = createAudio(settings);

  let state: State = 'title';
  let w: World;
  let me = 0;
  let watch = 0;
  let paused = false;
  let acc = 0;
  let lastReq: MatchRequest = { mode: 'toyrun', minutes: settings.minutes, difficulty: settings.difficulty };
  let endT = 0;
  let introCut = false;
  let attractT = 0, attractId = 0;
  let quality = view.quality;
  // phones and tablets start a tier down; the auto-scaler can still drop further
  try { if (settings.quality === 'auto' && window.matchMedia('(pointer: coarse)').matches) { quality = 'medium'; view.setQuality('medium'); } } catch { /* no matchMedia */ }
  let slow = 0, warm = 0, fpsAvg = 60;
  let stepped = false;
  const latch: Partial<Record<Action, boolean>> = {};
  let holdLatch = false, holdSeenAct = false, sprintLatch = false;
  let wheelOpen = false, mapOpen = false;
  const pending: WheelAction[] = [];
  const mv = { x: 0, y: 0 }, lk = { x: 0, y: 0 };

  const host: UiHost = {
    settings, profile,
    applySettings() {
      saveSettings(settings);
      audio.apply(settings);
      const want = settings.quality === 'auto' ? quality : settings.quality;
      if (want !== view.quality) { quality = want; view.setQuality(want); }
      applyOutfit();
    },
    saveProfile() { saveProfile(profile); applyOutfit(); },
    startMatch(req) { audio.unlock(); startMatch(req); },
    resume() { resume(); },
    restart() { audio.unlock(); startMatch(lastReq); },
    quitToMenu() { toTitle(); },
    sound(id) { audio.ui(id); },
    captureKey: () => input.captureKey(),
    captureButton: () => input.captureButton(),
    glyphFor: (a, d) => input.glyph(a, d),
    padConnected: () => input.padConnected(),
  };
  const ui: Ui = createUi(uiRoot, host);
  const commentary = new Commentary();
  commentary.onLine = (text, kind) => ui.caption(text, kind);

  const frameInfo: FrameInfo = {
    w: null as unknown as World, me: 0, watch: 0, view, dt: 0, device: 'kbm', touch: false,
    glyph: (a) => input.glyph(a), cinematic: true, paused: false, fps: 60,
  };

  // ---------- flow ----------
  function attract() {
    w = new World({ mode: 'toyrun', seed: (Math.random() * 1e9) | 0, duration: 600, shoppers: 16, humans: [], skill: 0.7, skipIntro: true, names: CONTESTANTS.map((c, i) => (i === 0 ? 'Ace' : c.name)) });
    me = -1; watch = 0;
    view.setWorld(w, -1, profile);
    // start mid-action so the store is already busy behind the menu
    for (let i = 0; i < 60 * 14; i++) w.step();
    view.interp.reset(w);
    view.orbit.x = 42; view.orbit.y = 42; view.orbit.z = 1.1; view.orbit.r = 6.5; view.orbit.h = 2.5; view.orbit.speed = 0.06; view.orbit.fov = 54; view.orbit.collide = true;
    view.setMode('orbit');
    attractT = 0; attractId = 3; { const t = w.shoppers[3]; view.orbit.x = t.x; view.orbit.y = t.y; }
  }
  function toTitle() {
    state = 'title'; paused = false;
    input.gameplay = false; input.exitLock(); input.clear();
    audio.stopAll(); audio.music('menu');
    attract();
    ui.showTitle();
  }
  function startMatch(req: MatchRequest) {
    lastReq = req;
    const mode: Mode = req.mode;
    w = new World({
      mode, seed: (Math.random() * 1e9) | 0, duration: mode === 'toyrun' ? (req.minutes || 10) * 60 : 600,
      shoppers: mode === 'practice' ? 2 : 16, humans: [0], skill: SKILL[req.difficulty] ?? 0.62,
    });
    me = 0; watch = 0; acc = 0; paused = false; endT = 0; introCut = false;
    holdLatch = false; sprintLatch = false; wheelOpen = false; mapOpen = false; pending.length = 0;
    view.setWorld(w, me, profile); commentary.reset(w, me);
    const s = w.shoppers[me];
    view.snapBehind(s.yaw);
    // flyover: start high over the Demo Court, then swoop to the contestant door
    view.orbit.x = 42; view.orbit.y = 42; view.orbit.z = 2.4; view.orbit.r = 27; view.orbit.h = 8.3; view.orbit.speed = 0.2; view.orbit.fov = 52; view.orbit.collide = false;
    view.orbit.a = Math.atan2(s.y - 42, s.x - 42) + 2.1;
    view.setMode('orbit');
    state = 'play';
    input.gameplay = true; input.clear(); input.requestLock();
    audio.stopAll(); audio.music('match');
    ui.showPlay(w, me);
  }
  function pause() {
    if (state !== 'play' || paused) return;
    paused = true; input.gameplay = false; input.exitLock(); input.clear();
    if (wheelOpen) { ui.wheelClose(); wheelOpen = false; }
    ui.showPause();
  }
  function resume() {
    if (!paused) return;
    paused = false; input.gameplay = true; input.clear(); input.requestLock();
    ui.hidePause();
  }
  function finish() {
    state = 'results';
    input.gameplay = false; input.exitLock(); input.clear();
    const rewards = awardMatch(profile, w, me);
    saveProfile(profile);
    audio.music('results');
    ui.showResults(w, me, rewards);
  }

  input.onNav = (k) => {
    if (state === 'play' && !paused) return;
    if (paused && k === 'back' && ui.screen === 'pause') { /* the pause menu decides whether back means resume */ }
    ui.nav(k);
  };
  input.onLockLost = () => { if (state === 'play' && !paused) pause(); };
  input.onTap = (x, y) => {
    if (state !== 'play' || paused || wheelOpen) return false;
    const slot = ui.hotbarAt(x, y);
    if (slot < 0) return false;
    const pick = ui.hotbar(slot);
    if (pick) { pending.push(pick); audio.ui('tick'); }
    return true;
  };
  input.onPad = (on) => ui.toast(on ? 'Controller connected' : 'Controller disconnected');
  window.addEventListener('resize', () => view.resize());
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'play') pause(); });
  // first gesture anywhere unlocks audio for the title music
  const unlock = () => { audio.unlock(); };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });

  // ---------- local player command ----------
  function nextAlive(dir: number) {
    const n = w.shoppers.length;
    for (let i = 1; i <= n; i++) { const id = (watch + dir * i + n * 2) % n; if (w.shoppers[id].state !== 'out' && id !== me) { watch = id; return; } }
  }
  function control(dt: number) {
    const s = w.shoppers[me];
    const cmd = s.cmd;
    const phase = w.ms.phase;
    const live = phase === 'play';
    // camera
    input.look(dt, lk);
    if (wheelOpen) {
      input.rawLook(lk); ui.wheelMove(lk.x, lk.y);
      input.stick(true, lk); if (input.device === 'pad' || input.touch) ui.wheelAim(lk.x, lk.y);
    } else if (view.mode === 'chase') view.look(lk.x, lk.y);

    // spectating after elimination
    if (s.state === 'out' && w.mode === 'lss') {
      if (watch === me || w.shoppers[watch].state === 'out') nextAlive(1);
      if (input.pressed('attack') || input.pressed('right')) nextAlive(1);
      if (input.pressed('brace') || input.pressed('left')) nextAlive(-1);
    } else watch = me;

    input.move(mv);
    const mag = Math.hypot(mv.x, mv.y);
    const yaw = view.camYaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
    cmd.mx = mv.y * cs - mv.x * sn; cmd.my = mv.y * sn + mv.x * cs;
    // vehicles: head where the stick points relative to the camera, or classic tank steering
    cmd.throttle = 0; cmd.steer = 0;
    if (s.state === 'cart' || s.state === 'ride') {
      const vyaw = s.yaw;
      if (settings.cartSteer === 'keys') { cmd.throttle = mv.y; cmd.steer = mv.x; }
      else if (mag > 0.12) {
        if (mv.y < -0.55 && Math.abs(mv.x) < 0.6) { cmd.throttle = -1; cmd.steer = clamp(wrapAngle(yaw - vyaw) * -1.2, -1, 1) + mv.x; }
        else {
          const want = yaw + Math.atan2(mv.x, mv.y);
          const diff = wrapAngle(want - vyaw);
          cmd.steer = clamp(diff * 2.3, -1, 1);
          cmd.throttle = Math.min(1, mag) * (Math.abs(diff) > 2.1 ? 0.45 : 1);
        }
      }
    }
    cmd.aimYaw = view.aim.yaw; cmd.aimX = view.aim.x; cmd.aimY = view.aim.y; cmd.buildX = view.aim.bx; cmd.buildY = view.aim.by;

    // latched presses survive until a simulation step has seen them
    const L = (a: Action) => { if (input.pressed(a)) latch[a] = true; return input.down(a) || !!latch[a]; };
    const gear = input.down('gear');
    if (!live) { wheelOpen && (ui.wheelClose(), wheelOpen = false); }
    else if (gear && !wheelOpen && s.state !== 'ko' && s.state !== 'out') {
      if (s.preview) pending.push({ a: 'cancel' }); else { wheelOpen = true; ui.wheelOpen(frameInfo); }
    } else if (!gear && wheelOpen) { wheelOpen = false; const a = ui.wheelClose(); if (a) pending.push(a); }
    if (wheelOpen) {
      if (input.pressed('brace')) { const a = ui.wheelAlt('move'); if (a) pending.push(a); }
      if (input.pressed('dismantle')) { const a = ui.wheelAlt('drop'); if (a) pending.push(a); }
    }
    // hotbar: number row picks a slot, D-pad left steps through them
    if (live && !wheelOpen && s.state !== 'ko' && s.state !== 'out') {
      const dg = input.digit();
      const pick = dg ? ui.hotbar(dg - 1) : input.padFree(14) ? ui.hotbarCycle() : null;
      if (pick) { pending.push(pick); audio.ui('tick'); } else if (dg) audio.ui('deny');
    }
    const preview = !!s.preview;
    if (preview) {
      if (input.pressed('rotate') || input.wheelSteps !== 0) pending.push({ a: 'rot' });
      if (input.pressed('brace')) pending.push({ a: 'cancel' });
    } else {
      if (input.pressed('reload')) pending.push({ a: 'reload' });
      if (input.pressed('hands')) pending.push({ a: 'hands' });
    }

    // sprint toggle
    let sprint = L('sprint');
    if (settings.sprintToggle) { if (input.pressed('sprint')) sprintLatch = !sprintLatch; if (mag < 0.2) sprintLatch = false; sprint = sprintLatch; }
    // hold-to-toggle for long interactions
    let interact = L('interact');
    if (settings.holdToggle) {
      if (input.pressed('interact')) { if (holdLatch) holdLatch = false; else if (s.verb && s.verb.hold) { holdLatch = true; holdSeenAct = false; } }
      if (holdLatch) { if (s.act) holdSeenAct = true; else if (holdSeenAct) holdLatch = false; if (preview && !s.act && holdSeenAct) holdLatch = false; }
      interact = interact || holdLatch;
    }
    cmd.sprint = sprint;
    cmd.interact = interact && !wheelOpen;
    cmd.attack = L('attack') && !wheelOpen && !preview;
    cmd.brace = input.down('brace') && !wheelOpen && !preview;
    cmd.dodge = L('dodge');
    cmd.taunt = L('taunt');
    cmd.release = L('release');
    cmd.dismantle = input.down('dismantle') && !wheelOpen;
    cmd.target = null;

    if (input.pressed('shoulder')) view.shoulder = -view.shoulder;
    if (input.pressed('map')) { mapOpen = !mapOpen; ui.setMap(mapOpen); }
    if (input.pressed('scores')) ui.setScores(true);
    if (input.released('scores')) ui.setScores(false);
  }

  // ---------- frame ----------
  let last = performance.now();
  function frame(now: number) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0.0001, (now - last) / 1000));
    last = now;
    input.frame(dt);
    stepped = false;

    if (state === 'title') {
      // attract: a live bot match under a broadcast camera
      acc += dt;
      let n = 0;
      while (acc >= TICK && n < 3) { view.interp.pre(w); w.step(); for (const ev of w.events) view.event(ev, w, -1); acc -= TICK; n++; }
      if (n === 3) acc = 0;
      view.interp.blend(w, acc / TICK);
      attractT += dt;
      let cutTo = false;
      if (attractT > 9) { attractT = 0; attractId = (attractId + 5) % w.shoppers.length; cutTo = true; }
      const t = view.interp.shoppers[attractId];
      // a broadcast cut between contestants, then a tight follow
      const k = cutTo || Math.hypot(t.x - view.orbit.x, t.y - view.orbit.y) > 9 ? 1 : 1 - Math.exp(-dt * 5);
      view.orbit.x += (t.x - view.orbit.x) * k; view.orbit.y += (t.y - view.orbit.y) * k;
      view.orbit.r = 6.5; view.orbit.h = 2.5; view.orbit.z = 1.1;
      if (w.ms.phase === 'ended' && w.ms.t > 6) attract();
    } else {
      if (state === 'play' && !paused) {
        if (input.pressed('pause')) pause();
        else {
          control(dt);
          acc += dt;
          let n = 0;
          while (acc >= TICK && n < 5) {
            const s = w.shoppers[me];
            if (pending.length) { s.cmd.actions.push(...pending); pending.length = 0; }
            view.interp.pre(w); w.step(); stepped = true;
            for (const ev of w.events) dispatch(ev);
            acc -= TICK; n++;
          }
          if (n === 5) acc = 0;
          if (stepped) for (const k in latch) latch[k as Action] = false;
        }
      } else if (state === 'ending' || state === 'results') {
        // keep the floor alive for the celebration
        acc += dt;
        let n = 0;
        while (acc >= TICK && n < 3) { view.interp.pre(w); w.step(); for (const ev of w.events) view.event(ev, w, me); acc -= TICK; n++; }
        if (n === 3) acc = 0;
      }
      view.interp.blend(w, paused ? 1 : acc / TICK);

      // camera direction through the match phases
      const ms = w.ms;
      if (state === 'play') {
        if (ms.phase === 'intro' && !introCut && ms.t > 4.3) { introCut = true; view.snapBehind(w.shoppers[me].yaw); view.setMode('chase', 3.0); }
        else if (ms.phase !== 'intro' && view.mode !== 'chase') { introCut = true; view.setMode('chase', 0.8); }
        if (ms.phase === 'ended') { state = 'ending'; endT = 0; input.gameplay = false; input.exitLock(); if (wheelOpen) { ui.wheelClose(); wheelOpen = false; } }
      }
      if (state === 'ending') {
        endT += dt;
        if (endT > 1.2 && view.mode === 'chase') {
          const win = ms.winners.length ? ms.winners[0] : me;
          const p = view.interp.shoppers[win];
          view.orbit.x = p.x; view.orbit.y = p.y; view.orbit.z = 1.3; view.orbit.r = 5.4; view.orbit.h = 2.6; view.orbit.speed = 0.5; view.orbit.fov = 50; view.orbit.collide = true;
          view.orbit.a = w.shoppers[win].yaw + 0.4;
          view.setMode('orbit', 1.4);
        }
        if (endT > (w.mode === 'practice' ? 2.5 : 5.2)) finish();
      }
    }

    // presentation
    const cinematic = state === 'title' || (state === 'play' && w.ms.phase === 'intro' && !introCut) || state === 'ending' && endT > 1.2;
    view.render(w, watch < 0 ? 0 : watch, me, dt, paused);
    frameInfo.w = w; frameInfo.me = Math.max(0, me); frameInfo.watch = Math.max(0, watch); frameInfo.dt = dt; frameInfo.device = input.device; frameInfo.touch = input.touch;
    frameInfo.cinematic = cinematic; frameInfo.paused = paused;
    fpsAvg += (1 / dt - fpsAvg) * 0.05; frameInfo.fps = fpsAvg;
    if (state !== 'title') {
      ui.frame(frameInfo);
      const lp = view.interp.shoppers[Math.max(0, watch)];
      audio.setListener(lp.x, lp.y, view.camYaw);
      audio.frame(w, me, dt, paused || state !== 'play');
      if (state === 'play' && !paused) commentary.frame(w, me, dt);
    } else ui.frame(frameInfo);

    // automatic quality: step down when frames run long
    if (settings.quality === 'auto' && !paused && !document.hidden) {
      warm += dt;
      if (warm > 4) {
        if (dt > 1 / 34) slow += dt; else slow = Math.max(0, slow - dt * 0.5);
        if (slow > 2.5 && quality !== 'low') { quality = quality === 'high' ? 'medium' : 'low'; view.setQuality(quality); slow = 0; warm = 0; }
      }
    }
    input.endFrame();
  }

  function dispatch(ev: import('../sim/state').SimEvent) {
    view.event(ev, w, me);
    audio.event(ev, w, me);
    ui.event(ev, frameInfo);
    commentary.event(ev, w, me);
    if (ev.type === 'pa' && ev.s) ui.caption(ev.s, ev.k ?? 'host');
    else if (ev.type === 'hurt' && ev.b === me) input.rumble(0.7, 0.4, 160);
    else if (ev.type === 'ko' && ev.b === me) input.rumble(1, 1, 420);
    else if ((ev.type === 'cartCrash' || ev.type === 'cartLand') && w.shoppers[me].state === 'cart' && w.shoppers[me].cartId === ev.a) input.rumble(0.4, 0.6, 120);
    else if (ev.type === 'grab' && ev.a === me) input.rumble(0, 0.25, 40);
  }

  frameInfo.w = null as unknown as World;
  toTitle();
  requestAnimationFrame(frame);

  if (typeof DEV !== 'undefined' && DEV) Object.assign(window as any, {
    __game: { get w() { return w; }, view, input, ui, audio, host, startMatch, pause, resume, finish, toTitle, get state() { return state; }, emptyCmd,
      // test hook: let the AI drive the local shopper so the HUD and camera can be reviewed in motion
      autopilot(on = true) { const sh = w.shoppers[me]; sh.bot = on; if (on && !sh.brain) initBot(w, sh); } },
  });
}

// fonts first: every texture and sign is drawn with them
(async () => {
  try {
    await Promise.all([document.fonts.load('40px Anton'), document.fonts.load('600 40px "Barlow Condensed"'), document.fonts.load('500 40px "Barlow Condensed"'), document.fonts.load('700 40px "Barlow Condensed"'), document.fonts.load('400 40px "Inter Tight"')]);
  } catch { /* fall back to system faces */ }
  const splash = document.getElementById('boot'), note = document.getElementById('boot-s');
  // two frames so the splash paints before the store is built
  await new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  try {
    boot();
    if (splash) { splash.classList.add('gone'); setTimeout(() => splash.remove(), 600); }
  } catch (e) {
    // no WebGL, or the context was refused: say so instead of leaving a black page
    if (note) note.textContent = 'THIS STORE NEEDS WEBGL 2. TRY A CURRENT DESKTOP BROWSER WITH HARDWARE ACCELERATION ON.';
    if (typeof DEV !== 'undefined' && DEV) console.error(e);
  }
})();
