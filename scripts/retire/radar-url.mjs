/**
 * Where a Native Platform Explorer address goes now that Radar replaces it.
 * Radar's edge (PastaPastaPasta/radar workers/edge/src/redirects.ts) maps every
 * explorer page and its parameters, so a known page keeps its path, query and
 * hash; anything else opens Radar's home. The explorer defaulted to testnet
 * and Radar defaults to mainnet, so every address without ?network=mainnet is
 * sent with ?network=testnet.
 *
 * Self-contained: build-retired-site.mjs inlines its source into each page.
 */
export function radarUrl(href, routes, basePath) {
  const url = new URL(href);
  let path = url.pathname;
  if (basePath && (path === basePath || path.startsWith(`${basePath}/`))) path = path.slice(basePath.length);
  path = path.replace(/\/index\.html$/, '').replace(/\/+$/, '') || '/';
  const known = routes.includes(path);
  const params = new URLSearchParams(known ? url.search : '');
  const mainnet = url.searchParams.get('network') === 'mainnet';
  params.delete('network');
  if (!mainnet) params.set('network', 'testnet');
  const search = params.size ? `?${params}` : '';
  return `https://explorer.dashhq.org${known ? path : '/'}${search}${known ? url.hash : ''}`;
}
