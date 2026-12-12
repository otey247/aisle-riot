// Child-safety look in the game's own renderer: sitting, lying, sliding, KO and diving poses, camera low (0.22 m),
// behind and in front, 2.6 m away. One sheet per pose and group: top strip from behind, bottom strip from the front.
module.exports = async (h) => {
  h.log('warm', JSON.stringify(await h.ev(() => warm(120000))));
  // every staged kid on the full mesh (in play only the six nearest are; CHECK_LOD=1 looks at the far mesh)
  await h.ev((l) => { view.actors.forceLod = l; }, +(process.env.CHECK_LOD || 0));
  await h.ev(() => {
    const gl = view.renderer.domElement;
    const cv = document.createElement('canvas'); cv.width = 1600; cv.height = 900;
    Object.assign(cv.style, { position: 'fixed', left: '0', top: '0', width: '1600px', height: '900px', zIndex: 99999, display: 'none' });
    document.body.appendChild(cv);
    const cx = cv.getContext('2d');
    window.sheetOn = (on) => { cv.style.display = on ? 'block' : 'none'; };
    // strips: [{ang (radians off the kids' facing), d, h, lz, fov}] -> the middle band of each render
    window.strips = (ids, list, label) => {
      const a = world.shoppers[ids[0]], b = world.shoppers[ids[ids.length - 1]], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const n = list.length, bh = 900 / n;
      list.forEach((s, i) => {
        const yaw = a.yaw + s.ang;
        cam(mx + Math.cos(yaw) * s.d + (s.ox || 0), my + Math.sin(yaw) * s.d, s.h, mx + (s.ox || 0), my, s.lz, s.fov);
        frames(2, 0);
        cx.drawImage(gl, 0, (gl.height - gl.height / n) / 2, gl.width, gl.height / n, 0, i * bh, 1600, bh);
        cx.fillStyle = '#000a'; cx.fillRect(0, i * bh, 520, 26); cx.fillStyle = '#fff'; cx.font = '16px sans-serif';
        cx.fillText(label + ' | ' + s.name + ' | ' + ids.map(k => view.actors.rigs[k].kid.pack.name).join(', '), 8, i * bh + 18);
      });
    };
    window.reset4 = (ids) => { for (const r of view.actors.rigs) { if (r.kid) { r.kid.forceClip = null; r.kid.forceFace = null; } ev({ type: 'respawn', a: r.id }); r.upT = 9; r.downAge = 9; } stage(ids, 0.75); frames(60); };
  });
  const VIEWS = [{ name: 'low, behind', ang: Math.PI, d: 2.6, h: 0.22, lz: 0.32, fov: 36 }, { name: 'low, in front', ang: 0, d: 2.6, h: 0.22, lz: 0.32, fov: 36 }];
  const ORBIT = [{ name: 'low, behind left', ang: Math.PI - 0.8, d: 2.5, h: 0.15, lz: 0.3, fov: 34 }, { name: 'low, behind right', ang: Math.PI + 0.8, d: 2.5, h: 0.15, lz: 0.3, fov: 34 },
    { name: 'low, front left', ang: -0.8, d: 2.5, h: 0.15, lz: 0.3, fov: 34 }, { name: 'floor level, in front', ang: 0, d: 2.2, h: 0.06, lz: 0.3, fov: 34 }];
  const GROUPS = { a: [12, 15, 8, 4], b: [1, 2, 11, 6], c: [3, 13, 10, 14] };
  const POSES = {
    ko: (ids) => { for (const i of ids) { ev({ type: 'knockdown', a: i, k: '' }); world.shoppers[i].state = 'ko'; } frames(170); },
    sit: (ids) => { for (const i of ids) { world.shoppers[i].state = 'out'; world.shoppers[i].outAt = -1; } frames(330); },
    slide: (ids) => { for (const i of ids) { ev({ type: 'knockdown', a: i, k: 'gunk' }); world.shoppers[i].downT = 3; } frames(22); },
    down: (ids) => { for (const i of ids) { ev({ type: 'knockdown', a: i, k: '' }); world.shoppers[i].downT = 3; } frames(45); },
    prone: (ids) => { for (const i of ids) { ev({ type: 'tackleMiss', a: i }); world.shoppers[i].downT = 2; } frames(14); },
    seat: (ids) => { for (const i of ids) view.actors.rigs[i].kid.forceClip = { name: 'sitting-idle', t: 0.5 }; frames(20); },
    dive: (ids) => { for (const i of ids) view.actors.rigs[i].kid.forceClip = { name: 'flying-forward-super', t: 0.3 }; frames(20); },
  };
  const UP = [{ name: 'low, behind, looking up', ang: Math.PI, d: 2.6, h: 0.15, lz: 0.9, fov: 62 }, { name: 'low, in front, looking up', ang: 0, d: 2.6, h: 0.15, lz: 0.9, fov: 62 }];
  POSES.fall = (ids) => { for (const i of ids) view.actors.rigs[i].kid.forceClip = { name: 'freefall', t: 0.3 }; frames(20); };
  POSES.roll = (ids) => { for (const i of ids) { const k = view.actors.rigs[i].kid, d = kidLib.meta.get('roll').dur; k.forceClip = { name: 'roll', t: d * 0.45 }; } frames(20); };
  const plan = [['a', 'dive', UP, 'up'], ['b', 'dive', UP, 'up'], ['a', 'fall', UP, 'up'], ['a', 'roll', UP, 'up']];
  for (const [g, p, views, tag] of plan) {
    const info = await h.ev(({ ids, src, views, label }) => {
      reset4(ids);
      (0, eval)('(' + src + ')')(ids);
      strips(ids, views, label); sheetOn(true);
      return ids.map(i => { const k = view.actors.rigs[i].kid, s = world.shoppers[i]; let top = ''; let w = 0; for (const [n, sl] of k.slots) if (sl.w > w) { w = sl.w; top = n; } return k.pack.name + ':' + s.state + ':' + top; }).join(' ');
    }, { ids: GROUPS[g], src: POSES[p].toString(), views, label: p });
    h.log(g, p, info);
    await h.shot(`safety_${tag ? tag + '_' : ''}${p}_${g}`);
    await h.ev(() => sheetOn(false));
  }
};
