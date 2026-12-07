/* Retires the Native Platform Explorer's offline service worker. Browsers that
 * installed it fetch this at their next visit, delete its caches, unregister,
 * and reload the open tabs from the network, where each page now forwards to
 * Radar. */

const CACHE_PREFIX = `npe:${new URL(self.registration.scope).pathname}:`;

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith(CACHE_PREFIX)).map((name) => caches.delete(name)));
    const tabs = await self.clients.matchAll({ type: 'window' });
    await self.registration.unregister();
    await Promise.all(tabs.map((tab) => tab.navigate(tab.url).catch(() => undefined)));
  })());
});
