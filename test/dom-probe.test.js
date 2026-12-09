import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'dom-probe.js'), 'utf8');
const UUID = '123e4567-e89b-12d3-a456-426614174000';
const probe = (doc = document, pathname = `/c/${UUID}`) => {
  let out = '';
  new Function('document', 'location', 'console', SRC)(doc, { pathname, href: 'https://chatgpt.com' + pathname }, { log: (t) => { out = t; } });
  return out;
};
const nest = (n, inner) => '<div class="w">'.repeat(n) + inner + '</div>'.repeat(n);
const turns = (n, wrap = (x) => x) => Array.from({ length: n }, (_, i) =>
  wrap(`<section data-x-turn="${i % 2 ? 'assistant' : 'user'}" data-x-id="id${i}" class="turn"><div class="body">${i % 2 ? '<p>Alpha answer text here for turn ' + i + ' with plenty of words to be non trivial.</p><pre><code>code ' + i + ' line</code></pre>' : 'Question number ' + i + ' asked in detail by someone'}</div></section>`)).join('');
const top = (out) => out.split('--- main #1:')[1].split('--- main #2:')[0].split('=== candidates OUTSIDE')[0];
const outside = (out) => out.split('=== candidates OUTSIDE')[1] || '';

describe('dom probe v2', () => {
  it('is a single classic script', () => {
    expect(SRC).not.toMatch(/^\s*(import|export)\s/m);
    expect(() => new vm.Script(SRC)).not.toThrow();
  });

  it('(a) finds a deep turn list with unknown markers', () => {
    document.documentElement.innerHTML = `<body><main><div></div><header>h</header>${nest(12, `<div class="list">${turns(6)}</div>`)}</main></body>`;
    const out = probe();
    expect(out.startsWith('ai-chat-exporter dom-probe v2')).toBe(true);
    const g = top(out);
    expect(g).toContain('textChildren=6 of children=6');
    expect(g).toContain('data-x-turn=user');
    expect(g).toContain('pre/code/ol/ul inside members');
    expect(out).toMatch(/pre blocks[^\n]*: 3/);
    expect(out).not.toMatch(/\(\d+ chars\)/);
  });

  it('(b) finds a turn list inside an open shadow root', () => {
    document.documentElement.innerHTML = '<body><main><div id="host"></div></main></body>';
    document.getElementById('host').attachShadow({ mode: 'open' }).innerHTML = `<div class="list">${turns(4)}</div>`;
    const out = probe();
    expect(out).toContain('openShadowRoots=1');
    expect(top(out)).toContain('textChildren=4 ');
    expect(top(out)).toContain('#shadow');
  });

  it('(c) finds a turn list inside a same-origin iframe; cross-origin hosts collapse', () => {
    document.documentElement.innerHTML = '<body><main><iframe id="f"></iframe><iframe src="https://secret-project.example:8443/x?y"></iframe><iframe src="https://cdn.oaistatic.com/a"></iframe></main></body>';
    document.getElementById('f').contentDocument.body.innerHTML = `<div class="list">${turns(5)}</div>`;
    const out = probe();
    expect(out).toContain('sameOrigin=1 crossOrigin=2');
    expect(out).toContain('oaistatic.comx1');
    expect(out).toContain('otherx1');
    expect(top(out)).toContain('textChildren=5 ');
    expect(top(out)).toContain('#iframe');
    expect(out.toLowerCase()).not.toMatch(/secret|8443|example/);
  });

  it('(d) hostile privacy test', () => {
    const msgs = ['Quarterly numbers for Acme are bad', 'Jane Doe wrote the budget memo', 'Private roadmap: launch in March', 'Another confidential reply line'];
    const gpath = `/g/g-AbCdEf123-my-private-gpt/c/${UUID}`;
    const items = msgs.map((m, i) => `<article data-foo-janedoe${i}="v" data-u${i}="${UUID}" class="Acme-Corp-Roadmap-2026 jane${i} t" aria-label="Budget ${m}" title="${m}" data-testid="file-chip-Budget_Acme.xlsx"><img alt="Jane Doe ${m}" src="https://acme.example/${m}.png"><input placeholder="Acme ${m}" value="${m}"><a href="https://acme.example/private/${UUID}">${m}</a></article>`).join('');
    document.documentElement.innerHTML = `<body><main><div class="list">${items}</div><acme-widget-private>x</acme-widget-private></main></body>`;
    const out = probe(document, gpath).toLowerCase();
    expect(out).toContain('path: /g/:seg/c/:seg');
    for (const bad of ['acme', 'jane', 'budget', 'private', 'secret', 'xlsx', UUID, 'abcdef123', ...msgs.map((m) => m.toLowerCase())]) expect(out).not.toContain(bad);
  });

  it('(9) shape filter blocks emails, filenames, uuid-like names, hosts; repeated slugs print by design', () => {
    const msgs = ['Hello secret merger text', 'Reply about zqreport', 'third one', 'fourth one', 'fifth one'];
    const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
    document.documentElement.innerHTML = `<body><main><div>${many(100, () => '<span class="alice@example.com">m</span>')}${many(3, () => '<b data-testid="file-chip-report.xlsx">m</b>')}${many(6, () => `<i class="${UUID} c${UUID.slice(0, 8)}">m</i>`)}</div><div class="list yan-madison-zq">${msgs.map((m) => `<article class="yan-madison-zq" title="${m}">${m}</article>`).join('')}</div><iframe src="https://secret-project.example:8443/x?y"></iframe></main></body>`;
    const out = probe(document, `/g/g-secretgpt-name/c/${UUID}`);
    if (process.env.PROBE_OUT9) writeFileSync(process.env.PROBE_OUT9, out);
    const low = out.toLowerCase();
    for (const bad of ['alice', 'example', 'xlsx', 'report.', UUID, '123e4567', 'secret', 'merger', 'zqreport', '8443']) expect(low).not.toContain(bad);
    expect(out).toContain('cls#');
    expect(out).toContain('.yan-madison-zq'); // repeated app-like slug: printed by design
  });

  it('(10) sidebar of 100 links does not outrank an alternating deep thread', () => {
    const side = '<nav>' + Array.from({ length: 100 }, (_, i) => `<a class="side" href="/c/${i}">Chat title number ${i}</a>`).join('') + '</nav>';
    const t = Array.from({ length: 6 }, (_, i) => (i % 2
      ? `<div data-msg-bot="1" class="turn">Assistant says something longish ${i} <pre><code>x</code></pre></div>`
      : `<div data-msg-user="1" class="turn">User asks ${i}</div>`)).join('');
    document.documentElement.innerHTML = `<body>${side}<main>${nest(14, `<div class="thread">${t}</div>`)}<form><div>draft text</div><div>more draft</div></form></main></body>`;
    const out = probe();
    const g = top(out);
    expect(g).toContain('textChildren=6 of children=6');
    expect(g).toContain('alternating=yes');
    expect(outside(out)).toContain('textChildren=100');
    expect(out.split('\n').length).toBeLessThanOrEqual(400);
    if (process.env.PROBE_OUT10) writeFileSync(process.env.PROBE_OUT10, out);
  });

  it('(11) prints app-like names verbatim', () => {
    document.documentElement.innerHTML = '<body><main><div>' + Array.from({ length: 6 }, (_, i) => `<article data-testid="conversation-turn-${i}" data-message-author-role="${i % 2 ? 'assistant' : 'user'}" class="flex markdown prose">Text number ${i}</article>`).join('') + '</div></main></body>';
    const out = probe();
    expect(out).toContain('data-message-author-role=user');
    expect(out).toContain('data-testid=conversation-turn-0');
    expect(out).toContain('.flex.markdown.prose');
  });

  it('(e) locates turns in a v1-shaped real-world skeleton', () => {
    const composer = '<form class="composer-x"><div contenteditable="true">draft</div><button>Send</button></form>';
    const sidebar = '<nav>' + Array.from({ length: 6 }, (_, i) => `<a class="side" href="/c/${i}">Chat ${i}</a>`).join('') + '</nav>';
    document.documentElement.innerHTML = `<head><title>x</title></head><body><div id="root">${sidebar}<main class="main"><div class="empty"></div><header class="hdr"><button>Model</button></header><div class="flex flex-col">${nest(12, `<div class="thread">${turns(8)}</div>`)}${composer}</div></main></div></body>`;
    const out = probe();
    expect(top(out)).toContain('textChildren=8 of children=8');
    expect(out).toContain('deepest element holding >=60%');
    expect(out.split('\n').length).toBeLessThanOrEqual(400);
    if (process.env.PROBE_OUT) writeFileSync(process.env.PROBE_OUT, out);
  });
});

describe('dom probe v2 ranking repairs', () => {
  it('repro 1: short mixed thread (no repeated signature) is a thread hypothesis in the top 3', () => {
    document.documentElement.innerHTML = '<body><main><div class="t"><section data-user="1">Question text here</section><article data-assistant="1"><div class="md"><p>Para one</p><ul><li>a item</li></ul><p>Para two</p><pre><code>c = 1</code></pre></div></article></div><div class="comp"><button>Send</button><button>Attach</button></div></main></body>';
    const out = probe();
    const sec = out.split('=== candidates OUTSIDE')[0];
    expect(sec).toContain('kind=thread hypothesis');
    const first = sec.split('--- main #1:')[1].split('--- main #2:')[0];
    expect(first).toContain('textChildren=2 of children=2');
    expect(first).toContain('kind=thread hypothesis');
    expect(sec).toContain('penalized');
  });
  it('repro 2: mixed-tag alternation beats main; main is never a candidate', () => {
    const t = Array.from({ length: 6 }, (_, i) => (i % 2 ? `<article data-assistant="1">Assistant reply ${i} with text</article>` : `<section data-user="1">User asks ${i}</section>`)).join('');
    document.documentElement.innerHTML = `<body><main><div>Page title text</div><div class="content">${t}<form><button>Send</button><button>Attach</button></form></div></main></body>`;
    const out = probe();
    if (process.env.PROBE_OUT2) writeFileSync(process.env.PROBE_OUT2, out);
    const g = top(out);
    expect(g).toContain('alternating=yes');
    expect(g).toContain('textChildren=7 of children=7');
    expect(g).toContain('kind=alternating thread');
    expect(out).not.toMatch(/--- main #\d: textChildren=\d+ of children=\d+ [^\n]*\nparent: main\n/);
    expect(out).toContain('@');
  });
});
