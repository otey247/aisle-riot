// Headless check for the show pass: the gameshow theme and stingers, every brawling / slapstick event as actor,
// victim and bystander, the studio audience, and a live bot match with the host's commentary running alongside.
// Bundled with tools/build.mjs to out/show-audio.html; read with tools/show-audio.cjs.
import { createAudio } from '../src/client/audio';
import { Commentary } from '../src/client/commentary';
import { defaultSettings } from '../src/client/settings';
import { World } from '../src/sim/world';
import type { SimEvent, EvType } from '../src/sim/state';

const NEW: [EvType, string[]][] = [
  ['jab', ['']], ['jabHit', ['']], ['chargeStart', ['']], ['chargeHit', ['']], ['guardBreak', ['']], ['tackle', ['']], ['tackleHit', ['']], ['tackleMiss', ['']],
  ['knockdown', ['haymaker', 'homer', 'gunk', 'ram']], ['getUp', ['']], ['taunt', ['']], ['tauntDone', ['']], ['noodleHit', ['']],
  ['gunkSplat', ['']], ['gunked', ['']], ['marbles', ['']], ['slip', ['gunk', 'marbles']], ['hazardEnd', ['gunk']], ['ram', ['']], ['boost', ['']],
  ['gadgetBreak', ['bat', 'noodle']], ['swing', ['homer', 'noodle', 'gunk', 'marbles', 'charge']], ['batHit', ['']], ['ko', ['tackle', 'cart', 'gunk']],
  ['restock', ['']], ['leader', ['']], ['eliminated', ['haymaker']], ['broadside', ['']], ['horn', ['']], ['buzzer', ['']], ['end', ['']],
];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function run() {
  const res: any = { errors: [] as string[], seg: {} as Record<string, { peak: number; rms: number }>, seen: {} as Record<string, number> };
  window.addEventListener('error', e => res.errors.push(String(e.message)));
  window.addEventListener('unhandledrejection', e => res.errors.push('rejection ' + String((e as PromiseRejectionEvent).reason)));
  const settings = defaultSettings();
  settings.announcer = false; // speech synthesis is not what is under test
  const audio = createAudio(settings) as ReturnType<typeof createAudio> & { __tap: () => { ctx: AudioContext; out: AudioNode; voices: () => number } | null };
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

  // --- the theme and the other tracks: two full bars of each at least ---
  for (const t of ['menu', 'match', 'final', 'results', 'off'] as const) { audio.music(t); await sleep(t === 'off' ? 1200 : 5200); mark('music:' + t); }

  // --- every slapstick event, alone, then the loudest plausible pile-up ---
  const w = new World({ mode: 'toyrun', seed: 3, duration: 600, shoppers: 16, humans: [], skill: 0.7, skipIntro: true });
  for (let i = 0; i < 400; i++) { w.events.length = 0; w.step(); }
  const me = w.shoppers[0];
  audio.setListener(me.x, me.y, me.yaw);
  for (const [type, kinds] of NEW) {
    for (const k of kinds) {
      const variants: SimEvent[] = [
        { type, a: 0, b: 1, n: 3, x: me.x + 2, y: me.y, z: 1, k },
        { type, a: 1, b: 0, n: 120, x: me.x - 3, y: me.y + 1, k },
        { type, a: 5, b: 6, n: 1, x: me.x + 9, y: me.y - 6, k },
      ];
      for (const ev of variants) { try { audio.event(ev, w, 0); } catch (e) { res.errors.push(type + ': ' + String(e)); } audio.frame(w, 0, 0.016, false); await sleep(260); }
      await sleep(500); mark('ev:' + type + (k ? ':' + k : ''));
      res.maxVoices = Math.max(res.maxVoices ?? 0, tap.voices());
    }
  }
  audio.music('match');
  for (let r = 0; r < 3; r++) {
    for (const type of ['tackleHit', 'knockdown', 'ko', 'ram', 'slip', 'gunked', 'guardBreak', 'restock'] as EvType[]) audio.event({ type, a: 1, b: 0, n: 120, x: me.x + 1, y: me.y, k: 'gunk' }, w, 0);
    audio.frame(w, 0, 0.016, false); await sleep(350);
  }
  res.maxVoices = Math.max(res.maxVoices ?? 0, tap.voices());
  await sleep(2500); mark('pileup');

  // --- a live bot match at 8x with the host talking: line rate, PA lines, and the mix under real traffic ---
  const m = new World({ mode: 'toyrun', seed: 11, duration: 300, shoppers: 16, humans: [], skill: 0.8, skipIntro: true });
  const host = new Commentary();
  const lines: { t: number; text: string }[] = [];
  let pa = 0;
  host.onLine = (text) => lines.push({ t: +m.time.toFixed(1), text });
  host.reset(m, 0);
  await new Promise<void>(done => {
    const iv = setInterval(() => {
      for (let k = 0; k < 8; k++) {
        m.events.length = 0; m.step();
        for (const ev of m.events) { res.seen[ev.type] = (res.seen[ev.type] ?? 0) + 1; if (ev.type === 'pa') pa++; audio.event(ev, m, 0); host.event(ev, m, 0); }
        host.frame(m, 0, 1 / 60);
      }
      const s = m.shoppers[0];
      audio.setListener(s.x, s.y, s.yaw);
      audio.frame(m, 0, 0.016, false);
      res.maxVoices = Math.max(res.maxVoices ?? 0, tap.voices());
      if (m.ms.phase === 'ended' || m.time > 330) { clearInterval(iv); done(); }
    }, 16);
  });
  mark('match');
  let minGap = 99; for (let i = 1; i < lines.length; i++) minGap = Math.min(minGap, lines[i].t - lines[i - 1].t);
  res.host = { lines: lines.length, perMinute: +(lines.length / (m.time / 60)).toFixed(1), minGap: +minGap.toFixed(1), paLines: pa, tooLong: lines.filter(l => l.text.length > 96).length, unfilled: lines.filter(l => /[{}]/.test(l.text)).length, sample: lines.filter((_, i) => i % 5 === 0).slice(0, 14).map(l => l.t + 's ' + l.text) };
  audio.stopAll();
  await sleep(600); mark('stopped');
  res.voicesAfterStop = tap.voices();
  (window as any).__result = res;
}
run().catch(e => { (window as any).__result = { errors: [String(e && e.stack || e)] }; });
