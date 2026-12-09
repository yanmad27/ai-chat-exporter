import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findBulkProvider, providers } from '../src/core/registry.js';
import * as V from '../src/popup/select-view.js';

const read = (f) => readFileSync(join(process.cwd(), 'src/popup', f), 'utf8');
const OK = 'https://chatgpt.com/c/abc-123';
const item = (n, extra = {}) => ({ id: `id-${n}`, title: `Title ${n}`, createTime: null, updateTime: `2026-01-${String(n % 28 + 1).padStart(2, '0')}T10:00:00Z`, ...extra });
const items = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => item(a + i));
const snap = (o = {}) => ({ jobId: 'j1', rev: 5, state: 'running', done: 3, total: 10, exported: 3, skipped: 0, failed: 0, failures: [], filename: null, canRedownload: false, ...o });

describe('pure view model', () => {
  it('registry findBulkProvider: entry only for bulk providers, on any path of the origin', () => {
    expect(findBulkProvider('https://chatgpt.com/', providers)).toBe(providers[0]);
    expect(findBulkProvider('https://chatgpt.com/c/abc-123', providers)).toBe(providers[0]);
    expect(findBulkProvider('https://example.com/', providers)).toBeNull();
    expect(findBulkProvider(undefined, providers)).toBeNull();
    expect(findBulkProvider('u', [{ matches: () => true }])).toBeNull();
  });

  it('mergePage dedupes by id and keeps order; drops invalid rows', () => {
    const a = V.mergePage([], items(1, 3));
    const b = V.mergePage(a, [...items(3, 5), null, { title: 'no id' }]);
    expect(b.map((i) => i.id)).toEqual(['id-1', 'id-2', 'id-3', 'id-4', 'id-5']);
  });

  it('filters by title, case-insensitively, over loaded items', () => {
    const l = [item(1, { title: 'Hiking Trip' }), item(2, { title: 'tax notes' }), item(3, { title: '' })];
    expect(V.filterItems(l, 'HIK').map((i) => i.id)).toEqual(['id-1']);
    expect(V.filterItems(l, '  ')).toBe(l);
    expect(V.filterItems(l, 'untitled').map((i) => i.id)).toEqual(['id-3']);
  });

  it('selection persists across filter; select-all-loaded applies to filtered with indeterminate', () => {
    const l = items(1, 6);
    let sel = V.toggleOne(new Set(), 'id-1', true);
    const filtered = V.filterItems(l.map((i, n) => ({ ...i, title: n < 3 ? `cat ${n}` : `dog ${n}` })), 'cat');
    expect(V.selectAllState(filtered, sel)).toEqual({ checked: false, indeterminate: true, disabled: false });
    sel = V.setAllFiltered(sel, filtered, true);
    expect(V.selectAllState(filtered, sel).checked).toBe(true);
    sel = V.toggleOne(sel, 'id-6', true); // outside the filter
    sel = V.setAllFiltered(sel, filtered, false);
    expect([...sel]).toEqual(['id-6']);
    expect(V.selectAllState([], sel).disabled).toBe(true);
  });

  it('startBulk args are exactly {id,title,updateTime} in list order, with the chosen format', () => {
    const l = items(1, 4);
    expect(V.buildStartArgs(l, new Set(['id-3', 'id-1']), 'json')).toEqual({
      items: [{ id: 'id-1', title: 'Title 1', updateTime: l[0].updateTime }, { id: 'id-3', title: 'Title 3', updateTime: l[2].updateTime }],
      format: 'json',
    });
    expect(V.buildStartArgs(l, new Set(['id-1']), 'whatever').format).toBe('markdown');
  });

  it('formats dates and falls back to an em dash', () => {
    expect(V.formatDate(null)).toBe('—');
    expect(V.formatDate('garbage')).toBe('—');
    expect(V.formatDate('2026-03-05T12:00:00Z', 'en-US')).toMatch(/Mar 5, 2026/);
  });

  it('list error codes map to friendly messages that never contain the code', () => {
    const codes = ['list-bad-payload', 'bad-request', 'unsupported', 'busy', 'auth', 'http-429', 'http-503', 'network', 'timeout', 'redirect', 'unexpected'];
    const msgs = new Set(codes.map(V.listErrorMessage));
    expect(msgs.size).toBeGreaterThan(7);
    for (const c of codes) expect(V.listErrorMessage(c)).not.toContain(c);
    expect(V.listErrorMessage('auth')).toMatch(/signed out/);
    expect(V.listErrorMessage('http-429')).toMatch(/Too many/);
    expect(V.listErrorMessage('???')).toMatch(/Reload the page/);
  });

  it('job error and redownload maps', () => {
    expect(V.jobErrorMessage('auth')).toMatch(/signed out/);
    expect(V.jobErrorMessage('http-429')).toMatch(/Too many/);
    expect(V.jobErrorMessage(null)).toMatch(/stopped before it finished/);
    expect(V.jobErrorMessage('zip-failed')).toMatch(/stopped before it finished/);
    expect(V.sanitizeSnapshot(snap({ code: 'bad code' })).code).toBeNull();
    expect(V.sanitizeSnapshot(snap({ code: 'auth' })).code).toBe('auth');
    expect(V.redownloadMessage('not-retained')).toMatch(/no longer available/);
    expect(V.redownloadMessage('download-failed')).toMatch(/Couldn't download/);
    expect(V.startErrorMessage('too-many')).toMatch(/500/);
  });

  it('summary outcomes', () => {
    expect(V.summaryFrom(snap({ state: 'cancelled', exported: 4 })).outcome).toBe('Stopped — 4 exported');
    expect(V.summaryFrom(snap({ state: 'completed', exported: 0 })).kind).toBe('empty');
    expect(V.summaryFrom(snap({ state: 'completed', exported: 1 })).outcome).toBe('Exported 1 conversation');
    expect(V.summaryFrom(snap({ state: 'error' })).kind).toBe('error');
  });

  it('announcements are throttled', () => {
    const base = { state: 'running', done: 0, total: 40 };
    expect(V.shouldAnnounce(null, base)).toBe(true);
    expect(V.shouldAnnounce(base, { ...base, done: 1 })).toBe(false);
    expect(V.shouldAnnounce(base, { ...base, done: 4 })).toBe(true);
    expect(V.shouldAnnounce(base, { ...base, state: 'cancelling' })).toBe(true);
  });
});

describe('message validator', () => {
  const ctx = { runtimeId: 'ext', tabId: 7, jobId: 'j1', lastRev: 4 };
  const sender = { id: 'ext', tab: { id: 7 } };
  const msg = (s = snap()) => ({ type: 'aiChatExporter/bulk', snapshot: s });

  it('accepts a valid message', () => expect(V.acceptMessage(msg(), sender, ctx)).toMatchObject({ jobId: 'j1', rev: 5, state: 'running', done: 3, total: 10 }));
  it('rejects wrong sender id, missing tab, wrong tab', () => {
    expect(V.acceptMessage(msg(), { id: 'other', tab: { id: 7 } }, ctx)).toBeNull();
    expect(V.acceptMessage(msg(), { id: 'ext' }, ctx)).toBeNull();
    expect(V.acceptMessage(msg(), { id: 'ext', tab: { id: 8 } }, ctx)).toBeNull();
    expect(V.acceptMessage(msg(), undefined, ctx)).toBeNull();
  });
  it('rejects wrong type or missing snapshot', () => {
    expect(V.acceptMessage({ type: 'x', snapshot: snap() }, sender, ctx)).toBeNull();
    expect(V.acceptMessage({ type: 'aiChatExporter/bulk' }, sender, ctx)).toBeNull();
    expect(V.acceptMessage(null, sender, ctx)).toBeNull();
  });
  it('rejects another job, accepts any job when none is known yet', () => {
    expect(V.acceptMessage(msg(snap({ jobId: 'j2' })), sender, ctx)).toBeNull();
    expect(V.acceptMessage(msg(snap({ jobId: 'j2' })), sender, { ...ctx, jobId: null, lastRev: -1 })).not.toBeNull();
  });
  it('ignores stale or equal rev and non-numeric rev', () => {
    expect(V.acceptMessage(msg(snap({ rev: 4 })), sender, ctx)).toBeNull();
    expect(V.acceptMessage(msg(snap({ rev: 1 })), sender, ctx)).toBeNull();
    expect(V.acceptMessage(msg(snap({ rev: '9' })), sender, ctx)).toBeNull();
    expect(V.acceptMessage(msg(snap({ rev: 0 })), sender, { ...ctx, jobId: null, lastRev: -1 })).not.toBeNull();
  });
  it('rejects a state outside the enum', () => {
    expect(V.acceptMessage(msg(snap({ state: 'hacked' })), sender, ctx)).toBeNull();
    expect(V.acceptMessage(msg(snap({ state: undefined })), sender, ctx)).toBeNull();
  });
  it('clamps numbers to non-negative integers with done <= total', () => {
    const s = V.acceptMessage(msg(snap({ done: 99, total: 10.9, exported: -5, skipped: NaN, failed: Infinity })), sender, ctx);
    expect(s).toMatchObject({ total: 10, done: 10, exported: 0, skipped: 0, failed: 0 });
    expect(V.acceptMessage(msg(snap({ done: '3', total: null })), sender, ctx)).toMatchObject({ done: 0, total: 0 });
  });
  it('drops failures with invalid ids or codes', () => {
    const failures = [
      { id: 'ok-1_a', code: 'http-404' }, { id: '<img>', code: 'auth' }, { id: 'a'.repeat(129), code: 'auth' },
      { id: 'fine', code: 'x'.repeat(41) }, { id: 'fine', code: 'bad code' }, { id: 5, code: 'auth' }, null, { id: '', code: 'auth' },
    ];
    expect(V.acceptMessage(msg(snap({ failures })), sender, ctx).failures).toEqual([{ id: 'ok-1_a', code: 'http-404' }]);
    expect(V.acceptMessage(msg(snap({ failures: 'nope' })), sender, ctx).failures).toEqual([]);
  });
});

// --- DOM ---
const $ = (id) => document.getElementById(id);
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Mount the popup against a fake engine. `engine` methods may be overridden per test. */
async function mount({ tab = { id: 7, url: OK, title: 'Trip' }, version = 'bulk-1', engine = {} } = {}) {
  vi.resetModules();
  document.documentElement.innerHTML = read('popup.html').replace(/<script[^>]*><\/script>/, '').replace(/<\/?(html|head|body)[^>]*>/g, '');
  const calls = [];
  const listeners = [];
  const eng = {
    version,
    listConversations: vi.fn(async ({ offset }) => (offset === 0 ? { ok: true, items: items(1, 5), nextOffset: 5 } : { ok: true, items: items(5, 8), nextOffset: null })),
    startBulk: vi.fn(async () => ({ ok: true, jobId: 'j1' })),
    bulkStatus: vi.fn(() => snap({ state: 'idle', jobId: null, rev: 0, done: 0, total: 0 })),
    cancelBulk: vi.fn(() => ({ ok: true })),
    redownload: vi.fn(() => ({ ok: true })),
    dismiss: vi.fn(() => ({ ok: true })),
    ...engine,
  };
  globalThis.__aiChatExporter = eng; // executeScript mock runs funcs in this realm
  globalThis.chrome = {
    runtime: { id: 'ext', onMessage: { addListener: (fn) => { listeners.push(fn); calls.push('listener'); } } },
    tabs: { query: vi.fn(async () => [tab]) },
    scripting: {
      executeScript: vi.fn(async (o) => {
        calls.push(o.files ? 'inject' : o.func.toString().match(/__aiChatExporter\.(\w+)/)[1]);
        if (o.files) return [];
        return [{ result: await o.func(...(o.args || [])) }];
      }),
    },
  };
  await import('../src/popup/popup.js');
  await vi.waitFor(() => expect(globalThis.chrome.tabs.query).toHaveBeenCalled());
  await tick(); await tick();
  const push = (s, sender = { id: 'ext', tab: { id: 7 } }) => listeners.forEach((l) => l({ type: 'aiChatExporter/bulk', snapshot: s }, sender));
  return { eng, calls, push, listeners };
}
const openSelect = async () => { $('open-select').click(); await vi.waitFor(() => expect($('sel-list').children.length).toBeGreaterThan(0)); };
const rows = () => [...$('sel-list').querySelectorAll('li')];
const check = (i, on = true) => { const cb = rows()[i].querySelector('input'); cb.checked = on; cb.dispatchEvent(new Event('change', { bubbles: true })); };
const view = () => document.getElementById('app').dataset.view;

beforeEach(() => { document.body.innerHTML = ''; delete globalThis.__aiChatExporter; });

describe('select view', () => {
  it('entry button shows on a bulk provider page and is hidden on unsupported sites', async () => {
    await mount();
    expect($('bulk-entry').hidden).toBe(false);
    expect($('md').disabled).toBe(false); // single export unchanged
    await mount({ tab: { id: 7, url: 'https://example.com/' } });
    expect($('bulk-entry').hidden).toBe(true);
  });

  it('registers the listener before injecting or reading status', async () => {
    const { calls } = await mount();
    expect(calls.slice(0, 4)).toEqual(['listener', 'inject', 'version', 'bulkStatus']);
  });

  it('loads the list, merges load-more with dedupe, filters, and persists the selection', async () => {
    const { eng } = await mount();
    await openSelect();
    expect(eng.listConversations).toHaveBeenCalledWith({ offset: 0 });
    expect(rows()).toHaveLength(5);
    expect(rows()[0].querySelector('.t').textContent).toBe('Title 1');
    expect($('sel-more').hidden).toBe(false);
    check(0); check(1);
    expect($('sel-count').textContent).toBe('2 selected');
    expect($('sel-all').indeterminate).toBe(true);
    $('sel-more').click();
    await vi.waitFor(() => expect(rows()).toHaveLength(8)); // id-5 deduped
    expect(eng.listConversations).toHaveBeenLastCalledWith({ offset: 5 });
    expect($('sel-more').hidden).toBe(true);
    expect(rows()[0].querySelector('input').checked).toBe(true);
    $('sel-search').value = 'TITLE 7'; $('sel-search').dispatchEvent(new Event('input'));
    expect(rows()).toHaveLength(1);
    expect($('sel-count').textContent).toBe('2 selected'); // persists while filtered out
    $('sel-all').checked = true; $('sel-all').dispatchEvent(new Event('change'));
    expect($('sel-count').textContent).toBe('3 selected');
    $('sel-search').value = ''; $('sel-search').dispatchEvent(new Event('input'));
    expect(rows()).toHaveLength(8);
    expect($('sel-all').indeterminate).toBe(true);
    expect($('sel-export').textContent).toBe('Export 3 as .zip');
  });

  it('export is disabled at 0, Enter in search does not submit, and startBulk gets exact args', async () => {
    const { eng } = await mount({ engine: { bulkStatus: vi.fn(() => snap({ rev: 1 })) } });
    await openSelect();
    expect($('sel-export').disabled).toBe(true);
    const ev = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    $('sel-search').dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    check(2); check(0);
    document.querySelector('input[value="json"]').checked = true;
    document.querySelector('input[value="json"]').dispatchEvent(new Event('change', { bubbles: true }));
    $('sel-export').click();
    await vi.waitFor(() => expect(eng.startBulk).toHaveBeenCalled());
    expect(eng.startBulk.mock.calls[0][0]).toEqual({
      items: [{ id: 'id-1', title: 'Title 1', updateTime: items(1, 1)[0].updateTime }, { id: 'id-3', title: 'Title 3', updateTime: items(3, 3)[0].updateTime }],
      format: 'json',
    });
    await vi.waitFor(() => expect(view()).toBe('progress'));
  });

  it('renders titles as text only (no markup injection)', async () => {
    await mount({ engine: { listConversations: async () => ({ ok: true, items: [item(1, { title: '<img src=x onerror=alert(1)>' })], nextOffset: null }) } });
    await openSelect();
    expect(rows()[0].querySelector('.t').textContent).toBe('<img src=x onerror=alert(1)>');
    expect($('sel-list').querySelector('img')).toBeNull();
  });

  it('list errors show a friendly message with the code in Details, and Retry reloads', async () => {
    let fail = true;
    const { eng } = await mount({ engine: { listConversations: vi.fn(async () => (fail ? { ok: false, code: 'http-429' } : { ok: true, items: items(1, 2), nextOffset: null })) } });
    $('open-select').click();
    await vi.waitFor(() => expect($('sel-error').hidden).toBe(false));
    expect($('sel-error-msg').textContent).toBe('Too many requests. Wait a minute and try again.');
    expect($('sel-error-code').textContent).toBe('http-429');
    fail = false;
    $('sel-retry').click();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect($('sel-error').hidden).toBe(true);
    expect(eng.listConversations).toHaveBeenCalledTimes(2);
  });

  it('reload-required: a stale or missing version shows the reload message and calls no bulk methods', async () => {
    for (const engine of [{ version: undefined }, { version: 'bulk-0' }]) {
      const { eng } = await mount({ engine });
      $('open-select').click();
      await vi.waitFor(() => expect(view()).toBe('reload'));
      expect($('reload-msg').textContent).toBe('Reload this page to use the new version');
      for (const m of ['listConversations', 'startBulk', 'bulkStatus']) expect(eng[m]).not.toHaveBeenCalled();
    }
  });

  it('reload-required returned by a method shows the reload message', async () => {
    await mount({ engine: { listConversations: async () => ({ ok: false, code: 'reload-required' }) } });
    $('open-select').click();
    await vi.waitFor(() => expect(view()).toBe('reload'));
  });
});

describe('progress and summary', () => {
  const IDLE = () => snap({ state: 'idle', jobId: null, rev: 0, done: 0, total: 0 });
  /** The engine reports idle until startBulk is called, then `after`. */
  const engineFor = (after, extra = {}) => {
    let started = false;
    return { startBulk: vi.fn(async () => { started = true; return { ok: true, jobId: 'j1' }; }), bulkStatus: vi.fn(() => (started ? after : IDLE())), ...extra };
  };
  async function startJob(opts) {
    if (opts && opts.after) opts = { engine: engineFor(opts.after, opts.extra) };
    const m = await mount(opts);
    await openSelect(); check(0);
    $('sel-export').click();
    await vi.waitFor(() => expect(view()).toBe('progress'));
    return m;
  }

  it('shows "12 / 40", throttles announcements, cancels, and ends in a summary with Details and Done', async () => {
    const m = await startJob({ after: snap({ rev: 1, done: 0, total: 40 }) });
    m.push(snap({ rev: 2, done: 12, total: 40 }));
    expect($('prog-text').textContent).toBe('12 / 40');
    expect($('prog-bar').value).toBe(12); expect($('prog-bar').max).toBe(40);
    expect($('prog-live').getAttribute('aria-live') ?? $('prog-live').getAttribute('role')).toBeTruthy();
    const live = $('prog-live').textContent;
    m.push(snap({ rev: 3, done: 13, total: 40 }));
    expect($('prog-text').textContent).toBe('13 / 40');
    expect($('prog-live').textContent).toBe(live); // 12 -> 13 not announced
    m.push(snap({ rev: 4, state: 'cancelling', done: 13, total: 40 }));
    expect($('prog-cancel').textContent).toBe('Cancelling…');
    expect($('prog-note').textContent).toBe('Stopping… finished conversations will be kept.');
    expect($('prog-cancel').disabled).toBe(true);
    m.push(snap({ rev: 5, state: 'completed', done: 40, total: 40, exported: 36, skipped: 2, failed: 2, failures: [{ id: 'abc-1', code: 'http-404' }, { id: 'abc-2', code: 'empty' }], filename: 'chats.zip', canRedownload: true }));
    expect(view()).toBe('summary');
    expect([$('sum-exported'), $('sum-skipped'), $('sum-failed')].map((e) => e.textContent)).toEqual(['36', '2', '2']);
    expect($('sum-outcome').textContent).toBe('Exported 36 conversations');
    expect($('sum-details').hidden).toBe(false);
    expect($('sum-code').textContent).toContain('abc-1 — http-404');
    expect($('sum-redl').hidden).toBe(false);
    $('sum-done').click();
    await vi.waitFor(() => expect(view()).toBe('main'));
    expect(m.eng.dismiss).toHaveBeenCalled();
  });

  it('Cancel calls cancelBulk', async () => {
    const m = await startJob({ after: snap({ rev: 1 }) });
    $('prog-cancel').click();
    await vi.waitFor(() => expect(m.eng.cancelBulk).toHaveBeenCalledTimes(1));
  });

  it('cancelled summary reads "Stopped — N exported"; nothing exported says so and has no download', async () => {
    const m = await startJob({ after: snap({ rev: 1 }) });
    m.push(snap({ rev: 2, state: 'cancelled', exported: 4, canRedownload: true, filename: 'a.zip' }));
    expect($('sum-outcome').textContent).toBe('Stopped — 4 exported');
    m.push(snap({ rev: 3, state: 'completed', exported: 0, skipped: 3 }));
    expect($('sum-outcome').textContent).toMatch(/Nothing was exported/);
    expect($('sum-redl').hidden).toBe(true);
  });

  it('error state shows a friendly message; Download again handles not-retained', async () => {
    const m = await startJob({ after: snap({ rev: 1 }), extra: { redownload: vi.fn(() => ({ ok: false, code: 'not-retained' })) } });
    m.push(snap({ rev: 2, state: 'error', code: 'auth', failures: [{ id: 'x1', code: 'http-404' }], canRedownload: true }));
    expect($('sum-outcome').textContent).toMatch(/signed out/);
    expect($('sum-box').dataset.kind).toBe('error');
    $('sum-redl').click();
    await vi.waitFor(() => expect($('sum-redl-error').hidden).toBe(false));
    expect($('sum-redl-error').textContent).toBe('The file is no longer available. Run the export again.');
  });

  it('ignores invalid pushed messages (sender, tab, stale rev, other job)', async () => {
    const m = await startJob({ after: snap({ rev: 4, done: 1, total: 40 }) });
    m.push(snap({ rev: 9, done: 30, total: 40 }), { id: 'evil', tab: { id: 7 } });
    m.push(snap({ rev: 9, done: 30, total: 40 }), { id: 'ext', tab: { id: 99 } });
    m.push(snap({ rev: 3, done: 30, total: 40 }));
    m.push(snap({ rev: 9, done: 30, total: 40, jobId: 'other' }));
    expect($('prog-text').textContent).toBe('1 / 40');
    m.push(snap({ rev: 10, done: 30, total: 40 }));
    expect($('prog-text').textContent).toBe('30 / 40');
  });

  it('summary renders failure ids and filename as text only', async () => {
    const m = await startJob({ after: snap({ rev: 1 }) });
    m.push(snap({ rev: 2, state: 'completed', exported: 1, failures: [{ id: 'a-1', code: 'auth' }], filename: '<img src=x onerror=1>.zip', canRedownload: true }));
    expect($('sum-file').textContent).toContain('<img');
    expect(document.querySelector('#view-summary img')).toBeNull();
  });
});

describe('reattach on open', () => {
  const status = (o) => ({ engine: { bulkStatus: vi.fn(() => snap(o)) } });
  it('running -> progress', async () => {
    await mount(status({ state: 'running', done: 12, total: 40 }));
    expect(view()).toBe('progress'); expect($('prog-text').textContent).toBe('12 / 40');
  });
  it('cancelling -> progress with Cancelling…', async () => {
    await mount(status({ state: 'cancelling' }));
    expect(view()).toBe('progress'); expect($('prog-cancel').textContent).toBe('Cancelling…');
  });
  for (const state of ['completed', 'cancelled', 'error']) {
    it(`${state} -> summary`, async () => {
      await mount(status({ state, exported: 2, canRedownload: true, filename: 'a.zip' }));
      expect(view()).toBe('summary'); expect($('sum-redl').hidden).toBe(false);
    });
  }
  it('idle -> main; a first snapshot of any job is accepted after reattach', async () => {
    const m = await mount(status({ state: 'idle', jobId: null, rev: 0 }));
    expect(view()).toBe('main');
    m.push(snap({ jobId: 'zzz', rev: 1, done: 2, total: 5 }));
    expect(view()).toBe('progress');
  });
  it('home page of a supported origin shows the entry and reattaches (injects, reads status)', async () => {
    const m = await mount({ tab: { id: 7, url: 'https://chatgpt.com/', title: 'Home' } });
    expect($('bulk-entry').hidden).toBe(false);
    expect(m.calls.slice(0, 4)).toEqual(['listener', 'inject', 'version', 'bulkStatus']);
  });
  it('unsupported tab makes no engine calls', async () => {
    const m = await mount({ tab: { id: 7, url: 'https://example.com/' } });
    expect(m.calls).toEqual(['listener']);
    expect(globalThis.chrome.scripting.executeScript).not.toHaveBeenCalled();
  });
});

it('no provider name is hard-coded in the new popup files', () => {
  for (const f of ['select-view.js', 'popup.js', 'popup.html']) expect(read(f)).not.toMatch(/chatgpt|openai/i);
});

it('popup code never uses innerHTML', () => {
  for (const f of ['select-view.js', 'popup.js']) expect(read(f)).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML/);
});

// --- popup wiring: ordering, start guard, focus, entry placement ---
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
const IDLE0 = () => snap({ state: 'idle', jobId: null, rev: 0, done: 0, total: 0 });

describe('popup wiring', () => {
  it('a delayed status pull for an old job cannot overwrite a newer pushed snapshot', async () => {
    const d = deferred();
    let calls = 0;
    const m = await mount({ engine: { bulkStatus: vi.fn(() => (++calls === 1 ? d.promise : IDLE0())) } });
    expect($('open-select').disabled).toBe(true); // not interactive until the reattach status resolves
    m.push(snap({ jobId: 'j2', rev: 10, done: 7, total: 20 }));
    expect($('prog-text').textContent).toBe('7 / 20');
    d.resolve(snap({ jobId: 'j1', rev: 3, state: 'completed', exported: 1 })); // stale, other job
    await vi.waitFor(() => expect($('open-select').disabled).toBe(false));
    expect(view()).toBe('progress'); expect($('prog-text').textContent).toBe('7 / 20');
    m.push(snap({ jobId: 'j2', rev: 10, done: 9, total: 20 })); // equal rev is stale too
    expect($('prog-text').textContent).toBe('7 / 20');
  });

  it('snapshots accepted before the startBulk response are kept (running or terminal)', async () => {
    const d = deferred(); let started = false;
    const m = await mount({ engine: { startBulk: vi.fn(() => { started = true; return d.promise; }), bulkStatus: vi.fn(() => (started ? snap({ rev: 2, done: 1, total: 1 }) : IDLE0())) } });
    await openSelect(); check(0);
    $('sel-export').click();
    await vi.waitFor(() => expect(m.eng.startBulk).toHaveBeenCalled());
    m.push(snap({ jobId: 'j1', rev: 4, state: 'completed', done: 1, total: 1, exported: 1, canRedownload: true }));
    expect(view()).toBe('summary');
    d.resolve({ ok: true, jobId: 'j1' });
    await tick(); await tick(); await tick();
    expect(view()).toBe('summary'); // not reset to running, stale pull (rev 2) ignored
    expect($('sum-exported').textContent).toBe('1');
  });

  it('malformed or overlong jobId is rejected, and a non-idle snapshot needs a job id', async () => {
    const m = await mount({ engine: { bulkStatus: vi.fn(() => IDLE0()) } });
    for (const jobId of ['j'.repeat(65), 'a b', '<b>', null, '']) m.push(snap({ jobId, rev: 3 }));
    expect(view()).toBe('main');
    m.push(snap({ jobId: 'job-7', rev: 3 }));
    expect(view()).toBe('progress');
    await mount({ engine: { bulkStatus: vi.fn(() => snap({ jobId: 'x'.repeat(200) })) } });
    expect(view()).toBe('main'); // bad id on reattach: ignored
  });

  it('starting guard: double click starts once; filter changes keep Export and Back disabled until the response', async () => {
    const d = deferred();
    const m = await mount({ engine: { startBulk: vi.fn(() => d.promise) } });
    await openSelect(); check(0);
    $('sel-export').click(); $('sel-export').click();
    await vi.waitFor(() => expect(m.eng.startBulk).toHaveBeenCalledTimes(1));
    expect($('sel-export').disabled).toBe(true); expect($('sel-back').disabled).toBe(true);
    $('sel-search').value = 'title'; $('sel-search').dispatchEvent(new Event('input'));
    check(1);
    expect($('sel-export').disabled).toBe(true); expect($('sel-back').disabled).toBe(true);
    $('sel-export').click();
    expect(m.eng.startBulk).toHaveBeenCalledTimes(1);
    d.resolve({ ok: false, code: 'busy' });
    await vi.waitFor(() => expect($('sel-export').disabled).toBe(false));
    expect($('sel-back').disabled).toBe(false);
  });

  it('reopening into cancelling focuses a focusable element (the heading), not the disabled Cancel', async () => {
    await mount({ engine: { bulkStatus: vi.fn(() => snap({ state: 'cancelling' })) } });
    expect($('prog-cancel').disabled).toBe(true);
    expect(document.activeElement).toBe($('prog-h'));
    expect($('prog-h').getAttribute('tabindex')).toBe('-1');
    await mount({ engine: { bulkStatus: vi.fn(() => snap({ state: 'running' })) } });
    expect(document.activeElement).toBe($('prog-cancel'));
  });

  it('entry: full-width secondary button on a home page, small link under single export on a conversation', async () => {
    await mount({ tab: { id: 7, url: 'https://chatgpt.com/', title: 'Home' } });
    expect($('bulk-entry').hidden).toBe(false);
    expect($('bulk-entry').className).toBe('actions');
    expect($('open-select').className).toBe('btn secondary');
    expect($('md').disabled).toBe(true);
    await mount();
    expect($('bulk-entry').className).toBe('more');
    expect($('open-select').className).toBe('link');
    expect($('md').closest('#actions')).not.toBe($('bulk-entry'));
  });
});
