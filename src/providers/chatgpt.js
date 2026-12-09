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

function messageContent(el, role) {
  if (role === 'user') return userText(el); // verbatim: users type Markdown/code, so no escaping
  const blocks = topLevel(el, SELECTORS.assistantBody);
  return (blocks.length ? blocks : [el]).map(htmlToMarkdown).filter(Boolean).join('\n\n');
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
    return u.protocol === 'https:' && HOSTS.includes(u.hostname) && /\/c\/[\w-]+/.test(u.pathname);
  },
  // Only user/assistant messages are exported; system/tool roles are skipped.
  extract(document, location) {
    const messages = [];
    for (const el of document.querySelectorAll(SELECTORS.message)) {
      const role = el.getAttribute('data-message-author-role');
      if (role !== 'user' && role !== 'assistant') continue;
      const content = messageContent(el, role);
      if (!content) continue;
      messages.push({ index: messages.length, role, content });
    }
    return {
      provider: 'chatgpt',
      title: titleFrom(document),
      url: location.href,
      exportedAt: new Date().toISOString(),
      messages,
    };
  },
};
