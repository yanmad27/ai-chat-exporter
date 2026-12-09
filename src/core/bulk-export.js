import { SCHEMA_VERSION, makeFilename, serialize } from './formatters.js';
import { EOCD_BYTES, MAX_ZIP_BYTES, ZipError, createZipParts, entryOverhead, uniqueName } from './zip.js';

// Provider-agnostic sequential bulk runner. The session comes from provider.bulk.createSession.
// Retry ownership is here only: providers do not retry 429/5xx. Nothing here logs or emits
// conversation content; callbacks receive counts, ids and codes.

export const DEFAULTS = {
  delayMs: 500, backoffMs: 1000, maxRetries: 3, maxWaitMs: 60000, maxBytes: MAX_ZIP_BYTES, rowBudget: 4096,
};

/** Epoch seconds/ms or a date string -> ISO string, else null. */
export function normalizeTime(v) {
  let ms = null;
  if (typeof v === 'number' && Number.isFinite(v)) ms = v < 1e11 ? v * 1000 : v;
  else if (typeof v === 'string' && v.trim()) ms = Date.parse(v);
  if (ms === null || Number.isNaN(ms)) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export const defaultSleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal && signal.aborted) { reject(new Error('aborted')); return; }
  const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(t); reject(new Error('aborted')); };
  if (signal) signal.addEventListener('abort', onAbort, { once: true });
});

const HTTP_DATE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** Retry-After as ms: strict delta-seconds or IMF-fixdate. null when absent/invalid. */
export function parseRetryAfter(value, nowMs) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (/^\d{1,9}$/.test(v)) return Number(v) * 1000;
  if (!HTTP_DATE.test(v)) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : Math.max(0, t - nowMs);
}

const retryable = (code) => code === 'http-429' || /^http-5\d\d$/.test(code);
const codeOf = (e) => (e && typeof e.code === 'string' && /^[\w-]{1,40}$/.test(e.code) ? e.code : 'unexpected');
const pad = (n) => String(n).padStart(2, '0');
const localDate = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const enc = new TextEncoder();

// Also escapes ':' '.' '@' so GFM bare autolinks (https://, www., emails) in titles are not linkified.
const esc = (s) => String(s).replace(/\s+/g, ' ').replace(/[\\`*_{}[\]<>()#+!|~&:.@]/g, '\\$&').trim();
const clip = (t) => [...String(t)].slice(0, 200).join('');
const link = (f) => encodeURIComponent(f).replace(/[()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const day = (iso) => (typeof iso === 'string' && !Number.isNaN(Date.parse(iso)) ? iso.slice(0, 10) : '—');

/** @param {{id:string,title:string,updateTime?:string,status:string,file?:string,code?:string}[]} rows */
export function buildIndexMarkdown(rows, { format, generated }) {
  const ok = rows.filter((r) => r.status === 'exported');
  const rest = rows.filter((r) => r.status !== 'exported');
  const lines = ['# Export index', '', `- Generated: ${generated}`, `- Format: ${format}`, `- Schema version: ${SCHEMA_VERSION}`, `- Conversations: ${ok.length} exported of ${rows.length}`, '',
    '| Title | Updated | File |', '| --- | --- | --- |'];
  for (const r of ok) lines.push(`| ${esc(r.title)} | ${day(r.updateTime)} | [${esc(r.file)}](${link(r.file)}) |`);
  if (rest.length) {
    lines.push('', '## Not exported', '');
    for (const r of rest) lines.push(`- \`${String(r.id).replace(/[^\w-]/g, '')}\`: ${r.status}${r.code ? ` (${r.code})` : ''}`);
  }
  return `${lines.join('\n')}\n`;
}

export function buildIndexJson(rows, { format, generated }) {
  return `${JSON.stringify({
    generated, format, schemaVersion: SCHEMA_VERSION,
    conversations: rows.map((r) => ({ id: r.id, title: r.title, updated: r.updateTime || null, status: r.status, file: r.file || null, code: r.code || null })),
  }, null, 2)}\n`;
}

/**
 * @param {{session:{load:Function,close:Function}, items:{id:string,title?:string,updateTime?:string}[],
 *   format:'markdown'|'json'|'jsonl', signal:AbortSignal, sleep?:Function, now?:()=>number,
 *   onUpdate?:(p:{done:number,exported:number,skipped:number,failed:number,failures:{id:string,code:string}[]})=>void,
 *   config?:Partial<typeof DEFAULTS>}} o
 * @returns {Promise<{state:'completed'|'cancelled'|'error', code:string|null, zip:{name:string,parts:Uint8Array[],size:number}|null,
 *   counts:{done:number,exported:number,skipped:number,failed:number,failures:{id:string,code:string}[]}}>}
 */
export async function runBulk({ session, items, format, signal, sleep = defaultSleep, now = Date.now, onUpdate = () => {}, config }) {
  const cfg = { ...DEFAULTS, ...config };
  const counts = { done: 0, exported: 0, skipped: 0, failed: 0, failures: [] };
  const used = new Set(['index.md', 'index.json']);
  let rows = [];
  let files = [];
  // Whole-archive budget: EOCD + both index entries + a per-item index allowance, then each file's
  // headers and data are charged before it is added.
  const indexReserve = EOCD_BYTES + 2 * entryOverhead(10) + cfg.rowBudget * items.length;
  let bytes = indexReserve;
  let state = 'completed';
  let fatal = null;
  const emit = () => onUpdate({ ...counts, failures: counts.failures.map((f) => ({ ...f })) });
  const fail = (item, code) => {
    counts.failed += 1; counts.failures.push({ id: item.id, code });
    rows.push({ id: item.id, title: clip(item.title || 'Untitled'), updateTime: item.updateTime, status: 'failed', code });
  };
  const wait = async (ms) => { try { await sleep(ms, signal); } catch { /* aborted: checked by caller */ } };

  async function loadWithRetry(item) {
    let waited = 0;
    for (let attempt = 0; ; attempt++) {
      try { return { conv: await session.load(item.id, { signal }) }; } catch (e) {
        if (signal.aborted) return { cancelled: true };
        const code = codeOf(e);
        if (!retryable(code) || attempt >= cfg.maxRetries) return { code };
        const ra = parseRetryAfter(e && e.retryAfter, now());
        const ms = Math.max(ra == null ? 0 : ra, cfg.backoffMs * 2 ** attempt);
        if (waited + ms > cfg.maxWaitMs) return { code };
        waited += ms;
        await wait(ms);
        if (signal.aborted) return { cancelled: true };
      }
    }
  }

  let i = 0;
  try {
    for (; i < items.length; i++) {
      const item = items[i];
      if (signal.aborted) break;
      if (i > 0) { await wait(cfg.delayMs); if (signal.aborted) break; }
      const r = await loadWithRetry(item);
      if (r.cancelled) break;
      counts.done += 1;
      if (r.conv && r.conv.messages && r.conv.messages.length) {
        const conv = r.conv;
        const out = serialize(conv, format);
        const data = enc.encode(out.text);
        const file = uniqueName(makeFilename(conv, out.ext), used);
        const cost = entryOverhead(enc.encode(file).length) + data.length;
        if (bytes + cost > cfg.maxBytes) { fatal = 'too-large'; fail(item, 'too-large'); i += 1; break; }
        bytes += cost;
        files.push({ name: file, data });
        counts.exported += 1;
        rows.push({ id: item.id, title: clip(conv.title || item.title || 'Untitled'), updateTime: item.updateTime, status: 'exported', file });
      } else if (r.conv || r.code === 'empty') {
        counts.skipped += 1;
        rows.push({ id: item.id, title: clip(item.title || 'Untitled'), updateTime: item.updateTime, status: 'skipped', code: 'empty' });
      } else {
        fail(item, r.code);
        if (r.code === 'auth') { fatal = 'auth'; i += 1; break; }
      }
      emit();
    }
    const cancelled = signal.aborted && i < items.length;
    if (fatal) {
      for (; i < items.length; i++) { counts.done += 1; fail(items[i], fatal); }
      state = 'error';
    } else if (cancelled) {
      for (; i < items.length; i++) rows.push({ id: items[i].id, title: clip(items[i].title || 'Untitled'), updateTime: items[i].updateTime, status: 'cancelled', code: 'cancelled' });
      state = 'cancelled';
    }
    let zip = null;
    if (counts.exported > 0) {
      const meta = { format, generated: new Date(now()).toISOString() };
      try {
        const all = [...files, { name: 'index.md', data: buildIndexMarkdown(rows, meta) }, { name: 'index.json', data: buildIndexJson(rows, meta) }];
        const z = createZipParts(all, { maxBytes: cfg.maxBytes });
        zip = { name: `ai-chat-exporter-${localDate(now())}-${counts.exported}-conversations.zip`, parts: z.parts, size: z.size };
      } catch (e) {
        state = 'error'; fatal = e instanceof ZipError ? e.code : 'zip-failed';
      }
    }
    emit();
    return { state, code: fatal, zip, counts };
  } finally {
    try { session.close(); } catch { /* ignore */ }
    files = []; rows = [];
  }
}
