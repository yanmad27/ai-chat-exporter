/*
 * ai-chat-exporter dom-probe v2. Paste this whole file into the DevTools console of a
 * chatgpt.com conversation and press Enter. It LOCATES the message turns and prints a
 * structural description (no text). Single classic script, no network calls.
 *
 * PRIVACY: data-* / aria-* attribute NAMES print only if they occur on >=3 elements, class tokens
 * on >=5, data-testid values (kebab-case, digits stripped) on >=2, custom tags >=2 -- and only
 * if they pass an identifier-shape filter (<=40 chars, no @, whitespace, '.' except between
 * digits, no run of >=6 digits or >=8 hex chars). Anything else becomes an opaque per-run id
 * like cls#7~2. Repeated app-like slugs ARE printed by design: read the output before sharing.
 * Values: role only if a standard ARIA role; data-* / aria-* only if one of user, assistant,
 * system, tool, true, false; else a shape (uuid, num, word, text(bucket)). Text is only measured
 * (length buckets). Never printed: text, aria-label, title, alt, href, src, placeholder, value,
 * ids, iframe hosts outside a fixed OpenAI list, URL path segments.
 */
(function probe(root, loc) {
  const out = [];
  try {
    const TAGS = new Set(('a abbr address article aside audio b blockquote body br button canvas caption cite code col colgroup data dd del details dfn dialog div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main mark menu meta nav noscript object ol optgroup option output p picture pre progress q s samp script section select slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr u ul var video wbr svg g path circle rect line polyline polygon ellipse defs use symbol clippath mask lineargradient radialgradient stop text tspan foreignobject image pattern').split(' '));
    const ROLES = new Set(('alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox complementary contentinfo definition deletion dialog directory document emphasis feed figure form generic grid gridcell group heading img insertion link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status strong subscript superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem').split(' '));
    const shapeOK = (s) => !!s && s.length <= 40 && !/[@\s]/.test(s) && !/(^|[^0-9])\.|\.($|[^0-9])/.test(s) && !/\d{6,}/.test(s) && !/[0-9a-f]{8,}/i.test(s);
    const freq = { name: new Map(), cls: new Map(), tid: new Map(), tag: new Map() };
    const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
    const stripD = (v) => v.replace(/\d/g, '');
    const fq = (m, k) => m.get(k) || 0;
    const VALS = new Set(['user', 'assistant', 'system', 'tool', 'true', 'false']);
    const SKIP = new Set(['script', 'style', 'noscript', 'template']);
    const OK_HOSTS = ['chatgpt.com', 'openai.com', 'oaiusercontent.com', 'oaistatic.com'];
    const MAX_LINES = 400; const MAX_EL = 60000;
    const bucket = (n) => (n === 0 ? 0 : n < 50 ? 1 : n < 500 ? 2 : n < 5000 ? 3 : 4);
    const BL = ['0', '1-49', '50-499', '500-4999', '5000+'];
    const lb = (s) => (s.length < 10 ? 0 : s.length < 20 ? 1 : s.length < 40 ? 2 : 3);
    const shape = (p) => '/' + p.split('/').filter(Boolean).map((s) => (['c', 'g', 'project'].includes(s) ? s : ':seg')).join('/');
    const valShape = (v) => (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? 'uuid'
      : /^-?\d+(\.\d+)?$/.test(v) ? 'num' : /^[A-Za-z]+$/.test(v) ? 'word' : `text(${BL[bucket(v.length)]})`);
    const cls = (e) => ((e.getAttribute && e.getAttribute('class')) || '').split(/\s+/).filter(Boolean);
    const opqMaps = {};
    const opq = (kind, s) => { const m = opqMaps[kind] || (opqMaps[kind] = new Map()); if (!m.has(s)) m.set(s, m.size + 1); return `${kind}#${m.get(s)}~${lb(s)}`; };
    const gate = (kind, s, ok) => (ok && shapeOK(s) ? s : opq(kind, s));
    const attrOut = new Map();
    const attrName = (n) => {
      if (attrOut.has(n)) return attrOut.get(n);
      let o = null;
      if (n === 'role') o = 'role';
      else if (n.startsWith('data-')) o = shapeOK(n) && fq(freq.name, n) >= 3 ? n : opq('data-', n);
      else if (n.startsWith('aria-')) o = shapeOK(n) && fq(freq.name, n) >= 3 ? n : opq('aria-', n);
      attrOut.set(n, o); return o;
    };
    const tagOut = (tag) => (tag.includes('-') ? gate('custom', tag, fq(freq.tag, tag) >= 2) : TAGS.has(tag) ? tag : 'unknown-tag');

    // ---- iterative traversal: light DOM, open shadow roots, same-origin iframes ----
    const all = [];
    const st = { shadow: 0, same: 0, cross: new Map(), maxDepth: 0, trunc: false };
    const topEl = root.documentElement || root.body;
    const stack = [{ e: topEl, parent: null, mark: '' }];
    while (stack.length) {
      if (all.length >= MAX_EL) { st.trunc = true; break; }
      const f = stack.pop(); const e = f.e; const tag = e.tagName.toLowerCase();
      const r = { e, tag, parent: f.parent, mark: f.mark, idx: f.parent ? f.parent.kids.length : 0, depth: f.parent ? f.parent.depth + 1 : 0, kids: [], len: 0, host: null, sig: null };
      if (f.parent) f.parent.kids.push(r);
      bump(freq.tag, tag);
      for (const a of e.attributes) { const n = a.name.toLowerCase(); if (n.startsWith('data-') || n.startsWith('aria-')) bump(freq.name, n); if (n === 'data-testid') bump(freq.tid, stripD(a.value)); }
      for (const t of new Set(cls(e))) bump(freq.cls, t);
      all.push(r); if (r.depth > st.maxDepth) st.maxDepth = r.depth;
      if (tag === 'svg' || SKIP.has(tag)) continue;
      const next = [];
      for (const n of e.childNodes) { if (n.nodeType === 3) r.len += n.nodeValue.trim().length; else if (n.nodeType === 1) next.push({ e: n, parent: r, mark: '' }); }
      let sr = null; try { sr = e.shadowRoot; } catch (x) { sr = null; }
      if (sr) { st.shadow++; r.host = 'open'; for (const n of sr.childNodes) { if (n.nodeType === 3) r.len += n.nodeValue.trim().length; else if (n.nodeType === 1) next.push({ e: n, parent: r, mark: '#shadow' }); } }
      else if (tag.includes('-')) r.host = 'none';
      if (tag === 'iframe') {
        let d = null; try { d = e.contentDocument; } catch (x) { d = null; }
        if (d && d.documentElement) { st.same++; next.push({ e: d.documentElement, parent: r, mark: '#iframe' }); }
        else {
          let h = 'other'; try { const u = new URL(e.getAttribute('src') || '', loc.href || 'about:blank'); const d2 = OK_HOSTS.find((x) => u.hostname === x || u.hostname.endsWith('.' + x)); if (d2) h = d2; } catch (x) { h = 'other'; }
          st.cross.set(h, (st.cross.get(h) || 0) + 1);
        }
      }
      for (let i = next.length - 1; i >= 0; i--) stack.push(next[i]);
    }
    for (let i = all.length - 1; i > 0; i--) all[i].parent.len += all[i].len;

    // ---- descriptions ----
    const describe = (r, withCls, maxCls = 8) => {
      const e = r.e; let s = tagOut(r.tag); let other = 0;
      for (const a of e.attributes) {
        const n = a.name.toLowerCase(); const v = a.value;
        if (n === 'class' || n === 'style' || n === 'id') continue;
        const pn = attrName(n);
        if (!pn) { other++; continue; }
        if (n === 'role') s += ROLES.has(v) ? '[role=' + v + ']' : `[role:${valShape(v)}]`;
        else if (n === 'data-testid') s += (/^[a-z]+(-[a-z]+)*(-\d{1,4})?$/.test(v) && shapeOK(v) && fq(freq.tid, stripD(v)) >= 2) ? `[${pn}=${v}]` : `[${pn}:${opq('testid', v)}]`;
        else s += VALS.has(v) ? `[${pn}=${v}]` : `[${pn}:${valShape(v)}]`;
      }
      if (other) s += `[+${other} other]`;
      if (withCls) {
        const toks = [...new Set(cls(e))];
        s += toks.slice(0, maxCls).map((t) => '.' + gate('cls', t, fq(freq.cls, t) >= 5)).join('');
        if (toks.length > maxCls) s += `{+${toks.length - maxCls} cls}`;
      }
      return s;
    };
    const sigOf = (r) => {
      if (r.sig) return r.sig;
      const names = [...r.e.attributes].map((a) => attrName(a.name.toLowerCase())).filter(Boolean).sort();
      return (r.sig = `${r.mark}${tagOut(r.tag)}[${names.join(',')}]`);
    };
    const pathOf = (r, withIdx) => {
      const steps = [];
      for (let x = r; x; x = x.parent) { steps.unshift(describe(x, withIdx, 4) + (withIdx ? '@' + (x.idx + 1) : '')); if (x.mark) steps.unshift(x.mark); }
      const res = []; for (const s of steps) { const l = res[res.length - 1]; if (l && l.s === s) l.n++; else res.push({ s, n: 1 }); }
      return res.map((x) => (x.n > 1 ? `${x.s} x${x.n}` : x.s)).join(' > ');
    };
    const printedNames = new Map(); let opaqueNames = new Set();
    for (const r of all) for (const a of r.e.attributes) { const n = a.name.toLowerCase(); const p = attrName(n); if (!p) continue; if (/#\d/.test(p)) opaqueNames.add(p); else printedNames.set(p, (printedNames.get(p) || 0) + 1); }

    out.push('ai-chat-exporter dom-probe v2', `path: ${shape(loc.pathname || '')}`);
    out.push(`elements=${all.length}${st.trunc ? ' (scan truncated)' : ''} maxDepth=${st.maxDepth} openShadowRoots=${st.shadow} iframes: sameOrigin=${st.same} crossOrigin=${[...st.cross.values()].reduce((a, b) => a + b, 0)}${[...st.cross].map(([h, n]) => ` ${h}x${n}`).join('')}`);
    const cnt = (f) => all.filter(f).length; const has = (r, n) => r.e.hasAttribute(n);
    out.push(`legacy markers: roleAttrs=${cnt((r) => has(r, 'data-message-author-role'))} dataTurn=${cnt((r) => has(r, 'data-turn'))} turnTestId=${cnt((r) => /^conversation-turn/.test(r.e.getAttribute('data-testid') || ''))} article=${cnt((r) => r.tag === 'article')} srHeadings=${cnt((r) => (r.tag === 'h5' || r.tag === 'h6') && cls(r.e).includes('sr-only'))} main=${cnt((r) => r.tag === 'main')}`);
    const cust = new Map();
    for (const r of all) if (r.tag.includes('-')) { const k = tagOut(r.tag); const c = cust.get(k) || { n: 0, sh: 0 }; c.n++; if (r.host === 'open') c.sh++; cust.set(k, c); }
    out.push(`custom elements: ${[...cust.values()].reduce((a, c) => a + c.n, 0)} total`);
    [...cust].slice(0, 15).forEach(([t, c]) => out.push(`  ${t} x${c.n} openShadow=${c.sh}`));
    out.push(`attr names: ${[...printedNames].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([n, c]) => `${n}x${c}`).join(' ') || '(none)'}`);
    out.push(`opaque attr names (distinct, not printed): ${opaqueNames.size}`);
    out.push(`text buckets: ${BL.map((l, i) => `${i}=${l}`).join(' ')}`);

    // ---- parent-level candidates ----
    const hasMain = all.some((r) => r.tag === 'main' || r.e.getAttribute('role') === 'main');
    const inMain = (r) => { if (!hasMain) return true; for (let x = r; x; x = x.parent) if (x.tag === 'main' || x.e.getAttribute('role') === 'main') return true; return false; };
    const PROSE = new Set('p ul ol li pre code h1 h2 h3 h4 h5 h6 blockquote table span strong em a'.split(' '));
    const CTRL = new Set(['button', 'input', 'textarea', 'select', 'label']);
    const cands = [];
    for (const p of all) {
      if (p.kids.length < 2 || p.tag === 'main' || p.tag === 'body' || p.tag === 'html') continue;
      const tk = p.kids.filter((k) => k.len > 0);
      if (tk.length < 2) continue;
      const cnts = new Map(); for (const k of tk) cnts.set(sigOf(k), (cnts.get(sigOf(k)) || 0) + 1);
      const sigs = [...cnts.keys()];
      const top2 = [...cnts].sort((a, b2) => b2[1] - a[1]).slice(0, 2).map((x) => x[0]);
      const seq = tk.map(sigOf).filter((x) => top2.includes(x));
      let diff = 0; for (let i = 1; i < seq.length; i++) if (seq[i] !== seq[i - 1]) diff++;
      const alt = top2.length === 2 && seq.length >= 4 && seq.length >= 0.75 * tk.length && diff >= 0.8 * (seq.length - 1);
      const frac = (S) => tk.filter((k) => S.has(k.tag)).length / tk.length;
      let inForm = false; for (let x = p; x; x = x.parent) if (x.tag === 'form') { inForm = true; break; }
      const content = frac(PROSE) >= 0.5; const ctrl = frac(CTRL) >= 0.5 || inForm;
      const kind = ctrl ? 'composer/controls (penalized)' : content ? 'content block, not thread (penalized)' : alt ? 'alternating thread' : sigs.length >= 2 ? 'thread hypothesis' : 'repeated list';
      const tier = (ctrl || content) ? 0 : alt ? 3 : sigs.length >= 2 ? 2 : 1;
      const total = tk.reduce((a, k) => a + k.len, 0);
      cands.push({ p, tk, sigs, alt, kind, tier, total, main: inMain(p) });
    }
    // most-specific parent: a candidate dominated (>=70% of its text) by one child that contains another real candidate yields to it
    const below = new Map();
    for (const c of cands) if (c.tier > 0) for (let x = c.p; x; x = x.parent) below.set(x, (below.get(x) || 0) + 1);
    for (const c of cands) {
      const dom = c.tk.find((k) => k.len >= 0.7 * c.total);
      if (dom && c.tier > 0 && (below.get(dom) || 0) >= 1) { c.tier = -1; c.kind += ' [yields to descendant]'; }
    }
    cands.sort((a, b) => (b.tier - a.tier) || (b.total - a.total) || (b.tk.length - a.tk.length));
    const pick = (list, n) => { const ch = []; const taken = new Set(); for (const c of list) { if (ch.length >= n) break; let nested = false; for (let x = c.p; x; x = x.parent) if (taken.has(x)) { nested = true; break; } if (nested) continue; ch.push(c); if (c.alt) for (const k of c.tk) taken.add(k); } return ch; };
    const mainList = pick(cands.filter((c) => c.main), 3); const otherList = pick(cands.filter((c) => !c.main), 2);
    const where = (r) => { for (let x = r; x; x = x.parent) if (['nav', 'aside', 'form', 'header', 'footer', 'dialog'].includes(x.tag)) return x.tag; return 'other'; };
    const skel = (r, depth, max, lines, budget) => {
      if (lines.length >= budget) return;
      lines.push(`${'  '.repeat(depth)}${describe(r, true)} ch=${r.kids.length} t=${bucket(r.len)}${r.mark ? ' ' + r.mark : ''}`);
      if (depth >= max) { if (r.kids.length) lines.push(`${'  '.repeat(depth + 1)}…`); return; }
      for (const k of r.kids.slice(0, 8)) skel(k, depth + 1, max, lines, budget);
      if (r.kids.length > 8) lines.push(`${'  '.repeat(depth + 1)}…+${r.kids.length - 8} more`);
    };
    const entry = (c, title, detail, budget) => {
      out.push(`--- ${title}: textChildren=${c.tk.length} of children=${c.p.kids.length} distinctSignatures=${c.sigs.length} alternating=${c.alt ? 'yes' : 'no'} kind=${c.kind} totalText=t${bucket(c.total)}${c.main ? '' : ` outsideMain(${where(c.p)})`}`);
      out.push(`parent: ${describe(c.p, true)}`);
      c.sigs.forEach((s, i) => out.push(`  S${i + 1} = ${s}`));
      const items = c.tk.map((k) => `${k.idx + 1}:S${c.sigs.indexOf(sigOf(k)) + 1}:t${bucket(k.len)}`);
      out.push(`children (1-based position:signature:text): ${items.slice(0, 40).join(' ')}${items.length > 40 ? ` …+${items.length - 40}` : ''}`);
      if (!detail) return;
      out.push(`path (@N = 1-based child position): ${pathOf(c.p, true)}`);
      c.sigs.slice(0, 3).forEach((s, i) => { const m = c.tk.find((k) => sigOf(k) === s); out.push(`skeleton of a member with S${i + 1}:`); const l = []; skel(m, 1, 5, l, budget); out.push(...l); });
      const mem = new Set(c.tk); const loc2 = new Map();
      for (const r of all) if (['pre', 'code', 'ol', 'ul'].includes(r.tag)) {
        const steps = []; let x = r; while (x && !mem.has(x)) { steps.unshift(r === x ? r.tag : tagOut(x.tag)); x = x.parent; }
        if (!x) continue; const key = `S${c.sigs.indexOf(sigOf(x)) + 1} > ${steps.join(' > ')}`; loc2.set(key, (loc2.get(key) || 0) + 1);
      }
      out.push(`pre/code/ol/ul inside members (relative paths): ${loc2.size}`);
      [...loc2].sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([k, n]) => out.push(`  x${n} ${k}`));
    };
    out.push(`=== candidates INSIDE main${hasMain ? '' : ' (no <main>: whole document)'} (${cands.filter((c) => c.main).length} total, alternating threads first; main/body never candidates) ===`);
    if (!mainList.length) out.push('(none)');
    mainList.forEach((c, i) => entry(c, `main #${i + 1}`, true, i === 0 ? 22 : 12));
    out.push(`=== candidates OUTSIDE main (nav/aside/forms/extension UI; ${cands.filter((c) => !c.main).length} total) ===`);
    if (!otherList.length) out.push('(none)');
    otherList.forEach((c, i) => entry(c, `other #${i + 1}`, false, 0));

    // ---- deepest element holding >=60% of main's text ----
    const mainRec = all.find((r) => r.tag === 'main') || all.find((r) => r.tag === 'body');
    if (mainRec && mainRec.len > 0) {
      let cur = mainRec; for (;;) { const nx = cur.kids.find((k) => k.len >= 0.6 * mainRec.len); if (!nx) break; cur = nx; }
      out.push(`=== deepest element holding >=60% of ${mainRec.tag}'s text (t${bucket(mainRec.len)}) ===`);
      out.push(`${describe(cur, true)} ch=${cur.kids.length} t=${bucket(cur.len)}`, `path: ${pathOf(cur, false)}`);
    } else out.push('=== no text under main/body ===');
    const loc3 = (title, f) => {
      const m = new Map(); for (const r of all) if (f(r)) { const p = pathOf(r.parent || r, false); m.set(p, (m.get(p) || 0) + 1); }
      out.push(`=== ${title}: ${[...m.values()].reduce((a, b) => a + b, 0)} ===`);
      [...m].sort((a, b) => b[1] - a[1]).slice(0, 3).forEach(([p, n]) => out.push(`  x${n} in: ${p}`));
    };
    const inPre = (r) => { for (let x = r.parent; x; x = x.parent) if (x.tag === 'pre') return true; return false; };
    loc3('pre blocks (parent paths)', (r) => r.tag === 'pre');
    loc3('inline code outside pre (parent paths)', (r) => r.tag === 'code' && !inPre(r));
    loc3('lists ul/ol (parent paths)', (r) => r.tag === 'ul' || r.tag === 'ol');
  } catch (err) {
    out.push(`ERROR during probe (${err && err.name}); output above is partial`);
  }
  let lines = out.join('\n').split('\n');
  if (lines.length > 400) lines = lines.slice(0, 399).concat('(output truncated)');
  const text = lines.join('\n');
  let copied = false; try { copy(text); copied = true; } catch (x) { copied = false; }
  const result = `${text}\n[${copied ? 'copied to clipboard' : 'not copied (copy() unavailable) - select and copy the output above'}]`;
  if (typeof console !== 'undefined') console.log(result);
  return result;
})(document, location);
