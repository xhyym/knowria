import { mkdir, writeFile } from 'node:fs/promises';

const mainOutputDirectory = new URL('../out/main/', import.meta.url);
await mkdir(mainOutputDirectory, { recursive: true });
await writeFile(
  new URL('package.json', mainOutputDirectory),
  `${JSON.stringify({ type: 'module' }, null, 2)}\n`,
  'utf8',
);
