import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, '..');
const sourcePath = join(projectRoot, 'assets/brand/knowria-app-icon.svg');
const outputDirectory = join(projectRoot, 'assets/brand/generated');
const iconSizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];

function writeUInt32BE(buffer, value, offset) {
  buffer.writeUInt32BE(value, offset);
}

function buildIco(entries) {
  const header = Buffer.alloc(6 + entries.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  let nextOffset = header.byteLength;
  const imageBuffers = [];
  entries.forEach(({ size, data }, index) => {
    const entryOffset = 6 + index * 16;
    header.writeUInt8(size === 256 ? 0 : size, entryOffset);
    header.writeUInt8(size === 256 ? 0 : size, entryOffset + 1);
    header.writeUInt8(0, entryOffset + 2);
    header.writeUInt8(0, entryOffset + 3);
    header.writeUInt16LE(1, entryOffset + 4);
    header.writeUInt16LE(32, entryOffset + 6);
    // ICO 目录项使用小端序，ICNS 分块长度才使用大端序。
    header.writeUInt32LE(data.byteLength, entryOffset + 8);
    header.writeUInt32LE(nextOffset, entryOffset + 12);
    imageBuffers.push(data);
    nextOffset += data.byteLength;
  });
  return Buffer.concat([header, ...imageBuffers]);
}

function buildIcns(entries) {
  const chunks = entries.map(({ size, data }) => {
    const type = new Map([
      [16, 'icp4'],
      [32, 'icp5'],
      [64, 'icp6'],
      [128, 'ic07'],
      [256, 'ic08'],
      [512, 'ic09'],
      [1024, 'ic10'],
    ]).get(size);
    if (!type) throw new Error(`macOS 图标尺寸不受支持：${size}`);
    const chunk = Buffer.alloc(8);
    chunk.write(type, 0, 4, 'ascii');
    chunk.writeUInt32BE(data.byteLength + 8, 4);
    return Buffer.concat([chunk, data]);
  });
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(body.byteLength + 8, 4);
  return Buffer.concat([header, body]);
}

async function generateIcons() {
  await mkdir(outputDirectory, { recursive: true });
  const svg = await readFile(sourcePath);
  const sourceImage = await loadImage(svg);
  const icoEntries = [];
  const icnsEntries = [];

  for (const size of iconSizes) {
    const canvas = createCanvas(size, size);
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, size, size);
    context.drawImage(sourceImage, 0, 0, size, size);
    const png = canvas.toBuffer('image/png');
    const outputPath = join(outputDirectory, `${size}x${size}.png`);
    await writeFile(outputPath, png);
    if ([16, 32, 48, 64, 128, 256].includes(size)) icoEntries.push({ size, data: png });
    if ([16, 32, 64, 128, 256, 512, 1024].includes(size)) icnsEntries.push({ size, data: png });
  }

  await Promise.all([
    writeFile(join(outputDirectory, 'knowria-app-icon.ico'), buildIco(icoEntries)),
    writeFile(join(outputDirectory, 'knowria-app-icon.icns'), buildIcns(icnsEntries)),
  ]);
  process.stdout.write(`桌面图标已生成：${outputDirectory}\n`);
}

generateIcons().catch((error) => {
  process.stderr.write(`桌面图标生成失败，请检查源 SVG 和 @napi-rs/canvas 依赖。${error instanceof Error ? ` ${error.message}` : ''}\n`);
  process.exitCode = 1;
});
