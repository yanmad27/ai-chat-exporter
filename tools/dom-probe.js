/*
 * ai-chat-exporter dom-probe v2. Paste this whole file into the DevTools console of a
 * chatgpt.com conversation and press Enter. It LOCATES the message turns and prints a
 * structural description (no text). Single classic script, no network calls.
 *
 * PRIVACY: it never prints text, aria-label, title, alt, href, src, placeholder, value. It prints
 *  - attribute NAMES (data-*, aria-*, role) only if the name occurs on >=3 elements;
 *  - values only for role (ARIA vocabulary) and data-* or aria-* in {user,assistant,system,tool,true,false},
 *    otherwise a shape (uuid | num | word | text(len bucket));
 *  - data-testid values only if ^[a-z]+(-[a-z]+)*(-\d{1,4})?$ and the digit-stripped value occurs on >=2 elements;
 *  - class tokens only if on >=5 elements and <=40 chars (others counted);
 *  - standard HTML tag names; custom element names only if they occur >=2 times;
 *  - the URL path as a shape. Text is only measured (length buckets).
 */
(function probe(root, loc) {
  const TAGS = new Set(('a abbr address article aside audio b blockquote body br button canvas caption cite code col colgroup data dd del details dfn dialog div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main mark menu meta nav noscript object ol optgroup option output p picture pre progress q s samp script section select slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr u ul var video wbr ' +
    'svg g path circle rect line polyline polygon ellipse defs use symbol clippath mask lineargradient radialgradient stop text tspan foreignobject image pattern').split(' '));
  const ROLES = new Set(('alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox complementary contentinfo definition deletion dialog directory document emphasis feed figure form generic grid gridcell group heading img insertion link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status strong subscript superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem').split(' '));
  const VALS = new Set(['user', 'assistant', 'system', 'tool', 'true', 'false']);
  const SKIP_TEXT = new Set(['script', 'style', 'noscript', 'template']);
  const MAX_LINES = 400;
  const bucket = (n) => (n === 0 ? 0 : n < 50 ? 1 : n < 500 ? 2 : n < 5000 ? 3 : 4);
  const BL = ['0', '1-49', '50-499', '500-4999', '5000+'];
  const shape = (p) => '/' + p.split('/').filter(Boolean).map((s) => (['c', 'g', 'project'].includes(s) ? s : ':seg')).join('/');
  const valShape = (v) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? 'uuid'
    : /^-?\d+(\.\d+)?$/.test(v) ? 'num' : /^[A-Za-z]+$/.test(v) ? 'word' : `text(${BL[bucket(v.length)]})`);
  const cls = (e) => ((e.getAttribute && e.getAttribute('class')) || '').split(/\s+/).filter(Boolean);

  // ---- pass 1: traverse everything (light DOM, open shadow roots, same-origin iframes) ----
  const recs = new Map(); const all = [];
  const nameFreq = new Map(); const classFreq = new Map(); const tidFreq = new Map(); const tagFreq = new Map();
  const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  const st = { shadow: 0, iframeSame: 0, iframeCross: 0, crossOrigins: new Map(), maxDepth: 0 };
  const isAttrName = (n) => n === 'role' || n.startsWith('data-') || n.startsWith('aria-');
  const stripD = (v) => v.replace(/\d/g, '');
  const build = (e, parent, mark, depth) => {
    const tag = e.tagName.toLowerCase();
    const r = { e, tag, parent, mark, depth, kids: [], len: 0, host: null };
    recs.set(e, r); all.push(r);
    if (depth > st.maxDepth) st.maxDepth = depth;
    bump(tagFreq, tag);
    for (const a of e.attributes) {
      const n = a.name.toLowerCase();
      if (isAttrName(n)) bump(nameFreq, n);
      if (n === 'data-testid') bump(tidFreq, stripD(a.value));
    }
    for (const t of new Set(cls(e))) bump(classFreq, t);
    if (tag === 'svg' || SKIP_TEXT.has(tag)) return r;
    const add = (child, m) => { const k = build(child, r, m, depth + 1); r.kids.push(k); r.len += k.len; };
    for (const n of e.childNodes) {
      if (n.nodeType === 3) r.len += n.nodeValue.trim().length;
      else if (n.nodeType === 1) add(n, '');
    }
    let sr = null; try { sr = e.shadowRoot; } catch (x) { sr = null; }
    if (sr) { st.shadow++; r.host = 'open'; for (const n of sr.childNodes) { if (n.nodeType === 3) r.len += n.nodeValue.trim().length; else if (n.nodeType === 1) add(n, '#shadow'); } }
    else if (tag.includes('-')) r.host = 'none';
    if (tag === 'iframe') {
      let d = null; try { d = e.contentDocument; } catch (x) { d = null; }
      if (d && d.documentElement) { st.iframeSame++; add(d.documentElement, '#iframe'); }
      else {
        st.iframeCross++;
        let o = '(none)'; try { const u = new URL(e.getAttribute('src') || '', loc.href || 'about:blank'); if (/^https?:$/.test(u.protocol)) o = u.protocol + '//' + u.host; } catch (x) { o = '(unknown)'; }
        bump(st.crossOrigins, o);
      }
    }
    return r;
  };
  const top = root.documentElement || root.body;
  build(top, null, '', 0);

  // ---- safe signals ----
  const safeName = (n) => isAttrName(n) && (nameFreq.get(n) || 0) >= 3;
  const tagName = (r) => (r.tag.includes('-') ? ((tagFreq.get(r.tag) || 0) >= 2 ? r.tag : 'custom-element') : TAGS.has(r.tag) ? r.tag : 'unknown-tag');
  const describe = (r, withCls) => {
    const e = r.e; let s = tagName(r); let rare = 0; let other = 0;
    for (const a of e.attributes) {
      const n = a.name.toLowerCase(); const v = a.value;
      if (n === 'class' || n === 'style' || n === 'id') continue;
      if (!isAttrName(n)) { other++; continue; }
      if (!safeName(n)) { rare++; continue; }
      if (n === 'role') s += ROLES.has(v) ? `[role=${v}]` : `[role:${valShape(v)}]`;
      else if (n === 'data-testid') s += (/^[a-z]+(-[a-z]+)*(-\d{1,4})?$/.test(v) && (tidFreq.get(stripD(v)) || 0) >= 2) ? `[data-testid=${v}]` : `[data-testid:${valShape(v)}]`;
      else s += VALS.has(v) ? `[${n}=${v}]` : `[${n}:${valShape(v)}]`;
    }
    if (rare) s += `[+${rare} rare attrs]`;
    if (other) s += `[+${other} other]`;
    if (withCls) {
      const toks = [...new Set(cls(e))]; const ok = toks.filter((t) => t.length <= 40 && (classFreq.get(t) || 0) >= 5);
      s += ok.slice(0, 8).map((t) => '.' + t).join('');
      const rest = toks.length - Math.min(ok.length, 8); if (rest) s += `{+${rest} cls}`;
    }
    return s;
  };
  const sig = (r) => {
    const names = [...r.e.attributes].map((a) => a.name.toLowerCase()).filter(safeName).sort();
    return `${r.mark}${tagName(r)}[${names.join(',')}]`;
  };
  const pathOf = (r) => {
    const steps = []; for (let x = r; x; x = x.parent) { steps.unshift(describe(x, false)); if (x.mark) steps.unshift(x.mark); }
    const res = []; for (const s of steps) { const l = res[res.length - 1]; if (l && l.s === s) l.n++; else res.push({ s, n: 1 }); }
    return res.map((x) => (x.n > 1 ? `${x.s} x${x.n}` : x.s)).join(' > ');
  };

  const out = ['ai-chat-exporter dom-probe v2', `path: ${shape(loc.pathname || '')}`];
  const cnt = (f) => all.filter(f).length;
  const has = (r, n) => r.e.hasAttribute(n);
  out.push(`elements=${all.length} maxDepth=${st.maxDepth} openShadowRoots=${st.shadow} iframes: sameOrigin=${st.iframeSame} other=${st.iframeCross}`);
  for (const [o, n] of st.crossOrigins) out.push(`  iframe origin ${o} x${n}`);
  out.push(`legacy markers: roleAttrs=${cnt((r) => has(r, 'data-message-author-role'))} dataTurn=${cnt((r) => has(r, 'data-turn'))} turnTestId=${cnt((r) => /^conversation-turn/.test(r.e.getAttribute('data-testid') || ''))} article=${cnt((r) => r.tag === 'article')} srHeadings=${cnt((r) => (r.tag === 'h5' || r.tag === 'h6') && cls(r.e).includes('sr-only'))} main=${cnt((r) => r.tag === 'main')}`);

  // custom elements
  const cust = new Map(); let single = 0; let singleShadow = 0;
  for (const r of all) if (r.tag.includes('-')) {
    if ((tagFreq.get(r.tag) || 0) >= 2) { const c = cust.get(r.tag) || { n: 0, sh: 0 }; c.n++; if (r.host === 'open') c.sh++; cust.set(r.tag, c); }
    else { single++; if (r.host === 'open') singleShadow++; }
  }
  out.push(`custom elements: ${[...cust].reduce((a, [, c]) => a + c.n, 0) + single} total`);
  for (const [t, c] of cust) out.push(`  ${t} x${c.n} openShadow=${c.sh}`);
  if (single) out.push(`  ${single} one-off custom element(s), ${singleShadow} with open shadow`);

  // attribute names
  const safeNames = [...nameFreq].filter(([n, c]) => c >= 3).sort((a, b) => b[1] - a[1]);
  out.push(`attr names (>=3 elements): ${safeNames.slice(0, 40).map(([n, c]) => `${n}x${c}`).join(' ') || '(none)'}`);
  out.push(`rarer data-/aria-/role names (distinct, not printed): ${nameFreq.size - safeNames.length}`);
  out.push(`text buckets: ${BL.map((l, i) => `${i}=${l}`).join(' ')}`);

  // ---- repeated text-bearing sibling groups ----
  const groups = [];
  for (const p of all) {
    if (p.kids.length < 2) continue;
    const by = new Map();
    for (const k of p.kids) { const s = sig(k); if (!by.has(s)) by.set(s, []); by.get(s).push(k); }
    for (const [s, m] of by) {
      if (m.length < 2) continue;
      const withText = m.filter((k) => k.len > 0).length;
      if (withText * 2 <= m.length) continue;
      groups.push({ p, sig: s, m, total: m.reduce((a, k) => a + k.len, 0) });
    }
  }
  groups.sort((a, b) => b.total - a.total || b.m.length - a.m.length);
  const chosen = []; const taken = new Set();
  for (const g of groups) {
    if (chosen.length >= 3) break;
    let nested = false; for (let x = g.p; x; x = x.parent) if (taken.has(x)) { nested = true; break; }
    if (nested) continue;
    chosen.push(g); for (const k of g.m) taken.add(k);
  }
  const skel = (r, depth, max, lines, budget) => {
    if (lines.length >= budget) return;
    lines.push(`${'  '.repeat(depth)}${describe(r, true)} ch=${r.kids.length} t=${bucket(r.len)}${r.mark ? ' ' + r.mark : ''}`);
    if (depth >= max) { if (r.kids.length) lines.push(`${'  '.repeat(depth + 1)}…`); return; }
    for (const k of r.kids.slice(0, 10)) skel(k, depth + 1, max, lines, budget);
    if (r.kids.length > 10) lines.push(`${'  '.repeat(depth + 1)}…+${r.kids.length - 10} more`);
  };
  out.push(`=== top repeated text-bearing sibling groups (${groups.length} candidates) ===`);
  if (!chosen.length) out.push('(none found)');
  chosen.forEach((g, i) => {
    const inMain = (() => { for (let x = g.p; x; x = x.parent) if (x.tag === 'main') return true; return false; })();
    out.push(`--- group ${i + 1}: members=${g.m.length} of parent children=${g.p.kids.length} totalTextBucket=${bucket(g.total)} (${g.total} chars) inMain=${inMain}`);
    out.push(`parent path: ${pathOf(g.p)}`);
    out.push(`parent: ${describe(g.p, true)}`);
    out.push(`child signature: ${g.sig}`);
    const bs = g.m.map((k) => bucket(k.len));
    out.push(`child text buckets: ${bs.slice(0, 60).join(' ')}${bs.length > 60 ? ` …+${bs.length - 60}` : ''}`);
    g.m.slice(0, 2).forEach((k, j) => { out.push(`skeleton of member ${j + 1}:`); const l = []; skel(k, 1, 5, l, 45); out.push(...l); });
  });

  // ---- deepest element holding >=60% of main's text ----
  const mainRec = all.find((r) => r.tag === 'main') || all.find((r) => r.tag === 'body');
  if (mainRec && mainRec.len > 0) {
    let cur = mainRec; for (;;) { const nx = cur.kids.find((k) => k.len >= 0.6 * mainRec.len); if (!nx) break; cur = nx; }
    out.push(`=== deepest element holding >=60% of ${mainRec.tag}'s text (${mainRec.len} chars) ===`);
    out.push(`${describe(cur, true)} ch=${cur.kids.length} t=${bucket(cur.len)}`);
    out.push(`path: ${pathOf(cur)}`);
  } else out.push('=== no text under main/body ===');

  // ---- code and list locations ----
  const where = (title, f) => {
    const m = new Map(); for (const r of all) if (f(r)) { const p = pathOf(r.parent || r); m.set(p, (m.get(p) || 0) + 1); }
    out.push(`=== ${title}: ${[...m.values()].reduce((a, b) => a + b, 0)} ===`);
    [...m].sort((a, b) => b[1] - a[1]).slice(0, 4).forEach(([p, n]) => out.push(`  x${n} in: ${p}`));
  };
  const inPre = (r) => { for (let x = r.parent; x; x = x.parent) if (x.tag === 'pre') return true; return false; };
  where('pre blocks (parent paths)', (r) => r.tag === 'pre');
  where('inline code outside pre (parent paths)', (r) => r.tag === 'code' && !inPre(r));
  where('lists ul/ol (parent paths)', (r) => r.tag === 'ul' || r.tag === 'ol');

  let lines = out.join('\n').split('\n');
  if (lines.length > MAX_LINES) lines = lines.slice(0, MAX_LINES - 1).concat('(output truncated)');
  const text = lines.join('\n');
  let copied = false; try { copy(text); copied = true; } catch (x) { copied = false; }
  const result = `${text}\n[${copied ? 'copied to clipboard' : 'not copied (copy() unavailable) - select and copy the output above'}]`;
  if (typeof console !== 'undefined') console.log(result);
  return result;
})(document, location);
