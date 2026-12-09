import { htmlToMarkdown } from '../core/html-to-markdown.js';
import { BackendError, ORIGINS, conversationId, createBackendSession, loadFromBackend } from './chatgpt-backend.js';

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
  'button', '[role="toolbar"]', 'script', 'style', 'noscript',
  '[data-testid*="composer"]', '[data-testid*="turn-action"]',
].join(',');

/** Clone `el`, strip known chrome, and turn ARIA lists (rich cards, checklists) into real lists. */
function cleanClone(el, role) {
  const c = el.cloneNode(true);
  c.querySelectorAll(NOISE).forEach((x) => x.remove());
  // Only the composer form is chrome; edit-mode forms hold the user's text.
  c.querySelectorAll('form').forEach((f) => {
    if (f.matches('[data-testid*="composer"]') || f.querySelector('[data-testid*="composer"]')) f.remove();
  });
  c.querySelectorAll('textarea').forEach((t) => t.replaceWith(c.ownerDocument.createTextNode(t.value || t.textContent || '')));
  // Nested messages of another role (e.g. tool output inside an assistant turn) are not this turn's text.
  c.querySelectorAll('[data-message-author-role]').forEach((x) => {
    if (x.getAttribute('data-message-author-role') !== role) x.remove();
  });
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
  const c = cleanClone(el, role);
  if (role === 'user') return userText(c); // verbatim: users type Markdown/code, so no escaping
  const blocks = topLevel(c, SELECTORS.assistantBody);
  return (blocks.length ? blocks : [c]).map(htmlToMarkdown).filter(Boolean).join('\n\n');
}

const UNITS = '[data-turn], [data-testid^="conversation-turn"], [data-message-author-role], article';

/**
 * Nearest turn boundary around el (or el itself when `exact`), promoted to an enclosing
 * article / conversation-turn / data-turn only while that wrapper holds no other independent turn.
 */
function containerOf(el, exact = false) {
  if (exact) return el;
  let box = el.closest(UNITS) || el;
  for (let p = box.parentElement && box.parentElement.closest(TURN_BOX); p; p = p.parentElement && p.parentElement.closest(TURN_BOX)) {
    const other = [...p.querySelectorAll(UNITS)].some((x) => !box.contains(x) && !x.contains(box));
    if (other) break;
    box = p;
  }
  return box;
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
  // A heading's box is its turn container only if that holds no other heading; else its parent.
  ['srHeadings', (d) => saidHeadings(d).map((h) => {
    const b = h.closest(TURN_BOX);
    return b && saidHeadings(b).length === 1 ? containerOf(b) : h.parentElement;
  }).filter(Boolean)],
];

function findTurns(document) {
  const counts = {};
  let boxes = [];
  for (const [name, find] of STRATEGIES) {
    const hits = find(document);
    counts[name] = hits.length;
    boxes.push(...hits.map((h) => containerOf(h, name === 'srHeadings')));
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

function domId(href) {
  try { return conversationId(new URL(href).pathname); } catch { return null; }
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
      if (content) {
        messages.push({
          index: messages.length, id: null, role, type: 'message', author: { role, name: null }, recipient: null, channel: null,
          hidden: false, createdAt: null, model: null, parts: [{ type: 'text', text: content }], content,
        });
      }
    }
    return {
      schemaVersion: 1,
      provider: 'chatgpt',
      source: 'dom',
      id: domId(location.href),
      title: titleFrom(document),
      url: location.href,
      model: null,
      models: [],
      createdAt: null,
      updatedAt: null,
      exportedAt: new Date().toISOString(),
      messages,
      diagnostics: { counts },
    };
  },
  /** Multi-select export: same-origin backend only, never the DOM. */
  bulk: {
    /** Exact allowlisted origin, any path. */
    matchesOrigin(url) {
      try { const u = new URL(url); return u.protocol === 'https:' && ORIGINS.has(u.origin); } catch { return false; }
    },
    createSession: (location, opts) => createBackendSession(location, opts),
  },
  /**
   * Backend first (chatgpt.com's own conversation endpoint), DOM extract as fallback.
   * Diagnostics hold codes and counts only, never text.
   */
  async load(document, location, { fetch: fetchImpl } = {}) {
    let backend = 'ok';
    try {
      const c = await loadFromBackend(location, fetchImpl, { fallbackTitle: titleFrom(document) });
      c.diagnostics = { path: 'backend', backend: 'ok', unsupported: (c.diagnostics && c.diagnostics.unsupported) || 0, dom: null };
      return c;
    } catch (e) {
      backend = e instanceof BackendError ? e.code : 'unexpected';
    }
    let c;
    try { c = chatgpt.extract(document, location); } catch { c = { messages: [], diagnostics: { counts: {} } }; }
    c.diagnostics = { path: c.messages.length ? 'dom' : 'none', backend, dom: (c.diagnostics && c.diagnostics.counts) || {} };
    return c;
  },
};
