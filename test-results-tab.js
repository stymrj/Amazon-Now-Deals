// Regression test for the v2 fetch layer (Amazon Now) — run: node test-results-tab.js
// Loads the real parser/fetch functions out of src/deals.js (relative path), feeds
// them the sample tez payload in fixtures/sample-api.json, and checks that every
// fetched item renders as a card. Also covers the self-test, the /s HTML fallback,
// retry/backoff, error diagnostics, CSV export and unit-price math. No network.
const fs = require('fs'), path = require('path');
const ROOT = __dirname;
const src = fs.readFileSync(path.join(ROOT, 'src/deals.js'), 'utf8');
let pass = 0, fail = 0;
function check(name, ok, extra) {
  if (ok) { pass++; console.log('  ok - ' + name); }
  else { fail++; console.log('  FAIL - ' + name + (extra ? ' :: ' + extra : '')); }
}

// ---- stub the browser globals the fetch layer touches at load/call time ----
global.window = { fetch: null };
global.document = { cookie: '', querySelector: () => null, querySelectorAll: () => [], documentElement: { innerHTML: '' } };
global.location = { hostname: 'www.amazon.in', search: '' };
global.sessionStorage = { getItem: () => null, setItem: () => {} };

// ---- load the fetch layer: everything up to the OFFSITE line, plus a store stub ----
const end = src.indexOf('  // Live data can only be read');
if (end < 0) throw new Error('slice anchor missing in src/deals.js');
const head = src.slice(src.indexOf('(function () {'), end);
const delays = [];
const lib = (setTimeout => eval(head + `
var store = { brandId: 'TESTBRAND1', lat: '28.61', lon: '77.20', groups: [] };
return { extract, normalise, price, first, guessBrand, classifyFetchError, pageResult, extractFromSearchHtml, selfTest, toCSV, fetchPage, esc };
})();`))((fn, ms) => { delays.push(ms); fn(); });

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

// ---- grab the results-tab sort (byDisc) the Best-deals row uses ----
const byDiscMatch = src.match(/const byDisc = (\(a, b\) => [^;]+);/);
if (!byDiscMatch) throw new Error('byDisc missing in src/deals.js');
const byDisc = eval(byDiscMatch[1]);

// ---- response stub ----
function resp(o) {
  const status = o.status || 200;
  return {
    status, ok: status >= 200 && status < 300,
    headers: { get: h => (h.toLowerCase() === 'content-type' ? (o.ct || 'application/json') : null) },
    json: async () => o.json, text: async () => o.text
  };
}
const renderCard = new Function('esc', 'ic', '$inr', 'spark', 'return ' + grabFn('card'))(lib.esc, () => '', n => '₹' + n, () => '');
function renderCards(products) {
  return products.map(p => renderCard(p, false, {})).join('');
}

(async () => {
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
  check('unit price: 10 kg', JSON.stringify(unitOf('Test Atta 10 kg')) === JSON.stringify({ base: 'kg', qty: 10 }));
  check('unit price: 500 g = 0.5 kg', unitOf('Sugar 500 g').qty === 0.5);
  check('unit price: 1 L', unitOf('Milk 1 L').base === 'L');

  console.log('== 5. fetchPage with stubbed fetch: retry, metadata paging, /s fallback ==');
  const kwJob = { kind: 'kw', q: 'diwali', g: { name: 'Snacks (search)' } };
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
  const scanStore = { depth: 5, favs: [] };
  const scanState = { products: new Map(), fetchErrors: new Map(), tab: 'best' };
  const scanJobs = [kwJob];
  const toasts = [];
  const runScan = new Function('P', 'store', 'S', 'OFFSITE', 'render', 'scheduleRender', 'ingest', 'recordPrices', 'save', 'notify', 'toast', 'rq',
    'return async ' + grabFn('scan'))(
    { jobs: () => scanJobs, fetchPage: lib.fetchPage }, scanStore, scanState,
    false, () => {}, () => {}, products => {
      const before = scanState.products.size;
      for (const p of products) if (!scanState.products.has(p.id)) scanState.products.set(p.id, p);
      return scanState.products.size - before;
    }, () => {}, () => {}, () => {}, msg => toasts.push(msg), 0);
  await runScan();
  check('browser scan follows cursor across empty pages and stops on hasMoreWidgets=false', offsets.join() === '0,24,31', offsets.join());
  // 5b. tez empty on page 1 -> /s HTML fallback returns cards (sponsored skipped).
  const html = '<div data-asin="B0FB000001" data-component-type="s-search-result"><h2><a><span>Diwali Diya Set</span></a></h2><span data-csa-c-price-to-pay="99" data-csa-c-strike-through-price="329"></span><img class="s-image" src="https://example.com/d1.jpg"></div>'
    + '<div data-asin="B0FB000002"><h2><a><span>Sponsored Diya</span></a></h2><span class="puis-sponsored-label-text">Sponsored</span><span data-csa-c-price-to-pay="10" data-csa-c-strike-through-price="20"></span></div>'
    + '<div data-asin="B0FB000003"><h2><a><span>Diwali Lights Pack</span></a></h2><span class="a-price"><span class="a-offscreen">₹149</span></span><span class="a-price" data-a-strike><span class="a-offscreen">₹499</span></span></div>';
  global.window.fetch = async url => (String(url).indexOf('/s?i=amazontez') !== -1
    ? resp({ ct: 'text/html', text: html })
    : resp({ json: { data: { widgets: [], metadata: { hasMoreWidgets: false } } } }));
  r = await lib.fetchPage(kwJob, 1, { stop: false });
  check('/s fallback: 2 cards (sponsored skipped), 70% off on first', r.length === 2 && r[0].disc === 70, 'len ' + r.length);
  check('/s fallback cards render', (renderCards(r).match(/<article class="card\b/g) || []).length === 2);
  const openingTagAd = '<div data-component-type="sp-sponsored-result" data-asin="B0FB000009"><h2>Sponsored Item</h2><span data-csa-c-price-to-pay="10" data-csa-c-strike-through-price="999"></span></div>';
  const openingTagItems = lib.extractFromSearchHtml(openingTagAd + html, 'Test').items;
  check('/s skips ads marked only on the opening tag without dropping organic deals',
    openingTagItems.map(p => p.id).join() === 'B0FB000001,B0FB000003',
    'ASINs: ' + openingTagItems.map(p => p.id).join());

  const topUrls = [];
  const nextLink = '<a class="s-pagination-item s-pagination-next" href="?page=2">Next</a>';
  const highDeal = '<div data-asin="B0FB000004"><h2>High Discount Deal</h2><span data-csa-c-price-to-pay="₹20"></span><span class="a-price" data-a-strike><span class="a-offscreen">₹400</span></span></div>';
  global.window.fetch = async (url, options) => {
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
    topUrls.push(new URL(url));
    return resp({ ct: 'text/html', text: html + nextLink });
  };
  await runScan('top');
  check('top scan stops when Amazon repeats a page that advertises another page', topUrls.length === 2);

  const sponsoredPage = '<div data-asin="B0AD000001"><h2>Sponsored Deal</h2><span class="puis-sponsored-label-text">Sponsored</span><span data-csa-c-price-to-pay="10" data-csa-c-strike-through-price="999"></span></div>';
  topUrls.length = 0;
  global.window.fetch = async url => {
    topUrls.push(new URL(url));
    return resp({ ct: 'text/html', text: topUrls.length === 1 ? sponsoredPage + nextLink : highDeal });
  };
  await runScan('top');
  check('top scan follows Next past a sponsored-only page',
    topUrls.length === 2 && scanState.products.size === 1 && scanState.products.has('B0FB000004'),
    'pages fetched: ' + topUrls.length);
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
    grabFn('scanStatus') + '\n' + grabFn('mainView') + '\nreturn mainView();')(
    scanState, scanStore, false, () => [], () => 'Deals visible', lib.esc, () => '');
  const [refused, noData] = [403, 204].map(status => lib.classifyFetchError(status, ''));
  check('mixed scan keeps results and lists each fetch problem once, counting repeats', mixedResults.includes('Deals visible')
    && mixedResults.includes('3 categories failed') && mixedResults.includes(refused + ' (×2)')
    && mixedResults.includes(noData) && mixedResults.split(refused).length === 2 && mixedResults.split(noData).length === 2);

  console.log('== 6. numeric limits and scan depth keep the active control in place ==');
  const handlers = {}, rangeStore = { minDisc: 0, discountBands: [50, 80], tg: { minDisc: 60 } };
  let renders = 0, writes = 0;
  const rangeState = { shown: 120 };
  const eventCode = src.slice(src.indexOf("  root.addEventListener('input'"), src.indexOf("  root.addEventListener('click'"));
  new Function('root', 'S', 'P', 'store', 'save', 'render', '$inr', eventCode)(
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
  for (const [key, values] of [['depth', [2, 4]], ['minDisc', [10, 35]], ['maxPrice', [100, 200]]]) {
    const before = renders, previous = rangeStore[key];
    for (const value of values) handlers.input({ target: { dataset: { in: key }, value: String(value) } });
    if (key === 'minDisc') check('minDisc keeps the previous filter until commit', renders === before && rangeStore[key] === previous);
    else check(key + ' updates without re-rendering on input', renders === before && rangeStore[key] === values[1]);
    handlers.change({ target: { dataset: { in: key }, value: String(values[1]), validity: { valid: true } } });
    check(key + ' renders only if it changes deal filters', renders === before + (key === 'depth' ? 0 : 1));
  }
  check('a valid minDisc commit saves the new minimum and replaces the selected bands',
    rangeStore.minDisc === 35 && !rangeStore.discountBands.length);
  const beforeAlert = writes;
  handlers.change({ target: { dataset: { in: 'tgMin' }, value: '75', validity: { valid: true } } });
  check('a valid tgMin commit saves the new alert minimum', rangeStore.tg.minDisc === 75 && writes === beforeAlert + 1);

  const filterStart = src.indexOf('  const DISCOUNT_TIERS');
  const filterEnd = src.indexOf('  // ───────────────────────── UI', filterStart);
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
    src.slice(filterStart, filterEnd) + grabFn('refinementUI') + '\nreturn { filtered, refinementUI };')(
    filterState, filterSettings, lib.esc, () => '', n => '₹' + n);
  const matches = () => selectDeals().map(p => p.id).join();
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
  filterSettings.stockOnly = false;
  check('under ₹50 includes fractional prices below the boundary', matches() === 'e');

  filterState.unitBase = '';
  filterSettings.priceBand = '';
  filterState.products = new Map([
    ['d', { ...compareDeals[3], save: 50 }],
    ['a', { ...compareDeals[0], save: 100, unit: undefined }],
  ]);
  const noUnits = refinementUI();
  check('saved unit price sort falls back to the displayed Best deal sort when no product has units',
    matches() === 'a,d' && noUnits.includes('<option value="score" selected>Best deal')
    && !noUnits.includes('<option value="unit"') && filterSettings.sort === 'unit');

  const storeCode = src.slice(src.indexOf('  const defaults ='), src.indexOf('  store.groups ='));
  const clickCode = src.slice(src.indexOf("  root.addEventListener('click'"), src.indexOf("  document.addEventListener('keydown'"));
  const pricePanel = new Function('S', 'P', 'KEY', 'localStorage', 'root', 'render', '$inr',
    storeCode + src.slice(filterStart, filterEnd) + eventCode + clickCode + '\nreturn filtered;');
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

  console.log('\n' + (fail ? 'FAIL: ' + fail + ' check(s) failed, ' + pass + ' passed' : 'PASS: all ' + pass + ' checks passed (70 items -> 70 cards)'));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST CRASH:', e); process.exit(1); });
