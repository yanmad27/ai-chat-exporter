// @vitest-environment-options {"url":"https://chatgpt.com/c/abc-1"}
import { join } from 'node:path';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { VERSION, createController } from '../src/content/content.js';

const json = (body, status = 200, headers = {}) => ({ ok: status < 400, status, headers: new Headers(headers), json: async () => body });
const payload = (title, text = 'BODY-SECRET') => ({
  title, current_node: 'b',
  mapping: {
    a: { parent: null, message: { author: { role: 'user' }, content: { content_type: 'text', parts: [text] } } },
    b: { parent: 'a', message: { author: { role: 'assistant' }, recipient: 'all', content: { content_type: 'text', parts: ['ok'] } } },
  },
});
const row = (i) => ({ id: `id-${i}`, title: `Title ${i}`, create_time: 1700000000, update_time: 1700000100 });
const listFetch = (pages) => vi.fn(async (url) => {
  const path = new URL(url).pathname;
  if (path === '/api/auth/session') return json({ accessToken: 'TOKEN-SENTINEL' });
  if (path === '/backend-api/conversations') return json(pages[Number(new URL(url).searchParams.get('offset'))] ?? { items: [] });
  const id = path.split('/').pop();
  return json(payload(`Conv ${id}`));
});

let sent;
let ctl;
let clicks;
let created;
let revoked;
beforeEach(() => {
  sent = [];
  clicks = [];
  created = [];
  revoked = [];
  URL.createObjectURL = vi.fn((b) => { created.push(b); return `blob:mock-${created.length}`; });
  URL.revokeObjectURL = vi.fn((u) => revoked.push(u));
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    clicks.push({ href: this.href, download: this.download, hidden: this.hidden, attached: this.isConnected });
  });
  window.history.pushState({}, '', '/c/abc-1');
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

const make = (fetch, extra = {}) => {
  ctl = createController({
    fetch, sleep: async () => {}, send: (m) => { sent.push(m); return Promise.resolve(); },
    location: { href: 'https://chatgpt.com/c/abc-1' }, ...extra,
  });
  return ctl;
};
const settled = (c) => vi.waitFor(() => expect(['completed', 'cancelled', 'error']).toContain(c.bulkStatus().state));
const ITEMS = [{ id: 'id-1', title: 'T1', updateTime: '2026-01-01T00:00:00.000Z' }, { id: 'id-2', title: 'T2' }];

describe('listConversations', () => {
  it('lists one page, closes the session, dedupes across pages, stops on non-advancing', async () => {
    const full = Array.from({ length: 28 }, (_, i) => row(i));
    const f = listFetch({ 0: { items: full, total: 100 }, 28: { items: full, total: 100 } });
    const c = make(f);
    const p1 = await c.listConversations({ offset: 0 });
    expect(p1).toMatchObject({ ok: true, nextOffset: 28 });
    expect(p1.items).toHaveLength(28);
    expect(p1.items[0]).toEqual({ id: 'id-0', title: 'Title 0', createTime: '2023-11-14T22:13:20.000Z', updateTime: '2023-11-14T22:15:00.000Z' });
    const p2 = await c.listConversations({ offset: 28 }); // server repeats the same page
    expect(p2).toEqual({ ok: true, items: [], nextOffset: null });
    // each call opened its own session: token fetched per call
    expect(f.mock.calls.filter(([u]) => u.endsWith('/api/auth/session'))).toHaveLength(2);
  });
  it('returns error codes, never throws', async () => {
    const bad = make(listFetch({ 0: { nope: 1 } }));
    expect(await bad.listConversations({ offset: 0 })).toEqual({ ok: false, code: 'list-bad-payload' });
    expect(await bad.listConversations({ offset: -2 })).toEqual({ ok: false, code: 'bad-request' });
    const unsupported = make(vi.fn(), { findBulkProvider: () => null });
    expect(await unsupported.listConversations()).toEqual({ ok: false, code: 'unsupported' });
  });
});

describe('bulk job', () => {
  it('runs, downloads via a hidden anchor, retains, and reports snapshots without content or tokens', async () => {
    const c = make(listFetch({}));
    const r = c.startBulk({ items: ITEMS, format: 'markdown' });
    expect(r).toEqual({ ok: true, jobId: expect.any(String) });
    expect(c.bulkStatus().state).toBe('running');
    await settled(c);
    const s = c.bulkStatus();
    expect(s).toMatchObject({ jobId: r.jobId, state: 'completed', done: 2, total: 2, exported: 2, skipped: 0, failed: 0, canRedownload: true });
    expect(s.filename).toMatch(/^ai-chat-exporter-\d{4}-\d{2}-\d{2}-2-conversations\.zip$/);
    expect(clicks).toEqual([{ href: 'blob:mock-1', download: s.filename, hidden: true, attached: true }]);
    expect(document.querySelector('a[download]')).toBeNull(); // anchor removed
    expect(created[0].type).toBe('application/zip');
    const revs = sent.map((m) => m.snapshot.rev);
    expect(revs.length).toBeGreaterThan(2);
    expect(revs).toEqual([...revs].sort((a, b) => a - b));
    expect(new Set(revs).size).toBe(revs.length);
    expect(sent.every((m) => m.type === 'aiChatExporter/bulk')).toBe(true);
    const all = JSON.stringify(sent) + JSON.stringify(s);
    for (const bad of ['BODY-SECRET', 'TOKEN-SENTINEL', 'Bearer', 'Conv id-1', 'T1']) expect(all).not.toContain(bad);
  });
  it('startBulk accepts jsonl and rejects unknown formats', async () => {
    const c = make(listFetch({}));
    expect(c.startBulk({ items: ITEMS, format: 'jsonl' })).toEqual({ ok: true, jobId: expect.any(String) });
    await settled(c);
    expect(c.bulkStatus()).toMatchObject({ state: 'completed', exported: 2 });
    expect(make(listFetch({})).startBulk({ items: ITEMS, format: 'xml' })).toEqual({ ok: false, code: 'bad-request' });
  });
  it('startBulk: busy while running; empty; too-many; bad request; unsupported', async () => {
    const gate = { release: null };
    const f = vi.fn(async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/api/auth/session') return json({ accessToken: 't' });
      await new Promise((res, rej) => { gate.release = res; init.signal.addEventListener('abort', () => rej(new TypeError('x'))); });
      return json(payload('X'));
    });
    const c = make(f);
    expect(c.startBulk({ items: [], format: 'markdown' })).toEqual({ ok: false, code: 'empty' });
    expect(c.startBulk({ items: [{ id: '../x' }], format: 'markdown' })).toEqual({ ok: false, code: 'empty' });
    expect(c.startBulk({ items: Array.from({ length: 501 }, (_, i) => ({ id: `i${i}` })), format: 'json' })).toEqual({ ok: false, code: 'too-many' });
    expect(c.startBulk({ items: ITEMS, format: 'pdf' })).toEqual({ ok: false, code: 'bad-request' });
    expect(make(vi.fn(), { findBulkProvider: () => null }).startBulk({ items: ITEMS, format: 'json' })).toEqual({ ok: false, code: 'unsupported' });
    const c2 = make(f);
    expect(c2.startBulk({ items: ITEMS, format: 'markdown' }).ok).toBe(true);
    expect(c2.startBulk({ items: ITEMS, format: 'markdown' })).toEqual({ ok: false, code: 'busy' });
    expect(await c2.listConversations()).toEqual({ ok: false, code: 'busy' });
    expect(c2.dismiss()).toEqual({ ok: false, code: 'busy' });
    expect(c2.cancelBulk()).toEqual({ ok: true });
    expect(c2.bulkStatus().state).toBe('cancelling');
    await settled(c2);
    expect(c2.bulkStatus()).toMatchObject({ state: 'cancelled', exported: 0, canRedownload: false });
    expect(clicks).toHaveLength(0); // zero successes: no download
  });
  it('single run() keeps working during a bulk job', async () => {
    const f = vi.fn(async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/api/auth/session') return json({ accessToken: 't' });
      if (path.includes('/id-')) await new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new TypeError('x'))));
      return json(payload('Single'));
    });
    const c = make(f);
    c.startBulk({ items: ITEMS, format: 'markdown' });
    const r = await c.run();
    expect(r).toMatchObject({ ok: true, conversation: { title: 'Single' } });
    expect(c.bulkStatus().state).toBe('running');
    c.cancelBulk();
    await settled(c);
  });
  it('cancel mid-run downloads the partial zip', async () => {
    let c;
    const f = vi.fn(async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/api/auth/session') return json({ accessToken: 't' });
      if (path.endsWith('/id-2')) { c.cancelBulk(); throw new TypeError('aborted by cancel'); }
      return json(payload('P'));
    });
    c = make(f);
    c.startBulk({ items: [...ITEMS, { id: 'id-3' }], format: 'json' });
    await settled(c);
    expect(c.bulkStatus()).toMatchObject({ state: 'cancelled', exported: 1, failed: 0, canRedownload: true });
    expect(clicks).toHaveLength(1);
  });
  it('failures list only ids and codes', async () => {
    const f = vi.fn(async (url) => {
      const path = new URL(url).pathname;
      if (path === '/api/auth/session') return json({ accessToken: 't' });
      return path.endsWith('/id-2') ? json({}, 404) : json(payload('ok'));
    });
    const c = make(f);
    c.startBulk({ items: ITEMS, format: 'markdown' });
    await settled(c);
    expect(c.bulkStatus()).toMatchObject({ state: 'completed', exported: 1, failed: 1, failures: [{ id: 'id-2', code: 'http-404' }] });
  });
});

describe('download retention lifecycle', () => {
  it('every download uses a fresh short-lived URL (revoked ~5s later); only the Blob is retained', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const c = make(listFetch({}));
    expect(c.redownload()).toEqual({ ok: false, code: 'not-retained' });
    c.startBulk({ items: ITEMS, format: 'markdown' });
    await vi.waitFor(() => expect(c.bulkStatus().state).toBe('completed'));
    expect(c.redownload()).toEqual({ ok: true });
    expect(clicks.map((x) => x.href)).toEqual(['blob:mock-1', 'blob:mock-2']);
    expect(created[0]).toBe(created[1]); // same Blob, new URL
    expect(revoked).toEqual([]);
    await vi.advanceTimersByTimeAsync(5001);
    expect(revoked).toEqual(['blob:mock-1', 'blob:mock-2']);
    expect(c.bulkStatus().canRedownload).toBe(true); // Blob still retained
    const rev = c.bulkStatus().rev;
    expect(c.dismiss()).toEqual({ ok: true });
    expect(c.bulkStatus()).toMatchObject({ state: 'idle', jobId: null, canRedownload: false, filename: null });
    expect(c.bulkStatus().rev).toBeGreaterThan(rev);
    expect(c.redownload()).toEqual({ ok: false, code: 'not-retained' });
    expect(JSON.stringify(c.bulkStatus())).not.toMatch(/blob:|"downloaded"/);
  });
  it('a new job releases the previous Blob', async () => {
    const c = make(listFetch({}));
    c.startBulk({ items: ITEMS, format: 'markdown' });
    await settled(c);
    c.startBulk({ items: ITEMS, format: 'json' });
    expect(c.bulkStatus().canRedownload).toBe(false);
    expect(c.redownload()).toEqual({ ok: false, code: 'not-retained' });
    await settled(c);
    expect(c.bulkStatus().canRedownload).toBe(true);
  });
  it('releases the zip after 10 minutes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const c = make(listFetch({}));
    c.startBulk({ items: [ITEMS[0]], format: 'markdown' });
    await vi.waitFor(() => expect(c.bulkStatus().state).toBe('completed'));
    expect(c.bulkStatus().canRedownload).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 1);
    expect(c.bulkStatus().canRedownload).toBe(false);
    expect(c.redownload()).toEqual({ ok: false, code: 'not-retained' });
  });
  it('a throwing or rejecting sendMessage is ignored', async () => {
    const c = make(listFetch({}), { send: () => { throw new Error('no popup'); } });
    c.startBulk({ items: ITEMS, format: 'markdown' });
    await settled(c);
    const c2 = make(listFetch({}), { send: () => Promise.reject(new Error('no receiver')) });
    c2.startBulk({ items: ITEMS, format: 'markdown' });
    await settled(c2);
    expect(c2.bulkStatus().state).toBe('completed');
  });
});

describe('origin-level bulk provider in the controller', () => {
  it('list and start work on the ChatGPT home page; run() still needs a conversation URL', async () => {
    const c = make(listFetch({ 0: { items: [row(1)] } }), { location: { href: 'https://chatgpt.com/' } });
    expect(await c.listConversations({ offset: 0 })).toMatchObject({ ok: true, items: [{ id: 'id-1' }] });
    expect(c.startBulk({ items: ITEMS, format: 'markdown' }).ok).toBe(true);
    await settled(c);
    expect(c.bulkStatus()).toMatchObject({ state: 'completed', exported: 2, code: null });
    expect(await c.run()).toMatchObject({ ok: false, error: expect.stringContaining('not a supported') });
  });
  it('off-list origins are unsupported', async () => {
    const c = make(vi.fn(), { location: { href: 'https://www.chatgpt.com/' } });
    expect(await c.listConversations()).toEqual({ ok: false, code: 'unsupported' });
    expect(c.startBulk({ items: ITEMS, format: 'json' })).toEqual({ ok: false, code: 'unsupported' });
  });
});

describe('snapshot.code', () => {
  it('is the sanitised fatal code on error and null otherwise', async () => {
    const authFail = vi.fn(async (url) => (new URL(url).pathname === '/api/auth/session' ? json({}) : json(payload('x'))));
    const c = make(authFail);
    expect(c.bulkStatus().code).toBeNull();
    c.startBulk({ items: ITEMS, format: 'markdown' });
    expect(c.bulkStatus().code).toBeNull();
    await settled(c);
    expect(c.bulkStatus()).toMatchObject({ state: 'error', code: 'auth' });
    expect(sent.at(-1).snapshot.code).toBe('auth');
    expect(c.dismiss().ok).toBe(true);
    expect(c.bulkStatus().code).toBeNull();
    const r = make(listFetch({}), { runBulk: () => Promise.reject(new Error('boom')) });
    r.startBulk({ items: ITEMS, format: 'markdown' });
    await settled(r);
    expect(r.bulkStatus()).toMatchObject({ state: 'error', code: 'unexpected' });
    const weird = make(listFetch({}), { runBulk: async () => ({ state: 'error', code: 'Bad Code!', zip: null, counts: { done: 0, exported: 0, skipped: 0, failed: 0, failures: [] } }) });
    weird.startBulk({ items: ITEMS, format: 'markdown' });
    await settled(weird);
    expect(weird.bulkStatus().code).toBe('unexpected');
  });
  it('is null for completed and cancelled', async () => {
    const c = make(listFetch({}));
    c.startBulk({ items: ITEMS, format: 'markdown' });
    c.cancelBulk();
    await settled(c);
    expect(c.bulkStatus()).toMatchObject({ state: 'cancelled', code: null });
  });
});

describe('list/start mutual exclusion', () => {
  it('startBulk is busy while a list is in flight; list is busy during a job', async () => {
    let release;
    const f = vi.fn(async (url, init) => {
      const path = new URL(url).pathname;
      if (path === '/api/auth/session') return json({ accessToken: 't' });
      if (path === '/backend-api/conversations') { await new Promise((r) => { release = r; }); return json({ items: [row(1)] }); }
      return json(payload('ok'));
    });
    const c = make(f);
    const l = c.listConversations({ offset: 0 });
    expect(c.startBulk({ items: ITEMS, format: 'markdown' })).toEqual({ ok: false, code: 'busy' });
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    release();
    expect((await l).ok).toBe(true);
    expect(c.startBulk({ items: ITEMS, format: 'markdown' }).ok).toBe(true);
    expect(await c.listConversations({ offset: 0 })).toEqual({ ok: false, code: 'busy' });
    await settled(c);
  });
  it('startBulk is refused while a list waits on its pacing delay', async () => {
    let gate;
    let c;
    let n = 0;
    const sleep = vi.fn(() => new Promise((r) => { gate = r; }));
    c = make(listFetch({ 0: { items: [row(1)] } }), { sleep, now: () => (n += 1) });
    await c.listConversations({ offset: 0 }); // sets lastList
    const second = c.listConversations({ offset: 0 }); // waits on the pacing sleep
    await vi.waitFor(() => expect(gate).toBeTypeOf('function'));
    c.startBulk({ items: ITEMS, format: 'markdown' }); // refused (pending list), so no job...
    expect(c.bulkStatus().state).toBe('idle');
    gate();
    expect((await second).ok).toBe(true);
  });
});

describe('detached runner rejection', () => {
  it('settles to error when the runner rejects unexpectedly', async () => {
    const c = make(listFetch({}), { runBulk: () => Promise.reject(new Error('boom')) });
    c.startBulk({ items: ITEMS, format: 'markdown' });
    await settled(c);
    expect(c.bulkStatus().state).toBe('error');
    expect(JSON.stringify(sent)).not.toContain('boom');
    expect(c.startBulk({ items: ITEMS, format: 'markdown' }).ok).toBe(true); // not stuck busy
  });
});

describe('injection idempotency', () => {
  const load = async () => { vi.resetModules(); await import('../src/content/content.js'); };
  const hangingFetch = () => vi.fn(async (url, init) => {
    if (new URL(url).pathname === '/api/auth/session') return json({ accessToken: 't' });
    return new Promise((_, rej) => { if (init.signal.aborted) rej(new TypeError('x')); else init.signal.addEventListener('abort', () => rej(new TypeError('x'))); });
  });
  beforeEach(() => { vi.stubGlobal('chrome', { runtime: { sendMessage: () => Promise.resolve() } }); });
  afterEach(() => { delete globalThis.__aiChatExporter; vi.unstubAllGlobals(); });
  it('a second injection keeps the same controller AND its running job', async () => {
    delete globalThis.__aiChatExporter;
    vi.stubGlobal('fetch', hangingFetch());
    await load();
    const first = globalThis.__aiChatExporter;
    expect(first.version).toBe(VERSION);
    const { jobId } = first.startBulk({ items: ITEMS, format: 'markdown' });
    await load();
    expect(globalThis.__aiChatExporter).toBe(first);
    expect(first.bulkStatus()).toMatchObject({ jobId, state: 'running' });
    expect(first.startBulk({ items: ITEMS, format: 'markdown' })).toEqual({ ok: false, code: 'busy' });
    first.cancelBulk();
    await settled(first);
  });
  it('executes the BUILT dist/content.js twice in one global: same controller, job continues', async () => {
    delete globalThis.__aiChatExporter;
    const out = mkdtempSync(join(tmpdir(), 'dist-test-'));
    // esbuild cannot run inside the jsdom realm, so build in a child process.
    execFileSync(process.execPath, ['--input-type=module', '-e', "import('./scripts/build.mjs').then((m) => m.build(process.argv[1]))", out], { cwd: process.cwd(), stdio: 'pipe' });
    const code = readFileSync(join(out, 'content.js'), 'utf8');
    vi.stubGlobal('fetch', hangingFetch());
    (0, eval)(code);
    const first = globalThis.__aiChatExporter;
    expect(first.version).toBe(VERSION);
    const { jobId } = first.startBulk({ items: ITEMS, format: 'markdown' });
    expect(jobId).toBeTruthy();
    (0, eval)(code);
    expect(globalThis.__aiChatExporter).toBe(first);
    expect(first.bulkStatus()).toMatchObject({ jobId, state: 'running' });
    first.cancelBulk();
    await settled(first);
  }, 30000);
  it('a different existing version is kept; new bulk calls say reload-required, run() untouched', async () => {
    const run = vi.fn();
    const old = { version: 'bulk-0', run, listConversations: vi.fn(), startBulk: vi.fn() };
    globalThis.__aiChatExporter = old;
    await load();
    expect(globalThis.__aiChatExporter).toBe(old);
    expect(old.version).toBe('bulk-0');
    expect(old.run).toBe(run);
    expect(await old.startBulk({})).toEqual({ ok: false, code: 'reload-required' });
    expect(await old.listConversations({})).toEqual({ ok: false, code: 'reload-required' });
    expect(old.bulkStatus()).toEqual({ ok: false, code: 'reload-required' });
  });
  it('a pre-bulk controller (no version) also reports reload-required', async () => {
    globalThis.__aiChatExporter = { run: async () => ({ ok: true }) };
    await load();
    expect(globalThis.__aiChatExporter.startBulk()).toEqual({ ok: false, code: 'reload-required' });
    expect(await globalThis.__aiChatExporter.run()).toEqual({ ok: true });
  });
});
