// The build number of the match itself: what both ends of a connection have to agree on (src/net/version.ts). It changes
// with anything in src/sim or src/net, and with nothing else.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export function netVersion() {
  const h = createHash('sha256');
  // (line endings apart: a checkout on Windows is the same build)
  for (const dir of ['src/net', 'src/sim']) for (const f of readdirSync(join(root, dir)).filter(f => f.endsWith('.ts')).sort()) h.update(`${dir}/${f}\n${readFileSync(join(root, dir, f), 'utf8').replace(/\r\n/g, '\n')}\n`);
  return h.digest('hex').slice(0, 12);
}
/** for esbuild's `define` */
export const netDefine = () => ({ NET_VERSION: JSON.stringify(netVersion()) });
