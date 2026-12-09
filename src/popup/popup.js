import { findBulkProvider, providers } from '../core/registry.js';
import { serialize, makeFilename } from '../core/formatters.js';
import { contextFor, failureFrom, successFrom } from './view.js';
import {
  BULK_VERSION, BUSY_STATES, RELOAD_MESSAGE, TERMINAL_STATES, acceptMessage, buildStartArgs, displayTitle,
  exportLabel, filterItems, formatDate, ITEM_CODE_HELP, listErrorMessage, mergePage, progressText, redownloadMessage,
  sanitizeSnapshot, selectAllState, setAllFiltered, shouldAnnounce, startErrorMessage, summaryFrom, toggleOne,
} from './select-view.js';

const $ = (id) => document.getElementById(id);
const BUTTONS = ['md', 'json', 'jsonl'];
const FORMAT = { md: 'markdown', json: 'json', jsonl: 'jsonl' };

function download(text, filename, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function setBusy(busy) {
  $('actions').setAttribute('aria-busy', String(busy));
  BUTTONS.forEach((id) => { $(id).disabled = busy || !state.supported; });
}

/** kind: idle | progress | success | error */
function show(kind, { message = '', note = '', details = '' } = {}) {
  const s = $('status');
  s.dataset.kind = kind;
  s.querySelector('.progress').hidden = kind !== 'progress';
  s.querySelector('.result').hidden = kind !== 'success' && kind !== 'error';
  $('msg').textContent = message;
  $('note').textContent = note; $('note').hidden = !note;
  $('code').textContent = details; $('details').hidden = !details;
  $('details').open = false;
}

const state = {
  supported: false, tab: null, bulkProvider: null, ready: false, reload: false,
  items: [], nextOffset: null, listed: false, listing: false, loadOffset: 0, selected: new Set(), query: '', format: 'markdown',
  jobId: null, lastRev: -1, seq: 0, starting: false, announced: null, view: 'main',
};

function renderContext(ctx) {
  state.supported = ctx.supported;
  $('ctx-ready').hidden = !ctx.supported;
  $('ctx-empty').hidden = ctx.supported;
  if (ctx.supported) {
    $('provider').textContent = ctx.provider;
    $('title').textContent = ctx.title;
  } else {
    $('supported').replaceChildren(...ctx.providers.map((n) => Object.assign(document.createElement('li'), { textContent: n })));
  }
  setBusy(false);
}

async function exportAs(kind) {
  setBusy(true);
  show('progress');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!contextFor(tab, providers).supported) { renderContext(contextFor(tab, providers)); return show('idle'); }
    let result;
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      const res = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: () => globalThis.__aiChatExporter.run(),
      });
      result = res && res[0] && res[0].result;
    } catch (e) {
      return show('error', failureFrom(null, e));
    }
    if (!result || !result.ok) return show('error', failureFrom(result));
    const c = result.conversation;
    const { text, ext, mime } = serialize(c, FORMAT[kind]);
    download(text, makeFilename(c, ext), mime);
    show('success', successFrom(result.diagnostics, c.messages.length, kind));
  } catch (e) {
    show('error', failureFrom(null));
  } finally {
    setBusy(false);
  }
}

BUTTONS.forEach((id) => $(id).addEventListener('click', () => exportAs(id)));

// --- multi-select export -----------------------------------------------------------------------------
const VIEWS = ['main', 'select', 'progress', 'summary', 'reload'];
const METHODS = {
  version: () => globalThis.__aiChatExporter && globalThis.__aiChatExporter.version,
  listConversations: (a) => globalThis.__aiChatExporter.listConversations(a),
  startBulk: (a) => globalThis.__aiChatExporter.startBulk(a),
  bulkStatus: () => globalThis.__aiChatExporter.bulkStatus(),
  cancelBulk: () => globalThis.__aiChatExporter.cancelBulk(),
  redownload: () => globalThis.__aiChatExporter.redownload(),
  dismiss: () => globalThis.__aiChatExporter.dismiss(),
};
const FOCUS = { select: 'sel-search', progress: 'prog-cancel', summary: 'sum-done', reload: 'reload-back', main: 'open-select' };

function showView(name, { focus = true } = {}) {
  state.view = name;
  $('app').dataset.view = name;
  for (const v of VIEWS) $(`view-${v}`).hidden = v !== name;
  $('view-main').hidden = name !== 'main';
  let el = focus && $(FOCUS[name]);
  if (el && el.disabled) el = name === 'progress' ? $('prog-h') : null; // a disabled Cancel can't take focus
  if (el && !el.hidden) el.focus();
}

const run = async (name, arg) => {
  const [r] = await chrome.scripting.executeScript({ target: { tabId: state.tab.id }, func: METHODS[name], args: arg === undefined ? [] : [arg] });
  return r && r.result;
};

/** Inject the content script once and check the engine version; returns false if the page needs a reload. */
async function ensureEngine() {
  if (state.reload) return false;
  if (state.ready) return true;
  await chrome.scripting.executeScript({ target: { tabId: state.tab.id }, files: ['content.js'] });
  if ((await run('version')) !== BULK_VERSION) { state.reload = true; return false; }
  state.ready = true;
  return true;
}

/** Call an engine method. Always resolves to {ok:false, code} on failure; sets state.reload when needed. */
async function call(name, arg) {
  try {
    if (!(await ensureEngine())) return { ok: false, code: 'reload-required' };
    const r = await run(name, arg);
    if (!r || typeof r !== 'object') return { ok: false, code: 'unexpected' };
    if (r.code === 'reload-required') state.reload = true;
    return r;
  } catch {
    return { ok: false, code: 'unexpected' };
  }
}

const showReload = () => { $('reload-msg').textContent = RELOAD_MESSAGE; showView('reload'); };

// List
function renderList() {
  const filtered = filterItems(state.items, state.query);
  const rows = filtered.map((it) => {
    const li = document.createElement('li'); li.className = 'row';
    const label = document.createElement('label');
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = state.selected.has(it.id); cb.dataset.id = it.id;
    const t = document.createElement('span'); t.className = 't'; t.textContent = displayTitle(it);
    const d = document.createElement('span'); d.className = 'd'; d.textContent = formatDate(it.updateTime);
    label.append(cb, t, d); li.append(label);
    return li;
  });
  $('sel-list').replaceChildren(...rows);
  const empty = $('sel-empty');
  const none = state.listed && !filtered.length && $('sel-error').hidden;
  empty.hidden = !none;
  if (none) empty.textContent = state.items.length ? 'No loaded conversations match.' : 'No conversations found.';
  renderControls(filtered);
}

function renderControls(filtered = filterItems(state.items, state.query)) {
  const a = selectAllState(filtered, state.selected);
  const all = $('sel-all'); all.checked = a.checked; all.indeterminate = a.indeterminate; all.disabled = a.disabled;
  const n = state.selected.size;
  $('sel-count').textContent = `${n} selected`;
  const b = $('sel-export'); b.textContent = exportLabel(n); b.disabled = n === 0 || state.starting;
  $('sel-back').disabled = state.starting;
  const more = $('sel-more'); more.hidden = state.nextOffset === null; more.disabled = state.listing;
  more.textContent = state.listing ? 'Loading…' : 'Load more';
}

async function loadList(offset) {
  if (state.listing) return;
  state.listing = true; state.loadOffset = offset;
  $('sel-error').hidden = true;
  renderControls();
  const r = await call('listConversations', { offset });
  state.listing = false;
  if (r.code === 'reload-required') return showReload();
  if (!r.ok || !Array.isArray(r.items)) {
    $('sel-error-msg').textContent = listErrorMessage(r.code);
    $('sel-error-code').textContent = String(r.code || 'unexpected');
    $('sel-error').hidden = false;
    state.listed = state.items.length > 0 || state.listed;
    return renderList();
  }
  state.items = offset === 0 ? mergePage([], r.items) : mergePage(state.items, r.items);
  state.nextOffset = Number.isInteger(r.nextOffset) ? r.nextOffset : null;
  state.listed = true;
  renderList();
}

async function openSelect() {
  if (!state.bulkProvider) return;
  if (state.reload) return showReload();
  showView('select');
  if (!state.listed && !state.listing) await loadList(0);
}

function resetSelect() {
  Object.assign(state, { items: [], nextOffset: null, listed: false, listing: false, selected: new Set(), query: '' });
  $('sel-search').value = '';
  $('sel-error').hidden = true; $('sel-start-error').hidden = true;
  renderList();
}

async function startExport() {
  if (state.starting) return;
  state.starting = true; state.seq++;
  const args = buildStartArgs(state.items, state.selected, state.format);
  $('sel-start-error').hidden = true;
  renderControls();
  const r = await call('startBulk', args);
  state.starting = false;
  if (r.code === 'reload-required') return showReload();
  if (!r.ok) {
    $('sel-start-error').textContent = startErrorMessage(r.code); $('sel-start-error').hidden = false;
    return renderControls();
  }
  // Snapshots for this job may already have been accepted (running or even terminal): keep them.
  if (state.jobId === null) state.jobId = r.jobId;
  if (state.view === 'select') { state.announced = null; renderProgress({ state: 'running', done: 0, total: args.items.length }); }
  await syncStatus();
}

// Progress / summary
function renderProgress(s) {
  const bar = $('prog-bar');
  bar.max = Math.max(1, s.total); bar.value = Math.min(s.done, bar.max);
  $('prog-text').textContent = progressText(s);
  const cancelling = s.state === 'cancelling';
  const btn = $('prog-cancel');
  btn.textContent = cancelling ? 'Cancelling…' : 'Cancel'; btn.disabled = cancelling;
  $('prog-note').textContent = cancelling ? 'Stopping… finished conversations will be kept.' : 'Keep this page open until it finishes.';
  if (shouldAnnounce(state.announced, s)) {
    $('prog-live').textContent = cancelling ? 'Cancelling export' : `Exported ${s.done} of ${s.total} conversations`;
    state.announced = { state: s.state, done: s.done };
  }
  if (state.view !== 'progress') showView('progress');
}

function renderSummary(snap) {
  const v = summaryFrom(snap);
  $('sum-box').dataset.kind = v.kind === 'error' ? 'error' : v.kind === 'completed' ? 'completed' : 'neutral';
  $('sum-outcome').textContent = v.outcome;
  $('sum-exported').textContent = String(v.exported);
  $('sum-skipped').textContent = String(v.skipped);
  $('sum-failed').textContent = String(v.failed);
  const file = $('sum-file'); file.textContent = v.filename && v.exported ? `File: ${v.filename}` : ''; file.hidden = !file.textContent;
  const lines = snap.failures.map((f) => `${f.id} — ${f.code}`);
  const codes = [...new Set(snap.failures.map((f) => f.code))].filter((c) => ITEM_CODE_HELP[c]).map((c) => `${c}: ${ITEM_CODE_HELP[c]}`);
  $('sum-code').textContent = [...lines, ...(codes.length ? ['', ...codes] : [])].join('\n');
  $('sum-details').hidden = !lines.length;
  $('sum-redl').hidden = !v.canRedownload;
  $('sum-redl-error').hidden = true;
  if (state.view !== 'summary') showView('summary');
}

/** One document-wide `rev` ordering for pushes and pulls: a snapshot is accepted only if rev > lastRev. */
function applySnapshot(snap) {
  if (!(snap.rev > state.lastRev)) return false;
  state.lastRev = snap.rev; state.jobId = snap.jobId;
  if (snap.state !== 'idle') state.starting = false;
  if (BUSY_STATES.includes(snap.state)) renderProgress(snap);
  else if (TERMINAL_STATES.includes(snap.state)) renderSummary(snap);
  else if (state.view === 'progress' || state.view === 'summary') showView('main');
  return true;
}

/** Pull the current status. Dropped if a later action (start, cancel, dismiss) superseded it; stale revs are rejected. */
async function syncStatus() {
  const mine = state.seq;
  const snap = sanitizeSnapshot(await call('bulkStatus'));
  if (!snap || mine !== state.seq) return null;
  applySnapshot(snap);
  return snap;
}

function onMessage(msg, sender) {
  const snap = acceptMessage(msg, sender, {
    runtimeId: globalThis.chrome.runtime.id, tabId: state.tab ? state.tab.id : null, jobId: state.jobId, lastRev: state.lastRev,
  });
  if (snap) applySnapshot(snap);
}

async function cancel() {
  $('prog-cancel').disabled = true; state.seq++;
  await call('cancelBulk');
  await syncStatus();
}

async function redownload() {
  const r = await call('redownload');
  const e = $('sum-redl-error');
  if (r.ok) { e.hidden = true; return; }
  e.textContent = redownloadMessage(r.code); e.hidden = false;
}

async function done() {
  state.seq++;
  const r = await call('dismiss');
  if (!r.ok && r.code === 'busy') return syncStatus();
  state.jobId = null; state.announced = null; // lastRev is per document and is kept
  resetSelect();
  showView('main');
}

function wireSelect() {
  $('open-select').addEventListener('click', openSelect);
  $('sel-back').addEventListener('click', () => showView('main'));
  $('reload-back').addEventListener('click', () => showView('main'));
  $('sel-retry').addEventListener('click', () => loadList(state.loadOffset));
  $('sel-more').addEventListener('click', () => state.nextOffset !== null && loadList(state.nextOffset));
  $('sel-search').addEventListener('input', (e) => { state.query = e.target.value; renderList(); });
  $('sel-search').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  $('sel-all').addEventListener('change', (e) => {
    state.selected = setAllFiltered(state.selected, filterItems(state.items, state.query), e.target.checked);
    renderList();
  });
  $('sel-list').addEventListener('change', (e) => {
    const id = e.target && e.target.dataset && e.target.dataset.id;
    if (!id) return;
    state.selected = toggleOne(state.selected, id, e.target.checked);
    renderControls();
  });
  for (const r of document.querySelectorAll('input[name="fmt"]')) r.addEventListener('change', (e) => { if (e.target.checked) state.format = e.target.value; });
  $('sel-export').addEventListener('click', startExport);
  $('prog-cancel').addEventListener('click', cancel);
  $('sum-redl').addEventListener('click', redownload);
  $('sum-done').addEventListener('click', done);
}
wireSelect();

// Register the progress listener FIRST, then look at the tab, then ask the engine what it is doing.
if (globalThis.chrome && chrome.runtime && chrome.runtime.onMessage) chrome.runtime.onMessage.addListener(onMessage);

// Opening the popup makes no network request. URL and title come from the tab itself; on a bulk-capable
// page it only asks the engine for its status, to reattach to a running or finished export.
(async () => {
  let tab;
  try { [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); } catch { /* treated as unsupported */ }
  state.tab = tab || null;
  state.bulkProvider = findBulkProvider(tab && tab.url, providers);
  const ctx = contextFor(tab, providers);
  renderContext(ctx);
  const entry = $('bulk-entry'), btn = $('open-select');
  entry.hidden = !state.bulkProvider;
  // No conversation open: single export is disabled, so the entry is the full-width secondary action.
  entry.className = btn.className = '';
  entry.classList.add(ctx.supported ? 'more' : 'actions'); btn.classList.add(...(ctx.supported ? ['link'] : ['btn', 'secondary']));
  if (state.bulkProvider) {
    btn.disabled = true; // interactive only once the reattach status has resolved
    try { await syncStatus(); } finally { btn.disabled = false; }
  }
})();
