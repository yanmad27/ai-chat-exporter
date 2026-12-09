// Prints WCAG contrast ratios for the popup's text/background pairs in both themes.
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../src/popup/popup.css', import.meta.url), 'utf8');
const light = css.match(/:root \{([^}]*)\}/)[1];
const dark = css.match(/@media[^{]*\{\s*:root \{([^}]*)\}/)[1];
const vars = (b) => Object.fromEntries([...b.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
const lum = (h) => {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// Text pairs need 4.5; UI components (focus ring, button edge, outline) need 3.
const PAIRS = [['text', 'bg'], ['text', 'surface'], ['muted', 'surface'], ['muted', 'bg'], ['on-accent', 'accent'],
  ['on-accent', 'accent-hover'], ['ok-text', 'ok-bg'], ['err-text', 'err-bg'], ['focus', 'bg'], ['accent', 'bg']];
let bad = 0;
for (const [name, v] of [['light', vars(light)], ['dark', { ...vars(light), ...vars(dark) }]]) {
  for (const [f, b] of PAIRS) {
    const r = ratio(v[f], v[b]);
    const need = f === 'focus' || f === 'accent' ? 3 : 4.5;
    if (r < need) bad++;
    console.log(`${name.padEnd(5)} ${f} on ${b}: ${r.toFixed(2)} ${r >= need ? 'ok' : `FAIL (need ${need})`}`);
  }
}
process.exit(bad ? 1 : 0);
