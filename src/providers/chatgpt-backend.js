// Loads the open ChatGPT conversation from chatgpt.com's own backend, the same two requests the
// web app makes, using the user's existing session. Same-origin only; no other hosts.
//
// Token handling: the session access token lives only in a local variable inside
// loadFromBackend. It is used for one request and dropped. It is never returned, logged,
// stored, or placed in errors/diagnostics. Errors carry a code only, never any text.

import { normalizeTime } from '../core/bulk-export.js';

export const ORIGINS = new Set(['https://chatgpt.com', 'https://chat.openai.com']);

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

const ID_RE = /^[\w-]{1,128}$/;
const TIMEOUT_MS = 30000;
const PAGE_LIMIT = 28;

/** Abort signal that fires on the parent signal or after `ms`. */
function withTimeout(parent, ms) {
  const c = new AbortController();
  let timedOut = false;
  const onParent = () => c.abort();
  if (parent) { if (parent.aborted) c.abort(); else parent.addEventListener('abort', onParent, { once: true }); }
  const t = setTimeout(() => { timedOut = true; c.abort(); }, ms);
  return {
    signal: c.signal,
    timedOut: () => timedOut,
    done: () => { clearTimeout(t); if (parent) parent.removeEventListener('abort', onParent); },
  };
}

/**
 * Bulk session for the page's own origin. The token is fetched lazily, lives only in this closure,
 * is refreshed once on a 401 (a second 401 is code 'auth') and is dropped by close().
 * No retry of 429/5xx here: the runner owns that. HTTP errors carry `status` and `retryAfter`.
 * The list endpoint shape is UNVERIFIED against the live service; parsing is defensive.
 */
export function createBackendSession(location, { fetch: fetchImpl = globalThis.fetch, signal: sessionSignal } = {}) {
  const origin = new URL(location.href).origin;
  if (!ORIGINS.has(origin)) throw new BackendError('bad-origin');
  let token = null;
  let closed = false;

  async function request(path, headers, opSignal) {
    if (closed) throw new BackendError('closed');
    const parents = [sessionSignal, opSignal].filter(Boolean);
    const merged = new AbortController();
    const fwd = () => merged.abort();
    for (const p of parents) { if (p.aborted) merged.abort(); else p.addEventListener('abort', fwd, { once: true }); }
    const t = withTimeout(merged.signal, TIMEOUT_MS);
    try {
      let res;
      try {
        res = await fetchImpl(`${origin}${path}`, { method: 'GET', credentials: 'same-origin', redirect: 'error', headers, signal: t.signal });
      } catch (e) {
        if (t.timedOut()) throw new BackendError('timeout');
        if (merged.signal.aborted) throw new BackendError('aborted');
        throw new BackendError(e instanceof TypeError ? 'network' : 'unexpected');
      }
      if (res.type === 'opaqueredirect' || res.redirected) throw new BackendError('redirect');
      if (!res.ok) {
        const err = new BackendError(`http-${res.status}`);
        err.status = res.status;
        err.retryAfter = res.headers && typeof res.headers.get === 'function' ? res.headers.get('Retry-After') : null;
        throw err;
      }
      try { return await res.json(); } catch {
        if (t.timedOut()) throw new BackendError('timeout');
        if (merged.signal.aborted) throw new BackendError('aborted');
        throw new BackendError('bad-payload');
      }
    } finally {
      t.done();
      for (const p of parents) p.removeEventListener('abort', fwd);
    }
  }

  async function fetchToken(opSignal) {
    token = null;
    let s;
    try { s = await request('/api/auth/session', { Accept: 'application/json' }, opSignal); } catch (e) {
      if (e.code === 'http-401' || e.code === 'bad-payload') throw new BackendError('auth');
      throw e;
    }
    if (closed) { token = null; throw new BackendError('closed'); } // close() ran during the await
    token = s && typeof s.accessToken === 'string' && s.accessToken ? s.accessToken : null;
    if (!token) throw new BackendError('auth');
  }

  async function authed(path, opSignal) {
    for (let attempt = 0; ; attempt++) {
      if (!token) await fetchToken(opSignal);
      try {
        return await request(path, { Accept: 'application/json', Authorization: `Bearer ${token}` }, opSignal);
      } catch (e) {
        if (e.code !== 'http-401') throw e;
        token = null;
        if (attempt >= 1) throw new BackendError('auth');
      }
    }
  }

  return {
    async list({ offset = 0, limit = PAGE_LIMIT, signal } = {}) {
      if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new BackendError('bad-request');
      const p = await authed(`/backend-api/conversations?offset=${offset}&limit=${limit}&order=updated`, signal);
      if (!p || typeof p !== 'object' || !Array.isArray(p.items)) throw new BackendError('list-bad-payload');
      const items = [];
      for (const r of p.items) {
        if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !ID_RE.test(r.id)) continue;
        items.push({
          id: r.id,
          title: typeof r.title === 'string' && r.title.trim() ? r.title.trim() : 'Untitled',
          createTime: normalizeTime(r.create_time),
          updateTime: normalizeTime(r.update_time),
        });
      }
      if (p.items.length && !items.length) throw new BackendError('list-bad-payload');
      const total = typeof p.total === 'number' && Number.isFinite(p.total) ? p.total : null;
      const more = p.items.length >= limit && (total === null || offset + p.items.length < total);
      return { items, nextOffset: more ? offset + p.items.length : null };
    },
    async load(id, { signal } = {}) {
      if (typeof id !== 'string' || !ID_RE.test(id)) throw new BackendError('bad-id');
      const payload = await authed(`/backend-api/conversation/${encodeURIComponent(id)}`, signal);
      return fromPayload(payload, { url: `${origin}/c/${encodeURIComponent(id)}`, exportedAt: new Date().toISOString(), fallbackTitle: 'Untitled' });
    },
    close() { token = null; closed = true; },
  };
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

// ---- Canonical conversation model v1. Only allowlisted scalar fields are ever copied from the
// backend payload; raw objects, URLs and unknown fields never reach the model. Every backend field
// other than text/multimodal_text/code is UNVERIFIED, so each read is tolerant (skip or null).
const NAME_RE = /^[\w.:-]{1,64}$/;
const ASSET_RE = /^[\w.-]{1,128}$/;
const MIME_RE = /^[\w.+-]{1,64}\/[\w.+-]{1,128}$/;
const POINTER_RE = /^(?:file-service|sediment):\/\/([\w.-]{1,128})$/;
const TYPE_RE = /^[a-z0-9_]{1,40}$/;
const ROLES = new Set(['system', 'user', 'assistant', 'tool']);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const mime = (v) => (typeof v === 'string' && MIME_RE.test(v) ? v : null);
/** Asset id: a plain id, or the remainder of a file-service:// or sediment:// pointer; anything else null. */
const assetId = (v) => {
  if (typeof v !== 'string') return null;
  const m = POINTER_RE.exec(v);
  if (m) return m[1];
  return ASSET_RE.test(v) ? v : null;
};
const fileName = (v) => {
  if (typeof v !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const t = v.replace(/[\u0000-\u001F\u007F-\u009F]/g, '').trim().slice(0, 255).trim();
  return t || null;
};
const named = (v) => (typeof v === 'string' && NAME_RE.test(v) ? v : null);

/** Epoch seconds (float) -> ISO 8601 UTC; non-finite or <= 0 -> null. */
export function isoFromEpoch(v) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  const d = new Date(v * 1000);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const unsupported = (t) => ({ type: 'unsupported', contentType: typeof t === 'string' && TYPE_RE.test(t) ? t : 'unknown' });

/** Strip markers from non-user prose; user text stays verbatim. */
const prose = (text, role) => (role === 'user' ? text : stripMarkers(text)).trim();

function imagePart(p) {
  const ptr = str(p.asset_pointer);
  const id = ptr !== null && POINTER_RE.test(ptr) ? POINTER_RE.exec(ptr)[1] : null;
  const meta = isObj(p.metadata) ? p.metadata : {};
  return { type: 'image', id, mimeType: mime(meta.mime_type), width: num(p.width), height: num(p.height) };
}

function textParts(list, role) {
  const out = [];
  for (const p of Array.isArray(list) ? list : []) {
    if (typeof p === 'string') {
      const t = prose(p, role);
      if (t) out.push({ type: 'text', text: t });
    } else if (isObj(p)) out.push(p.content_type === 'image_asset_pointer' ? imagePart(p) : unsupported(p.content_type));
  }
  return out;
}

function attachmentParts(meta) {
  const out = [];
  for (const a of Array.isArray(meta.attachments) ? meta.attachments : []) {
    if (!isObj(a)) continue;
    out.push({
      type: 'attachment',
      id: assetId(a.id),
      name: fileName(a.name),
      mimeType: mime(a.mime_type),
      size: num(a.size),
    });
  }
  return out;
}

/** Validated recipient: null when 'all', absent, empty or not an allowlisted name. */
const recipientOf = (m) => (m.recipient === 'all' ? null : named(m.recipient));

/** Content -> { type, role?, parts } (before attachments); parts may be empty. */
function mapContent(m, role) {
  const c = isObj(m.content) ? m.content : {};
  const ct = c.content_type;
  const ctx = (name, v) => (typeof v === 'string' && v.trim() ? [{ type: 'context', name, text: v.trim() }] : []);
  if (ct === 'thoughts') {
    const parts = [];
    for (const t of Array.isArray(c.thoughts) ? c.thoughts : []) {
      if (!isObj(t)) continue;
      const summary = str(t.summary);
      const text = typeof t.content === 'string' ? prose(t.content, 'assistant') : '';
      if (text || (summary && summary.trim())) parts.push({ type: 'reasoning', summary: summary && summary.trim() ? summary.trim() : null, text });
    }
    return { type: 'reasoning', parts };
  }
  if (ct === 'reasoning_recap') {
    const text = typeof c.content === 'string' ? prose(c.content, 'assistant') : '';
    return { type: 'reasoning', parts: text ? [{ type: 'reasoning_summary', text }] : [] };
  }
  if (ct === 'user_editable_context') {
    return { type: 'context', role: 'system', parts: [...ctx('user_profile', c.user_profile), ...ctx('user_instructions', c.user_instructions)] };
  }
  if (ct === 'model_editable_context') return { type: 'context', role: 'system', parts: ctx('model_context', c.model_set_context) };
  let parts = [];
  if (ct === 'text' || ct === 'multimodal_text') {
    if (role === 'system' && ct === 'text') {
      parts = (Array.isArray(c.parts) ? c.parts : []).filter((p) => typeof p === 'string').map((p) => p.trim()).filter(Boolean).map((text) => ({ type: 'context', name: 'system', text }));
    } else parts = textParts(c.parts, role);
  } else if (ct === 'code') {
    if (typeof c.text === 'string' && c.text.trim()) {
      const lang = str(c.language);
      parts = [{ type: 'code', language: lang && lang !== 'unknown' && NAME_RE.test(lang) ? lang : null, text: c.text }];
    }
  } else if (ct === 'execution_output') {
    if (typeof c.text === 'string' && c.text.trim()) parts = [{ type: 'execution_output', text: c.text }];
  } else if (role === 'tool' && (ct === 'tether_browsing_display' || ct === 'tether_quote')) {
    const t = typeof c.text === 'string' ? prose(c.text, 'tool') : '';
    if (t) parts = [{ type: 'text', text: t }];
  } else if (ct !== undefined || isObj(m.content)) parts = [unsupported(ct)];
  const type = role === 'tool' ? 'tool_result'
    : role === 'assistant' && recipientOf(m) ? 'tool_call'
      : role === 'system' && parts.length && parts.every((p) => p.type === 'context') ? 'context' : 'message';
  return { type, parts };
}

/** Plain-text compatibility rendering of parts (kept for the existing serializers). */
function render(part) {
  switch (part.type) {
    case 'text': case 'context': case 'reasoning_summary': return part.text;
    case 'reasoning': return part.text || part.summary || '';
    case 'code': return fence(part.text, part.language || '');
    case 'execution_output': return fence(part.text, '');
    case 'image': return '[image]';
    case 'attachment': return `[attachment: ${part.name || 'file'}]`;
    default: return `[unsupported: ${part.contentType}]`;
  }
}

function toMessage(node) {
  const m = node && node.message;
  if (!isObj(m)) return null;
  const author = isObj(m.author) ? m.author : {};
  const authorRole = author.role;
  if (!ROLES.has(authorRole)) return null;
  const meta = isObj(m.metadata) ? m.metadata : {};
  const mapped = mapContent(m, authorRole);
  const parts = [...mapped.parts, ...attachmentParts(meta)];
  if (!parts.length) return null;
  const id = str(m.id);
  return {
    index: 0,
    id: id !== null && ID_RE.test(id) ? id : null,
    role: mapped.role || authorRole,
    type: mapped.type,
    author: { role: authorRole, name: named(author.name) },
    recipient: recipientOf(m),
    channel: named(m.channel),
    hidden: !!meta.is_visually_hidden_from_conversation,
    createdAt: isoFromEpoch(m.create_time),
    model: named(meta.model_slug),
    parts,
    content: parts.map(render).filter(Boolean).join('\n\n'),
  };
}

/** Pure: backend payload -> Conversation model v1 (only the current_node branch, in order, unmerged). */
export function fromPayload(payload, { url, exportedAt, fallbackTitle } = {}) {
  const mapping = payload && payload.mapping;
  if (!mapping || typeof mapping !== 'object' || typeof payload.current_node !== 'string' || !payload.current_node || !Object.hasOwn(mapping, payload.current_node)) {
    throw new BackendError('bad-payload');
  }
  const branch = [];
  const seen = new Set();
  for (let id = payload.current_node; id !== null && id !== undefined; id = mapping[id].parent) {
    // A dangling parent id or a cycle means the tree is malformed.
    if (typeof id !== 'string' || !Object.hasOwn(mapping, id) || !isObj(mapping[id]) || seen.has(id)) throw new BackendError('bad-payload');
    seen.add(id);
    branch.push(mapping[id]);
  }
  branch.reverse();
  const messages = [];
  let unsupportedCount = 0;
  for (const node of branch) {
    const msg = toMessage(node);
    if (!msg) continue;
    msg.index = messages.length;
    unsupportedCount += msg.parts.filter((p) => p.type === 'unsupported').length;
    messages.push(msg);
  }
  if (!messages.length) throw new BackendError('empty');
  const models = [...new Set(messages.map((m) => m.model).filter(Boolean))];
  const lastModel = [...messages].reverse().find((m) => m.role === 'assistant' && m.model);
  let urlId = null;
  try { urlId = conversationId(new URL(url).pathname); } catch { /* no usable url */ }
  const pid = str(payload.conversation_id);
  return {
    schemaVersion: 1,
    provider: 'chatgpt',
    source: 'backend',
    id: pid !== null && ID_RE.test(pid) ? pid : urlId,
    title: (typeof payload.title === 'string' && payload.title.trim()) || fallbackTitle || 'ChatGPT conversation',
    url,
    model: lastModel ? lastModel.model : null,
    models,
    createdAt: isoFromEpoch(payload.create_time),
    updatedAt: isoFromEpoch(payload.update_time),
    exportedAt,
    messages,
    diagnostics: { unsupported: unsupportedCount },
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
