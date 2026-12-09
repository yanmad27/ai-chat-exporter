// Pure view logic for the popup (no DOM, no chrome.*): easy to unit test.

/**
 * Decide what the popup shows for the active tab.
 * @param {{url?:string,title?:string}|undefined} tab
 * @param {{displayName:string, matches:(u:string)=>boolean}[]} providers
 */
export function contextFor(tab, providers) {
  const names = providers.map((p) => p.displayName);
  const url = tab && tab.url;
  let provider = null;
  if (url) provider = providers.find((p) => { try { return p.matches(url); } catch { return false; } }) || null;
  if (!provider) return { supported: false, providers: names };
  const raw = tab.title ? String(tab.title).trim() : '';
  const title = typeof provider.cleanTitle === 'function' ? (provider.cleanTitle(raw) || raw) : raw;
  return { supported: true, providers: names, provider: provider.displayName, title: title || 'Untitled conversation' };
}

const RELOAD = 'Reload the page and try again.';
const GENERIC = `Couldn't export this conversation. ${RELOAD}`;

/** Friendly message for a failure code. The raw code is shown separately, in the details. */
export function friendlyMessage(code) {
  const c = String(code || '');
  if (/-http-(401|403)$/.test(c) || c === 'no-token') return 'You seem to be signed out. Sign in, then try again.';
  if (/-http-429$/.test(c)) return 'Too many requests. Wait a minute and try again.';
  if (/-http-5\d\d$/.test(c)) return 'The site is having trouble right now. Try again in a few minutes.';
  if (c === 'network') return "Couldn't reach the site. Check your connection and try again.";
  if (/-redirect$/.test(c)) return `Your session may have expired. ${RELOAD}`;
  if (c === 'bad-payload' || c === 'no-conversation-id') return `Couldn't read this conversation. ${RELOAD}`;
  if (c === 'empty' || c === 'no-messages') return 'No messages were found in this conversation.';
  if (c === 'inject') return `Couldn't access this tab. ${RELOAD}`;
  return GENERIC;
}

const fmtCounts = (c) => Object.entries(c || {}).map(([k, v]) => `${k}: ${v}`).join(', ');

/** Turn a content.js result (or thrown injection error) into a failure view model. */
export function failureFrom(result, injectError) {
  if (injectError) return { message: friendlyMessage('inject'), details: 'inject' };
  const d = result && result.diagnostics;
  if (d) {
    const code = d.backend && d.backend !== 'ok' ? d.backend : 'no-messages';
    const counts = fmtCounts(d.dom);
    return { message: friendlyMessage(code), details: `backend: ${d.backend}${counts ? `\npage: ${counts}` : ''}` };
  }
  return { message: GENERIC, details: 'no-result' };
}

/** Success view model. */
export function successFrom(diagnostics, count, kind) {
  const label = kind === 'md' ? 'Markdown' : kind === 'jsonl' ? 'JSONL' : 'JSON';
  const lines = [];
  const un = (diagnostics && diagnostics.unsupported) || 0;
  if (un) lines.push(`${un} part${un > 1 ? 's' : ''} couldn't be converted and ${un > 1 ? 'are' : 'is'} marked with placeholders.`);
  if (diagnostics && diagnostics.path === 'dom') lines.push('Read from the page because the full history was unavailable.');
  const noun = count === 1 ? 'message' : 'messages';
  return { message: `Exported ${count} ${noun} as ${label}`, note: lines.join(' ') };
}
