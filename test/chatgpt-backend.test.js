import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackendError, describeOutcome, fromPayload, loadFromBackend } from '../src/providers/chatgpt-backend.js';
import { chatgpt } from '../src/providers/chatgpt.js';

const fx = (n) => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', `chatgpt-backend-${n}.json`), 'utf8'));
const OPTS = { url: 'https://chatgpt.com/c/abc-1', exportedAt: '2026-12-09T00:00:00.000Z', fallbackTitle: 'Doc title' };
const LOC = { href: 'https://chatgpt.com/c/abc-1' };
const SENTINEL = 'SENTINEL-TOKEN-9f3a7c';

afterEach(() => vi.restoreAllMocks());

describe('fromPayload', () => {
  it('exports only the current_node branch, in order', () => {
    const c = fromPayload(fx('branching'), OPTS);
    expect(c.messages).toEqual([
      { index: 0, role: 'user', content: 'Question one' },
      { index: 1, role: 'assistant', content: 'Answer one' },
      { index: 2, role: 'user', content: 'Question two' },
      { index: 3, role: 'assistant', content: 'Answer two' },
    ]);
    expect(c.title).toBe('Branchy');
    expect(c.url).toBe(OPTS.url);
  });
  it('keeps code in text verbatim, fences code type, placeholders for images', () => {
    const c = fromPayload(fx('content'), OPTS);
    expect(c.messages[0].content).toBe('[image]\n\nLook at this');
    expect(JSON.stringify(c)).not.toContain('SECRET-POINTER');
    expect(c.messages[1].content).toContain('```python\nprint(1)\n\n\nprint(2)\n```\nDone');
    expect(c.messages[1].content).toContain('\n\n```javascript\nlet a = `x`;\n```');
  });
  it('skips hidden/system/tool/thoughts/tool-calls, merges assistants, strips markers', () => {
    const c = fromPayload(fx('skipping'), OPTS);
    expect(c.messages).toEqual([
      { index: 0, role: 'user', content: 'Hi' },
      { index: 1, role: 'assistant', content: 'Part one  with source .\n\nPart two' },
    ]);
    expect(c.title).toBe('Doc title');
  });
  it('rejects bad payloads and empty conversations', () => {
    expect(() => fromPayload({}, OPTS)).toThrow(expect.objectContaining({ code: 'bad-payload' }));
    const p = fx('branching');
    for (const n of Object.values(p.mapping)) n.message = null;
    expect(() => fromPayload(p, OPTS)).toThrow(expect.objectContaining({ code: 'empty' }));
  });
});

const res = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => { if (body === undefined) throw new SyntaxError('bad'); return body; } });
const mockFetch = (session, conv) => vi.fn(async (url) => (url.endsWith('/api/auth/session') ? session : conv));

describe('loadFromBackend', () => {
  it('happy path: exact URLs, Authorization, credentials', async () => {
    const f = mockFetch(res({ accessToken: SENTINEL }), res(fx('branching')));
    const c = await loadFromBackend(LOC, f);
    expect(c.messages).toHaveLength(4);
    expect(f).toHaveBeenCalledTimes(2);
    expect(f.mock.calls[0][0]).toBe('https://chatgpt.com/api/auth/session');
    expect(f.mock.calls[0][1]).toMatchObject({ method: 'GET', credentials: 'include' });
    expect(f.mock.calls[0][1].headers.Authorization).toBeUndefined();
    expect(f.mock.calls[1][0]).toBe('https://chatgpt.com/backend-api/conversation/abc-1');
    expect(f.mock.calls[1][1]).toMatchObject({ method: 'GET', credentials: 'include' });
    expect(f.mock.calls[1][1].headers.Authorization).toBe(`Bearer ${SENTINEL}`);
  });
  it('uses chat.openai.com when that is the origin', async () => {
    const f = mockFetch(res({ accessToken: 't' }), res(fx('branching')));
    await loadFromBackend({ href: 'https://chat.openai.com/c/x1' }, f);
    expect(f.mock.calls.map((x) => x[0])).toEqual(['https://chat.openai.com/api/auth/session', 'https://chat.openai.com/backend-api/conversation/x1']);
  });
  it('maps failures to codes', async () => {
    const code = async (f, loc = LOC) => loadFromBackend(loc, f).catch((e) => e.code);
    expect(await code(mockFetch(res({}, 401)))).toBe('session-http-401');
    expect(await code(mockFetch(res({}), null))).toBe('no-token');
    expect(await code(mockFetch(res({ accessToken: 't' }), res({}, 404)))).toBe('conversation-http-404');
    expect(await code(mockFetch(res({ accessToken: 't' }), res(undefined)))).toBe('bad-payload');
    expect(await code(mockFetch(res({ accessToken: 't' }), res({ mapping: {} })))).toBe('bad-payload');
    expect(await code(vi.fn(async () => { throw new TypeError('x'); }))).toBe('network');
    expect(await code(vi.fn(), { href: 'https://chatgpt.com/settings' })).toBe('no-conversation-id');
    expect(await code(vi.fn(), { href: 'https://evil.example/c/abc' })).toBe('no-conversation-id');
  });
  it('never leaks the token', async () => {
    const spies = ['log', 'info', 'warn', 'error', 'debug'].map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const outputs = [];
    const f = mockFetch(res({ accessToken: SENTINEL }), res(fx('skipping')));
    outputs.push(await loadFromBackend(LOC, f));
    const doc = document.implementation.createHTMLDocument('x');
    outputs.push(await chatgpt.load(doc, LOC, { fetch: f }));
    for (const conv of [res({}, 403), res(undefined)]) {
      const e = await loadFromBackend(LOC, mockFetch(res({ accessToken: SENTINEL }), conv)).catch((x) => x);
      outputs.push(e, e.message, e.stack);
      outputs.push(await chatgpt.load(doc, LOC, { fetch: mockFetch(res({ accessToken: SENTINEL }), conv) }));
    }
    expect(JSON.stringify(outputs)).not.toContain(SENTINEL);
    expect(outputs.map(String).join()).not.toContain(SENTINEL);
    for (const s of spies) expect(s).not.toHaveBeenCalled();
    expect(new BackendError('x').message).toBe('x');
  });
});

describe('chatgpt.load', () => {
  const domDoc = () => {
    const d = document.implementation.createHTMLDocument('Dom title - ChatGPT');
    d.body.innerHTML = '<div data-message-author-role="user"><div class="whitespace-pre-wrap">hello dom</div></div>';
    return d;
  };
  it('uses backend when it works', async () => {
    const c = await chatgpt.load(domDoc(), LOC, { fetch: mockFetch(res({ accessToken: 't' }), res(fx('branching'))) });
    expect(c.diagnostics).toEqual({ path: 'backend', backend: 'ok', dom: null });
  });
  it('falls back to DOM and records both', async () => {
    const c = await chatgpt.load(domDoc(), LOC, { fetch: mockFetch(res({ accessToken: 't' }), res({}, 403)) });
    expect(c.messages.map((m) => m.content)).toEqual(['hello dom']);
    expect(c.diagnostics.path).toBe('dom');
    expect(c.diagnostics.backend).toBe('conversation-http-403');
    expect(c.diagnostics.dom.merged).toBe(1);
    expect(describeOutcome(c.diagnostics, 1)).toBe('Backend unavailable (conversation-http-403); exported via page DOM (1 messages)');
  });
  it('both failing yields counts only', async () => {
    const c = await chatgpt.load(document.implementation.createHTMLDocument('t'), LOC, { fetch: mockFetch(res({}, 401)) });
    expect(c.messages).toEqual([]);
    expect(c.diagnostics.path).toBe('none');
    expect(describeOutcome(c.diagnostics, 0)).toMatch(/^Export failed: backend session-http-401; page DOM found 0 turns \(roleAttrs: 0, .*merged: 0\)$/);
    expect(describeOutcome({ path: 'backend', backend: 'ok' }, 4)).toBe('Exported via ChatGPT backend (4 messages)');
  });
});
