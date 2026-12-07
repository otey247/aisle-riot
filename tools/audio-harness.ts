// Headless check for the audio engine: drives a real match, every event type, every track and menu sound, and meters the output.
import { createAudio } from '../src/client/audio';
import { defaultSettings } from '../src/client/settings';
import { World } from '../src/sim/world';
import type { SimEvent, EvType } from '../src/sim/state';
import type { UiSound } from '../src/client/api';

const ALL: EvType[] = ['phase', 'horn', 'buzzer', 'count', 'grab', 'pickup', 'load', 'unload', 'dropItem', 'spill', 'shove', 'shoveHit', 'swing', 'batHit', 'dart', 'dartHit', 'reload', 'reloaded', 'throw', 'ballHit', 'ballBounce', 'hurt', 'ko', 'respawn', 'grip', 'release', 'retagStart', 'retagCancel', 'retagDone', 'snatch', 'rackCart', 'open', 'equip', 'buildStart', 'buildCancel', 'buildDone', 'pieceHit', 'pieceBreak', 'binLoad', 'binTake', 'vault', 'dodge', 'land', 'cartCrash', 'broadside', 'impact', 'rideEnter', 'rideExit', 'eject', 'braceBlock', 'restockWarn', 'restock', 'closeWarn', 'close', 'carpet', 'leader', 'pa', 'eliminated', 'end', 'score', 'cartJump', 'cartLand', 'tutorial', 'drain'];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function run() {
  const res: any = { errors: [] as string[], seg: {} as Record<string, { peak: number; rms: number }>, seen: {} as Record<string, number> };
  window.addEventListener('error', e => res.errors.push(String(e.message)));
  window.addEventListener('unhandledrejection', e => res.errors.push('rejection ' + String((e as PromiseRejectionEvent).reason)));
  const settings = defaultSettings();
  const audio = createAudio(settings) as ReturnType<typeof createAudio> & { __tap: () => { ctx: AudioContext; out: AudioNode; voices: () => number } | null };
  // everything must be a no-op before unlock
  const w0 = new World({ mode: 'toyrun', seed: 1, duration: 600, shoppers: 16, humans: [], skill: 0.7, skipIntro: true });
  audio.setListener(1, 2, 0); audio.event({ type: 'horn' }, w0, 0); audio.frame(w0, 0, 0.016, false); audio.music('menu'); audio.ui('click'); audio.apply(settings); audio.stopAll();
  audio.unlock();
  const tap = audio.__tap();
  if (!tap) { res.errors.push('no audio context'); (window as any).__result = res; return; }
  await sleep(200);
  res.state = tap.ctx.state;
  let peak = 0, sum = 0, n = 0;
  const sp = tap.ctx.createScriptProcessor(4096, 2, 1);
  sp.onaudioprocess = e => { for (let ch = 0; ch < 2; ch++) { const d = e.inputBuffer.getChannelData(ch); for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; sum += v * v; n++; } } };
  tap.out.connect(sp); const mute = tap.ctx.createGain(); mute.gain.value = 0; sp.connect(mute); mute.connect(tap.ctx.destination);
  const mark = (name: string) => { res.seg[name] = { peak: +peak.toFixed(4), rms: +Math.sqrt(sum / Math.max(1, n)).toFixed(4) }; peak = 0; sum = 0; n = 0; };

  // --- menu sounds ---
  const uis: UiSound[] = ['hover', 'click', 'back', 'toggle', 'start', 'tick', 'stamp', 'level', 'deny'];
  for (const u of uis) { audio.ui(u); await sleep(220); }
  await sleep(400); mark('ui');
  // --- every track ---
  for (const t of ['menu', 'match', 'final', 'results', 'off'] as const) { audio.music(t); await sleep(t === 'off' ? 1500 : 4200); mark('music:' + t); }

  // --- a live match, 6x speed, bots only; shopper 0 is the listener ---
  const w = new World({ mode: 'toyrun', seed: 7, duration: 100, shoppers: 16, humans: [], skill: 0.8, skipIntro: true });
  audio.music('match');
  let ticks = 0, maxEv = 0;
  await new Promise<void>(done => {
    const iv = setInterval(() => {
      for (let k = 0; k < 6; k++) {
        w.events.length = 0; w.step(); ticks++;
        maxEv = Math.max(maxEv, w.events.length);
        for (const ev of w.events) { res.seen[ev.type] = (res.seen[ev.type] ?? 0) + 1; audio.event(ev, w, 0); }
      }
      const me = w.shoppers[0];
      audio.setListener(me.x, me.y, me.yaw);
      audio.frame(w, 0, 0.016, false);
      res.maxVoices = Math.max(res.maxVoices ?? 0, tap.voices());
      if (ticks >= 6600 || w.ms.phase === 'ended') { clearInterval(iv); done(); }
    }, 16);
  });
  res.ticks = ticks; res.phase = w.ms.phase; res.maxEventsPerTick = maxEv;
  mark('match');

  // --- every event type, as actor, as victim, and as a bystander ---
  const lss = new World({ mode: 'lss', seed: 3, duration: 600, shoppers: 16, humans: [], skill: 0.7, skipIntro: true });
  for (let i = 0; i < 400; i++) { lss.events.length = 0; lss.step(); }
  audio.music('match');
  const me = lss.shoppers[0];
  audio.setListener(me.x, me.y, me.yaw);
  for (const type of ALL) {
    const variants: SimEvent[] = [
      { type, a: 0, b: 1, n: 3, x: me.x + 2, y: me.y, z: 1, k: 'bat', s: 'Testing the public address system.' },
      { type, a: 1, b: 0, n: 0, x: me.x - 3, y: me.y + 1, k: '0', s: 'break' },
      { type, a: 5, b: 6, n: 8, x: me.x + 8, y: me.y - 6, k: 'end', s: 'dismantle' },
      { type },
      { type, a: -1, b: -1 },
    ];
    for (const ev of variants) audio.event(ev, lss, 0);
    audio.frame(lss, 0, 0.016, false);
    await sleep(120);
  }
  // loops: force the local shopper through cart / low composure / ride states
  me.state = 'cart'; const cart = lss.carts[me.cartId]; cart.speed = 9; cart.rattle = 1; cart.skid = 1; cart.driver = 0;
  for (let i = 0; i < 30; i++) { audio.frame(lss, 0, 0.016, false); await sleep(16); }
  me.comp = 10; me.state = 'ride'; me.rideId = 0; lss.rides[0].speed = 10;
  for (let i = 0; i < 60; i++) { audio.frame(lss, 0, 0.016, false); await sleep(16); }
  me.state = 'foot'; me.speed = 7; me.vz = 0;
  for (let i = 0; i < 60; i++) { audio.frame(lss, 0, 0.016, i > 40); await sleep(16); }
  mark('events+loops');
  audio.stopAll(); audio.music('off');
  await sleep(1200); mark('after-stop');
  // invalid local id / attract camera must not throw
  audio.frame(lss, -1, 0.016, false); audio.event({ type: 'grab', a: 3 }, lss, -1);
  await sleep(2500); res.voicesAtRest = tap.voices();
  res.unseen = ALL.filter(t => !res.seen[t]);
  (window as any).__result = res;
}
run().catch(e => { (window as any).__result = { errors: ['fatal ' + (e && e.stack || e)] }; });
