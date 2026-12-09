import { htmlToMarkdown } from '../core/html-to-markdown.js';

// All ChatGPT-specific selectors live here so they are easy to update.
const SELECTORS = {
  message: '[data-message-author-role]',
  // Rendered assistant markdown container, in order of preference.
  assistantBody: ['.markdown', '[class*="markdown"]'],
  // User text container.
  userBody: ['.whitespace-pre-wrap', '[class*="whitespace-pre-wrap"]'],
};
const HOSTS = ['chatgpt.com', 'www.chatgpt.com', 'chat.openai.com'];

/** Elements matching any of `sels` (first selector with hits), excluding ones nested in another hit. */
function topLevel(el, sels) {
  for (const s of sels) {
    const hits = [...el.querySelectorAll(s)];
    const top = hits.filter((h) => !hits.some((o) => o !== h && o.contains(h)));
    if (top.length) return top;
  }
  return [];
}

const UI = 'button, [role="button"], svg, a';

function userText(el) {
  // Prompt text lives in .whitespace-pre-wrap; skip ones inside attachment chips/buttons/links.
  const parts = topLevel(el, SELECTORS.userBody).filter((n) => !n.closest(UI)).map((n) => {
    const c = n.cloneNode(true);
    c.querySelectorAll('button, [role="button"], svg').forEach((x) => x.remove());
    return (c.textContent || '').replace(/\r\n/g, '\n').trim();
  }).filter(Boolean);
  if (parts.length) return parts.join('\n\n');
  const c = el.cloneNode(true);
  c.querySelectorAll(UI).forEach((x) => x.remove());
  return (c.textContent || '').replace(/\r\n/g, '\n').trim();
}

const ROLES = new Set(['user', 'assistant']);
const SAID = /^\s*(you|chatgpt|assistant)\s+said\s*:?\s*$/i;
// Non-content chrome inside a turn: toolbars, composer/third-party widgets, hidden labels.
const NOISE = [
  'button', '[role="button"]', 'svg', 'script', 'style', 'noscript', 'form', 'textarea', 'input', 'select',
  '[role="toolbar"]', '[contenteditable="true"]', '[data-testid*="composer"]', '[data-testid*="turn-action"]',
  '[data-testid*="copy"]', '[class*="sr-only"]', '[hidden]',
].join(',');

/** Clone `el`, strip chrome, and turn ARIA lists (rich cards, checklists) into real lists. */
function cleanClone(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll(NOISE).forEach((x) => x.remove());
  const doc = c.ownerDocument;
  for (const [sel, tag] of [['[role="list"]', 'ul'], ['[role="listitem"]', 'li']]) {
    for (const n of [...c.querySelectorAll(sel)]) {
      if (n.tagName === 'UL' || n.tagName === 'OL' || n.tagName === 'LI') continue;
      const r = doc.createElement(tag);
      while (n.firstChild) r.appendChild(n.firstChild);
      n.replaceWith(r);
    }
  }
  return c;
}

function messageContent(el, role) {
  const c = cleanClone(el);
  if (role === 'user') return userText(c); // verbatim: users type Markdown/code, so no escaping
  return htmlToMarkdown(c);
}

const topOnly = (list) => list.filter((h) => !list.some((o) => o !== h && o.contains(h)));

function roleOf(el) {
  const dt = (el.getAttribute('data-turn') || '').toLowerCase();
  if (dt) return dt;
  const inner = el.getAttribute('data-message-author-role') || (el.querySelector('[data-message-author-role]') || el).getAttribute('data-message-author-role');
  if (inner) return inner;
  const h = [...el.querySelectorAll('h1,h2,h3,h4,h5,h6,[class*="sr-only"]')].find((x) => SAID.test(x.textContent || ''));
  if (h) return /^\s*you/i.test(h.textContent) ? 'user' : 'assistant';
  return null;
}

/** Ordered strategies; each returns candidate turn elements. First one yielding messages wins. */
const STRATEGIES = [
  ['roleAttrs', (d) => [...d.querySelectorAll('[data-message-author-role]')]],
  ['dataTurn', (d) => topOnly([...d.querySelectorAll('[data-turn="user"], [data-turn="assistant"]')])],
  ['turnArticles', (d) => topOnly([...d.querySelectorAll('article[data-testid^="conversation-turn"], [data-testid^="conversation-turn"]')])],
  ['srHeadings', (d) => {
    const hs = [...d.querySelectorAll('h1,h2,h3,h4,h5,h6,[class*="sr-only"]')].filter((h) => SAID.test(h.textContent || ''));
    const turns = hs.map((h) => h.closest('article, section') || h.parentElement).filter(Boolean);
    return topOnly([...new Set(turns)]);
  }],
];

function titleFrom(document) {
  const t = (document.title || '').replace(/\s*[-|]\s*ChatGPT\s*$/i, '').trim();
  return !t || /^ChatGPT$/i.test(t) ? 'ChatGPT conversation' : t;
}

/** @type {import('../core/registry.js').Provider} */
export const chatgpt = {
  id: 'chatgpt',
  displayName: 'ChatGPT',
  matches(url) {
    const u = new URL(url);
    // Plain (/c/<id>), project-scoped (/g/g-p-<id>-<slug>/c/<id>, /project/.../c/<id>).
    return u.protocol === 'https:' && HOSTS.includes(u.hostname) && /(?:^|\/)c\/[\w-]+(?:\/|$)/.test(u.pathname);
  },
  // Only user/assistant messages are exported; system/tool roles are skipped.
  extract(document, location) {
    let messages = [];
    const counts = {}; // numbers only, never message text
    let strategy = null;
    for (const [name, find] of STRATEGIES) {
      const els = find(document);
      counts[name] = els.length;
      if (strategy) continue;
      const found = [];
      for (const el of els) {
        const role = roleOf(el);
        if (!ROLES.has(role)) continue;
        const content = messageContent(el, role);
        if (content) found.push({ index: found.length, role, content });
      }
      if (found.length) { messages = found; strategy = name; }
    }
    return {
      provider: 'chatgpt',
      title: titleFrom(document),
      url: location.href,
      exportedAt: new Date().toISOString(),
      messages,
      diagnostics: { strategy, counts },
    };
  },
};
