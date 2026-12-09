// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { build, manifestMissingFiles } from '../scripts/build.mjs';

it('build output has a valid manifest and all referenced files', async () => {
  const out = await build(join(mkdtempSync(join(tmpdir(), 'ace-')), 'dist'));
  const m = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
  expect(m.manifest_version).toBe(3);
  expect(m.host_permissions).toBeUndefined();
  expect(manifestMissingFiles(out)).toEqual([]);
  for (const f of ['popup.html', 'popup.js', 'content.js']) expect(existsSync(join(out, f))).toBe(true);
  expect(readFileSync(join(out, 'popup.html'), 'utf8')).toContain('src="popup.js"');
}, 30000);

it('declares icons at 16/32/48/128 and ships valid PNGs of exactly those sizes', async () => {
  const out = await build(join(mkdtempSync(join(tmpdir(), 'ace-')), 'dist'));
  const m = JSON.parse(readFileSync(join(out, 'manifest.json'), 'utf8'));
  for (const map of [m.icons, m.action.default_icon]) {
    expect(Object.keys(map).sort((a, b) => a - b)).toEqual(['16', '32', '48', '128']);
    for (const [size, file] of Object.entries(map)) {
      const buf = readFileSync(join(out, file));
      expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
      expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
      expect([buf.readUInt32BE(16), buf.readUInt32BE(20)]).toEqual([Number(size), Number(size)]);
    }
  }
}, 30000);

it('128px icon has 16px fully transparent padding around the art', async () => {
  const out = await build(join(mkdtempSync(join(tmpdir(), 'ace-')), 'dist'));
  const buf = readFileSync(join(out, 'icons/icon-128.png'));
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  expect([w, h, buf[24], buf[25]]).toEqual([128, 128, 8, 6]); // 8-bit RGBA
  const idat = [];
  for (let o = 8; o < buf.length; ) {
    const len = buf.readUInt32BE(o), type = buf.subarray(o + 4, o + 8).toString('ascii');
    if (type === 'IDAT') idat.push(buf.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = 4, stride = w * bpp;
  const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const v = raw[y * (stride + 1) + 1 + i];
      const a = i >= bpp ? px[y * stride + i - bpp] : 0;
      const b = y ? px[(y - 1) * stride + i] : 0;
      const c = i >= bpp && y ? px[(y - 1) * stride + i - bpp] : 0;
      const pr = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1
        : (() => { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
            return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; })();
      px[y * stride + i] = (v + pr) & 255;
    }
  }
  let inside = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const alpha = px[y * stride + x * bpp + 3];
    if (x < 16 || x >= w - 16 || y < 16 || y >= h - 16) expect(alpha).toBe(0);
    else if (alpha > 0) inside++;
  }
  expect(inside).toBeGreaterThan(0);
}, 30000);
