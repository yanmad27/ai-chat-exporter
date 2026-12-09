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
const W = 340, H = 1000; // tall window; screenshots are then sized to each state's content height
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
  exporting: { url: OK_URL, click: 'md', exec: 'pending' },
  success: { url: OK_URL, click: 'md', exec: { ok: true, conversation: conv, diagnostics: { path: 'backend', backend: 'ok', unsupported: 0, dom: null } } },
  failure: { url: OK_URL, click: 'json', open: true, exec: { ok: false, error: 'x', diagnostics: { path: 'none', backend: 'conversation-http-503', unsupported: 0, dom: { turns: 0 } } } },
};

function wrap(html, s) {
  const mock = `<script>
const S = ${JSON.stringify(s)};
let n = 0;
window.chrome = {
  tabs: { query: async () => [{ id: 1, url: S.url, title: S.title || (S.url === ${JSON.stringify(OK_URL)} ? ${JSON.stringify(TITLE)} : 'Example Domain') }] },
  scripting: { executeScript: async () => (++n === 1 ? [] : S.exec === 'pending' ? new Promise(() => {}) : [{ result: S.exec }]) },
};
URL.createObjectURL = () => 'blob:preview';
HTMLAnchorElement.prototype.click = () => {};
addEventListener('load', () => setTimeout(() => {
  if (S.click) document.getElementById(S.click).click();
  if (S.open) setTimeout(() => { document.getElementById('details').open = true; }, 100);
}, 100));
addEventListener('load', () => setTimeout(() => { document.documentElement.dataset.h = Math.ceil(document.body.getBoundingClientRect().height); }, 600));
</script>`;
  return html.replace('<script src="popup.js">', `${mock}<script src="popup.js">`);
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
    const dom = execFileSync(chrome, ['--headless', '--disable-gpu', '--no-sandbox', `--window-size=${W},${H}`, '--virtual-time-budget=2000', '--dump-dom', page], { encoding: 'utf8' });
    const h = Number(/data-h="(\d+)"/.exec(dom)?.[1]);
    if (!h) throw new Error(`no content height for ${name}`);
    heights[`${name}-${scheme}`] = h;
    if (h >= 600) throw new Error(`${name}-${scheme} is ${h}px, over the 600px popup limit`);
    execFileSync(chrome, [
      '--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--window-size=${W},${h}`,
      '--force-device-scale-factor=2', '--virtual-time-budget=2000',
      `--screenshot=${png}`, `file://${join(dist, scheme === 'dark' ? `${name}-dark.html` : `${name}.html`)}`,
    ], { stdio: 'ignore' });
    console.log(png);
  }
}
console.log('content heights (px):', JSON.stringify(heights));
// Contact sheet: one self-contained HTML page of all 10 PNGs, rendered to a single PNG.
const cells = Object.keys(STATES).flatMap((n) => ['light', 'dark'].map((m) => `<figure><img src="${n}-${m}.png"><figcaption>${n} · ${m}</figcaption></figure>`));
writeFileSync(join(out, 'contact.html'), `<style>body{margin:0;padding:16px;background:#888;font:12px system-ui;display:grid;grid-template-columns:repeat(6,${W}px);gap:12px;align-items:start}figure{margin:0}img{width:${W}px;display:block}figcaption{color:#fff;margin-top:4px}</style>${cells.join('')}`);
execFileSync(chrome, ['--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', `--window-size=${6 * W + 5 * 12 + 32},${2 * (Math.max(...Object.values(heights)) + 30) + 12 + 32}`,
  '--virtual-time-budget=2000', `--screenshot=${join(out, 'contact-sheet.png')}`, `file://${join(out, 'contact.html')}`], { stdio: 'ignore' });
console.log(join(out, 'contact-sheet.png'));
