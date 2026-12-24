// Every show-segment sound on its own, as the local player and as somebody else, with peak and RMS metered.
//   npx esbuild → out/seg-audio.html via tools/build.mjs, then: node tools/seg-audio.cjs
import { createAudio } from '../src/client/audio';
import { defaultSettings } from '../src/client/settings';
import { World } from '../src/sim/world';
import type { SimEvent } from '../src/sim/state';

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
(async () => {
  const res: any = { errors: [] as string[], seg: {} as Record<string, { peak: number; rms: number }> };
  window.addEventListener('error', e => res.errors.push(String(e.message)));
  const settings = defaultSettings(); settings.music = 0;
  const audio = createAudio(settings) as ReturnType<typeof createAudio> & { __tap: () => { ctx: AudioContext; out: AudioNode } | null };
  audio.unlock(); const tap = audio.__tap()!;
  await sleep(300);
  let peak = 0, sum = 0, n = 0;
  const sp = tap.ctx.createScriptProcessor(2048, 2, 1);
  sp.onaudioprocess = e => { for (let ch = 0; ch < 2; ch++) for (const v of e.inputBuffer.getChannelData(ch)) { const q = Math.abs(v); if (q > peak) peak = q; sum += v * v; n++; } };
  tap.out.connect(sp); const mute = tap.ctx.createGain(); mute.gain.value = 0; sp.connect(mute); mute.connect(tap.ctx.destination);
  const w = new World({ mode: 'toyrun', seed: 7, duration: 600, shoppers: 16, humans: [], skill: 0.8, skipIntro: true });
  for (let i = 0; i < 60; i++) w.step();
  audio.setListener(42, 45, 0); w.shoppers[0].x = 42; w.shoppers[0].y = 45;
  const P = { x: 42, y: 42 }, list: [string, SimEvent][] = [['bed', { type: 'phase' }]];
  for (const k of ['golden', 'bounty', 'lights', 'cord', 'jump']) list.push(['warn ' + k, { type: 'segWarn', k, ...P } as SimEvent], ['start ' + k, { type: 'segStart', k, a: 3, ...P } as SimEvent]);
  list.push(['over', { type: 'segOver', k: 'golden', ...P }], ['win me', { type: 'segEnd', k: 'golden', a: 0, n: 3, ...P }], ['win other', { type: 'segEnd', k: 'lights', a: 4, n: 3, ...P }], ['win nobody', { type: 'segEnd', k: 'cord', a: -1, n: 0, ...P }]);
  for (const me of [0, 5]) { const o = me ? 6 : 5, t = me ? 'other ' : 'me '; list.push([t + 'goldGrab', { type: 'goldGrab', a: me, ...P }], [t + 'goldDrop', { type: 'goldDrop', a: me, b: o, ...P }], [t + 'glowGrab', { type: 'glowGrab', a: me, n: 3, ...P }], [t + 'glowSpill', { type: 'glowSpill', a: me, b: o, n: 4, ...P }], [t + 'bountyHit', { type: 'bountyHit', a: me, b: o, n: 1, ...P }], [t + 'cordPull', { type: 'cordPull', a: me, b: o, ...P }], [t + 'dump', { type: 'dump', a: o, b: me, ...P }], [t + 'dumpHit', { type: 'dumpHit', a: o, b: me, ...P }], [t + 'payback', { type: 'payback', a: me, b: o, n: 1, ...P }]); }
  list.push(['rampUp', { type: 'rampUp', b: 0, ...P }], ['cartDrop', { type: 'cartDrop', a: 0, b: 0, ...P }], ['me bop', { type: 'bop', a: 0, b: 2, n: 90, ...P }], ['other bop', { type: 'bop', a: 5, b: 4, n: 40, ...P }], ['me lead', { type: 'jumpScore', a: 0, n: 174, z: 154, b: 1, k: 'lead', ...P }], ['me short', { type: 'jumpScore', a: 0, n: 130, z: 130, b: 0, k: '', ...P }], ['other lead', { type: 'jumpScore', a: 5, n: 180, z: 180, b: 0, k: 'lead', ...P }]);
  list.push(['me grudge', { type: 'grudge', a: 0, b: 5, n: 5 }]);
  for (const [name, ev] of list) {
    peak = sum = n = 0;
    try { audio.event(ev, w, 0); } catch (e) { res.errors.push(name + ': ' + (e as Error).message); }
    await sleep(1150);
    res.seg[name] = { peak: +peak.toFixed(3), rms: +Math.sqrt(sum / Math.max(1, n)).toFixed(4) };
  }
  (window as any).__result = res;
})();
