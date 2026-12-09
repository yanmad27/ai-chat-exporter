/** @typedef {import('./registry.js').Conversation} Conversation */

const LABEL = { user: 'User', assistant: 'Assistant' };
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/**
 * Make message content safe to embed under a `## Role` heading: balance any unclosed
 * code fence and neutralize lines that look like our role headings (outside fences).
 */
export function sanitizeContent(content) {
  let open = null;
  const out = content.split('\n').map((line) => {
    const m = FENCE.exec(line);
    if (open) {
      if (m && m[1][0] === open[0] && m[1].length >= open.length && m[2].trim() === '') open = null;
      return line;
    }
    if (m && !(m[1][0] === '`' && m[2].includes('`'))) { open = m[1]; return line; }
    return /^ {0,3}#{1,6}\s+(User|Assistant)\s*#*\s*$/.test(line) ? line.replace('#', '\\#') : line;
  });
  if (open) out.push(open);
  return out.join('\n');
}

/** @param {Conversation} c */
export function toMarkdown(c) {
  const head = [`# ${c.title}`, '', `- Source: ${c.url}`, `- Provider: ${c.provider}`, `- Exported: ${c.exportedAt}`, '', '---'];
  const body = c.messages.map((m) => `\n## ${LABEL[m.role] || m.role}\n\n${sanitizeContent(m.content)}\n`);
  return `${head.join('\n')}\n${body.join('')}`.replace(/\n+$/, '\n');
}

/** @param {Conversation} c */
export function toJSON(c) {
  return JSON.stringify(c, null, 2) + '\n';
}

const pad = (n) => String(n).padStart(2, '0');

/** Filename: sanitized title (Unicode letters/digits kept) + local YYYY-MM-DD. */
export function makeFilename(c, ext) {
  const slug = (c.title || 'conversation')
    .normalize('NFC').replace(/[^\p{L}\p{N}\p{M}\s._-]/gu, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '').slice(0, 60) || 'conversation';
  const d = new Date(c.exportedAt);
  return `${slug}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.${ext}`;
}
