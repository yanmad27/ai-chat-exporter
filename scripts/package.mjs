// Zips dist/ into release/ai-chat-exporter-<version>.zip using the system `zip` CLI.
// Why the CLI: preinstalled on ubuntu runners and macOS, no dependency. Entries are
// sorted, `-X` drops extra attrs (uid/gid), `-D` drops directory entries. Entry order
// and names are deterministic; timestamps follow file mtimes (not needed for the store).
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function listFiles(dir, prefix = '') {
  const out = [];
  for (const e of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(dir, rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

export function packageZip({ distDir = join(root, 'dist'), outDir = join(root, 'release') } = {}) {
  const manifest = JSON.parse(readFileSync(join(distDir, 'manifest.json'), 'utf8'));
  if (!manifest.version) throw new Error('dist/manifest.json has no version');
  const files = listFiles(distDir).sort();
  mkdirSync(outDir, { recursive: true });
  const zipPath = join(outDir, `ai-chat-exporter-${manifest.version}.zip`);
  rmSync(zipPath, { force: true });
  execFileSync('zip', ['-X', '-D', '-q', zipPath, '-@'], { cwd: distDir, input: files.join('\n') + '\n' });
  return { zipPath, version: manifest.version, files };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { zipPath, files } = packageZip();
    console.log(`Packaged ${files.length} files -> ${zipPath}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `zip_path=${zipPath}\n`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
