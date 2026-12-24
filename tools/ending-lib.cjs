// Shared by finale-shots.cjs and ending-check.cjs: the dev build in a page whose clock only moves when it is asked to, with
// drawing switched off between photographs, and a match run ahead to its last second.
const { chromium } = require('playwright');
const launch = () => chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

async function open(b, url, { w = 900, h = 506, touch = false, errors = [] } = {}) {
  const p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch });
  p.on('pageerror', e => errors.push(String(e.stack || e).slice(0, 400))); p.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  await p.addInitScript(() => {
    // the page's clock, once it has booted: frames and timers come only when __pump asks for them
    const raf = window.requestAnimationFrame.bind(window), st = window.setTimeout.bind(window); let own = false, now = 0, q = [], timers = [];
    window.requestAnimationFrame = f => { if (own) { q.push(f); return 1; } return raf(t => { now = t; own ? q.push(f) : f(t); }); };
    window.setTimeout = (f, ms, ...a) => { if (!own || typeof f !== 'function') return st(f, ms, ...a); timers.push({ at: now + (ms || 0), f }); return -1; };
    window.__own = () => { own = true; };
    /** the page's own clock runs again (loads and compiles want it) */
    window.__free = () => { own = false; const run = q, late = timers; q = []; timers = []; for (const f of run) window.requestAnimationFrame(f); for (const t of late) st(t.f, 0); };
    window.__pump = (sec, stop, step = 1 / 30) => { const end = now + sec * 1000; while (now < end - 0.01) { now += step * 1000; for (const t of timers.filter(t => t.at <= now)) { timers.splice(timers.indexOf(t), 1); t.f(); } const run = q; q = []; for (const f of run) f(now); if (stop && stop()) return true; } return false; };
  });
  await p.goto(url); await p.waitForFunction(() => window.__game && window.__game.state === 'title' && !window.__game.view.busy, null, { timeout: 60000 });
  await p.evaluate(() => {
    const V = window.__game.view, R = V.renderer, draw = R.render; window.__draw = true;
    R.render = function (...a) { if (window.__draw) return draw.apply(R, a); };
    const probe = V.captureProbe; V.captureProbe = function (...a) { if (window.__draw) return probe.apply(V, a); }; // (a probe of nothing would put the lights out)
  });
  return p;
}

/** A match on autopilot, `seconds` in, with its buzzer due within the second. place: where the player finishes (0: as it falls). */
const run = (p, { mode = 'toyrun', quality = 'low', seconds = 30, place = 0, calm = false, scores = null, noBest = false, seed = 0.31 } = {}) => p.evaluate(async ([mode, quality, seconds, place, calm, scores, noBest, seed]) => {
  const g = window.__game, V = g.view; window.__free(); window.__draw = true;
  g.settings.quality = quality; g.settings.reduceMotion = calm; g.host.applySettings();
  const rnd = Math.random; Math.random = () => seed; g.startMatch({ mode, minutes: 10, difficulty: 1 }); Math.random = rnd; g.autopilot(true); // (the same match every time)
  for (let i = 0; i < 4 || V.busy; i++) await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
  window.__own(); window.__draw = false;
  const w = g.w; let ms = 0, n = 0; const t0 = performance.now();
  while (w.ms.phase !== 'ended' && w.time < seconds) { V.interp.pre(w); w.step(); const a = performance.now(); g.tape.tick(w); ms += performance.now() - a; n++; }
  if (noBest) g.tape.tick = () => {}, g.tape.best = null, g.tape.cands.length = 0;
  if (mode !== 'lss') {
    if (place) { const o = w.shoppers.filter(s => s.id).map(s => s.score).sort((x, y) => y - x); w.shoppers[0].prize += (place === 1 ? o[0] + 3 : place > 15 ? 0 : o[place - 2]) - w.shoppers[0].score; }
    w.ms.duration = w.time + 0.7;
    if (scores) { const step = w.step.bind(w); w.step = () => { for (const s of w.shoppers) if (scores[s.id] !== undefined) s.prize += scores[s.id] - s.score; step(); }; }
  } else { // everybody but one goes out over the next second, by the game's own rule
    const live = w.shoppers.filter(s => s.state !== 'out'), last = place === 1 ? 0 : live.find(s => s.id).id, seq = live.filter(s => s.id !== last);
    if (place > 1) { const me = seq.splice(seq.findIndex(s => s.id === 0), 1)[0]; seq.splice(Math.max(0, seq.length - (place - 2)), 0, me); }
    let k = 0; const step = w.step.bind(w); w.step = () => { step(); if (w.ms.phase === 'play' && w.tick % 4 === 0 && k < seq.length) { const s = seq[k++]; g.knockout(s.id); s.outAt = w.tick + 1; } };
  }
  return { sim: +w.time.toFixed(1), tapeMsPerTick: +(ms / n).toFixed(3), wall: Math.round(performance.now() - t0), best: g.tape.best && { ...g.tape.best.blow, frames: g.tape.best.frames.length } };
}, [mode, quality, seconds, place, calm, scores, noBest, seed]);

/** The modelled kids, all of them, on from the next frame. In play each goes live once its meshes have had a warm-up draw,
 *  one a frame; a match that is run ahead without drawing would be photographed with the stand-in figures. Returns how
 *  many never got their files. */
async function kids(p) {
  for (let i = 0; i < 300 && !await p.evaluate(() => __game.view.actors.rigs.every(r => r.kid)); i++) await p.waitForTimeout(200);
  return p.evaluate(() => { let bare = 0; for (const r of __game.view.actors.rigs) if (r.kid) r.kid.compiled = true; else bare++; return bare; });
}

module.exports = { launch, open, run, kids };
