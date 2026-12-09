import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { runBulk } from '../src/core/bulk-export.js';
import { makeFilename, serialize } from '../src/core/formatters.js';
import { buildStartArgs } from '../src/popup/select-view.js';

const OK = 'https://chatgpt.com/c/abc-123';
const html = readFileSync(join(process.cwd(), 'src/popup/popup.html'), 'utf8');
const conv = {
  id: 'abc-123', title: 'Parity chat', url: OK, provider: 'ChatGPT', models: [], createdAt: null, updatedAt: null,
  exportedAt: '2026-12-09T10:00:00.000Z',
  messages: [
    { index: 0, role: 'user', content: 'hello', parts: [{ type: 'text', text: 'hello' }] },
    { index: 1, role: 'assistant', content: 'hi there', parts: [{ type: 'text', text: 'hi there' }] },
  ],
};

/** Read store-only zip entries (method 0) into a name -> text map. */
function unzip(parts) {
  const buf = Buffer.concat(parts.map((p) => Buffer.from(p)));
  const out = {};
  for (let o = 0; buf.readUInt32LE(o) === 0x04034b50;) {
    const size = buf.readUInt32LE(o + 18), nl = buf.readUInt16LE(o + 26), xl = buf.readUInt16LE(o + 28);
    const name = buf.toString('utf8', o + 30, o + 30 + nl);
    out[name] = buf.toString('utf8', o + 30 + nl + xl, o + 30 + nl + xl + size);
    o += 30 + nl + xl + size;
  }
  return out;
}

async function mount(execResult) {
  vi.resetModules();
  document.documentElement.innerHTML = html.replace(/<script[^>]*><\/script>/, '').replace(/<\/?(html|head|body)[^>]*>/g, '');
  const blobs = [], names = [];
  globalThis.chrome = {
    tabs: { query: vi.fn(async () => [{ id: 1, url: OK, title: 'T' }]) },
    scripting: {
      executeScript: vi.fn(async (o) => {
        if (o.files) return [];
        if (String(o.func).includes('bulkStatus')) return [{ result: { state: 'idle', jobId: null } }];
        return [{ result: execResult }];
      }),
    },
  };
  URL.createObjectURL = vi.fn((b) => { blobs.push(b); return 'blob:x'; });
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn(function () { names.push(this.download); });
  await import('../src/popup/popup.js');
  await new Promise((r) => setTimeout(r, 0));
  return { blobs, names };
}
const readBlob = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsText(b); });

beforeEach(() => { document.body.innerHTML = ''; });

const CASES = [['md', 'markdown'], ['json', 'json'], ['jsonl', 'jsonl']];

it.each(CASES)('single %s export equals serialize() output, ext, mime and equals the bulk zip entry', async (id, format) => {
  const m = await mount({ ok: true, conversation: conv, diagnostics: { path: 'backend', unsupported: 0 } });
  document.getElementById(id).click();
  await vi.waitFor(() => expect(m.blobs.length).toBe(1));
  const want = serialize(conv, format);
  expect(m.blobs[0].type).toBe(want.mime);
  expect(m.names[0]).toBe(makeFilename(conv, want.ext));
  const text = await readBlob(m.blobs[0]);
  expect(text).toBe(want.text);

  const session = { load: async () => conv, close() {} };
  const r = await runBulk({ session, items: [{ id: 'abc-123', title: 'Parity chat' }], format, signal: new AbortController().signal, sleep: async () => {}, now: () => Date.parse('2026-12-09T10:00:00Z') });
  const entries = unzip(r.zip.parts);
  expect(entries[m.names[0]]).toBe(text);
});

it('bulk radio offers Markdown, JSON, JSONL and jsonl reaches startBulk args', () => {
  document.documentElement.innerHTML = html.replace(/<script[^>]*><\/script>/, '');
  expect([...document.querySelectorAll('input[name="fmt"]')].map((i) => i.value)).toEqual(['markdown', 'json', 'jsonl']);
  expect(buildStartArgs([{ id: 'a', title: 't', updateTime: null }], new Set(['a']), 'jsonl').format).toBe('jsonl');
});

it('single-export buttons are labelled and the hidden-context note is present', () => {
  document.documentElement.innerHTML = html.replace(/<script[^>]*><\/script>/, '');
  const t = (id) => document.getElementById(id).textContent;
  expect([t('md'), t('json'), t('jsonl')]).toEqual(['Export Markdown', 'Export JSON', 'Export JSONL']);
  expect(t('hidden-note')).toMatch(/hidden context/);
});
