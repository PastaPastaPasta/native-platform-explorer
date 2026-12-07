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
const at = (address, basePath = '') => radarUrl(new URL(address, 'https://explorer-classic.dashhq.org').href, ROUTES, basePath);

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

test('any other path opens Radar home', () => {
  assert.equal(at(`/nope/?id=${ID}#x`), 'https://explorer.dashhq.org/?network=testnet');
  assert.equal(at('/_next/static/chunks/main.js?network=mainnet'), 'https://explorer.dashhq.org/');
  assert.equal(at('/identity/extra'), 'https://explorer.dashhq.org/?network=testnet');
});

test('a base path is stripped', () => {
  assert.equal(at('/npe/token/holders/?id=x', '/npe'), 'https://explorer.dashhq.org/token/holders?id=x&network=testnet');
  assert.equal(at('/npe/', '/npe'), 'https://explorer.dashhq.org/?network=testnet');
});

test('the page script forwards with location.replace', () => {
  const html = retiredPage(ROUTES, '');
  const [, script] = html.match(/<script>([\s\S]*?)<\/script>/);
  const location = { href: `https://explorer-classic.dashhq.org/dpns/?name=alice.dash`, replace(to) { this.to = to; } };
  vm.runInNewContext(script, { location, URL, URLSearchParams });
  assert.equal(location.to, 'https://explorer.dashhq.org/dpns?name=alice.dash&network=testnet');
});

test('the build writes every page, the 404 page and the retiring worker', (t) => {
  const out = mkdtempSync(path.join(os.tmpdir(), 'npe-retired-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  buildRetiredSite(out);
  for (const route of ROUTES) assert.ok(existsSync(path.join(out, route, 'index.html')), route);
  assert.ok(readFileSync(path.join(out, '404.html'), 'utf8').includes('location.replace'));
  assert.ok(readFileSync(path.join(out, 'sw.js'), 'utf8').includes('unregister'));
});
