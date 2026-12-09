// Provider-agnostic DOM -> Markdown converter. Works on any DOM Node (browser or jsdom).
// Code and math are "stashed" behind opaque tokens while converting so that final
// whitespace normalization can never touch their content.

const ELEMENT = 1;
const TEXT = 3;
const TOKEN = /(\d+)/g;
const BLOCK_TAGS = new Set(['p', 'div', 'ul', 'ol', 'li', 'pre', 'blockquote', 'table', 'hr', 'section', 'article',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

/** Page text must never contain our placeholder delimiters. */
const clean = (s) => s.replace(/[\uE000\uE001]/g, '');
const ALNUM = /[\p{L}\p{N}]/u;
const encodeUrl = (u) => clean(u).replace(/ /g, '%20').replace(/\(/g, '%28').replace(/\)/g, '%29')
  .replace(/</g, '%3C').replace(/>/g, '%3E');

function stash(ctx, s) {
  if (ctx.inCell) s = s.replace(/\|/g, '\\|'); // keep GFM table cells intact
  ctx.stash.push(s);
  return `${ctx.stash.length - 1}`;
}

const maxRun = (s) => (s.match(/`+/g) || []).reduce((m, r) => Math.max(m, r.length), 0);

/** @param {Element} pre @returns {string} language or '' */
export function detectLanguage(pre) {
  const code = pre.querySelector('code');
  for (const el of [code, pre].filter(Boolean)) {
    const m = /(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(el.getAttribute('class') || '');
    if (m) return m[1];
  }
  // Fallback: header label such as <div>python<button>Copy code</button></div>
  const clone = pre.cloneNode(true);
  clone.querySelectorAll('code, button, svg').forEach((n) => n.remove());
  const label = (clone.textContent || '').trim();
  if (/^[\w+#.-]{1,20}$/.test(label) && !/^(copy|copied)/i.test(label)) return label.toLowerCase();
  return '';
}

function renderPre(pre, ctx) {
  const code = clean((pre.querySelector('code') || pre).textContent || '').replace(/\n$/, '');
  const fence = '`'.repeat(Math.max(3, maxRun(code) + 1));
  return `\n\n${stash(ctx, `${fence}${detectLanguage(pre)}\n${code}\n${fence}`)}\n\n`;
}

const escapeText = (s) => clean(s).replace(/[\\*_[\]<>`~]|&(?=#?\w+;)/g, (m, off, str) =>
  (m === '_' && ALNUM.test(str[off - 1] || '') && ALNUM.test(str[off + 1] || '') ? m : `\\${m}`));

/** Escape block-level markers at the start of lines in plain paragraph text. */
function escapeLineStart(s) {
  return s.replace(/^( {0,3})(?:(#{1,6})(?=\s|$)|([-+])(?=\s)|(\d+)([.)])(?=\s))/gm,
    (m, sp, h, b, d, p) => (d ? `${sp}${d}\\${p}` : `${sp}\\${h || b}`));
}

/** Prefix lines; multi-line stashed blocks get the rest-prefix on each of their lines. */
function prefixLines(body, first, rest, ctx) {
  return body.split('\n').map((line, i) => {
    const withBlocks = line.replace(TOKEN, (m, n) => (ctx.stash[n].includes('\n')
      ? stash(ctx, ctx.stash[n].split('\n').map((l, k) => (k && l ? rest + l : l)).join('\n')) : m));
    return (i === 0 ? first : (line === '' ? '' : rest)) + withBlocks;
  }).join('\n');
}

function renderChildren(node, ctx) {
  let out = '';
  for (const child of node.childNodes) out += render(child, ctx);
  return out;
}

/** Wrap with a delimiter, keeping leading/trailing whitespace outside it. */
function wrapInline(inner, open, close = open) {
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
  return m[2] ? `${m[1]}${open}${m[2]}${close}${m[3]}` : inner;
}

function renderList(el, ctx) {
  const ordered = el.tagName === 'OL';
  let n = parseInt(el.getAttribute('start') || '1', 10);
  const items = [];
  for (const li of el.children) {
    if (li.tagName !== 'LI') continue;
    let body = renderChildren(li, ctx).trim().replace(/\n{2,}/g, '\n');
    const nl = body.indexOf('\n');
    body = escapeLineStart(nl < 0 ? body : body.slice(0, nl)) + (nl < 0 ? '' : body.slice(nl));
    const marker = ordered ? `${n++}. ` : '- ';
    items.push(prefixLines(body, marker, ' '.repeat(marker.length), ctx));
  }
  return `\n\n${items.join('\n')}\n\n`;
}

function renderTable(table, ctx) {
  ctx.inCell = true;
  const rows = [...table.querySelectorAll('tr')].map((tr) =>
    [...tr.children].map((c) => renderChildren(c, ctx).trim().replace(/\|/g, '\\|').replace(/\n+/g, ' ')));
  ctx.inCell = false;
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const line = (r) => `| ${[...r, ...Array(width - r.length).fill('')].join(' | ')} |`;
  const sep = `| ${Array(width).fill('---').join(' | ')} |`;
  return `\n\n${[line(rows[0]), sep, ...rows.slice(1).map(line)].join('\n')}\n\n`;
}

function renderMath(node, ctx) {
  const ann = node.querySelector('annotation[encoding="application/x-tex"]');
  if (!ann) return null;
  const tex = clean(ann.textContent || '').trim();
  if (node.classList.contains('katex-display')) return `\n\n${stash(ctx, `$$\n${tex}\n$$`)}\n\n`;
  return stash(ctx, `$${tex.replace(/\s*\n\s*/g, ' ')}$`);
}

function render(node, ctx) {
  if (node.nodeType === TEXT) return escapeText((node.nodeValue || '').replace(/\s+/g, ' '));
  if (node.nodeType !== ELEMENT) return '';
  const tag = node.tagName.toLowerCase();
  if (node.classList && (node.classList.contains('katex-display') || node.classList.contains('katex'))) {
    const math = renderMath(node, ctx);
    if (math !== null) return math;
  }
  switch (tag) {
    case 'script': case 'style': case 'button': case 'svg': return '';
    case 'pre': return renderPre(node, ctx);
    case 'code': {
      const t = clean(node.textContent || '').replace(/\n/g, ' ');
      const f = '`'.repeat(maxRun(t) + 1);
      const pad = /^`|`$/.test(t) || (t.startsWith(' ') && t.endsWith(' ') && t.trim()) ? ' ' : '';
      return stash(ctx, `${f}${pad}${t}${pad}${f}`);
    }
    case 'p': case 'div': case 'section': case 'article': {
      const inner = renderChildren(node, ctx).trim();
      const hasBlock = [...node.children].some((c) => BLOCK_TAGS.has(c.tagName.toLowerCase()));
      return `\n\n${hasBlock ? inner : escapeLineStart(inner)}\n\n`;
    }
    case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
      return `\n\n${'#'.repeat(Number(tag[1]))} ${renderChildren(node, ctx).trim()}\n\n`;
    case 'ul': case 'ol': return renderList(node, ctx);
    case 'li': return `\n\n- ${renderChildren(node, ctx).trim()}\n\n`;
    case 'blockquote':
      return `\n\n${prefixLines(renderChildren(node, ctx).trim(), '> ', '> ', ctx).replace(/ +$/gm, '')}\n\n`;
    case 'hr': return '\n\n---\n\n';
    case 'br': return '\n';
    case 'strong': case 'b': return wrapInline(renderChildren(node, ctx), '**');
    case 'em': case 'i': return wrapInline(renderChildren(node, ctx), '*');
    case 'del': case 's': return wrapInline(renderChildren(node, ctx), '~~');
    case 'a': {
      const inner = renderChildren(node, ctx);
      const href = (node.getAttribute('href') || '').trim();
      if (!/^(https?:|mailto:)/i.test(href)) return inner;
      return wrapInline(inner, '[', `](${encodeUrl(href)})`);
    }
    case 'img': {
      const src = node.getAttribute('src') || '';
      return /^https?:/i.test(src) ? `![${escapeText(node.getAttribute('alt') || '')}](${encodeUrl(src)})` : '';
    }
    case 'input':
      return node.getAttribute('type') === 'checkbox' ? stash(ctx, node.hasAttribute('checked') || node.checked ? '[x]' : '[ ]') : '';
    case 'table': return renderTable(node, ctx);
    default: return renderChildren(node, ctx);
  }
}

/** Convert a DOM node's content to Markdown. */
export function htmlToMarkdown(node) {
  const ctx = { stash: [] };
  return render(node, ctx).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    .replace(TOKEN, (m, n) => ctx.stash[n]);
}
