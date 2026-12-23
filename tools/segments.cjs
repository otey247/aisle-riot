// node tools/segments.cjs <html(dev build)> <outPrefix> <shots, comma separated> [w] [h] [scale]
// Stages each show segment in a real match and photographs it. Shots: golden-warn golden-loose golden-held golden-mine
// bounty-warn bounty bounty-me lights-warn lights lights-out cord-warn cord cord-pull dump grudge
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
    look(x,y,r){ const [a,b]=this.near(x,y,r); this.stand(a,b,x,y); },
  };`;
const SHOTS = {
  'golden-warn': ['golden', `const g=w.ms.seg; Z.until(w=>w.ms.seg.t>5); Z.look(g.x,g.y,6.5);`],
  'golden-loose': ['golden', `const g=w.ms.seg; w.shoppers.forEach(s=>{if(s.id&&s.id<20)s.state==='foot'&&(s.downT=0)}); Z.until(w=>w.ms.seg.phase==='live'); Z.until(w=>w.ms.seg.holder>=0); const h=w.ms.seg.holder; Z.until(w=>w.ms.seg.holder<0||w.ms.seg.phase!=='live'); Z.look(w.ms.seg.x,w.ms.seg.y,4.5);`],
  'golden-held': ['golden', `Z.until(w=>w.ms.seg.phase==='live'&&w.ms.seg.holder>0); Z.ff(60); const h=w.shoppers[Math.max(1,w.ms.seg.holder)]; Z.look(h.x,h.y,4);`],
  'golden-mine': ['golden', `Z.until(w=>w.ms.seg.phase==='live'); const g=w.ms.seg; for(const s of w.shoppers) if(s.id) { s.koT=0; } const s=w.shoppers[0]; const [a,b]=Z.near(g.x,g.y,0.2); Z.stand(a,b,42,42); if(g.holder>=0){ w.shoppers[g.holder].gold=false; g.tokens.length=0; } s.gold=true; g.holder=0; s.gadget=null; s.tote.length=0; g.tokens.length=0; Z.ff(20);`],
  'bounty-warn': ['bounty', `Z.ff(120); const h=w.shoppers[w.ms.seg.holder]; Z.look(h.x,h.y,5);`],
  'bounty': ['bounty', `Z.until(w=>w.ms.seg.phase==='live'); Z.ff(60*4); const h=w.shoppers[w.ms.seg.holder]; Z.look(h.x,h.y,4.5);`],
  'bounty-me': ['bounty', `w.ms.seg.holder=0; Z.until(w=>w.ms.seg.phase==='live'); Z.ff(90);`],
  'lights-warn': ['lights', `const g=w.ms.seg; Z.until(w=>w.ms.seg.t>4); Z.look(g.x,g.y,6);`],
  'lights': ['lights', `const g=w.ms.seg; Z.until(w=>w.ms.seg.phase==='live'); Z.ff(70); const k=g.tokens[0]; Z.look(k.x,k.y,4);`],
  'lights-mine': ['lights', `const g=w.ms.seg; Z.until(w=>w.ms.seg.phase==='live'); Z.ff(60*6); const k=g.tokens[0]||{x:g.x,y:g.y}; Z.look(k.x,k.y,5); w.shoppers[0].glow=3;`],
  'lights-out': ['lights', `const g=w.ms.seg; Z.until(w=>w.ms.seg.phase==='live'); Z.ff(90); const cx=(g.dept%3)*28+14, cy=Math.floor(g.dept/3)*28+14; const dx=42-cx, dy=42-cy, L=Math.hypot(dx,dy)||1; const [a,b]=Z.near(42,42,3); Z.stand(a,b,cx,cy); view.camPitch=-0.12;`],
  'cord-warn': ['cord', `Z.until(w=>w.ms.seg.t>7); Z.look(42,42,6);`],
  'cord': ['cord', `Z.until(w=>w.ms.seg.phase==='live'); Z.until(w=>w.ms.seg.holder>0,60*12); Z.ff(24); Z.look(42,42,4);`],
  'cord-pull': ['cord', `Z.until(w=>w.ms.seg.phase==='live'); Z.stand(41.1,42,42,42); w.ms.seg.pull=1.5; Z.ff(1); const s=w.shoppers[0]; s.act={kind:'cord',a:0,t:1.6,dur:5,seq:1};`],
  'dump': ['cord', `Z.until(w=>w.ms.seg.phase==='live'); Z.until(w=>w.ms.dumps.length>0); const d=w.ms.dumps[0]; Z.ff(66); const v=w.shoppers[Math.max(0,d.v)]; Z.look(v.x,v.y,4.5);`],
};
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: +W, height: +H }, deviceScaleFactor: +S });
  const errs = new Set();
  p.on('pageerror', e => errs.add('PAGEERROR ' + e.message + ' ' + (e.stack || '').split('\n')[1]));
  p.on('console', m => { if (m.type() === 'error') errs.add(m.text().slice(0, 600)); });
  await p.goto('file://' + html); await p.waitForTimeout(1500);
  await p.evaluate(LIB);
  for (const name of list.split(',')) {
    const [kind, code] = SHOTS[name];
    try {
      const r = await p.evaluate(([kind, code]) => { const Z = window.__seg, G = __game; const k = Z.start(kind); const w = G.w, view = G.view; new Function('Z', 'w', 'view', code)(Z, w, view); const g = w.ms.seg; return k + ' ' + (g ? `${g.phase} t=${g.t.toFixed(1)} holder=${g.holder} pool=${g.pool} tokens=${g.tokens.length} pull=${g.pull.toFixed(1)}` : 'none'); }, [kind, code]);
      await p.waitForTimeout(+(process.env.WAIT || 2600));
      await p.screenshot({ path: `${prefix}-${name}.png`, timeout: 180000 });
      console.log(name, '→', r);
    } catch (e) { console.log(name, 'FAILED', e.message.split('\n')[0]); }
  }
  if (errs.size) console.log([...errs].slice(0, 8).join('\n'));
  await b.close();
})();
