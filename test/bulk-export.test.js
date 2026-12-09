// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { normalizeTime, parseRetryAfter, runBulk } from '../src/core/bulk-export.js';
import { serialize } from '../src/core/formatters.js';
import { sampleConversation } from '../tools/examples/generate.mjs';

const conv = (title, text = 'body') => ({ provider: 'x', title, url: 'u', exportedAt: '2026-12-09T10:00:00.000Z', messages: [{ index: 0, role: 'user', content: text }] });
const err = (code, extra = {}) => Object.assign(new Error(code), { code }, extra);
const item = (id, title = `T-${id}`) => ({ id, title, updateTime: '2026-01-02T00:00:00.000Z' });
const bytesOf = (z) => Buffer.concat(z.parts);
const entryNames = (z) => {
  const b = bytesOf(z);
  const e = b.length - 22;
  let p = b.readUInt32LE(e + 16);
  const out = [];
  for (let i = 0; i < b.readUInt16LE(e + 10); i++) { const nl = b.readUInt16LE(p + 28); out.push(b.toString('utf8', p + 46, p + 46 + nl)); p += 46 + nl; }
  return out;
};
const NOW = Date.parse('2026-12-09T12:00:00Z');

/** script: id -> array of outcomes (Conversation | Error), consumed in order; last repeats. */
function fakeSession(script) {
  const log = [];
  const s = {
    close: vi.fn(),
    load: vi.fn(async (id, { signal }) => {
      log.push(id);
      const q = script[id];
      const o = q.length > 1 ? q.shift() : q[0];
      if (typeof o === 'function') return o(signal);
      if (o instanceof Error) throw o;
      return o;
    }),
  };
  s.log = log;
  return s;
}
const mk = (script, ids = Object.keys(script), extra = {}) => {
  const sleeps = [];
  const sleep = vi.fn(async (ms) => { sleeps.push(ms); });
  const updates = [];
  const ac = new AbortController();
  const session = fakeSession(script);
  const run = () => runBulk({ session, items: ids.map((i) => item(i)), format: 'markdown', signal: ac.signal, sleep, now: () => NOW, onUpdate: (u) => updates.push(u), ...extra });
  return { session, sleeps, sleep, updates, ac, run };
};
const hang = (signal) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(err('aborted'))));
/** Sleep that rejects when the signal aborts, otherwise resolves immediately. */
const abortableSleep = (ms, signal) => new Promise((res, rej) => { if (signal.aborted) rej(new Error('a')); else signal.addEventListener('abort', () => rej(new Error('a'))); });

describe('parseRetryAfter', () => {
  it('seconds, http-date, invalid', () => {
    expect(parseRetryAfter('7', NOW)).toBe(7000);
    expect(parseRetryAfter('Wed, 09 Dec 2026 12:00:09 GMT', NOW)).toBe(9000);
    expect(parseRetryAfter('Wed, 09 Dec 2026 11:00:00 GMT', NOW)).toBe(0);
    expect(parseRetryAfter('soon', NOW)).toBeNull();
    expect(parseRetryAfter(null, NOW)).toBeNull();
    for (const bad of ['-1', '1.5', '1e3', ' ', '', '+5', '0x10', '1234567890', 'Wed Dec 9 2026', 'Wed, 09 Dec 2026 12:00:09', 'Dec 9 2026 12:00:09 GMT']) expect(parseRetryAfter(bad, NOW)).toBeNull();
    expect(normalizeTime(1700000000)).toBe('2023-11-14T22:13:20.000Z');
  });
});

describe('runBulk', () => {
  it('loads sequentially with a pacing delay between items (not before the first)', async () => {
    const t = mk({ a: [conv('A')], b: [conv('B')], c: [conv('C')] });
    const r = await t.run();
    expect(t.session.log).toEqual(['a', 'b', 'c']);
    expect(t.sleeps).toEqual([500, 500]);
    expect(r.state).toBe('completed');
    expect(r.counts).toMatchObject({ done: 3, exported: 3, skipped: 0, failed: 0 });
    expect(r.zip.name).toMatch(/^ai-chat-exporter-\d{4}-\d{2}-\d{2}-3-conversations\.zip$/);
    expect(t.session.close).toHaveBeenCalledTimes(1);
  });
  it('honours Retry-After seconds and never retries earlier', async () => {
    const t = mk({ a: [err('http-429', { retryAfter: '5' }), conv('A')] });
    const r = await t.run();
    expect(t.sleeps).toEqual([5000]);
    expect(r.counts.exported).toBe(1);
  });
  it('honours Retry-After as an HTTP date', async () => {
    const t = mk({ a: [err('http-503', { retryAfter: 'Wed, 09 Dec 2026 12:00:09 GMT' }), conv('A')] });
    await t.run();
    expect(t.sleeps).toEqual([9000]);
  });
  it('backs off 1s, 2s, 4s then fails with the http code', async () => {
    const t = mk({ a: [err('http-503')] });
    const r = await t.run();
    expect(t.sleeps).toEqual([1000, 2000, 4000]);
    expect(t.session.load).toHaveBeenCalledTimes(4);
    expect(r).toMatchObject({ state: 'completed', zip: null });
    expect(r.counts.failures).toEqual([{ id: 'a', code: 'http-503' }]);
  });
  it('a Retry-After beyond the per-item wait cap fails instead of retrying early', async () => {
    const t = mk({ a: [err('http-429', { retryAfter: '3600' })] });
    const r = await t.run();
    expect(t.sleeps).toEqual([]);
    expect(t.session.load).toHaveBeenCalledTimes(1);
    expect(r.counts.failures).toEqual([{ id: 'a', code: 'http-429' }]);
  });
  it('does not retry other codes; partial failures continue; empty is skipped', async () => {
    const t = mk({ a: [err('http-404')], b: [err('empty')], c: [{ ...conv('C'), messages: [] }], d: [conv('D')] });
    const r = await t.run();
    expect(t.session.load).toHaveBeenCalledTimes(4);
    expect(r.counts).toMatchObject({ done: 4, exported: 1, skipped: 2, failed: 1, failures: [{ id: 'a', code: 'http-404' }] });
    expect(r.state).toBe('completed');
    expect(r.zip.name).toContain('-1-conversations.zip');
  });
  it('auth is fatal: state error, remaining counted failed with auth, partial zip kept', async () => {
    const t = mk({ a: [conv('A')], b: [err('auth')], c: [conv('C')], d: [conv('D')] });
    const r = await t.run();
    expect(r.state).toBe('error');
    expect(r.code).toBe('auth');
    expect(t.session.log).toEqual(['a', 'b']);
    expect(r.counts.failures).toEqual([{ id: 'b', code: 'auth' }, { id: 'c', code: 'auth' }, { id: 'd', code: 'auth' }]);
    expect(r.counts).toMatchObject({ done: 4, exported: 1, failed: 3 });
    expect(r.zip).not.toBeNull();
    expect(entryNames(r.zip)).toEqual([expect.stringMatching(/^A-2026-12-09\.md$/), 'index.md', 'index.json']);
    expect(bytesOf(r.zip).toString('utf8')).toContain('"code": "auth"');
    expect(t.session.close).toHaveBeenCalled();
  });
  it('cancel during a fetch aborts it; partial zip lists the rest as cancelled', async () => {
    const t = mk({ a: [conv('A')], b: [hang], c: [conv('C')] });
    const p = t.run();
    await vi.waitFor(() => expect(t.session.log).toEqual(['a', 'b']));
    t.ac.abort();
    const r = await p;
    expect(r.state).toBe('cancelled');
    expect(r.counts).toMatchObject({ exported: 1, failed: 0 });
    expect(r.zip.name).toContain('-1-conversations.zip');
    const text = bytesOf(r.zip).toString('utf8');
    expect(text).toContain('"status": "cancelled"');
    expect(t.session.log).toEqual(['a', 'b']);
    expect(t.session.close).toHaveBeenCalledTimes(1);
  });
  it('cancel during a backoff wait stops waiting and does not retry', async () => {
    const t = mk({ a: [err('http-429')] }, ['a'], { sleep: abortableSleep });
    const p = t.run();
    await vi.waitFor(() => expect(t.session.load).toHaveBeenCalledTimes(1));
    t.ac.abort();
    const r = await p;
    expect(t.session.load).toHaveBeenCalledTimes(1);
    expect(r).toMatchObject({ state: 'cancelled', zip: null });
  });
  it('cancel with zero exported produces no zip', async () => {
    const t = mk({ a: [hang] });
    const p = t.run();
    await vi.waitFor(() => expect(t.session.load).toHaveBeenCalled());
    t.ac.abort();
    expect(await p).toMatchObject({ state: 'cancelled', zip: null });
  });
  it('zero successes completes with no zip and the failures listed', async () => {
    const t = mk({ a: [err('empty')], b: [err('http-404')] });
    const r = await t.run();
    expect(r).toMatchObject({ state: 'completed', zip: null });
    expect(r.counts).toMatchObject({ skipped: 1, failed: 1 });
  });
  it('closes the session even when the run throws', async () => {
    const t = mk({ a: [conv('A')] }, ['a'], { onUpdate: () => { throw new Error('boom'); } });
    await expect(t.run()).rejects.toThrow('boom');
    expect(t.session.close).toHaveBeenCalledTimes(1);
  });
  it('the cap covers the WHOLE archive (headers, central directory, indexes); the rest is marked too-large', async () => {
    const cap = 6000;
    const t = mk({ a: [conv('A', 'x'.repeat(1500))], b: [conv('B', 'x'.repeat(1500))], c: [conv('C', 'x'.repeat(1500))], d: [conv('D')] }, undefined, { config: { maxBytes: cap, rowBudget: 300 } });
    const r = await t.run();
    expect(r).toMatchObject({ state: 'error', code: 'too-large' });
    expect(r.counts.exported).toBe(2);
    expect(r.counts.failures).toEqual([{ id: 'c', code: 'too-large' }, { id: 'd', code: 'too-large' }]);
    expect(r.zip.size).toBe(bytesOf(r.zip).length);
    expect(r.zip.size).toBeLessThanOrEqual(cap);
    expect(entryNames(r.zip)).toHaveLength(4);
    expect(bytesOf(r.zip).toString('utf8')).toContain('too-large');
  });
  it('completion wins when cancel arrives after the last item', async () => {
    let ac;
    const t = mk({ a: [conv('A')], b: [(sig) => { ac.abort(); return conv('B'); }] });
    ac = t.ac;
    const r = await t.run();
    expect(r.state).toBe('completed');
    expect(r.counts.exported).toBe(2);
    expect(r.zip).not.toBeNull();
  });
  it('the real defaultSleep is cancellable during the pacing delay and during backoff', async () => {
    const mkReal = (script, ids) => {
      const ac = new AbortController();
      const session = fakeSession(script);
      return { ac, session, p: runBulk({ session, items: ids.map((i) => item(i)), format: 'markdown', signal: ac.signal, config: { delayMs: 60000, backoffMs: 60000 } }) };
    };
    const t0 = Date.now();
    const a = mkReal({ a: [conv('A')], b: [conv('B')] }, ['a', 'b']);
    await vi.waitFor(() => expect(a.session.log).toEqual(['a']));
    a.ac.abort();
    const ra = await a.p;
    expect(ra.state).toBe('cancelled');
    expect(a.session.log).toEqual(['a']);
    const b = mkReal({ a: [err('http-429')] }, ['a']);
    await vi.waitFor(() => expect(b.session.log).toEqual(['a']));
    b.ac.abort();
    expect((await b.p).state).toBe('cancelled');
    expect(Date.now() - t0).toBeLessThan(5000);
  });
  it('updates are monotonic in done and carry only counts, ids and codes (no content/token)', async () => {
    const SECRET = 'SECRET-BODY-xyz';
    const t = mk({ a: [conv('Secret Title', SECRET)], b: [err('http-404')], c: [conv('C', SECRET)] });
    await t.run();
    const dones = t.updates.map((u) => u.done);
    expect(dones).toEqual([...dones].sort((x, y) => x - y));
    const s = JSON.stringify(t.updates);
    expect(s).not.toContain(SECRET);
    expect(s).not.toContain('Secret Title');
  });
  it('zip content: unique names for colliding titles, index files first reserved', async () => {
    const t = mk({ a: [conv('index')], b: [conv('Same')], c: [conv('same')], d: [conv('Same')] });
    const r = await t.run();
    expect(entryNames(r.zip)).toHaveLength(6); // 4 conversations + 2 indexes
    const all = bytesOf(r.zip).toString('utf8');
    expect(all).toMatch(/Same-2026-12-09\.md/);
    expect(all).toMatch(/same-2026-12-09 \(2\)\.md/);
    expect(all).toMatch(/Same-2026-12-09 \(3\)\.md/);
  });
});

describe('serialize parity and index metadata', () => {
  /** Read stored (uncompressed) zip entries into a name -> string map. */
  const entries = (z) => {
    const b = bytesOf(z);
    const e = b.length - 22;
    let p = b.readUInt32LE(e + 16);
    const out = {};
    for (let i = 0; i < b.readUInt16LE(e + 10); i++) {
      const nl = b.readUInt16LE(p + 28);
      const ex = b.readUInt16LE(p + 30);
      const cm = b.readUInt16LE(p + 32);
      const size = b.readUInt32LE(p + 24);
      const lo = b.readUInt32LE(p + 42);
      const start = lo + 30 + b.readUInt16LE(lo + 26) + b.readUInt16LE(lo + 28);
      out[b.toString('utf8', p + 46, p + 46 + nl)] = b.toString('utf8', start, start + size);
      p += 46 + nl + ex + cm;
    }
    return out;
  };
  it.each([['markdown', 'md'], ['json', 'json'], ['jsonl', 'jsonl']])('%s: zip entry equals serialize().text and index records format/schemaVersion', async (format, ext) => {
    const c = sampleConversation();
    const { run } = mk({ a: [c] }, ['a'], { format });
    const r = await run();
    const files = entries(r.zip);
    const name = Object.keys(files).find((n) => n.endsWith(`.${ext}`) && !n.startsWith('index'));
    expect(name).toBeDefined();
    expect(files[name]).toBe(serialize(c, format).text);
    expect(JSON.parse(files['index.json'])).toMatchObject({ format, schemaVersion: 1 });
    expect(files['index.json']).toContain(name);
    expect(files['index.md']).toContain(`- Format: ${format}`);
    expect(files['index.md']).toContain('- Schema version: 1');
  });
});
