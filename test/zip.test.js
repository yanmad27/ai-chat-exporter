// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildIndexJson, buildIndexMarkdown } from '../src/core/bulk-export.js';
import { ZipError, createZip, crc32, uniqueName } from '../src/core/zip.js';

/** Independent header parser: walks the central directory and cross-checks local headers. */
function parse(z) {
  const dv = new DataView(z.buffer, z.byteOffset, z.byteLength);
  const e = z.length - 22;
  expect(dv.getUint32(e, true)).toBe(0x06054b50);
  const n = dv.getUint16(e + 10, true);
  expect(dv.getUint16(e + 8, true)).toBe(n);
  let p = dv.getUint32(e + 16, true);
  expect(p + dv.getUint32(e + 12, true)).toBe(e);
  const out = [];
  for (let i = 0; i < n; i++) {
    expect(dv.getUint32(p, true)).toBe(0x02014b50);
    const c = { flags: dv.getUint16(p + 8, true), method: dv.getUint16(p + 10, true), time: dv.getUint16(p + 12, true), date: dv.getUint16(p + 14, true),
      crc: dv.getUint32(p + 16, true), size: dv.getUint32(p + 20, true), usize: dv.getUint32(p + 24, true), off: dv.getUint32(p + 42, true) };
    const nl = dv.getUint16(p + 28, true);
    c.name = new TextDecoder().decode(z.subarray(p + 46, p + 46 + nl));
    const l = c.off;
    expect(dv.getUint32(l, true)).toBe(0x04034b50);
    expect(dv.getUint16(l + 6, true)).toBe(c.flags);
    expect(dv.getUint32(l + 14, true)).toBe(c.crc);
    expect(dv.getUint32(l + 18, true)).toBe(c.size);
    const ln = dv.getUint16(l + 26, true);
    expect(new TextDecoder().decode(z.subarray(l + 30, l + 30 + ln))).toBe(c.name);
    c.data = z.subarray(l + 30 + ln, l + 30 + ln + c.size);
    expect(crc32(c.data)).toBe(c.crc);
    out.push(c);
    p += 46 + nl;
  }
  return out;
}

const hasUnzip = spawnSync('unzip', ['-v']).status === 0;

describe('zip writer', () => {
  it('crc32 matches the known check value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
  it('writes valid store-only entries (unicode, empty, utf8 flag, fixed date)', () => {
    const z = createZip([{ name: 'héllo-日本語.md', data: 'héllo ✓' }, { name: 'empty.txt', data: new Uint8Array(0) }, { name: 'a.txt', data: 'a' }]);
    const es = parse(z);
    expect(es.map((x) => x.name)).toEqual(['héllo-日本語.md', 'empty.txt', 'a.txt']);
    for (const x of es) { expect(x.method).toBe(0); expect(x.flags & 0x0800).toBe(0x0800); expect(x.size).toBe(x.usize); expect(x.date).toBe(((2026 - 1980) << 9) | 33); expect(x.time).toBe(0); }
    expect(new TextDecoder().decode(es[0].data)).toBe('héllo ✓');
    expect(es[1].size).toBe(0);
  });
  it.skipIf(!hasUnzip)('passes unzip -t and unzip -l', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zip-test-'));
    try {
      const f = join(dir, 't.zip');
      writeFileSync(f, createZip([{ name: 'héllo-日本語.md', data: 'x'.repeat(5000) }, { name: 'empty.md', data: '' }, { name: 'b (2).md', data: 'b' }]));
      const t = execFileSync('unzip', ['-t', f], { encoding: 'utf8' });
      expect(t).toMatch(/No errors detected/);
      const l = execFileSync('unzip', ['-l', f], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' } });
      expect(l).toMatch(/empty\.md/);
      expect(l).toMatch(/3 files/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('rejects ZIP64 territory and over-cap totals explicitly', () => {
    const many = Array.from({ length: 65535 }, (_, i) => ({ name: `f${i}`, data: '' }));
    expect(() => createZip(many.slice(1))).not.toThrow(); // 65534 entries is fine
    expect(() => createZip(many)).toThrow(expect.objectContaining({ code: 'zip64' }));
    expect(() => createZip([{ name: 'a', data: new Uint8Array(1000) }], { maxBytes: 500 })).toThrow(expect.objectContaining({ code: 'too-large' }));
    expect(new ZipError('x').code).toBe('x');
  });
});

describe('uniqueName', () => {
  it('is case-insensitive and suffixes cannot collide', () => {
    const used = new Set(['index.md', 'index.json']);
    const names = ['A.md', 'a.md', 'A.md', 'a (2).md', 'a (2).md', 'index.md', 'INDEX.md', 'a (3).md'].map((n) => uniqueName(n, used));
    expect(names).toEqual(['A.md', 'a (2).md', 'A (3).md', 'a (2) (2).md', 'a (2) (3).md', 'index (2).md', 'INDEX (3).md', 'a (3) (2).md']);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
  });
});

describe('index', () => {
  const rows = [
    { id: 'c1', title: 'A | [x](http://evil) `t`\nline', updateTime: '2026-03-04T05:06:07.000Z', status: 'exported', file: 'a (2) #1.md' },
    { id: 'c2', title: 'No date', status: 'exported', file: 'b.md' },
    { id: 'c3', title: 'Secret title', status: 'failed', code: 'http-429' },
    { id: 'c4', title: 'Secret title 2', status: 'skipped', code: 'empty' },
    { id: 'c5', title: 'Secret title 3', status: 'cancelled', code: 'cancelled' },
  ];
  const meta = { format: 'markdown', generated: '2026-12-09T00:00:00.000Z' };
  it('markdown escapes titles, percent-encodes links, lists the rest by id and code', () => {
    const md = buildIndexMarkdown(rows, meta);
    expect(md).toContain('| A \\| \\[x\\]\\(http\\://evil\\) \\`t\\` line | 2026-03-04 | [a \\(2\\) \\#1\\.md](a%20%282%29%20%231.md) |');
    expect(md).toContain('| No date | — | [b\\.md](b.md) |');
    expect(md).toContain('- `c3`: failed (http-429)');
    expect(md).toContain('- `c4`: skipped (empty)');
    expect(md).toContain('- `c5`: cancelled (cancelled)');
    expect(md).not.toContain('Secret title');
  });
  it('neutralises GFM bare autolinks in titles', () => {
    const md = buildIndexMarkdown([{ id: 'x', title: 'see https://evil.example/x www.evil.example me@evil.example', status: 'exported', file: 'f.md' }], meta);
    expect(md).not.toMatch(/https?:\/\//);
    expect(md).not.toMatch(/www\./);
    expect(md).toContain('https\\://evil\\.example/x www\\.evil\\.example me\\@evil\\.example');
  });
  it('json is structured', () => {
    const j = JSON.parse(buildIndexJson(rows, meta));
    expect(j.conversations).toHaveLength(5);
    expect(j.conversations[2]).toMatchObject({ id: 'c3', status: 'failed', code: 'http-429', file: null });
    expect(j.conversations[1].updated).toBeNull();
  });
});
