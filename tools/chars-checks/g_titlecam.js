// the title's attract camera: how often and how far it is lifted over a head (camClear), first 50 s
module.exports = async (h) => {
  const p = h.page;
  await h.ev(() => { const A = window.__game.view.actors, o = A.camClear; window.__lift = []; A.camClear = function (pos, dt) { const y0 = pos.y, y = o.call(A, pos, dt); window.__lift.push([+(y - y0).toFixed(2), +y.toFixed(2)]); return y; }; });
  await p.waitForTimeout(50000);
  h.log('title', JSON.stringify(await h.ev(() => { const L = window.__lift, n = L.length; const f = (t) => +(L.filter(x => x[0] > t).length / n * 100).toFixed(1); const first = L.slice(0, 600); return { frames: n, liftedOver02: f(0.2), over05: f(0.5), over10: f(1.0), over15: f(1.5), maxLift: Math.max(...L.map(x => x[0])), maxY: Math.max(...L.map(x => x[1])), first10sOver10: +(first.filter(x => x[0] > 1).length / first.length * 100).toFixed(1), live: window.__game.view.actors.rigs.map(r => (r.kid ? (r.kid.live ? 'L' : 'c') : '-')).join('') }; })));
};
