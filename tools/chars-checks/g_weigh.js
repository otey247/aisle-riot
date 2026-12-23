// what has been downloaded, by asset folder (MiB): when the title shows, when the sixteen are live, and when the first
// match reaches play after being started the moment the kids are live
module.exports = async (h) => {
  const p = h.page;
  const sum = () => h.ev(() => { const by = {}; let n = 0; for (const e of performance.getEntriesByType('resource')) { const m = /\/assets\/([^/]+)\/?/.exec(e.name); if (!m) continue; const k = /\/assets\/characters\/([^/]+)\//.exec(e.name); const key = k ? 'characters/' + k[1] : m[1]; by[key] = (by[key] || 0) + (e.encodedBodySize || e.decodedBodySize || 0); n++; } const out = {}; let t = 0; for (const [k, v] of Object.entries(by)) { out[k] = +(v / 1048576).toFixed(2); t += v; } out.files = n; out.total = +(t / 1048576).toFixed(2); return out; });
  h.log('title shown', JSON.stringify(await sum()));
  await p.waitForFunction("window.__game.view.actors.rigs.every(r => r.kid && r.kid.live)", null, { timeout: 120000 });
  h.log('sixteen live', JSON.stringify(await sum()));
  await h.ev(() => window.__game.startMatch({ mode: 'toyrun', minutes: 5, difficulty: 1 }));
  await p.waitForFunction("window.__game.w.ms.phase === 'play'", null, { timeout: 60000 });
  await p.waitForTimeout(1500);
  h.log('first match in play', JSON.stringify(await sum()));
};
