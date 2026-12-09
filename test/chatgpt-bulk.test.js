import { describe, expect, it, vi } from 'vitest';
import { createBackendSession } from '../src/providers/chatgpt-backend.js';
import { chatgpt } from '../src/providers/chatgpt.js';

const LOC = { href: 'https://chatgpt.com/c/abc-1' };
const TOKEN = 'TOK-SENTINEL-1';
const json = (body, status = 200, headers = {}) => ({ ok: status < 400, status, headers: new Headers(headers), json: async () => body });
const payload = (title, text = 'hi') => ({
  title, current_node: 'b',
  mapping: {
    a: { parent: null, message: { author: { role: 'user' }, content: { content_type: 'text', parts: [text] } } },
    b: { parent: 'a', message: { author: { role: 'assistant' }, recipient: 'all', content: { content_type: 'text', parts: ['ok'] } } },
  },
});

/** Routes by path; handlers may be arrays consumed in order. */
function router(routes) {
  const calls = [];
  const fn = vi.fn(async (url, init) => {
    calls.push({ url, init });
    const path = new URL(url).pathname;
    const h = routes[path] ?? routes[url.replace(/^https:\/\/[^/]+/, '')];
    if (!h) throw new Error(`unrouted ${url}`);
    const r = Array.isArray(h) ? h.shift() : h;
    return typeof r === 'function' ? r(url, init) : r;
  });
  fn.calls = calls;
  return fn;
}
const session200 = () => json({ accessToken: TOKEN });

describe('bulk session', () => {
  it('is exposed as a provider capability', () => {
    expect(typeof chatgpt.bulk.createSession).toBe('function');
  });
  it('fetches the token lazily, then uses exact URLs, method, headers, credentials, redirect', async () => {
    const f = router({ '/api/auth/session': session200, '/backend-api/conversation/abc-1': () => json(payload('T')) });
    const s = createBackendSession(LOC, { fetch: f });
    expect(f).not.toHaveBeenCalled();
    const c = await s.load('abc-1');
    expect(c.title).toBe('T');
    expect(f.calls.map((x) => x.url)).toEqual(['https://chatgpt.com/api/auth/session', 'https://chatgpt.com/backend-api/conversation/abc-1']);
    expect(f.calls[0].init).toMatchObject({ method: 'GET', credentials: 'same-origin', redirect: 'error', headers: { Accept: 'application/json' } });
    expect(f.calls[0].init.headers.Authorization).toBeUndefined();
    expect(f.calls[1].init).toMatchObject({ method: 'GET', credentials: 'same-origin', redirect: 'error', headers: { Accept: 'application/json', Authorization: `Bearer ${TOKEN}` } });
    expect(f.calls[1].init.signal).toBeDefined();
    await s.load('abc-1');
    expect(f.calls).toHaveLength(3); // token reused
  });
  it('lists with the exact endpoint', async () => {
    const f = router({ '/api/auth/session': session200, '/backend-api/conversations': () => json({ items: [], total: 0 }) });
    const s = createBackendSession(LOC, { fetch: f });
    await s.list({ offset: 56 });
    expect(f.calls[1].url).toBe('https://chatgpt.com/backend-api/conversations?offset=56&limit=28&order=updated');
  });
  it('encodes and validates ids', async () => {
    const f = router({});
    const s = createBackendSession(LOC, { fetch: f });
    await expect(s.load('../x')).rejects.toMatchObject({ code: 'bad-id' });
    await expect(s.load('a/b')).rejects.toMatchObject({ code: 'bad-id' });
    expect(f).not.toHaveBeenCalled();
  });
  it('401: refreshes the token once and retries; success', async () => {
    const f = router({
      '/api/auth/session': [json({ accessToken: 'old' }), json({ accessToken: 'new' })],
      '/backend-api/conversation/abc-1': [json({}, 401), json(payload('T'))],
    });
    const s = createBackendSession(LOC, { fetch: f });
    await expect(s.load('abc-1')).resolves.toMatchObject({ title: 'T' });
    expect(f.calls.map((x) => x.init.headers.Authorization)).toEqual([undefined, 'Bearer old', undefined, 'Bearer new']);
  });
  it('double 401 is code auth (no third attempt)', async () => {
    const f = router({
      '/api/auth/session': [json({ accessToken: 'a' }), json({ accessToken: 'b' })],
      '/backend-api/conversation/abc-1': [json({}, 401), json({}, 401)],
    });
    const s = createBackendSession(LOC, { fetch: f });
    await expect(s.load('abc-1')).rejects.toMatchObject({ code: 'auth' });
    expect(f).toHaveBeenCalledTimes(4);
  });
  it('missing token is auth; 403/429/5xx are not retried and carry status and retryAfter', async () => {
    const none = createBackendSession(LOC, { fetch: router({ '/api/auth/session': () => json({}) }) });
    await expect(none.load('abc-1')).rejects.toMatchObject({ code: 'auth' });
    for (const [status, hdr] of [[403, {}], [429, { 'Retry-After': '7' }], [503, {}]]) {
      const f = router({ '/api/auth/session': session200, '/backend-api/conversation/abc-1': () => json({}, status, hdr) });
      const s = createBackendSession(LOC, { fetch: f });
      await expect(s.load('abc-1')).rejects.toMatchObject({ code: `http-${status}`, status, retryAfter: hdr['Retry-After'] ?? null });
      expect(f).toHaveBeenCalledTimes(2);
    }
  });
  it('close() drops the token and the session', async () => {
    const f = router({ '/api/auth/session': [json({ accessToken: 'a' }), json({ accessToken: 'b' })], '/backend-api/conversation/abc-1': () => json(payload('T')) });
    const s = createBackendSession(LOC, { fetch: f });
    await s.load('abc-1');
    s.close();
    await expect(s.load('abc-1')).rejects.toMatchObject({ code: 'closed' });
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('close() during the token fetch drops the token and aborts the operation', async () => {
    let release;
    const f = vi.fn(async (url) => {
      if (url.endsWith('/api/auth/session')) { await new Promise((r) => { release = r; }); return json({ accessToken: 'late' }); }
      return json(payload('T'));
    });
    const s = createBackendSession(LOC, { fetch: f });
    const p = s.load('abc-1');
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    s.close();
    release();
    await expect(p).rejects.toMatchObject({ code: 'closed' });
    expect(f).toHaveBeenCalledTimes(1); // the stale token was never used
  });
  it('allowlists origins; off-list is refused before any request', () => {
    const f = vi.fn();
    expect(() => createBackendSession({ href: 'https://evil.example/c/abc' }, { fetch: f })).toThrow(expect.objectContaining({ code: 'bad-origin' }));
    expect(() => createBackendSession({ href: 'http://chatgpt.com/c/abc' }, { fetch: f })).toThrow();
    expect(() => createBackendSession({ href: 'https://chat.openai.com/c/abc' }, { fetch: f })).not.toThrow();
    expect(f).not.toHaveBeenCalled();
  });
  it('redirects, timeouts and aborts map to codes', async () => {
    const redirect = createBackendSession(LOC, { fetch: async () => { throw new TypeError('x'); } });
    await expect(redirect.load('abc-1')).rejects.toMatchObject({ code: 'network' });
    const opaque = createBackendSession(LOC, { fetch: async () => ({ ok: true, redirected: true }) });
    await expect(opaque.load('abc-1')).rejects.toMatchObject({ code: 'redirect' });
    const ac = new AbortController();
    const hang = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new DOMException('a', 'AbortError'))));
    const s = createBackendSession(LOC, { fetch: hang });
    const p = s.load('abc-1', { signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toMatchObject({ code: 'aborted' });
    vi.useFakeTimers();
    try {
      const s2 = createBackendSession(LOC, { fetch: hang });
      const p2 = s2.load('abc-1');
      const check = expect(p2).rejects.toMatchObject({ code: 'timeout' });
      await vi.advanceTimersByTimeAsync(30001);
      await check;
    } finally { vi.useRealTimers(); }
  });
});

describe('bulk list parsing', () => {
  const page = (items, extra = {}) => router({ '/api/auth/session': session200, '/backend-api/conversations': () => json({ items, ...extra }) });
  const row = (i) => ({ id: `id-${i}`, title: `T${i}`, create_time: 1700000000, update_time: 1700000100.5 });
  it('normalises items and timestamps (epoch seconds, ms, ISO, junk)', async () => {
    const s = createBackendSession(LOC, { fetch: page([
      { id: 'a', title: '  Hello ', create_time: 1700000000, update_time: '2024-01-02T03:04:05Z' },
      { id: 'b', title: 5, create_time: 1700000000000, update_time: 'nope' },
      { id: 'bad id!', title: 'x' }, { title: 'noid' }, null,
    ]) });
    const r = await s.list({ offset: 0 });
    expect(r.items).toEqual([
      { id: 'a', title: 'Hello', createTime: '2023-11-14T22:13:20.000Z', updateTime: '2024-01-02T03:04:05.000Z' },
      { id: 'b', title: 'Untitled', createTime: '2023-11-14T22:13:20.000Z', updateTime: null },
    ]);
  });
  it('multiple pages: nextOffset advances while pages are full', async () => {
    const full = Array.from({ length: 28 }, (_, i) => row(i));
    const s = createBackendSession(LOC, { fetch: page(full, { total: 60 }) });
    expect((await s.list({ offset: 0 })).nextOffset).toBe(28);
    expect((await s.list({ offset: 28 })).nextOffset).toBe(56);
    expect((await s.list({ offset: 56 })).nextOffset).toBeNull(); // 56+28 >= total
  });
  it('null nextOffset on empty and short pages; no total needed', async () => {
    expect((await createBackendSession(LOC, { fetch: page([]) }).list({ offset: 0 })).nextOffset).toBeNull();
    expect((await createBackendSession(LOC, { fetch: page([row(1)]) }).list({ offset: 0 })).nextOffset).toBeNull();
    const full = Array.from({ length: 28 }, (_, i) => row(i));
    expect((await createBackendSession(LOC, { fetch: page(full) }).list({ offset: 0 })).nextOffset).toBe(28);
  });
  it('bad payloads are list-bad-payload', async () => {
    for (const body of [null, [], { items: 'x' }, { nope: 1 }, { items: [{ id: '../' }, { id: 3 }] }]) {
      const f = router({ '/api/auth/session': session200, '/backend-api/conversations': () => json(body) });
      await expect(createBackendSession(LOC, { fetch: f }).list({ offset: 0 })).rejects.toMatchObject({ code: 'list-bad-payload' });
    }
    const notJson = router({ '/api/auth/session': session200, '/backend-api/conversations': () => ({ ok: true, status: 200, headers: new Headers(), json: async () => { throw new Error('x'); } }) });
    await expect(createBackendSession(LOC, { fetch: notJson }).list({ offset: 0 })).rejects.toMatchObject({ code: 'bad-payload' });
  });
  it('rejects invalid offset/limit', async () => {
    const s = createBackendSession(LOC, { fetch: page([]) });
    for (const o of [{ offset: -1 }, { offset: 1.5 }, { offset: '1' }, { limit: 0 }, { limit: 101 }]) await expect(s.list(o)).rejects.toMatchObject({ code: 'bad-request' });
  });
});
