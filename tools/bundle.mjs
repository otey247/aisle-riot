// Bundle a program that is not the page: a server (src/server) or a check that talks to one.
//   node tools/bundle.mjs <entry> <out>           for Node
//   node tools/bundle.mjs <entry> <out> --worker  for Cloudflare's runtime (wrangler.jsonc calls this)
import { build } from 'esbuild';
import { netDefine } from './net-version.mjs';

const [entry, out] = process.argv.slice(2), worker = process.argv.includes('--worker');
await build({
  entryPoints: [entry], outfile: out, bundle: true, target: 'es2022', logLevel: 'warning', define: netDefine(),
  ...(worker ? { platform: 'neutral', format: 'esm', minify: true } : { platform: 'node', format: 'cjs', external: ['bufferutil', 'utf-8-validate', 'playwright', 'wrangler'] }),
});
