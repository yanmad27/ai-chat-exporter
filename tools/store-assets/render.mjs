// Dev-only generator (not shipped) for the Chrome Web Store images: 1280x800 screenshots and the 440x280 promo tile.
// Each scene shows the real built popup (dist/popup.html with a mocked `chrome` API, like tools/popup-preview)
// next to a synthesized, generic chat UI. No real conversations, no third-party interface or branding.
// Usage: node tools/store-assets/render.mjs [chromeBinary]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serialize } from '../../src/core/formatters.js';
import { build } from '../../scripts/build.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const shots = join(root, 'docs/store/screenshots');
const TITLE = 'Planning a weekend hiking trip';
const OK_URL = 'https://chatgpt.com/c/demo-0001';
const CHAT_URL = 'https://chat.example/c/demo';
const MESSAGES = [
  { role: 'user', content: "I'm planning a weekend hiking trip. Can you help me pack?" },
  { role: 'assistant', content: 'Sure! Here is a simple packing list:\n\n- Water (2 L) and a filter\n- Trail snacks and a small stove\n- Rain jacket, warm layer, map' },
  { role: 'user', content: 'How much water should I bring for two days?' },
  { role: 'assistant', content: 'Roughly 2 litres per day, so:\n\n```js\nconst days = 2;\nconst litres = days * 2;\nconsole.log(litres); // 4\n```' },
].map((m, index) => ({ index, id: `msg-${index + 1}`, type: 'message', createdAt: '2026-12-09T09:0' + index + ':00.000Z', model: m.role === 'assistant' ? 'demo-model' : null, hidden: false, ...m }));
const conv = { schemaVersion: 1, provider: 'chatgpt', source: 'backend', id: 'demo-0001', title: TITLE, url: CHAT_URL, model: 'demo-model', models: ['demo-model'], createdAt: '2026-12-09T09:00:00.000Z', updatedAt: '2026-12-09T09:30:00.000Z', exportedAt: '2026-12-09T10:00:00.000Z', messages: MESSAGES };
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const MD = esc(serialize(conv, 'markdown').text.split('\n').slice(0, 52).join('\n'));

function findChrome() {
  if (process.argv[2]) return process.argv[2];
  const apps = ['Google Chrome', 'Chromium', 'Dia', 'Brave Browser'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`);
  const cache = join(homedir(), 'Library/Caches/ms-playwright');
  const shells = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell')).sort().reverse()
    .map((d) => join(cache, d, 'chrome-headless-shell-mac-arm64/chrome-headless-shell')) : [];
  const found = [...apps, ...shells].find(existsSync);
  if (!found) throw new Error('No Chromium found; pass a binary path as the 1st argument.');
  return found;
}

function wrap(html, s) {
  const mock = `<script>
const S = ${JSON.stringify(s)}; let n = 0;
window.chrome = {
  tabs: { query: async () => [{ id: 1, url: S.url, title: S.title }] },
  scripting: { executeScript: async () => (++n === 1 ? [] : [{ result: S.exec }]) },
};
URL.createObjectURL = () => 'blob:demo';
HTMLAnchorElement.prototype.click = () => {};
addEventListener('load', () => setTimeout(() => { if (S.click) document.getElementById(S.click).click(); }, 100));
addEventListener('load', () => setTimeout(() => { document.documentElement.dataset.h = Math.ceil(document.body.getBoundingClientRect().height); }, 600));
</script>`;
  return html.replace('<script src="popup.js">', `${mock}<script src="popup.js">`);
}

const CHAT = `
<div class="m u">I'm planning a weekend hiking trip. Can you help me pack?</div>
<div class="m a">Sure! Here is a simple packing list:<ul><li>Water (2 L) and a filter</li><li>Trail snacks and a small stove</li><li>Rain jacket, warm layer, map</li></ul></div>
<div class="m u">How much water should I bring for two days?</div>
<div class="m a">Roughly 2 litres per day, so:<pre>const days = 2;
const litres = days * 2;
console.log(litres); // 4</pre></div>`;

const SCENES = [
  { file: '01-export-light.png', state: { url: OK_URL, title: TITLE, exec: null }, caption: 'Export any conversation to Markdown, JSON or JSONL' },
  { file: '02-success-light.png', state: { url: OK_URL, title: TITLE, click: 'md', exec: { ok: true, conversation: conv, diagnostics: { path: 'backend', backend: 'ok', unsupported: 0, dom: null } } }, caption: 'One click, saved straight to your downloads' },
  { file: '03-export-dark.png', dark: true, state: { url: OK_URL, title: TITLE, click: 'md', exec: { ok: true, conversation: conv, diagnostics: { path: 'backend', backend: 'ok', unsupported: 0, dom: null } } }, caption: 'Follows your light or dark theme' },
  { file: '04-unsupported-light.png', page: 'blank', state: { url: 'https://example.com/', title: 'Example Domain', exec: null }, caption: 'Only works on supported chat pages' },
  { file: '05-markdown-output.png', editor: true, state: { url: OK_URL, title: TITLE, click: 'md', exec: { ok: true, conversation: conv, diagnostics: { path: 'backend', backend: 'ok', unsupported: 0, dom: null } } }, caption: 'Structured Markdown with metadata, ready for people and agents' },
];

const tmp = mkdtempSync(join(tmpdir(), 'store-assets-'));
const dist = join(tmp, 'dist');
await build(dist);
const html = readFileSync(join(dist, 'popup.html'), 'utf8');
const css = readFileSync(join(dist, 'popup.css'), 'utf8');
writeFileSync(join(dist, 'popup-dark.css'), css.replace('@media (prefers-color-scheme: dark) {\n  :root', '@media all {\n  :root'));
cpIcon();
function cpIcon() { writeFileSync(join(tmp, 'icon.svg'), readFileSync(join(root, 'assets/icon.svg'))); writeFileSync(join(tmp, 'scene.css'), readFileSync(join(here, 'scene.css'))); }

const chrome = findChrome();
const flags = ['--headless', '--disable-gpu', '--no-sandbox', '--hide-scrollbars', '--allow-file-access-from-files', '--virtual-time-budget=3000'];
// Chrome writes RGBA PNGs; a JPEG round trip through sips drops the alpha channel (the store rejects alpha).
function flatten(png) {
  const jpg = png.replace(/\.png$/, '.tmp.jpg');
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '100', png, '--out', jpg], { stdio: 'ignore' });
  execFileSync('sips', ['-s', 'format', 'png', jpg, '--out', png], { stdio: 'ignore' });
  rmSync(jpg);
}
function shoot(page, png, w, h) {
  execFileSync(chrome, [...flags, `--window-size=${w},${h}`, `--screenshot=${png}`, `file://${join(tmp, page)}`], { stdio: 'ignore' });
  flatten(png);
  console.log(png);
}

mkdirSync(shots, { recursive: true });
SCENES.forEach((s, i) => {
  const dark = !!s.dark;
  writeFileSync(join(dist, `p${i}.html`), wrap(html, s.state).replace(dark ? 'popup.css' : '@@', 'popup-dark.css'));
  // Measure the popup's real content height so the frame is exactly as tall as the popup would be.
  const dom = execFileSync(chrome, [...flags, '--window-size=340,1000', '--dump-dom', `file://${join(dist, `p${i}.html`)}`], { encoding: 'utf8' });
  const ph = Number(/data-h="(\d+)"/.exec(dom)?.[1]);
  if (!ph || ph >= 600) throw new Error(`bad popup height for scene ${i}: ${ph}`);
  console.log(`scene ${i} popup content height: ${ph}px`);
  const body = s.editor ? `<div class="side"><b>Documents</b><div class="on">weekend-hiking-trip.md</div></div><div class="editor" style="padding-right:400px;overflow-wrap:anywhere">${MD}</div>`
    : s.page === 'blank' ? `<div class="chat" style="left:0;width:750px;padding:40px 60px"><h2>Example Domain</h2><p>This is a plain web page, not a chat. The extension reports that it cannot export here.</p></div>`
    : `<div class="side"><b>Chats</b><div class="on">${TITLE}</div><div>Garden watering schedule</div><div>Recipe ideas for dinner</div><div>Learning basic chess</div></div><div class="chat">${CHAT}</div>`;
  const url = s.page === 'blank' ? 'example.com' : s.editor ? 'notes — weekend-hiking-trip.md' : 'chat.example/c/demo';
  writeFileSync(join(tmp, `scene${i}.html`), `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="scene.css"><body class="${dark ? 'dark' : ''}">
<div class="win"><div class="bar"><i class="dot"></i><i class="dot"></i><i class="dot"></i><div class="url">${url}</div><div class="tool"><img src="icon.svg"></div></div>${body}</div>
<div class="popup"><iframe id="f" src="dist/p${i}.html" style="height:${ph}px"></iframe></div>
<div class="caption"><img src="icon.svg">${s.caption}</div>`);
  shoot(`scene${i}.html`, join(shots, s.file), 1280, 800);
});

writeFileSync(join(tmp, 'promo.html'), `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="scene.css"><body style="width:440px;height:280px"><div class="promo"><img src="icon.svg"><h1>AI Chat Exporter</h1><p>Save chats as Markdown, JSON or JSONL</p></div>`);
shoot('promo.html', join(root, 'docs/store/promo-440x280.png'), 440, 280);
rmSync(tmp, { recursive: true, force: true });
