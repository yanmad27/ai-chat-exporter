/*
 * DOM probe for ai-chat-exporter. Paste this whole file into the DevTools console on a
 * chatgpt.com conversation and press Enter. It prints a structural skeleton (tag names,
 * class tokens, role, safe data-* values, child counts) of the conversation area.
 * It never prints message text, and no attribute values other than the allowlist below.
 * Copy the printed output into a bug report.
 */
(function probe(root, loc) {
  const SAFE = new Set(['data-testid', 'data-turn', 'data-message-author-role']);
  const mask = (p) => p.replace(/[0-9a-f]{8}-[0-9a-f-]{20,}/gi, ':id').replace(/\/(g-p-)[^/]+/g, '/$1:id').replace(/\/(c|project)\/[^/]+/g, '/$1/:id');
  const cls = (e) => (typeof e.className === 'string' ? e.className : '').split(/\s+/).filter((t) => /^[\w:\/\[\]%.-]{1,40}$/.test(t)).slice(0, 8);
  const describe = (e) => {
    let s = e.tagName.toLowerCase();
    const r = e.getAttribute('role'); if (r) s += `[role=${r.replace(/[^\w-]/g, '')}]`;
    for (const a of e.attributes) {
      if (!a.name.startsWith('data-')) continue;
      if (a.name === 'data-message-id') s += '[data-message-id=<id>]';
      else if (SAFE.has(a.name)) s += `[${a.name}=${a.value.replace(/[^\w-]/g, '').slice(0, 40)}]`;
      else s += `[${a.name}]`;
    }
    const c = cls(e); if (c.length) s += '.' + c.join('.');
    return `${s} (children:${e.children.length})`;
  };
  const walk = (e, depth, max, out) => {
    out.push('  '.repeat(depth) + describe(e));
    if (depth >= max) { if (e.children.length) out.push('  '.repeat(depth + 1) + '…'); return; }
    for (const k of [...e.children].slice(0, 12)) walk(k, depth + 1, max, out);
  };
  const out = [`path: ${mask(loc.pathname)}`];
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
