// node tools/segments.cjs <html(dev build)> <outPrefix> <shots, comma separated> [w] [h] [scale]
// Stages each show segment in a real match and photographs it. Shots: golden-warn golden-loose golden-held golden-mine
// bounty-warn bounty bounty-me lights-warn lights lights-mine lights-out cord-warn cord cord-pull jump-warn jump-set jump-ramp jump-wide jump-court jump-lane jump-grid jump-air jump-mine jump-done dump grudge lss table map end.
// STILL=1 leaves the local contestant standing where the shot was staged. PHONE=1 photographs them on an emulated phone; QUALITY=low|medium|high forces a tier.
// BURST=n takes n pictures in a row. Give an http URL (node tools/serve.mjs out 8787) to see the real kids, textures
// and voices; from a file the game falls back to its procedural cast.
const { chromium } = require('playwright');
const [html, prefix, list, W = '1280', H = '720', S = '1'] = process.argv.slice(2);
const LIB = `
  window.__seg = {
    ff(n){ const g=__game,w=g.w; for(let i=0;i<n;i++){ g.view.interp.pre(w); w.step(); for(const e of w.events) g.dispatch ? g.dispatch(e) : g.view.event(e,w,0); } },
    until(f,max=60*60){ const g=__game,w=g.w; for(let i=0;i<max;i++){ if(f(w)) return i; this.ff(1); } return -1; },
    start(kind, me){ const g=__game; g.input.requestLock=()=>{}; g.startMatch({mode:'toyrun',difficulty:'normal',minutes:10}); const w=g.w;
      this.until(w=>w.ms.phase==='play'); g.autopilot(true); this.ff(60*20); w.ms.bag=[kind]; w.ms.segAt=w.time; this.ff(2); g.view.setMode('chase'); return w.ms.seg && w.ms.seg.kind; },
    // put the local shopper on their feet at a spot, looking at a point
    stand(x,y,tx,ty){ const g=__game,w=g.w,s=w.shoppers[0]; if(s.state==='cart'){ s.state='foot'; const c=w.carts[s.cartId]; if(c) c.driver=-1; }
      s.x=x;s.y=y;s.vx=s.vy=0; s.yaw=Math.atan2(ty-y,tx-x); s.protect=99; g.view.interp.reset(w); g.view.camYaw=s.yaw; g.view.camPitch=0.12; },
    // the nearest open floor to a point at a given range
    near(x,y,r){ const w=__game.w; for(let k=0;k<40;k++){ const a=k*2.399, q=r+(k%5)*0.3, px=x+Math.cos(a)*q, py=y+Math.sin(a)*q; if(px>1&&py>1&&px<83&&py<83&&!w.nav.blocked(px,py,false)&&w.los(px,py,x,y)) return [px,py]; } return [x+r,y]; },
    // a spot on the Big Jump's course: metres along the flight path from the middle of the court, metres to the side of it
    at(a,s=0){ const d=[[1,0],[0,1],[-1,0],[0,-1]][__game.w.ms.seg.jump.dir]; return [42+d[0]*a-d[1]*s, 42+d[1]*a+d[0]*s]; },
    // the local contestant at the wheel, rolling at the ramp from here
    drive(a,speed=0,s=0){ const g=__game,w=g.w,me=w.shoppers[0],c=w.carts[me.cartId],d=[[1,0],[0,1],[-1,0],[0,-1]][w.ms.seg.jump.dir],[x,y]=this.at(a,s); Object.assign(c,{x,y,z:0,vz:0,yaw:Math.atan2(d[1],d[0]),vx:d[0]*speed,vy:d[1]*speed,driver:0,fly:0,ramp:-1,loose:-1,thief:-1});
      Object.assign(me,{state:'cart',x,y,downT:0,stun:0,noGrip:0,protect:0,act:null,boostCd:0}); g.view.interp.reset(w); g.view.snapBehind(c.yaw); },
    // a fixed camera on the course: from here (metres along, to the side, up) looking there
    cam(a,s,h,b,q,k,fov=52){ const v=__game.view,[px,py]=this.at(a,s),[lx,ly]=this.at(b,q); const set=v.setMode.bind(v); set('still'); v.setMode=()=>{}; Object.assign(v.still,{px,py,pz:h,lx,ly,lz:k,fov}); document.querySelectorAll('.ar-ui').forEach(e=>e.style.visibility='hidden'); },
    look(x,y,r){ const [a,b]=this.near(x,y,r); this.stand(a,b,x,y); },
  };`;
const SHOTS = {
  'golden-warn': ['golden', `const g=w.ms.seg; Z.until(w=>w.ms.seg.t>5); Z.look(g.x,g.y,6.5);`],
  'golden-loose': ['golden', `const g=w.ms.seg; w.shoppers.forEach(s=>{if(s.id&&s.id<20)s.state==='foot'&&(s.downT=0)}); Z.until(w=>w.ms.seg.phase==='live'); Z.until(w=>w.ms.seg.holder>=0); const h=w.ms.seg.holder; Z.until(w=>w.ms.seg.holder<0||w.ms.seg.phase!=='live'); Z.look(w.ms.seg.x,w.ms.seg.y,4.5);`],
  'golden-held': ['golden', `Z.until(w=>w.ms.seg.phase==='live'&&w.ms.seg.holder>0); Z.ff(60); const h=w.shoppers[Math.max(1,w.ms.seg.holder)]; Z.look(h.x,h.y,4);`],
  'golden-mine': ['golden', `Z.until(w=>w.ms.seg.phase==='live'); const g=w.ms.seg; for(const s of w.shoppers) if(s.id) { s.koT=0; } const s=w.shoppers[0]; const [a,b]=Z.near(g.x,g.y,0.2); Z.stand(a,b,42,42); if(g.holder>=0){ w.shoppers[g.holder].gold=false; g.tokens.length=0; } s.gold=true; g.holder=0; s.gadget=null; s.tote.length=0; g.tokens.length=0; Z.ff(20);`],
  // alone with the golden box, in the open: the carry, and with BURST the slam
  'golden-pose': ['golden', `Z.until(w=>w.ms.seg.phase==='live'); const g=w.ms.seg; __game.autopilot(false); if(g.holder>=0) w.shoppers[g.holder].gold=false; for(const o of w.shoppers) if(o.id&&o.state==='foot'){ o.x=6+o.id*2; o.y=78; o.act=null; } const s=w.shoppers[0]; g.tokens.length=0; s.gold=true; g.holder=0; s.gadget=null; s.tote.length=0; Z.stand(45,38,42,42); s.protect=99; s.x=45; view.camYaw+=+(G.yawOff||0);`],
  'bounty-warn': ['bounty', `Z.ff(120); const h=w.shoppers[w.ms.seg.holder]; Z.look(h.x,h.y,5);`],
  'bounty': ['bounty', `Z.until(w=>w.ms.seg.phase==='live'); Z.ff(60*4); const h=w.shoppers[w.ms.seg.holder]; Z.look(h.x,h.y,4.5);`],
  'bounty-me': ['bounty', `w.ms.seg.holder=0; Z.until(w=>w.ms.seg.phase==='live'); Z.ff(90);`],
  'lights-warn': ['lights', `const g=w.ms.seg; Z.until(w=>w.ms.seg.t>4); Z.look(g.x,g.y,6);`],
  'lights': ['lights', `const g=w.ms.seg; Z.until(w=>w.ms.seg.phase==='live'); Z.ff(70); const k=g.tokens[0]; Z.look(k.x,k.y,4);`],
  'lights-mine': ['lights', `const g=w.ms.seg; Z.until(w=>w.ms.seg.phase==='live'); Z.ff(60*6); const k=g.tokens[0]||{x:g.x,y:g.y}; Z.look(k.x,k.y,5); w.shoppers[0].glow=3;`],
  'lights-out': ['lights', `const g=w.ms.seg; Z.until(w=>w.ms.seg.phase==='live'); Z.ff(90); const cx=(g.dept%3)*28+14, cy=Math.floor(g.dept/3)*28+14; const dx=42-cx, dy=42-cy, L=Math.hypot(dx,dy)||1; const [a,b]=Z.near(42,42,3); Z.stand(a,b,cx,cy); view.camPitch=-0.12;`],
  'cord-warn': ['cord', `Z.until(w=>w.ms.seg.t>7); Z.look(42,42,6);`],
  'cord': ['cord', `Z.until(w=>w.ms.seg.phase==='live'); Z.until(w=>w.ms.seg.holder>0,60*12); Z.ff(24); Z.look(42,42,4);`],
  'cord-pull': ['cord', `Z.until(w=>w.ms.seg.phase==='live'); for(const o of w.shoppers) if(o.id&&o.state==='foot'){ o.x=6+o.id*2; o.y=78; o.act=null; } w.ms.seg.holder=-1; Z.stand(41.1,42,42,42); w.ms.seg.pull=0.5; __game.autopilot(false); w.shoppers[0].protect=99;`, 'KeyE'],
  // the cord pays off on the player: from the follow camera, tank included
  'dump-me': ['cord', `Z.until(w=>w.ms.seg.phase==='live'); for(const o of w.shoppers) if(o.id&&o.state==='foot'){ o.x=6+o.id*2; o.y=78; o.act=null; } Z.stand(46,47,42,42); w.ms.dumps.push({t:1.1,v:0,by:3,x:46,y:47}); G.dispatch({type:'dump',a:3,b:0,x:46,y:47}); w.shoppers[0].protect=0; __game.autopilot(false);`],
  'grudge': ['bounty', `const s=w.shoppers[0]; Z.until(w=>w.ms.seg.phase==='live'); const o=w.shoppers.find(o=>o.id&&o.state==='foot'&&o.id!==w.ms.seg.holder); s.heat[o.id]=6; s.rival=o.id; Z.look(o.x,o.y,4); G.dispatch({type:'grudge',a:0,b:o.id,n:6}); __game.autopilot(false);`],
  'jump-warn': ['jump', `Z.until(w=>w.ms.seg.t>7.6); Z.stand(...Z.at(-19,1.2),...Z.at(-8,0));`],
  'jump-set': ['jump', `Z.until(w=>w.ms.seg.t>7.8); Z.cam(0.5,5.6,2.6,-8.4,0,0.9);`],
  'jump-ramp': ['jump', `Z.until(w=>w.ms.seg.t>7.8); Z.cam(-16.5,-2.2,2.3,-8.5,0,1,48);`],
  'jump-wide': ['jump', `Z.until(w=>w.ms.seg.phase==='live'&&w.ms.seg.jump.jumps>2); Z.until(w=>w.carts.some(c=>c.fly>0.25&&c.ramp===w.ms.seg.jump.piece)); Z.cam(-1,10.5,3.2,-1,0,1.6,62);`],
  'jump-court': ['jump', `Z.until(w=>w.ms.seg.t>8); Z.stand(...Z.at(5.5,3.4),...Z.at(-6,0));`],
  'jump-lane': ['jump', `Z.until(w=>w.ms.seg.phase==='live'&&w.ms.seg.jump.jumps>1); Z.stand(...Z.at(13,-2.4),...Z.at(0,0));`],
  'jump-grid': ['jump', `Z.until(w=>w.ms.seg.phase==='live'); __game.autopilot(false); Z.drive(-20,0);`],
  'jump-air': ['jump', `__game.autopilot(false); Z.until(w=>w.ms.seg.phase==='live'); Z.until(w=>w.ms.seg.jump.jumps>2); Z.drive(-13,10.5); for(let i=0;i<120&&w.carts[0].fly<=0.55;i++){ w.shoppers[0].cmd.throttle=1; Z.ff(1); }`],
  'jump-mine': ['jump', `__game.autopilot(false); Z.until(w=>w.ms.seg.phase==='live'); Z.until(w=>w.ms.seg.jump.jumps>1); Z.drive(-15,10.5); let n=0; for(let i=0;i<300;i++){ Z.ff(1); if(w.events.some(e=>e.type==='jumpScore'&&e.a===0)) { Z.ff(12); break; } }`],
  // the player's own best: what the alert, the card and the flag say
  'jump-lead': ['jump', `__game.autopilot(false); Z.until(w=>w.ms.seg.phase==='live'); for(const o of w.shoppers) if(o.id&&o.state==='foot'){ o.x=6+o.id*2; o.y=78; o.act=null; } Z.drive(-15,10.5); for(let i=0;i<200;i++){ const c=w.carts[0],s=w.shoppers[0]; s.cmd.throttle=1; Z.ff(1); if(c.ramp>=0&&c.fly<=0) { s.boostCd=0; c.vx*=1.02; c.vy*=1.02; } if(w.events.some(e=>e.type==='jumpScore'&&e.a===0)) break; } Z.ff(3);`],
  // one life each: the crew bring the carts round
  'jump-lss': ['jump', `Z.until(w=>w.ms.seg.phase==='live'); w.ms.seg=null; w.mode='lss'; w.ms.closures=[]; w.ms.bag=['jump']; w.ms.segAt=w.time; for(const s of w.shoppers) if(s.state==='cart'){ s.state='foot'; w.carts[s.cartId].driver=-1; } Z.ff(2); Z.until(w=>w.ms.seg.t>4.2); __game.autopilot(false); Z.stand(...Z.at(-29.5,0.4),...Z.at(-8,0));`],
  'jump-done': ['jump', `Z.until(w=>w.ms.seg.phase==='done'); Z.ff(30); Z.stand(...Z.at(12,3),...Z.at(0,0));`],
  'lss': ['cord', `Z.until(w=>w.ms.seg.phase==='live'); Z.ff(30); w.mode='lss'; Z.look(42,42,5);`],
  'table': ['golden', `w.shoppers.forEach((s,i)=>s.prize=(i*5)%7); Z.ff(30);`, 'Tab'],
  'map': ['lights', `Z.until(w=>w.ms.seg.phase==='live'); Z.ff(20);`, 'KeyM'],
  'end': ['golden', `w.shoppers.forEach((s,i)=>s.prize=(i*5)%7); for(const r of w.ms.restocks) r.warned=r.done=true; w.ms.leaderCalled=true; w.time=w.ms.duration-0.4; Z.ff(60*4);`],
  'dump': ['cord', `Z.until(w=>w.ms.seg.phase==='live'); Z.until(w=>w.ms.dumps.length>0); const d=w.ms.dumps[0]; const v=w.shoppers[Math.max(0,d.v)]; Z.ff(8); Z.look(v.x,v.y,5.5); view.camPitch=-0.02;`],
};
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const phone = !!process.env.PHONE;
  const p = await b.newPage(phone ? { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { viewport: { width: +W, height: +H }, deviceScaleFactor: +S });
  const errs = new Set();
  p.on('pageerror', e => errs.add('PAGEERROR ' + e.message + ' ' + (e.stack || '').split('\n')[1]));
  p.on('console', m => { if (m.type() === 'error') errs.add(m.text().slice(0, 600)); });
  await p.goto(/^https?:/.test(html) ? html : 'file://' + html); await p.waitForFunction(() => window.__game && __game.state === 'title', null, { timeout: 180000 });
  if (phone) await p.touchscreen.tap(400, 200);
  if (process.env.QUALITY) await p.evaluate(q => __game.view.setQuality(q), process.env.QUALITY);
  await p.evaluate(LIB);
  for (const name of list.split(',')) {
    const [kind, code, hold] = SHOTS[name];
    try {
      const r = await p.evaluate(([kind, code]) => { const Z = window.__seg, G = __game; const k = Z.start(kind); const w = G.w, view = G.view; new Function('Z', 'w', 'view', 'G', code)(Z, w, view, G); const g = w.ms.seg; return k + ' ' + (g ? `${g.phase} t=${g.t.toFixed(1)} holder=${g.holder} pool=${g.pool} tokens=${g.tokens.length} pull=${g.pull.toFixed(1)}` : 'none'); }, [kind, code]);
      if (/^http/.test(html)) await p.waitForFunction(() => __game.view.actors.rigs.some(r => r.kid && r.kid.live), null, { timeout: 90000 }).catch(() => console.log('  (no skinned kids)'));
      if (process.env.STILL) await p.evaluate(() => { __game.autopilot(false); __game.w.shoppers[0].protect = 99; });
      if (hold) await p.keyboard.down(hold);
      await p.waitForTimeout(+(process.env.WAIT || 2600));
      await p.screenshot({ path: `${prefix}-${name}.png`, timeout: 180000 });
      for (let i = 1; i < +(process.env.BURST || 1); i++) await p.screenshot({ path: `${prefix}-${name}-${i}.png`, timeout: 180000 });
      if (hold) await p.keyboard.up(hold);
      console.log(name, '→', r);
    } catch (e) { console.log(name, 'FAILED', e.message.split('\n')[0]); }
  }
  if (errs.size) console.log([...errs].slice(0, 8).join('\n'));
  await b.close();
})();
