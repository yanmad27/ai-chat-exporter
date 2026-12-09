import { providers } from '../core/registry.js';
import { toMarkdown, toJSON, makeFilename } from '../core/formatters.js';
import { contextFor, failureFrom, successFrom } from './view.js';

const $ = (id) => document.getElementById(id);
const BUTTONS = ['md', 'json'];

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

const state = { supported: false };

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
    if (kind === 'md') download(toMarkdown(c), makeFilename(c, 'md'), 'text/markdown');
    else download(toJSON(c), makeFilename(c, 'json'), 'application/json');
    show('success', successFrom(result.diagnostics, c.messages.length, kind));
  } catch (e) {
    show('error', failureFrom(null));
  } finally {
    setBusy(false);
  }
}

BUTTONS.forEach((id) => $(id).addEventListener('click', () => exportAs(id)));

// Opening the popup makes no network request and injects nothing: URL and title come from the tab itself.
(async () => {
  let tab;
  try { [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); } catch { /* treated as unsupported */ }
  renderContext(contextFor(tab, providers));
})();
