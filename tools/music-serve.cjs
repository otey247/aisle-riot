// The static server of the music checks (music-passes.cjs, music-hidden-tab.cjs): starts tools/serve.mjs and returns
// once that server, this one and not an older one still on the port, is listening. serve.mjs exits at once when the
// port is taken (for example by the server of a run that has just ended on it), so the start is tried again for up
// to 15 s; after that the reason is thrown, instead of the page load failing later with a connection error. Until
// this was checked, a run in a batch could die at its page load with ERR_CONNECTION_REFUSED and no reason given.
//   const srv = await startServer(dir, port);   srv.kill()   srv.gone() -> null, or a sentence if it has exited
const { spawn } = require('child_process');
const path = require('path');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function startServer(dir, port) {
  let last = '';
  for (let i = 0; i < 30; i++) {
    const p = spawn(process.execPath, [path.join(__dirname, 'serve.mjs'), dir, String(port)], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '', exited = null;
    const up = await new Promise((resolve) => {
      p.stdout.on('data', (d) => { if (/serving/.test(String(d))) resolve(true); });
      p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
      p.on('error', (e) => { err += String(e); resolve(false); });
      p.on('exit', (code) => { exited = code ?? -1; resolve(false); });
    });
    if (up) {
      const kill = () => { try { p.kill(); } catch { /* gone */ } };
      process.on('exit', kill);
      return { kill, gone: () => (exited === null ? null : `the static server on port ${port} exited during the run (code ${exited})`) };
    }
    last = (err.match(/EADDRINUSE[^\n]*/) || err.match(/Error[^\n]*/) || [`it exited with code ${exited}`])[0];
    await sleep(500);
  }
  throw new Error(`could not start the static server on port ${port}: ${last}`);
}

module.exports = { startServer };
