// node tools/scraps.cjs <url or html (dev build)> <outPrefix> <shots, comma separated> [w] [h] [scale]
// Stages weapons and rams in a real match and photographs them on a clock the script drives itself, so a slow machine
// still gets the exact moment. Shots: stand stand-empty stand-cart court rattled homer ram bowl crash catch loose robbed mine map
// Each shot lists the moments (in ticks after the staging) it wants a picture of. PHONE=1 uses an emulated phone.
const { chromium } = require('playwright');
const [html, prefix, list, W = '1280', H = '720', S = '1'] = process.argv.slice(2);
const INIT = `(() => {
  const raf = window.requestAnimationFrame.bind(window), now = performance.now.bind(performance);
  let man = false, vt = 0, q = [];
  performance.now = () => (man ? vt : now());
  window.requestAnimationFrame = cb => { if (!man) return raf(t => (man ? q.push(cb) : cb(t))); q.push(cb); return 0; };
  window.__clock = { hold() { vt = now(); man = true; }, tick(n, ms = 1000 / 60) { for (let i = 0; i < n; i++) { vt += ms; const c = q; q = []; for (const f of c) f(vt); } }, go() { man = false; const c = q; q = []; for (const f of c) raf(f); } };
})()`;
const LIB = `window.__z = {
  ff(n){ const g=__game,w=g.w; for(let i=0;i<n;i++){ g.view.interp.pre(w); w.step(); for(const e of w.events) g.dispatch ? g.dispatch(e) : g.view.event(e,w,0); } },
  start(mode){ const g=__game; g.input.requestLock=()=>{}; g.startMatch({mode:mode||'toyrun',difficulty:'normal',minutes:10}); const w=g.w; for(let i=0;i<4000&&w.ms.phase!=='play';i++) this.ff(1); g.autopilot(false); w.ms.segAt=1e9; this.ff(30); g.view.setMode('chase'); this.clear(); return w; },
  // everybody else to the far end of the store, standing still
  clear(){ const w=__game.w; for(const o of w.shoppers) if(o.id){ o.brain.goal={k:'wait',id:-1,x:9999,y:0,t:0,step:0}; o.brain.thinkT=1e9; o.brain.skill=-1; o.brain.ref=true; const c=w.carts[o.cartId]; if(c){ c.driver=-1; c.x=6+o.id*4.4; c.y=80; c.vx=c.vy=0; } o.state='foot'; o.act=null; o.gadget=null; o.x=6+o.id*4.4; o.y=77.4; o.vx=o.vy=0; o.protect=0; } },
  put(id,x,y,yaw){ const s=__game.w.shoppers[id]; if(s.state==='cart') __game.w.carts[s.cartId].driver=-1; s.state='foot'; s.x=x;s.y=y;s.z=0;s.vx=s.vy=s.kx=s.ky=0;s.yaw=s.aimYaw=yaw;s.downT=s.stun=s.protect=0;s.downImm=0;s.impactImm=0;s.gadget=null; __game.view.interp.reset(__game.w); return s; },
  look(yaw,pitch){ const v=__game.view; v.camYaw=yaw; v.camPitch=pitch===undefined?0.14:pitch; },
  // the player on a handle, rolling
  drive(id,x,y,yaw,v){ const w=__game.w,s=w.shoppers[id],c=w.carts[s.cartId>=0?s.cartId:id]; s.cartId=c.id; s.state='cart'; c.driver=id; c.x=x;c.y=y;c.yaw=yaw;c.vx=Math.cos(yaw)*v;c.vy=Math.sin(yaw)*v;c.speed=v; s.yaw=s.aimYaw=yaw;s.x=x-Math.cos(yaw)*1.1;s.y=y-Math.sin(yaw)*1.1;s.protect=0;s.downT=0; for(let i=0;i<6&&!c.items.length;i++){} __game.view.interp.reset(w); return c; },
  box(n,id){ const w=__game.w; let k=0; for(const it of w.items){ if(k>=n) break; if(it.loc===0){ w.take?w.take(it):0; const s=w.shoppers[id]; if(w.toTote){ w.toTote(it,s); k++; } else break; } } },
};`;
// [mode, staging, moments, keys held down]
const X = 16, Y = 42; // on the long lane west of the Demo Court
const SHOTS = {
  stand: ['toyrun', `const st=w.stands[4]; Z.put(0,st.x-2.6,st.y+2.2,0.5); Z.look(Math.atan2(-2.2,2.6));`, [40]],
  'stand-near': ['toyrun', `const st=w.stands[4]; Z.put(0,st.x-0.9,st.y+0.9,0.5); Z.look(Math.atan2(-0.9,0.9));`, [40]],
  'stand-empty': ['toyrun', `const st=w.stands[4]; Z.put(0,st.x-0.9,st.y+0.9,0); Z.look(Math.atan2(-0.9,0.9));`, [4, 10, 20, 50], ['tap:KeyE']],
  'stand-cart': ['toyrun', `const st=w.stands[6]; Z.drive(0,st.x-3.2,st.y-0.9,0,3); Z.look(0.1);`, [20, 40]],
  court: ['toyrun', `Z.put(0,36,39,0.3); Z.look(Math.atan2(36.2-39,33.5-36),0.05);`, [30]],
  rattled: ['toyrun', `Z.put(0,${X},${Y},0).gadget={kind:'bat',ammo:9,reload:0}; Z.put(1,${X}+1.5,${Y},Math.PI); Z.look(0);`, [14, 26, 60], ['tap:mouse']],
  homer: ['toyrun', `Z.put(0,${X},${Y},0); const v=Z.put(2,${X}+1.5,${Y},0), u=Z.put(3,${X}+4,${Y}+0.1,Math.PI); Z.look(0); G.w.shoppers[0].gadget={kind:'bat',ammo:9,reload:0};`, [14, 24, 40, 60], ['hold:mouse:50']],
  ram: ['toyrun', `Z.put(1,${X}+7,${Y},0); Z.put(2,${X}+9.2,${Y}+0.15,Math.PI); Z.put(3,${X}+8,${Y}+1.6,2); Z.box&&Z.box(3,1); Z.drive(0,${X},${Y},0,11.4); Z.look(0);`, [12, 24, 30, 36, 44, 56, 72, 90], ['KeyW', 'ShiftLeft']],
  bowl: ['toyrun', `Z.put(1,${X}+7,${Y}-0.25,0); Z.put(2,${X}+9,${Y}-0.1,Math.PI); Z.put(3,${X}+10.4,${Y}+0.4,2); Z.drive(0,${X},${Y},0,11.6); Z.look(0.0,0.3);`, [30, 40, 50, 64], ['KeyW', 'ShiftLeft']],
  crash: ['toyrun', `Z.drive(1,${X}+9,${Y},Math.PI,5); Z.drive(0,${X},${Y},0,11.4); Z.look(0);`, [20, 28, 36, 50], ['KeyW', 'ShiftLeft']],
  catch: ['toyrun', `Z.put(0,${X},${Y},0); Z.put(1,${X}+7,${Y},Math.PI); Z.look(0); w.projs.push({id:9999,kind:'ball',owner:1,x:${X}+6.3,y:${Y},z:1.2,vx:-17,vy:0,vz:1.2,life:3,bounces:0,dead:false});`, [12, 20, 30]],
  loose: ['toyrun', `const c=w.carts[1]; for(const it of w.items){ if(c.items.length>=9) break; if(it.loc===0) w.moveItem(it,3,1); } Z.drive(1,${X}+3.2,${Y}+0.4,0.5,0.5); Z.look(0.2); w.carts[1].driver=-1; w.shoppers[1].state='foot'; w.carts[1].loose=w.time+5; w.shoppers[1].downT=3.5; Z.put(0,${X}+1.3,${Y}-0.1,0.4);`, [4, 30, 62, 74, 100], ['KeyE']],
  robbed: ['toyrun', `const c=w.carts[0]; for(const it of w.items){ if(c.items.length>=9) break; if(it.loc===0) w.moveItem(it,3,0); } Z.put(0,${X},${Y},0); c.driver=-1; w.shoppers[0].cartId=-1; w.shoppers[0].lostCart=0; w.shoppers[0].lostT=w.time; const o=w.shoppers[2]; o.cartId=0; c.owner=2; Z.drive(2,${X}+7,${Y}-0.5,0.1,2); Z.look(0);`, [20]],
  mine: ['toyrun', `const c=w.carts[0]; for(const it of w.items){ if(c.items.length>=9) break; if(it.loc===0) w.moveItem(it,3,0); } Z.drive(0,${X}+3,${Y}+0.4,0.4,0); c.driver=-1; Z.put(0,${X},${Y},0); c.loose=w.time+5; Z.look(0);`, [20]],
  // a six-way scrap round the player, everybody a little hurt, blows landing on a clock
  brawl: ['toyrun', `Z.put(0,${X},${Y},0); Z.look(0); const at=[[2.0,0.1],[2.6,1.3],[2.9,-1.2],[4.2,0.5],[5.6,-0.4],[-1.8,0.6]]; at.forEach(([x,y],i)=>{ const s=Z.put(i+1,${X}+x,${Y}+y,Math.atan2(-y,-x)); s.comp=88-i*11; }); w.shoppers[0].lastHurt=w.time; w.shoppers[3].gadget={kind:'bat',ammo:9,reload:0}; window.__hit=(b,k)=>w.emit&&w.emit(k,{a:0,b,x:w.shoppers[b].x,y:w.shoppers[b].y,n:3});`, [20, 24, 30, 44], ['tap:mouse', 'tap:mouse', 'hold:mouse:34']],
  // three rivals squaring up at once: a bat (guard), a charged punch (dodge) and one behind
  tells: ['toyrun', `Z.put(0,${X},${Y},0); Z.look(0); const a=Z.put(1,${X}+2.4,${Y}+0.9,Math.PI), b=Z.put(2,${X}+2.2,${Y}-0.9,Math.PI), d=Z.put(4,${X}-2.4,${Y}+0.3,0); a.gadget={kind:'bat',ammo:9,reload:0}; const st2=w.step; let n=0; w.step=function(){ n++; for(const s of [a,b,d]){ s.cmd.aimYaw=s.aimYaw=s.yaw=Math.atan2(${Y}-s.y,${X}-s.x); if(s!==b){ s.tellK=s===a?'bat':'jab'; s.tellOn=0; s.tellD=1; s.tellT=Math.max(0.05,1-n/60); } } st2.call(this); b.charge=Math.min(0.5,0.13+n/90); b.stun=0; };`, [6, 24, 40]],
  // flattened by a flying tackle, and the card that says so
  downed: ['toyrun', `Z.put(0,${X},${Y},0); Z.look(0); const c=Z.put(3,${X}+3,${Y},Math.PI); w.shoppers[0].comp=70; c.vx=-7; c.tackleT=0.34; c.atkKind='tackle'; c.ddx=-1; c.ddy=0;`, [24, 44]],
  // knocked out: who did it
  koed: ['toyrun', `Z.put(0,${X},${Y},0); Z.look(0); const c=Z.put(3,${X}+1.4,${Y},Math.PI), d=Z.put(5,${X}+1.2,${Y}+1,Math.PI); d.gadget={kind:'bat',ammo:9,reload:0}; w.shoppers[0].comp=14; for(const o of [c,d]) o.brain.goal={k:'fight',id:0,x:0,y:0,t:0,step:0}; for(const o of [c,d]){ o.brain.skill=0.9; o.brain.ref=false; }`, [60, 130, 200]],
  map: ['toyrun', `Z.put(0,40,48,0);`, [30], ['KeyM']],
};
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const phone = !!process.env.PHONE;
  const p = await b.newPage(phone ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { viewport: { width: +W, height: +H }, deviceScaleFactor: +S });
  const errs = new Set();
  p.on('pageerror', e => errs.add('PAGEERROR ' + e.message + ' ' + (e.stack || '').split('\n')[1]));
  p.on('console', m => { if (m.type() === 'error') errs.add(m.text().slice(0, 600)); });
  await p.addInitScript(INIT);
  await p.goto(/^https?:/.test(html) ? html : 'file://' + html); await p.waitForFunction(() => window.__game && __game.state === 'title', null, { timeout: 180000 });
  if (phone) await p.touchscreen.tap(400, 200);
  if (process.env.QUALITY) await p.evaluate(q => __game.view.setQuality(q), process.env.QUALITY);
  await p.evaluate(LIB);
  let first = true;
  for (const name of list.split(',')) {
    const [mode, code, at, keys = []] = SHOTS[name];
    try {
      await p.evaluate(mode => { __clock.go(); __z.start(mode); }, mode);
      if (first && /^http/.test(html)) { await p.waitForFunction(() => __game.view.actors.rigs.some(r => r.kid && r.kid.live), null, { timeout: 90000 }).catch(() => console.log('  (no skinned kids)')); first = false; }
      await p.waitForTimeout(1500);
      await p.evaluate(code => { __clock.hold(); const Z = __z, G = __game, w = G.w; Z.clear(); window.__ev = []; const st = w.step; w.step = function () { st.call(this); for (const e of this.events) window.__ev.push({ ...e }); }; new Function('Z', 'w', 'G', code)(Z, w, G); }, code);
      // a key is held for the whole shot; 'tap:KeyE' is a press of two frames, 'hold:mouse:34' one of thirty-four
      const press = (k, on) => (k === 'mouse' ? (on ? p.mouse.down() : p.mouse.up()) : on ? p.keyboard.down(k) : p.keyboard.up(k));
      for (const k of keys) {
        const [how, key, n] = k.split(':');
        if (!key) { await press(k, true); continue; }
        await press(key, true); await p.evaluate(n => __clock.tick(n), how === 'tap' ? 3 : +n); await press(key, false);
      }
      let t = 0;
      for (const m of at) {
        const n = m - t; t = m;
        await p.evaluate(n => { for (let i = 0; i < n; i += 2) { __clock.tick(1, 2000 / 60); } }, n);
        await p.screenshot({ path: `${prefix}-${name}-${m}.png`, timeout: 180000 });
      }
      for (const k of keys) if (!k.includes(':')) await press(k, false);
      console.log(name, '→', await p.evaluate(() => [...new Set(window.__ev.map(e => e.type + (e.a === 0 ? '*' : '') + (e.type === 'ram' ? e.n : '')))].join(' ').slice(0, 400)));
    } catch (e) { console.log(name, 'FAILED', e.message.split('\n')[0]); }
  }
  if (errs.size) console.log([...errs].slice(0, 8).join('\n'));
  await b.close();
})();
