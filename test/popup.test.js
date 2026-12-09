import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { providers } from '../src/core/registry.js';
import { contextFor, failureFrom, friendlyMessage, successFrom } from '../src/popup/view.js';

const read = (f) => readFileSync(join(process.cwd(), 'src/popup', f), 'utf8');
const OK = 'https://chatgpt.com/c/abc-123';

it('contextFor: supported conversation URL uses adapter displayName and tab title', () => {
  const c = contextFor({ url: OK, title: 'Planning a weekend hiking trip' }, providers);
  expect(c).toMatchObject({ supported: true, provider: providers[0].displayName, title: 'Planning a weekend hiking trip' });
});

it('contextFor: unsupported page, host without a conversation, and missing tab are empty states listing providers', () => {
  for (const tab of [{ url: 'https://example.com/' }, { url: 'https://chatgpt.com/' }, { url: 'chrome://extensions' }, {}, undefined]) {
    expect(contextFor(tab, providers)).toEqual({ supported: false, providers: providers.map((p) => p.displayName) });
  }
});

it('contextFor: falls back for an empty title and applies an optional adapter cleanTitle', () => {
  expect(contextFor({ url: OK, title: '  ' }, providers).title).toBe('Untitled conversation');
  const p = [{ displayName: 'X', matches: () => true, cleanTitle: (t) => t.replace(/ - X$/, '') }];
  expect(contextFor({ url: 'u', title: 'Hello - X' }, p).title).toBe('Hello');
});

it('failure codes map to friendly messages; the raw code goes to details only', () => {
  const table = {
    'conversation-http-503': 'The site is having trouble right now. Try again in a few minutes.',
    'session-http-401': 'You seem to be signed out. Sign in, then try again.',
    'conversation-http-429': 'Too many requests. Wait a minute and try again.',
    network: "Couldn't reach the site. Check your connection and try again.",
    'session-redirect': 'Your session may have expired. Reload the page and try again.',
    'bad-payload': "Couldn't read this conversation. Reload the page and try again.",
    empty: 'No messages were found in this conversation.',
    weird: "Couldn't export this conversation. Reload the page and try again.",
  };
  for (const [code, msg] of Object.entries(table)) {
    expect(friendlyMessage(code)).toBe(msg);
    const f = failureFrom({ ok: false, diagnostics: { path: 'none', backend: code, dom: { turns: 0 } } });
    expect(f.message).toBe(msg);
    expect(f.message).not.toContain(code);
    expect(f.details).toContain(code);
  }
  expect(failureFrom(null, new Error('boom')).message).toBe("Couldn't access this tab. Reload the page and try again.");
});

it('successFrom reports counts and notes', () => {
  expect(successFrom({ path: 'backend', unsupported: 0 }, 42, 'md').message).toBe('Exported 42 messages as Markdown');
  expect(successFrom({ path: 'backend', unsupported: 2 }, 1, 'json')).toMatchObject({ message: 'Exported 1 message as JSON' });
  expect(successFrom({ path: 'backend', unsupported: 2 }, 1, 'json').note).toBe('2 parts couldn\'t be converted and are marked with placeholders.');
});

it('no provider name is hard-coded in popup html/js/css', () => {
  for (const f of ['popup.html', 'popup.js', 'view.js', 'select-view.js', 'popup.css']) expect(read(f)).not.toMatch(/chatgpt|openai/i);
});

// --- DOM behaviour (jsdom) ---
async function mount(tab, execResult) {
  vi.resetModules();
  document.documentElement.innerHTML = read('popup.html').replace(/<script[^>]*><\/script>/, '').replace(/<\/?(html|head|body)[^>]*>/g, '');
  const calls = [];
  let release;
  globalThis.chrome = {
    tabs: { query: vi.fn(async () => [tab]) },
    scripting: {
      executeScript: vi.fn(async (o) => {
        calls.push(o);
        if (o.files) return [];
        if (String(o.func).includes('bulkStatus')) return [{ result: { state: 'idle', jobId: null } }];
        return execResult === 'pending' ? new Promise((r) => { release = () => r([{ result: null }]); }) : [{ result: execResult }];
      }),
    },
  };
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn();
  await import('../src/popup/popup.js');
  await vi.waitFor(() => expect(document.getElementById('md').disabled !== undefined).toBe(true));
  await new Promise((r) => setTimeout(r, 0));
  return { calls, release: () => release && release() };
}
const $ = (id) => document.getElementById(id);
const conv = { title: 't', url: OK, exportedAt: 'x', provider: 'p', messages: [{ index: 0, role: 'user', content: 'hi' }] };

beforeEach(() => { document.body.innerHTML = ''; });

it('opening the popup runs no export and makes no request; it only reattaches to the engine status', async () => {
  const { calls } = await mount({ id: 1, url: OK, title: 'Trip' });
  expect(calls.every((c) => c.files || /version|bulkStatus/.test(String(c.func)))).toBe(true);
  expect($('md').disabled).toBe(false);
  expect($('ctx-ready').hidden).toBe(false);
  expect($('provider').textContent).toBe(providers[0].displayName);
  expect($('title').textContent).toBe('Trip');
});

it('unsupported tab: empty state lists providers, buttons disabled', async () => {
  await mount({ id: 1, url: 'https://example.com/', title: 'Example' });
  expect($('ctx-empty').hidden).toBe(false);
  expect($('md').disabled && $('json').disabled).toBe(true);
  expect($('supported').textContent).toContain(providers[0].displayName);
});

it('buttons are disabled and aria-busy while exporting, restored afterwards', async () => {
  const m = await mount({ id: 1, url: OK, title: 'Trip' }, 'pending');
  $('md').click();
  await vi.waitFor(() => expect($('actions').getAttribute('aria-busy')).toBe('true'));
  expect($('md').disabled && $('json').disabled).toBe(true);
  expect($('status').querySelector('.progress').hidden).toBe(false);
  await vi.waitFor(() => expect(globalThis.chrome.scripting.executeScript.mock.calls.some(([o]) => String(o.func).includes('.run()'))).toBe(true));
  m.release();
  await vi.waitFor(() => expect($('actions').getAttribute('aria-busy')).toBe('false'));
  expect($('md').disabled).toBe(false);
});

it('success shows count and downloads; failure shows friendly message with code in details', async () => {
  await mount({ id: 1, url: OK, title: 'Trip' }, { ok: true, conversation: conv, diagnostics: { path: 'backend', backend: 'ok', unsupported: 0, dom: null } });
  $('md').click();
  await vi.waitFor(() => expect($('msg').textContent).toBe('Exported 1 message as Markdown'));
  expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

  await mount({ id: 1, url: OK, title: 'Trip' }, { ok: false, error: 'x', diagnostics: { path: 'none', backend: 'conversation-http-503', dom: {} } });
  $('json').click();
  await vi.waitFor(() => expect($('status').dataset.kind).toBe('error'));
  expect($('msg').textContent).not.toContain('503');
  expect($('details').hidden).toBe(false);
  expect($('code').textContent).toContain('conversation-http-503');
  expect(URL.createObjectURL).not.toHaveBeenCalled();
});

it('aria-busy is not on an ancestor of the live region', () => {
  document.documentElement.innerHTML = read('popup.html').replace(/<script[^>]*><\/script>/, '');
  expect($('actions').hasAttribute('aria-busy')).toBe(true);
  expect($('status').closest('[aria-busy]')).toBeNull();
});

it('status region is a polite live region; popup.html declares a stylesheet and labelled buttons', () => {
  const html = read('popup.html');
  expect(html).toMatch(/id="status" role="status" aria-live="polite"/);
  expect(html).toContain('type="button" id="md"');
  expect(html).toContain('href="popup.css"');
});

it('popup.css sizes to content: no fixed height on html/body/#app, details block scrolls', () => {
  const css = read('popup.css');
  for (const sel of ['html', 'body', '#app', 'main']) {
    const rule = new RegExp(`(^|\\n)${sel.replace('#', '\\#')}\\s*\\{([^}]*)\\}`).exec(css);
    if (rule) expect(rule[2]).not.toMatch(/(^|[\s;])(min-)?height\s*:\s*(?!auto\b)/);
  }
  expect(/\npre\s*\{[^}]*max-height:[^}]*overflow:\s*auto/.test(css)).toBe(true);
});
