// cast CPU = actors.update + the draw cost of the actors group (alternate frames shown / hidden), paced and back to back.
// A fixed busy loop is timed alongside, to tell how loaded the machine is (other agents share it).
module.exports = async (h) => {
  h.log('warm', JSON.stringify(await h.ev(() => warm(90000))));
  await h.ev(() => { newMatch('toyrun', 7); bots(true); skip(8); });
  await h.ev(() => warm(30000));
  const cal = () => h.ev(() => { let best = 1e9; for (let r = 0; r < 5; r++) { const t0 = performance.now(); let x = 0; for (let i = 0; i < 2e7; i++) x += Math.sqrt(i) * 1.0000001; best = Math.min(best, performance.now() - t0); } return +best.toFixed(1); });
  const runs = { paced: [], b2b: [] };
  const cals = [];
  for (let i = 0; i < 4; i++) { cals.push(await cal()); runs.paced.push(await h.ev(() => split(360, 0, true))); runs.b2b.push(await h.ev(() => split(600, 0, false))); }
  const col = (a, f) => a.map(f).sort((x, y) => x - y);
  const sum = (a) => ({ update: col(a, r => r.update.mean), draw: col(a, r => r.drawCost), total: col(a, r => r.totalKids), gap: col(a, r => r.frameGap) });
  h.log('calMs', JSON.stringify(cals));
  h.log('paced', JSON.stringify(sum(runs.paced)));
  h.log('b2b', JSON.stringify(sum(runs.b2b)));
  h.log('kidBench', JSON.stringify(await h.ev(() => live().includes('L') ? kidBench(300, 0) : null)));
  h.log('time', JSON.stringify(await h.ev(() => time(600, 0))));
  h.log('mem', JSON.stringify(await h.ev(() => mem())));
};
