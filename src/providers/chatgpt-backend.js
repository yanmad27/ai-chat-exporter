// Loads the open ChatGPT conversation from chatgpt.com's own backend, the same two requests the
// web app makes, using the user's existing session. Same-origin only; no other hosts.
//
// Token handling: the session access token lives only in a local variable inside
// loadFromBackend. It is used for one request and dropped. It is never returned, logged,
// stored, or placed in errors/diagnostics. Errors carry a code only, never any text.

const ORIGINS = new Set(['https://chatgpt.com', 'https://chat.openai.com']);

export class BackendError extends Error {
  constructor(code) { super(code); this.name = 'BackendError'; this.code = code; }
}

/** Conversation id: the path segment right after `/c/` (last such segment). */
export function conversationId(pathname) {
  const seg = pathname.split('/').filter(Boolean);
  const i = seg.lastIndexOf('c');
  return i >= 0 && i + 1 < seg.length && /^[\w-]+$/.test(seg[i + 1]) ? seg[i + 1] : null;
}

/**
 * @param {{href:string, origin?:string, pathname?:string}} location
 * @param {typeof fetch} fetchImpl
 * @param {{fallbackTitle?:string}} [opts]
 */
export async function loadFromBackend(location, fetchImpl = globalThis.fetch, opts = {}) {
  const u = new URL(location.href);
  const id = ORIGINS.has(u.origin) ? conversationId(u.pathname) : null;
  if (!id) throw new BackendError('no-conversation-id');
  const get = async (path, headers, httpCode) => {
    let res;
    try {
      res = await fetchImpl(`${u.origin}${path}`, { method: 'GET', credentials: 'same-origin', redirect: 'error', headers });
    } catch (e) {
      // With redirect:'error' a redirect surfaces as a TypeError (indistinguishable from a network failure).
      throw new BackendError(e instanceof TypeError ? `${httpCode}-redirect` : 'network');
    }
    if (res.type === 'opaqueredirect' || res.redirected) throw new BackendError(`${httpCode}-redirect`);
    if (!res.ok) throw new BackendError(`${httpCode}-http-${res.status}`);
    return res;
  };
  let token;
  {
    const res = await get('/api/auth/session', { Accept: 'application/json' }, 'session');
    let s = null;
    try { s = await res.json(); } catch { /* handled below */ }
    token = s && typeof s.accessToken === 'string' && s.accessToken ? s.accessToken : null;
  }
  if (!token) throw new BackendError('no-token');
  let payload;
  try {
    const res = await get(`/backend-api/conversation/${encodeURIComponent(id)}`,
      { Accept: 'application/json', Authorization: `Bearer ${token}` }, 'conversation');
    token = null;
    try { payload = await res.json(); } catch { throw new BackendError('bad-payload'); }
  } finally { token = null; }
  return fromPayload(payload, { url: location.href, exportedAt: new Date().toISOString(), fallbackTitle: opts.fallbackTitle });
}

// Citation markers, removed from assistant prose only (never user text, fenced code or inline code):
// well-formed entity markers U+E200 <kind> (U+E202 <field>)* U+E201, kind one of cite, filecite,
// entity, image_group, navlist; and 【n[:m]†label】 source markers. Anything else is left as is.
const ENTITY = /\uE200(?:cite|filecite|entity|image_group|navlist)(?:\uE202[^\uE200-\uE203]*)*\uE201/g;
const SOURCE = /【\d+(?::\d+)?†[^】]{0,80}】/g;
const clean = (t) => t.replace(ENTITY, '').replace(SOURCE, '');

/** Strip markers from prose outside inline code spans (backtick run N closed by an exact run of N). */
function stripProse(t) {
  const runs = [...t.matchAll(/`+/g)];
  let out = '';
  let last = 0;
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i];
    const close = runs.slice(i + 1).findIndex((r) => r[0].length === open[0].length);
    if (close < 0) continue; // unmatched run is literal backticks
    const end = runs[i + 1 + close];
    out += clean(t.slice(last, open.index)) + t.slice(open.index, end.index + end[0].length);
    last = end.index + end[0].length;
    i += 1 + close;
  }
  return out + clean(t.slice(last));
}

/**
 * Markers are removed from prose only. Code is left byte-for-byte: fenced blocks (``` or ~~~, length >= 3,
 * closed by the same character with length >= the opener's; an unclosed fence runs to the end) and inline
 * code spans.
 */
export function stripMarkers(text) {
  let out = '';
  let prose = '';
  let fence = null;
  for (const line of text.split(/(?<=\n)/)) {
    const body = line.replace(/\r?\n$/, '');
    if (fence) {
      out += line;
      const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(body);
      if (m && m[1][0] === fence.ch && m[1].length >= fence.len) fence = null;
      continue;
    }
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(body);
    if (m && !(m[1][0] === '`' && m[2].includes('`'))) {
      out += stripProse(prose) + line;
      prose = '';
      fence = { ch: m[1][0], len: m[1].length };
    } else prose += line;
  }
  return out + stripProse(prose);
}

const fence = (text, lang) => {
  const longest = Math.max(2, ...(text.match(/`+/g) || []).map((r) => r.length));
  const f = '`'.repeat(longest + 1);
  return `${f}${lang}\n${text.replace(/\n$/, '')}\n${f}`;
};

const SUPPORTED = new Set(['text', 'multimodal_text', 'code']);
const SKIP_TYPES = new Set(['thoughts', 'reasoning_recap', 'model_editable_context', 'execution_output']);

function placeholder(part) {
  const t = String((part && part.content_type) || '');
  if (/image/i.test(t)) return '[image]';
  if (/audio/i.test(t)) return '[audio]';
  if (/video/i.test(t)) return '[video]';
  return '[file]';
}

/** Displayable Markdown for one message's content, or '' when nothing displayable. */
function contentText(content, role, stats) {
  if (!content || typeof content !== 'object' || SKIP_TYPES.has(content.content_type)) return '';
  if (!SUPPORTED.has(content.content_type)) {
    const t = typeof content.content_type === 'string' && /^[a-z_]{1,40}$/.test(content.content_type) ? content.content_type : 'unknown';
    stats.unsupported += 1;
    return `[unsupported content: ${t}]`;
  }
  if (content.content_type === 'text' || content.content_type === 'multimodal_text') {
    if (!Array.isArray(content.parts)) return '';
    const text = content.parts.map((p) => {
      if (typeof p === 'string') return p;
      return p && typeof p === 'object' && content.content_type === 'multimodal_text' ? placeholder(p) : '';
    }).filter(Boolean).join('\n\n');
    return (role === 'assistant' ? stripMarkers(text) : text).trim();
  }
  if (content.content_type === 'code' && typeof content.text === 'string' && content.text.trim()) {
    const lang = content.language && content.language !== 'unknown' ? String(content.language) : '';
    return fence(content.text, lang);
  }
  return '';
}

/** Pure: backend payload -> Conversation (only the current_node branch, in order). */
export function fromPayload(payload, { url, exportedAt, fallbackTitle } = {}) {
  const mapping = payload && payload.mapping;
  if (!mapping || typeof mapping !== 'object' || !payload.current_node || !mapping[payload.current_node]) {
    throw new BackendError('bad-payload');
  }
  const branch = [];
  const seen = new Set();
  for (let id = payload.current_node; id !== null && id !== undefined; id = mapping[id].parent) {
    // A dangling parent id or a cycle means the tree is malformed.
    if (!mapping[id] || typeof mapping[id] !== 'object' || seen.has(id)) throw new BackendError('bad-payload');
    seen.add(id);
    branch.push(mapping[id]);
  }
  branch.reverse();
  const messages = [];
  const stats = { unsupported: 0 };
  for (const node of branch) {
    const m = node && node.message;
    const role = m && m.author && m.author.role;
    if (role !== 'user' && role !== 'assistant') continue;
    if (m.metadata && m.metadata.is_visually_hidden_from_conversation) continue;
    if (role === 'assistant' && typeof m.recipient === 'string' && m.recipient !== 'all') continue;
    const text = contentText(m.content, role, stats);
    if (!text) continue;
    const prev = messages[messages.length - 1];
    if (role === 'assistant' && prev && prev.role === 'assistant') prev.content += `\n\n${text}`;
    else messages.push({ index: messages.length, role, content: text });
  }
  if (!messages.length) throw new BackendError('empty');
  return {
    provider: 'chatgpt',
    title: (typeof payload.title === 'string' && payload.title.trim()) || fallbackTitle || 'ChatGPT conversation',
    url,
    exportedAt,
    messages,
    diagnostics: { unsupported: stats.unsupported },
  };
}

const fmtCounts = (c) => Object.entries(c || {}).map(([k, v]) => `${k}: ${v}`).join(', ');

/** Popup status line from diagnostics; counts and codes only, never text. */
export function describeOutcome(diagnostics, messageCount) {
  const d = diagnostics || {};
  if (d.path === 'backend') {
    const n = d.unsupported || 0;
    return `Exported via ChatGPT backend (${messageCount} messages)${n ? ` (${n} unsupported part${n > 1 ? 's' : ''})` : ''}`;
  }
  if (d.path === 'dom') return `Backend unavailable (${d.backend}); exported via page DOM (${messageCount} messages)`;
  const counts = fmtCounts(d.dom);
  return `Export failed: backend ${d.backend}; page DOM found 0 turns${counts ? ` (${counts})` : ''}`;
}
