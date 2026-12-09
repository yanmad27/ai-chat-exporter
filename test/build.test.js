// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
