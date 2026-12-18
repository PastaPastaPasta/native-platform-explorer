import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { buildRetiredSite, exportedRoutes, retiredPage } from '../retire/build-retired-site.mjs';
import { radarUrl } from '../retire/radar-url.mjs';

// The pages Radar's redirect-targets test checks (PastaPastaPasta/radar apps/web/build/redirect-targets.test.ts).
const RADAR_MAPPED = [
  '/about', '/address', '/broadcast', '/contract', '/contract/document', '/contract/documents', '/contract/token',
  '/dpns', '/dpns/search', '/epoch', '/epoch/detail', '/epoch/history', '/evonode', '/governance/contested',
  '/governance/contested/detail', '/governance/polls', '/groups', '/groups/detail', '/identity', '/identity/lookup',
  '/network/credits', '/network/protocol', '/network/quorums', '/network/shielded', '/network/status', '/offline',
  '/query', '/saved', '/sdk-reference', '/search', '/settings', '/state-transition', '/token', '/token/holders',
  '/tools', '/wallet',
];
const ROUTES = exportedRoutes();
const ID = 'GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec';
const at = (address, basePath = '', stored = null) =>
  radarUrl(new URL(address, 'https://explorer-classic.dashhq.org').href, ROUTES, basePath, stored);

test('every exported page is one Radar maps', () => {
  assert.deepEqual(ROUTES, ['/', ...RADAR_MAPPED]);
});

test('a page keeps its path, query and hash and goes to testnet unless it asked for mainnet', () => {
  assert.equal(at('/'), 'https://explorer.dashhq.org/?network=testnet');
  assert.equal(at(`/identity/?id=${ID}&tab=keys#k`), `https://explorer.dashhq.org/identity?id=${ID}&tab=keys&network=testnet#k`);
  assert.equal(at(`/identity?id=${ID}&network=testnet`), `https://explorer.dashhq.org/identity?id=${ID}&network=testnet`);
  assert.equal(at(`/contract/index.html?id=${ID}&network=mainnet`), `https://explorer.dashhq.org/contract?id=${ID}`);
  assert.equal(at('/?network=mainnet'), 'https://explorer.dashhq.org/');
  assert.equal(at('/network/status/?network=mydevnet'), 'https://explorer.dashhq.org/network/status?network=testnet');
});

test('a link without a network follows the visitor\'s saved choice, as the explorer did', () => {
  assert.equal(at(`/identity/?id=${ID}`, '', 'mainnet'), `https://explorer.dashhq.org/identity?id=${ID}`);
  assert.equal(at(`/identity/?id=${ID}&network=testnet`, '', 'mainnet'), `https://explorer.dashhq.org/identity?id=${ID}&network=testnet`);
  assert.equal(at('/', '', 'mydevnet'), 'https://explorer.dashhq.org/?network=testnet');
  assert.equal(at('/?network=', '', 'mainnet'), 'https://explorer.dashhq.org/');
  assert.equal(at('/nope/', '', 'mainnet'), 'https://explorer.dashhq.org/');
});

test('any other path opens Radar home', () => {
  assert.equal(at(`/nope/?id=${ID}#x`), 'https://explorer.dashhq.org/?network=testnet');
  assert.equal(at('/_next/static/chunks/main.js?network=mainnet'), 'https://explorer.dashhq.org/');
  assert.equal(at('/identity/extra'), 'https://explorer.dashhq.org/?network=testnet');
});

test('a base path is stripped', () => {
  assert.equal(at('/npe/token/holders/?id=x', '/npe'), 'https://explorer.dashhq.org/token/holders?id=x&network=testnet');
  assert.equal(at('/npe/', '/npe'), 'https://explorer.dashhq.org/?network=testnet');
});

function runPage(href, globals = {}) {
  const [, script] = retiredPage(ROUTES, '').match(/<script>([\s\S]*?)<\/script>/);
  const location = { href, replace(to) { this.to = to; } };
  const context = { location, URL, URLSearchParams, setTimeout, ...globals };
  vm.runInNewContext(script, { ...context, self: context });
  return location.to;
}

test('the page script forwards with location.replace', () => {
  const href = 'https://explorer-classic.dashhq.org/dpns/?name=alice.dash';
  assert.equal(runPage(href), 'https://explorer.dashhq.org/dpns?name=alice.dash&network=testnet');
  const blocked = { getItem() { throw new Error('SecurityError'); } };
  assert.equal(runPage(href, { localStorage: blocked }), 'https://explorer.dashhq.org/dpns?name=alice.dash&network=testnet');
  const mainnet = { getItem: (key) => (key === 'npe:network' ? 'mainnet' : null) };
  assert.equal(runPage(href, { localStorage: mainnet }), 'https://explorer.dashhq.org/dpns?name=alice.dash');
});

test('the page script keeps the query where URLSearchParams has no size (Safari 16, Chrome 112)', () => {
  class OldParams extends URLSearchParams {
    get size() { return undefined; }
  }
  assert.equal(
    runPage(`https://explorer-classic.dashhq.org/identity/?id=${ID}`, { URLSearchParams: OldParams }),
    `https://explorer.dashhq.org/identity?id=${ID}&network=testnet`,
  );
});

test('the page script retires the old worker and its caches before forwarding', async () => {
  const done = [];
  const navigator = { serviceWorker: { getRegistrations: async () => [{ unregister: async () => done.push('unregister') }] } };
  const caches = { keys: async () => ['npe:/:v1', 'other'], delete: async (name) => done.push(`delete ${name}`) };
  const forwarded = await new Promise((resolve) => {
    const location = { href: 'https://explorer-classic.dashhq.org/epoch/', replace: resolve };
    const [, script] = retiredPage(ROUTES, '').match(/<script>([\s\S]*?)<\/script>/);
    const context = { location, URL, URLSearchParams, setTimeout, navigator, caches };
    vm.runInNewContext(script, { ...context, self: context });
  });
  assert.equal(forwarded, 'https://explorer.dashhq.org/epoch?network=testnet');
  assert.deepEqual(done.sort(), ['delete npe:/:v1', 'unregister']);
});

test('the build writes every page, the 404 page and the retiring worker', (t) => {
  const out = mkdtempSync(path.join(os.tmpdir(), 'npe-retired-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  buildRetiredSite(out);
  for (const route of ROUTES) assert.ok(existsSync(path.join(out, route, 'index.html')), route);
  assert.ok(readFileSync(path.join(out, '404.html'), 'utf8').includes('location.replace'));
  assert.equal(readFileSync(path.join(out, 'sw.js'), 'utf8'), readFileSync(new URL('../sw/unregister.js', import.meta.url), 'utf8'));
});
