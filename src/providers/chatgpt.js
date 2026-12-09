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

function firstMatch(el, sels) {
  for (const s of sels) { const m = el.querySelector(s); if (m) return m; }
  return null;
}

function messageContent(el, role) {
  if (role === 'user') {
    const body = firstMatch(el, SELECTORS.userBody) || el;
    return (body.textContent ?? '').replace(/\r\n/g, '\n').trim();
  }
  const body = firstMatch(el, SELECTORS.assistantBody) || el;
  return htmlToMarkdown(body);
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
