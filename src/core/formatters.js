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
    return /^ {0,3}#{1,6}\s+(User|Assistant|System|Tool)\b.*$/i.test(line) ? line.replace('#', '\\#') : line;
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

// ---------------------------------------------------------------------------------------------
// Agent-first serializers over conversation model v1 (see docs/FORMAT.md). Everything below is an
// explicit allowlist pick: unknown fields on the input are never emitted.

export const SCHEMA_VERSION = 1;
export const FORMATS = {
  markdown: { ext: 'md', mime: 'text/markdown' },
  json: { ext: 'json', mime: 'application/json' },
  jsonl: { ext: 'jsonl', mime: 'application/x-ndjson' },
};

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const strOrNull = (v) => (typeof v === 'string' ? v : null);
const ROLES = new Set(['system', 'user', 'assistant', 'tool']);
const NUM_KEYS = new Set(['width', 'height', 'size']);
const PART_KEYS = {
  text: ['text'],
  code: ['language', 'text'],
  execution_output: ['text'],
  reasoning: ['summary', 'text'],
  reasoning_summary: ['text'],
  context: ['name', 'text'],
  image: ['id', 'mimeType', 'width', 'height'],
  attachment: ['id', 'name', 'mimeType', 'size'],
  unsupported: ['contentType'],
};
const numOrNull = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function pickPart(p) {
  if (!isObj(p) || !Object.hasOwn(PART_KEYS, p.type)) return { type: 'unsupported', contentType: 'unknown' };
  const out = { type: p.type };
  for (const k of PART_KEYS[p.type]) out[k] = NUM_KEYS.has(k) ? numOrNull(p[k]) : strOrNull(p[k]);
  return out;
}

const renderPart = (p) => {
  switch (p.type) {
    case 'text': case 'context': case 'reasoning_summary': return p.text || '';
    case 'reasoning': return p.text || p.summary || '';
    case 'code': return fenceBlock(p.text || '', p.language || '');
    case 'execution_output': return fenceBlock(p.text || '', '');
    case 'image': return '[image]';
    case 'attachment': return `[attachment: ${p.name || 'file'}]`;
    default: return `[unsupported: ${p.contentType || 'unknown'}]`;
  }
};

function pickMessage(m, i) {
  const src = isObj(m) ? m : {};
  const author = isObj(src.author) ? src.author : {};
  const role = ROLES.has(src.role) ? src.role : 'assistant';
  const content = typeof src.content === 'string' ? src.content : '';
  const parts = Array.isArray(src.parts) ? src.parts.map(pickPart) : [{ type: 'text', text: content }];
  return {
    index: Number.isInteger(src.index) ? src.index : i,
    id: strOrNull(src.id),
    role,
    type: ['message', 'context', 'tool_call', 'tool_result', 'reasoning'].includes(src.type) ? src.type : 'message',
    author: { role: typeof author.role === 'string' ? author.role : role, name: strOrNull(author.name) },
    recipient: strOrNull(src.recipient),
    channel: strOrNull(src.channel),
    hidden: !!src.hidden,
    createdAt: strOrNull(src.createdAt),
    model: strOrNull(src.model),
    parts,
    content: typeof src.content === 'string' ? src.content : parts.map(renderPart).filter(Boolean).join('\n\n'),
  };
}

const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const fixSurrogates = (s) => s.replace(LONE, '�');
/** Apply `fn` to every string value (and string array element) of plain JSON-like data. */
function mapStrings(v, fn) {
  if (typeof v === 'string') return fn(v);
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, fn));
  if (isObj(v)) { const o = {}; for (const k of Object.keys(v)) o[k] = mapStrings(v[k], fn); return o; }
  return v;
}

/** The canonical, allowlisted, ordered view of a conversation. */
export function pickConversation(c) {
  return mapStrings(pickConversationRaw(c), fixSurrogates);
}

function pickConversationRaw(c) {
  const src = isObj(c) ? c : {};
  return {
    schemaVersion: SCHEMA_VERSION,
    provider: typeof src.provider === 'string' ? src.provider : 'unknown',
    source: src.source === 'dom' ? 'dom' : 'backend',
    id: strOrNull(src.id),
    title: typeof src.title === 'string' ? src.title : '',
    url: typeof src.url === 'string' ? src.url : '',
    model: strOrNull(src.model),
    models: Array.isArray(src.models) ? src.models.filter((x) => typeof x === 'string') : [],
    createdAt: strOrNull(src.createdAt),
    updatedAt: strOrNull(src.updatedAt),
    exportedAt: typeof src.exportedAt === 'string' ? src.exportedAt : '',
    messages: (Array.isArray(src.messages) ? src.messages : []).map(pickMessage),
  };
}

/** JSON text that is also safe in line-oriented and JS-embedding contexts. */
// eslint-disable-next-line no-control-regex
const lineSafe = (t) => t.replace(/[\u007F-\u009F\u2028\u2029\uFEFF]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
const jsonText = (v, indent) => lineSafe(JSON.stringify(v, null, indent));

function fenceBlock(text, lang) {
  const longest = Math.max(2, ...(String(text).match(/`+/g) || []).map((r) => r.length));
  const f = '`'.repeat(longest + 1);
  return `${f}${lang}\n${String(text).replace(/\n$/, '')}\n${f}`;
}

// ---- Markdown -------------------------------------------------------------------------------
const BIDI = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g;
/** Single-line, link-proof inline value: stripped of control/bidi chars, rendered as inline code. */
export const mdInline = (v) => {
  const t = String(v).replace(CONTROL, ' ').replace(BIDI, '').replace(/\s+/g, ' ').trim();
  if (!t) return '``';
  const longest = Math.max(0, ...(t.match(/`+/g) || []).map((r) => r.length));
  const f = '`'.repeat(longest + 1);
  return `${f}${/^`|`$/.test(t) ? ` ${t} ` : t}${f}`;
};
/** Plain single-line text for HTML contexts. */
const htmlText = (v) => String(v).replace(CONTROL, ' ').replace(BIDI, '').replace(/\s+/g, ' ').trim()
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const noTags = (t) => t.replace(/<(?=\/?(?:details|summary))/gi, '&lt;');
const q = (v) => lineSafe(JSON.stringify(v === undefined ? null : v));

const MARKER_RE = '^<!-- ace:message (\\{.*\\}) -->$';
/** Marker JSON: `-`, `<`, `>` escaped so `--`, `-->` and `<!--` can never appear inside it. */
function marker(m) {
  const o = { index: m.index, role: m.role, type: m.type, id: m.id, createdAt: m.createdAt, model: m.model, hidden: m.hidden };
  if (m.author.name !== null) o.name = m.author.name;
  if (m.recipient !== null) o.recipient = m.recipient;
  if (m.channel !== null) o.channel = m.channel;
  const j = jsonText(o).replace(/[-<>]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `<!-- ace:message ${j} -->`;
}

/** Any content line that could be read as a marker opener is defused, fences included. */
export function neutralizeMarkers(text) {
  return text.split('\n').map((l) => l.replace(/<!--(?=\s*ace:)/gi, '<\\!--')).join('\n');
}

const details = (label, text) => `<details>\n<summary>${label}</summary>\n\n${noTags(sanitizeContent(text))}\n\n</details>`;

function mdPart(p) {
  switch (p.type) {
    case 'text': return sanitizeContent(p.text || '');
    case 'code': return fenceBlock(p.text || '', /^[\w.:-]{1,64}$/.test(p.language || '') ? p.language : '');
    case 'execution_output': return `**Execution output**\n\n${fenceBlock(p.text || '', '')}`;
    case 'reasoning': return details(`Reasoning${p.summary ? `: ${htmlText(p.summary)}` : ''}`, p.text || '');
    case 'reasoning_summary': return details('Reasoning summary (not the full reasoning)', p.text || '');
    case 'context': return `**Context: ${mdInline(p.name || 'unnamed')}**\n\n${sanitizeContent(p.text || '')}`;
    case 'image': {
      const bits = [p.id && `id ${mdInline(p.id)}`, p.mimeType && mdInline(p.mimeType), Number.isFinite(p.width) && Number.isFinite(p.height) && `${p.width}x${p.height}`].filter(Boolean);
      return `*Image${bits.length ? `: ${bits.join(', ')}` : ''}*`;
    }
    case 'attachment': {
      const bits = [p.mimeType && mdInline(p.mimeType), Number.isFinite(p.size) && `${p.size} bytes`, p.id && `id ${mdInline(p.id)}`].filter(Boolean);
      return `*Attachment: ${p.name ? mdInline(p.name) : 'unnamed file'}${bits.length ? ` (${bits.join(', ')})` : ''}*`;
    }
    default: return `*Unsupported content: ${mdInline(p.contentType || 'unknown')}*`;
  }
}

function heading(m) {
  const who = { user: 'User', assistant: 'Assistant', system: 'System', tool: 'Tool' }[m.role];
  let h = who;
  if (m.type === 'tool_call') h = `${who} (tool call${m.recipient ? ` to ${mdInline(m.recipient)}` : ''})`;
  else if (m.type === 'tool_result') h = `${who}${m.author.name ? ` (${mdInline(m.author.name)})` : ''} (tool result)`;
  else if (m.type === 'reasoning') h = `${who} (reasoning)`;
  else if (m.type === 'context') h = `${who} (context)`;
  return `## ${h}${m.hidden ? ' [hidden]' : ''}`;
}

function mdMessage(m) {
  const body = [
    marker(m),
    heading(m),
    ...(m.hidden ? ['> **Hidden message**: not displayed in the original conversation view.'] : []),
    ...m.parts.map(mdPart).filter((x) => x !== ''),
  ];
  return `${body.slice(0, 2).join('\n')}\n\n${body.slice(2).map(neutralizeMarkers).join('\n\n')}`.replace(/\n+$/, '');
}

function toMarkdownV1(raw) {
  const c = mapStrings(raw, (t) => t.replace(/\r\n?/g, '\n'));
  const fm = [
    '---',
    'schema: "ai-chat-exporter/conversation"',
    `schemaVersion: ${SCHEMA_VERSION}`,
    `id: ${q(c.id)}`, `title: ${q(c.title)}`, `url: ${q(c.url)}`, `provider: ${q(c.provider)}`, `source: ${q(c.source)}`,
    `model: ${q(c.model)}`, `models: [${c.models.map(q).join(', ')}]`,
    `created: ${q(c.createdAt)}`, `updated: ${q(c.updatedAt)}`, `exported: ${q(c.exportedAt)}`,
    `messages: ${c.messages.length}`,
    '---',
  ];
  const title = c.title.trim() ? mdInline(c.title) : 'Conversation';
  return `${fm.join('\n')}\n\n# ${title}\n\n${c.messages.map(mdMessage).join('\n\n')}`.replace(/\n+$/, '') + '\n';
}

// ---- JSON / JSONL ---------------------------------------------------------------------------
function jsonlRole(m) {
  if (m.type === 'context') return 'system';
  if (m.type === 'tool_result' || m.role === 'tool') return 'tool';
  if (m.type === 'reasoning') return 'assistant';
  return m.role;
}

function toJsonlV1(c) {
  return c.messages.map((m) => `${jsonText({
    role: jsonlRole(m), content: m.content, type: m.type, schemaVersion: SCHEMA_VERSION, conversationId: c.id, index: m.index,
    id: m.id, name: m.author.name, recipient: m.recipient, channel: m.channel, hidden: m.hidden, createdAt: m.createdAt, model: m.model, parts: m.parts,
  })}\n`).join('');
}

/**
 * @param {Conversation} conversation
 * @param {'markdown'|'json'|'jsonl'} format
 * @returns {{text:string, ext:string, mime:string}}
 */
export function serialize(conversation, format) {
  if (!Object.hasOwn(FORMATS, format)) throw new Error('bad-format');
  const c = pickConversation(conversation);
  const text = format === 'markdown' ? toMarkdownV1(c) : format === 'json' ? `${jsonText(c, 2)}\n` : toJsonlV1(c);
  return { text, ...FORMATS[format] };
}

export const MARKER_PATTERN = MARKER_RE;

const pad = (n) => String(n).padStart(2, '0');

/** Filename: sanitized title (Unicode letters/digits kept) + local YYYY-MM-DD. */
export function makeFilename(c, ext) {
  const slug = (c.title || 'conversation')
    .normalize('NFC').replace(/[^\p{L}\p{N}\p{M}\s._-]/gu, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '').slice(0, 60) || 'conversation';
  const d = new Date(c.exportedAt);
  return `${slug}-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.${ext}`;
}
