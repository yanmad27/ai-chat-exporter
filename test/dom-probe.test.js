import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
const group1 = (out) => out.split('--- group 1:')[1].split('--- group 2:')[0];

describe('dom probe v2', () => {
  it('is a single classic script', () => {
    expect(SRC).not.toMatch(/^\s*(import|export)\s/m);
    expect(SRC.split('\n').length).toBeLessThan(200);
  });

  it('(a) finds a deep turn list with unknown markers', () => {
    document.documentElement.innerHTML = `<body><main><div></div><header>h</header>${nest(12, `<div class="list">${turns(6)}</div>`)}</main></body>`;
    const out = probe();
    expect(out.startsWith('ai-chat-exporter dom-probe v2')).toBe(true);
    const g = group1(out);
    expect(g).toContain('members=6 ');
    expect(g).toContain('parent: div{+1 cls}');
    expect(g).toContain('section[data-x-id,data-x-turn]');
    expect(g).toContain('data-x-turn=assistant');
    expect(out).toMatch(/pre blocks[^\n]*: 3/);
  });

  it('(b) finds a turn list inside an open shadow root', () => {
    document.documentElement.innerHTML = '<body><main><div id="host"></div></main></body>';
    const sr = document.getElementById('host').attachShadow({ mode: 'open' });
    sr.innerHTML = `<div class="list">${turns(4)}</div>`;
    const out = probe();
    expect(out).toContain('openShadowRoots=1');
    expect(group1(out)).toContain('members=4 ');
    expect(group1(out)).toContain('#shadow');
  });

  it('(c) finds a turn list inside a same-origin iframe; reports cross-origin ones by origin only', () => {
    document.documentElement.innerHTML = '<body><main><iframe id="f"></iframe><iframe src="https://other.example/secret/path?q=1"></iframe></main></body>';
    const d = document.getElementById('f').contentDocument;
    d.body.innerHTML = `<div class="list">${turns(5)}</div>`;
    const out = probe();
    expect(out).toContain('sameOrigin=1');
    expect(group1(out)).toContain('members=5 ');
    expect(group1(out)).toContain('#iframe');
    expect(out).toContain('https://other.example');
    expect(out).not.toContain('secret');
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

  it('(e) locates turns in a v1-shaped real-world skeleton', () => {
    const composer = '<form class="composer-x"><div contenteditable="true">draft</div><button>Send</button></form>';
    const sidebar = '<nav>' + Array.from({ length: 6 }, (_, i) => `<a class="side" href="/c/${i}">Chat ${i}</a>`).join('') + '</nav>';
    document.documentElement.innerHTML = `<head><title>x</title></head><body><div id="root">${sidebar}<main class="main"><div class="empty"></div><header class="hdr"><button>Model</button></header><div class="flex flex-col">${nest(12, `<div class="thread">${turns(8)}</div>`)}${composer}</div></main></div></body>`;
    const out = probe();
    const g = group1(out);
    expect(g).toContain('members=8 ');
    expect(g).toContain('inMain=true');
    expect(g).toContain('child text buckets: ');
    expect(out).toContain('deepest element holding >=60%');
    expect(out.split('\n').length).toBeLessThanOrEqual(400);
    if (process.env.PROBE_OUT) writeFileSync(process.env.PROBE_OUT, out);
  });
});
