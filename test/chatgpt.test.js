import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chatgpt } from '../src/providers/chatgpt.js';
import { findProvider } from '../src/core/registry.js';
import { toMarkdown, toJSON, makeFilename } from '../src/core/formatters.js';

const load = (name) => {
  document.documentElement.innerHTML = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', name), 'utf8');
  return document;
};
const URL_OK = 'https://chatgpt.com/c/abc-123';
const extract = () => chatgpt.extract(load('chatgpt-conversation.html'), { href: URL_OK });

describe('chatgpt extraction', () => {
  it('keeps order, roles, skips system, indexes sequentially', () => {
    const c = extract();
    expect(c.messages.map((m) => [m.index, m.role])).toEqual([[0, 'user'], [1, 'assistant'], [2, 'user'], [3, 'assistant']]);
    expect(c.title).toBe('Sorting in Python');
    expect(c.provider).toBe('chatgpt');
    expect(c.url).toBe(URL_OK);
  });
  it('preserves multi-line user message', () => {
    expect(extract().messages[0].content).toBe('How do I sort a list?\nPlease show two ways.');
  });
  it('converts assistant markdown: inline code, bold, link, heading', () => {
    const t = extract().messages[1].content;
    expect(t).toContain('Use `sorted()` or **list.sort()**. See [the docs](https://docs.python.org/3/howto/sorting.html).');
    expect(t).toContain('### Examples');
  });
  it('fences code with language and without', () => {
    const t = extract().messages[1].content;
    expect(t).toContain('```python\nnums = [3, 1, 2]\nprint(sorted(nums))\n```');
    expect(t).toContain('```\nplain text\nno language\n```');
  });
  it('renders nested and ordered lists', () => {
    const t = extract().messages[1].content;
    expect(t).toContain('- Stable sort\n- Supports *key*\n  - nested item');
    expect(t).toContain('1. First\n2. Second');
  });
  it('returns zero messages for a non-conversation page', () => {
    expect(chatgpt.extract(load('empty.html'), { href: 'https://chatgpt.com/' }).messages).toEqual([]);
  });
});

describe('formatters', () => {
  it('markdown output', () => {
    const md = toMarkdown(extract());
    expect(md.startsWith('# Sorting in Python\n')).toBe(true);
    expect(md.indexOf('## User')).toBeLessThan(md.indexOf('## Assistant'));
    expect(md).toContain('```python');
    expect(md.endsWith('\n')).toBe(true);
  });
  it('json output roundtrips', () => {
    const c = extract();
    expect(JSON.parse(toJSON(c))).toEqual(c);
  });
  it('filename sanitized with date', () => {
    const name = makeFilename({ title: 'a/b: c? "x"', exportedAt: '2026-12-09T10:00:00Z' }, 'md');
    expect(name).toBe('ab-c-x-2026-12-09.md');
    expect(makeFilename({ title: '///', exportedAt: '2026-12-09T10:00:00Z' }, 'json')).toBe('conversation-2026-12-09.json');
  });
});

describe('registry', () => {
  it.each([
    ['https://chatgpt.com/c/abc-123', true],
    ['https://chat.openai.com/c/abc-123', true],
    ['https://chatgpt.com/g/g-xyz/c/abc-123', true],
    ['https://chatgpt.com/', false],
    ['https://chatgpt.com/c/', false],
    ['https://example.com/c/abc', false],
    ['https://chatgpt.com.evil.com/c/abc', false],
    ['http://chatgpt.com/c/abc', false],
    ['not a url', false],
    ['chrome://extensions', false],
  ])('%s -> %s', (url, ok) => {
    expect(findProvider(url)?.id ?? null).toBe(ok ? 'chatgpt' : null);
  });
});
