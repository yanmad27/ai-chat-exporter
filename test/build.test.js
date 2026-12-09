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
