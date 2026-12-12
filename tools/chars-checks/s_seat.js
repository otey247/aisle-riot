// Seat and rise look at the game's cameras, all sixteen: each pose held (forceClip), strips of four kids from
// behind (and from the front where asked) at 3 m. SEAT_POSES=name,name limits the list; SEAT_LOD=1 forces LOD1.
// One sheet per pose and view: <pose>_<view>.png. Lying poses fit 16 kids a sheet, upright ones 8.
module.exports = async (h) => {
  h.log('warm', JSON.stringify(await h.ev(() => warm(120000))));
  await h.ev(() => {
    const gl = view.renderer.domElement;
    const cv = document.createElement('canvas'); cv.width = 1600; cv.height = 900;
    Object.assign(cv.style, { position: 'fixed', left: '0', top: '0', width: '1600px', height: '900px', zIndex: 99999, display: 'none' });
    document.body.appendChild(cv);
    const cx = cv.getContext('2d');
    window.sheetOn = (on) => { cv.style.display = on ? 'block' : 'none'; };
    window.sheetStrip = (i, n, ids, s, label) => {
      const a = world.shoppers[ids[0]], b = world.shoppers[ids[ids.length - 1]], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      const bh = 900 / n, yaw = a.yaw + s.ang;
      cam(mx + Math.cos(yaw) * s.d, my + Math.sin(yaw) * s.d, s.h, mx, my, s.lz, s.fov);
      frames(2, 0);
      cx.drawImage(gl, 0, (gl.height - gl.height / n) / 2, gl.width, gl.height / n, 0, i * bh, 1600, bh);
      cx.fillStyle = '#000a'; cx.fillRect(0, i * bh, 560, 24); cx.fillStyle = '#fff'; cx.font = '15px sans-serif';
      cx.fillText(label + ' | ' + ids.map(k => view.actors.rigs[k].kid.pack.name).join(', '), 8, i * bh + 17);
    };
    window.hold = (ids, clip, u) => {
      for (const r of view.actors.rigs) if (r.kid) { r.kid.forceClip = null; r.kid.forceFace = null; }
      stage(ids, 0.8); frames(4);
      for (const i of ids) { const k = view.actors.rigs[i].kid, m = kidLib.meta.get(clip) || { dur: 1 }; k.forceClip = { name: clip, t: (u < 0 ? (m.contact || 0.3) : u * m.dur) }; }
      frames(30);
    };
    window.forceLod = (l) => { view.actors.forceLod = l; };
  });
  const ORDER = [[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11], [12, 13, 14, 15]];
  const BEHIND = { ang: Math.PI, d: 3, h: 1.25, lz: 0.5, fov: 34 }, FRONT = { ang: 0, d: 3, h: 1.25, lz: 0.5, fov: 34 };
  const LOWB = { ang: Math.PI, d: 3, h: 0.45, lz: 0.35, fov: 34 }, LOWF = { ang: 0, d: 3, h: 0.45, lz: 0.35, fov: 34 };
  const FEET = { ang: Math.PI, d: 3, h: 1.0, lz: 0.2, fov: 30 };
  // [name, clip, u (share of the clip; -1 = its contact time), rows a sheet, views]
  const ALL = [
    ['prone', 'death-a', 0.999, 4, { behind: FEET, lowb: LOWB }],
    ['squat', 'pick-up', -1, 2, { behind: BEHIND }],
    ['hunch', 'tired-hunched', 0.5, 2, { behind: BEHIND }],
    ['charge', 'power-up', -1, 2, { front: FRONT }],
    ['kb', 'hit-knockback', 0.6, 2, { front: LOWF }],
    ['sitride', 'sitting-idle', 0.5, 2, { front: FRONT, behind: BEHIND }],
    ['sulk', 'sit-ground-crying', 0.5, 2, { front: LOWF }],
    ['sleep', 'sleeping', 0.5, 4, { front: { ang: 0, d: 3, h: 1.0, lz: 0.2, fov: 30 } }],
    ['sprint', 'sprint', 0.3, 2, { behind: BEHIND }],
    ['getup', 'laytoidle', 0.45, 2, { behind: BEHIND, front: FRONT }],
    ['slide', 'slide', 0.3, 2, { front: LOWF }],
    ['idle', 'idle-a', 0.2, 2, { behind: { ...BEHIND, lz: 0.75, h: 1.3 }, front: { ...FRONT, lz: 0.75, h: 1.3 } }],
    ['kneel', 'interact', 0.5, 2, { behind: BEHIND }],
    ['table', 'pickup-table', -1, 2, { behind: { ...BEHIND, lz: 0.75 } }],
    ['fight', 'fighting-idle', 0.3, 2, { behind: { ...BEHIND, lz: 0.75 }, front: { ...FRONT, lz: 0.75 } }],
  ];
  const only = (process.env.SEAT_POSES || '').split(',').filter(Boolean);
  await h.ev((l) => forceLod(l), +(process.env.SEAT_LOD || 0)); // (in play only the six nearest kids show the full mesh)
  for (const [name, clip, u, rows, views] of ALL) {
    if (only.length && !only.includes(name)) continue;
    for (const [vn, v] of Object.entries(views)) {
      const sheets = rows === 4 ? [ORDER] : [ORDER.slice(0, 2), ORDER.slice(2)];
      for (let si = 0; si < sheets.length; si++) {
        for (let ri = 0; ri < sheets[si].length; ri++) {
          await h.ev(({ ids, clip, u, ri, n, v, label }) => { hold(ids, clip, u); sheetStrip(ri, n, ids, v, label); }, { ids: sheets[si][ri], clip, u, ri, n: sheets[si].length, v, label: name + ' ' + clip + ' ' + vn });
        }
        await h.ev(() => sheetOn(true));
        await h.shot(`${name}_${vn}${sheets.length > 1 ? '_' + si : ''}${process.env.SEAT_LOD ? '_lod' + process.env.SEAT_LOD : ''}`);
        await h.ev(() => sheetOn(false));
      }
    }
  }
};
