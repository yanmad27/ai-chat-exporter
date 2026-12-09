import { build as esbuild } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Every file referenced by manifest.json must exist in outDir. Returns missing list. */
export function manifestMissingFiles(outDir) {
  const m = JSON.parse(readFileSync(join(outDir, 'manifest.json'), 'utf8'));
  const refs = new Set();
  if (m.action?.default_popup) refs.add(m.action.default_popup);
  if (m.background?.service_worker) refs.add(m.background.service_worker);
  for (const cs of m.content_scripts || []) [...(cs.js || []), ...(cs.css || [])].forEach((f) => refs.add(f));
  Object.values(m.icons || {}).forEach((f) => refs.add(f));
  Object.values(m.action?.default_icon || {}).forEach((f) => refs.add(f));
  // Files injected via chrome.scripting that the manifest cannot declare:
  refs.add('content.js');
  return [...refs].filter((f) => !existsSync(join(outDir, f)));
}

export async function build(outDir = join(root, 'dist')) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  await esbuild({
    entryPoints: { content: join(root, 'src/content/content.js'), popup: join(root, 'src/popup/popup.js') },
    outdir: outDir, bundle: true, format: 'iife', target: 'chrome110', logLevel: 'warning',
  });
  cpSync(join(root, 'src/manifest.json'), join(outDir, 'manifest.json'));
  cpSync(join(root, 'src/popup/popup.html'), join(outDir, 'popup.html'));
  cpSync(join(root, 'src/popup/popup.css'), join(outDir, 'popup.css'));
  cpSync(join(root, 'assets/icons'), join(outDir, 'icons'), { recursive: true });
  const missing = manifestMissingFiles(outDir);
  if (missing.length) throw new Error(`manifest references missing files: ${missing.join(', ')}`);
  return outDir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  build().then((d) => console.log(`Built ${d}`), (e) => { console.error(e.message); process.exit(1); });
}
