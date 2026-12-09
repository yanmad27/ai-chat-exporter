// Dev-only preview harness (not shipped). Builds the popup, wraps it with a mocked `chrome` API for each
// state, and screenshots every state in light and dark with a locally installed headless Chromium.
// Usage: node tools/popup-preview/render.mjs [outDir=/tmp/popup-preview] [chromeBinary]
// Open any generated <outDir>/pages/<state>.html in a browser to try a state by hand.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from '../../scripts/build.mjs';

const out = resolve(process.argv[2] || '/tmp/popup-preview');
const W = 340, WIDE = 400, H = 1000; // tall window; screenshots are then sized to each state's content height
const TITLE = 'Planning a weekend hiking trip';
const OK_URL = 'https://chatgpt.com/c/preview-0001';

function findChrome() {
  if (process.argv[3]) return process.argv[3];
  const apps = ['Google Chrome', 'Chromium', 'Dia', 'Brave Browser'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`);
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const shells = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell')).sort().reverse()
    .map((d) => join(cache, d, 'chrome-headless-shell-mac-arm64/chrome-headless-shell')) : [];
  const found = [...apps, ...shells].find(existsSync);
  if (!found) throw new Error('No Chromium found; pass a binary path as the 2nd argument.');
  return found;
}

const msgs = (n) => Array.from({ length: n }, (_, i) => ({ index: i, role: i % 2 ? 'assistant' : 'user', content: 'x' }));
const conv = { provider: 'preview', title: TITLE, url: OK_URL, exportedAt: '2026-01-01T00:00:00Z', messages: msgs(42) };
const LONG = 'Planning a long weekend hiking trip through the mountains with friends, including gear lists, trail snacks and a rainy-day backup plan';
const STATES = {
  supported: { url: OK_URL, exec: null },
  'long-title': { url: OK_URL, title: LONG, exec: null },
  unsupported: { url: 'https://example.com/', exec: null },
  'home-page': { url: 'https://chatgpt.com/', title: 'Home', exec: null },
  exporting: { url: OK_URL, click: 'md', exec: 'pending' },
  success: { url: OK_URL, click: 'md', exec: { ok: true, conversation: conv, diagnostics: { path: 'backend', backend: 'ok', unsupported: 0, dom: null } } },
  failure: { url: OK_URL, click: 'json', open: true, exec: { ok: false, error: 'x', diagnostics: { path: 'none', backend: 'conversation-http-503', unsupported: 0, dom: { turns: 0 } } } },
};

const TITLES = ['Planning a weekend hiking trip', 'Quarterly budget review notes', 'Sourdough starter troubleshooting',
  'Draft: welcome email for new teammates and a very long extra title that wraps onto a second line and then gets clamped', 'Spanish verbs — present tense practice',
  'Explain recursion with a gardening analogy', 'Trip itinerary: three days in Lisbon', 'Untitled'];
const snap = (o) => ({ jobId: 'job-1', rev: 9, state: 'running', done: 12, total: 40, exported: 12, skipped: 0, failed: 0, failures: [], filename: null, canRedownload: false, ...o });
const CLICK_SELECT = `$('open-select').click(); await sleep(150);`;
const PICK = (...ix) => ix.map((i) => `{ const c = document.querySelectorAll('#sel-list input')[${i}]; c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); }`).join('\n');
const WIDE_STATES = {
  'select-list': { more: false, act: `${CLICK_SELECT}\n${PICK(0, 2, 3)}` },
  'select-filtered': { more: false, act: `${CLICK_SELECT}\n${PICK(0, 2, 3)}\n$('sel-search').value = 'trip'; $('sel-search').dispatchEvent(new Event('input'));` },
  'select-more': { more: true, act: `${CLICK_SELECT}\n${PICK(1)}` },
  'select-error': { listError: 'http-429', act: `${CLICK_SELECT}\n$('sel-error').querySelector('details').open = true;` },
  'reload-required': { version: 'bulk-0', act: CLICK_SELECT },
  'progress-12-of-40': { status: snap() },
  'progress-cancelling': { status: snap({ state: 'cancelling', done: 17 }) },
  'summary-completed': { status: snap({ state: 'completed', done: 40, exported: 36, skipped: 2, failed: 2, filename: 'ai-chat-export-2026-01-15.zip', canRedownload: true,
    failures: [{ id: '6a1f0c2e-91b4-4d7e-8f3a-2c5d7b9e0a11', code: 'http-404' }, { id: '7b2e1d3f-02c5-4e8f-9a4b-3d6e8c0f1b22', code: 'empty' }] }),
    act: `$('sum-details').open = true;` },
  'summary-cancelled': { status: snap({ state: 'cancelled', done: 17, exported: 15, skipped: 1, failed: 1, filename: 'ai-chat-export-2026-01-15.zip', canRedownload: true,
    failures: [{ id: '6a1f0c2e-91b4-4d7e-8f3a-2c5d7b9e0a11', code: 'timeout' }] }) },
};
for (const v of Object.values(WIDE_STATES)) { v.url = OK_URL; v.exec = null; v.w = WIDE; }
Object.assign(STATES, WIDE_STATES);

function wrap(html, s) {
  const mock = `<script>
const S = ${JSON.stringify(s)};
const TITLES = ${JSON.stringify(TITLES)};
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const idle = { jobId: null, rev: 0, state: 'idle', done: 0, total: 0, exported: 0, skipped: 0, failed: 0, failures: [], filename: null, canRedownload: false };
const page = (n) => TITLES.map((t, i) => ({ id: 'conv-' + (n + i), title: t, createTime: null, updateTime: i === 7 ? null : new Date(Date.UTC(2026, 0, 15 - i * 3)).toISOString() }));
window.__aiChatExporter = {
  version: S.version || 'bulk-1',
  listConversations: async () => (S.listError ? { ok: false, code: S.listError } : { ok: true, items: page(0), nextOffset: S.more ? 8 : null }),
  bulkStatus: () => S.status || idle,
  startBulk: async () => ({ ok: true, jobId: 'job-1' }), cancelBulk: () => ({ ok: true }), redownload: () => ({ ok: true }), dismiss: () => ({ ok: true }),
};
window.chrome = {
  runtime: { id: 'preview', onMessage: { addListener() {} } },
  tabs: { query: async () => [{ id: 1, url: S.url, title: S.title || (S.url === ${JSON.stringify(OK_URL)} ? ${JSON.stringify(TITLE)} : 'Example Domain') }] },
  scripting: { executeScript: async (o) => {
    if (!String(o.func).includes('.run()')) return o.files ? [] : [{ result: await o.func(...(o.args || [])) }];
    return S.exec === 'pending' ? new Promise(() => {}) : [{ result: S.exec }];
  } },
};
URL.createObjectURL = () => 'blob:preview';
HTMLAnchorElement.prototype.click = () => {};
addEventListener('load', () => setTimeout(async () => {
  if (S.act) await new Function('$', 'sleep', 'return (async () => {' + S.act + '})()')($, sleep);
  if (S.click) document.getElementById(S.click).click();
  if (S.open) setTimeout(() => { document.getElementById('details').open = true; }, 100);
}, 100));
addEventListener('load', () => setTimeout(() => { document.documentElement.dataset.h = Math.ceil(document.body.getBoundingClientRect().height); }, 1200));
</script>`;
  return html.replace('<script src="popup.js">', () => `${mock}<script src="popup.js">`); // function form: the mock contains `$'`
}

const dist = join(out, 'dist');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'pages'), { recursive: true });
await build(dist);
const html = readFileSync(join(dist, 'popup.html'), 'utf8');
// Headless shells ignore color-scheme flags, so the dark pages swap the media query for `all`:
// the same custom properties apply, which is what prefers-color-scheme: dark would select.
const css = readFileSync(join(dist, 'popup.css'), 'utf8');
writeFileSync(join(dist, 'popup-dark.css'), css.replace('@media (prefers-color-scheme: dark) {\n  :root', '@media all {\n  :root'));
for (const [name, s] of Object.entries(STATES)) {
  writeFileSync(join(dist, `${name}.html`), wrap(html, s));
  writeFileSync(join(dist, `${name}-dark.html`), wrap(html, s).replace('popup.css', 'popup-dark.css'));
}

const chrome = findChrome();
const heights = {};
for (const name of Object.keys(STATES)) {
  for (const scheme of ['light', 'dark']) {
    const png = join(out, `${name}-${scheme}.png`);
    const page = `file://${join(dist, scheme === 'dark' ? `${name}-dark.html` : `${name}.html`)}`;
    const dom = execFileSync(chrome, ['--headless', '--disable-gpu', '--no-sandbox', `--window-size=${STATES[name].w || W},${H}`, '--virtual-time-budget=3000', '--dump-dom', page], { encoding: 'utf8' });
    const h = Number(/data-h="(\d+)"/.exec(dom)?.[1]);
    if (!h) throw new Error(`no content height for ${name}`);
    heights[`${name}-${scheme}`] = h;
    if (h >= 600) throw new Error(`${name}-${scheme} is ${h}px, over the 600px popup limit`);
    execFileSync(chrome, [
      '--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--window-size=${STATES[name].w || W},${h}`,
      '--force-device-scale-factor=2', '--virtual-time-budget=3000',
      `--screenshot=${png}`, `file://${join(dist, scheme === 'dark' ? `${name}-dark.html` : `${name}.html`)}`,
    ], { stdio: 'ignore' });
    console.log(png);
  }
}
console.log('content heights (px):', JSON.stringify(heights));
// Contact sheet: one self-contained HTML page of all 10 PNGs, rendered to a single PNG.
// Light and dark side by side per state, laid out in rows of two states.
const cells = Object.keys(STATES).map((n) => `<div class="pair">${['light', 'dark'].map((m) => `<figure><img src="${n}-${m}.png" style="width:${STATES[n].w || W}px"><figcaption>${n} · ${m} · ${heights[`${n}-${m}`]}px</figcaption></figure>`).join('')}</div>`);
const PER_ROW = 2, rowsN = Math.ceil(cells.length / PER_ROW);
const colW = 2 * WIDE + 12;
let rowH = 0; const rowHeights = [];
for (let r = 0; r < rowsN; r++) { const hs = Object.keys(STATES).slice(r * PER_ROW, r * PER_ROW + PER_ROW).map((n) => Math.max(heights[`${n}-light`], heights[`${n}-dark`])); rowHeights.push(Math.max(...hs) + 28); rowH += rowHeights.at(-1) + 12; }
writeFileSync(join(out, 'contact.html'), `<style>body{margin:0;padding:16px;background:#888;font:12px system-ui;display:grid;grid-template-columns:repeat(${PER_ROW},${colW}px);gap:12px;align-items:start}.pair{display:flex;gap:12px}figure{margin:0}img{display:block}figcaption{color:#fff;margin-top:4px}</style>${cells.join('')}`);
execFileSync(chrome, ['--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--window-size=${PER_ROW * colW + (PER_ROW - 1) * 12 + 32},${rowH + 32}`,
  '--virtual-time-budget=2000', `--screenshot=${join(out, 'contact-sheet.png')}`, `file://${join(out, 'contact.html')}`], { stdio: 'ignore' });
console.log(join(out, 'contact-sheet.png'));
