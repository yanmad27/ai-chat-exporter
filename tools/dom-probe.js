/*
 * DOM probe for ai-chat-exporter. Paste this whole file into the DevTools console on a
 * chatgpt.com conversation and press Enter. It prints a structural skeleton of the first two
 * turns. PRIVACY: it only prints values from fixed allowlists (standard HTML tag names, a few
 * known classes / data-testid / role values, data-turn / role in {user,assistant,system,tool}).
 * Everything page-supplied (text, ids, URLs, other class names, other attribute names/values,
 * custom element names) is replaced by a count or a placeholder. Review before sharing anyway.
 */
(function probe(root, loc) {
  const TAGS = new Set('a article aside b blockquote body br button code details div em figure footer form h1 h2 h3 h4 h5 h6 header hr i img input label li main nav ol p path pre section select span strong summary sup sub svg table tbody td textarea th thead tr ul'.split(' '));
  const CLASSES = new Set(['markdown', 'prose', 'sr-only', 'not-sr-only', 'whitespace-pre-wrap', 'katex', 'katex-display', 'cm-editor', 'cm-content', 'group', 'flex', 'hidden']);
  const ROLES = new Set(['list', 'listitem', 'toolbar', 'button', 'progressbar', 'presentation', 'article', 'group', 'main', 'navigation', 'img', 'checkbox', 'heading', 'region', 'status']);
  const TURN_VALUES = new Set(['user', 'assistant', 'system', 'tool']);
  const TESTIDS = new Set(['composer', 'turn-action']);
  const shape = (p) => '/' + p.split('/').filter(Boolean).map((s) => (['c', 'g', 'project'].includes(s) ? s : ':seg')).join('/');
  const describe = (e) => {
    const tag = e.tagName.toLowerCase();
    let s = TAGS.has(tag) ? tag : 'custom-element';
    let otherData = 0; let otherAttrs = 0;
    for (const a of e.attributes) {
      const n = a.name; const v = a.value;
      if (n === 'class') continue;
      else if (n === 'role' && ROLES.has(v)) s += `[role=${v}]`;
      else if ((n === 'data-turn' || n === 'data-message-author-role') && TURN_VALUES.has(v)) s += `[${n}=${v}]`;
      else if (n === 'data-testid') s += (/^conversation-turn(-\d{1,4})?$/.test(v) || TESTIDS.has(v)) ? `[data-testid=${v}]` : '[data-testid]';
      else if (n.startsWith('data-')) otherData++;
      else otherAttrs++;
    }
    if (otherData) s += `[+${otherData} data-*]`;
    if (otherAttrs) s += `[+${otherAttrs} attrs]`;
    const toks = (typeof e.className === 'string' ? e.className : '').split(/\s+/).filter(Boolean);
    const known = [...new Set(toks.filter((t) => CLASSES.has(t)))];
    const lang = toks.some((t) => t.startsWith('language-'));
    const rest = toks.filter((t) => !CLASSES.has(t) && !t.startsWith('language-')).length;
    s += known.map((t) => '.' + t).join('') + (lang ? '.language-:x' : '') + (rest ? `.+${rest}` : '');
    return `${s} (children:${e.children.length})`;
  };
  const walk = (e, depth, max, out) => {
    out.push('  '.repeat(depth) + describe(e));
    if (depth >= max) { if (e.children.length) out.push('  '.repeat(depth + 1) + '…'); return; }
    for (const k of [...e.children].slice(0, 12)) walk(k, depth + 1, max, out);
  };
  const out = [`path: ${shape(loc.pathname)}`];
  const q = (s) => root.querySelectorAll(s).length;
  out.push(`counts: roleAttrs=${q('[data-message-author-role]')} dataTurn=${q('[data-turn]')} turnArticles=${q('article[data-testid^="conversation-turn"]')} articles=${q('article')} main=${q('main')} h5/h6.sr-only=${q('h5.sr-only,h6.sr-only')}`);
  let turns = [...root.querySelectorAll('[data-turn], article[data-testid^="conversation-turn"], [data-message-author-role]')];
  if (!turns.length) turns = [...root.querySelectorAll('article')];
  turns = turns.filter((t) => !turns.some((o) => o !== t && o.contains(t))).slice(0, 2);
  if (turns[0]) {
    const chain = []; for (let e = turns[0].parentElement; e && e !== root.body && chain.length < 6; e = e.parentElement) chain.unshift(describe(e));
    out.push('ancestors of first turn (outer → inner):', ...chain.map((c, i) => '  '.repeat(i) + c));
  }
  turns.forEach((t, i) => { out.push(`--- turn ${i + 1} ---`); walk(t, 0, 7, out); });
  if (!turns.length) { out.push('no turns found; main skeleton:'); walk(root.querySelector('main') || root.body, 0, 4, out); }
  const text = out.join('\n');
  if (typeof console !== 'undefined') console.log(text);
  return text;
})(document, location);
