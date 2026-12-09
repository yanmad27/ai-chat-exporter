import { runBulk as defaultRunBulk, defaultSleep, normalizeTime } from '../core/bulk-export.js';
import { findBulkProvider, findProvider } from '../core/registry.js';

// Injected on demand by the popup (activeTab + scripting). One controller per document: a second
// injection keeps the existing one (and any running bulk job). Messages and snapshots never carry
// tokens or conversation content: counts, ids and codes only.

export const VERSION = 'bulk-1';
const MAX_ITEMS = 500;
const RETAIN_MS = 10 * 60 * 1000;
const LIST_GAP_MS = 500;
const URL_LIFETIME_MS = 5000;
const ID_RE = /^[\w-]{1,128}$/;
const RELOAD = () => ({ ok: false, code: 'reload-required' });
const safeCode = (e) => (e && typeof e.code === 'string' && /^[\w-]{1,40}$/.test(e.code) ? e.code : 'unexpected');

export function createController(deps = {}) {
  const d = {
    findProvider, findBulkProvider, fetch: (...a) => globalThis.fetch(...a), sleep: defaultSleep, now: Date.now,
    send: (m) => globalThis.chrome.runtime.sendMessage(m), document: globalThis.document, location: globalThis.location,
    config: undefined, runBulk: defaultRunBulk, ...deps,
  };
  let rev = 0;
  let jobCounter = 0;
  let job = blank();
  let abort = null;
  let retained = null; // {blob, url, filename, timer}
  let seen = new Set();
  let lastList = 0;
  let listChain = Promise.resolve();
  let pendingLists = 0;

  function blank() {
    return { jobId: null, state: 'idle', done: 0, total: 0, exported: 0, skipped: 0, failed: 0, failures: [], filename: null, code: null };
  }
  const snapshot = () => ({
    jobId: job.jobId, rev, state: job.state, code: job.state === 'error' ? job.code : null, done: job.done, total: job.total, exported: job.exported, skipped: job.skipped,
    failed: job.failed, failures: job.failures.map((f) => ({ id: f.id, code: f.code })), filename: job.filename, canRedownload: !!retained,
  });
  function notify() {
    rev += 1;
    try {
      const r = d.send({ type: 'aiChatExporter/bulk', snapshot: snapshot() });
      if (r && typeof r.catch === 'function') r.catch(() => {});
    } catch { /* no popup open */ }
  }
  function release() {
    if (!retained) return;
    clearTimeout(retained.timer);
    retained = null; // only the Blob is retained; object URLs live ~5 s each
  }
  // Every download (first or re-download) gets a fresh short-lived object URL. The page itself can
  // see the hidden anchor and its filename and could cancel the click; the click only INITIATES a
  // download, and nothing here claims it succeeded.
  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = d.document.createElement('a');
    a.href = url; a.download = filename; a.hidden = true;
    d.document.body.appendChild(a);
    try { a.click(); } finally { a.remove(); setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }, URL_LIFETIME_MS); }
  }
  function retain(parts, filename) {
    release();
    const r = { blob: new Blob(parts, { type: 'application/zip' }), filename, timer: null };
    r.timer = setTimeout(() => { if (retained === r) { release(); notify(); } }, RETAIN_MS);
    retained = r;
    download(r.blob, filename); // never auto-retried
  }
  const busy = () => job.state === 'running' || job.state === 'cancelling';
  const blocked = () => busy() || pendingLists > 0;
  const session = (provider, signal) => provider.bulk.createSession(d.location, { fetch: d.fetch, signal });

  async function listPage(offset) {
    const provider = d.findBulkProvider(d.location.href);
    if (!provider) return { ok: false, code: 'unsupported' };
    if (!Number.isInteger(offset) || offset < 0) return { ok: false, code: 'bad-request' };
    if (busy()) return { ok: false, code: 'busy' };
    if (offset === 0) seen = new Set();
    const gap = lastList + LIST_GAP_MS - d.now();
    if (lastList && gap > 0) { await d.sleep(gap); if (busy()) return { ok: false, code: 'busy' }; }
    let s;
    try {
      s = session(provider);
      const page = await s.list({ offset });
      lastList = d.now();
      const items = page.items.filter((i) => !seen.has(i.id));
      items.forEach((i) => seen.add(i.id));
      const next = page.nextOffset;
      const advances = typeof next === 'number' && next > offset && !(offset > 0 && page.items.length && !items.length);
      return { ok: true, items, nextOffset: advances ? next : null };
    } catch (e) {
      lastList = d.now();
      return { ok: false, code: safeCode(e) };
    } finally { try { if (s) s.close(); } catch { /* ignore */ } }
  }

  function finish(result) {
    const c = result.counts;
    Object.assign(job, { done: c.done, exported: c.exported, skipped: c.skipped, failed: c.failed, failures: c.failures });
    let state = result.state;
    if (result.zip) {
      try { retain(result.zip.parts, result.zip.name); job.filename = result.zip.name; } catch { state = 'error'; }
    }
    job.code = state === 'error' ? safeCode({ code: result.code || 'unexpected' }) : null;
    job.state = state;
    abort = null;
    notify();
  }

  return {
    version: VERSION,
    async run() {
      const provider = d.findProvider(d.location.href);
      if (!provider) return { ok: false, error: 'This page is not a supported conversation.' };
      const conversation = provider.load
        ? await provider.load(d.document, d.location, { fetch: d.fetch })
        : provider.extract(d.document, d.location);
      const diagnostics = conversation.diagnostics;
      if (!conversation.messages.length) {
        return { ok: false, error: 'No messages found. See README "Updating selectors" for the DOM probe.', diagnostics };
      }
      return { ok: true, conversation, diagnostics };
    },
    listConversations({ offset = 0 } = {}) {
      pendingLists += 1;
      const p = listChain.then(() => listPage(offset)).finally(() => { pendingLists -= 1; });
      listChain = p.catch(() => {});
      return p;
    },
    startBulk({ items, format } = {}) {
      if (blocked()) return { ok: false, code: 'busy' };
      if (!Array.isArray(items) || (format !== 'markdown' && format !== 'json' && format !== 'jsonl')) return { ok: false, code: 'bad-request' };
      const provider = d.findBulkProvider(d.location.href);
      if (!provider) return { ok: false, code: 'unsupported' };
      const ids = new Set();
      const clean = [];
      for (const i of items) {
        if (!i || typeof i.id !== 'string' || !ID_RE.test(i.id) || ids.has(i.id)) continue;
        ids.add(i.id);
        clean.push({ id: i.id, title: typeof i.title === 'string' && i.title.trim() ? i.title.trim() : 'Untitled', updateTime: normalizeTime(i.updateTime) || undefined });
      }
      if (!clean.length) return { ok: false, code: 'empty' };
      if (clean.length > MAX_ITEMS) return { ok: false, code: 'too-many' };
      release();
      jobCounter += 1;
      const ctl = new AbortController();
      abort = ctl;
      job = { ...blank(), jobId: `job-${jobCounter}`, state: 'running', total: clean.length };
      const id = job.jobId;
      notify();
      let s;
      try { s = session(provider, ctl.signal); } catch { job.code = 'unexpected'; job.state = 'error'; abort = null; notify(); return { ok: true, jobId: id }; }
      d.runBulk({
        session: s, items: clean, format, signal: ctl.signal, sleep: d.sleep, now: d.now, config: d.config,
        onUpdate: (c) => { if (job.jobId !== id) return; Object.assign(job, { done: c.done, exported: c.exported, skipped: c.skipped, failed: c.failed, failures: c.failures }); notify(); },
      }).then((r) => { if (job.jobId === id) finish(r); }, () => {
        if (job.jobId !== id) return;
        job.code = 'unexpected'; job.state = 'error'; abort = null; notify();
      });
      return { ok: true, jobId: id };
    },
    bulkStatus: () => snapshot(),
    cancelBulk() {
      if (job.state !== 'running' || !abort) return { ok: false };
      job.state = 'cancelling';
      abort.abort();
      notify();
      return { ok: true };
    },
    redownload() {
      if (!retained) return { ok: false, code: 'not-retained' };
      try { download(retained.blob, retained.filename); } catch { return { ok: false, code: 'download-failed' }; }
      return { ok: true };
    },
    dismiss() {
      if (busy()) return { ok: false, code: 'busy' };
      release();
      job = blank();
      notify();
      return { ok: true };
    },
  };
}

// Idempotent per document. Same version: keep it (and any running job). Different version: keep the
// old controller; new bulk work is refused with 'reload-required'.
const existing = globalThis.__aiChatExporter;
if (!existing) {
  globalThis.__aiChatExporter = createController();
} else if (existing.version !== VERSION) {
  for (const m of ['listConversations', 'startBulk']) existing[m] = RELOAD;
  for (const m of ['bulkStatus', 'cancelBulk', 'redownload', 'dismiss']) if (typeof existing[m] !== 'function') existing[m] = RELOAD;
}
