/**
 * Where a Native Platform Explorer address goes now that Radar replaces it.
 * Radar's edge (PastaPastaPasta/radar workers/edge/src/redirects.ts) maps every
 * explorer page and its parameters, so a known page keeps its path, query and
 * hash; anything else opens Radar's home. The explorer defaulted to testnet
 * and Radar defaults to mainnet, so an address goes to mainnet only if it asks
 * for it, or names no network and the visitor last chose mainnet here
 * (storedNetwork, the explorer's saved choice); everything else goes to
 * testnet.
 *
 * Self-contained: build-retired-site.mjs inlines its source into each page.
 */
export function radarUrl(href, routes, basePath, storedNetwork) {
  const url = new URL(href);
  let path = url.pathname;
  if (basePath && (path === basePath || path.startsWith(`${basePath}/`))) path = path.slice(basePath.length);
  path = path.replace(/\/index\.html$/, '').replace(/\/+$/, '') || '/';
  const known = routes.includes(path);
  const params = new URLSearchParams(known ? url.search : '');
  const mainnet = (url.searchParams.get('network') || storedNetwork) === 'mainnet';
  params.delete('network');
  if (!mainnet) params.set('network', 'testnet');
  const query = params.toString();
  const search = query ? `?${query}` : '';
  return `https://explorer.dashhq.org${known ? path : '/'}${search}${known ? url.hash : ''}`;
}
