// Launch ramps, photographed: the preview while placing one, the run-up, the flight, the trick, the landing, the pay.
//   node tools/ramp-shots.cjs <url of dev.html> <prefix> [quality=medium] [w=1600] [h=900] [over|flat]
// Every step is also checked: what the HUD says, that the camera keeps the driver in the picture, that hands stay on
// the bar. Exits 1 on a failure or a page error.
const lib = require('./ending-lib.cjs');
const [, , url, prefix, quality = 'medium', W = '1600', H = '900', where = 'over'] = process.argv;
(async () => {
  const b = await lib.launch(), errors = [], p = await lib.open(b, url, { w: +W, h: +H, errors }); let bad = 0;
  const ok = (n, pass, got = '') => { console.log((pass ? 'ok   ' : 'FAIL ') + n + (pass ? '' : ' — ' + JSON.stringify(got))); if (!pass) bad++; };
  const shot = async (n) => { await p.evaluate(() => { __draw = true; __pump(1 / 60, null, 1 / 60); __draw = false; }); await p.screenshot({ path: `${prefix}-${n}.png` }); };
  await p.evaluate(async ([q, where]) => {
    const g = __game; __free(); Object.assign(g.host.profile, { matches: 30, practiceDone: true }); g.settings.quality = q; g.host.applySettings();
    const r = Math.random; Math.random = () => 0.31; g.startMatch({ mode: 'toyrun', minutes: 10, difficulty: 1 }); Math.random = r;
    for (let i = 0; i < 4 || g.view.busy; i++) await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
    __own(); __draw = false;
    while (g.w.ms.phase !== 'play') { g.view.interp.pre(g.w); g.w.step(); g.tape.tick(g.w); }
    __pump(2);
    const w = g.w, me = w.shoppers[g.me], sites = g.rampSites(w.map, w.nav).filter(s => s.dash && (where === 'over') === s.over && (where === 'over' || w.map.solids.every(o => Math.hypot((o.x0 + o.x1) / 2 - s.x, (o.y0 + o.y1) / 2 - s.y) > 0)));
    const q0 = sites[Math.floor(sites.length * 0.4)], a = Math.atan2(q0.y - q0.ry, q0.x - q0.rx), c = w.carts[me.cartId];
    window.__q = q0; window.__a = a; w.ms.segAt = 1e9;
    // a kit in the tote, standing where a player would stand to unfold it
    Object.assign(me, { state: 'foot', x: q0.x - Math.cos(a) * 3.4, y: q0.y - Math.sin(a) * 3.4, z: 0, vx: 0, vy: 0, yaw: a, protect: 0 }); c.driver = -1; c.x = q0.rx - Math.cos(a) * 0.4; c.y = q0.ry - Math.sin(a) * 0.4; c.yaw = a; c.vx = c.vy = 0;
    const kit = w.items.find(i => i.kind === 'track' && i.loc === 0); w.moveItem(kit, 2, me.id); g.view.camYaw = a; g.view.camPitch = 0.3;
    for (const s of w.shoppers) if (s !== me && Math.hypot(s.x - q0.x, s.y - q0.y) < 12) { s.x = 42; s.y = 78; }
    window.__kit = kit.id;
  }, [quality, where]);
  ok('sixteen modelled kids', !await lib.kids(p));
  // --- placing it: the bots stand still for this, and the player's hands are ours
  const drive = (secs, until) => p.evaluate(([secs, until]) => { const g = __game; __pump(secs, until ? new Function('g', 'w', 'me', 'return ' + until).bind(null, g, g.w, g.w.shoppers[g.me]) : null, 1 / 60); }, [secs, until]);
  await p.evaluate(() => { const g = __game, me = g.w.shoppers[g.me]; me.preview = { item: __kit, x: __q.x, y: __q.y, rot: __q.rot, ok: true, reason: '' }; g.hold = (cmd) => { Object.assign(cmd, { buildX: __q.x, buildY: __q.y, aimYaw: __a, mx: 0, my: 0, interact: false }); }; });
  await drive(1.6); await shot('1-place');
  ok('the preview says where a jump lands', /LANDS \d+ M OUT/.test(await p.evaluate(() => document.querySelector('.preview-s')?.textContent ?? '')), await p.evaluate(() => document.querySelector('.preview')?.textContent));
  await p.evaluate(() => { const g = __game, w = g.w, me = w.shoppers[g.me]; me.preview = null; w.moveItem(w.items[__kit], 5, -1); w.addPiece('ramp', me.id, __q.x, __q.y, __q.rot); w.emit('buildDone', { a: me.id, b: w.pieces.length - 1, x: __q.x, y: __q.y, k: 'ramp' });
    const c = w.carts[me.cartId]; Object.assign(me, { state: 'cart', downT: 0, stun: 0, protect: 0 }); c.driver = me.id; c.vx = Math.cos(__a) * 6; c.vy = Math.sin(__a) * 6;
    // somebody standing about where it comes down
    const v = w.shoppers[(g.me + 3) % 16]; window.__v = v.id; Object.assign(v, { state: 'foot', x: __q.lx, y: __q.ly, vx: 0, vy: 0, protect: 0, downT: 0, dodgeT: 0 }); if (v.cartId >= 0) w.carts[v.cartId].driver = -1; v.brain.goal = { k: 'none', id: -1, x: 0, y: 0, t: 0, step: 0 };
    let threw = false; g.hold = (cmd) => { const c = w.carts[me.cartId]; Object.assign(cmd, { throttle: 1, sprint: true, steer: 0, release: false, dodge: false, taunt: false }); if (c.fly > 0.02 && !threw) { cmd.taunt = true; threw = true; } Object.assign(v, { x: __q.lx, y: __q.ly, vx: 0, vy: 0, dodgeT: 0, protect: 0 }); };
  });
  await drive(0.25); await shot('2-runup');
  await drive(3, 'w.carts[me.cartId].ramp >= 0 && w.carts[me.cartId].z > 0.55'); await shot('3-climb');
  await drive(3, 'w.carts[me.cartId].fly > 0.2'); await shot('4-trick');
  await drive(3, 'w.carts[me.cartId].fly > 0.42'); await shot('5-trick2');
  const at = await p.evaluate(() => { const g = __game, me = g.w.shoppers[g.me], o = {}; const r = g.view.project(me.x, me.y, me.z + 0.8, o); return { r, x: o.x / innerWidth, y: o.y / innerHeight, chip: [...document.querySelectorAll('.cd')].map(e => e.textContent).join('|') }; });
  ok('the driver stays in the picture', at.r && at.x > 0.2 && at.x < 0.8 && at.y > 0.15 && at.y < 0.85, at);
  await drive(3, 'w.carts[me.cartId].fly > 0.75'); await shot('6-down');
  await drive(3, 'w.carts[me.cartId].fly <= 0'); await drive(0.12); await shot('7-land');
  await drive(0.7); await shot('8-pay');
  const end = await p.evaluate(() => { const g = __game, me = g.w.shoppers[g.me]; return { flown: me.flown.length, prize: me.prize, air: me.stat.air, state: me.state, downT: g.w.shoppers[__v].downT, alert: [...document.querySelectorAll('.alert')].map(e => e.textContent).filter(Boolean).join(' / ') }; });
  ok('a stamp and two boxes for a jump with a trick', end.flown === 1 && end.prize >= 2, end);
  ok('the card is called out', /FREQUENT FLYER 1 OF 4/.test(end.alert), end);
  ok('whoever was underneath is on the floor', end.downT > 0, end);
  console.log(JSON.stringify(end)); ok('no page errors', !errors.length, errors);
  await b.close(); process.exit(bad ? 1 : 0);
})();
