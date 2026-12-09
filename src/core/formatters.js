/** @typedef {import('./registry.js').Conversation} Conversation */

const LABEL = { user: 'User', assistant: 'Assistant' };

/** @param {Conversation} c */
export function toMarkdown(c) {
  const head = [
    `# ${c.title}`,
    '',
    `- Source: ${c.url}`,
    `- Provider: ${c.provider}`,
    `- Exported: ${c.exportedAt}`,
    '',
    '---',
  ];
  const body = c.messages.map((m) => `\n## ${LABEL[m.role] || m.role}\n\n${m.content}\n`);
  return `${head.join('\n')}\n${body.join('')}`.replace(/\n+$/, '\n');
}

/** @param {Conversation} c */
export function toJSON(c) {
  return JSON.stringify(c, null, 2) + '\n';
}

/** Filename: sanitized title + YYYY-MM-DD. */
export function makeFilename(c, ext) {
  const slug = (c.title || 'conversation')
    .normalize('NFKD').replace(/[^\w\s.-]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '').slice(0, 60) || 'conversation';
  return `${slug}-${c.exportedAt.slice(0, 10)}.${ext}`;
}
