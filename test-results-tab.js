// Regression test for the Amazon Now fetch layer — run: node test-results-tab.js
// Loads the real parser/fetch functions out of src/deals.js (relative path), feeds
// them the sample tez payload in fixtures/sample-api.json, and checks that every
// fetched item renders as a card. Also covers the self-test, the /s HTML fallback,
// retry/backoff, error diagnostics, CSV export and unit-price math. No network.
const fs = require('fs'), path = require('path');
const fullScanFixture = require('./fixtures/full-scan');
const ROOT = __dirname;
const src = fs.readFileSync(path.join(ROOT, 'src/deals.js'), 'utf8');
const scanConstants = src.match(/^  const QUICK_PAGE_CAP .*;$/m)[0] + '\n';
let pass = 0, fail = 0;
function check(name, ok, extra) {
  if (ok) { pass++; console.log('  ok - ' + name); }
  else { fail++; console.log('  FAIL - ' + name + (extra ? ' :: ' + extra : '')); }
}

// ---- stub the browser globals the fetch layer touches at load/call time ----
global.window = {
  set fetch(mock) {
    this.request = async (url, options) => ({ url, ...await mock(url, options) });
  },
  get fetch() { return this.request; }
};
global.document = { cookie: '', querySelector: () => null, querySelectorAll: () => [], documentElement: { innerHTML: '' } };
global.location = { hostname: 'www.amazon.in', search: '' };
const session = new Map();
global.sessionStorage = { getItem: key => session.get(key), setItem: (key, value) => session.set(key, value), removeItem: key => session.delete(key) };
function fixtureCard(opening, body) {
  const attr = (tag, name) => tag?.match(new RegExp('(?:^|\\s)' + name + '=["\']([^"\']*)["\']'))?.[1] ?? null;
  const text = html => html.replace(/<[^>]*>/g, '');
  const tags = body.match(/<[\w-]+\b[^>]*>/g) || [];
  const byAttr = name => tags.find(tag => attr(tag, name) !== null);
  const textNode = value => value == null ? null : { textContent: text(value) };
  return {
    getAttribute: name => attr(opening, name),
    textContent: text(body),
    querySelectorAll: selector => (selector === 'a[href]' ? tags.filter(tag => /^<a\b/.test(tag) && attr(tag, 'href') !== null)
      : tags.filter(tag => attr(tag, 'aria-label') !== null || attr(tag, 'alt') !== null))
      .map(tag => ({ getAttribute: name => attr(tag, name) })),
    querySelector(selector) {
      if (selector.startsWith('.puis-sponsored')) return /puis-sponsored-label-text|sp-sponsored-result/.test(body) ? {} : null;
      if (selector.startsWith('h2')) return textNode(body.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/)?.[1] || body.match(/data-cy="title-recipe"[^>]*>([^<]+)/)?.[1]);
      if (selector.startsWith('.a-price')) {
        const strike = !selector.includes(':not');
        const prices = [...body.matchAll(/<span class="a-price"([^>]*)>\s*<span class="a-offscreen">([^<]+)/g)];
        return textNode(prices.find(match => match[1].includes('data-a-strike') === strike)?.[2]);
      }
      const tagged = selector === 'img.s-image' ? tags.find(tag => tag.startsWith('<img') && attr(tag, 'class')?.split(' ').includes('s-image'))
        : selector.includes('][') ? tags.find(tag => attr(tag, 'data-csa-c-price-to-pay') !== null && attr(tag, 'data-csa-c-strike-through-price') !== null)
          : byAttr('data-csa-c-price-to-pay');
      return tagged ? { getAttribute: name => attr(tagged, name) } : null;
    }
  };
}
global.DOMParser = class {
  parseFromString(html) {
    const cards = [...html.matchAll(/(<div\b[^>]*\bdata-asin=["'][^"']+["'][^>]*>)([\s\S]*?)<\/div>/g)].map(match => fixtureCard(match[1], match[2]));
    return {
      querySelectorAll: selector => selector.startsWith('div[data-asin]')
        ? cards.filter(card => !selector.includes('data-component-type') || card.getAttribute('data-component-type') === 's-search-result')
        : [],
      querySelector: selector => {
        const target = selector.match(/page=(\d+)/)?.[1];
        if (!target) return /s-pagination-next s-pagination-disabled/.test(html);
        return /<a[^>]*\bs-pagination-next\b/.test(html) || new RegExp('href="[^"]*page=' + target + '(?=[&"])').test(html);
      }
    };
  }
};

// ---- load the fetch layer: everything up to the OFFSITE line, plus a store stub ----
const end = src.indexOf('  // Live data can only be read');
if (end < 0) throw new Error('slice anchor missing in src/deals.js');
const head = src.slice(src.indexOf('(function boot() {'), end);
const delays = [];
const lib = (setTimeout => eval(head + `
var store = { brandId: 'TESTBRAND1', lat: '28.61', lon: '77.20', groups: [] };
const save = () => {};
return { extract, normalise, price, first, guessBrand, classifyFetchError, pageResult, extractFromSearchHtml, selfTest, toCSV, fetchPage, esc, jobs: P.jobs, searchJobs: P.searchJobs, groups: GROUPS, brandId, locInput: P.locInput, deliveryInfo, nativeLocationButton, locationLabel, fetchDeliveryInfo, store };
})();`))((fn, ms) => { delays.push(ms); fn(); });

const bootGuard = head.slice(0, head.indexOf("  // The page's own window"));
let legacyRunning = true, stopClicks = 0, hidden = 0, mounts = 0, legacyChange;
let legacySettings = {};
const legacyWindow = { __ANR__: { hide: () => { hidden++; } } };
const legacyRoot = { querySelector: () => legacyRunning ? { click: () => { stopClicks++; } } : null };
const legacyHost = { shadowRoot: legacyRoot, remove() {} };
const legacyDocument = { getElementById: () => legacyHost, body: { children: [] } };
class LegacyObserver {
  constructor(fn) { legacyChange = fn; }
  observe() {}
  disconnect() {}
}
new Function('window', 'document', 'MutationObserver', 'mount', bootGuard + 'mount(); })();')(
  legacyWindow, legacyDocument, LegacyObserver, () => { mounts++; legacySettings.newFavorite = true; });
check('legacy upgrade signals Stop and does not mount while the outgoing scanner can still save',
  stopClicks === 1 && !mounts && !hidden);
legacySettings = { lastScan: 1 };
legacyRunning = false;
legacyChange();
check('legacy upgrade mounts only after the outgoing scan has settled',
  mounts === 1 && hidden === 1 && legacySettings.newFavorite && legacySettings.lastScan === 1);

const oldQueryAll = document.querySelectorAll;
for (const [location, label] of [['#glow-ingress-line2', 'Gurugram 122001'], ['#glow-ingress-line1', 'Delivering to 122001'],
  ['[data-testid="amazon-now-location"]', 'Change location, 122001'], ['#nav-global-location-popover-link', 'Home 122001']]) {
  document.querySelectorAll = selector => selector.includes(location) ? [{ textContent: '' }, { getAttribute: () => label }] : [];
  check('location detection accepts the active pincode in ' + location, lib.deliveryInfo().pincode === '122001');
}
document.querySelectorAll = selector => selector.includes('amazon-now-location') ? [{ textContent: 'Delivering to  Home - HSR Layout\u200c' }] : [];
check('location chip shows the Amazon Now address label when the page has no pincode', lib.deliveryInfo().label === 'Home - HSR Layout' && !lib.deliveryInfo().pincode);
check('location labels drop Amazon action text', lib.locationLabel('Update location') === '' && lib.locationLabel('Deliver to Bengaluru 560034\u200c') === 'Bengaluru 560034');
document.querySelectorAll = () => [{ textContent: 'Apartment 38299107 and invalid 012345' }];
check('location detection ignores longer numbers and invalid pincodes', !lib.deliveryInfo().pincode);
const hiddenLocation = { getClientRects: () => [] }, nativeLocation = { getClientRects: () => [1], getAttribute: () => null };
document.querySelectorAll = selector => selector.includes('#nav-global-location-popover-link')
  ? [hiddenLocation, nativeLocation].map(button => ({ closest: () => button })) : [];
global.getComputedStyle = () => ({ visibility: 'visible' });
check('location action selects the visible native control instead of a hidden duplicate', lib.nativeLocationButton() === nativeLocation);
delete global.getComputedStyle;
document.querySelectorAll = oldQueryAll;

// ---- grab unitOf (+ its UNITS table) from the Filtering section ----
function grabFn(name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) throw new Error('missing function ' + name);
  const j = src.indexOf('{', i);
  let depth = 0;
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}') { depth--; if (!depth) return src.slice(i, k + 1); }
  }
  throw new Error('unbalanced ' + name);
}
const uStart = src.indexOf('const UNITS =');
const unitsSrc = src.slice(uStart, src.indexOf('};', uStart) + 2);
const unitOf = eval('(function () {\n' + unitsSrc + '\n' + grabFn('unitOf') + '\nreturn unitOf; })();');

// ---- grab the default results-tab sort ----
const byDiscMatch = src.match(/disc: \['Highest discount', (\(a, b\) => [^\]]+)\]/);
if (!byDiscMatch) throw new Error('discount sort missing in src/deals.js');
const byDisc = eval(byDiscMatch[1]);

// ---- response stub ----
function resp(o) {
  const status = o.status || 200;
  return {
    status, ok: status >= 200 && status < 300,
    headers: { get: h => (h.toLowerCase() === 'content-type' ? (o.ct || 'application/json') : null) },
    json: async () => o.json, text: async () => o.text ?? (o.json === undefined ? '' : JSON.stringify(o.json))
  };
}
const renderCard = new Function('esc', 'ic', '$inr', 'spark', 'return ' + grabFn('card'))(lib.esc, () => '', n => '₹' + n, () => '');
function renderCards(products) {
  return products.map(p => renderCard(p, false, {})).join('');
}

(async () => {
{
  const oldFetch = global.window.fetch, urls = [];
  global.window.fetch = async url => { urls.push(url); return { ok: true, text: async () => JSON.stringify({ deliveryShortLine: 'Bengaluru 560034\u200c', deliveryLine2: 'Update location' }) }; };
  const fetched = await lib.fetchDeliveryInfo();
  const queryAll = document.querySelectorAll;
  document.querySelectorAll = () => [];
  check('the delivery pincode is fetched from Amazon when the page header has none',
    fetched.pincode === '560034' && /get-location-label/.test(urls[0]) && lib.deliveryInfo().pincode === '560034' && lib.deliveryInfo().label === 'Bengaluru 560034');
  document.querySelectorAll = queryAll;
  global.window.fetch = oldFetch;
}
  console.log('== 1. parser: 70 valid tez items in, 70 renderable products out ==');
  const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/sample-api.json'), 'utf8'));
  const items = lib.extract(fixture, 'Test');
  check('extract returns 70 items (5 invalid entries skipped)', items.length === 70, 'got ' + items.length);
  const gate = items.filter(p => p.id && p.title && p.price > 0 && p.mrp >= p.price && p.disc >= 0 && p.disc <= 100 && p.url.indexOf('https://www.amazon.in/dp/') === 0);
  check('all 70 pass the render gate (id/title/price/mrp/disc/url)', gate.length === 70, 'gated ' + gate.length);
  const cards = renderCards(gate);
  check('70 items render as 70 cards', (cards.match(/<article class="card\b/g) || []).length === 70);
  check('string buyingPrice parsed (item 6)', items[5].price === 104, 'got ' + items[5].price);
  check('missing listPrice falls back to mrp = price (item 1)', items[0].mrp === items[0].price);
  check('discount computed from prices when savings missing (item 8)', items[7].disc === Math.round((336 - 106) / 336 * 100), 'got ' + items[7].disc);
  const zeroSavings = { title: 'Rice', buyingPrice: 10, listPrice: 100, savings: { percentage: 0 } };
  check('zero savings uses the price-derived discount, but keeps zero when prices match',
    lib.normalise(zeroSavings, 'Pantry').disc === 90 && lib.normalise({ ...zeroSavings, listPrice: 10 }, 'Pantry').disc === 0);

  console.log('== 2. built-in self-test (same function the sidebar button runs) ==');
  const st = lib.selfTest();
  st.checks.forEach(c => check('self-test: ' + c.name, c.pass === true));
  check('self-test overall ok', st.ok === true);

  console.log('== 3. error diagnostics (blank grid must say why) ==');
  check('503 classified', lib.classifyFetchError(503, '').indexOf('503') !== -1);
  check('403 classified', lib.classifyFetchError(403, '').indexOf('403') !== -1);
  check('non-JSON classified as sign-in/robot-check', lib.classifyFetchError(200, 'text/html').indexOf('robot') !== -1);

  console.log('== 4. CSV export + unit price ==');
  const csv = lib.toCSV(items.slice(0, 2));
  check('CSV has header + 2 rows', csv.split('\n').length === 3 && csv.indexOf('"Title","Brand","Category"') === 0);
  for (const prefix of ['=', '+', '-', '@', ' =']) {
    const row = lib.toCSV([{ ...items[0], title: prefix + 'test', brand: 'Quoted "brand"', save: -5 }]).split('\n')[1];
    check('CSV neutralizes ' + JSON.stringify(prefix) + ' in text and preserves numeric cells',
      row.startsWith(`"'${prefix}test","Quoted ""brand""",`) && row.includes(',"-5",'));
  }
  check('unit price: 10 kg', JSON.stringify(unitOf('Test Atta 10 kg')) === JSON.stringify({ base: 'kg', qty: 10 }));
  check('unit price: 500 g = 0.5 kg', unitOf('Sugar 500 g').qty === 0.5);
  check('unit price: 1 L', unitOf('Milk 1 L').base === 'L');

  console.log('== 5. fetchPage with stubbed fetch: retry, metadata paging, /s fallback ==');
  const kwJob = { kind: 'kw', q: 'diwali', g: { name: 'Snacks (search)' } };
  const [catJob] = lib.jobs({ groups: ['staples'] });
  const merchJob = lib.jobs({ groups: ['icecream'] }).find(job => job.merch);
  const prefix = 'https://www.amazon.in/s?i=amazontez&srs=100147972031&bbn=100147972031';
  const refiner = '%2Cp_n_pct-off-with-tax%3A27060457031';
  const suffix = '&almBrandId=PAGEBRAND1&dc&page=2';
  const cases = [
    [{ kind: 'top', high: true }, prefix + '&rh=n%3A100147972031' + refiner + '&s=pct-off-with-tax' + suffix],
    [{ kind: 'top', high: true, price: '0-5000' }, prefix + '&rh=n%3A100147972031' + refiner + '%2Cp_36%3A0-5000&s=pct-off-with-tax' + suffix],
    [{ kind: 'top', high: true, q: 'sarson saag' }, prefix + '&k=sarson%20saag&rh=n%3A100147972031' + refiner + '&s=pct-off-with-tax' + suffix],
    [{ kind: 'top', q: 'sarson saag', sort: 'relevanceblender' }, prefix + '&k=sarson%20saag&rh=n%3A100147972031&s=relevanceblender' + suffix],
    [catJob, 'https://www.amazon.in/tez/browse/category?nodeId=204870009031&brandId=PAGEBRAND1&offset=3'],
    [merchJob, 'https://www.amazon.in/tez/browse/merch?nodeId=216450600031&brandId=PAGEBRAND1&offset=3']
  ];
  const referenceCalls = [];
  global.location = new URL('https://www.amazon.in/tez/browse/home');
  global.document.querySelectorAll = () => [{ textContent: '{"almBrandId":"PAGEBRAND1"}' }];
  global.window.fetch = async (url, options) => { referenceCalls.push([url, options]); return resp({ status: 403 }); };
  for (const [job] of cases) await lib.fetchPage(job, 2, {}, 3);
  check('equivalent calls exactly match reference URLs and fetch options with the page Brand ID',
    JSON.stringify(referenceCalls) === JSON.stringify(cases.map(([, url]) => [url, { credentials: 'include' }])));
  global.document.querySelectorAll = () => [];
  const beforeScopedCalls = referenceCalls.length;
  await lib.fetchPage(cases[0][0], 2, {}, 3);
  check('page Brand ID is reused from session storage even when no longer in the markup', referenceCalls.at(-1)?.[0] === cases[0][1] && referenceCalls.length === beforeScopedCalls + 1);
  const savedDeals = { _cache: { a: {} }, prices: { a: 1 }, hist: { a: [[1, 1]] }, lastScan: 1, list: { a: 1 } };
  Object.assign(lib.store, savedDeals);
  const locationState = { products: new Map([['a', {}]]) };
  let persistedLocationStore;
  const syncLocation = new Function('deliveryInfo', 'S', 'store', 'save',
    'let lastPincode = "122001", locationRequested = false, locationHint = false; const locationKey = "test-pincode"; return ' + grabFn('syncDeliveryLocation'))(
    () => ({ pincode: '110001' }), locationState, lib.store, () => { persistedLocationStore = { ...lib.store }; });
  syncLocation();
  check('changing pincode invalidates only the Brand ID, preserves deal data and prompts a rescan without saving a lock',
    locationState.locationChanged && locationState.products.has('a') && !lib.brandId() && !session.has('__aznowBrandId')
    && !persistedLocationStore.locationChanged && !persistedLocationStore.locationNeedsBrand
    && Object.entries(savedDeals).every(([key, value]) => persistedLocationStore[key] === value));
  global.document.querySelectorAll = () => [{ textContent: '{"almBrandId":"NEWBRAND1"}' }];
  check('the Brand ID detected from the location page replaces the cache',
    lib.brandId() === 'NEWBRAND1' && session.get('__aznowBrandId') === 'NEWBRAND1');
  global.document.querySelectorAll = () => [];
  session.clear();
  lib.store.brandId = '';
  const missing = await lib.fetchPage({ kind: 'top' }, 1, {});
  check('search does not send a request without an Amazon Now Brand ID', missing.length === 0 && /No Brand ID/.test(missing.error) && referenceCalls.length === beforeScopedCalls + 1);
  lib.store.brandId = 'TESTBRAND1';
  const iceCreamUrls = [];
  global.window.fetch = async url => {
    iceCreamUrls.push(new URL(url).pathname.split('/').pop());
    return resp({ json: {} });
  };
  for (const job of lib.jobs({ groups: ['icecream'] })) await lib.fetchPage(job, 1, { stop: false });
  check('only the Ice Cream Store job uses merch', iceCreamUrls.join() === 'category,category,category,category,merch');
  // 5a. tez returns the 70-item page, metadata says more pages exist.
  global.window.fetch = async () => resp({ json: fixture });
  let r = await lib.fetchPage(kwJob, 1, { stop: false });
  check('tez page: 70 items, more=true from metadata', r.length === 70 && r.more === true, 'len ' + r.length + ' more ' + r.more);
  const offsets = [];
  const cursorPage = (nextOffset, hasMoreWidgets) => resp({ json: { data: { widgets: [], metadata: { nextOffset, hasMoreWidgets } } } });
  const nextPages = [cursorPage(24, true), cursorPage('31'), cursorPage(31, false)];
  global.window.fetch = async url => {
    offsets.push(new URL(url).searchParams.get('offset'));
    return nextPages.shift();
  };
  const scanStore = { favs: [], list: {}, groups: [] };
  const scanState = { products: new Map(), fetchErrors: new Map(), tab: 'best' };
  const scanJobs = [kwJob];
  const toasts = [];
  let syncScanLocation = () => {}, scanSaves = 0, priceWrites = 0;
  let useSelectedGroups = false;
  const progressive = [];
  const filterStart = src.indexOf('  const DISCOUNT_TIERS');
  const filterEnd = src.indexOf('  // ───────────────────────── UI', filterStart);
  const runScan = new Function('P', 'store', 'S', 'OFFSITE', 'render', 'scheduleRender', 'ingest', 'recordPrices', 'save', 'notify', 'toast', 'rq', 'syncDeliveryLocation',
    scanConstants + src.slice(src.indexOf('  const PRICE_BANDS'), src.indexOf('  const UNIT_LABELS'))
    + src.match(/const RELOAD_LOCATION = .+;/)[0] + ' return async ' + grabFn('scan'))(
    { jobs: st => useSelectedGroups ? lib.jobs(st) : scanJobs, searchJobs: lib.searchJobs, pace: async () => {}, fetchPage: lib.fetchPage,
      brandId: lib.brandId, deliveryInfo: lib.deliveryInfo }, scanStore, scanState,
    false, () => {}, () => progressive.push([scanState.scanning, scanState.products.size, scanState.fetched]), products => {
      const before = scanState.products.size;
      for (const p of products) if (!scanState.products.has(p.id)) scanState.products.set(p.id, p);
      return scanState.products.size - before;
    }, () => { priceWrites++; }, () => { scanSaves++; }, () => {}, msg => toasts.push(msg), 0, () => syncScanLocation());
  scanState.locationChanged = true;
  session.delete('__aznowBrandId');
  lib.store.brandId = '';
  await runScan();
  check('scanning is blocked after a location change without a Brand ID and prompts for reload',
    !offsets.length && !scanState.scanning && /Reload the page after changing location/.test(toasts.pop()));
  lib.locInput('brandId', 'MANUALBRAND');
  await runScan();
  check('entering a manual Brand ID in Tools allows a scan after a location change',
    !scanState.locationChanged && scanState.ctl.debug.brand.id === 'MANUALBRAND' && offsets.length > 0);
  lib.locInput('brandId', 'TESTBRAND1');
  check('browser scan follows cursor across empty pages and stops on hasMoreWidgets=false', offsets.join() === '0,24,31', offsets.join());
  offsets.length = 0;
  const fallbackPages = [cursorPage(undefined, true), cursorPage(8, true), cursorPage(undefined, true), cursorPage(undefined, false)];
  const [categoryJob] = lib.jobs({ groups: ['icecream'] });
  scanJobs[0] = categoryJob;
  global.window.fetch = async url => {
    offsets.push(new URL(url).searchParams.get('offset'));
    return fallbackPages.shift();
  };
  await runScan();
  check('category scan increments cursorless offsets by one and follows explicit cursors', offsets.join() === '0,1,8,9', offsets.join());
  scanJobs[0] = kwJob;
  let pin = '122001', releaseOldPage;
  syncScanLocation = new Function('deliveryInfo', 'S', 'store', 'save', 'stopScan',
    'let lastPincode = "122001", locationRequested = false, locationHint = false, rq = 0; const locationKey = "test-pincode"; return ' + grabFn('syncDeliveryLocation'))(
    () => ({ pincode: pin }), scanState, lib.store, () => {},
    () => { scanState.ctl.stop = true; scanState.ctl.controller.abort(); });
  const writesBeforeMove = priceWrites, savesBeforeMove = scanSaves;
  global.window.fetch = () => new Promise(resolve => { releaseOldPage = resolve; });
  const oldAreaScan = runScan();
  const oldAreaCtl = scanState.ctl;
  pin = '110001';
  releaseOldPage(resp({ json: fixture }));
  await oldAreaScan;
  check('a location change aborts the old scan, dropping its pending page and all scan price writes and saves',
    oldAreaCtl.controller.signal.aborted && oldAreaCtl.disposed && !scanState.scanning
    && !scanState.products.size && scanState.scanDetails[0].stop === 'Delivery location changed'
    && priceWrites === writesBeforeMove && scanSaves === savesBeforeMove);
  syncScanLocation = () => {};
  lib.locInput('brandId', 'TESTBRAND1');
  // 5b. tez empty on page 1 -> /s HTML fallback returns cards (sponsored skipped).
  const html = '<div data-asin="B0FB000001"><h2><a href="/dp/B0FB000001?almBrandId=TESTBRAND1"><span>Diwali Diya Set</span></a></h2><span data-csa-c-price-to-pay="99" data-csa-c-strike-through-price="329"></span><img class="s-image" src="https://example.com/d1.jpg"></div>'
    + '<div data-asin="B0FB000002"><h2><a><span>Sponsored Diya</span></a></h2><span class="puis-sponsored-label-text">Sponsored</span><span data-csa-c-price-to-pay="10" data-csa-c-strike-through-price="20"></span></div>'
    + '<div data-asin="B0FB000003"><h2><a href="/tez/dp/B0FB000003"><span>Diwali Lights Pack</span></a></h2><span class="a-price"><span class="a-offscreen">₹149</span></span><span class="a-price" data-a-strike><span class="a-offscreen">₹499</span></span></div>';
  global.window.fetch = async url => (String(url).indexOf('/s?i=amazontez') !== -1
    ? resp({ ct: 'text/html', text: html })
    : resp({ json: { data: { widgets: [], metadata: { hasMoreWidgets: false } } } }));
  r = await lib.fetchPage(kwJob, 1, { stop: false });
  check('/s fallback: 2 cards (sponsored skipped), 70% off on first', r.length === 2 && r[0].disc === 70, 'len ' + r.length);
  check('/s fallback cards render', (renderCards(r).match(/<article class="card\b/g) || []).length === 2);
  const openingTagAd = '<div data-component-type="sp-sponsored-result" data-asin="B0FB000009"><h2>Sponsored Item</h2><span data-csa-c-price-to-pay="10" data-csa-c-strike-through-price="999"></span></div>';
  const openingTagItems = lib.extractFromSearchHtml(openingTagAd + html, 'Test', 'TESTBRAND1').items;
  check('/s skips ads marked only on the opening tag without dropping organic deals',
    openingTagItems.map(p => p.id).join() === 'B0FB000001,B0FB000003',
    'ASINs: ' + openingTagItems.map(p => p.id).join());
  const organic = '<div data-asin="B0FB000006" data-component-type="s-search-result"><h2>Scoped Offer</h2><span aria-label="Amazon Now delivery"></span><span data-csa-c-price-to-pay="99"></span><span data-csa-c-price-to-pay="9" data-csa-c-strike-through-price="100"></span></div>';
  const preferred = lib.extractFromSearchHtml(html + organic, 'Test', 'TESTBRAND1').items;
  check('/s prefers official result cards and the complete offer element like the reference', preferred.length === 1 && preferred[0].price === 9 && preferred[0].disc === 91);
  global.window.fetch = async () => ({ ...resp({ ct: 'text/html', text: organic }), url: 'https://www.amazon.in/s?k=mouse' });
  r = await lib.fetchPage({ kind: 'top' }, 1, {});
  check('/s rejects an unscoped final response even when it contains valid search cards', r.length === 0 && /outside.*scope/.test(r.error));
  global.window.fetch = async () => resp({ json: { data: { widgets: [], metadata: { hasMoreWidgets: false }, recommendations: fixture.data.widgets[0].data.products } } });
  r = await lib.fetchPage(catJob, 1, {});
  check('category fetch ignores products outside the reference widget list', r.length === 0);

  const topUrls = [];
  const nextLink = '<a class="s-pagination-item s-pagination-next" href="?page=2">Next</a>';
  const highDeal = '<div data-asin="B0FB000004" data-alm-brand-id="TESTBRAND1"><h2>High Discount Deal</h2><span data-csa-c-price-to-pay="₹20"></span><span class="a-price" data-a-strike><span class="a-offscreen">₹400</span></span></div>';
  const mixedHtml = organic + [
    ['/dp/B0GEN00001', 'B0GEN00001'],
    ['/dp/B0GEN00002?almBrandId=OTHERBRAND', 'B0GEN00002'],
    ['https://example.com/tez/dp/B0GEN00003', 'B0GEN00003'],
    ['/s?almBrandId=TESTBRAND1', 'B0GEN00004']
  ].map(([url, id]) => `<div data-asin="${id}" data-component-type="s-search-result"><h2><a href="${url}">General mouse</a></h2><span data-csa-c-price-to-pay="1" data-csa-c-strike-through-price="100"></span></div>`).join('');
  const scopePages = [];
  global.window.fetch = async url => {
    if (new URL(url).searchParams.get('rh').includes('27060457031')) return resp({ ct: 'text/html', text: '' });
    scopePages.push(new URL(url));
    return resp({ ct: 'text/html', text: scopePages.length === 1
      ? mixedHtml + '<a class="s-pagination-next" href="/s?k=mouse&page=2">Next</a>' : highDeal });
  };
  await runScan('top');
  const scopeDetails = new Function('S', 'esc', grabFn('scanDetails') + '\nreturn scanDetails();')(scanState, lib.esc);
  check('a scoped response keeps only verified Amazon Now cards and reports four unverified cards',
    [...scanState.products.keys()].join() === 'B0FB000006,B0FB000004' && scanState.scanDetails[1].notNow === 4
    && scopeDetails.includes('4 not verified'));
  check('an unscoped Next link never becomes a request URL; page 2 is rebuilt with the original scope',
    scopePages.length === 2 && scopePages.every((url, i) => url.pathname === '/s' && url.searchParams.get('i') === 'amazontez'
      && url.searchParams.get('rh') === 'n:100147972031' && url.searchParams.get('almBrandId') === 'TESTBRAND1'
      && !url.searchParams.has('k') && url.searchParams.get('page') === String(i + 1)));
  const unverified = mixedHtml.replace(organic, '');
  const htmlWithPrivateData = '<meta content="private-token"><p>private-address</p>' + unverified;
  global.document.querySelectorAll = selector => selector === '#glow-ingress-line2' ? [{ textContent: 'Mumbai 400001' }] : [];
  global.location.search = '?almBrandId=TESTBRAND1';
  global.window.fetch = async () => resp({ ct: 'text/html', text: htmlWithPrivateData });
  await runScan('top');
  const report = scanState.ctl.debug;
  check('scoped search shows unverified deals only when no verified results are available',
    scanState.usingFallback && scanState.products.size === 4 && scanState.scanDetails.every(detail => detail.kept === 0));
  check('each fallback deal carries its unverified status after ingestion',
    [...scanState.products.values()].every(p => p.unverified === true));
  check('scan debug records request status, final URL, bytes, counts, reasons, brand provenance and delivery pincode',
    report.brand.id === 'TESTBRAND1' && report.brand.source === 'page URL' && report.delivery.pincode === '400001'
    && report.requests.length === 3 && report.requests.every(entry => entry.status === 200 && entry.finalUrl === entry.url
      && entry.bytes > 0 && entry.ms >= 0 && entry.cardsFound === 4 && entry.kept === 0 && entry.dropped === 4 && entry.why));
  check('empty HTML preview retains tag structure without attributes or personal text',
    report.firstEmptyHtml.preview.startsWith('<meta><p></p>') && !JSON.stringify(report).includes('private-'));
  global.document.querySelectorAll = () => [];
  global.location.search = '';
  global.window.fetch = async url => {
    const { pathname, searchParams } = new URL(url);
    if (pathname !== '/s') return resp({ json: { data: { metadata: { hasMoreWidgets: false } } } });
    return resp({ ct: 'text/html', text: searchParams.get('page') === '1' ? html + nextLink : highDeal });
  };
  await runScan();
  check('keyword aisle fallback follows all advertised search pages', scanState.products.size === 3 && scanState.scanDetails[0].pages === 2);
  const isRefined = url => new URL(url).searchParams.get('rh')?.includes('p_n_pct-off-with-tax:27060457031');
  global.window.fetch = async (url, options) => {
    if (isRefined(url)) return resp({ ct: 'text/html', text: '' });
    topUrls.push([new URL(url), options.credentials]);
    return resp({ ct: 'text/html', text: topUrls.length === 1 ? html + nextLink : html + highDeal });
  };
  await runScan('top');
  check('top scan uses a paginated, store-scoped Amazon Now search sorted by discount',
    topUrls.length === 2 && topUrls.every(([url, credentials], i) => url.pathname === '/s'
      && url.searchParams.get('i') === 'amazontez' && url.searchParams.get('s') === 'pct-off-with-tax'
      && url.searchParams.get('rh') === 'n:100147972031' && url.searchParams.get('almBrandId') === 'TESTBRAND1'
      && url.searchParams.get('page') === String(i + 1) && credentials === 'include'));
  const topItems = [...scanState.products.values()].sort(byDisc);
  check('top scan retains the highest deal from page 2 and dedupes cards from page 1',
    topItems.length === 3 && topItems[0].id === 'B0FB000004' && topItems[0].disc === 95);

  topUrls.length = 0;
  global.window.fetch = async url => {
    if (isRefined(url)) return resp({ ct: 'text/html', text: '' });
    topUrls.push(new URL(url));
    return resp({ ct: 'text/html', text: html + nextLink });
  };
  await runScan('top');
  check('top scan stops when Amazon repeats a page that advertises another page', topUrls.length === 2);

  const sponsoredPage = '<div data-asin="B0AD000001"><h2>Sponsored Deal</h2><span class="puis-sponsored-label-text">Sponsored</span><span data-csa-c-price-to-pay="10" data-csa-c-strike-through-price="999"></span></div>';
  topUrls.length = 0;
  global.window.fetch = async url => {
    if (isRefined(url)) return resp({ ct: 'text/html', text: '' });
    topUrls.push(new URL(url));
    return resp({ ct: 'text/html', text: topUrls.length === 1 ? sponsoredPage + nextLink : highDeal });
  };
  await runScan('top');
  check('top scan follows Next past a sponsored-only page',
    topUrls.length === 2 && scanState.products.size === 1 && scanState.products.has('B0FB000004'),
    'pages fetched: ' + topUrls.length);

  const keywordUrls = [];
  global.window.fetch = async url => {
    const params = new URL(url).searchParams;
    const sort = params.get('s');
    keywordUrls.push([Boolean(isRefined(url)), params.get('k'), params.get('page'), sort]);
    const htmlPage = isRefined(url) || sort === 'relevanceblender' ? highDeal : params.get('page') === '1' ? highDeal + nextLink : html;
    return resp({ ct: 'text/html', text: htmlPage });
  };
  await runScan('top', 'diwali sweets');
  check('keyword scan runs the 70%+ refiner, pages the uncapped search, and includes reference relevance results',
    keywordUrls.map(row => row.join()).sort().join(';') === [
      'true,diwali sweets,1,pct-off-with-tax', 'false,diwali sweets,1,pct-off-with-tax',
      'false,diwali sweets,2,pct-off-with-tax', 'false,diwali sweets,1,relevanceblender'
    ].sort().join(';')
    && scanState.products.size === 3 && [...scanState.products.values()].sort(byDisc)[0].disc === 95);
  scanStore.minDisc = 50;
  const sortedPages = [];
  const lowDeal = highDeal.replace('₹20', '₹300');
  global.window.fetch = async url => {
    const p = new URL(url).searchParams;
    if (p.get('rh').includes('27060457031')) return resp({ ct: 'text/html', text: '' });
    sortedPages.push([p.get('rh'), p.get('page')]);
    return resp({ ct: 'text/html', text: (p.get('page') === '1' ? highDeal : lowDeal) + '<a class="s-pagination-next">Next</a>' });
  };
  await runScan('top');
  check('default minimum uses the 50% refiner and stops a sorted search on the first below-minimum page',
    sortedPages.map(row => row.join()).join(';') === 'n:100147972031,p_n_pct-off-with-tax:2665401031,1;n:100147972031,p_n_pct-off-with-tax:2665401031,2'
    && scanState.scanDetails[1].stop === 'Page below 50% minimum');
  scanStore.discountBands = [70, 80];
  scanStore.priceBand = ['under50'];
  const stealUrls = [];
  global.window.fetch = async url => {
    stealUrls.push(url);
    return resp({ ct: 'text/html', text: highDeal.replace('data-alm-brand-id="TESTBRAND1"', '').replace('₹20', '₹150') + nextLink });
  };
  await runScan('top');
  check('grocery preset matches the reference global request byte for byte and stops on a below-band fallback page',
    stealUrls.join() === 'https://www.amazon.in/s?i=amazontez&srs=100147972031&bbn=100147972031&rh=n%3A100147972031%2Cp_n_pct-off-with-tax%3A27060457031%2Cp_36%3A0-5000&s=pct-off-with-tax&almBrandId=TESTBRAND1&dc&page=1'
    && scanState.scanDetails[0].stop === 'Page below 70% minimum');
  global.window.fetch = async url => {
    const page = Number(new URL(url).searchParams.get('page'));
    return resp({ ct: 'text/html', text: highDeal.replace('B0FB000004', 'B0' + String(page).padStart(8, '0')) + '<a class="s-pagination-next">Next</a>' });
  };
  await runScan('top');
  check('quick mode caps a source with continuing above-minimum pages at 20 and records completion',
    scanState.products.size === 20 && scanState.scanDetails[0].stop === 'Page cap (20)' && scanState.finishedAt >= scanState.startedAt);
  scanStore.discountBands = [];
  scanStore.priceBand = [];
  scanStore.minDisc = 0;
  // 5c. 503 twice, then success -> retry with backoff recovers.
  let calls = 0;
  global.window.fetch = async () => { calls++; return calls <= 2 ? resp({ status: 503 }) : resp({ json: fixture }); };
  r = await lib.fetchPage(kwJob, 1, { stop: false });
  check('503 x2 then success: 70 items after retry', r.length === 70 && calls === 3, 'calls ' + calls);
  // 5d. 200 + HTML instead of JSON -> error surfaced on the result, not a blank grid.
  global.window.fetch = async () => resp({ ct: 'text/html', text: '<html>sign in</html>' });
  r = await lib.fetchPage(kwJob, 1, { stop: false });
  check('non-JSON response: 0 items + error message attached', r.length === 0 && typeof r.error === 'string' && r.error.length > 10, 'error=' + r.error);
  // 5e. /s robot-check page surfaces its own error.
  global.window.fetch = async url => (String(url).indexOf('/s?i=amazontez') !== -1
    ? resp({ ct: 'text/html', text: '<html>robot check enter the characters you see</html>' })
    : resp({ json: { data: { widgets: [], metadata: { hasMoreWidgets: false } } } }));
  r = await lib.fetchPage(kwJob, 1, { stop: false });
  check('/s robot-check: error surfaced, not a blank grid', r.length === 0 && /robot/i.test(r.error || ''), 'error=' + r.error);

  for (const status of [429, 503]) {
    calls = 0;
    delays.length = 0;
    global.window.fetch = async () => { calls++; return resp({ status }); };
    await runScan();
    const [error] = scanState.fetchErrors.keys();
    check('HTTP ' + status + ' exhausts four attempts and reaches the scan message', calls === 4
      && delays.join() === '4000,8000,12000' && scanState.errors === 1 && error?.includes(status)
      && toasts.at(-1) === error);
  }

  const jobResponses = {
    diwali: resp({ json: { data: { ...fixture.data, metadata: { hasMoreWidgets: false } } } }),
    chocolate: resp({ status: 403 }), coffee: resp({ status: 204 }), tea: resp({ status: 403 })
  };
  for (const q of ['chocolate', 'coffee', 'tea']) scanJobs.push({ ...kwJob, q });
  global.window.fetch = async url => jobResponses[new URL(url).searchParams.get('keyword')];
  await runScan();
  const mixedResults = new Function('S', 'store', 'OFFSITE', 'filtered', 'bestView', 'esc', 'refinementUI',
    grabFn('scanStatus') + '\n' + grabFn('scanDetails') + '\n' + grabFn('mainView') + '\nreturn mainView();')(
    scanState, scanStore, false, () => [], () => 'Deals visible', lib.esc, () => '');
  const [refused, noData] = [403, 204].map(status => lib.classifyFetchError(status, ''));
  check('mixed scan keeps results and lists each fetch problem once, counting repeats', mixedResults.includes('Deals visible')
    && mixedResults.includes('3 categories failed') && mixedResults.includes(refused + ' (×2)')
    && mixedResults.includes(noData) && mixedResults.split(refused).length === 2 && mixedResults.split(noData).length === 2);

  console.log('== 6. numeric limits keep the active control in place ==');
  const tgStorage = { tg: { token: 'old-fixture', chat: '123' } };
  let persistedTg;
  const tgInit = src.slice(src.indexOf('  // ───────────────────────── Telegram alerts'), src.indexOf('  async function tgSend('));
  const tgInput = src.slice(src.indexOf("  root.addEventListener('input'"), src.indexOf("  root.addEventListener('change'"));
  const tgState = new Function('root', 'store', 'P', 'save', "let tgToken = '';\n" + tgInit + tgInput + 'return tgReady;')(
    { addEventListener: (_, handler) => handler({ target: { dataset: { in: 'tgToken' }, value: 'fresh-fixture' } }) },
    tgStorage, { locInput: () => false }, () => { persistedTg = JSON.stringify(tgStorage); });
  check('Telegram removes previously stored tokens and uses newly entered tokens only in memory',
    tgState() && !JSON.stringify(tgStorage).includes('fixture') && !persistedTg?.includes('fixture') && !!persistedTg);
  const handlers = {}, rangeStore = { minDisc: 0, discountBands: [50, 80], tg: { minDisc: 60 } };
  let renders = 0, writes = 0;
  const rangeState = { shown: 120 };
  const eventCode = src.slice(src.indexOf("  root.addEventListener('input'"), src.indexOf("  root.addEventListener('click'"));
  new Function('root', 'S', 'P', 'store', 'save', 'render', '$inr', scanConstants + eventCode)(
    { addEventListener: (name, fn) => { handlers[name] = fn; } },
    rangeState, { locInput: () => false }, rangeStore, () => { writes++; }, () => { renders++; }, n => '₹' + n);
  for (const [key, partial, invalid] of [['minDisc', '10', '101'], ['tgMin', '80', '800']]) {
    const before = writes, previous = key === 'minDisc' ? rangeStore.minDisc : rangeStore.tg.minDisc;
    const target = { dataset: { in: key }, value: partial, validity: { valid: true } };
    handlers.input({ target });
    target.value = invalid;
    target.validity.valid = false;
    handlers.input({ target });
    handlers.change({ target });
    check(key + ' rejects an invalid edit without committing partial digits or clearing bands',
      writes === before && (key === 'minDisc' ? rangeStore.minDisc : rangeStore.tg.minDisc) === previous
      && rangeStore.discountBands.join() === '50,80');
  }
  for (const [key, values] of [['minDisc', [10, 35]], ['maxPrice', [100, 200]]]) {
    const before = renders, previous = rangeStore[key];
    for (const value of values) handlers.input({ target: { dataset: { in: key }, value: String(value) } });
    if (key === 'minDisc') check('minDisc keeps the previous filter until commit', renders === before && rangeStore[key] === previous);
    else check(key + ' updates without re-rendering on input', renders === before && rangeStore[key] === values[1]);
    handlers.change({ target: { dataset: { in: key }, value: String(values[1]), validity: { valid: true } } });
    check(key + ' renders when it changes deal filters', renders === before + 1);
  }
  check('a valid minDisc commit saves the new minimum and replaces the selected bands',
    rangeStore.minDisc === 35 && !rangeStore.discountBands.length);
  const beforeAlert = writes;
  handlers.change({ target: { dataset: { in: 'tgMin' }, value: '75', validity: { valid: true } } });
  check('a valid tgMin commit saves the new alert minimum', rangeStore.tg.minDisc === 75 && writes === beforeAlert + 1);

  const filterSettings = { sort: 'disc', minDisc: 60, maxPrice: 0, priceBand: 'under100', favs: ['a'], hidden: [], stockOnly: true };
  const compareDeals = [
    { id: 'a', title: 'Toor dal', brand: 'Tata Sampann', cat: 'Staples › Dal', price: 50, disc: 70, inStock: true, unit: { base: 'kg', qty: .5 } },
    { id: 'b', title: 'Rice', brand: 'Fortune', cat: 'Staples › Rice', price: 99, disc: 65, inStock: true, unit: { base: 'kg', qty: 2 } },
    { id: 'c', title: 'Juice', brand: 'Paper Boat', cat: 'Drinks › Juice', price: 75, disc: 70, inStock: true, unit: { base: 'L', qty: 1 } },
    { id: 'd', title: 'Coffee', brand: 'Tata', cat: 'Drinks › Coffee', price: 100, disc: 55, inStock: true },
    { id: 'e', title: 'Salt', brand: 'Tata', cat: 'Staples › Salt', price: 49.99, disc: 65, inStock: false, unit: { base: 'kg', qty: 1 } },
  ];
  const filterState = { q: '', tab: 'best', products: new Map(compareDeals.map(p => [p.id, p])), cat: 'Staples' };
  const { filtered: selectDeals, refinementUI } = new Function('S', 'store', 'esc', 'chip', '$inr',
    grabFn('brandLabel') + src.slice(filterStart, filterEnd) + grabFn('refinementUI') + grabFn('resultSort') + '\nreturn { filtered, refinementUI };')(
    filterState, filterSettings, lib.esc, () => '', n => '₹' + n);
  const matches = () => selectDeals().map(p => p.id).join();
  const brandOptions = new Function(grabFn('brandLabel') + grabFn('brandOptions') + '\nreturn brandOptions;')();
  const brandSample = ['100', '15V', '2-in-1', 'A', 'B', 'XL', 'Tata', 'TATA', ...Array.from({ length: 50 }, (_, n) => 'Brand ' + n)].map(brand => ({ brand }));
  const brandList = brandOptions(brandSample);
  check('brand options reject junk tokens, case-merge counts and cap the searchable list at 40',
    brandList.length === 40 && brandList[0].key === 'tata' && brandList[0].count === 2
    && brandList.every(b => b.key === 'tata' || b.key.startsWith('brand '))
    && brandOptions(brandSample, 'BRAND 49')[0].key === 'brand 49');
  check('category and price-band chips combine with a minimum discount in Best deals', matches() === 'a,b');
  Object.assign(filterState, { tab: 'all', cat: '' });
  filterSettings.priceBand = 'under200';
  check('minimum discount excludes deals in the selected price band', matches() === '');
  filterSettings.minDisc = 0;
  check('price bands have nonoverlapping limits and include the lower boundary', matches() === 'd');
  filterState.unitBase = 'kg';
  filterSettings.priceBand = 'under100';
  filterSettings.sort = 'unit';
  check('compare per kg filters out litres and sorts by normalized unit price', matches() === 'b,a');
  filterState.q = 'sampann';
  check('search matches a product brand even when it is not in the title', matches() === 'a');
  Object.assign(filterState, { q: '', tab: 'saved' });
  check('saved view keeps active facets and only shows saved items', matches() === 'a');
  filterState.tab = 'all';
  filterSettings.priceBand = 'under50';
  check('out-of-stock results remain excluded by the stock setting', matches() === '');
  filterState.products = new Map();
  const ingest = new Function('S', 'store', 'allowed', 'unitOf', src.slice(filterStart, filterEnd)
    + grabFn('ingest') + '\nreturn ingest;')(filterState, { ...filterSettings, hist: {}, prices: {} }, () => true, unitOf);
  const shared = { ...compareDeals[0], title: 'Toor dal 500 g', price: 49, cat: 'Staples › Dal' };
  check('duplicate products count once but remain visible under a second scanned category',
    ingest([shared]) === 1 && ingest([{ ...shared, cat: 'Featured › Pantry' }]) === 0 && filterState.products.size === 1
    && (filterState.cat = 'Featured', matches() === 'a')
    && refinementUI().includes('aria-label="Category"'));
  filterState.q = 'featured pantry';
  check('text search matches a duplicate product’s secondary category and aisle', matches() === 'a');
  filterState.q = '';
  filterState.cat = '';
  filterState.products = new Map(compareDeals.map(p => [p.id, p]));
  filterSettings.stockOnly = false;
  check('under ₹50 includes fractional prices below the boundary', matches() === 'e');

  filterState.unitBase = '';
  filterSettings.priceBand = '';
  filterState.products = new Map([
    ['d', { ...compareDeals[3], save: 50 }],
    ['a', { ...compareDeals[0], save: 100, unit: undefined }],
  ]);
  const noUnits = refinementUI();
  filterState.filtersOpen = true;
  check('mobile filter disclosure renders the shared results filters expanded', refinementUI().includes('class="refine expanded"'));
  check('saved unit price sort remains visible without units and orders unmeasured deals by discount',
    matches() === 'a,d' && noUnits.includes('<option value="unit" selected>Unit price'));
  check('all results tabs show the requested sort choices',
    ['best', 'all', 'saved'].every(tab => {
      filterState.tab = tab;
      const ui = refinementUI();
      return ui.includes('data-in="sort"') && ['disc', 'save', 'pasc', 'pdesc', 'unit'].every(id => ui.includes('value="' + id + '"'));
    }));
  filterState.tab = 'best';
  filterSettings.sort = 'pdesc';
  const best = new Function('SORTS', 'effectiveSort', 'dealGrid', grabFn('bestView') + '\nreturn bestView;')(
    { pdesc: ['Price: high → low'] }, () => 'pdesc', list => list.map(p => p.id).join());
  check('Best deals renders the selected sort order instead of re-sorting by discount', matches() === 'd,a' && best(selectDeals()).includes('d,a'));

  const storeCode = src.slice(src.indexOf('  const defaults ='), src.indexOf('  store.groups ='));
  const migrationCode = src.slice(src.indexOf('  const KEY = P.key;'), src.indexOf('  // ───────────────────────── State'));
  const loadStore = new Function('P', 'GROUPS', 'localStorage', migrationCode + '\nreturn store;');
  let prefs = { v: 3, minDisc: 70, groups: ['staples'], favs: ['deal'], list: { deal: 2 },
    _cache: { deal: { price: 1 } }, prices: { deal: 1 }, hist: { deal: [[1, 1]] }, lastScan: 1 };
  const storage = { getItem: () => JSON.stringify(prefs), setItem: (_, value) => { prefs = JSON.parse(value); } };
  const platform = { defaults: { groups: ['staples'] } };
  const groups = [{ id: 'staples' }];
  loadStore(platform, groups, storage);
  check('hosted update sets a 50% minimum and clears legacy scan data while retaining favorites and list quantities',
    prefs.v === 5 && prefs.lastScan === 0 && !prefs._cache && !Object.keys(prefs.prices).length
    && !Object.keys(prefs.hist).length && prefs.minDisc === 50 && prefs.favs[0] === 'deal' && prefs.list.deal === 2);
  prefs._cache = { deal: { price: 9 } };
  prefs.lastScan = 2;
  const restored = loadStore(platform, groups, storage);
  check('hosted update does not clear newly scanned data on subsequent loads', restored.lastScan === 2 && restored._cache.deal.price === 9);
  const savedV4 = loadStore(platform, groups, { getItem: () => '{"v":4,"minDisc":0,"discountBands":[80],"sort":"pasc"}' });
  check('fresh settings and migrated settings start at 50%; migration clears old discount bands but keeps sort',
    loadStore(platform, groups, { getItem: () => null }).minDisc === 50
    && savedV4.minDisc === 50 && !savedV4.discountBands.length && savedV4.sort === 'pasc');
  prefs.minDisc = 30;
  prefs.sort = 'save';
  const changed = loadStore(platform, groups, storage);
  check('subsequent loads retain a changed minimum and sort', changed.minDisc === 30 && changed.sort === 'save');
  const clickCode = src.slice(src.indexOf("  root.addEventListener('click'"), src.indexOf("  document.addEventListener('keydown'"));
  {
    const oldPrefs = loadStore(platform, groups, { getItem: () => '{"v":5,"theme":"dark"}' });
    let click, persistedTheme, renderedTheme;
    const isDark = new Function('store', 'root', 'save', 'render', 'matchMedia',
      grabFn('isDarkTheme') + clickCode + '\nreturn isDarkTheme;')(
      oldPrefs, { addEventListener: (_, handler) => { click = handler; } },
      () => { persistedTheme = oldPrefs.themeChoice; }, () => { renderedTheme = oldPrefs.themeChoice; }, () => ({ matches: true }));
    check('light is the default even with an old dark preference and dark OS', !isDark() && oldPrefs.themeChoice === 'light');
    const toggleTheme = () => click({ target: { closest: () => ({ dataset: { act: 'theme' } }) } });
    toggleTheme();
    const restoredPrefs = loadStore(platform, groups, { getItem: () => JSON.stringify({ v: 5, themeChoice: persistedTheme }) });
    check('explicit dark theme renders and persists across loads', isDark() && renderedTheme === 'dark' && restoredPrefs.themeChoice === 'dark');
    toggleTheme();
    check('theme can be switched back to light', !isDark() && persistedTheme === 'light' && renderedTheme === 'light');
  }
  {
    const state = {}, focus = [];
    let click;
    const root = {
      addEventListener: (_, handler) => { click = handler; },
      getElementById: id => id === 'deal-filters' ? {
        querySelector: selector => selector === 'button' && { focus: () => focus.push('first filter') },
        scrollIntoView() {}
      } : null,
      querySelector: selector => selector === '[data-act=refine]' && { focus: () => focus.push('Filters button') }
    };
    new Function('root', 'S', 'store', 'render', clickCode)(root, state, {}, () => {});
    const toggleFilters = () => click({ target: { closest: () => ({ dataset: { act: 'refine' } }) } });
    toggleFilters();
    check('opening mobile filters moves focus to the first filter', state.filtersOpen && focus.at(-1) === 'first filter');
    toggleFilters();
    check('closing mobile filters returns focus to the disclosure button', !state.filtersOpen && focus.at(-1) === 'Filters button');
  }
  const draftHandlers = {};
  const chosen = loadStore(platform, groups, storage);
  const draftState = { products: new Map() };
  const started = [];
  const open = new Function('S', 'store', 'GROUPS', 'root', 'OFFSITE', 'render', 'save', 'scan', 'chip', '$inr', 'ic',
    scanConstants + src.slice(filterStart, filterEnd) + 'let sideOpen; const BROWSE_GROUPS = GROUPS;'
    + ['scanDraft', 'applyScanPreset', 'scanFields', 'startScanButton', 'openPicker'].map(grabFn).join('\n')
    + eventCode + clickCode + '\nreturn () => scanFields(S.pick) + startScanButton(S.pick);')(
    draftState, chosen, groups, { addEventListener: (name, fn) => { draftHandlers[name] = fn; } },
    false, () => {}, () => { storage.setItem('test', JSON.stringify(chosen)); },
    (...args) => started.push(args), (act, id, label, pressed) => `<button data-act="${act}" aria-pressed="${pressed}">${label}</button>`,
    n => '₹' + n, () => '');
  const draftClick = (act, id) => draftHandlers.click({ target: { closest: () => ({ dataset: { act, id } }) } });
  draftClick('top');
  check('Top discounts opens a prefilled confirmation without fetching', !started.length && open().includes('Min 30%')
    && open().includes('value="save" selected') && open().includes('data-act="pstart"') && !open().includes('aria-label="Categories"'));
  draftClick('pdiscount', '60');
  draftClick('pclose');
  check('canceling pre-scan edits leaves saved filters unchanged', !started.length && chosen.minDisc === 30);
  draftClick('deep');
  draftClick('none');
  check('Deep scan shows category choices and requires a selection', open().includes('aria-label="Categories"') && open().includes('disabled'));
  draftClick('grp', 'staples');
  draftClick('pdiscount', '60');
  draftClick('pdiscount', '80');
  draftClick('pprice', 'under50');
  draftClick('pprice', 'above500');
  draftHandlers.change({ target: { dataset: { in: 'psort' }, value: 'pasc' } });
  draftClick('pstart');
  check('Scan confirms the chosen category, multiple discount and price bands, and persists sort',
    started.length === 1 && started[0][0] === 'deep' && prefs.groups.join() === 'staples' && prefs.sort === 'pasc'
    && prefs.discountBands.join() === '60,80' && prefs.priceBand.join() === 'under50,above500');
  Object.assign(draftState, { scanMode: 'deep', tried: true });
  draftClick('editfilters');
  check('Edit filters reopens the saved scan choices without fetching', started.length === 1
    && open().includes('value="pasc" selected') && open().includes('aria-label="Categories"'));
  Object.assign(chosen, { scanConfigured: false, minDisc: 50, priceBand: [], discountBands: [] });
  draftClick('top');
  check('unconfigured top scan setup defaults to the grocery steals preset and preserves sort',
    open().includes('70%+ under ₹50 (grocery steals)') && open().includes('Min 70%') && open().includes('value="pasc" selected'));
  draftClick('pscanpreset', 'high');
  check('one-tap high-discount preset switches to 80% and clears the price band in the draft',
    draftState.pick.minDisc === 80 && !draftState.pick.prices.length);
  Object.assign(chosen, { scanConfigured: true, minDisc: 50, priceBand: ['under50', 'above500'], discountBands: [60, 80] });
  const refinedUrls = [];
  Object.assign(scanStore, { discountBands: prefs.discountBands, priceBand: prefs.priceBand });
  global.window.fetch = async url => {
    refinedUrls.push(new URL(url).searchParams.get('rh'));
    return resp({ ct: 'text/html', text: '' });
  };
  await runScan('top');
  check('nonadjacent price bands generate separate search refiners and the lower discount band sets the floor',
    refinedUrls.length === 4 && ['0-5000', '50000-'].every(price =>
      ['27060456031', '27060457031'].every(node => refinedUrls.includes('n:100147972031,p_n_pct-off-with-tax:' + node + ',p_36:' + price))));
  scanStore.discountBands = [];
  scanStore.priceBand = [];
  useSelectedGroups = true;
  scanStore.groups = lib.groups.map(g => g.id);
  const { search, category, searchPages, aislePages, pageSize, aisle, asin } = fullScanFixture;
  const scannedAisles = new Set();
  const requests = [];
  let active = 0, peak = 0;
  global.window.fetch = async url => {
    const { pathname, searchParams } = new URL(url);
    requests.push(url);
    if (pathname === '/s') return resp({ ct: 'text/html', text: search(Number(searchParams.get('page')), isRefined(url)) });
    const node = searchParams.get('nodeId');
    scannedAisles.add(node);
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    active--;
    return resp({ json: category(node, Number(searchParams.get('offset'))) });
  };
  progressive.length = 0;
  await runScan('top');
  const topCount = searchPages * pageSize + 1;
  check('top scan runs only the three discount-sorted search sources, retaining hundreds of unique products',
    scannedAisles.size === 0 && scanState.products.size === topCount && scanState.products.has(asin('S', 999))
    && scanState.total === 3 && requests.every(url => new URL(url).searchParams.get('s') === 'pct-off-with-tax'));
  check('each page schedules rendering with live unique and parsed counts before completion',
    progressive.some(([live, unique, parsed]) => live && unique > 0 && unique < topCount && parsed >= unique)
    && progressive.some(([live, unique]) => live && unique === topCount));
  check('top scan requests the reference under-₹50 partition and does not fetch past the terminal search page',
    requests.filter(url => new URL(url).searchParams.get('rh')?.includes('p_36:0-5000')).length === searchPages
    && scanState.scanDetails.filter(source => source.job.kind === 'top').every(source => source.pages === searchPages && source.stop === 'No next page'));
  requests.length = 0;
  await runScan('deep');
  check('Deep scan covers all 98 aisles with four workers when all categories are selected',
    scannedAisles.size === 98 && peak === 4 && requests.every(url => new URL(url).pathname !== '/s')
    && scanState.products.has(asin('C', aislePages * pageSize - 1)));
  const diagnostic = new Function('S', 'esc', grabFn('scanDetails') + '\nreturn scanDetails();')(scanState, lib.esc);
  const deepCount = aislePages * pageSize + 1;
  check('scan details report per-source pages, parsed/kept counts and stop reasons',
    scanState.scanDetails.find(source => source.job.node === aisle).pages === aislePages
    && scanState.scanDetails.reduce((sum, source) => sum + source.kept, 0) === deepCount
    && diagnostic.includes('No next page') && diagnostic.includes(deepCount + ' kept'));
  scanStore.groups = ['staples'];
  scannedAisles.clear();
  await runScan('deep');
  check('Deep scan only visits the aisles belonging to selected categories',
    [...scannedAisles].join() === lib.jobs(scanStore).map(job => job.node).join());
  await runScan('top');
  const moreHandlers = {};
  const grid = new Function('S', 'store', 'root', 'render', 'card', scanConstants + grabFn('dealGrid') + clickCode + '\nreturn dealGrid;')(
    scanState, scanStore, { addEventListener: (name, fn) => { moreHandlers[name] = fn; } }, () => {}, renderCard);
  const fullDeals = [...scanState.products.values()];
  let markup = grid(fullDeals, 'grid');
  const largeDeals = Array.from({ length: 5000 }, (_, i) => ({ ...fullDeals[i % fullDeals.length], id: 'large-' + i }));
  const largeMarkup = grid(largeDeals, 'grid');
  check('5,000 retained deals render only the initial 120 cards while exposing Show more',
    (largeMarkup.match(/<article class="card\b/g) || []).length === 120 && largeMarkup.includes('4880 left'));
  for (let batch = 1; batch < Math.ceil(topCount / 60) && markup.includes('data-act="more"'); batch++) {
    moreHandlers.click({ target: { closest: () => ({ dataset: { act: 'more' } }) } });
    markup = grid(fullDeals, 'grid');
  }
  check('Show more can render every retained product without a display ceiling',
    (markup.match(/<article class="card\b/g) || []).length === topCount && !markup.includes('data-act="more"'));
  let now = 0, rendered = 0;
  const pending = [];
  const schedulerCode = src.slice(src.indexOf('  let rq = 0;'), src.indexOf('  let tt;'));
  const schedule = new Function('S', 'render', 'performance', 'setTimeout', scanConstants + schedulerCode + '\nreturn scheduleRender;')(
    {}, () => { rendered++; }, { now: () => now }, (fn, delay) => pending.push({ fn, delay }));
  for (let i = 0; i < 5000; i++) schedule();
  const firstBatch = pending.shift();
  firstBatch.fn();
  now = 100;
  schedule(); schedule();
  check('scan renders the first batch immediately, coalesces 5,000 updates and waits 500ms between renders',
    firstBatch.delay === 0 && rendered === 1 && pending.length === 1 && pending[0].delay === 400);
  const shoppingListClicks = {};
  const opened = [];
  const cachedURL = 'https://www.amazon.in/dp/B0CACHE001';
  const liveURL = 'https://www.amazon.in/dp/B0LIVE0001';
  const listState = { products: new Map() };
  const listPrefs = { list: { cached: 1 }, _cache: { cached: { url: cachedURL } } };
  new Function('S', 'store', 'root', 'window', grabFn('listProduct') + clickCode)(
    listState, listPrefs,
    { addEventListener: (name, fn) => { shoppingListClicks[name] = fn; } }, { open: url => opened.push(url) });
  shoppingListClicks.click({ target: { closest: () => ({ dataset: { act: 'openlinks' } }) } });
  check('Open all resolves a cached shopping-list product with no current scan', opened.join() === cachedURL);
  opened.length = 0;
  listState.products.set('live', { url: liveURL });
  listPrefs.list.live = 1;
  shoppingListClicks.click({ target: { closest: () => ({ dataset: { act: 'openlinks' } }) } });
  check('Open all attempts live results before cached-only links', opened.join() === [liveURL, cachedURL].join(), opened.join());
  const fallbackClicks = {};
  const fallbackState = { products: new Map([
    ['known', { id: 'known', title: 'Known', price: 20, mrp: 100, unverified: true }],
    ['new', { id: 'new', title: 'New', price: 15, mrp: 100, unverified: true }]
  ]) };
  const fallbackPrefs = { list: { known: 1 }, _cache: { known: { id: 'known', title: 'Known', price: 60, mrp: 100 } } };
  let savedList;
  const listViews = new Function('S', 'store', 'root', 'save', 'render', 'ic', 'esc', '$inr',
    ['listProduct', 'listText', 'drawer'].map(grabFn).join('\n') + clickCode + '\nreturn { listProduct, listText, drawer };')(
    fallbackState, fallbackPrefs, { addEventListener: (name, fn) => { fallbackClicks[name] = fn; } },
    () => { savedList = JSON.stringify(fallbackPrefs); }, () => {}, () => '', lib.esc, n => '₹' + n);
  for (const id of ['known', 'new']) fallbackClicks.click({ target: { closest: () => ({ dataset: { act: 'add', id } }) } });
  check('adding a fallback match retains the verified cached price while increasing quantity',
    listViews.listProduct('known').price === 60 && fallbackPrefs._cache.known.price === 60 && fallbackPrefs.list.known === 2);
  fallbackState.products.clear();
  Object.assign(fallbackPrefs, JSON.parse(savedList));
  check('a fallback-only list item stays marked after reload and in copied text',
    listViews.listProduct('new').unverified && listViews.drawer().includes('>Unverified</span>')
      && listViews.listText().includes('New (unverified)') && !listViews.listText().includes('Known (unverified)'));
  const listStore = { list: { cached: 2 }, _cache: { cached: { price: 99 } }, hist: {}, prices: {} };
  const scanProducts = [ ['cached', { id: 'cached', price: 25 }], ['unsaved', { id: 'unsaved', price: 50 }] ];
  new Function('S', 'store', grabFn('recordPrices') + '\nrecordPrices();')(
    { products: new Map(scanProducts) }, listStore);
  check('recordPrices refreshes the saved-list cache for reload without caching unsaved products',
    listStore._cache.cached.price === 25 && listStore._cache.unsaved === undefined && listStore.list.cached === 2);
  const pricePanel = new Function('S', 'P', 'KEY', 'localStorage', 'root', 'render', '$inr',
    scanConstants + storeCode + src.slice(filterStart, filterEnd) + eventCode + clickCode + '\nreturn filtered;');
  let savedSettings = JSON.stringify({ minDisc: 0, maxPrice: 75 });
  const priceStorage = { getItem: () => savedSettings, setItem: (_, value) => { savedSettings = value; } };
  const priceHandlers = {};
  const loadPrices = () => pricePanel({ q: '', tab: 'all', products: new Map(compareDeals.map(p => [p.id, p])) },
    { locInput: () => false }, 'test', priceStorage,
    { addEventListener: (name, fn) => { priceHandlers[name] = fn; }, getElementById: () => null }, () => {}, n => '₹' + n);
  const click = (act, id) => priceHandlers.click({ target: { closest: () => ({ dataset: { act, id } }) } });
  const ids = deals => deals().map(p => p.id).sort().join();
  const capped = loadPrices();
  const beforeBand = ids(capped);
  click('priceband', 'under100');
  check('price band replaces a saved custom max and still applies after reload',
    beforeBand === 'a,c' && ids(capped) === 'a,b,c' && ids(loadPrices()) === 'a,b,c');
  priceHandlers.input({ target: { dataset: { in: 'maxPrice' }, value: '100' } });
  check('custom max replaces the saved price band after reload', ids(loadPrices()) === 'a,b,c,d');
  click('priceband', 'under50');
  click('resetfilters');
  check('reset clears the saved price band after reload', ids(loadPrices()) === 'a,b,c,d');
  const multiDeals = loadPrices();
  click('discount', '50');
  click('discount', '70');
  check('non-adjacent discount bands match either band but exclude the gap',
    ids(multiDeals) === 'a,c,d' && ids(loadPrices()) === 'a,c,d');
  click('priceband', 'under100');
  click('priceband', 'under200');
  check('multiple price bands combine with multiple discount bands', ids(loadPrices()) === 'a,c,d');
  const multiFacets = loadPrices();
  click('category', 'Staples');
  check('one category restricts results', ids(multiFacets) === 'a');
  click('category', 'Drinks');
  check('a second category expands results without resetting discounts or price', ids(multiFacets) === 'a,c,d');
  click('discount', '70');
  check('a selected discount band can be toggled off without clearing others', ids(multiFacets) === 'd');
  click('discount', '');
  check('Any discount clears all selected bands', ids(multiFacets) === 'a,b,c,d');

  console.log('== 7. highest-discount fixture: 85-95% off items render, highest first ==');
  const hd = JSON.parse(fs.readFileSync(path.join(ROOT, 'fixtures/sample-high-discount.json'), 'utf8'));
  const hdItems = lib.extract(hd, 'High-discount');
  check('high-discount fixture: all 11 items extracted (none dropped by the parser)', hdItems.length === 11, 'got ' + hdItems.length);
  const byHdId = {}; hdItems.forEach(p => { byHdId[p.id] = p; });
  check('string MRP "₹999" reads as 999, disc 90%', byHdId.B0HD000002.mrp === 999 && byHdId.B0HD000002.disc === 90, 'mrp ' + byHdId.B0HD000002.mrp + ' disc ' + byHdId.B0HD000002.disc);
  check('number MRP 1000 reads as 1000, disc 95%', byHdId.B0HD000003.mrp === 1000 && byHdId.B0HD000003.disc === 95);
  check('max-only prices read .max, disc 90%', byHdId.B0HD000004.price === 100 && byHdId.B0HD000004.disc === 90);
  check('value-keyed prices read .value, disc 88%', byHdId.B0HD000005.price === 120 && byHdId.B0HD000005.disc === 88);
  check('string prices on both sides compute disc 50% (self-test shape)', byHdId.B0HD000007.price === 299 && byHdId.B0HD000007.mrp === 599 && byHdId.B0HD000007.disc === 50);
  check('fraction savings 0.9 reads as 90%, not 0%', byHdId.B0HD000010.disc === 90, 'disc ' + byHdId.B0HD000010.disc);
  check('no MRP and no savings stays disc 0 (no discount signal to invent)', byHdId.B0HD000011.disc === 0);
  // Same gate the UI's filtered() applies: in stock + disc >= minDisc 30.
  const hdVisible = hdItems.filter(p => p.inStock && p.disc >= 30).sort(byDisc);
  check('10 of 11 pass the min-discount-30 gate (only the no-signal item is hidden)', hdVisible.length === 10, 'visible ' + hdVisible.length);
  check('highest discount renders FIRST in the results tab (95% item first)', hdVisible[0].id === 'B0HD000003', 'first ' + hdVisible[0].id);
  const hdCards = renderCards(hdVisible);
  const firstCard = hdCards.split('<article')[1] || '';
  check('first rendered card is the 95% off item', firstCard.indexOf('95% <small>OFF</small>') !== -1 && firstCard.indexOf('High Discount Number MRP Dal 1 kg') !== -1);
  const fabEvents = {};
  let shows = 0;
  const fabCode = src.slice(src.indexOf('  const fabBtn ='), src.indexOf("  fabRoot.querySelector('.x')"));
  new Function('fabRoot', 'api', fabCode)(
    { querySelector: () => ({ addEventListener: (name, fn) => { fabEvents[name] = fn; } }) },
    { show: () => { shows++; } });
  fabEvents.click?.({ detail: 1 });
  fabEvents.click?.({ detail: 0 });
  check('Deals button handles a keyboard click without repeating pointer activation', shows === 1);

  {
    const vm = require('node:vm');
    const running = src.match(/const BUILD = \{ version: '([^']+)'/)[1];
    const cmp = vm.runInNewContext('(' + grabFn('isNewerVersion') + ')');
    check('release comparison is numeric and rejects invalid versions',
      cmp('2.10.0', '2.9.10') && cmp('3.0.0', '2.99.0') && !cmp(running, running) && !cmp('2.4.1', running) && !cmp('bad', running));
    const requests = [];
    const base = 'https://satyamraj.in/Amazon-Now-Deals/';
    let version = running, renders = 0, reloads = 0, blocked = false;
    const oldApi = { build: { version: running }, destroy() {} };
    const panelWindow = { __ANR__: oldApi };
    const context = vm.createContext({
      lifecycle: new AbortController(), host: { style: { display: 'block' } }, retired: false,
      api: oldApi, window: panelWindow, panelWindow, tgToken: 'test-fixture',
      location: { reload: () => { reloads++; } },
      render: () => { renders++; },
      fetch: async (url, options) => {
        requests.push({ url, options });
        if (blocked) throw new Error('Blocked');
        return { ok: true, json: async () => ({ version }), text: async () =>
          '/*! Amazon Now Deals release: ' + version + ' */\n' +
          bootGuard.replace("version: '" + running + "'", "version: '" + version + "'") +
          'window.__ANR__ = {build: BUILD, tokenPreserved: tgToken === "test-fixture", scopeDetached: typeof retiringOnly === "undefined"}; })();' };
      }
    });
    const update = vm.runInContext('(() => { const retiringOnly = true; const window = panelWindow; const RELEASE_URL = ' + JSON.stringify(base) +
      '; const BUILD = {version:' + JSON.stringify(running) + '}; ' +
      grabFn('isNewerVersion') + '\n' + src.slice(src.indexOf('  let updateVersion ='), src.indexOf('  const api = {')) +
      'return { checkForUpdate, reloadBuild, banner: () => updateVersion }; })()', context);
    await update.checkForUpdate();
    check('manifest fetch bypasses cache without showing an update for the current version',
      !update.banner() && renders === 0 && requests[0].url.startsWith(base + 'version.json?t=') && requests[0].options.cache === 'no-store');
    blocked = true;
    await update.checkForUpdate();
    check('blocked manifest check is silent', !update.banner() && renders === 0 && reloads === 0);
    blocked = false;
    version = '2.10.0';
    await update.checkForUpdate();
    check('newer release rerenders to show the update', update.banner() === version && renders === 1);
    await update.reloadBuild();
    check('Reload evaluates the refreshed bundle without reloading the page',
      context.window.__ANR__.build.version === version && requests.at(-1).url.startsWith(base + 'dist/deals.js?t=') &&
      requests.at(-1).options.cache === 'no-store' && reloads === 0);
    check('new boot consumes the in-memory Telegram token only once',
      context.window.__ANR__.tokenPreserved && !Object.hasOwn(oldApi, 'takeUpdateToken'));
    check('replacement boots outside the retiring panel scope', context.window.__ANR__.scopeDetached);
    context.window = {};
    context.GM_xmlhttpRequest = () => {};
    context.W = context.window;
    panelWindow.__ANR__ = oldApi;
    await update.reloadBuild();
    check('userscript replacement uses the original wrapped window, not the global window',
      panelWindow.__ANR__.build.version === version && panelWindow.__ANR__.tokenPreserved &&
      panelWindow.__ANR__.scopeDetached && !context.window.__ANR__ && reloads === 0);
    blocked = true;
    await update.reloadBuild();
    check('blocked replacement falls back to reloading the page', reloads === 1);

    let updateClicks = 0, clickUpdate;
    new Function('root', 'store', 'reloadBuild', clickCode)({ addEventListener: (_, fn) => { clickUpdate = fn; } }, {}, () => { updateClicks++; });
    clickUpdate({ target: { closest: () => ({ dataset: { act: 'update' } }) } });
    check('update banner wires the Reload button to the replacement action',
      updateClicks === 1 && src.includes('Update available v${esc(updateVersion)}') && src.includes('data-act="update">Reload'));

    const dist = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
    const loader = dist('dist/loader.txt');
    check('generated manifest, bundle and userscript agree on the release version',
      JSON.parse(dist('version.json')).version === running && dist('dist/deals.js').startsWith('/*! Amazon Now Deals release: ' + running + ' */\n') &&
      dist('dist/amazon-now-deals.user.js').includes('// @version      ' + running + '\n'));
    check('desktop installer installs the same auto-updating loader as mobile',
      dist('index.html').includes('id="bm" href="' + loader.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"'));
    const previous = { build: { version: '2.4.1' }, destroy() { this.removed = true; } };
    let mounts = 0;
    vm.runInNewContext(decodeURIComponent(loader.slice('javascript:'.length)), {
      window: { __ANR__: previous }, mount: () => { mounts++; },
      fetch: async (url, options) => {
        requests.push({ url, options });
        return { ok: true, text: async () => bootGuard + 'mount(); })();' };
      },
      alert: e => { throw new Error(e); }
    });
    await new Promise(setImmediate);
    check('hosted bookmarklet fetches fresh code and tears down an already-open older panel',
      previous.removed && mounts === 1 && requests.at(-1).url.startsWith(base + 'dist/deals.js?t=') &&
      requests.at(-1).options.cache === 'no-store');
  }

  console.log('\n' + (fail ? 'FAIL: ' + fail + ' check(s) failed, ' + pass + ' passed' : 'PASS: all ' + pass + ' checks passed (70 items -> 70 cards)'));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST CRASH:', e); process.exit(1); });
