// runtime contract checks: Gus plays cheer-two-arms where the others dab; springs and the propeller run; faces
module.exports = async (h) => {
  h.log('warm', JSON.stringify(await h.ev(() => warm(120000))));
  h.log('dyn', JSON.stringify(await h.ev(() => dynInfo().map(d => `${d.pack}:${JSON.stringify(d).replace(/"/g, '').slice(0, 110)}`))));
  h.log('taunt', await h.ev(() => {
    const ids = [14, 2, 4, 11]; stage(ids, 1.0); frames(30);
    for (const i of ids) { const s = world.shoppers[i]; s.tauntT = 0.6; s.tauntN = 3; }
    frames(18);
    const a = world.shoppers[2], b = world.shoppers[4], cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    cam(cx, cy + 3.4, 1.3, cx, cy, 0.9, 42); frames(2, 0);
    return ids.map(i => { const k = view.actors.rigs[i].kid; let top = '', w = 0; for (const [n, sl] of k.slots) if (sl.w > w) { w = sl.w; top = n; } return k.pack.name + ':' + top; }).join(' ');
  }));
  await h.shot('contract_taunt');
  h.log('springs', JSON.stringify(await h.ev(() => {
    // run on the spot for a second, then stop: tails and bunches swing, the propeller spins up
    const ids = [14, 2, 4, 11]; for (const i of ids) world.shoppers[i].tauntT = 0;
    const q = (i, n) => { const b = view.actors.rigs[i].kid.scene.getObjectByName(n); return b ? b.quaternion.toArray().map(v => +v.toFixed(3)) : null; };
    const before = { bunch: q(4, 'spring_bunch_l_1'), pony: q(11, 'spring_pony_1') || q(11, 'spring_pony_0'), prop: q(2, 'prop_spin') };
    for (const i of ids) { const s = world.shoppers[i]; s.speed = 5; s.vx = 0; s.vy = 5; s.moveYaw = s.yaw; }
    frames(40);
    const mid = { bunch: q(4, 'spring_bunch_l_1'), pony: q(11, 'spring_pony_1') || q(11, 'spring_pony_0'), prop: q(2, 'prop_spin') };
    return { before, mid, bones: Object.keys(view.actors.rigs[11].kid.B || {}).filter(n => /spring/.test(n)) };
  })));
  await h.shot('contract_run');
  for (const f of ['happy', 'cheer', 'hurt', 'out']) {
    await h.ev((f) => { const ids = [1, 13, 7, 15]; stage(ids, 0.62); for (const i of ids) { const k = view.actors.rigs[i].kid; k.forceFace = f; } frames(40);
      const a = world.shoppers[13], b = world.shoppers[7], cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2; cam(cx, cy + 2.6, 1.32, cx, cy, 1.28, 22); frames(2, 0); }, f);
    await h.shot('face_' + f);
  }
  await h.ev(() => { for (const r of view.actors.rigs) if (r.kid) r.kid.forceFace = null; });
};
