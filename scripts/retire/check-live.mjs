/**
 * End-to-end check of the retired site against live Radar: serves out/ the way
 * GitHub Pages does, opens a sample address for every exported page (and a few
 * unknown ones) in Chromium, follows the forward and Radar's own redirect, and
 * checks the page Radar shows. Then checks that a browser still running the old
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

const SAMPLES = {
  '/': ['/', '/?network=mainnet'],
  '/about': ['/about/'],
  '/address': ['/address/', '/address/?addr=tdash1kz9mzv2qqtq0dmqakzhcvj7wkuyhx3f2dhkzc2'],
  '/broadcast': ['/broadcast/', `/broadcast/?identity=${ID}`],
  '/contract': ['/contract/', `/contract/?id=${ID}`, `/contract/?id=${ID}&tab=documents&network=mainnet`],
  '/contract/document': [`/contract/document/?id=${ID}&type=domain&docId=${ID}&tab=history`],
  '/contract/documents': [`/contract/documents/?id=${ID}&type=domain&where=${encodeURIComponent('[["normalizedParentDomainName","==","dash"]]')}&order=normalizedLabel:asc`],
  '/contract/token': [`/contract/token/?id=${ID}&position=0`],
  '/dpns': ['/dpns/', '/dpns/?name=dash.dash'],
  '/dpns/search': ['/dpns/search/'],
  '/epoch': ['/epoch/'],
  '/epoch/detail': ['/epoch/detail/?index=5'],
  '/epoch/history': ['/epoch/history/'],
  '/evonode': ['/evonode/', `/evonode/?proTxHash=${HASH}`],
  '/governance/contested': ['/governance/contested/'],
  '/governance/contested/detail': [`/governance/contested/detail/?contract=${ID}&docType=domain&indexName=parentNameAndLabel&indexValues=${encodeURIComponent('["dash","alice"]')}`],
  '/governance/polls': ['/governance/polls/?window=7d'],
  '/groups': [`/groups/?contractId=${ID}`],
  '/groups/detail': [`/groups/detail/?contractId=${ID}&position=0`],
  '/identity': ['/identity/', `/identity/?id=${ID}&tab=keys`],
  '/identity/lookup': ['/identity/lookup/'],
  '/network/credits': ['/network/credits/'],
  '/network/protocol': ['/network/protocol/'],
  '/network/quorums': ['/network/quorums/'],
  '/network/shielded': ['/network/shielded/'],
  '/network/status': ['/network/status/', '/network/status/?network=mainnet'],
  '/offline': ['/offline/'],
  '/query': ['/query/'],
  '/saved': ['/saved/'],
  '/sdk-reference': ['/sdk-reference/'],
  '/search': ['/search/?q=dash'],
  '/settings': ['/settings/'],
  '/state-transition': ['/state-transition/', `/state-transition/?hash=${HASH}`],
  '/token': ['/token/', `/token/?id=${ID}&tab=holders`],
  '/token/holders': [`/token/holders/?id=${ID}`],
  '/tools': ['/tools/', '/tools/?tool=proof'],
  '/wallet': ['/wallet/'],
};
const UNKNOWN = ['/not-a-page/', `/identity/${ID}`, '/_next/static/chunks/main.js'];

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
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
    const found = file.startsWith(out) && existsSync(file);
    res.writeHead(found ? 200 : 404, { 'content-type': 'text/html' });
    res.end(readFileSync(found ? file : path.join(out, '404.html')));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function land(page, url) {
  const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForURL((u) => u.hostname === 'explorer.dashhq.org', { timeout: 30_000 });
  await page.waitForSelector('main [data-page], main h1', { timeout: 30_000 }).catch(() => undefined);
  const final = new URL(page.url());
  const notFound = await page.locator('[data-page="not-found"]').count();
  const title = (await page.title()).replace(/\s+/g, ' ');
  return { final, notFound, title, status: response?.status() };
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
  const check = async (address, wantHome) => {
    const { final, notFound, title } = await land(page, origin + address);
    const wantNetwork = address.includes('network=mainnet') ? null : 'testnet';
    const problems = [];
    if (notFound) problems.push('Radar page not found');
    if (final.searchParams.get('network') !== wantNetwork) problems.push(`network=${final.searchParams.get('network')}`);
    if (wantHome && final.pathname !== '/') problems.push('not Radar home');
    if (problems.length) failures += 1;
    rows.push(`${problems.length ? 'FAIL' : 'ok  '} ${address}\n       → ${final.pathname}${final.search}  "${title}"${problems.length ? `  [${problems.join('; ')}]` : ''}`);
  };
  for (const route of exportedRoutes()) for (const address of SAMPLES[route]) await check(address, false);
  for (const address of UNKNOWN) await check(address, true);
  await context.close();

  // A browser the old worker controls: it serves the cached explorer until the new sw.js retires it.
  swSource = () => `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => { if (e.request.mode === 'navigate') e.respondWith(new Response('<title>old explorer</title>old', { headers: { 'content-type': 'text/html' } })); });`;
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
  await tab.waitForFunction(() => document.title === 'old explorer', null, { timeout: 10_000 });
  swSource = () => retiredWorker;
  const radarRequest = tab.waitForRequest((r) => r.url().startsWith('https://explorer.dashhq.org/'), { timeout: 20_000 });
  await tab.goto(`${origin}/identity/?id=${ID}`).catch(() => undefined);
  const forwarded = (await radarRequest).url();
  await tab.goto(`${origin}/probe/`);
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
