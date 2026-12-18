/**
 * End-to-end check of the retired site against live Radar: serves out/ the way
 * GitHub Pages does, opens a sample address for every exported page (and a few
 * unknown ones) in Chromium, follows the forward and Radar's own redirect, and
 * checks that Radar shows the expected page on the expected network. Then checks that a browser still running the old
 * offline worker is moved to Radar on its next visit.
 *
 *   node scripts/retire/build-retired-site.mjs && node scripts/retire/check-live.mjs
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { exportedRoutes } from './build-retired-site.mjs';

const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../out');
const ID = 'GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec';
const HASH = 'a'.repeat(64);

// Each exported page: sample addresses and the Radar path each must end on.
const SAMPLES = {
  '/': [['/', '/'], ['/?network=mainnet', '/']],
  '/about': [['/about/', '/about'], ['/about', '/about']],
  '/address': [['/address/', '/platform'], ['/address/?addr=tdash1kz9mzv2qqtq0dmqakzhcvj7wkuyhx3f2dhkzc2', '/platform-address/tdash1kz9mzv2qqtq0dmqakzhcvj7wkuyhx3f2dhkzc2']],
  '/broadcast': [['/broadcast/', '/about'], [`/broadcast/?identity=${ID}`, `/identity/${ID}`]],
  '/contract': [['/contract/', '/contracts'], [`/contract/?id=${ID}`, `/contract/${ID}`], [`/contract/?id=${ID}&tab=documents&network=mainnet`, `/contract/${ID}`]],
  '/contract/document': [[`/contract/document/?id=${ID}&type=domain&docId=${ID}&tab=history`, `/document/${ID}/domain/${ID}`]],
  '/contract/documents': [[`/contract/documents/?id=${ID}&type=domain&where=${encodeURIComponent('[["normalizedParentDomainName","==","dash"]]')}&order=normalizedLabel:asc`, `/contract/${ID}/documents/domain`]],
  '/contract/token': [[`/contract/token/?id=${ID}&position=0`, `/contract/${ID}`]],
  '/dpns': [['/dpns/', '/names'], ['/dpns/?name=dash.dash', '/name/dash']],
  '/dpns/search': [['/dpns/search/', '/names']],
  '/epoch': [['/epoch/', '/epochs']],
  '/epoch/detail': [['/epoch/detail/?index=5', '/epoch/5']],
  '/epoch/history': [['/epoch/history/', '/epochs']],
  '/evonode': [['/evonode/', '/masternodes'], [`/evonode/?proTxHash=${HASH}`, `/mn/${HASH}`]],
  '/governance/contested': [['/governance/contested/', '/contests']],
  '/governance/contested/detail': [[`/governance/contested/detail/?contract=${ID}&docType=domain&indexName=parentNameAndLabel&indexValues=${encodeURIComponent('["dash","alice"]')}`, '/contest/alice']],
  '/governance/polls': [['/governance/polls/?window=7d', '/polls']],
  '/groups': [[`/groups/?contractId=${ID}`, `/groups/${ID}`]],
  '/groups/detail': [[`/groups/detail/?contractId=${ID}&position=0`, `/group/${ID}/0`]],
  '/identity': [['/identity/', '/identities'], [`/identity/?id=${ID}&tab=keys`, `/identity/${ID}`], [`/identity?id=${ID}`, `/identity/${ID}`]],
  '/identity/lookup': [['/identity/lookup/', '/identity/lookup']],
  '/network/credits': [['/network/credits/', '/credits']],
  '/network/protocol': [['/network/protocol/', '/protocol']],
  '/network/quorums': [['/network/quorums/', '/quorums']],
  '/network/shielded': [['/network/shielded/', '/shielded']],
  '/network/status': [['/network/status/', '/status'], ['/network/status/?network=mainnet', '/status']],
  '/offline': [['/offline/', '/offline']],
  '/query': [['/query/', '/query']],
  '/saved': [['/saved/', '/saved']],
  '/sdk-reference': [['/sdk-reference/', '/sdk-reference']],
  '/search': [['/search/?q=dash', '/search']],
  '/settings': [['/settings/', '/settings']],
  '/state-transition': [['/state-transition/', '/platform/txs'], [`/state-transition/?hash=${HASH}`, `/platform/tx/${HASH}`]],
  '/token': [['/token/', '/tokens'], [`/token/?id=${ID}&tab=holders`, `/token/${ID}`]],
  '/token/holders': [[`/token/holders/?id=${ID}`, `/token/${ID}/holders`]],
  '/tools': [['/tools/', '/tools/transition'], ['/tools/?tool=proof', '/tools/proof']],
  '/wallet': [['/wallet/', '/about']],
};
const UNKNOWN = [['/not-a-page/', '/'], [`/identity/${ID}`, '/'], ['/_next/static/chunks/main.js', '/']];

function serve(swSource) {
  const server = http.createServer((req, res) => {
    const { pathname } = new URL(req.url, 'http://x');
    if (pathname === '/sw.js') {
      res.writeHead(200, { 'content-type': 'text/javascript', 'cache-control': 'no-cache' });
      return res.end(swSource());
    }
    if (pathname === '/probe/') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<title>probe</title>');
    }
    let file = path.join(out, decodeURIComponent(pathname));
    if (existsSync(file) && statSync(file).isDirectory()) {
      if (!pathname.endsWith('/')) {
        res.writeHead(301, { location: `${pathname}/${new URL(req.url, 'http://x').search}` });
        return res.end();
      }
      file = path.join(file, 'index.html');
    }
    const found = file.startsWith(out) && existsSync(file);
    res.writeHead(found ? 200 : 404, { 'content-type': 'text/html' });
    res.end(readFileSync(found ? file : path.join(out, '404.html')));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function land(page, url) {
  let last = null;
  const seen = (r) => {
    if (r.url().startsWith('https://explorer.dashhq.org/') && r.request().isNavigationRequest()) last = r;
  };
  page.on('response', seen);
  try {
    await page.goto(url, { waitUntil: 'commit' });
    await page.waitForURL((u) => u.hostname === 'explorer.dashhq.org', { timeout: 30_000, waitUntil: 'commit' });
    await page.waitForFunction(() => /(^|· )Radar$/.test(document.title) && document.querySelector('main h1, main [data-page]'), null, { timeout: 30_000 });
  } catch (error) {
    const seenRadar = last ? `${last.status()} ${last.url()}` : 'no Radar response';
    throw new Error(`${error.message.split('\n')[0]} (${seenRadar})`);
  } finally {
    page.off('response', seen);
  }
  if (!last || last.status() >= 300) throw new Error(`Radar answered ${last ? last.status() : 'nothing'}`);
  const final = new URL(page.url());
  const notFound = await page.locator('[data-page="not-found"]').count();
  const title = (await page.title()).replace(/\s+/g, ' ');
  return { final, notFound, title, status: last.status() };
}

const missing = exportedRoutes().filter((route) => !SAMPLES[route]);
if (missing.length) throw new Error(`No sample for ${missing.join(', ')}`);

const retiredWorker = readFileSync(path.join(out, 'sw.js'), 'utf8');
let swSource = () => retiredWorker;
const server = await serve(() => swSource());
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
let failures = 0;
const rows = [];

try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const attempt = async (address, wantPath, wantNetwork) => {
    const problems = [];
    let landed = '';
    try {
      const { final, notFound, title, status } = await land(page, origin + address);
      landed = `${final.pathname}${final.search}  ${status} "${title}"`;
      if (notFound) problems.push('Radar page not found');
      if (final.pathname !== wantPath) problems.push(`expected ${wantPath}`);
      if (final.searchParams.get('network') !== wantNetwork) problems.push(`network=${final.searchParams.get('network')}`);
    } catch (error) {
      problems.push(error.message);
    }
    return { problems, landed };
  };
  // A live site can drop or rate-limit (429) a request; a page fails only if a second try, 10 s later, fails too.
  const check = async (address, wantPath, wantNetwork = address.includes('network=mainnet') ? null : 'testnet') => {
    let { problems, landed } = await attempt(address, wantPath, wantNetwork);
    let note = '';
    if (problems.length) {
      note = `  (retried after: ${problems.join('; ')})`;
      await page.waitForTimeout(10_000);
      ({ problems, landed } = await attempt(address, wantPath, wantNetwork));
    }
    if (problems.length) failures += 1;
    rows.push(`${problems.length ? 'FAIL' : 'ok  '} ${address}\n       → ${landed}${problems.length ? `  [${problems.join('; ')}]` : note}`);
  };
  for (const route of exportedRoutes()) for (const [address, want] of SAMPLES[route]) await check(address, want);
  for (const [address, want] of UNKNOWN) await check(address, want);
  // A visitor whose saved choice was mainnet follows a link that names no network.
  await page.goto(`${origin}/probe/`);
  await page.evaluate(() => localStorage.setItem('npe:network', 'mainnet'));
  await check(`/identity/?id=${ID}`, `/identity/${ID}`, null);
  await check(`/identity/?id=${ID}&network=testnet`, `/identity/${ID}`, 'testnet');
  await context.close();

  // A browser the old worker controls (network first for pages, like scripts/sw/service-worker.js, with the
  // cache as the offline fallback): the next visit loads the forwarding page and the kill switch retires the worker.
  swSource = () => `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => { if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).catch(() => new Response('<title>old explorer</title>old', { headers: { 'content-type': 'text/html' } }))); });`;
  const old = await browser.newContext();
  const tab = await old.newPage();
  await tab.route('https://explorer.dashhq.org/**', (r) => r.abort());
  await tab.goto(`${origin}/probe/`);
  await tab.evaluate(async () => {
    const CACHE = `npe:/:test`;
    await (await caches.open(CACHE)).put('/x', new Response('x'));
    await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
  });
  await tab.reload();
  if (!(await tab.evaluate(() => Boolean(navigator.serviceWorker.controller)))) throw new Error('old worker did not take control');
  swSource = () => retiredWorker;
  const radarRequest = tab.waitForRequest((r) => r.url().startsWith('https://explorer.dashhq.org/'), { timeout: 20_000 });
  await tab.goto(`${origin}/identity/?id=${ID}`).catch(() => undefined);
  const forwarded = (await radarRequest).url();
  await tab.goto(`${origin}/probe/`);
  await tab.waitForFunction(async () => !(await navigator.serviceWorker.getRegistration('/')), null, { timeout: 15_000 }).catch(() => undefined);
  const left = await tab.evaluate(async () => ({ title: document.title, caches: await caches.keys(), registered: Boolean(await navigator.serviceWorker.getRegistration('/')) }));
  const swOk = forwarded === `https://explorer.dashhq.org/identity?id=${ID}&network=testnet` && left.title === 'probe' && !left.registered && left.caches.length === 0;
  if (!swOk) failures += 1;
  rows.push(`${swOk ? 'ok  ' : 'FAIL'} old offline worker retired on next visit → ${forwarded} ${JSON.stringify(left)}`);
  await old.close();
} finally {
  await browser.close();
  server.close();
}

console.log(rows.join('\n'));
console.log(failures ? `\n${failures} failed` : `\nAll ${rows.length} checks passed`);
process.exitCode = failures ? 1 : 0;
