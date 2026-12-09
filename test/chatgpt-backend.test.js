import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BackendError, describeOutcome, fromPayload, isoFromEpoch, loadFromBackend, stripMarkers } from '../src/providers/chatgpt-backend.js';
import { chatgpt } from '../src/providers/chatgpt.js';

const fx = (n) => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', `chatgpt-backend-${n}.json`), 'utf8'));
const OPTS = { url: 'https://chatgpt.com/c/abc-1', exportedAt: '2026-12-09T00:00:00.000Z', fallbackTitle: 'Doc title' };
const LOC = { href: 'https://chatgpt.com/c/abc-1' };
const SENTINEL = 'SENTINEL-TOKEN-9f3a7c';

afterEach(() => vi.restoreAllMocks());

describe('fromPayload', () => {
  it('exports only the current_node branch, in order', () => {
    const c = fromPayload(fx('branching'), OPTS);
    expect(c.messages.map((m) => [m.index, m.role, m.content])).toEqual([
      [0, 'user', 'Question one'], [1, 'assistant', 'Answer one'], [2, 'user', 'Question two'], [3, 'assistant', 'Answer two'],
    ]);
    expect(c.title).toBe('Branchy');
    expect(c.url).toBe(OPTS.url);
  });
  it('keeps code in text verbatim, fences code type, typed image parts', () => {
    const c = fromPayload(fx('content'), OPTS);
    expect(c.messages[0].content).toBe('[image]\n\nLook at this');
    expect(c.messages[0].parts[0]).toEqual({ type: 'image', id: 'SECRET-POINTER', mimeType: null, width: null, height: null });
    expect(c.messages[1].content).toContain('```python\nprint(1)\n\n\nprint(2)\n```\nDone');
    expect(c.messages.map((m) => m.content).join('\n')).toContain('```javascript\nlet a = `x`;\n```');
  });
  it('keeps hidden/system/tool/thoughts/tool-calls unmerged and strips markers', () => {
    const c = fromPayload(fx('skipping'), OPTS);
    expect(c.messages.map((m) => [m.role, m.type, m.hidden])).toEqual(expect.arrayContaining([
      ['system', 'context', false], ['user', 'message', false], ['assistant', 'message', true],
    ]));
    const shown = c.messages.filter((m) => !m.hidden && m.type === 'message');
    expect(shown.map((m) => m.content)).toEqual(['Hi', 'Part one  with source .', '```\nout\n```', 'Part two']);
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
    expect(f.mock.calls[0][1]).toMatchObject({ method: 'GET', credentials: 'same-origin', redirect: 'error' });
    expect(f.mock.calls[0][1].headers.Authorization).toBeUndefined();
    expect(f.mock.calls[1][0]).toBe('https://chatgpt.com/backend-api/conversation/abc-1');
    expect(f.mock.calls[1][1]).toMatchObject({ method: 'GET', credentials: 'same-origin', redirect: 'error' });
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
    expect(await code(vi.fn(async () => { throw new Error('x'); }))).toBe('network');
    expect(await code(vi.fn(), { href: 'https://chatgpt.com/settings' })).toBe('no-conversation-id');
    expect(await code(vi.fn(), { href: 'https://evil.example/c/abc' })).toBe('no-conversation-id');
    expect(await code(vi.fn(), { href: 'https://www.chatgpt.com/c/abc' })).toBe('no-conversation-id');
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

describe('review repairs', () => {
  const tree = (nodes, cur) => ({ title: 't', current_node: cur, mapping: nodes });
  const msg = (id, parent, role, content, extra = {}) => ({ id, parent, children: [], message: { id, author: { role }, metadata: {}, content, ...extra } });
  const T = (t) => ({ content_type: 'text', parts: [t] });

  it('item1: www.chatgpt.com tab makes no request and falls back', async () => {
    const f = vi.fn();
    const c = await chatgpt.load(document.implementation.createHTMLDocument('t'), { href: 'https://www.chatgpt.com/c/abc-1' }, { fetch: f });
    expect(f).not.toHaveBeenCalled();
    expect(c.diagnostics.backend).toBe('no-conversation-id');
    expect(c.diagnostics.path).toBe('none');
  });
  it('item2: redirect error mode on both calls, redirects map to codes', async () => {
    const f = mockFetch(res({ accessToken: 't' }), res(fx('branching')));
    await loadFromBackend(LOC, f);
    expect(f.mock.calls.map((x) => x[1].redirect)).toEqual(['error', 'error']);
    const code = (f2) => loadFromBackend(LOC, f2).catch((e) => e.code);
    expect(await code(vi.fn(async () => { throw new TypeError('Failed to fetch'); }))).toBe('session-redirect');
    expect(await code(vi.fn(async (u) => { if (u.endsWith('session')) return res({ accessToken: 't' }); throw new TypeError('x'); }))).toBe('conversation-redirect');
    expect(await code(mockFetch({ ...res({ accessToken: 't' }), type: 'opaqueredirect', ok: false, status: 0 }))).toBe('session-redirect');
    expect(await code(mockFetch(res({ accessToken: 't' }), { ...res(fx('branching')), redirected: true }))).toBe('conversation-redirect');
  });
  it('item3: markers only stripped from assistant prose, not code or user text', () => {
    const e = '\uE200cite\uE202turn0search0\uE201';
    const repro = 'JavaScript: `const x = "【a†b】";` ' + e + ' and 【12:3†src】 ok';
    const p = tree({
      r: { id: 'r', parent: null, children: [], message: null },
      u: msg('u', 'r', 'user', T(`user ${e} 【1†x】`)),
      a: msg('a', 'u', 'assistant', T(`${repro}\n\n\`\`\`js\n"【a†b】${e}"\n\`\`\`\n${'\uE200bogus\uE201'}`)),
    }, 'a');
    const c = fromPayload(p, OPTS);
    expect(c.messages[0].content).toBe(`user ${e} 【1†x】`);
    expect(c.messages[1].content).toBe('JavaScript: `const x = "【a†b】";`  and  ok\n\n```js\n"【a†b】' + e + '"\n```\n\uE200bogus\uE201');
  });
  it('item4: unsupported content types are marked, sanitized and counted', async () => {
    const p = tree({
      r: { id: 'r', parent: null, children: [], message: null },
      u: msg('u', 'r', 'user', T('hi')),
      a: msg('a', 'u', 'assistant', { content_type: 'tether_quote', x: 'SECRET' }),
      b: msg('b', 'a', 'assistant', { content_type: 'Bad Type!' }),
    }, 'b');
    const c = fromPayload(p, OPTS);
    expect(c.messages.slice(1).map((m) => m.content)).toEqual(['[unsupported: tether_quote]', '[unsupported: unknown]']);
    expect(c.diagnostics.unsupported).toBe(2);
    const l = await chatgpt.load(document.implementation.createHTMLDocument('t'), LOC, { fetch: mockFetch(res({ accessToken: 't' }), res(p)) });
    expect(l.diagnostics).toMatchObject({ path: 'backend', backend: 'ok', unsupported: 2 });
    expect(describeOutcome(l.diagnostics, 2)).toBe('Exported via ChatGPT backend (2 messages) (2 unsupported parts)');
    expect(describeOutcome({ path: 'backend', unsupported: 1 }, 2)).toBe('Exported via ChatGPT backend (2 messages) (1 unsupported part)');
  });
  it('item5: cycle, dangling parent, missing current_node throw bad-payload', async () => {
    const r = { id: 'r', parent: null, children: [], message: null };
    const bad = [
      tree({ a: msg('a', 'b', 'user', T('x')), b: msg('b', 'a', 'assistant', T('y')) }, 'b'),
      tree({ r, a: msg('a', 'gone', 'user', T('x')) }, 'a'),
      tree({ r, a: msg('a', 'r', 'user', T('x')) }, 'nope'),
    ];
    for (const p of bad) expect(() => fromPayload(p, OPTS)).toThrow(expect.objectContaining({ code: 'bad-payload' }));
    const f = mockFetch(res({ accessToken: 't' }), res(bad[0]));
    const c = await chatgpt.load(document.implementation.createHTMLDocument('t'), LOC, { fetch: f });
    expect(c.diagnostics.backend).toBe('bad-payload');
  });
  it('item6: recipient null/undefined/all are plain messages, other is a tool_call', () => {
    const mk = (rec) => tree({
      r: { id: 'r', parent: null, children: [], message: null },
      u: msg('u', 'r', 'user', T('q')),
      a: msg('a', 'u', 'assistant', T('shown'), rec === undefined ? {} : { recipient: rec }),
    }, 'a');
    for (const rec of [null, undefined, 'all']) expect(fromPayload(mk(rec), OPTS).messages).toHaveLength(2);
    const call = fromPayload(mk('browser'), OPTS).messages[1];
    expect(call).toMatchObject({ type: 'tool_call', recipient: 'browser' });
  });
});

describe('conversation model v1', () => {
  const c = fromPayload(fx('model'), OPTS);
  const by = (id) => c.messages.find((m) => m.id === id);

  it('conversation-level fields', () => {
    expect(c).toMatchObject({ schemaVersion: 1, provider: 'chatgpt', source: 'backend', id: 'conv-model-1', title: 'Model fixture', url: OPTS.url, exportedAt: OPTS.exportedAt });
    expect(c.createdAt).toBe('2023-11-14T22:13:20.250Z');
    expect(c.updatedAt).toBe('2023-11-14T22:15:00.000Z');
    expect(c.models).toEqual(['model-a', 'model-b']);
    expect(c.model).toBe('model-b');
    expect(c.messages.map((m) => m.index)).toEqual(c.messages.map((_, i) => i));
  });
  it('drops only messages with zero parts (empty system message)', () => {
    expect(by('sys')).toBeUndefined();
    expect(by('ctx')).toBeDefined();
  });
  it('user_editable_context -> system context message', () => {
    expect(by('ctx')).toMatchObject({ role: 'system', type: 'context', author: { role: 'user', name: null } });
    expect(by('ctx').parts).toEqual([{ type: 'context', name: 'user_profile', text: 'Synthetic profile' }, { type: 'context', name: 'user_instructions', text: 'Be terse' }]);
    expect(by('ctx').content).toBe('Synthetic profile\n\nBe terse');
  });
  it('system text and model_editable_context become context parts', () => {
    const t = (cur, nodes) => fromPayload({ current_node: cur, mapping: { r: { id: 'r', parent: null, message: null }, ...nodes } }, OPTS).messages;
    const m = (id, parent, role, content) => ({ id, parent, message: { id, author: { role }, content } });
    const out = t('b', { a: m('a', 'r', 'system', { content_type: 'text', parts: ['Be nice'] }), b: m('b', 'a', 'assistant', { content_type: 'model_editable_context', model_set_context: 'remembers' }) });
    expect(out[0]).toMatchObject({ role: 'system', type: 'context', parts: [{ type: 'context', name: 'system', text: 'Be nice' }] });
    expect(out[1]).toMatchObject({ role: 'system', type: 'context', parts: [{ type: 'context', name: 'model_context', text: 'remembers' }] });
  });
  it('attachments are type-checked; download urls never appear', () => {
    expect(by('u1').parts).toEqual([
      { type: 'text', text: 'Plot a sine wave' },
      { type: 'attachment', id: 'file-abc123', name: 'data.csv', mimeType: 'text/csv', size: 2048 },
      { type: 'attachment', id: null, name: null, mimeType: null, size: null },
    ]);
    expect(by('u1').content).toBe('Plot a sine wave\n\n[attachment: data.csv]\n\n[attachment: file]');
    expect(by('u1').createdAt).toBe('2023-11-14T22:13:30.500Z');
  });
  it('thoughts -> reasoning parts; reasoning_recap -> reasoning_summary', () => {
    expect(by('th')).toMatchObject({ role: 'assistant', type: 'reasoning', model: 'model-a' });
    expect(by('th').parts).toEqual([{ type: 'reasoning', summary: 'Plan', text: 'Use numpy' }, { type: 'reasoning', summary: null, text: 'Then plot' }]);
    expect(by('rc')).toMatchObject({ type: 'reasoning', parts: [{ type: 'reasoning_summary', text: 'Thought for 3s' }] });
  });
  it('tool call then tool result keep name, recipient, channel; execution_output part', () => {
    expect(by('tc')).toMatchObject({ role: 'assistant', type: 'tool_call', recipient: 'python', channel: 'commentary', parts: [{ type: 'code', language: 'python', text: 'import numpy' }] });
    expect(by('tr')).toMatchObject({ role: 'tool', type: 'tool_result', author: { role: 'tool', name: 'python' }, recipient: null, parts: [{ type: 'execution_output', text: 'ok\n' }] });
    expect(by('tr').content).toBe('```\nok\n```');
  });
  it('hidden message is kept with hidden: true; consecutive assistants stay separate', () => {
    expect(by('hid')).toMatchObject({ hidden: true, role: 'assistant' });
    const ids = c.messages.map((m) => m.id);
    expect(ids.slice(ids.indexOf('hid'), ids.indexOf('hid') + 3)).toEqual(['hid', 'a1', 'a2']);
    expect(by('a1').hidden).toBe(false);
  });
  it('image metadata is allowlisted; URL-like pointers give null id', () => {
    expect(by('a2').parts).toEqual([
      { type: 'image', id: 'file-img1', mimeType: 'image/png', width: 640, height: null },
      { type: 'image', id: null, mimeType: null, width: 1, height: 2 },
      { type: 'text', text: 'Caption' },
    ]);
  });
  it('per-message model: bad slug -> null; mixed models', () => {
    expect(by('a3').model).toBeNull();
    expect([by('a1').model, by('a2').model, by('a4').model]).toEqual(['model-a', 'model-b', 'model-b']);
  });
  it('tool text -> text part; unknown types are name-only; no raw data leaks', () => {
    expect(by('tt').parts).toEqual([{ type: 'text', text: 'Quoted source' }]);
    expect(by('a3').parts).toEqual([{ type: 'unsupported', contentType: 'tether_quote' }]);
    expect(by('tu').parts).toEqual([{ type: 'unsupported', contentType: 'sonic_webpage' }]);
    const json = JSON.stringify(c);
    for (const bad of ['SECRET', 'evil.example', 'UNKNOWN-FIELD']) expect(json).not.toContain(bad);
    expect(c.diagnostics.unsupported).toBe(2);
  });
  it('timestamps: non-finite or <= 0 become null', () => {
    expect(isoFromEpoch(0)).toBeNull();
    expect(isoFromEpoch(-5)).toBeNull();
    expect(isoFromEpoch(NaN)).toBeNull();
    expect(isoFromEpoch('1')).toBeNull();
    expect(isoFromEpoch(1700000000)).toBe('2023-11-14T22:13:20.000Z');
  });
  it('tolerates malformed unverified fields without throwing', () => {
    const m = (id, parent, content, extra = {}) => ({ id, parent, message: { id, author: { role: 'assistant', name: 5 }, content, ...extra } });
    const p = { current_node: 'e', mapping: { r: { id: 'r', parent: null, message: null },
      a: m('a', 'r', { content_type: 'thoughts', thoughts: 'nope' }), b: m('b', 'a', { content_type: 'reasoning_recap', content: 4 }),
      c: m('c', 'b', { content_type: 'text', parts: [null, 3, { content_type: 7 }] }, { metadata: { attachments: 'x', model_slug: 9 }, recipient: 4, channel: {} }),
      d: m('d', 'c', null), e: m('e', 'd', { content_type: 'text', parts: ['ok'] }) } };
    const out = fromPayload(p, OPTS).messages;
    expect(out.map((x) => x.content)).toEqual(['[unsupported: unknown]', 'ok']);
    expect(out[0]).toMatchObject({ author: { role: 'assistant', name: null }, recipient: null, channel: null, model: null });
  });
});

describe('model v1 hardening', () => {
  const P = (cur, list) => ({ current_node: cur, mapping: Object.fromEntries([['r', { id: 'r', parent: null, message: null }], ...list.map((n) => [n.id, n])]) });
  const M = (id, parent, role, content, extra = {}) => ({ id, parent, message: { id, author: { role, ...(extra.name ? { name: extra.name } : {}) }, content, ...extra.msg, metadata: extra.meta || {} } });
  const T = (t) => ({ content_type: 'text', parts: [t] });
  const one = (node) => fromPayload(P('a', [node]), OPTS).messages[0];

  it('invalid or empty recipient is not a tool_call (repair 1)', () => {
    for (const rec of ['bad recipient!', '', 'x'.repeat(65), 5]) {
      expect(one(M('a', 'r', 'assistant', T('hi'), { msg: { recipient: rec } }))).toMatchObject({ type: 'message', recipient: null });
    }
    expect(one(M('a', 'r', 'assistant', T('hi'), { msg: { recipient: 'browser' } }))).toMatchObject({ type: 'tool_call', recipient: 'browser' });
  });
  it('image pointer scheme allowlist (repair 2)', () => {
    const id = (ptr) => one(M('a', 'r', 'assistant', { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: ptr }] })).parts[0].id;
    expect(id('file-service://file-ok1')).toBe('file-ok1');
    expect(id('sediment://file_ok2')).toBe('file_ok2');
    for (const bad of ['SECRET-POINTER', 'file-service://a/b', 'ftp://host/file-x', '//host/file-x', 'host.example/file-x', 'https://evil.example/f', '/etc/passwd', 'file-service://']) expect(id(bad)).toBeNull();
    const att = (v) => one(M('a', 'r', 'user', T('x'), { meta: { attachments: [{ id: v }] } })).parts[1].id;
    expect([att('file-abc'), att('sediment://f1'), att('ftp://h/f'), att('//h/f')]).toEqual(['file-abc', 'f1', null, null]);
  });
  it('mimeType and attachment name sanitizing (repair 3)', () => {
    const m = one(M('a', 'r', 'user', T('x'), { meta: { attachments: [
      { name: `  a\nb\u0007c\u007Fd\u0085e${'z'.repeat(300)}`, mime_type: 'text/csv' },
      { name: '\n\t ', mime_type: 'bad mime' },
      { name: 'ok', mime_type: 'a/b\nc' },
    ] } }));
    expect(m.parts[1].name).toBe(`abcde${'z'.repeat(250)}`);
    expect(m.parts[1].name).toHaveLength(255);
    expect(m.parts[1].mimeType).toBe('text/csv');
    expect(m.parts[2]).toMatchObject({ name: null, mimeType: null });
    expect(m.parts[3].mimeType).toBeNull();
    const img = one(M('a', 'r', 'assistant', { content_type: 'multimodal_text', parts: [{ content_type: 'image_asset_pointer', asset_pointer: 'sediment://i1', metadata: { mime_type: 'javascript:alert(1)' } }] }));
    expect(img.parts[0].mimeType).toBeNull();
  });
  it('unknown tool content type is name-only; planted text never leaks (repair 4)', () => {
    const c = fromPayload(P('a', [M('a', 'r', 'tool', { content_type: 'sonic_webpage', text: 'PLANTED-SECRET-TEXT', url: 'https://evil.example/p' }, { name: 'web' })]), OPTS);
    expect(c.messages[0].parts).toEqual([{ type: 'unsupported', contentType: 'sonic_webpage' }]);
    expect(JSON.stringify(c)).not.toContain('PLANTED');
    const known = one(M('a', 'r', 'tool', { content_type: 'tether_browsing_display', text: 'page text' }, { name: 'web' }));
    expect(known.parts).toEqual([{ type: 'text', text: 'page text' }]);
  });
  it('hidden fails closed (repair 5)', () => {
    for (const v of [true, 1, 'true', 'yes']) expect(one(M('a', 'r', 'assistant', T('h'), { meta: { is_visually_hidden_from_conversation: v } })).hidden).toBe(true);
    for (const v of [false, 0, '', null, undefined]) expect(one(M('a', 'r', 'assistant', T('h'), { meta: { is_visually_hidden_from_conversation: v } })).hidden).toBe(false);
  });
  it('prototype-name ids are rejected, not walked (repair 6a)', () => {
    for (const bad of ['__proto__', 'constructor']) {
      expect(() => fromPayload(P(bad, [M('a', 'r', 'user', T('x'))]), OPTS)).toThrow(expect.objectContaining({ code: 'bad-payload' }));
      expect(() => fromPayload(P('a', [M('a', bad, 'user', T('x'))]), OPTS)).toThrow(expect.objectContaining({ code: 'bad-payload' }));
    }
  });
  it('non-string current_node or parent gives bad-payload, never a TypeError', () => {
    const bad = [{ toString: null }, [], ['a'], 5, true];
    for (const v of bad) {
      expect(() => fromPayload(P(v, [M('a', 'r', 'user', T('x'))]), OPTS)).toThrow(expect.objectContaining({ code: 'bad-payload' }));
      expect(() => fromPayload(P('a', [M('a', v, 'user', T('x'))]), OPTS)).toThrow(expect.objectContaining({ code: 'bad-payload' }));
    }
  });
  it('extreme finite timestamps never throw (repair 6f)', () => {
    for (const v of [1e20, 1e300, Number.MAX_VALUE, 8.64e15, 253402300800]) {
      const r = isoFromEpoch(v);
      expect(r === null || !Number.isNaN(Date.parse(r))).toBe(true);
    }
    expect(one(M('a', 'r', 'user', T('x'), { msg: { create_time: 1e20 } })).createdAt).toBeNull();
  });
});

describe('stripMarkers code forms', () => {
  const e = '\uE200cite\uE202turn0search0\uE201';
  it('keeps ~~~ fences, multi-backtick spans and long fences intact', () => {
    const tilde = '~~~js\nconst x = "【1†src】";\n~~~';
    const span = '``a` 【1†src】``';
    const long = `\`\`\`\`md\n\`\`\`\n【1†src】${e}\n\`\`\`\n\`\`\`\`\n`;
    const unclosed = `~~~\n【1†src】`;
    for (const code of [tilde, span, long, unclosed]) expect(stripMarkers(`a 【2†x】 ${code.includes('\n') ? '\n' : ''}${code}`)).toBe(`a  ${code.includes('\n') ? '\n' : ''}${code}`);
    expect(stripMarkers(`${tilde}\nafter 【1†src】${e}.`)).toBe(`${tilde}\nafter .`);
    expect(stripMarkers('lone ` tick 【1†src】')).toBe('lone ` tick ');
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
    expect(c.diagnostics).toEqual({ path: 'backend', backend: 'ok', unsupported: 0, dom: null });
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
