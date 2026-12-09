import { findProvider, providers } from '../core/registry.js';
import { describeOutcome } from '../providers/chatgpt-backend.js';
import { toMarkdown, toJSON, makeFilename } from '../core/formatters.js';

const $ = (id) => document.getElementById(id);
const status = (msg, err = false) => { $('status').textContent = msg; $('status').className = err ? 'err' : ''; };

function download(text, filename, mime) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function exportAs(kind) {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.url || !findProvider(tab.url)) {
      return status(`Open a ${providers.map((p) => p.displayName).join(' / ')} conversation first.`, true);
    }
    let result;
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      const res = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: () => globalThis.__aiChatExporter.run(),
      });
      result = res && res[0] && res[0].result;
    } catch (e) {
      return status(`Could not read this page (${e.message}). Reload the tab and try again.`, true);
    }
    if (!result || !result.ok) {
      return status(result && result.diagnostics ? describeOutcome(result.diagnostics, 0) : (result ? result.error : 'Extraction failed.'), true);
    }
    const c = result.conversation;
    if (kind === 'md') download(toMarkdown(c), makeFilename(c, 'md'), 'text/markdown');
    else download(toJSON(c), makeFilename(c, 'json'), 'application/json');
    status(result.diagnostics ? describeOutcome(result.diagnostics, c.messages.length) : `Exported ${c.messages.length} messages.`);
  } catch (e) {
    status(`Export failed: ${e.message}`, true);
  }
}

$('md').addEventListener('click', () => exportAs('md'));
$('json').addEventListener('click', () => exportAs('json'));
