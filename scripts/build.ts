/**
 * Builds the app into dist/ (what Vercel serves). Run with `npm run build`.
 *  1. Copies public/ (index.html, icons, manifest, service worker).
 *  2. Bundles the TypeScript in src/app/main.ts into app.js (+ lazy chunks) with esbuild.
 *  3. Builds the CSS with Tailwind: src/styles/index.css → styles.css, intro.css → intro.css, map.css → map.css (with Leaflet's CSS).
 *  4. Fills the service worker's file list and cache version, so the whole app works offline.
 *  5. Writes the release version from package.json into index.html (footer) and the cache name.
 */
import { execFileSync } from 'node:child_process';
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');

/** All files below a folder, as paths relative to it with forward slashes. */
async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listFiles(path)));
    else out.push(relative(dist, path).split('\\').join('/'));
  }
  return out;
}

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await cp(join(root, 'public'), dist, { recursive: true });

// The release version (see CHANGELOG.md) shown in the footer.
const { version: appVersion } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const indexPath = join(dist, 'index.html');
await writeFile(indexPath, (await readFile(indexPath, 'utf8')).replaceAll('__APP_VERSION__', appVersion));

await build({
  entryPoints: [join(root, 'src/app/main.ts')],
  outdir: dist,
  entryNames: 'app',
  bundle: true,
  splitting: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  sourcemap: false,
  chunkNames: 'chunks/[name]-[hash]',
  logLevel: 'warning',
});

// Tailwind's command-line tool, run with this same Node (works the same on Windows, macOS and Linux).
const tailwind = join(root, 'node_modules/@tailwindcss/cli/dist/index.mjs');
for (const [input, output] of [['index.css', 'styles.css'], ['intro.css', 'intro.css'], ['map.css', 'map.css']]) {
  execFileSync(process.execPath, [tailwind, '-i', join(root, 'src/styles', input), '-o', join(dist, output), '--minify'], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

const files = (await listFiles(dist)).filter((f) => f !== 'sw.js' && !f.endsWith('.map'));
const hash = createHash('sha256');
for (const f of files.sort()) hash.update(f).update(await readFile(join(dist, f)));
const version = hash.digest('hex').slice(0, 10);

const swPath = join(dist, 'sw.js');
const sw = (await readFile(swPath, 'utf8'))
  .replace('__VERSION__', `${appVersion}-${version}`)
  .replace('/*__FILES__*/', files.map((f) => JSON.stringify(f)).join(', '));
await writeFile(swPath, sw);
console.log(`Built dist/ v${appVersion} (${files.length} files, cache ${version})`);
