// all sixteen staged in a row: loads, swaps, and a first look at 3 m (front and back), four at a time
module.exports = async (h) => {
  h.log('warm', JSON.stringify(await h.ev(() => warm(120000))));
  h.log('packs', JSON.stringify(await h.ev(() => view.actors.rigs.map(r => r.kid ? `${r.id}:${r.kid.pack.name}:${r.kid.pack.headTop.toFixed(2)}:${r.kid.pack.legScale.toFixed(2)}:${r.kid.ownBag ? 'bag' : ''}` : r.id + ':-').join(' '))));
  for (let g = 0; g < 4; g++) {
    const ids = [0, 1, 2, 3].map(i => g * 4 + i);
    h.log('stage', JSON.stringify(await h.ev((ids) => { const all = [...Array(16).keys()]; const rest = all.filter(i => !ids.includes(i)); stage(ids, 0.95); for (const i of rest) { const s = world.shoppers[i]; s.x += 0; s.y -= 30; } frames(40); const a = world.shoppers[ids[1]], b = world.shoppers[ids[2]]; const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, yaw = a.yaw; cam(cx + Math.cos(yaw) * 3.3, cy + Math.sin(yaw) * 3.3, 1.25, cx, cy, 0.8, 42); frames(30); return { yaw, cx, cy }; }, ids)));
    await h.shot('cast_front_' + g);
    await h.ev((ids) => { const a = world.shoppers[ids[1]], b = world.shoppers[ids[2]]; const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, yaw = a.yaw + Math.PI; cam(cx + Math.cos(yaw) * 3.3, cy + Math.sin(yaw) * 3.3, 1.25, cx, cy, 0.8, 42); frames(10); }, ids);
    await h.shot('cast_back_' + g);
  }
};
