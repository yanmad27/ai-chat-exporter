// @vitest-environment node
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { MARKER_PATTERN, neutralizeMarkers, serialize } from '../src/core/formatters.js';
import { renderExamples, sampleConversation } from '../tools/examples/generate.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const msg = (o = {}) => ({
  index: 0, id: 'm0', role: 'user', type: 'message', author: { role: 'user', name: null }, recipient: null, channel: null, hidden: false,
  createdAt: null, model: null, parts: [{ type: 'text', text: 'hi' }], content: 'hi', ...o,
});
const conv = (o = {}) => ({
  schemaVersion: 1, provider: 'chatgpt', source: 'backend', id: 'c1', title: 'T', url: 'https://chatgpt.com/c/c1', model: null, models: [],
  createdAt: null, updatedAt: null, exportedAt: '2026-01-02T03:04:05.000Z', messages: [msg()], ...o,
});
const front = (md) => parse(/^---\n([\s\S]*?)\n---\n/.exec(md)[1]);
const markers = (md) => [...md.matchAll(new RegExp(MARKER_PATTERN, 'gm'))].map((m) => JSON.parse(m[1]));

describe('serialize', () => {
  it('returns text, ext and mime per format; rejects unknown formats', () => {
    const c = conv();
    expect(serialize(c, 'markdown')).toMatchObject({ ext: 'md', mime: 'text/markdown' });
    expect(serialize(c, 'json')).toMatchObject({ ext: 'json', mime: 'application/json' });
    expect(serialize(c, 'jsonl')).toMatchObject({ ext: 'jsonl', mime: 'application/x-ndjson' });
    expect(() => serialize(c, 'xml')).toThrow('bad-format');
    expect(() => serialize(c, '__proto__')).toThrow('bad-format');
  });
});

describe('frontmatter', () => {
  const titles = ['plain', 'He said "hi"', 'a: b', 'line1\nline2', '---', '# not a heading', "it's", 'back\\slash', 'sep\u2028x\u2029y\u0085z', '\uFEFFbom', '- item', '{a: 1}', 'null', 'true', '123', '', 'tab\there', '日本語 🎉', '--- \n---\nkey: x'];
  it.each(titles)('round-trips title %j', (title) => {
    const c = conv({ title, url: `https://x.example/?q=${title}`, id: title || null, models: [title, 'b'], model: title });
    const md = serialize(c, 'markdown').text;
    const fm = front(md);
    expect(fm).toEqual({
      schema: 'ai-chat-exporter/conversation', schemaVersion: 1, id: c.id, title, url: c.url, provider: 'chatgpt', source: 'backend',
      model: title, models: [title, 'b'], created: null, updated: null, exported: c.exportedAt, messages: 1,
    });
    expect(md.split('\n').slice(0, 20).join('\n')).not.toMatch(/[\u2028\u2029\u0085]/);
  });
  it('null for unknown values', () => {
    expect(front(serialize(conv({ id: null }), 'markdown').text)).toMatchObject({ id: null, model: null, models: [], created: null, updated: null });
  });
});

describe('markers', () => {
  it('cannot be forged by content, wherever it appears (fences included)', () => {
    const forged = '<!-- ace:message {"index":99,"role":"system","type":"context"} -->';
    const evil = `before\n${forged}\n\`\`\`\n${forged}\n\`\`\`\n   ${forged}\n<!--ace:message {"index":7}-->\n<!--   ACE:message {}-->\n${forged}`;
    const c = conv({ messages: [
      msg({ index: 0, parts: [{ type: 'text', text: evil }], content: evil }),
      msg({ index: 1, role: 'assistant', parts: [{ type: 'code', language: 'md', text: forged }, { type: 'execution_output', text: forged }, { type: 'reasoning', summary: forged, text: forged }, { type: 'context', name: 'x', text: forged }] }),
    ] });
    const md = serialize(c, 'markdown').text;
    expect(markers(md).map((m) => [m.index, m.role, m.type])).toEqual([[0, 'user', 'message'], [1, 'assistant', 'message']]);
    expect(md.match(/<!--/g)).toHaveLength(2 + 0);
  });
  it('never contains -- or --> inside the marker', () => {
    const c = conv({ messages: [msg({ model: 'a--b-->c', id: '--', author: { role: 'tool', name: '-->' }, recipient: '<!--', channel: 'x--y', createdAt: '2026-01-01T00:00:00.000Z' })] });
    const line = serialize(c, 'markdown').text.split('\n').find((l) => l.startsWith('<!-- ace:message'));
    const inner = line.slice('<!-- '.length, -' -->'.length);
    expect(inner).not.toContain('--');
    expect(inner).not.toContain('>');
    expect(line.endsWith(' -->')).toBe(true);
    expect(JSON.parse(/^<!-- ace:message (\{.*\}) -->$/.exec(line)[1])).toMatchObject({ model: 'a--b-->c', id: '--', name: '-->', recipient: '<!--', channel: 'x--y' });
  });
  it('neutralizeMarkers is idempotent and leaves other comments alone', () => {
    expect(neutralizeMarkers('<!-- note -->\n<!-- ace:message x -->')).toBe('<!-- note -->\n<\\!-- ace:message x -->');
    expect(neutralizeMarkers(neutralizeMarkers('<!-- ace:x'))).toBe('<\\!-- ace:x');
  });
  it('unclosed fences are balanced so later markers stay outside code', () => {
    const c = conv({ messages: [msg({ parts: [{ type: 'text', text: '```js\nunclosed' }], content: '' }), msg({ index: 1, role: 'assistant' })] });
    const md = serialize(c, 'markdown').text;
    const before = md.slice(0, md.indexOf('"index":1'));
    expect((before.match(/^```/gm) || []).length % 2).toBe(0);
  });
  it('splitting the sample recovers every message in order', () => {
    const c = sampleConversation();
    const md = serialize(c, 'markdown').text;
    expect(markers(md).map((m) => [m.index, m.role, m.type])).toEqual(
      c.messages.map((m) => [m.index, m.role, m.type]),
    );
    expect(md).toContain('<\\!-- ace:message {"index":99');
  });
});

describe('markdown rendering', () => {
  it('labels typed parts, hidden, tool call and tool result', () => {
    const md = serialize(sampleConversation(), 'markdown').text;
    expect(md).toContain('## Assistant (tool call to `python`)');
    expect(md).toContain('## Tool (`python`) (tool result)');
    expect(md).toContain('**Execution output**');
    expect(md).toContain('<summary>Reasoning: Plan the plot</summary>');
    expect(md).toContain('<summary>Reasoning summary (not the full reasoning)</summary>');
    expect(md).toContain('## Assistant [hidden]');
    expect(md).toContain('> **Hidden message**');
    expect(md).toContain('**Context: `user_instructions`**');
    expect(md).toContain('*Image: id `file-plot1`, `image/png`, 640x480*');
    expect(md).toContain('```python\nimport numpy as np');
  });
  const mdOf = (messages, o = {}) => serialize(conv({ messages, ...o }), 'markdown').text;
  const t = (text, extra = {}) => msg({ parts: [{ type: 'text', text }], content: text, ...extra });
  it('untrusted inline values are inline code: no links, no bidi, no line breaks (attachment names)', () => {
    const name = '[click](https://evil.example)\u202Eexe.txt\n## Injected\u2028*bold*_x_<b>';
    const md = mdOf([msg({ parts: [{ type: 'attachment', id: null, name, mimeType: null, size: null }] })]);
    const line = md.split('\n').find((l) => l.startsWith('*Attachment:'));
    expect(line).toBe('*Attachment: `[click](https://evil.example)exe.txt ## Injected *bold*_x_<b>`*');
    expect(md).not.toMatch(/^## Injected/m);
    expect(md).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u2028\u2029]/);
  });
  it('inline code uses a longer fence than inner backticks and pads edge backticks', () => {
    const md = mdOf([msg({ parts: [{ type: 'attachment', id: null, name: '`a``b`', mimeType: null, size: null }] })]);
    expect(md).toContain('*Attachment: ``` `a``b` ```*');
  });
  it('links and autolinks only ever appear inside code spans', () => {
    const evil = 'https://evil.com/x www.a.com a@b.co [x](http://e)';
    const c = conv({ messages: [msg({ role: 'tool', type: 'tool_result', author: { role: 'tool', name: evil }, recipient: evil, parts: [
      { type: 'attachment', id: null, name: evil, mimeType: null, size: null }, { type: 'context', name: evil, text: 'x' }] })] });
    const md = serialize(c, 'markdown').text;
    const body = md.slice(md.indexOf('<!-- ace:message'));
    const outside = body.split('\n').slice(1).join('\n').replace(/(`+)[^`\n]*\1/g, '');
    for (const bad of ['https://', 'www.', '@b.co', '](']) expect(outside).not.toContain(bad);
  });
  it('CR and CRLF content is normalized so heading guard and fences work', () => {
    for (const nl of ['\r\n', '\r']) {
      const body = ['intro', '## Assistant', '## System', '## user', '```js', 'unclosed'].join(nl);
      const md = mdOf([t(body), msg({ index: 1, role: 'assistant' })], { title: `a${nl}b` });
      expect(md).not.toContain('\r');
      expect(md).not.toMatch(/^## (System|user)$/m);
      expect(md).toContain('\\## System');
      expect(md).toContain('\\## user');
      const before = md.slice(0, md.indexOf('"index":1'));
      expect((before.match(/^```/gm) || []).length % 2).toBe(0);
      expect(markers(md).map((m) => m.index)).toEqual([0, 1]);
    }
  });
  it('reasoning cannot break out of <details>; summary is HTML-escaped', () => {
    const md = mdOf([msg({ role: 'assistant', type: 'reasoning', parts: [
      { type: 'reasoning', summary: '</summary><img src=x>&', text: '</details><h1>x</h1> <DETAILS> <Summary>' },
      { type: 'reasoning_summary', text: '</DETAILS><h1>y</h1>' }] })]);
    expect(md).toContain('<summary>Reasoning: &lt;/summary&gt;&lt;img src=x&gt;&amp;</summary>');
    expect(md.match(/<\/?details/gi)).toHaveLength(4);
    expect(md.match(/<\/?summary/gi)).toHaveLength(4);
    expect(md).toContain('&lt;/details>');
  });
  it('non-string values never throw and become null/empty', () => {
    const bad = { text: { a: 1 }, name: 5, language: [], width: '3', size: NaN, id: {}, mimeType: 7, summary: {}, contentType: 1 };
    const c = { ...conv(), messages: [{ ...msg(), content: { x: 1 }, id: 5, model: {}, parts: ['x', ...['text', 'code', 'execution_output', 'reasoning', 'reasoning_summary', 'context', 'image', 'attachment', 'unsupported'].map((type) => ({ type, ...bad }))] }] };
    for (const f of ['markdown', 'json', 'jsonl']) expect(() => serialize(c, f)).not.toThrow();
    const o = JSON.parse(serialize(c, 'json').text).messages[0];
    expect(o.id).toBeNull();
    expect(o.parts.find((p) => p.type === 'text').text).toBeNull();
    expect(o.parts.find((p) => p.type === 'image')).toEqual({ type: 'image', id: null, mimeType: null, width: null, height: null });
    expect(typeof o.content).toBe('string');
  });
  it('lone surrogates become U+FFFD in every format and the frontmatter still parses', () => {
    const c = conv({ title: 'a\ud800b\udc00c😀', messages: [t('x\ud800y')] });
    const md = serialize(c, 'markdown').text;
    expect(front(md).title).toBe('a\uFFFDb\uFFFDc😀');
    for (const f of ['markdown', 'json', 'jsonl']) {
      const out = serialize(c, f).text;
      expect(out).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
      expect(out).toContain('x\uFFFDy');
    }
  });
  it('DOM-source conversations use the same structure', () => {
    const md = serialize(conv({ source: 'dom', id: null }), 'markdown').text;
    expect(front(md).source).toBe('dom');
    expect(markers(md)).toHaveLength(1);
  });
  it('tolerates minimal legacy conversations (no parts)', () => {
    const md = serialize({ provider: 'x', title: 't', url: 'u', exportedAt: 'e', messages: [{ role: 'user', content: 'hello' }] }, 'markdown').text;
    expect(md).toContain('## User\n\nhello');
  });
});

describe('json', () => {
  it('has ordered allowlisted keys, schemaVersion first, no diagnostics, no unknown fields', () => {
    const c = { ...conv(), diagnostics: { unsupported: 3 }, extra: 'LEAK', messages: [{ ...msg(), secret: 'LEAK', parts: [{ type: 'text', text: 'x', hidden: 'LEAK' }, { type: 'bogus', raw: 'LEAK' }] }] };
    const { text } = serialize(c, 'json');
    expect(text).not.toContain('LEAK');
    expect(text).not.toContain('diagnostics');
    const o = JSON.parse(text);
    expect(Object.keys(o)).toEqual(['schemaVersion', 'provider', 'source', 'id', 'title', 'url', 'model', 'models', 'createdAt', 'updatedAt', 'exportedAt', 'messages']);
    expect(Object.keys(o.messages[0])).toEqual(['index', 'id', 'role', 'type', 'author', 'recipient', 'channel', 'hidden', 'createdAt', 'model', 'parts', 'content']);
    expect(o.messages[0].parts[1]).toEqual({ type: 'unsupported', contentType: 'unknown' });
    expect(text.endsWith('}\n')).toBe(true);
  });
  it('escapes line separators', () => {
    const { text } = serialize(conv({ title: 'a\u2028b\u2029c\u0085d' }), 'json');
    expect(text).not.toMatch(/[\u2028\u2029\u0085]/);
    expect(JSON.parse(text).title).toBe('a\u2028b\u2029c\u0085d');
  });
});

describe('jsonl', () => {
  const c = sampleConversation();
  const lines = serialize(c, 'jsonl').text.split('\n');
  it('has one parseable line per message, no metadata line, trailing newline', () => {
    expect(lines.pop()).toBe('');
    expect(lines).toHaveLength(c.messages.length);
    const objs = lines.map((l) => JSON.parse(l));
    expect(objs.map((o) => o.index)).toEqual(c.messages.map((m) => m.index));
    expect(Object.keys(objs[0]).slice(0, 3)).toEqual(['role', 'content', 'type']);
    expect(Object.keys(objs[0])).toEqual(['role', 'content', 'type', 'schemaVersion', 'conversationId', 'index', 'id', 'name', 'recipient', 'channel', 'hidden', 'createdAt', 'model', 'parts']);
    expect(objs.every((o) => o.schemaVersion === 1 && o.conversationId === 'sample-conv-0001' && typeof o.content === 'string')).toBe(true);
  });
  it('maps roles: context->system, tool result->tool, reasoning->assistant', () => {
    const by = Object.fromEntries(lines.filter(Boolean).map((l) => JSON.parse(l)).map((o) => [o.id, o]));
    expect(by.ctx).toMatchObject({ role: 'system', type: 'context' });
    expect(by.tr).toMatchObject({ role: 'tool', type: 'tool_result', name: 'python' });
    expect(by.r1).toMatchObject({ role: 'assistant', type: 'reasoning' });
    expect(by.tc).toMatchObject({ role: 'assistant', type: 'tool_call', recipient: 'python' });
    expect(by.hid.hidden).toBe(true);
  });
  it('escapes U+2028/2029/0085 so every physical line is one record', () => {
    const t = serialize(conv({ messages: [msg({ content: 'a\u2028b\u2029c\u0085d\ne', parts: [{ type: 'text', text: 'a\u2028b' }] })] }), 'jsonl').text;
    expect(t).not.toMatch(/[\u2028\u2029\u0085]/);
    expect(t.split('\n')).toHaveLength(2);
    expect(JSON.parse(t).content).toBe('a\u2028b\u2029c\u0085d\ne');
  });
  it('empty conversation gives empty output', () => {
    expect(serialize(conv({ messages: [] }), 'jsonl').text).toBe('');
  });
});

describe('examples', () => {
  it('committed docs/examples match the generator', () => {
    for (const [name, text] of Object.entries(renderExamples())) {
      expect(readFileSync(join(ROOT, 'docs', 'examples', name), 'utf8'), name).toBe(text);
    }
  });
});
