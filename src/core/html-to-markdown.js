// Provider-agnostic DOM -> Markdown converter. Works on any DOM Node (browser or jsdom).

const ELEMENT = 1;
const TEXT = 3;

/** Pick a fence longer than any backtick run in `code`. */
function fenceFor(code) {
  const runs = code.match(/`+/g) || [];
  const max = runs.reduce((m, r) => Math.max(m, r.length), 0);
  return '`'.repeat(Math.max(3, max + 1));
}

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

function renderPre(pre) {
  const codeEl = pre.querySelector('code');
  const raw = (codeEl || pre).textContent || '';
  const code = raw.replace(/\n+$/, '');
  const lang = detectLanguage(pre);
  const fence = fenceFor(code);
  return `\n\n${fence}${lang}\n${code}\n${fence}\n\n`;
}

function renderChildren(node, ctx) {
  let out = '';
  for (const child of node.childNodes) out += render(child, ctx);
  return out;
}

function renderList(el, ctx) {
  const ordered = el.tagName === 'OL';
  let n = parseInt(el.getAttribute('start') || '1', 10);
  const items = [];
  for (const li of el.children) {
    if (li.tagName !== 'LI') continue;
    let body = renderChildren(li, ctx).trim();
    if (!body.includes('```')) body = body.replace(/\n{2,}/g, '\n');
    const marker = ordered ? `${n++}. ` : '- ';
    const pad = ' '.repeat(marker.length);
    items.push(marker + body.split('\n').map((l, i) => (i === 0 || l === '' ? l : pad + l)).join('\n'));
  }
  return `\n\n${items.join('\n')}\n\n`;
}

function renderTable(table, ctx) {
  const rows = [...table.querySelectorAll('tr')].map((tr) =>
    [...tr.children].map((c) => renderChildren(c, ctx).trim().replace(/\|/g, '\\|').replace(/\n+/g, ' ')),
  );
  if (!rows.length) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const line = (r) => `| ${[...r, ...Array(width - r.length).fill('')].join(' | ')} |`;
  const sep = `| ${Array(width).fill('---').join(' | ')} |`;
  return `\n\n${[line(rows[0]), sep, ...rows.slice(1).map(line)].join('\n')}\n\n`;
}

function render(node, ctx) {
  if (node.nodeType === TEXT) return (node.nodeValue || '').replace(/\s+/g, ' ');
  if (node.nodeType !== ELEMENT) return '';
  const tag = node.tagName.toLowerCase();
  switch (tag) {
    case 'script': case 'style': case 'button': case 'svg': return '';
    case 'pre': return renderPre(node);
    case 'code': {
      const t = node.textContent || '';
      const f = '`'.repeat((t.match(/`+/g) || []).reduce((m, r) => Math.max(m, r.length), 0) + 1);
      return `${f}${t}${f}`;
    }
    case 'p': case 'div': case 'section': case 'article':
      return `\n\n${renderChildren(node, ctx).trim()}\n\n`;
    case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
      return `\n\n${'#'.repeat(Number(tag[1]))} ${renderChildren(node, ctx).trim()}\n\n`;
    case 'ul': case 'ol': return renderList(node, ctx);
    case 'li': return `\n\n- ${renderChildren(node, ctx).trim()}\n\n`;
    case 'blockquote':
      return `\n\n${renderChildren(node, ctx).trim().split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')}\n\n`;
    case 'hr': return '\n\n---\n\n';
    case 'br': return '\n';
    case 'strong': case 'b': { const t = renderChildren(node, ctx).trim(); return t ? `**${t}**` : ''; }
    case 'em': case 'i': { const t = renderChildren(node, ctx).trim(); return t ? `*${t}*` : ''; }
    case 'del': case 's': { const t = renderChildren(node, ctx).trim(); return t ? `~~${t}~~` : ''; }
    case 'a': {
      const t = renderChildren(node, ctx).trim();
      const href = node.getAttribute('href');
      return href && t ? `[${t}](${href})` : t;
    }
    case 'img': {
      const src = node.getAttribute('src');
      return src && !src.startsWith('data:') ? `![${node.getAttribute('alt') || ''}](${src})` : '';
    }
    case 'table': return renderTable(node, ctx);
    default: return renderChildren(node, ctx);
  }
}

/** Convert a DOM node's content to Markdown. */
export function htmlToMarkdown(node) {
  return render(node, {}).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
