// Pure view-model logic for the multi-select export views (no DOM, no chrome.*): unit tested.

export const BULK_VERSION = 'bulk-1';
export const MESSAGE_TYPE = 'aiChatExporter/bulk';
export const STATES = ['idle', 'running', 'cancelling', 'completed', 'cancelled', 'error'];
export const BUSY_STATES = ['running', 'cancelling'];
export const TERMINAL_STATES = ['completed', 'cancelled', 'error'];

// --- list model ---------------------------------------------------------------------------------

/** Append a page to the loaded items, dropping ids already present. Invalid rows are ignored. */
export function mergePage(items, page) {
  const seen = new Set(items.map((i) => i.id));
  const out = items.slice();
  for (const it of page || []) {
    if (!it || typeof it.id !== 'string' || !it.id || seen.has(it.id)) continue;
    seen.add(it.id);
    out.push({
      id: it.id,
      title: typeof it.title === 'string' ? it.title : '',
      createTime: it.createTime || null,
      updateTime: it.updateTime || null,
    });
  }
  return out;
}

/** Case-insensitive title filter over the loaded items. */
export function filterItems(items, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return items;
  return items.filter((i) => displayTitle(i).toLowerCase().includes(q));
}

export const displayTitle = (item) => (item.title && item.title.trim()) || 'Untitled conversation';

/** Localised short date, or an em dash for null / unparseable timestamps. */
export function formatDate(iso, locale) {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return '—';
  return new Date(t).toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
}

// --- selection (a Set of ids; persists across filter and load-more) ------------------------------

export function toggleOne(selected, id, on) {
  const next = new Set(selected);
  if (on) next.add(id); else next.delete(id);
  return next;
}

/** State of the "select all loaded" checkbox for the currently filtered items. */
export function selectAllState(filtered, selected) {
  const n = filtered.reduce((c, i) => c + (selected.has(i.id) ? 1 : 0), 0);
  return { checked: filtered.length > 0 && n === filtered.length, indeterminate: n > 0 && n < filtered.length, disabled: filtered.length === 0 };
}

/** Select (or clear) every currently filtered item; other selections are untouched. */
export function setAllFiltered(selected, filtered, on) {
  const next = new Set(selected);
  for (const i of filtered) { if (on) next.add(i.id); else next.delete(i.id); }
  return next;
}

/** The startBulk argument: selected items in list order, exactly {id,title,updateTime}. */
export function buildStartArgs(items, selected, format) {
  return {
    items: items.filter((i) => selected.has(i.id)).map((i) => ({ id: i.id, title: i.title, updateTime: i.updateTime })),
    format: format === 'json' || format === 'jsonl' ? format : 'markdown',
  };
}

export const exportLabel = (n) => `Export ${n} as .zip`;

// --- code -> message maps -------------------------------------------------------------------------

export const RELOAD_MESSAGE = 'Reload this page to use the new version';

/** Friendly list-error text. The raw code is shown separately, in Details. */
export function listErrorMessage(code) {
  const c = String(code || '');
  if (c === 'auth' || c === 'http-401' || c === 'http-403') return 'You seem to be signed out. Sign in, then try again.';
  if (c === 'http-429') return 'Too many requests. Wait a minute and try again.';
  if (/^http-5\d\d$/.test(c)) return 'The site is having trouble right now. Try again in a few minutes.';
  if (c === 'network') return "Couldn't reach the site. Check your connection and try again.";
  if (c === 'timeout') return 'The site took too long to respond. Try again.';
  if (c === 'redirect') return 'Your session may have expired. Reload the page and try again.';
  if (c === 'busy') return 'An export is already in progress on this page.';
  if (c === 'unsupported') return 'Open a conversation on this site, then try again.';
  if (c === 'list-bad-payload') return "Couldn't read your conversation list. Reload the page and try again.";
  return "Couldn't load your conversations. Reload the page and try again.";
}

/** Friendly start-error text. */
export function startErrorMessage(code) {
  const c = String(code || '');
  if (c === 'busy') return 'An export or list request is already running. Try again in a moment.';
  if (c === 'empty') return 'Select at least one conversation.';
  if (c === 'too-many') return 'You can export up to 500 conversations at a time.';
  if (c === 'unsupported') return 'Open a conversation on this site, then try again.';
  return "Couldn't start the export. Reload the page and try again.";
}

const FATAL = {
  auth: 'You seem to be signed out. Sign in, then try again.',
  'http-429': 'Too many requests. Wait a minute and try again.',
  'http-5xx': 'The site is having trouble right now. Try again in a few minutes.',
  network: "Couldn't reach the site. Check your connection and try again.",
  timeout: 'The site took too long to respond. Try again.',
};
/** Friendly text for a job that ended in `error`, from snapshot.code. Unknown or missing codes get the generic text. */
export function jobErrorMessage(code) {
  return FATAL[code] || 'The export stopped before it finished. Try again.';
}

export function redownloadMessage(code) {
  if (code === 'not-retained') return 'The file is no longer available. Run the export again.';
  return "Couldn't download the file again. Try the export again.";
}

/** Meaning of each per-item code, used only in Details. */
export const ITEM_CODE_HELP = {
  empty: 'no messages', auth: 'signed out', 'http-429': 'rate limited', 'http-5xx': 'server error', 'http-404': 'not found',
  'http-403': 'forbidden', 'bad-payload': 'unreadable', network: 'network error', timeout: 'timed out', 'too-large': 'too large', cancelled: 'cancelled',
};

/** Outcome view model for the summary. */
export function summaryFrom(s) {
  const base = { exported: s.exported, skipped: s.skipped, failed: s.failed, canRedownload: !!s.canRedownload, filename: s.filename };
  if (s.state === 'cancelled') return { ...base, kind: 'cancelled', outcome: `Stopped — ${s.exported} exported` };
  if (s.state === 'error') return { ...base, kind: 'error', outcome: jobErrorMessage(s.code) };
  const none = s.exported === 0;
  return { ...base, kind: none ? 'empty' : 'completed', outcome: none ? 'Nothing was exported, so no file was downloaded.' : `Exported ${s.exported} ${s.exported === 1 ? 'conversation' : 'conversations'}` };
}

/** Progress text, e.g. "12 / 40". */
export const progressText = (s) => `${s.done} / ${s.total}`;

/** Polite announcement text, throttled: every 10 items/10%, or on a state change. */
export function shouldAnnounce(prev, s) {
  if (!prev || prev.state !== s.state) return true;
  const step = Math.max(1, Math.ceil(s.total / 10));
  return Math.floor(s.done / step) !== Math.floor(prev.done / step);
}

// --- message / snapshot validation ----------------------------------------------------------------

const ID_RE = /^[\w-]{1,128}$/;
const JOB_RE = /^[\w-]{1,64}$/;
const CODE_RE = /^[\w-]{1,40}$/;
const clampInt = (v) => (Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** Normalise an untrusted snapshot, or return null. Does not check job/rev/sender. */
export function sanitizeSnapshot(snap) {
  if (!snap || typeof snap !== 'object' || !STATES.includes(snap.state)) return null;
  // Identity is validated, never truncated: a malformed or overlong jobId rejects the snapshot; only idle may have none.
  const jobId = typeof snap.jobId === 'string' && JOB_RE.test(snap.jobId) ? snap.jobId : null;
  if (snap.state !== 'idle' && !jobId) return null;
  if (snap.jobId != null && !jobId) return null;
  const total = clampInt(snap.total);
  const failures = [];
  if (Array.isArray(snap.failures)) {
    for (const f of snap.failures) {
      if (f && typeof f.id === 'string' && ID_RE.test(f.id) && typeof f.code === 'string' && CODE_RE.test(f.code)) failures.push({ id: f.id, code: f.code });
    }
  }
  return {
    jobId,
    rev: Number.isFinite(snap.rev) ? snap.rev : NaN,
    state: snap.state,
    total,
    done: Math.min(clampInt(snap.done), total),
    exported: clampInt(snap.exported),
    skipped: clampInt(snap.skipped),
    failed: clampInt(snap.failed),
    failures,
    filename: typeof snap.filename === 'string' ? snap.filename.slice(0, 256) : null,
    canRedownload: snap.canRedownload === true,
    code: typeof snap.code === 'string' && CODE_RE.test(snap.code) ? snap.code : null,
  };
}

/**
 * Validate a runtime message. ctx = {runtimeId, tabId, jobId, lastRev}; a null jobId means
 * "first snapshot after reattach" and is accepted for any job. Returns the sanitized snapshot or null.
 */
export function acceptMessage(msg, sender, ctx) {
  if (!sender || sender.id !== ctx.runtimeId) return null;
  if (!sender.tab || sender.tab.id !== ctx.tabId) return null;
  if (!msg || msg.type !== MESSAGE_TYPE) return null;
  const snap = sanitizeSnapshot(msg.snapshot);
  if (!snap) return null;
  if (ctx.jobId && snap.jobId !== ctx.jobId) return null;
  if (!(snap.rev > (ctx.lastRev ?? -1))) return null;
  return snap;
}
