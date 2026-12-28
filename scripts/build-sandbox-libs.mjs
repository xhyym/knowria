import * as esbuild from 'esbuild';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const runtimeDir = join(root, 'src', 'server', 'sandbox', 'runtime');

await esbuild.build({
  entryPoints: [join(runtimeDir, 'runtime-entry.cjs')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: join(runtimeDir, 'sandbox-libs.cjs'),
  logLevel: 'info',
});
