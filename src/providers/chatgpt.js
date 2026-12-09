import { htmlToMarkdown } from '../core/html-to-markdown.js';

// All ChatGPT-specific selectors live here so they are easy to update.
const SELECTORS = {
  message: '[data-message-author-role]',
  // Rendered assistant markdown container, in order of preference.
  assistantBody: ['.markdown', '[class*="markdown"]'],
  // User text container.
  userBody: ['.whitespace-pre-wrap', '[class*="whitespace-pre-wrap"]'],
};
const NOT_CONVERSATION = new Set(['settings', 'gpts', 'share', 'auth', 'admin']);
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
const HEADINGS = 'h1,h2,h3,h4,h5,h6,.sr-only';
const TURN_BOX = 'article, [data-testid^="conversation-turn"], [data-turn]';
// Known chrome inside a turn. Deliberately NOT stripped: contenteditable (CodeMirror code, inline
// edit text), [hidden] and sr-only inside .katex (TeX annotation), not-sr-only content.
const NOISE = [
  'button', '[role="toolbar"]', 'form', 'script', 'style', 'noscript',
  '[data-testid*="composer"]', '[data-testid*="turn-action"]',
].join(',');

/** Clone `el`, strip known chrome, and turn ARIA lists (rich cards, checklists) into real lists. */
function cleanClone(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll(NOISE).forEach((x) => x.remove());
  c.querySelectorAll('.sr-only').forEach((x) => { if (SAID.test(x.textContent || '')) x.remove(); });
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
  const blocks = topLevel(c, SELECTORS.assistantBody);
  return (blocks.length ? blocks : [c]).map(htmlToMarkdown).filter(Boolean).join('\n\n');
}

/** Outermost turn container (article / conversation-turn / data-turn) around el, else el itself. */
function containerOf(el) {
  let best = el.matches(TURN_BOX) ? el : null;
  for (let a = el.parentElement; a; a = a.parentElement) if (a.matches(TURN_BOX)) best = a;
  return best || el;
}

/** Role from best evidence: data-turn > role attribute > sr-only/heading "You said"/"ChatGPT said". */
function roleOf(box) {
  const dt = (box.getAttribute('data-turn') || '').toLowerCase();
  if (dt) return dt;
  const attr = box.getAttribute('data-message-author-role')
    || (box.querySelector('[data-message-author-role]') || box).getAttribute('data-message-author-role');
  if (attr) return attr;
  const h = [...box.querySelectorAll(HEADINGS)].find((x) => SAID.test(x.textContent || ''));
  if (h) return /^\s*you/i.test(h.textContent) ? 'user' : 'assistant';
  return null;
}

const saidHeadings = (d) => [...d.querySelectorAll(HEADINGS)].filter((h) => SAID.test(h.textContent || ''));

/** Every strategy runs; hits are merged by turn container. [name, finder] */
const STRATEGIES = [
  ['roleAttrs', (d) => [...d.querySelectorAll('[data-message-author-role]')]],
  ['dataTurn', (d) => [...d.querySelectorAll('[data-turn="user"], [data-turn="assistant"]')]],
  ['turnArticles', (d) => [...d.querySelectorAll('article[data-testid^="conversation-turn"], [data-testid^="conversation-turn"]')]],
  ['srHeadings', (d) => saidHeadings(d).map((h) => h.closest(TURN_BOX) || h.parentElement).filter(Boolean)],
];

function findTurns(document) {
  const counts = {};
  let boxes = [];
  for (const [name, find] of STRATEGIES) {
    const hits = find(document);
    counts[name] = hits.length;
    boxes.push(...hits.map(containerOf));
  }
  boxes = [...new Set(boxes)];
  boxes = boxes.filter((b) => !boxes.some((o) => o !== b && o.contains(b)));
  boxes.sort((x, y) => (x.compareDocumentPosition(y) & 4 ? -1 : 1)); // 4 = y follows x
  counts.merged = boxes.length;
  return { boxes, counts };
}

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
    if (u.protocol !== 'https:' || !HOSTS.includes(u.hostname)) return false;
    // /c/<id> with up to two prefix segments (/g/<gizmo-or-project>/c/<id>, /project/<x>/c/<id>).
    // The exact live Project URL shape is unconfirmed.
    const seg = u.pathname.replace(/\/$/, '').split('/').slice(1);
    const n = seg.length;
    if (n < 2 || n > 4 || seg[n - 2] !== 'c' || !/^[\w-]+$/.test(seg[n - 1])) return false;
    return !(n > 2 && NOT_CONVERSATION.has(seg[0]));
  },
  // Only user/assistant messages are exported; system/tool roles are skipped.
  extract(document, location) {
    const { boxes, counts } = findTurns(document);
    const messages = [];
    for (const box of boxes) {
      const role = roleOf(box);
      if (!ROLES.has(role)) continue;
      const content = messageContent(box, role);
      if (content) messages.push({ index: messages.length, role, content });
    }
    return {
      provider: 'chatgpt',
      title: titleFrom(document),
      url: location.href,
      exportedAt: new Date().toISOString(),
      messages,
      diagnostics: { counts },
    };
  },
};
