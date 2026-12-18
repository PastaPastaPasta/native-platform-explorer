/**
 * Builds the retired explorer-classic.dashhq.org: every page the explorer
 * exported (src/app/**\/page.tsx) becomes a page that forwards to its Radar
 * address (radar-url.mjs), 404.html sends every other path to Radar's home,
 * and sw.js is the offline worker's kill switch (scripts/sw/unregister.js).
 */
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { radarUrl } from './radar-url.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');

export function exportedRoutes(appDir = path.join(root, 'src/app')) {
  return readdirSync(appDir, { recursive: true })
    .map((file) => file.split(path.sep).join('/'))
    .filter((file) => file === 'page.tsx' || file.endsWith('/page.tsx'))
    .filter((file) => !file.split('/').some((part) => part.startsWith('__') || part.startsWith('(') || part.startsWith('[')))
    .map((file) => `/${file.slice(0, -'page.tsx'.length)}`.replace(/\/+$/, '') || '/')
    .sort();
}

const home = 'https://explorer.dashhq.org/?network=testnet';

/* Inlined into each page. A browser the old offline worker still controls
 * unregisters it and drops its caches on the way out (the worker only updates
 * to the kill switch at the browser's next update check), waiting at most
 * 500 ms for that. */
function forward(target) {
  let gone = false;
  const go = () => {
    if (!gone) location.replace(target);
    gone = true;
  };
  let workers;
  try {
    workers = navigator.serviceWorker;
  } catch {}
  if (!workers) return go();
  setTimeout(go, 500);
  const caches = typeof self.caches === 'undefined' ? null : self.caches;
  Promise.all([
    workers.getRegistrations().then((all) => Promise.all(all.map((r) => r.unregister()))),
    caches && caches.keys().then((names) => Promise.all(names.filter((n) => n.startsWith('npe:')).map((n) => caches.delete(n)))),
  ]).catch(() => undefined).finally(go);
}

export function retiredPage(routes, basePath) {
  const stored = `(() => { try { return localStorage.getItem('npe:network'); } catch { return null; } })()`;
  const target = `(${radarUrl})(location.href, ${JSON.stringify(routes)}, ${JSON.stringify(basePath)}, ${stored})`;
  const script = `(${forward})(${target});`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Moved to Radar Explorer</title>
<script>${script}</script>
<noscript><meta http-equiv="refresh" content="0; url=${home}"></noscript>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:48px 16px;text-align:center;color:#1c1c1c;background:#fff}@media (prefers-color-scheme:dark){body{color:#eee;background:#111}a{color:#8ab4ff}}</style>
</head>
<body>
<p>The Native Platform Explorer has moved to <a href="${home}">Radar Explorer at explorer.dashhq.org</a>.</p>
</body>
</html>
`;
}

export function buildRetiredSite(outDir, { routes = exportedRoutes(), basePath = '' } = {}) {
  rmSync(outDir, { recursive: true, force: true });
  const page = retiredPage(routes, basePath);
  for (const route of routes) {
    const dir = path.join(outDir, route);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'index.html'), page);
  }
  writeFileSync(path.join(outDir, '404.html'), page);
  writeFileSync(path.join(outDir, '.nojekyll'), '');
  copyFileSync(path.join(here, '../sw/unregister.js'), path.join(outDir, 'sw.js'));
  return routes;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outDir = path.join(root, 'out');
  const routes = buildRetiredSite(outDir, { basePath: process.env.NEXT_PUBLIC_BASE_PATH || '' });
  console.log(`Wrote ${routes.length} forwarding pages, 404.html and sw.js to ${outDir}`);
}
