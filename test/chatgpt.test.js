import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chatgpt } from '../src/providers/chatgpt.js';
import { findBulkProvider, findProvider } from '../src/core/registry.js';
import { htmlToMarkdown } from '../src/core/html-to-markdown.js';
import { serialize, makeFilename, sanitizeContent } from '../src/core/formatters.js';

const load = (name) => {
  document.documentElement.innerHTML = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', name), 'utf8');
  return document;
};
const LOCAL = new Date(2026, 11, 9, 23, 30).toISOString();
const URL_OK = 'https://chatgpt.com/c/abc-123';
const extract = () => chatgpt.extract(load('chatgpt-conversation.html'), { href: URL_OK });

describe('DOM fallback model shape', () => {
  it('is source dom with reduced fidelity fields', () => {
    const c = extract();
    expect(c).toMatchObject({ schemaVersion: 1, provider: 'chatgpt', source: 'dom', id: expect.any(String), model: null, models: [], createdAt: null, updatedAt: null });
    expect(c.messages[0]).toEqual({
      index: 0, id: null, role: 'user', type: 'message', author: { role: 'user', name: null }, recipient: null, channel: null,
      hidden: false, createdAt: null, model: null, parts: [{ type: 'text', text: c.messages[0].content }], content: c.messages[0].content,
    });
  });
});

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
    const md = serialize(extract(), 'markdown').text;
    expect(md.startsWith('---\nschema: "ai-chat-exporter/conversation"')).toBe(true);
    expect(md).toContain('\n# `Sorting in Python`\n');
    expect(md.indexOf('## User')).toBeLessThan(md.indexOf('## Assistant'));
    expect(md).toContain('```python');
    expect(md.endsWith('\n')).toBe(true);
  });
  it('json output keeps schemaVersion, title and message role/content', () => {
    const c = extract();
    const j = JSON.parse(serialize(c, 'json').text);
    expect(j.schemaVersion).toBe(1);
    expect(j.title).toBe(c.title);
    expect(j.messages.map((m) => [m.role, m.content])).toEqual(c.messages.map((m) => [m.role, m.content]));
  });
  it('filename sanitized with date', () => {
    const name = makeFilename({ title: 'a/b: c? "x"', exportedAt: LOCAL }, 'md');
    expect(name).toBe('ab-c-x-2026-12-09.md');
    expect(makeFilename({ title: 'Café 日本語: a/b\\c', exportedAt: LOCAL }, 'md')).toBe('Café-日本語-abc-2026-12-09.md');
    expect(makeFilename({ title: '///', exportedAt: LOCAL }, 'json')).toBe('conversation-2026-12-09.json');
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

const md = (html) => {
  const d = document.createElement('div');
  d.innerHTML = html;
  return htmlToMarkdown(d);
};

describe('converter fidelity', () => {
  it('round-trips preformatted code exactly', () => {
    const out = md('<pre><code>alpha  \n\n\nbeta\n</code></pre>');
    expect(out).toBe('```\nalpha  \n\n\nbeta\n```');
  });
  it('lengthens fence when code contains backticks', () => {
    expect(md('<pre><code>```x```</code></pre>')).toBe('````\n```x```\n````');
  });
  const tex = (t) => `<span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>x</mi><mo>+</mo><mn>1</mn></mrow><annotation encoding="application/x-tex">${t}</annotation></semantics></math></span><span class="katex-html" aria-hidden="true"><span>x</span><span>+</span><span>1</span></span></span>`;
  it('renders inline KaTeX once', () => {
    expect(md(`<p>Value ${tex('x+1')} here</p>`)).toBe('Value $x+1$ here');
  });
  it('renders display KaTeX on its own lines', () => {
    expect(md(`<p>A</p><p><span class="katex-display">${tex('x+1')}</span></p><p>B</p>`)).toBe('A\n\n$$\nx+1\n$$\n\nB');
  });
  it('inline code with boundary backticks / internal runs', () => {
    expect(md('<p><code>`a</code></p>')).toBe('`` `a ``');
    expect(md('<p><code>a``b</code></p>')).toBe('```a``b```');
  });
  it('moves whitespace outside inline delimiters', () => {
    expect(md('<p><strong>bar </strong>baz</p>')).toBe('**bar** baz');
    expect(md('<p><a href="https://e.com">a </a>b</p>')).toBe('[a](https://e.com) b');
  });
  it('escapes Markdown metacharacters in text, not code', () => {
    expect(md('<p>*literal* [name] and &lt;tag&gt;</p>')).toBe('\\*literal\\* \\[name\\] and \\<tag\\>');
    expect(md('<p>1. x</p>')).toBe('1\\. x');
    expect(md('<p># not heading</p>')).toBe('\\# not heading');
    expect(md('<p>use <code>*a*</code></p>')).toBe('use `*a*`');
  });
  it('sanitizes link URLs and drops unsafe schemes', () => {
    expect(md('<a href="https://e.com/a b(c)">t</a>')).toBe('[t](https://e.com/a%20b%28c%29)');
    expect(md('<a href="javascript:alert(1)">t</a>')).toBe('t');
  });
  it('indents code inside list items', () => {
    expect(md('<ul><li>x<pre><code>a\n\nb</code></pre></li></ul>')).toBe('- x\n  ```\n  a\n\n  b\n  ```');
  });
});

describe('round-3 fixes', () => {
  const cell = (inner) => md(`<table><tr><th>h</th></tr><tr><td>${inner}</td></tr></table>`).split('\n')[2];
  it('escapes pipes in code and math inside table cells', () => {
    expect(cell('<code>a|b</code>')).toBe('| `a\\|b` |');
    expect(cell('<span class="katex"><annotation encoding="application/x-tex">|x|</annotation></span>')).toBe('| $\\|x\\|$ |');
    expect(cell('a|b')).toBe('| a\\|b |');
  });
  it('escapes entity-like ampersands and tildes', () => {
    expect(md('<p>&amp;copy; and ~~literal~~ and R&amp;D</p>')).toBe('\\&copy; and \\~\\~literal\\~\\~ and R&D');
  });
  it('pads inline code that starts and ends with a space', () => {
    expect(md('<p><code> x </code></p>')).toBe('`  x  `');
  });
  it('page text cannot collide with stash placeholders', () => {
    expect(md('<p>a\uE0000\uE001b <code>X</code></p>')).toBe('a0b `X`');
  });
  it('keeps combining marks in filenames', () => {
    expect(makeFilename({ title: 'हिन्दी', exportedAt: LOCAL }, 'md')).toBe('हिन्दी-2026-12-09.md');
  });
  it('encodes image URLs like link URLs', () => {
    expect(md('<img src="https://e.com/a b(1).png" alt="x">')).toBe('![x](https://e.com/a%20b%281%29.png)');
  });
  it('does not escape intraword underscores', () => {
    expect(md('<p>snake_case and _lead trail_</p>')).toBe('snake_case and \\_lead trail\\_');
  });
});

describe('extraction extras', () => {
  it('exports all .markdown blocks of an assistant turn in order', () => {
    expect(extract().messages[3].content).toBe("You're welcome.\n\nSecond block.");
  });
  it('ignores attachment chips and UI buttons in user text', () => {
    const t = extract().messages[0].content;
    expect(t).not.toContain('report.pdf');
    expect(t).not.toContain('Edit message');
  });
  it('user text is verbatim (not escaped)', () => {
    document.documentElement.innerHTML = '<body><div data-message-author-role="user"><div class="whitespace-pre-wrap">*x* # [y]\n```js\n</div></div></body>';
    const c = chatgpt.extract(document, { href: URL_OK });
    expect(c.messages[0].content).toBe('*x* # [y]\n```js');
  });
});

describe('transcript structure robustness', () => {
  const conv = (a) => ({ provider: 'p', title: 't', url: 'u', exportedAt: LOCAL, messages: a.map((content, index) => ({ index, role: index % 2 ? 'assistant' : 'user', content })) });
  // Count role headings outside fenced code.
  const headings = (md) => { let open = null, n = 0; for (const l of md.split('\n')) { const f = /^ {0,3}(`{3,}|~{3,})/.exec(l); if (open) { if (f && f[1][0] === open[0] && f[1].length >= open.length && /^ {0,3}[`~]+\s*$/.test(l)) open = null; } else if (f) open = f[1]; else if (/^## (User|Assistant)$/.test(l)) n++; } return n; };
  it('closes unterminated fences so boundaries survive', () => {
    expect(headings(serialize(conv(['```js\ncode', 'ok', '~~~~\nx']), 'markdown').text)).toBe(3);
  });
  it('neutralizes fake role headings outside fences, leaves fenced ones', () => {
    const out = serialize(conv(['## Assistant\nfake', '```\n## User\n```']), 'markdown').text;
    expect(headings(out)).toBe(2);
    expect(out).toContain('\\## Assistant');
    expect(sanitizeContent('```\n## User\n```')).toBe('```\n## User\n```');
  });
});

describe('chatgpt live-structure hardening (project conversation)', () => {
  const PURL = 'https://chatgpt.com/g/g-p-0001-demo/c/6789-abc';
  const run = () => chatgpt.extract(load('chatgpt-project-live.html'), { href: PURL });
  it('matches project-scoped URLs, rejects non-conversation pages', () => {
    for (const u of [PURL, 'https://chatgpt.com/project/p-1/c/abc', 'https://chatgpt.com/c/abc-123', 'https://chatgpt.com/g/g-abc-name/c/id', 'https://chatgpt.com/project/x/c/id/']) expect(findProvider(u)).toBe(chatgpt);
    for (const u of ['https://chatgpt.com/', 'https://chatgpt.com/g/g-p-0001-demo/project', 'https://chatgpt.com/c/', 'https://example.com/c/abc', 'https://chatgpt.com/settings/c/x', 'https://chatgpt.com/gpts/c/x', 'https://chatgpt.com/share/c/x', 'https://chatgpt.com/foo/bar/c/x/y/z', 'https://chatgpt.com/a/b/c/c/x']) expect(findProvider(u)).toBeNull();
  });
  it('extracts turns without role attrs or .markdown', () => {
    const c = run();
    expect(c.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(c.diagnostics.counts).toMatchObject({ dataTurn: 2, roleAttrs: 0, merged: 2 });
    expect(c.messages[0].content).toBe('Give me a launch plan.\nKeep it short.');
    const t = c.messages[1].content;
    expect(t).toContain('## Launch plan');
    expect(t).toContain('- Write docs\n- Ship build\n- Announce');
    expect(t).toContain('1. Freeze scope\n2. Tag release');
    for (const junk of ['ChatGPT said', 'You said', 'Good response', 'Share', 'Copy', 'draft', 'Inject']) {
      expect(c.messages.map((m) => m.content).join('\n')).not.toContain(junk);
    }
  });
  it('exercises turnArticles and srHeadings paths with per-strategy counts', () => {
    document.body.innerHTML = '<div><article><h5 class="sr-only">You said:</h5><div>Hi there</div></article><article><h6 class="sr-only">ChatGPT said:</h6><p>Hello!</p></article></div>';
    let c = chatgpt.extract(document, { href: PURL });
    expect(c.diagnostics.counts).toEqual({ roleAttrs: 0, dataTurn: 0, turnArticles: 0, srHeadings: 2, merged: 2 });
    expect(c.messages.map((m) => [m.role, m.content])).toEqual([['user', 'Hi there'], ['assistant', 'Hello!']]);
    document.body.innerHTML = '<article data-testid="conversation-turn-1"><h5 class="sr-only">You said:</h5><p>Q</p></article><article data-testid="conversation-turn-2"><h6 class="sr-only">ChatGPT said:</h6><p>A</p></article>';
    c = chatgpt.extract(document, { href: PURL });
    expect(c.diagnostics.counts).toMatchObject({ turnArticles: 2, srHeadings: 2, merged: 2 });
    expect(c.messages.map((m) => m.content)).toEqual(['Q', 'A']);
  });
  it('reports counts without text when nothing is found', () => {
    document.body.innerHTML = '<main><p>secret words</p></main>';
    const c = chatgpt.extract(document, { href: PURL });
    expect(c.messages).toEqual([]);
    expect(c.diagnostics.counts).toEqual({ roleAttrs: 0, dataTurn: 0, turnArticles: 0, srHeadings: 0, merged: 0 });
    expect(JSON.stringify(c.diagnostics)).not.toContain('secret');
  });
});

describe('dom probe', () => {
  it('prints structure but no message text', async () => {
    const doc = load('chatgpt-project-live.html');
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'dom-probe.js'), 'utf8');
    let out = '';
    new Function('document', 'location', 'console', src)(doc, { pathname: '/g/g-p-0001-demo/c/6789-abc' }, { log: (t) => { out = t; } });
    expect(out).toContain('ai-chat-exporter dom-probe v2'); // data-turn occurs <3 times in this fixture, so its name is (correctly) withheld
    expect(out).toContain('path: /g/:seg/c/:seg');
    for (const s of ['launch plan', 'Launch plan', 'Write docs', 'Ship build', 'Freeze scope', 'keep it short', 'Keep it short', 'You said', 'ChatGPT said', 'draft', 'Announce', 'Good response']) {
      expect(out).not.toContain(s);
    }
  });
});

describe('review repairs', () => {
  const U = 'https://chatgpt.com/c/x';
  const run = (html) => { document.body.innerHTML = html; return chatgpt.extract(document, { href: U }); };
  it('merges strategies instead of first-wins (no partial transcripts)', () => {
    const c = run('<article data-turn="user"><div data-message-author-role="user">Question</div></article><article data-turn="assistant"><p>Answer</p></article>');
    expect(c.messages.map((m) => [m.role, m.content])).toEqual([['user', 'Question'], ['assistant', 'Answer']]);
    expect(c.diagnostics.counts).toMatchObject({ roleAttrs: 1, dataTurn: 2, merged: 2 });
  });
  it('does not double-count nested role attributes', () => {
    const c = run('<div data-message-author-role="assistant"><div data-message-author-role="assistant"><p>Answer</p></div></div>');
    expect(c.messages).toHaveLength(1);
  });
  it('assistant body: only .markdown blocks when present', () => {
    const c = run('<div data-message-author-role="assistant"><div>Thinking for 10 seconds</div><div class="markdown"><p>Actual answer</p></div><div class="markdown"><p>More</p></div><div>Sources</div></div>');
    expect(c.messages[0].content).toBe('Actual answer\n\nMore');
  });
  it('keeps contenteditable code (CodeMirror)', () => {
    const c = run('<div data-message-author-role="assistant"><pre><div class="cm-editor"><div class="cm-content" contenteditable="true">print(1)</div></div></pre></div>');
    expect(c.messages[0].content).toBe('```\nprint(1)\n```');
  });
  it('keeps katex hidden/sr-only TeX and not-sr-only content; strips only said-headings', () => {
    const c = run('<div data-message-author-role="assistant"><p>E: <span class="katex"><span class="sr-only" hidden><annotation encoding="application/x-tex">x^2</annotation></span><span>x2</span></span></p><p class="sm:not-sr-only not-sr-only">Visible</p><span class="sr-only">ChatGPT said:</span></div>');
    expect(c.messages[0].content).toContain('$x^2$');
    expect(c.messages[0].content).toContain('Visible');
    expect(c.messages[0].content).not.toContain('said');
  });
  it('task-list checkboxes', () => {
    const c = run('<div data-message-author-role="assistant"><ul><li><input type="checkbox" checked> done</li><li><input type="checkbox"> todo</li></ul></div>');
    expect(c.messages[0].content).toBe('- [x] done\n- [ ] todo');
  });
});

describe('dom probe privacy', () => {
  it('prints no page-supplied strings', () => {
    const uuid = '123e4567-e89b-12d3-a456-426614174000';
    document.documentElement.innerHTML = `<body><main><div class="Acme-Corp-Roadmap-2026 jane.doe@acme.com language-acmeproject markdown flex"><article data-turn="user" data-foo-janedoe="x" aria-label="Acme budget" title="Secret" data-testid="file-chip-Budget_Acme.xlsx"><img alt="Jane Doe" src="https://acme.example/p.png"><a href="https://acme.example/private">x</a><acme-widget>t</acme-widget></article><article data-turn="assistant" data-testid="conversation-turn-2"><pre class="language-acmeproject">c</pre></article></div></main></body>`;
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'dom-probe.js'), 'utf8');
    for (const path of [`/g/g-AbCdEf123-my-private-gpt/c/${uuid}`, `/g/g-p-abc-acme-secret/c/${uuid}`]) {
      let out = '';
      new Function('document', 'location', 'console', src)(document, { pathname: path }, { log: (t) => { out = t; } });
      expect(out).toContain('path: /g/:seg/c/:seg');
      for (const bad of ['acme', 'jane', 'budget', 'private', 'secret', 'abcdef123', uuid, 'xlsx', 'widget']) expect(out.toLowerCase()).not.toContain(bad);
    }
  });
});

describe('final repairs', () => {
  const U = 'https://chatgpt.com/c/x';
  const run = (html) => { document.body.innerHTML = html; return chatgpt.extract(document, { href: U }); };
  const pairs = (c) => c.messages.map((m) => [m.role, m.content]);
  it('wrapper article does not swallow turns (with and without role attrs)', () => {
    expect(pairs(run('<article><section data-turn="user"><div data-message-author-role="user">Question</div></section><section data-turn="assistant"><p>Answer</p></section></article>')))
      .toEqual([['user', 'Question'], ['assistant', 'Answer']]);
    expect(pairs(run('<article><section data-turn="user">Question</section><section data-turn="assistant"><p>Answer</p></section></article>')))
      .toEqual([['user', 'Question'], ['assistant', 'Answer']]);
  });
  it('several role elements in one article stay separate', () => {
    expect(pairs(run('<article><div data-message-author-role="user">Q1</div><div data-message-author-role="assistant">A1</div><div data-message-author-role="user">Q2</div></article>')))
      .toEqual([['user', 'Q1'], ['assistant', 'A1'], ['user', 'Q2']]);
  });
  it('wrapper with sr-only headings does not swallow turns', () => {
    expect(pairs(run('<article><div><h5 class="sr-only">You said:</h5><p>Q</p></div><div><h6 class="sr-only">ChatGPT said:</h6><p>A</p></div></article>')))
      .toEqual([['user', 'Q'], ['assistant', 'A']]);
  });
  it('keeps edit-mode user turn (form/textarea) but strips composer form', () => {
    const c = run('<article data-turn="user"><h5 class="sr-only">You said:</h5><form><textarea>My edited question</textarea><button>Save</button></form></article><article data-turn="assistant">Answer</article><form data-testid="composer"><textarea>draft</textarea></form>');
    expect(pairs(c)).toEqual([['user', 'My edited question'], ['assistant', 'Answer']]);
  });
  it('excludes nested other-role (tool) output from a turn', () => {
    const c = run('<div data-message-author-role="assistant"><p>Answer</p><div data-message-author-role="tool">tool output</div></div>');
    expect(pairs(c)).toEqual([['assistant', 'Answer']]);
  });
});


describe('findBulkProvider', () => {
  it.each([
    ['https://chatgpt.com/', true], ['https://chatgpt.com', true], ['https://chatgpt.com/c/abc-1', true],
    ['https://chatgpt.com/g/x/c/abc-1', true], ['https://chatgpt.com/settings?x=1#y', true], ['https://chat.openai.com/', true],
    ['https://www.chatgpt.com/', false], ['https://evil.com/c/abc', false], ['https://chatgpt.com.evil.com/', false],
    ['http://chatgpt.com/', false], ['not a url', false],
    ['https://chatgpt.com:8443/', false], ['https://chatgpt.com:443/', true], ['https://x@chatgpt.com/', true],
    ['https://chatgpt.com@evil.com/', false], ['https://chatgpt.com./', false],
    ['about:blank', false], ['data:text/html,x', false], ['blob:https://chatgpt.com/uuid', false],
  ])('%s -> %s', (url, ok) => {
    expect(findBulkProvider(url)?.id ?? null).toBe(ok ? 'chatgpt' : null);
  });
  it('skips providers without bulk and does not change findProvider', () => {
    expect(findBulkProvider('https://chatgpt.com/', [{ id: 'x', matches: () => true }])).toBeNull();
    expect(findProvider('https://chatgpt.com/')).toBeNull();
    expect(findProvider('https://chatgpt.com/c/abc-1')?.id).toBe('chatgpt');
  });
});
