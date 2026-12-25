/*!
 * PriceDrop Hunter for Amazon Now
 * Runs in your own browser session as a bookmarklet or userscript.
 * Search requests, parsing and pagination adapted from jairaj26/amazon-now-deals.
 * Copyright (c) 2026 Jairaj Munirathnam; MIT License (see LICENSE).
 */
(function boot() {
  'use strict';
  const BUILD = { version: '2.6.0', commit: '6831bd8' };
  const RELEASE_URL = 'https://satyamraj.in/Amazon-Now-Deals/';
  function isNewerVersion(candidate, current) {
    const valid = /^\d+\.\d+\.\d+$/;
    if (typeof candidate !== 'string' || typeof current !== 'string' || !valid.test(candidate) || !valid.test(current)) return false;
    const incoming = candidate.split('.').map(Number), running = current.split('.').map(Number);
    for (let i = 0; i < 3; i++) if (incoming[i] !== running[i]) return incoming[i] > running[i];
    return false;
  }
  let previous = window.__ANR__;
  if (isNewerVersion(previous?.build?.version, BUILD.version)) { previous.show?.(); return; }
  if (previous?.build?.version === BUILD.version && previous.build.commit === BUILD.commit) { previous.toggle(); return; }
  let tgToken = previous?.takeUpdateToken?.() || '';
  if (previous?.destroy) previous.destroy();
  else if (previous) {
    const legacyHost = document.getElementById('fkm-host');
    const legacyRoot = legacyHost?.shadowRoot;
    const stop = legacyRoot?.querySelector('[data-act="stop"]');
    if (stop) {
      const observer = new MutationObserver(() => {
        if (legacyRoot.querySelector('[data-act="stop"]')) return;
        observer.disconnect();
        if (window.__ANR__ === previous) boot();
      });
      observer.observe(legacyRoot, { childList: true, subtree: true });
      stop.click();
      return;
    }
    previous.hide?.();
    legacyHost?.remove();
    for (const el of document.body.children) if (el.shadowRoot?.querySelector('.f[title^="Open PriceDrop Hunter"]')) { el.remove(); break; }
  }
  previous = null;
  // The page's own window (a userscript sandbox wraps `window`).
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  // ───────────────────────── Utils ─────────────────────────
  const $inr = n => '₹' + Math.round(n).toLocaleString('en-IN');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };

  // Prices arrive as a number, a "₹1,999" string, or an object keyed amount /
  // value / max / text (per-unit {max, min} shapes carry the selling price in
  // .max, falling back to .min). Read every key instead of only .amount: a
  // price read as 0 either drops the item outright (no selling price) or
  // flattens its MRP to the selling price, which computes disc 0 and the
  // min-discount filter then silently drops a genuine 85–95% off item.
  const price = v => { if (v == null) return 0; if (typeof v === 'number') return v; if (typeof v === 'object') { for (const k of ['amount', 'value', 'max', 'text', 'defaultValue']) { const p = price(v[k]); if (p > 0) return p; } if (v.min != null) { const p = price(v.min); if (p > 0) return p; } return 0; } const m = String(v).replace(/,/g, '').match(/\d+(\.\d+)?/); return m ? +m[0] : 0; };
  // Savings percent: whole numbers ("90", 85.5) are the norm; a 0–1 fraction
  // (0.9 = 90%) is read as a fraction so it cannot zero out a discount the
  // prices themselves prove. Returns NaN for anything unparseable, so the
  // caller falls back to computing the discount from MRP and selling price.
  const pctOf = v => { const n = parseFloat(String(v).replace(/,/g, '').replace(/%$/, '')); if (!Number.isFinite(n)) return NaN; return Math.round(n > 0 && n < 1 ? n * 100 : n); };
  function brandLabel(value) {
    const label = String(value || '').trim().replace(/\s+/g, ' ');
    if (!/^\p{L}/u.test(label) || (label.match(/\p{L}/gu) || []).length < 2
      || /^(?:xx?[sl]|[sml]|xxl|xl|kg|gms?|ml|ltr|pcs?|pack|size|inch|cm|mm)\b/i.test(label)) return '';
    return label;
  }
  const guessBrand = t => brandLabel(String(t).trim().split(/\s+/)[0].replace(/[^\p{L}\p{N}&'-]/gu, ''));
  const EXCLUDED = [];
  const allowed = p => { const t = p.title.toLowerCase(); return !EXCLUDED.some(k => t.includes(k)); };
  const KWG = (id, name, kws) => ({ id, name, subs: kws.map(k => [k, k[0].toUpperCase() + k.slice(1)]) });

  // ───────────────────────── Catalogue ─────────────────────────
  const TEZ_SRS_NODE = '100147972031', HIGH_DISCOUNT_NODE = '27060457031';
  const discountNode = min => min >= 70 ? HIGH_DISCOUNT_NODE : min >= 60 ? '27060456031' : min >= 50 ? '2665401031' : '';
  // Category nodes are the Nov 2026 tez/browse catalogue (98 browse aisles + keyword
  // groups below). Node IDs are Amazon Now browse nodes; only the Ice Cream Store
  // node uses the merch endpoint, the rest use category.
  const GROUPS = [
    { id: 'staples', name: 'Grocery & Staples', subs: [['204870009031', 'Atta & Flours'], ['204870014031', 'Rice & Grains'], ['204870007031', 'Dals & Pulses'], ['204870004031', 'Chana & Whole Pulses'], ['204870005031', 'Cooking Oils & Ghee'], ['204870010031', 'Olive & Premium Oils'], ['204870013031', 'Spices & Masalas'], ['204870008031', 'Salt & Sugar'], ['204870012031', 'Poha & Daliya'], ['204870016031', 'Soya Chunks'], ['219564344031', 'Instant Noodles & Pasta']] },
    { id: 'cat-dairy', name: 'Dairy, Bread & Eggs', subs: [['204870018031', 'Fresh Milk'], ['204870003031', 'Bread & Bakery'], ['204870006031', 'Curd & Yogurt'], ['204870011031', 'Paneer & Fresh Dairy'], ['204870015031', 'Cheese & Butter'], ['204870019031', 'Fresh Cream'], ['204924567031', 'Dairy Whitener & Powder'], ['204870001031', 'Plant & Coconut Milk']] },
    { id: 'cat-snacks', name: 'Snacks, Sweets & Treats', subs: [['204924526031', 'Chocolates'], ['204924531031', 'Premium Chocolates'], ['204924530031', 'Chips & Crisps'], ['215540425031', 'Indian Namkeen'], ['204924562031', 'Bhujia & Sev'], ['204924537031', 'Wafers & Biscuits'], ['204924550031', 'Kurkure & Extruded'], ['204924539031', 'Popcorn'], ['204924540031', 'Nachos & Mad Angles'], ['204924552031', 'Sweets & Mithai'], ['204924571031', 'Chikki & Peanut Treats'], ['204924555031', 'Roasted Makhana'], ['204924572031', 'Candies & Marshmallows'], ['204924573031', 'Cakes & Brownies'], ['204924561031', 'Chewing Gums & Mints'], ['204924525031', 'Dry Fruits & Nuts'], ['204924569031', 'Almonds & Cashews (Raw)']] },
    { id: 'cat-drinks', name: 'Beverages & Drinks', subs: [['204924556031', 'Cold Drinks & Sodas'], ['204924559031', 'Tea (Leaf & Bags)'], ['204924558031', 'Coffee (Instant & Filter)'], ['204924568031', 'Fruit Juices & Nectars'], ['204870017031', 'Milkshakes & Flavored Milk'], ['204924557031', 'Lassi & Buttermilk'], ['204924563031', 'Club Soda & Mixes'], ['205015903031', 'Electrolytes & Energy Drinks']] },
    { id: 'icecream', name: 'Ice Creams & Frozen', subs: [['216450650031', 'Gourmet Ice Cream Tubs'], ['216450641031', 'Ice Cream Cones & Cornettos'], ['216450655031', 'Ice Cream Sticks & Bars'], ['216450649031', 'Ice Cubes & Party Ice'], ['216450600031', 'Ice Cream Store']] },
    { id: 'cat-care', name: 'Personal Care & Beauty', subs: [['204992615031', 'Facial Cleansers & Face Wash'], ['204992651031', 'Sunscreens (SPF)'], ['204992652031', 'Face Serums & Treatments'], ['204992632031', 'Face Creams & Moisturizers'], ['204992631031', 'Bathing Soaps & Bars'], ['204992628031', 'Body Wash & Shower Gel'], ['204992627031', 'Body Lotions'], ['204992645031', 'Hair Care & Shampoos'], ['205015907031', 'Hair Growth Serums'], ['204992619031', 'Men Grooming & Shaving'], ['204992654031', 'Feminine Hygiene'], ['204992616031', 'Makeup & Lipsticks']] },
    { id: 'cat-health', name: 'Oral Care & Health', subs: [['205015906031', 'Toothpaste'], ['205015905031', 'Toothbrushes'], ['205015911031', 'Mouthwash'], ['205015902031', 'Teeth Whitening & Floss'], ['205015895031', 'Whey & Plant Protein'], ['205015896031', 'Nutrition Drinks (Ensure)'], ['205015912031', 'Creatine Monohydrate'], ['205015904031', 'Multivitamins & Supplements'], ['205015909031', 'Condoms & Sexual Wellness'], ['205015908031', 'Lubricants']] },
    { id: 'cat-home', name: 'Home Care & Cleaning', subs: [['204952379031', 'Liquid Detergent (Matic)'], ['204952381031', 'Detergent Powders'], ['204952380031', 'Detergent Bars'], ['204952375031', 'Detergent Pods & Capsules'], ['204952386031', 'Fabric Conditioners'], ['204952385031', 'Fabric Whiteners (Vanish)'], ['204924564031', 'Dishwash Gels & Bars'], ['204924565031', 'Dishwasher Tablets & Salts'], ['204952368031', 'Floor Cleaners (Lizol)'], ['204952388031', 'Toilet Cleaners (Harpic)'], ['204952387031', 'Bathroom Cleaners'], ['204952373031', 'Glass & Machine Cleaners'], ['204952378031', 'Antiseptic Liquids (Dettol)'], ['204952383031', 'Puja Needs & Agarbatti'], ['204952372031', 'Dog Food'], ['204952374031', 'Cat Food']] },
    { id: 'cat-kitchen', name: 'Kitchen & Home', subs: [['206264740031', 'Pressure Cookers'], ['206264741031', 'Storage Containers'], ['206264742031', 'Lunch Boxes & Tiffins'], ['206264743031', 'Insulated Bottles & Flasks'], ['205015892031', 'Fast Chargers & Cables'], ['204952370031', 'Cloth Stands & Hangers']] },
    { id: 'cat-fresh', name: 'Fresh Produce & Meat', subs: [['218833871031', 'Fresh Vegetables'], ['218833884031', 'Fresh Fruits'], ['218876203031', 'Meat & Seafood']] },
    { id: 'cat-baby', name: 'Baby Care', subs: [['211421666031', 'Diapers & Baby Care']] },
    { id: 'cat-paan', name: 'Paan Corner', subs: [['219564338031', 'Rolling Papers & Lighters']] },
    KWG('grocery', 'Grocery (search)', ['dal', 'oil', 'ghee', 'sugar', 'salt', 'masala', 'dry fruits']),
    KWG('snacks', 'Snacks (search)', ['chips', 'biscuits', 'namkeen', 'chocolate', 'noodles']),
    KWG('drinks', 'Drinks (search)', ['tea', 'coffee', 'juice', 'cold drink']),
    KWG('dairy', 'Dairy (search)', ['milk', 'paneer', 'butter', 'cheese', 'eggs']),
    KWG('care', 'Personal Care (search)', ['shampoo', 'soap', 'toothpaste', 'face wash', 'diaper']),
    KWG('home', 'Home (search)', ['detergent', 'dishwash', 'cleaner', 'tissue']),
    KWG('tech', 'Electronics (search)', ['charger', 'earphones', 'cable', 'power bank'])
  ];
  function pageResult(items, more, error) { items.more = more; if (error) items.error = error; return items; }
  function classifyFetchError(status, ct) {
    if (status === 503) return 'Amazon returned HTTP 503 instead of deals. Open Amazon Now normally and check that your session and delivery address work before retrying.';
    if (status === 429) return 'Amazon rate-limited the scan (HTTP 429). Wait a few minutes and retry.';
    if (status === 401 || status === 403) return 'Amazon refused the session (HTTP ' + status + '). Sign in to amazon.in again, then retry.';
    if (status === 204) return 'Amazon returned no data (HTTP 204). Sign in and set your Amazon Now address first.';
    if (ct && ct.indexOf('json') < 0) return 'Amazon returned a web page instead of data (signed out or a robot check). Open amazon.in normally, complete any check, then retry.';
    return 'Amazon returned HTTP ' + status + ' instead of deal data.';
  }
  function detectBrandId(report) {
    const found = (id, source) => { if (report) Object.assign(report, { id, source }); return id; };
    try {
      const q = new URLSearchParams(location.search);
      const qp = q.get('qcbrand') || q.get('brandId') || q.get('almBrandId');
      if (qp) return found(qp, 'page URL');
      const link = document.querySelector('a[href*="brandId="], a[href*="qcbrand="], a[href*="almBrandId="]');
      if (link) { const m = link.href.match(/(?:brandId|qcbrand|almBrandId)=([^&]+)/); if (m && m[1]) return found(m[1], 'page link'); }
      const scripts = document.querySelectorAll('script[type="a-state"]');
      for (const sc of scripts) { try { const parsed = JSON.parse(sc.textContent || ''); if (parsed && parsed.almBrandId) return found(parsed.almBrandId, 'page state'); } catch (e) { /* not JSON */ } }
      const hm = document.documentElement.innerHTML.match(/almBrandId['"&:=\s]+([A-Za-z0-9_-]{8,14})/);
      if (hm && hm[1]) return found(hm[1], 'page HTML');
      const v = sessionStorage.getItem('__aznowBrandId'); if (v) return found(v, 'session cache');
      return '';
    } catch (e) { return ''; }
  }
  const NOW_LOCATION = '#tez-delivery-location, [data-testid="amazon-now-location"], [data-testid="delivery-location"]';
  const NAV_LOCATION = '#nav-global-location-popover-link, #glow-ingress-block';
  const LOCATION_LABEL_URL = 'https://www.amazon.in/portal-migration/hz/glow/get-location-label?storeContext=generic&pageType=Gateway&actionSource=desktop-modal';
  let fetchedDelivery = null;
  const pincodeIn = text => String(text || '').match(/\b[1-9]\d{5}\b/)?.[0] || '';
  function locationLabel(text) {
    const label = String(text || '').replace(/[\u200b-\u200f\u2060\ufeff]/g, '').replace(/\s+/g, ' ')
      .replace(/\b(?:update|change|select|set|choose)(?: your)? (?:delivery )?(?:location|address|pincode)\b/gi, '')
      .replace(/^\s*(?:deliver(?:ing|y)?)(?: in [\w ]*?)? (?:to|at)\b/i, '').replace(/^[\s,:·•-]+|[\s,:·•-]+$/g, '');
    if (!label || /^(?:location|address|pincode|hello|sign in)$/i.test(label)) return '';
    return label.length > 42 ? label.slice(0, 41).trim() + '…' : label;
  }
  function deliveryInfo() {
    let label = '';
    for (const selector of ['#glow-ingress-line2', '#glow-ingress-line1', NOW_LOCATION, NAV_LOCATION]) {
      for (const location of document.querySelectorAll(selector)) {
        const text = [location.textContent, location.getAttribute?.('aria-label')].join(' ');
        const pincode = pincodeIn(text);
        if (pincode) return { pincode, label: locationLabel(location.textContent) || pincode };
        if (!label && selector !== '#glow-ingress-line1') label = locationLabel(location.textContent);
      }
    }
    if (fetchedDelivery?.pincode) return { ...fetchedDelivery };
    return { pincode: '', label };
  }
  // Amazon Now pages often show only an address nickname; ask Amazon for the selected delivery pincode.
  async function fetchDeliveryInfo(signal) {
    const found = (pincode, label) => (fetchedDelivery = { pincode, label: locationLabel(label) || pincode });
    try {
      const r = await W.fetch(LOCATION_LABEL_URL + '&t=' + Date.now(), { credentials: 'include', cache: 'no-store', signal });
      if (r.ok) {
        const data = JSON.parse(await r.text());
        for (const line of [data.deliveryShortLine, data.deliveryLine2, data.deliveryLine1]) {
          const pincode = pincodeIn(line);
          if (pincode) return found(pincode, line);
        }
      }
    } catch (e) { if (signal?.aborted) throw e; }
    const r = await W.fetch('https://www.amazon.in/?t=' + Date.now(), { credentials: 'include', cache: 'no-store', signal });
    if (!r.ok) return null;
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    for (const selector of ['#glow-ingress-line2', '#glow-ingress-line1']) {
      const line = doc.querySelector(selector)?.textContent, pincode = pincodeIn(line);
      if (pincode) return found(pincode, line);
    }
    return null;
  }
  function nativeLocationButton() {
    for (const selector of [NAV_LOCATION, NOW_LOCATION]) {
      for (const node of document.querySelectorAll(selector)) {
        const button = node.closest('button, a, [role="button"]') || node.querySelector('button, a, [role="button"]') || (selector === NAV_LOCATION ? node : null);
        if (button?.getClientRects().length && getComputedStyle(button).visibility === 'visible'
          && !button.disabled && button.getAttribute('aria-disabled') !== 'true') return button;
      }
    }
    return null;
  }
  function brandId(report) {
    const detected = detectBrandId(report);
    const bid = detected || store.brandId;
    if (report && !detected) Object.assign(report, { id: bid || '', source: bid ? 'manual setting' : 'not found' });
    if (bid) {
      try { sessionStorage.setItem('__aznowBrandId', bid); } catch (e) { /* storage unavailable */ }
    }
    return bid;
  }
  const first = (...v) => { for (const x of v) { const s = x && typeof x === 'object' ? (x.name || x.displayName || x.text) : x; if (s) return String(s); } return ''; };
  function normalise(y, cat) {
    const title = y.title;
    const buy = y.buyingPrice;
    const sell = price(buy) || price(y.price) || price(y.offerPrice) || price(y.dealPrice);
    if (!title || !sell) return null;
    let mrp = price(y.listPrice); if (mrp < sell) mrp = sell;
    let disc = y.savings && y.savings.percentage != null ? pctOf(y.savings.percentage) : NaN;
    if (!(disc > 0)) disc = mrp > sell ? Math.round((mrp - sell) / mrp * 100) : 0;
    const hi = y.heroImage || {}, pi = (y.productImages && y.productImages[0]) || {};
    const img = hi.mediumResImageUrl || hi.lowResImageUrl || hi.highResImageUrl || pi.lowResImageUrl || pi.highResImageUrl || (typeof y.image === 'string' ? y.image : '') || '';
    const brand = first(y.brand, y.brandName, y.brandText, y.byLine, y.byline, y.manufacturer) || guessBrand(title);
    return { id: String(y.asin), title: String(title) + (y.packSize ? ' · ' + y.packSize : ''), brand, price: sell, mrp, disc, save: mrp - sell, img, url: 'https://www.amazon.in/dp/' + y.asin, inStock: true, cat };
  }
  function extract(json, cat) {
    const out = [], seen = new Set();
    const root = json && json.response ? json.response : json;
    (function walk(o, d) {
      if (!o || typeof o !== 'object' || d > 16) return;
      if (Array.isArray(o)) { for (const x of o) walk(x, d + 1); return; }
      if (o.asin && o.title && o.buyingPrice) { const p = normalise(o, cat); if (p && !seen.has(p.id)) { seen.add(p.id); out.push(p); } return; }
      for (const k in o) walk(o[k], d + 1);
    })(root, 0);
    return out;
  }
  function hasResponseScope(response, requestUrl) {
    if (!response.url) return false;
    const requested = new URL(requestUrl);
    const received = new URL(response.url);
    if (received.origin !== requested.origin || received.pathname !== requested.pathname) return false;
    const keys = requested.pathname === '/s' ? ['i', 'srs', 'bbn', 'rh', 'almBrandId', 's', 'k', 'page']
      : requested.pathname.endsWith('/searchByKeyword') ? ['keyword', 'brandId', 'offset'] : ['nodeId', 'brandId', 'offset'];
    return keys.every(key => requested.searchParams.get(key) === received.searchParams.get(key));
  }
  const UNSCOPED_RESULTS = 'Amazon returned results outside the requested Amazon Now scope. Check your Amazon Now delivery address and scan again.';
  function diagnosticUrl(value) {
    try {
      const url = new URL(value);
      if (url.origin !== 'https://www.amazon.in') return url.origin;
      if (!/^\/(?:s|tez\/browse\/(?:category|merch|searchByKeyword))$/.test(url.pathname)) return url.origin + '/[other page]';
      for (const key of [...url.searchParams.keys()]) {
        if (key === 'k' || key === 'keyword') url.searchParams.set(key, '[redacted]');
        else if (!['i', 'srs', 'bbn', 'rh', 's', 'almBrandId', 'brandId', 'dc', 'page', 'offset', 'nodeId', 'spellCorrectionDisabled'].includes(key)) url.searchParams.delete(key);
      }
      return url.href;
    } catch { return null; }
  }
  function traceRequest(ctl, url) {
    const start = performance.now();
    const entry = { url: diagnosticUrl(url), status: null, finalUrl: null, ms: 0, bytes: null, cardsFound: 0, kept: 0, dropped: 0, why: '' };
    ctl.debug?.requests.push(entry);
    return {
      async fetch() {
        const response = await W.fetch(url, { credentials: 'include', ...(ctl.controller ? { signal: ctl.controller.signal } : {}) });
        entry.status = response.status;
        entry.finalUrl = diagnosticUrl(response.url);
        const size = response.headers.get('content-length');
        if (size !== null && /^\d+$/.test(size)) entry.bytes = Number(size);
        return response;
      },
      bytes(text) {
        if (entry.bytes === null) entry.bytes = new TextEncoder().encode(text).length;
      },
      html(text, kept) {
        text = text || '';
        this.bytes(text);
        if (!kept && ctl.debug && ctl.debug.firstEmptyHtml === null) {
          ctl.debug.firstEmptyHtml = { url: entry.url, preview: (text.slice(0, 2048).match(/<\/?[a-z][a-z\d-]*(?=[\s/>])/gi) || []).map(tag => tag + '>').join('') };
        }
      },
      count(found, kept, why = '') { Object.assign(entry, { cardsFound: found, kept, dropped: found - kept, why }); },
      end(why) { entry.ms = Math.round(performance.now() - start); if (why) entry.why = why; }
    };
  }
  async function fetchPage(job, page, ctl, offset = (page - 1) * (job.kind === 'cat' ? 1 : 10)) {
    const bid = ctl.debug?.brand.id ?? brandId();
    if (!bid) {
      return pageResult([], false, 'No Brand ID found. Open amazon.in/tez/browse/home so your Amazon Now address and brand ID are set, then scan again.');
    }
    if (job.kind === 'top') return fetchSearchPage(job, page, ctl, bid);
    const url = job.kind === 'kw'
      ? 'https://www.amazon.in/tez/browse/searchByKeyword?keyword=' + encodeURIComponent(job.q) + '&brandId=' + encodeURIComponent(bid) + '&offset=' + offset + '&spellCorrectionDisabled=false'
      : 'https://www.amazon.in/tez/browse/' + (job.merch ? 'merch' : 'category') + '?nodeId=' + job.node + '&brandId=' + encodeURIComponent(bid) + '&offset=' + offset;
    for (let a = 0; a < 4; a++) {
      if (ctl.stop) throw new Error('stopped');
      const trace = traceRequest(ctl, url);
      try {
        const r = await trace.fetch();
        if (r.status === 429 || r.status >= 500) {
          if ((r.headers.get('content-type') || '').includes('html')) trace.html(await r.text(), 0);
          trace.end('HTTP ' + r.status);
          if (a === 3) {
            if (r.status === 429) ctl.limited = true;
            return pageResult([], false, classifyFetchError(r.status, ''));
          }
          await sleep((r.status === 429 || r.status === 503 ? 4000 : 2000) * (a + 1));
          continue;
        }
        // Signed out or no Amazon Now location: Amazon answers 204, or a sign-in /
        // robot-check page instead of data. Surface that instead of a blank grid.
        if (!r.ok || r.status === 204 || (r.headers.get('content-type') || '').indexOf('json') < 0) {
          if ((r.headers.get('content-type') || '').includes('html')) trace.html(await r.text(), 0);
          trace.end('HTTP ' + r.status + ' or unexpected content type');
          return pageResult([], false, classifyFetchError(r.status, r.headers.get('content-type') || ''));
        }
        if (!hasResponseScope(r, url)) { trace.end('Final URL lost Amazon Now scope'); return pageResult([], false, UNSCOPED_RESULTS); }
        const text = await r.text();
        trace.bytes(text);
        const data = JSON.parse(text);
        const tez = (data?.response || data)?.data;
        const products = job.kind === 'cat' ? tez?.widgets?.flatMap(widget => widget.data?.products || []) || [] : null;
        const items = extract(products || data, job.g.name + ' › ' + job.name);
        trace.count(products?.length ?? items.length, items.length, products?.length > items.length ? 'Invalid or duplicate widget products' : '');
        trace.end();
        const meta = tez?.metadata;
        const next = Number(meta?.nextOffset);
        const nextOffset = Number.isSafeInteger(next) && next > offset ? next : undefined;
        const more = meta?.hasMoreWidgets ?? (nextOffset !== undefined || (job.kind === 'cat' ? items.length > 0 : items.length >= 10));
        if (job.kind === 'kw' && page === 1 && !items.length && !more) {
          const searchJob = { kind: 'top', q: job.q, name: job.g.name + ' › ' + job.name };
          return Object.assign(await fetchSearchPage(searchJob, page, ctl, bid), { searchJob });
        }
        return Object.assign(pageResult(items, !!more), { nextOffset });
      } catch (e) { trace.end(ctl.stop ? 'Stopped' : 'Request or parsing failed'); if (a < 3 && !ctl.stop) await sleep(700 * (a + 1)); }
    }
    return pageResult([], false, 'Could not read deal data from Amazon. Check your connection and try again.');
  }
  function buildSearchUrl(job, page, bid) {
    const refiner = job.refiner || (job.high ? HIGH_DISCOUNT_NODE : '');
    const scope = 'n%3A' + TEZ_SRS_NODE + (refiner ? '%2Cp_n_pct-off-with-tax%3A' + refiner : '') + (job.price ? '%2Cp_36%3A' + job.price : '');
    const keyword = job.q ? '&k=' + encodeURIComponent(job.q) : '';
    return 'https://www.amazon.in/s?i=amazontez&srs=' + TEZ_SRS_NODE + '&bbn=' + TEZ_SRS_NODE
      + keyword + '&rh=' + scope + '&s=' + (job.sort || 'pct-off-with-tax') + '&almBrandId=' + encodeURIComponent(bid) + '&dc&page=' + page;
  }
  function hasNextSearchPage(doc, targetPage, totalCards) {
    if (doc.querySelector('.s-pagination-next.s-pagination-disabled, [aria-disabled="true"].s-pagination-next, li.a-last.a-disabled')) return false;
    for (const el of doc.querySelectorAll('span.s-pagination-item.s-pagination-disabled')) {
      if (!el.classList.contains('s-pagination-previous') && !el.classList.contains('s-pagination-ellipsis')
        && /\bnext\b/i.test(el.textContent + ' ' + (el.getAttribute('aria-label') || ''))) return false;
    }
    return !!doc.querySelector(
      `.s-pagination-next:not(.s-pagination-disabled):not([aria-disabled="true"]), a[href*="page=${targetPage}&"], a[href$="page=${targetPage}"], `
      + 'li.a-last:not(.a-disabled) a, .a-pagination .a-last:not(.a-disabled) a, div[widgetid="pagination-button"] li.a-last:not(.a-disabled) a, '
      + `a[href*="ref=is_pp_${targetPage}"], a[href*="ref=sr_pg_${targetPage}"], a[aria-label*="Next" i]:not([aria-disabled="true"]), a.a-last:not(.a-disabled)`
    ) || totalCards >= 12;
  }
  async function fetchSearchPage(job, page, ctl, bid) {
    const url = buildSearchUrl(job, page, bid);
    for (let a = 0; a < 4 && !ctl.stop; a++) {
      const trace = traceRequest(ctl, url);
      try {
        const r = await trace.fetch();
        const body = r.status === 503 ? (await r.text()) || '' : null;
        if (body !== null) trace.html(body, 0);
        if (body !== null && /do not support your session or client/i.test(body)) {
          trace.end('Unsupported session (HTTP 503)');
          return pageResult([], false, classifyFetchError(r.status, ''));
        }
        if (a < 3 && (r.status === 429 || r.status >= 500)) {
          trace.end('HTTP ' + r.status);
          await sleep((r.status === 429 || r.status === 503 ? 4000 : 2000) * (a + 1));
          continue;
        }
        if (!r.ok || r.status === 204) {
          if (body === null && (r.headers.get('content-type') || '').includes('html')) trace.html(await r.text(), 0);
          trace.end('HTTP ' + r.status);
          if (r.status === 429) ctl.limited = true;
          return pageResult([], false, classifyFetchError(r.status, ''));
        }
        const text = await r.text();
        if (!hasResponseScope(r, url)) { trace.html(text, 0); trace.end('Final URL lost Amazon Now scope'); return pageResult([], false, UNSCOPED_RESULTS); }
        const { items, error, doc, cards, notNow, fallback } = extractFromSearchHtml(text, job.name, bid);
        trace.html(text, items.length);
        const found = cards?.length || 0;
        trace.count(found, items.length, error ? 'Amazon error page' : found > items.length ? 'Missing Amazon Now marker, sponsored, duplicate or incomplete' : '');
        trace.end();
        if (error) return pageResult(items, false, error);
        return Object.assign(pageResult(items, hasNextSearchPage(doc, page + 1, cards.length)), { cards, notNow, fallback });
      } catch (e) { trace.end(ctl.stop ? 'Stopped' : 'Request or parsing failed'); if (a < 3 && !ctl.stop) await sleep(700 * (a + 1)); }
    }
    return pageResult([], false, 'Could not read deal data from Amazon. Check your connection and try again.');
  }
  const P = {
    key: 'anr_v1', hostRe: /(^|\.)amazon\.in$/,
    defaults: { groups: ['staples', 'grocery', 'snacks'], brandId: '' },
    searchJobs: (q, min, prices) => {
      const base = { kind: 'top', name: 'Amazon Now', q };
      if (!q && min === 70 && prices.length === 1 && prices[0][0] === '0-5000') {
        return [{ ...base, source: '70%+ search under ₹50', high: true, price: '0-5000' }];
      }
      const refiner = discountNode(min);
      const jobs = (prices.length ? prices : [['', '']]).flatMap(([price, label]) => [
        { ...base, source: '70%+ search' + label, high: true, price },
        { ...base, source: 'Store-wide discount search' + label, refiner, price },
        ...(q ? [{ ...base, source: 'Keyword relevance search' + label, refiner, price, sort: 'relevanceblender' }] : [])
      ]);
      if (!q && !prices.length) jobs.push({ ...base, source: '70%+ search under ₹50', high: true, price: '0-5000' });
      return jobs;
    },
    pace: job => sleep(job.kind === 'top' ? 400 + Math.floor(Math.random() * 450) : 250),
    jobs: st => {
      const jobs = [];
      for (const g of GROUPS) {
        if (!st.groups.includes(g.id)) continue;
        for (const [c, n] of g.subs) jobs.push(/^\d+$/.test(c) ? { g, name: n, kind: 'cat', node: c, merch: c === '216450600031' } : { g, name: n, kind: 'kw', q: c });
      }
      return jobs;
    },
    fetchPage,
    brandId,
    deliveryInfo,
    locCheck: () => brandId() ? true : null,
    locUI: (st, e) => `<label class="row" style="margin-bottom:8px"><span>Brand ID</span><input class="fld" style="width:150px" data-in="brandId" placeholder="auto-detect" value="${e(st.brandId)}"></label>`,
    locInput: (k, v) => { if (k === 'brandId') { store.brandId = v.trim().slice(0, 64); try { if (store.brandId) sessionStorage.setItem('__aznowBrandId', store.brandId); else sessionStorage.removeItem('__aznowBrandId'); } catch (e) { /* storage unavailable */ } save(); return true; } return false; }
  };
  // ── Fallback: Amazon Now global search page (/s?i=amazontez) as HTML ──────────
  function amazonNowCard(card, asin, bid) {
    if (bid && card.getAttribute('data-alm-brand-id') === bid) return true;
    for (const link of card.querySelectorAll('a[href]')) {
      let url;
      try { url = new URL(link.getAttribute('href'), 'https://www.amazon.in'); } catch { continue; }
      if (url.origin !== 'https://www.amazon.in') continue;
      const path = url.pathname.split('/');
      if (path[1] === 'tez' && path.includes(asin)) return true;
      if (bid && url.searchParams.get('almBrandId') === bid &&
          (path.some((part, i) => part === 'dp' && path[i + 1] === asin) ||
           (path[1] === 'gp' && path[2] === 'product' && path[3] === asin))) return true;
    }
    return Array.from(card.querySelectorAll('[aria-label], [alt], .a-badge-text')).some(el =>
      [el.getAttribute('aria-label'), el.getAttribute('alt'), el.textContent].some(text =>
        /^amazon now(?: delivery)?$/i.test(text?.trim() || '')));
  }
  function extractFromSearchHtml(html, cat, bid) {
    const low = String(html || '').toLowerCase();
    if (low.indexOf('service unavailable') !== -1 || low.indexOf('rush hour') !== -1) return { items: [], error: 'Amazon returned a 503 Service Unavailable / rush-hour error page instead of search results. Wait a few minutes and retry from a normal browser tab.' };
    if (low.indexOf('robot check') !== -1 || low.indexOf('enter the characters you see') !== -1 || low.indexOf('automated access') !== -1) return { items: [], error: 'Amazon showed a robot / CAPTCHA check instead of search results. Open amazon.in normally, complete the check, then retry the search.' };
    const num = t => {
      const m = String(t || '').match(/\d+(?:,\d+)*(?:\.\d+)?/);
      return m ? Number(m[0].replace(/,/g, '')) : null;
    };
    const out = [], seen = new Set(), unverified = new Map();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const searchCards = doc.querySelectorAll('div[data-asin]:not([data-asin=""])[data-component-type="s-search-result"]');
    const cards = searchCards.length ? searchCards : doc.querySelectorAll('div[data-asin]:not([data-asin=""])');
    for (const card of cards) {
      const asin = card.getAttribute('data-asin');
      if (seen.has(asin)) continue;
      if (card.getAttribute('data-component-type') === 'sp-sponsored-result' || card.querySelector('.puis-sponsored-label-text, [data-component-type="sp-sponsored-result"]')) continue;
      const title = card.querySelector('h2 span, h2 a span, h2, [data-cy="title-recipe"]')?.textContent.trim();
      if (!title) continue;
      const offer = card.querySelector('[data-csa-c-price-to-pay][data-csa-c-strike-through-price]') || card.querySelector('[data-csa-c-price-to-pay]');
      const sell = num(offer?.getAttribute('data-csa-c-price-to-pay')) ?? num(card.querySelector('.a-price:not([data-a-strike]) .a-offscreen')?.textContent);
      if (sell === null) continue;
      const mrp = num(offer?.getAttribute('data-csa-c-strike-through-price')) ?? num(card.querySelector('.a-price[data-a-strike] .a-offscreen')?.textContent) ?? sell;
      let disc = mrp > sell ? Math.round((mrp - sell) / mrp * 100) : 0;
      if (!disc) disc = Number(card.textContent.match(/\((\d+)%\s*off\)/i)?.[1] || 0);
      const img = card.querySelector('img.s-image')?.getAttribute('src') || '';
      const product = { id: asin, title, brand: guessBrand(title), price: sell, mrp, disc, save: mrp - sell, img, url: 'https://www.amazon.in/dp/' + asin, inStock: true, cat };
      if (!amazonNowCard(card, asin, bid)) { unverified.set(asin, { ...product, unverified: true }); continue; }
      seen.add(asin);
      unverified.delete(asin);
      out.push(product);
    }
    return { items: out, error: null, doc, cards: Array.from(cards, card => card.getAttribute('data-asin')), notNow: unverified.size, fallback: [...unverified.values()] };
  }
  // ── Built-in self-test (Tools button + api.runSelfTest) ───────────────────
  // Pure: runs the parser over embedded fixtures and the error classifier, returns
  // { ok, checks: [{ name, pass }] }. The click handler turns it into a toast.
  // test-results-tab.js runs this same function in node.
  function selfTest() {
    const checks = [];
    const tez = { data: { widgets: [{ data: { products: [
      { asin: 'B0SELF0001', title: 'Test Atta 10 kg', buyingPrice: { amount: 450 }, listPrice: { amount: 900 }, savings: { percentage: 50 }, heroImage: { mediumResImageUrl: 'https://example.com/a.jpg' }, packSize: '10 kg' },
      { asin: 'B0SELF0002', title: 'Test Rice 5 kg', buyingPrice: '299', listPrice: '599', heroImage: {}, packSize: '5 kg' },
      { asin: 'B0SELF0003', title: 'Test Dal 1 kg', buyingPrice: { max: 100 }, listPrice: { max: 1000 }, heroImage: {}, packSize: '1 kg' },
      { asin: 'B0SELF0004', title: 'Test Oil 1 L', buyingPrice: { amount: 99 }, listPrice: '₹999', heroImage: {}, packSize: '1 L' },
      { asin: 'B0SELF0005', title: 'Test Coffee 200 g', buyingPrice: { amount: 100 }, listPrice: { amount: 1000 }, savings: { percentage: 0.9 }, heroImage: {}, packSize: '200 g' },
      { title: 'No ASIN here', buyingPrice: { amount: 10 }, listPrice: { amount: 20 } }
    ] } }] } };
    const got = extract(tez, 'Self-test');
    checks.push({ name: 'tez parser: 5 valid items extracted, item without ASIN skipped', pass: got.length === 5 && got[0].disc === 50 && got[1].price === 299 });
    checks.push({ name: 'tez parser: highest-discount shapes keep their discount (string prices 50%, max-only prices 90%, string MRP 90%, fraction savings 90%)', pass: got[1].disc === 50 && got[2].disc === 90 && got[3].disc === 90 && got[4].disc === 90 });
    const html = '<div data-asin="B0SELF0011" data-alm-brand-id="SELFBRAND1"><h2><a><span>Test Diya Set</span></a></h2><span data-csa-c-price-to-pay="99" data-csa-c-strike-through-price="329"></span><img class="s-image" src="https://example.com/d.jpg"></div>'
      + '<div data-asin="B0SELF0012"><h2><a><span>Sponsored Diya</span></a></h2><span class="puis-sponsored-label-text">Sponsored</span><span data-csa-c-price-to-pay="10" data-csa-c-strike-through-price="20"></span></div>'
      + '<div data-asin="B0SELF0013" data-alm-brand-id="SELFBRAND1"><h2><a><span>Test Lights Pack</span></a></h2><span class="a-price"><span class="a-offscreen">₹149</span></span><span class="a-price" data-a-strike><span class="a-offscreen">₹499</span></span></div>';
    const fb = extractFromSearchHtml(html, 'Self-test', 'SELFBRAND1');
    checks.push({ name: '/s HTML fallback: 2 cards parsed, sponsored card skipped', pass: fb.items.length === 2 && fb.items[0].disc === 70 && fb.items[1].price === 149 });
    checks.push({ name: 'error classifier: 503 and robot-check pages surface a message, not a blank grid', pass: classifyFetchError(503, '').indexOf('503') !== -1 && extractFromSearchHtml('<html>robot check enter the characters you see</html>', 'x').error !== null });
    checks.push({ name: 'paging: a full page reports more=true, a short page more=false', pass: pageResult([1, 2], true).more === true && pageResult([1], false).more === false });
    return { ok: checks.every(c => c.pass), checks };
  }
  // ── Export helpers ───────────────────────────────────────────────────────────
  function toCSV(list) {
    const rows = [['Title', 'Brand', 'Category', 'Price', 'MRP', 'Discount %', 'Saving', 'In stock', 'URL']].concat(list.map(p => [p.title, p.brand, p.cat, p.price, p.mrp, p.disc, p.save, p.inStock, p.url]));
    return rows.map(r => r.map(c => {
      const text = typeof c === 'string' && /^[\s]*[=+\-@]/.test(c) ? "'" + c : String(c);
      return '"' + text.replace(/"/g, '""') + '"';
    }).join(',')).join('\n');
  }
  // Live data can only be read from the store's own site, inside your logged-in tab.
  const OFFSITE = !P.hostRe.test(location.hostname);

  const KEY = P.key;
  const defaults = Object.assign({
    themeChoice: 'light', view: 'grid', sort: 'disc', minDisc: 50, discountBands: [], maxPrice: 0, priceBand: '',
    stockOnly: true, favs: [], hidden: [], list: {}, prices: {}, lastScan: 0
  }, P.defaults);
  let store;
  try { store = Object.assign({}, defaults, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { store = Object.assign({}, defaults); }
  let retired = false;
  const save = () => { if (!retired) try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* quota/private mode */ } };
  store.groups = (store.groups || []).filter(id => GROUPS.some(g => g.id === id));
  if (!store.groups.length) store.groups = defaults.groups.slice();
  delete store.auto; // every scan is started by hand
  if (!(store.v >= 4)) {
    if (store.v !== 3) { store.groups = GROUPS.map(g => g.id); store.sort = 'disc'; }
    delete store._cache;
    delete store.depth;
    store.prices = {};
    store.hist = {};
    store.lastScan = 0;
    store.v = 4;
    save();
  }
  if (!(store.v >= 5)) {
    store.minDisc = defaults.minDisc;
    store.discountBands = [];
    store.v = 5;
    save();
  }

  // ───────────────────────── State ─────────────────────────
  const QUICK_PAGE_CAP = 20, CARD_BATCH = 120, SCAN_RENDER_MS = 500;
  const S = { products: new Map(), scanning: false, done: 0, total: 0, errors: 0, ctl: { stop: false },
    q: '', brand: '', brandQuery: '', cat: '', unitBase: '', preset: '', pick: false, tgm: false, favOnly: false, newOnly: false, shown: CARD_BATCH, tab: 'best', panel: false, startedAt: 0, fetched: 0, fetchErrors: new Map(), tried: false };

  // ───────────────────────── Scanner ─────────────────────────
  // Auto search: Hunter runs a list of everyday searches by itself, biggest discounts first.
  const AUTO_PAGES = 2, OWN_WORDS_MAX = 20;
  const AUTO_LISTS = [
    ['grocery', 'Everyday grocery', ['atta', 'rice', 'dal', 'cooking oil', 'ghee', 'masala', 'sugar', 'poha']],
    ['breakfast', 'Dairy & breakfast', ['paneer', 'cheese', 'butter', 'eggs', 'bread', 'cereal', 'oats']],
    ['snacks', 'Snacks & sweets', ['chips', 'namkeen', 'biscuits', 'chocolate', 'noodles', 'dry fruits', 'ice cream', 'cake']],
    ['drinks', 'Drinks', ['juice', 'soft drink', 'tea', 'coffee', 'protein', 'energy drink']],
    ['care', 'Beauty & personal care', ['shampoo', 'face wash', 'body wash', 'toothpaste', 'deodorant', 'sunscreen', 'makeup', 'hair oil']],
    ['home', 'Home & cleaning', ['detergent', 'dishwash', 'floor cleaner', 'tissue', 'garbage bags', 'air freshener', 'storage', 'cookware']],
    ['family', 'Baby & pets', ['diapers', 'baby wipes', 'baby food', 'dog food', 'cat food']],
    ['tech', 'Electronics & more', ['earphones', 'charger', 'bulb', 'batteries', 'toys', 'stationery']]
  ];
  if (!Array.isArray(store.autoLists)) store.autoLists = AUTO_LISTS.map(l => l[0]);
  if (typeof store.autoWords !== 'string') store.autoWords = '';
  const ownWords = () => store.autoWords.split(',').map(w => w.trim().replace(/\s+/g, ' ')).filter(Boolean).slice(0, OWN_WORDS_MAX);
  // [list, word] pairs: the person's own words first, then the picked lists, each word once.
  function autoWords() {
    const out = [], seen = new Set();
    const add = (name, words) => { for (const q of words) if (!seen.has(q.toLowerCase())) { seen.add(q.toLowerCase()); out.push([name, q]); } };
    add('Your searches', ownWords());
    for (const [id, name, words] of AUTO_LISTS) if (store.autoLists.includes(id)) add(name, words);
    return out;
  }
  // One discount-sorted search per word. A single price band goes to Amazon; several are filtered here.
  const autoJobs = (min, prices) => autoWords().map(([list, q]) => ({ kind: 'top', name: list + ' › ' + q, source: list + ' › ' + q, q, refiner: discountNode(min), price: prices.length === 1 ? prices[0][0] : '' }));
  const EMPTY_LIMIT = 8, ERROR_LIMIT = 4;
  const RELOAD_LOCATION = 'Reload the page after changing location, then scan again.';
  async function scan(mode, keyword = '') {
    if (S.scanning) return;
    if (OFFSITE) { toast('Open ' + PLATFORM + ' to fetch live deals.'); return; }
    if (typeof captureUI === 'function') { autoScroll(); return; }
    syncDeliveryLocation();
    const debug = { brand: {}, requests: [], firstEmptyHtml: null };
    if (P.brandId) P.brandId(debug.brand);
    if (S.locationChanged && !debug.brand.id) { render(); toast(RELOAD_LOCATION); return; }
    const auto = mode === 'auto', top = mode === 'top' || auto;
    const { min, prices } = scanFilters(store);
    const jobs = auto ? autoJobs(min, prices) : top ? P.searchJobs(keyword, min, prices) : P.jobs(store).filter(job => mode !== 'deep' || job.kind === 'cat');
    if (!jobs.length) { toast(auto ? 'Pick a list or type your own searches' : 'Pick at least one category'); return; }
    if (P.deliveryInfo) debug.delivery = { pincode: P.deliveryInfo().pincode };
    S.scanning = true; S.ctl = { stop: false, debug, controller: new AbortController() }; S.done = 0; S.errors = 0; S.fetched = 0; S.fetchErrors.clear(); S.total = jobs.length; S.startedAt = Date.now();
    S.usingFallback = false; S.locationChanged = false;
    S.products.clear(); S.shown = CARD_BATCH; S.scanMode = mode; S.lastScanRender = undefined;
    S.searchTerm = keyword;
    S.tab = 'best'; S.cat = ''; S.q = ''; S.brand = ''; S.brandQuery = '';
    const ctl = S.ctl, queue = jobs.map(job => ({
      job, name: job.source || job.g.name + ' › ' + (job.name || job.q),
      pages: 0, parsed: 0, kept: 0, notNow: 0, stop: ''
    }));
    S.scanDetails = queue;
    render();
    const checkLocation = () => {
      if (!ctl.disposed) {
        syncDeliveryLocation();
        if (ctl.disposed) render();
      }
      return !ctl.disposed;
    };
    const runJob = async detail => {
      let { job } = detail;
      const seen = new Set();
      let emptyWithoutCursor = false;
      try {
        let offset = 0;
        for (let page = 1; !ctl.stop && !ctl.limited; page++) {
          if (!checkLocation()) break;
          const items = await P.fetchPage(job, page, ctl, offset);
          if (ctl.stop || !checkLocation()) break;
          if (items.searchJob) job = items.searchJob;
          if (items.error) {
            S.errors++;
            S.fetchErrors.set(items.error, (S.fetchErrors.get(items.error) || 0) + 1);
            detail.stop = ctl.limited ? 'Rate limited' : 'Fetch error';
            break;
          }
          detail.pages++;
          detail.notNow += items.notNow || 0;
          detail.parsed += items.length + (items.notNow || 0);
          S.fetched += items.length + (items.notNow || 0);
          if (items.length && S.usingFallback) { S.products.clear(); S.usingFallback = false; }
          detail.kept += ingest(items);
          if ((S.usingFallback || !S.products.size) && items.fallback?.length) {
            ingest(items.fallback);
            S.usingFallback = S.products.size > 0;
          }
          scheduleRender();
          if (job.kind === 'top' && job.sort !== 'relevanceblender' && min && (items.length || items.fallback?.length)
            && Math.max(...items.map(p => p.disc), ...(items.fallback || []).map(p => p.disc)) < min) {
            detail.stop = 'Page below ' + min + '% minimum';
            break;
          }
          if (!items.more) { detail.stop = 'No next page'; break; }
          if (top && detail.pages >= (auto ? AUTO_PAGES : QUICK_PAGE_CAP)) {
            detail.stop = 'Page cap (' + (auto ? AUTO_PAGES : QUICK_PAGE_CAP) + ')';
            break;
          }
          const ids = items.cards || items.map(p => p.id);
          if (ids.length && items.nextOffset === undefined) {
            const fingerprint = [...new Set(ids)].sort().join(',');
            if (seen.has(fingerprint)) { detail.stop = 'Repeated page'; break; }
            seen.add(fingerprint);
          }
          const empty = !ids.length && items.nextOffset === undefined;
          if (empty && emptyWithoutCursor) { detail.stop = 'Repeated empty page without cursor'; break; }
          emptyWithoutCursor = empty;
          offset = items.nextOffset ?? offset + (job.kind === 'cat' ? 1 : 10);
          if (!ctl.limited) await P.pace(job);
        }
      } catch (e) { if (!ctl.stop) { S.errors++; detail.stop = 'Fetch error'; } }
      if (!ctl.disposed) { S.done++; scheduleRender(); }
      // Every other search would end the same way, so stop asking.
      if (auto && !ctl.stop && !S.fetched && (S.errors >= ERROR_LIMIT || S.done >= EMPTY_LIMIT)) { ctl.gaveUp = true; nextJob = queue.length; }
    };
    let nextJob = 0;
    const worker = async () => {
      while (nextJob < queue.length && !ctl.stop && !ctl.limited) {
        const detail = queue[nextJob++];
        await runJob(detail);
        if (nextJob < queue.length && detail.pages && !ctl.stop && !ctl.limited) await P.pace(detail.job);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker));
    if (!checkLocation()) return;
    for (const detail of queue) {
      if (!detail.stop) detail.stop = ctl.stop ? 'Stopped by you' : ctl.gaveUp ? 'Not run' : 'Rate limit stopped scan';
    }
    if (rq) { clearTimeout(rq); rq = 0; }
    S.scanning = false; S.tried = true; S.finishedAt = Date.now();
    if (!S.usingFallback) recordPrices();
    store.lastScan = Date.now(); save(); render();
    if (!S.usingFallback) notify();
    if (ctl.gaveUp) { toast('Auto search stopped. ' + (S.fetchErrors.keys().next().value || 'The first searches returned nothing. Check your Amazon Now delivery address.')); return; }
    if (!ctl.stop && !S.products.size && S.fetchErrors.size === 1) { toast(S.fetchErrors.keys().next().value); return; }
    toast(ctl.stop ? 'Scan stopped' : `Scan complete · ${S.products.size} products` + (S.errors ? ` · ${S.errors} failed` : ''));
  }

  // ───────────────────────── Filtering ─────────────────────────
  // Unit price: rupees per kg, litre or piece, read from the pack size in the title.
  const UNITS = { kg: ['kg', 1], kgs: ['kg', 1], g: ['kg', .001], gm: ['kg', .001], gms: ['kg', .001], gram: ['kg', .001], grams: ['kg', .001], l: ['L', 1], ltr: ['L', 1], litre: ['L', 1], liter: ['L', 1], ml: ['L', .001], pc: ['pc', 1], pcs: ['pc', 1], piece: ['pc', 1], pieces: ['pc', 1], unit: ['pc', 1], units: ['pc', 1] };
  function unitOf(t) {
    const m = String(t).toLowerCase().match(/(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(kgs?|gms?|grams?|g|ltr|litre|liter|l|ml|pcs?|pieces?|units?)\b/);
    if (!m || !UNITS[m[3]]) return null;
    const u = UNITS[m[3]], qty = (m[1] ? +m[1] : 1) * +m[2] * u[1];
    return qty > 0 ? { base: u[0], qty } : null;
  }
  const r1 = n => n < 10 ? '₹' + n.toFixed(1) : $inr(n);
  function unitLabel(p) {
    if (!p.unit) return '';
    const per = p.price / p.unit.qty;
    if (p.unit.base === 'pc') return r1(per) + ' per piece';
    return p.unit.qty < 1 ? r1(per / 10) + ' per 100' + (p.unit.base === 'kg' ? ' g' : ' ml') : r1(per) + ' per ' + p.unit.base;
  }
  const DISCOUNT_TIERS = [0, 30, 50, 60, 70, 80];
  const selected = value => [].concat(value || []);
  const toggle = (value, id) => {
    const ids = selected(value);
    return id === '' ? [] : ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
  };
  const PRICE_BANDS = {
    under50: ['Under ₹50', 0, 50],
    under100: ['₹50–99', 50, 100],
    under200: ['₹100–199', 100, 200],
    under500: ['₹200–499', 200, 500],
    above500: ['₹500+', 500, Infinity]
  };
  function scanFilters(settings) {
    const bands = [].concat(settings.discountBands || []);
    const min = Math.max(settings.minDisc || 0, bands.length ? Math.min(...bands) : 0);
    const prices = [].concat(settings.priceBand || []).flatMap(id => {
      const band = PRICE_BANDS[id];
      if (!band) return [];
      const [label, lo, hi] = band;
      return [[lo * 100 + '-' + (hi === Infinity ? '' : hi * 100), ' · ' + label]];
    });
    if (!prices.length && settings.maxPrice > 0) prices.push(['0-' + Math.round(settings.maxPrice * 100), ' · up to ' + $inr(settings.maxPrice)]);
    return { min, prices };
  }
  const UNIT_LABELS = { kg: 'Per kg', L: 'Per litre', pc: 'Per piece' };
  const categoryPathsOf = p => p.categories || [p.cat];
  const categoriesOf = p => categoryPathsOf(p).map(path => path.split(' › ')[0]);
  const PRESETS = {
    big: ['Save ₹100+', p => p.save >= 100],
    drops: ['Price drops', p => !!p.was],
    lowest: ['Lowest ever', p => !!p.lowEver]
  };
  // Price history: a few points per product, kept only in this browser.
  store.hist = store.hist || {};
  store.favAt = store.favAt || {};
  function recordPrices() {
    const now = Date.now(), h = store.hist;
    S.products.forEach(p => {
      store.prices[p.id] = p.price;
      if (store.list[p.id]) (store._cache ||= {})[p.id] = p;
      const a = h[p.id] || (h[p.id] = []), last = a[a.length - 1];
      if (!last || last[1] !== p.price || now - last[0] > 864e5) { a.push([now, p.price]); if (a.length > 10) a.shift(); }
    });
    const ks = Object.keys(h); if (ks.length > 2500) ks.slice(0, ks.length - 2500).forEach(k => delete h[k]);
    const ps = Object.keys(store.prices); if (ps.length > 6000) ps.slice(0, ps.length - 6000).forEach(k => delete store.prices[k]);
  }
  const score = p => p.disc + Math.min(30, p.save / 8);
  const SORTS = {
    score: ['Best deal', (a, b) => score(b) - score(a)],
    disc: ['Highest discount', (a, b) => b.disc - a.disc || b.save - a.save],
    save: ['Biggest saving ₹', (a, b) => b.save - a.save],
    pasc: ['Price: low → high', (a, b) => a.price - b.price],
    pdesc: ['Price: high → low', (a, b) => b.price - a.price],
    unit: ['Unit price: low → high', (a, b) => {
      if (!a.unit || !b.unit) return Number(!!b.unit) - Number(!!a.unit) || SORTS.disc[1](a, b);
      return a.unit.base.localeCompare(b.unit.base) || a.price / a.unit.qty - b.price / b.unit.qty;
    }],
    name: ['Name A–Z', (a, b) => a.title.localeCompare(b.title)]
  };
  function effectiveSort() {
    return SORTS[store.sort] ? store.sort : 'disc';
  }
  function brandOptions(products, query, selectedBrand) {
    const counts = new Map();
    const needle = (query || '').trim().toLowerCase();
    for (const p of products) {
      const label = brandLabel(p.brand), key = label.toLowerCase();
      if (!key || (!key.includes(needle) && key !== selectedBrand)) continue;
      const entry = counts.get(key);
      if (entry) entry.count++;
      else counts.set(key, { key, label, count: 1 });
    }
    const options = [...counts.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)).slice(0, 40);
    if (selectedBrand && !options.some(b => b.key === selectedBrand)) {
      if (options.length === 40) options.pop();
      options.push(counts.get(selectedBrand) || { key: selectedBrand, label: selectedBrand, count: 0 });
    }
    return options;
  }
  function filtered() {
    const q = S.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const fav = new Set(store.favs), hid = new Set(store.hidden);
    const discounts = selected(store.discountBands);
    const prices = selected(store.priceBand).map(id => PRICE_BANDS[id]).filter(Boolean);
    const categories = selected(S.cat);
    const out = [];
    S.products.forEach(p => {
      if (hid.has(p.id)) return;
      if (store.stockOnly && !p.inStock) return;
      if (p.disc < store.minDisc) return;
      if (discounts.length && !discounts.some(lo => p.disc >= lo && p.disc < (DISCOUNT_TIERS[DISCOUNT_TIERS.indexOf(lo) + 1] ?? 101))) return;
      if (store.maxPrice && p.price > store.maxPrice) return;
      if (prices.length && !prices.some(([, lo, hi]) => p.price >= lo && p.price < hi)) return;
      if (S.unitBase && p.unit?.base !== S.unitBase) return;
      if (S.brand && brandLabel(p.brand).toLowerCase() !== S.brand) return;
      if (categories.length && !categoriesOf(p).some(c => categories.includes(c))) return;
      if ((S.favOnly || S.tab === 'saved') && !fav.has(p.id)) return;
      if (S.newOnly && !p.isNew && !p.was) return;
      if (S.preset && !PRESETS[S.preset][1](p)) return;
      if (q.length) { const t = [p.title, p.brand, ...categoryPathsOf(p)].join(' ').toLowerCase(); if (!q.every(w => t.includes(w))) return; }
      out.push(p);
    });
    return out.sort(SORTS[effectiveSort()][1]);
  }

  // ───────────────────────── UI ─────────────────────────
  const PLATFORM = 'Amazon Now';
  const STORE_URL = 'https://www.amazon.in/tez/browse/home';
  const host = document.createElement('div');
  host.id = 'fkm-host';
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;display:none';
  const root = host.attachShadow({ mode: 'open' });
  const ICONS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    bag: '<path d="M6 7h12l1 13H5L6 7z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    eyeoff: '<path d="M9.9 4.2A10 10 0 0 1 12 4c7 0 10 8 10 8a17 17 0 0 1-2.2 3.2M6.6 6.6C3.6 8.6 2 12 2 12s3 8 10 8a9.7 9.7 0 0 0 5.4-1.6"/><path d="M14.1 14.1a3 3 0 1 1-4.2-4.2"/><path d="m2 2 20 20"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
    send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
    scan: '<path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>',
    ext: '<path d="M14 3h7v7M10 14 21 3M19 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/>',
    arrowdown: '<path d="M12 4v13M6.5 11.5 12 17l5.5-5.5"/><path d="M6 21h12"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/>'
  };
  const ic = (n, s) => `<svg class="i" viewBox="0 0 24 24" width="${s || 18}" height="${s || 18}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
  const CSS = `
:host{all:initial}
*{box-sizing:border-box;margin:0}
.app{--bg:#f4f7f4;--sf:#fff;--sf2:#edf2ee;--tx:#162921;--mt:#476256;--bd:#d6e2d9;--pr:#076744;--pr2:#054d34;--ac:#232f3e;--on:#fff;--hd:#fff;--ok:#076744;--hot:#a1263f;--sel:#e2f3e8;--wash:#e7f2ec;--im:#f0f5ef;--hero:#e7f2e8;--shadow:0 8px 26px #1734290c;--gutter:clamp(16px,3vw,44px);
 position:absolute;inset:0;overflow:hidden;background:var(--bg);color:var(--tx);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",sans-serif;display:flex;flex-direction:column;-webkit-font-smoothing:antialiased}
.app.dark{color-scheme:dark;--bg:#101b18;--sf:#182721;--sf2:#24362e;--tx:#ecf5ef;--mt:#b0c8ba;--bd:#365146;--pr:#a4e4bd;--pr2:#cef3da;--ac:#146d4a;--hd:#17261f;--ok:#a4e4bd;--hot:#ff9bac;--sel:#224434;--wash:#203e31;--im:#22372e;--hero:#203b30;--shadow:0 8px 26px #0003}
button,input,select{font:inherit;color:inherit}
button{cursor:pointer;border:0;background:none}
:focus-visible{outline:2px solid var(--pr);outline-offset:2px}
.i{display:block;flex:none}
header{display:flex;align-items:center;gap:8px;padding:0 22px;height:62px;flex:none;background:var(--hd);color:var(--tx);position:relative;border-bottom:1px solid var(--bd)}
.logo{display:flex;align-items:center;gap:11px;white-space:nowrap;margin-right:6px}
.logo .mk{width:38px;height:38px;border-radius:11px;background:var(--ac);color:var(--on);display:grid;place-items:center;flex:none}
.logo b{display:block;font-weight:800;font-size:16px;letter-spacing:-.3px;line-height:1.15}
.logo small{display:block;color:var(--mt);font-weight:600;font-size:11px;line-height:1.3;margin-top:3px}
.flag{font-size:10.5px;font-weight:800;background:var(--sf2);border-radius:5px;padding:0 6px;letter-spacing:.03em;text-transform:uppercase}
.search{flex:99;max-width:540px;min-width:140px;position:relative;display:flex;align-items:center}
.search .i{position:absolute;left:13px;color:#7a808c;pointer-events:none}
.search input{width:100%;height:38px;border:1px solid var(--bd);border-radius:8px;padding:0 40px;background:var(--bg);font-size:14px}
.search button{position:absolute;right:4px;height:30px;width:30px;display:grid;place-items:center;background:var(--sel);color:var(--pr);border-radius:6px}
.search button .i{position:static;color:inherit}
.search input:focus{border-color:var(--pr);background:var(--sf)}
.search input::placeholder{color:#8a8f9b}
.search kbd{position:absolute;right:10px;color:var(--mt);background:var(--sf);border:1px solid var(--bd)}
.sp{flex:1}
.ib,.hb,.sb{height:38px;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;gap:7px;font-weight:700;font-size:13px;white-space:nowrap;position:relative;transition:background .15s}
.ib{width:38px;background:var(--sf2);color:var(--tx)}
.hb{padding:0 12px;background:var(--sf2);color:var(--tx)}
.ib:hover,.hb:hover{background:var(--bd)}
.sb{padding:0 16px;background:var(--ac);color:var(--on);font-weight:800}
.sb:hover{filter:brightness(.95)}
.sb.stop{background:var(--sf2);color:var(--hot)}
.hb .n{background:var(--ac);color:var(--on);border-radius:99px;padding:0 7px;font-size:11px;font-weight:800;line-height:18px}
.dot{position:absolute;top:9px;right:9px;width:8px;height:8px;border-radius:50%;background:var(--mt);box-shadow:0 0 0 2px var(--hd)}
.dot.on{background:#3ddc84}
.build-badge{display:inline-block;background:var(--sel);color:var(--pr);border-radius:99px;padding:2px 7px;font-size:10px;font-weight:700;white-space:nowrap}
.delivery-line,.scan-progress,.update-banner{background:var(--sf);border-bottom:1px solid var(--bd);padding:6px 14px;color:var(--mt);font-size:12px;font-weight:650}
.update-banner{display:flex;gap:8px;align-items:center;justify-content:space-between;padding-inline:var(--gutter);background:var(--sel);color:var(--pr)}.update-banner .btn{width:auto;padding:0 12px}
.scan-progress{display:flex;align-items:center;gap:10px}.scan-progress progress{width:min(140px,30vw);height:8px;accent-color:var(--pr)}
.scope-note{border:1px solid var(--bd);border-radius:8px;background:var(--sel);color:var(--tx);padding:10px 12px;margin:0 0 14px;font-size:13px}
.body{flex:1;display:flex;min-height:0}
aside{position:absolute;z-index:4;inset:0 auto 0 0;width:min(340px,90%);background:var(--sf);border-right:1px solid var(--bd);overflow:auto;padding:18px 16px 40px;display:flex;flex-direction:column;gap:18px;visibility:hidden;transform:translateX(-105%);transition:transform .2s}
aside.open{visibility:visible;transform:none}
.sidehead h3{font-size:16px}
aside h4{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:800;text-transform:uppercase;letter-spacing:.07em;margin-bottom:12px}
aside h4 .i{color:var(--pr)}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{display:inline-flex;align-items:center;gap:5px;height:32px;border:1px solid var(--bd);background:var(--sf);border-radius:99px;padding:0 10px;font-size:12px;font-weight:650;white-space:nowrap}
.chip:hover{border-color:var(--pr)}
.chip.on{background:var(--sel);border-color:var(--pr);color:var(--pr)}
.row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.row b{font-weight:800}
.fld{width:100%;height:38px;padding:0 12px;border:1px solid var(--bd);border-radius:10px;background:var(--bg);outline:0;font-weight:600}
.fld:focus,select:focus{border-color:var(--pr)}
.stack{display:flex;flex-direction:column;gap:8px}
input[type=checkbox]{accent-color:var(--pr);width:16px;height:16px}
.sw{display:flex;gap:10px;align-items:center;cursor:pointer;font-weight:500}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;background:var(--ac);color:var(--on);border-radius:8px;height:38px;font-weight:700;font-size:13px;width:100%}
.btn:hover{filter:brightness(.95)}
.btn.stop{background:var(--tx);color:var(--bg)}
.btn.ghost{background:var(--sf);color:var(--tx);border:1px solid var(--bd);height:40px;font-size:13.5px;width:auto;padding:0 16px}
.btn.ghost:hover{border-color:var(--tx);filter:none}
.btn.full{width:100%}
.note{color:var(--mt);font-size:12.5px;line-height:1.55}
.note b{color:var(--tx)}
.tgcard{border:1px solid var(--bd);border-radius:14px;padding:14px;background:var(--bg)}
.tgcard.on{border-color:var(--pr)}
main{flex:1;overflow:auto;padding:22px clamp(14px,3vw,42px) 48px;min-width:0}
.workspace{max-width:1560px;margin:0 auto}
.pagehead{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;margin-bottom:16px}
.eyebrow{display:block;color:var(--pr);font-size:11px;font-weight:750;letter-spacing:.09em;text-transform:uppercase;margin-bottom:2px}
.pagehead h1{font-size:clamp(23px,3vw,34px);letter-spacing:-.04em;line-height:1.18}
.count{flex:none;border-radius:6px;padding:4px 9px;background:var(--sel);color:var(--pr);font-size:12px;font-weight:750}
.refine{display:grid;gap:10px;background:var(--sf);border:1px solid var(--bd);border-radius:14px;padding:12px 14px;margin-bottom:18px;box-shadow:0 2px 6px rgba(16,25,38,.04)}
.facet .label{font-size:11px;color:var(--mt);font-weight:750;letter-spacing:.035em;text-transform:uppercase}
.refinerow{display:flex;flex-wrap:wrap;align-items:center;column-gap:18px;row-gap:10px}
.facet{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;min-width:0}
.facetmenu{position:relative}
.facetmenu summary{cursor:pointer;list-style:none}
.facetmenu summary::-webkit-details-marker{display:none}
.facetmenu summary::after{content:"⌄";font-size:14px}
.facetmenu .options{position:absolute;top:calc(100% + 6px);left:0;z-index:3;width:min(224px,75vw);max-height:240px;overflow:auto;padding:9px;background:var(--sf);border:1px solid var(--bd);border-radius:12px;box-shadow:0 8px 24px #0002}
.facet select,.facet .chip,.facet input[type=search]{height:32px}
.facet input[type=search]{width:112px;min-width:0;padding:0 8px;border:1px solid var(--bd);border-radius:7px;background:var(--sf);color:var(--tx);font:inherit;font-size:12px}
select{border:1px solid var(--bd);border-radius:7px;background:var(--sf);padding:0 8px;font-size:12px;font-weight:600;max-width:175px}
.refine .reset{color:var(--pr);font-size:12px;font-weight:750;margin-left:auto}
.reset:hover{text-decoration:underline}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:14px}
.grid.list{grid-template-columns:1fr;gap:10px}
.card{background:var(--sf);border:1px solid var(--bd);border-radius:14px;overflow:hidden;display:flex;flex-direction:column;position:relative;box-shadow:0 2px 6px rgba(16,25,38,.05);transition:transform .15s,box-shadow .15s}
.card:hover{transform:translateY(-2px);box-shadow:0 8px 22px rgba(16,25,38,.11)}
.card.oos img{opacity:.5}
.list .card{flex-direction:row}.list .card:hover{transform:none}
.list .im{width:110px;height:110px;flex:none;aspect-ratio:auto}
.im{height:120px;background:var(--im);color:#546473;position:relative;display:grid;place-items:center;padding:10px;border-bottom:1px solid var(--bd)}
.list .im{border-bottom:0;border-right:1px solid var(--bd)}
.im img{width:100%;height:100%;min-height:0;object-fit:contain}
.dc{position:absolute;left:9px;top:9px;display:grid;justify-items:center;line-height:1.05;background:#058552;color:#fff;border-radius:7px;font-size:13px;font-weight:800;padding:6px 8px;box-shadow:0 2px 6px #04553638}
.dc small{font-size:9px;font-weight:700;letter-spacing:.08em}
.tg{display:inline-flex;align-items:center;gap:3px;background:var(--sel);color:var(--pr);border-radius:4px;font-size:10px;font-weight:800;white-space:nowrap;padding:2px 5px}
.fv{position:absolute;top:9px;right:9px;width:30px;height:30px;border-radius:50%;background:var(--sf);color:var(--mt);display:grid;place-items:center;border:1px solid var(--bd)}
.fv:hover{color:var(--hot)}
.fv.on{color:var(--hot)}.fv.on svg{fill:currentColor}
.inf{padding:10px 12px 12px;display:flex;flex-direction:column;gap:4px;flex:1;min-width:0}
.brandline{display:flex;justify-content:space-between;align-items:center;gap:4px;min-height:18px}
.brand{font-size:10px;color:var(--mt);font-weight:800;letter-spacing:.05em;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ti{font-size:13px;font-weight:750;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:var(--tx);text-decoration:none}
.grid:not(.list) .ti{min-height:2.7em}
a.ti:hover{color:var(--pr)}
.ct{font-size:11px;color:var(--mt);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pr{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;margin-top:2px}
.pr b{font-size:20px;font-weight:800;letter-spacing:-.65px;font-variant-numeric:tabular-nums}
.pr s{color:var(--mt);font-size:12px}
.sv{font-size:11.5px;color:var(--ok);font-weight:750}
.sv i{font-style:normal;color:var(--hot)}
.was{font-size:12px;color:var(--mt)}
.acts{display:flex;gap:6px;margin-top:auto;padding-top:8px}
.acts button{flex:1;min-width:0;height:33px;border-radius:8px;font-size:12px;font-weight:750;background:var(--wash);color:var(--ok);display:inline-flex;align-items:center;justify-content:center;gap:5px}
.acts button:hover,.acts .add.in{background:var(--ac);color:var(--on)}
.acts .hide{flex:none;width:32px;background:var(--sf2);color:var(--mt)}
.acts .hide:hover{background:var(--bd);color:var(--tx)}
.empty{color:var(--mt);background:var(--sf);border:1px solid var(--bd);border-radius:9px;padding:42px 20px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:6px}
.empty .ei{width:56px;height:56px;border-radius:16px;background:var(--sf2);color:var(--pr);display:grid;place-items:center;margin-bottom:8px}
.empty b{display:block;color:var(--tx);font-size:18px;font-weight:800}
.drawer{position:absolute;top:0;right:0;bottom:0;width:min(420px,100%);background:var(--sf);display:flex;flex-direction:column;transform:translateX(105%);transition:transform .22s;z-index:5;box-shadow:-16px 0 40px rgba(0,0,0,.16)}
.drawer.open{transform:none}
.drawer header{gap:10px}
.drawer header b{flex:1;display:flex;align-items:center;gap:10px;font-size:17px;font-weight:800}
.dl{flex:1;overflow:auto;padding:6px 20px}
.li{display:flex;gap:12px;align-items:center;padding:14px 0;border-bottom:1px solid var(--bd)}
.li img{width:52px;height:52px;border-radius:10px;object-fit:cover;background:var(--sf2)}
.li div{flex:1;min-width:0;font-size:13px}.li .ti{-webkit-line-clamp:1;font-size:13.5px}
.li s{color:var(--mt);font-size:12px;margin-left:6px}
.qty{display:flex;align-items:center;gap:8px;font-weight:800}.qty button{width:30px;height:30px;border-radius:9px;background:var(--sf2);display:grid;place-items:center}
.df{padding:18px 20px;border-top:1px solid var(--bd);display:flex;flex-direction:column;gap:10px}
.df .tot{font-size:24px;font-weight:800;letter-spacing:-.6px}
.toast{position:absolute;left:50%;bottom:24px;transform:translateX(-50%) translateY(80px);background:var(--tx);color:var(--bg);padding:12px 18px;border-radius:12px;opacity:0;transition:.2s;pointer-events:none;z-index:9;max-width:90%;font-weight:600}
.toast.on{transform:translateX(-50%);opacity:1}
kbd{border:1px solid var(--bd);border-radius:5px;padding:0 5px;font-size:11px;font-weight:700}
.tg.low{background:var(--wash);color:var(--ok)}
.up{font-size:12px;color:var(--mt);font-weight:600}
.hist{display:flex;align-items:center;gap:8px;font-size:11.5px;color:var(--mt);font-weight:600;margin-top:2px}
.hist svg{flex:none}
.watch{background:var(--sf);border:1px solid var(--bd);border-radius:16px;padding:14px 16px;margin-bottom:18px}
.wh{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}
.wh b{display:flex;align-items:center;gap:8px;font-weight:800}.wh b .i{color:var(--hot);fill:var(--hot)}
.wh span{color:var(--mt);font-size:12.5px;font-weight:600}
.wl{display:flex;gap:10px;overflow-x:auto;padding-bottom:4px}
.mini{flex:none;width:230px;display:flex;gap:10px;align-items:center;border:1px solid var(--bd);border-radius:12px;padding:8px;text-decoration:none;color:inherit;background:var(--bg)}
.mini img{width:48px;height:48px;border-radius:9px;object-fit:cover;background:var(--sf2)}
.mini div{min-width:0;font-size:12.5px}.mini .ti{-webkit-line-clamp:1;font-size:13px}
.mini em{font-style:normal;font-weight:700;font-size:11.5px}.mini .dn{color:var(--ok)}.mini .upx{color:var(--hot)}.mini .eq{color:var(--mt)}
.check{max-width:520px;margin:40px auto;background:var(--sf);border:1px solid var(--bd);border-radius:20px;padding:24px}
.check h3{font-size:19px;font-weight:800;margin-bottom:14px;letter-spacing:-.3px}
.scan-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.scan-actions .btn,.refine .btn{width:auto;padding:0 14px}
.scan-help{margin-top:16px;color:var(--mt);font-size:12px}
.scan-help summary{cursor:pointer;padding:5px 0}
.scan-details{margin:0 0 14px;padding:8px 12px;background:var(--sf);border:1px solid var(--bd);border-radius:10px;font-size:12px}
.scan-details summary{cursor:pointer;font-weight:700}
.scan-table{max-height:270px;overflow:auto;margin-top:8px}
.scan-table table{width:100%;border-collapse:collapse;text-align:left}
.scan-table th,.scan-table td{padding:5px 8px;border-bottom:1px solid var(--bd)}
.scan-details .note{margin-top:6px}
.ck{display:flex;gap:12px;padding:10px 0;border-top:1px solid var(--bd)}
.ck>span{width:26px;height:26px;border-radius:8px;display:grid;place-items:center;flex:none}
.ck.ok>span{background:color-mix(in srgb,var(--ok) 16%,var(--sf));color:var(--ok)}
.ck.no>span{background:color-mix(in srgb,var(--hot) 16%,var(--sf));color:var(--hot)}
.ck.q>span{background:var(--sf2);color:var(--mt)}
.ck b{font-weight:700}.ck p{color:var(--mt);font-size:12.5px;margin-top:2px}
.tabs{display:flex;align-items:center;gap:6px;margin-bottom:12px;flex-wrap:wrap;border-bottom:1px solid var(--bd)}
.tabs button{height:35px;padding:0 12px;border-bottom:2px solid transparent;font-weight:700;font-size:13px;color:var(--mt)}
.tabs button.on{color:var(--pr);border-color:var(--pr)}
.live{display:inline-flex;align-items:center;gap:6px;margin-left:auto;font-size:12.5px;font-weight:700;color:var(--pr)}
.live .i{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
.sec{margin-bottom:28px}
.sh{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:12px}
.sh h3{font-size:18px;font-weight:800;letter-spacing:-.3px}
.sh span{color:var(--mt);font-size:12.5px;font-weight:600}
.mob{display:none}
.picker{position:absolute;z-index:7;left:50%;top:50%;transform:translate(-50%,-50%);width:min(580px,calc(100% - 24px));max-height:calc(100% - 40px);display:flex;flex-direction:column;background:var(--sf);border-radius:20px;box-shadow:0 24px 70px rgba(0,0,0,.3);overflow:hidden;animation:fade .15s}
.ph{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:18px 20px;border-bottom:1px solid var(--bd)}
.ph b{display:block;font-size:18px;font-weight:800;letter-spacing:-.3px}.ph small{color:var(--mt);font-size:12.5px;font-weight:600}
.ib.soft{background:var(--sf2);color:var(--tx)}.ib.soft:hover{background:var(--bd)}
.pb{padding:18px 20px;overflow:auto}
.scan-fields{display:grid;gap:12px;margin-top:12px}.scan-fields .facet{align-items:center}.scan-fields .row{justify-content:flex-start;gap:8px}
.pf{display:flex;gap:10px;padding:14px 20px calc(14px + env(safe-area-inset-bottom));border-top:1px solid var(--bd)}.pf .btn{flex:1;width:auto;padding:0 14px}.pf .btn.ghost{flex:0 0 auto}
.btn[disabled]{opacity:.45;pointer-events:none}
.tgb .dot{top:7px;right:7px}
.tgt{display:flex;align-items:center;gap:12px}
.tgi{width:42px;height:42px;border-radius:12px;background:#229ed9;color:#fff;display:grid;place-items:center;flex:none}
.ph small.ok{color:var(--ok)}
.tgs{list-style:none;padding:0;margin:0 0 16px;counter-reset:t;display:flex;flex-direction:column;gap:14px}
.tgs li{counter-increment:t;position:relative;padding-left:40px;display:flex;flex-direction:column;gap:6px}
.tgs li:before{content:counter(t);position:absolute;left:0;top:-1px;width:28px;height:28px;border-radius:9px;background:var(--sel);color:var(--pr);font-weight:800;font-size:13px;display:grid;place-items:center}
.tgs b{font-weight:800}.tgs span{color:var(--mt);font-size:13px}
.tgs code{font:12px ui-monospace,Menlo,monospace;background:var(--sf2);border-radius:5px;padding:0 5px}
.tlink{align-self:flex-start;display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 13px;border-radius:99px;background:#229ed9;color:#fff;font-weight:700;font-size:12.5px;text-decoration:none}
.tlink:hover{background:#1c8bc0}
.scrim{position:absolute;inset:0;background:rgba(10,12,16,.45);z-index:4;animation:fade .2s}.scrim.side{z-index:3}@keyframes fade{from{opacity:0}}
.body{position:relative}
.app :focus-visible{outline:2px solid var(--pr);outline-offset:2px}.masthead{gap:10px;height:70px;padding-inline:var(--gutter)}
.masthead .logo{margin-right:18px}.masthead .mk{border-radius:13px}.logo b{font-size:16px}.build-badge{margin-top:2px}.masthead .sp{flex:0 1 48px;margin-inline-start:auto}
.search input,.search button{height:42px}.search input{padding-right:52px}.search button{width:40px;height:40px;right:2px}.search input::placeholder{color:var(--mt)}
.ib,.hb,.sb,.btn,.btn.ghost{height:42px;border-radius:10px}.ib{width:42px}.hb,.sb{min-width:42px}
.delivery-line{padding:3px var(--gutter);display:flex;align-items:center;gap:6px 14px;flex-wrap:wrap}.location-chip{display:inline-flex;align-items:center;gap:7px;min-height:40px;padding:0 10px;color:var(--pr);font-weight:750;border-radius:9px}.location-chip:hover{background:var(--sel)}.location-text{max-width:min(62vw,420px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.location-hint a{color:var(--pr)}
.scan-progress{padding:8px var(--gutter);gap:12px;min-height:34px;background:var(--sel);color:var(--pr)}.scan-progress progress{flex:none;width:clamp(65px,17vw,180px);height:7px;border:0;border-radius:20px;overflow:hidden;background:var(--bd)}.scan-progress progress::-webkit-progress-bar{background:var(--bd)}.scan-progress progress::-webkit-progress-value{background:var(--pr)}
.workspace{max-width:1520px}.pagehead{align-items:center}.pagehead h1{overflow-wrap:anywhere}.pagehead>div{min-width:0}.pagehead .count{max-width:48%;text-align:right}.tabs{gap:8px}.tabs button{height:40px}
.refine{box-shadow:var(--shadow);border-radius:16px}.refine .reset{min-height:40px}.facetmenu .options{position:static;margin-top:4px;max-width:100%;box-shadow:none}.facetmenu .chip{white-space:normal;text-align:left}
.grid{grid-template-columns:repeat(auto-fill,minmax(min(100%,188px),1fr));gap:clamp(10px,1.25vw,20px)}.grid.list{grid-template-columns:1fr}
.card{border-radius:17px;box-shadow:var(--shadow)}.card:focus-within{outline:2px solid var(--pr);outline-offset:2px}.card:hover{box-shadow:var(--shadow)}
.im{height:auto;aspect-ratio:1.55;min-height:106px;padding:14px;color:var(--mt);grid-template-rows:minmax(0,1fr)}.im img{max-width:100%;mix-blend-mode:multiply}.dark .im:has(img){background:#e2e9e2}.dark .im img{mix-blend-mode:normal}
.dc{display:flex;align-items:baseline;gap:3px;border-radius:99px;background:var(--ac);padding:6px 9px}.fv{width:40px;height:40px}.inf{padding:12px 14px 14px;gap:5px}
.brandline{flex-wrap:wrap;justify-content:flex-start}.store-tag{color:var(--ok);background:var(--wash);padding:2px 6px;border-radius:5px;font-size:10px;font-weight:800;white-space:nowrap}.store-tag.unverified{color:var(--hot);background:var(--sf2)}
.pr b{font-size:23px}.acts button{height:40px}.acts .hide{width:40px}.pr,.sv,.up{overflow-wrap:anywhere}
.empty{border-radius:17px}.loading-grid{margin-top:14px}.skeleton{min-height:190px;border:1px solid var(--bd);border-radius:17px;background:var(--sf);overflow:hidden}.skeleton span{display:block;height:110px;background:var(--sf2)}.skeleton i{display:block;height:8px;width:65%;background:var(--sf2);border-radius:8px;margin:12px}.skeleton i:last-child{width:45%}
.drawer:not(.open){display:none}.qty button{width:40px;height:40px}.drawer header{padding:12px 16px;height:auto;min-height:62px}.drawer header b{min-width:0}
.check.setup{max-width:820px;margin:clamp(4px,3vh,32px) auto;padding:clamp(14px,2.8vw,28px);border-radius:24px;box-shadow:var(--shadow)}
.setup-intro{padding:clamp(14px,2.6vw,28px);margin-bottom:16px;border:1px solid var(--bd);border-radius:17px;background:linear-gradient(115deg,var(--hero),var(--sf))}
.setup-intro h1{font-size:clamp(24px,4vw,38px);line-height:1.08;letter-spacing:-.045em;margin:5px 0 7px}
.scan-fields{grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-top:0}.scan-fields .facet{display:grid;gap:7px;align-content:start}.scan-fields .setup-wide{grid-column:1/-1}
.scan-fields .label{color:var(--tx);letter-spacing:.08em}.scan-fields .mode-field .chips{gap:3px;background:var(--sf2);padding:4px;border-radius:13px;width:max-content;max-width:100%}.mode-field .chip{border-radius:9px;background:transparent;border-color:transparent}.mode-field .chip.on{background:var(--sf);border-color:var(--bd);box-shadow:0 1px 3px #0001}
.scan-fields .sort-field{grid-template-columns:auto minmax(0,210px);align-items:center}.scan-fields .sort-field select{width:100%;max-width:none}
.preset-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.preset-tile{display:flex;align-items:center;text-align:left;gap:9px;min-height:64px;padding:9px 12px;border-radius:13px;border:1px solid var(--bd);background:var(--bg)}.preset-tile .i{color:var(--pr)}.preset-tile b,.preset-tile small{display:block;line-height:1.24}.preset-tile b{font-size:13px}.preset-tile small{color:var(--mt);font-size:11px;margin-top:3px}.preset-tile:hover,.preset-tile[aria-pressed=true]{border-color:var(--pr);background:var(--sel)}
.setup .scan-actions .btn:not(.ghost),.pf .btn:not(.ghost){min-width:145px;box-shadow:0 4px 12px #0874482c}.scan-help summary{min-height:40px;padding-block:9px}
.picker{width:min(690px,calc(100% - 24px))}.picker .ph>div{min-width:0;overflow-wrap:anywhere}.picker .ph button{flex:none}
.mobile-actions{display:none}.tools-shortcuts{gap:6px;flex-wrap:wrap}.tlink{background:#136588}.tlink:hover{background:#104d6a}.tgi{background:#136588}
@media(max-width:1050px){
 .tools-shortcuts{display:flex}.masthead .head-secondary,.masthead .sp{display:none}
 .masthead .logo{flex:1 1 0;margin-right:0;min-width:0}.logo>div{min-width:0}.logo b{overflow:hidden;text-overflow:ellipsis}.masthead .search{min-width:0;max-width:none}
 main{padding:clamp(12px,2vw,24px) var(--gutter) 26px}
}
@media(max-width:600px){
 .masthead{height:auto;padding:8px 12px;gap:7px;flex-wrap:wrap}.masthead .logo{gap:8px}.logo .mk{width:34px;height:34px}.logo b{font-size:14px}
 .masthead .search{order:9;flex-basis:100%}.masthead .hb,.masthead .sb{width:42px;padding:0}.masthead .lb{display:none}
 .picker{top:auto;bottom:0;left:0;transform:none;width:100%;max-height:92%;border-radius:20px 20px 0 0}.ph,.pb,.pf{padding-inline:14px}
 .facet select,.facet .chip,.facet input[type=search],.chip,.fld,.tlink{height:40px}.facet .chip,.chip{padding-inline:8px}
}
@media(max-width:480px){
 .app{--gutter:12px}.delivery-line{gap:2px 8px}.location-chip{padding-inline:4px}.location-hint{padding-bottom:5px}
 .check.setup{margin:0 auto;padding:12px;border-radius:17px}.setup-intro{margin-bottom:12px;padding:13px}.setup .scan-actions{position:sticky;bottom:0;z-index:2;margin-top:11px;padding:6px 0;background:var(--sf)}.setup .scan-actions .btn:not(.ghost){width:100%}
 .scan-fields{grid-template-columns:minmax(0,1fr);gap:11px}.preset-grid{gap:5px}.preset-tile{display:block;min-height:67px;padding:6px}.preset-tile .i{display:none}.preset-tile b{font-size:11.5px}.preset-tile small{font-size:10px}
 .pagehead{gap:8px;margin-bottom:9px}.pagehead .count{font-size:11px}.tabs{gap:4px}.tabs button{padding-inline:9px}.live{font-size:10px}
 .desktop-sort,.refine:not(.expanded){display:none}.refine{padding:10px}.refinerow{gap:9px}.facet{gap:5px}.facet select{max-width:135px}
 .mobile-actions{display:grid;grid-template-columns:minmax(0,.75fr) minmax(0,.8fr) minmax(0,1.35fr);gap:6px;align-items:center;padding:7px var(--gutter) max(7px,env(safe-area-inset-bottom));background:var(--sf);border-top:1px solid var(--bd);box-shadow:0 -4px 18px #0001}.mobile-actions button{padding:0 5px;gap:4px}.mobile-sort{display:flex;align-items:center;gap:4px;font-size:11px;font-weight:750;padding:0 6px;border:1px solid var(--bd);height:42px;border-radius:10px}.mobile-sort select{min-width:0;width:100%;height:40px;border:0;background:transparent;padding:0;font-size:11px}
 .grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.grid.list{grid-template-columns:1fr}.grid .card:hover{transform:none}.im{aspect-ratio:1.4;min-height:90px;padding:9px}.list .im{width:80px;height:auto}.inf{padding:8px;gap:4px}.ti{font-size:12.5px}.brand{font-size:9.5px}.pr b{font-size:19px}.pr s{font-size:11px}.up{font-size:10px}.dc{font-size:12px;left:6px;top:6px;padding:4px 6px}.fv{right:5px;top:5px}.acts button{font-size:11px;gap:3px}.acts .add .i{display:none}
 .sh h3{font-size:15px}.sh span{text-align:right;font-size:11px}.toast{bottom:calc(68px + env(safe-area-inset-bottom))}
}
@media(max-width:340px){
 .grid:not(.list){grid-template-columns:minmax(0,1fr)}.masthead .logo .mk{display:none}.mobile-actions .btn .i{display:none}
}
@media(prefers-reduced-motion:reduce){
 *,*::before,*::after{animation-duration:.01ms!important;transition-duration:.01ms!important}
}
/* store skin */
.dc{color:var(--on)}
.app{--bg:#eaeded;--sf:#fff;--sf2:#f3f3f3;--tx:#0f1111;--mt:#565959;--bd:#d5d9d9;--pr:#007185;--pr2:#005a6a;--ac:#ffd814;--on:#0f1111;--ok:#067d62;--hot:#cc0c39;--sel:#e6f4f6;--wash:#f0f8f9;--im:#fff;--hero:#e6f4f6;--hbg:#232f3e;--htx:#fff;--hmt:#cfd6dd;--hib:rgba(255,255,255,.16);--mk:#ff9900;--mkt:#232f3e;--hsb:#ff9900;--hsbt:#0f1111}
.app.dark{--bg:#0f1419;--sf:#192028;--sf2:#232c36;--tx:#eef1f3;--mt:#aab4bd;--bd:#36414d;--pr:#4fc3d9;--pr2:#8adbe9;--ac:#ffd814;--on:#0f1111;--ok:#5fd0b0;--hot:#ff7a93;--sel:#1c3540;--wash:#1a2e36;--im:#1e2730;--hero:#1c3540;--hbg:#131921}
header{background:var(--hbg);color:var(--htx);border-bottom:0;box-shadow:0 2px 8px rgba(0,0,0,.14)}header .logo small,header .flag{color:var(--hmt)}header .flag{background:var(--hib)}header .logo .mk{background:var(--mk);color:var(--mkt)}header .ib,header .hb{background:var(--hib);color:var(--htx);border-color:transparent}header .ib:hover,header .hb:hover{background:var(--hib);filter:brightness(1.15)}header .search input{background:#fff;color:#111;border-color:transparent}header .search input:focus{background:#fff;border-color:var(--hsb)}header .sb{background:var(--hsb);color:var(--hsbt)}header .dot{box-shadow:none}
.btn,.sb{border-radius:20px}.card{border-radius:8px;box-shadow:none}.card:hover{transform:none;box-shadow:0 2px 8px rgba(15,17,17,.15)}.chip{border-radius:8px}.search input{border-radius:4px}
header .search input::placeholder{color:#5f6368;opacity:1}
/* Tools: a pop-up, never a sidebar */
.app.dark{color-scheme:dark}
aside{position:absolute;z-index:6;inset:auto;left:50%;top:50%;transform:translate(-50%,-50%);width:min(560px,calc(100% - 24px));max-height:calc(100% - 32px);padding:18px 20px 24px;gap:16px;border:0;border-radius:20px;box-shadow:0 24px 70px rgba(0,0,0,.3);transition:none;visibility:hidden;scrollbar-width:thin;scrollbar-color:var(--bd) transparent}
aside.open{transform:translate(-50%,-50%);visibility:visible;box-shadow:0 24px 70px rgba(0,0,0,.3)}
aside>*{flex:none}.scrim.side{display:block;z-index:5}
aside>.toolhead,aside>.sidehead{position:sticky;top:-18px;z-index:1;margin:-18px -20px 0;padding:16px 20px 8px;background:var(--sf)}
.toolhead{display:flex;align-items:center;justify-content:space-between;gap:12px}.toolhead h3{font-size:18px}
@media(max-width:900px){aside,aside.open{left:0;top:auto;bottom:0;transform:none;width:100%;max-height:88%;border-radius:20px 20px 0 0;padding-bottom:calc(24px + env(safe-area-inset-bottom))}}
`;
  root.innerHTML = '<style>' + CSS + '</style><div class="app" id="app"></div>';
  const app = root.getElementById('app');

  const locationKey = KEY + ':delivery-pincode';
  let sideOpen = false, locationHint = false, locationRequested = false, lastPincode = '';
  try { if (!OFFSITE) lastPincode = sessionStorage.getItem(locationKey) || ''; } catch (e) { /* storage unavailable */ }
  function syncDeliveryLocation() {
    const { pincode } = deliveryInfo();
    if (pincode && pincode !== lastPincode) {
      if (lastPincode || locationRequested) {
        S.locationChanged = true;
        if (S.scanning) {
          S.ctl.disposed = true; stopScan();
          if (rq) { clearTimeout(rq); rq = 0; }
          S.scanning = false; S.tried = true; S.finishedAt = Date.now();
          for (const detail of S.scanDetails) if (!detail.stop) detail.stop = 'Delivery location changed';
        }
        store.brandId = '';
        try { sessionStorage.removeItem('__aznowBrandId'); } catch (e) { /* storage unavailable */ }
        save();
      }
      locationHint = false;
      lastPincode = pincode;
      try { sessionStorage.setItem(locationKey, pincode); } catch (e) { /* storage unavailable */ }
    }
    return pincode;
  }
  let locationLoading = false, locationWatch = 0;
  async function refreshDeliveryLocation() {
    if (OFFSITE || locationLoading || retired) return;
    locationLoading = true;
    if (host.style.display !== 'none' && !deliveryInfo().pincode) render();
    try { await fetchDeliveryInfo(lifecycle.signal); } catch (e) { /* offline, signed out or closed */ }
    locationLoading = false;
    if (!retired && host.style.display !== 'none') render();
  }
  function watchLocationChange() {
    const where = () => { const { pincode, label } = deliveryInfo(); return pincode ? pincode + '|' + label : ''; };
    const before = where();
    let ticks = 0;
    clearInterval(locationWatch);
    locationWatch = setInterval(() => {
      ticks++;
      if (retired || ticks > 120) { clearInterval(locationWatch); return; }
      if (ticks % 3 === 0) void refreshDeliveryLocation();
      const now = where();
      if (now && now !== before) { clearInterval(locationWatch); api.show(); }
    }, 1000);
  }
  const chip = (act, id, label, selected) => `<button class="chip${selected ? ' on' : ''}" data-act="${act}" data-id="${esc(id)}" aria-pressed="${selected}">${esc(label)}</button>`;
  function scanUI() {
    return `<div><h4>${ic('scan', 15)}Scan</h4>
  ${P.locUI(store, esc)}
  <p class="note" style="margin-top:6px">Deep scan checks only the categories you choose. Auto search looks for everyday products and your own words.</p></div>
 ${S.scanning ? `<button class="btn stop" data-act="stop">${ic('stop')}Stop scan</button>` : `<button class="btn" data-act="deep">${ic('scan')}Deep scan</button><button class="btn ghost full" data-act="auto">${ic('search', 16)}Auto search</button>`}`;
  }
  function scanDraft(mode, keyword, inline) {
    const draft = { mode, keyword, inline, groups: store.groups.filter(id => BROWSE_GROUPS.some(g => g.id === id)), minDisc: store.minDisc, maxPrice: store.maxPrice,
      discounts: selected(store.discountBands), prices: selected(store.priceBand), sort: store.sort };
    if (mode === 'top' && !keyword && !store.scanConfigured && draft.minDisc === 50
      && !draft.maxPrice && !draft.discounts.length && !draft.prices.length) applyScanPreset(draft, 'steals');
    return draft;
  }
  function applyScanPreset(pick, id) {
    Object.assign(pick, { mode: pick.mode === 'auto' ? 'auto' : 'top', minDisc: id === 'steals' ? 70 : id === 'high' ? 80 : 50,
      discounts: [], prices: id === 'steals' ? ['under50'] : [], maxPrice: 0 });
  }
  const BROWSE_GROUPS = GROUPS.filter(g => g.subs.some(([node]) => /^\d+$/.test(node)));
  function scanFields(pick) {
    const deep = pick.mode === 'deep', auto = pick.mode === 'auto' && !pick.keyword;
    return `<div class="scan-fields">
 ${pick.keyword ? '' : `<div class="facet setup-wide mode-field" role="group" aria-label="Scan mode"><span class="label">Mode</span><div class="chips">${chip('pmode', 'top', 'Top discounts', !deep && !auto)}${chip('pmode', 'auto', 'Auto search', auto)}${chip('pmode', 'deep', 'Deep scan', deep)}</div></div>`}
 ${auto ? `<div class="facet setup-wide" role="group" aria-label="Search lists"><span class="label">What to search</span><div class="chips">${AUTO_LISTS.map(([id, label]) => chip('alist', id, label, store.autoLists.includes(id))).join('')}</div>
 <div class="row"><button class="chip" data-act="alistall">Select all</button><button class="chip" data-act="alistnone">Clear</button></div>
 <input class="fld" data-in="autoWords" type="text" enterkeyhint="go" autocomplete="off" aria-label="Your own searches, separated by commas" placeholder="Your own, e.g. basmati rice, nutella" value="${esc(store.autoWords)}" maxlength="400">
 <p class="note">Runs these searches on Amazon Now for you, biggest discounts first. Separate your own with commas, up to ${OWN_WORDS_MAX}. Hunter remembers them.</p></div>` : ''}
 ${!deep && !pick.keyword ? `<div class="facet setup-wide" role="group" aria-label="Scan presets"><span class="label">Presets</span><div class="preset-grid">${[
    ['steals', 'Grocery steals', '70%+ under ₹50', '70%+ under ₹50 (grocery steals)', 70, 'under50', 'bag'],
    ['high', 'Biggest discounts', '80%+ off', 'Biggest discounts · 80%+ off', 80, '', 'tag'],
    ['wide', 'Wider search', '50%+ · Any price', 'Wider search · 50%+ · Any price', 50, '', 'scan']
  ].map(([id, label, description, accessible, min, price, icon]) => `<button class="preset-tile" data-act="pscanpreset" data-id="${id}" aria-label="${accessible}"
    aria-pressed="${!pick.discounts.length && !pick.maxPrice && pick.minDisc === min && pick.prices.join() === price}">${ic(icon, 16)}<span><b>${label}</b><small>${description}</small></span></button>`).join('')}</div></div>` : ''}
 <div class="facet" role="group" aria-label="Discount bands"><span class="label">Discount</span><div class="chips">${chip('pdiscount', '', 'Any', !pick.discounts.length && !pick.minDisc)}${DISCOUNT_TIERS.map((lo, i) => chip('pdiscount', lo, DISCOUNT_TIERS[i + 1] ? `${lo}–${DISCOUNT_TIERS[i + 1] - 1}%` : `${lo}%+`, pick.discounts.includes(lo))).join('')}${pick.minDisc ? `<span class="count">Min ${pick.minDisc}%</span>` : ''}</div></div>
 <div class="facet" role="group" aria-label="Price bands"><span class="label">Price</span><div class="chips">${chip('pprice', '', 'Any price', !pick.prices.length && !pick.maxPrice)}${Object.entries(PRICE_BANDS).map(([id, [label]]) => chip('pprice', id, label, pick.prices.includes(id))).join('')}${pick.maxPrice ? `<span class="count">Up to ${$inr(pick.maxPrice)}</span>` : ''}</div></div>
 <label class="facet setup-wide sort-field"><span class="label">Sort</span><select data-in="psort">${Object.entries(SORTS).map(([id, [label]]) => `<option value="${id}"${id === pick.sort ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
 ${deep ? `<div class="facet setup-wide" role="group" aria-label="Categories"><span class="label">Categories</span><div class="chips">${BROWSE_GROUPS.map(g => chip('grp', g.id, g.name, pick.groups.includes(g.id))).join('')}</div>
 <div class="row"><button class="chip" data-act="all">Select all</button><button class="chip" data-act="none">Clear</button></div></div>` : ''}
 </div>`;
  }
  const autoLabel = () => { const n = autoWords().length; return `Run ${n} ${n === 1 ? 'search' : 'searches'}`; };
  function startScanButton(pick) {
    const auto = pick.mode === 'auto' && !pick.keyword;
    return `<button class="btn" data-act="pstart" ${(pick.mode === 'deep' && !pick.groups.length) || (auto && !autoWords().length) ? 'disabled' : ''}>${ic('scan')}<span id="pgo">${auto ? autoLabel() : 'Scan'}</span></button>`;
  }
  function pickerUI() {
    return `<div class="scrim" data-act="pclose" style="z-index:6"></div><div class="picker" role="dialog" aria-label="Choose what to scan">
 <div class="ph"><div><b>Choose your scan filters</b><small>${S.pick.keyword ? 'Search: ' + esc(S.pick.keyword) : esc(PLATFORM)}</small></div><button class="ib soft" data-act="pclose" title="Close">${ic('x')}</button></div>
 <div class="pb">${scanFields(S.pick)}</div>
 <div class="pf"><button class="btn ghost" data-act="pclose">Cancel</button>${startScanButton(S.pick)}</div></div>`;
  }
  function openPicker(mode, keyword = '') {
    if (OFFSITE) { toast('Open ' + PLATFORM + ' to fetch live deals.'); return; }
    if (typeof captureUI === 'function') { autoScroll(); return; }
    if (S.scanning) return;
    sideOpen = false; S.pick = scanDraft(mode, keyword, !keyword && !S.tried && !S.products.size); render();
  }
  // Telegram setup, opened from the header.
  function tgModal() {
    const t = store.tg, ready = tgReady();
    const status = ready ? (t.on ? 'Connected · alerts on' : 'Connected · alerts off') : 'Not set up yet · about 2 minutes';
    return `<div class="scrim" data-act="tgclose" style="z-index:6"></div><div class="picker" role="dialog" aria-label="Telegram alerts">
 <div class="ph"><div class="tgt"><span class="tgi">${ic('send', 20)}</span><div><b>Telegram alerts</b><small class="${ready && t.on ? 'ok' : ''}">${status}</small></div></div><button class="ib soft" data-act="tgclose" title="Close">${ic('x')}</button></div>
 <div class="pb">
  <ol class="tgs">
   <li><b>Create a bot</b><span>Open BotFather, send <code>/newbot</code>, follow the prompts and copy the token.</span><a class="tlink" href="https://t.me/BotFather" target="_blank" rel="noopener">${ic('ext', 14)}Open @BotFather</a></li>
   <li><b>Press Start in your new bot</b><span>So it is allowed to message you.</span></li>
   <li><b>Get your chat ID</b><span>Userinfobot replies with a number: that is your chat ID.</span><a class="tlink" href="https://t.me/userinfobot" target="_blank" rel="noopener">${ic('ext', 14)}Open @userinfobot</a></li>
   <li><b>Paste both here</b>
    <input class="fld" type="password" data-in="tgToken" placeholder="Bot token" value="${esc(tgToken)}" autocomplete="off">
    <input class="fld" data-in="tgChat" placeholder="Chat ID" value="${esc(t.chat)}" autocomplete="off" inputmode="numeric"></li>
  </ol>
  <div class="tgcard ${t.on ? 'on' : ''} stack">
   <label class="sw"><input type="checkbox" data-in="tgOn" ${t.on ? 'checked' : ''}> <b>Send deals to Telegram</b></label>
   <label class="row" style="margin-top:4px"><span>Alert from (%)</span><input class="fld" style="width:96px" type="number" min="20" max="90" value="${t.minDisc}" data-in="tgMin"></label>
   <label class="sw"><input type="checkbox" data-in="tgDrops" ${t.drops ? 'checked' : ''}> Any price drop</label>
   <label class="sw"><input type="checkbox" data-in="tgWatch" ${t.watch ? 'checked' : ''}> Saved items that get cheaper</label>
  </div>
  <p class="note" style="margin-top:12px">Alerts go out after each scan. Each deal is sent once, and again only if it gets cheaper. The token is not saved; re-enter it after reloading the page. If the test fails on this store, install the userscript.</p>
 </div>
 <div class="pf"><button class="btn ghost" data-act="tgtest">${ic('send', 16)}Send test</button><button class="btn" data-act="tgclose">Done</button></div></div>`;
  }
  function sidebar() {
    return `<aside id="workspace-tools" class="${sideOpen ? 'open' : ''}" role="dialog" aria-label="Tools and settings">
 <div class="row sidehead"><h3>Tools and settings</h3><button class="ib soft" data-act="side" aria-label="Close tools">${ic('x', 17)}</button></div>
 <div class="mob tools-shortcuts"><button class="chip" data-act="theme">${ic('moon', 14)}Theme</button><button class="chip" data-act="tgopen">${ic('send', 14)}Telegram ${store.tg.on && tgReady() ? 'on' : 'off'}</button><button class="chip" data-act="panel">${ic('bag', 14)}Shopping list</button></div>
 ${typeof captureUI === 'function' && !OFFSITE ? captureUI() : scanUI()}
 <div><h4>${ic('sliders', 15)}Custom deal filters</h4>
  <label class="row"><span>Min discount (%)</span><input class="fld" style="width:100px" type="number" min="0" max="100" value="${store.minDisc}" data-in="minDisc"></label>
  <label class="row" style="margin-top:8px"><span>Max price (₹)</span><input class="fld" style="width:100px" type="number" min="0" step="any" placeholder="Any" value="${store.maxPrice || ''}" data-in="maxPrice"></label>
  ${[...S.products.values()].some(p => p.inStock === false) ? `<label class="sw" style="margin-top:16px"><input type="checkbox" data-in="stockOnly" ${store.stockOnly ? 'checked' : ''}> In stock only</label>` : ''}
  <label class="sw" style="margin-top:16px"><input type="checkbox" data-in="favOnly" ${S.favOnly ? 'checked' : ''}> Saved only</label>
  <label class="sw" style="margin-top:10px"><input type="checkbox" data-in="newOnly" ${S.newOnly ? 'checked' : ''}> New or price dropped</label></div>
 <div><h4>${ic('download', 15)}Export</h4><div class="chips"><button class="chip" data-act="csv">${ic('download', 14)}CSV</button><button class="chip" data-act="json">${ic('download', 14)}JSON</button><button class="chip" data-act="selftest">${ic('check', 14)}Self-test</button><button class="chip" data-act="copyall">${ic('copy', 14)}Copy top 20</button><button class="chip" data-act="unhide">${ic('eyeoff', 14)}Unhide (${store.hidden.length})</button></div>
  <p class="note" style="margin-top:14px"><kbd>/</kbd> search &nbsp;<kbd>S</kbd> scan &nbsp;<kbd>Esc</kbd> close</p></div>
 <div><h4>${ic('info', 15)}Diagnostics</h4><button class="btn ghost" data-act="debugreport">${ic('copy', 14)}Copy debug report</button><p class="note">Includes your delivery pincode and Brand ID, if found. Review before sharing.</p></div>
</aside>`;
  }
  function spark(p) {
    const pts = (store.hist[p.id] || []).map(x => x[1]);
    if (pts[pts.length - 1] !== p.price) pts.push(p.price);
    if (pts.length < 2) return '';
    const lo = Math.min(...pts), hi = Math.max(...pts), w = 64, h = 18, n = pts.length - 1;
    const xy = pts.map((v, i) => [Math.round(i / n * w), hi === lo ? h / 2 : Math.round(2 + (hi - v) / (hi - lo) * (h - 4))]);
    const last = xy[xy.length - 1];
    return `<div class="hist"><svg width="${w + 4}" height="${h}" viewBox="-2 0 ${w + 4} ${h}"><polyline points="${xy.map(a => a.join(',')).join(' ')}" fill="none" stroke="var(--pr)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0]}" cy="${last[1]}" r="2.6" fill="var(--pr)"/></svg>Low ${$inr(lo)} · high ${$inr(hi)}</div>`;
  }
  function offsiteCard() {
    return `<div class="check"><h3>Open ${esc(PLATFORM)} to see live deals</h3><p class="note" style="font-size:14px">PriceDrop Hunter reads live prices inside your own ${esc(PLATFORM)} tab, so it can only fetch deals there.</p><p class="note" style="font-size:14px;margin-top:8px"><b>Userscript installed?</b> Hunter opens by itself on the store. <b>Using the bookmark?</b> After the store opens, tap your PriceDrop Hunter bookmark again on that page.</p><a class="btn" href="${STORE_URL}#pricedrop" target="_blank" rel="noopener" style="margin-top:16px;text-decoration:none">${ic('ext')}Open ${esc(PLATFORM)}</a></div>`;
  }
  function scanStatus() {
    const reasons = [...S.fetchErrors].map(([reason, count]) => esc(reason) + (count > 1 ? ` (×${count})` : ''));
    const result = S.products.size ? ['top', 'auto'].includes(S.scanMode) ? '; some sources could not be loaded.' : `; ${S.errors} ${S.errors === 1 ? 'category failed' : 'categories failed'}.` : '.';
    const empty = S.ctl?.gaveUp ? 'Auto search stopped because the first searches returned nothing. Check your Amazon Now delivery address, then try again.' : S.fetched ? 'No products could be verified as Amazon Now. Try Deep scan for products from Amazon Now category feeds.' : 'Amazon returned no products. Check your Amazon Now delivery address, or try the other scan mode.';
    return `<p class="note" style="background:var(--bg);border:1px solid var(--bd);border-radius:12px;padding:12px 14px;margin-bottom:14px">Last scan fetched <b>${S.fetched} product${S.fetched === 1 ? '' : 's'}</b>${result}${reasons.length ? `<br><b>Fetch problem${reasons.length === 1 ? '' : 's'}:</b><br>${reasons.join('<br>')}` : '<br>' + empty}</p>`;
  }
  function debugReport() {
    const { minDisc, discountBands, priceBand, maxPrice, groups, sort, stockOnly } = store;
    const { brand, requests, firstEmptyHtml, delivery } = S.ctl.debug || {};
    return JSON.stringify({ build: BUILD, delivery: { pincode: (delivery || deliveryInfo()).pincode }, brand, filters: { minDisc, discountBands,
      priceBand, maxPrice, groups, sort, stockOnly, tab: S.tab, categories: S.cat, brand: S.brand,
      unit: S.unitBase, preset: S.preset, savedOnly: S.favOnly, newOnly: S.newOnly },
      usingFallback: !!S.usingFallback, requests: requests || [], firstEmptyHtml: firstEmptyHtml || null }, null, 2);
  }
  function scanDetails() {
    if (!S.scanDetails?.length) return '';
    const pages = S.scanDetails.reduce((sum, source) => sum + source.pages, 0);
    const notNow = S.scanDetails.reduce((sum, source) => sum + source.notNow, 0);
    const rows = S.scanDetails.map(source => `<tr><td>${esc(source.name)}</td><td>${source.pages}</td><td>${source.parsed}</td><td>${source.kept}</td><td>${source.notNow}</td><td>${esc(source.stop || 'In progress / queued')}</td></tr>`).join('');
    return `<details class="scan-details"><summary>Scan details · ${pages} pages · ${S.fetched} parsed · ${S.usingFallback ? S.products.size + ' unverified shown' : S.products.size + ' kept'}${notNow ? ' · ' + notNow + ' not verified' : ''}</summary>
 <div class="scan-table"><table><thead><tr><th>Source</th><th>Pages</th><th>Parsed</th><th>Verified kept</th><th>Not verified</th><th>Stop reason</th></tr></thead><tbody>${rows}</tbody></table></div>
 <p class="note">Kept counts new unique products before filters. A deal listed by multiple sources is counted only once.</p></details>`;
  }
  function checklist() {
    const capture = typeof captureUI === 'function';
    const loc = typeof fkLocCheck === 'function' ? fkLocCheck() : (typeof P !== 'undefined' && P.locCheck ? P.locCheck() : null);
    const rows = [
      [true, 'You are on ' + PLATFORM, ''],
      [loc, 'Delivery location set', loc === false ? 'Set your delivery address on ' + PLATFORM + ', then reopen Hunter.' : 'Make sure your delivery address is set on ' + PLATFORM + '.'],
      [typeof GM_xmlhttpRequest === 'function' ? true : null, 'Userscript installed', 'Optional. Recommended for reliable Telegram alerts.'],
      [tgReady() ? true : null, 'Telegram connected', 'Optional. Open Telegram alerts from the header or Tools.']
    ];
    return `<div class="check setup"><div class="setup-intro"><span class="eyebrow">Amazon Now · Deal finder</span><h1>Find the biggest discounts</h1>
 ${S.tried ? scanStatus() + scanDetails() : '<p class="note">Set your budget and discount range before you scan.</p>'}</div>
 ${S.pick?.inline ? scanFields(S.pick) + `<div class="scan-actions">${startScanButton(S.pick)}</div>` : `<div class="scan-actions"><button class="btn" data-act="${capture ? 'deep' : 'top'}">${ic('scan')}${capture ? 'Auto-scroll page' : 'Top discounts'}</button>${capture ? '' : '<button class="btn ghost" data-act="auto">Auto search</button><button class="btn ghost" data-act="deep">Deep scan</button><button class="btn ghost" data-act="editfilters">Edit filters</button>'}</div>`}
 <details class="scan-help"><summary>Delivery setup &amp; help</summary>${rows.map(([ok, t, hint]) => `<div class="ck ${ok ? 'ok' : ok === false ? 'no' : 'q'}"><span>${ic(ok ? 'check' : ok === false ? 'x' : 'info', 15)}</span><div><b>${t}</b>${!ok && hint ? `<p>${hint}</p>` : ''}</div></div>`).join('')}</details></div>`;
  }
  function card(p, fav, qtyMap) {
    const inList = qtyMap[p.id];
    const status = p.lowEver ? `<span class="tg low">${ic('star', 11)}Lowest ever</span>` : p.was ? `<span class="tg">${ic('arrowdown', 11)}Price drop</span>` : p.isNew ? '<span class="tg">New</span>' : '';
    return `<article class="card ${p.inStock ? '' : 'oos'}">
 <div class="im">${p.img ? `<img src="${esc(p.img)}" alt="" loading="lazy">` : ic('bag', 26)}
  <span class="dc">${p.disc}% <small>OFF</small></span>
  <button class="fv ${fav ? 'on' : ''}" data-act="fav" data-id="${esc(p.id)}" aria-label="Save deal" aria-pressed="${fav}" title="${fav ? 'Saved' : 'Save'}">${ic('heart', 16)}</button></div>
 <div class="inf"><div class="brandline"><span class="store-tag ${p.unverified ? 'unverified' : ''}">${p.unverified ? 'Unverified' : 'Amazon Now'}</span>${status}</div>
  ${p.brand ? `<span class="brand">${esc(p.brand)}</span>` : ''}
  <a class="ti" ${p.url ? `href="${esc(p.url)}" target="_blank" rel="noopener"` : ''}>${esc(p.title)}</a>
  <div class="ct">${esc(p.cat)}</div>
  <div class="pr"><b>${$inr(p.price)}</b><s>${$inr(p.mrp)}</s></div>
  <div class="sv">Save ${$inr(p.save)}${p.inStock ? '' : ' · <i>Out of stock</i>'}</div>
  ${p.unit ? `<div class="up">${unitLabel(p)}</div>` : ''}
  ${spark(p)}
  <div class="acts"><button class="add ${inList ? 'in' : ''}" data-act="add" data-id="${esc(p.id)}">${inList ? ic('check', 16) + 'In list · ' + inList : ic('plus', 16) + 'Add to list'}</button><button class="hide" data-act="hide" data-id="${esc(p.id)}" aria-label="Hide deal" title="Hide">${ic('eyeoff', 16)}</button></div></div></article>`;
  }
  function bestView(list) {
    if (!list.length) return '';
    return `<section class="sec"><div class="sh"><h3>Best deals right now</h3><span>${SORTS[effectiveSort()][0]}</span></div>${dealGrid(list, 'grid')}</section>`;
  }
  function dealGrid(list, view) {
    const fav = new Set(store.favs);
    return `<div class="grid ${view}">${list.slice(0, S.shown).map(p => card(p, fav.has(p.id), store.list)).join('')}</div>
 ${list.length > S.shown ? `<div style="text-align:center;margin-top:18px"><button class="btn ghost" data-act="more">Show more (${list.length - S.shown} left)</button></div>` : ''}`;
  }
  function refinementUI() {
    const products = [...S.products.values()];
    const categories = [...new Set(products.flatMap(categoriesOf).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const brands = brandOptions(products, S.brandQuery, S.brand);
    const units = new Set(products.map(p => p.unit?.base));
    const cats = selected(S.cat), prices = selected(store.priceBand), discounts = selected(store.discountBands);
    for (const c of cats) if (!categories.includes(c)) categories.push(c);
    if (S.unitBase) units.add(S.unitBase);
    const menu = (id, label, count, items) => `<details class="facetmenu" id="${id}" name="deal-facets"><summary class="chip ${count ? 'on' : ''}" data-menu="${id}">${label}${count ? ' · ' + count : ''}</summary><div class="options chips" role="group" aria-label="${label}">${items}</div></details>`;
    const option = (value, label, selected) => `<option value="${esc(value)}"${selected ? ' selected' : ''}>${esc(label)}</option>`;
    return `<section id="deal-filters" class="refine${S.filtersOpen ? ' expanded' : ''}" aria-label="Deal filters">
 <div class="refinerow">
  <div class="facet" role="group" aria-label="Discount bands"><span class="label">Discount</span><div class="chips">${chip('discount', '', 'Any', !discounts.length && !store.minDisc)}${DISCOUNT_TIERS.map((lo, i) => chip('discount', lo, DISCOUNT_TIERS[i + 1] ? `${lo}–${DISCOUNT_TIERS[i + 1] - 1}%` : `${lo}%+`, discounts.includes(lo))).join('')}${store.minDisc ? `<span class="count">Min ${store.minDisc}%</span>` : ''}</div></div>
  ${categories.length > 1 ? menu('categories', 'Category', cats.length, chip('category', '', 'All categories', !cats.length) + categories.map(c => chip('category', c, c, cats.includes(c))).join('')) : ''}
  ${menu('priceoptions', 'Price', prices.length || Number(!!store.maxPrice), chip('priceband', '', 'Any price', !prices.length && !store.maxPrice) + Object.entries(PRICE_BANDS).map(([id, [label]]) => chip('priceband', id, label, prices.includes(id))).join('') + (store.maxPrice ? `<span class="count">Up to ${$inr(store.maxPrice)}</span>` : ''))}
  ${brands.length || S.brandQuery ? `<div class="facet"><label class="label" for="brand-search">Brand</label><input id="brand-search" type="search" data-in="brandQuery" value="${esc(S.brandQuery || '')}" placeholder="Find a brand"><select data-in="brand" aria-label="Filter by brand">${option('', 'All brands', !S.brand)}${brands.map(({ key, label, count }) => option(key, label + ' (' + count + ')', S.brand === key)).join('')}</select></div>` : ''}
  ${Object.keys(UNIT_LABELS).some(unit => units.has(unit)) ? `<label class="facet"><span class="label">Compare</span><select data-in="unitBase">${option('', 'Any unit', !S.unitBase)}${Object.entries(UNIT_LABELS).filter(([unit]) => units.has(unit)).map(([unit, label]) => option(unit, label, S.unitBase === unit)).join('')}</select></label>` : ''}
  <label class="facet desktop-sort"><span class="label">Sort</span>${resultSort()}</label>
  ${S.tab !== 'best' ? `<div class="facet" role="group" aria-label="Card layout">${chip('view', 'grid', 'Grid', store.view === 'grid')}${chip('view', 'list', 'List', store.view === 'list')}</div>` : ''}
  ${menu('signals', 'Deal signals', Number(!!S.preset), Object.entries(PRESETS).map(([id, [label]]) => chip('preset', id, label, S.preset === id)).join(''))}
  ${S.scanning ? '' : '<button class="btn ghost" data-act="editfilters">Edit filters</button>'}
  <button class="reset" data-act="resetfilters">Reset filters</button>
 </div></section>`;
  }
  function resultSort() {
    const sort = effectiveSort();
    return `<select data-in="sort" aria-label="Sort deals">${Object.entries(SORTS).map(([id, [label]]) => `<option value="${id}"${sort === id ? ' selected' : ''}>${label}</option>`).join('')}</select>`;
  }
  function mainView() {
    if (OFFSITE) return `<main id="main">${offsiteCard()}</main>`;
    if (!S.tried && !S.products.size && !S.scanning) return `<main id="main">${checklist()}</main>`;
    const list = filtered();
    const tabs = [['best', 'Best deals'], ['all', 'All deals'], ['saved', 'Saved' + (store.favs.length ? ' · ' + store.favs.length : '')]];
    const head = `<div class="pagehead"><div><span class="eyebrow">Amazon Now</span><h1>${S.searchTerm ? 'Deals for “' + esc(S.searchTerm) + '”' : 'Deal finder'}</h1></div><span class="count">${list.length} of ${S.products.size} deals${list.length < S.products.size ? ' shown by filters' : ''}</span></div>
 <div class="tabs" role="group" aria-label="Deal view">${tabs.map(([k, l]) => `<button class="${S.tab === k ? 'on' : ''}" aria-pressed="${S.tab === k}" data-act="tab" data-id="${k}">${l}</button>`).join('')}${S.scanning ? `<span class="live">${ic('scan', 14)}${S.scanMode === 'top' ? 'Fetching top discounts…' : `Scanning ${S.done}/${S.total}`}</span>` : ''}</div>`;
    let body;
    if (S.tab === 'best') {
      body = bestView(list) || `<div class="empty"><span class="ei">${ic(S.scanning ? 'scan' : 'tag', 26)}</span><b>${S.scanning ? 'Finding the best deals…' : 'No matching deals'}</b>${S.scanning ? 'Deals appear here as Amazon returns them.' : 'Try another discount or price band, or reset your filters.'}</div>
       ${S.scanning ? `<div class="grid loading-grid" aria-hidden="true">${'<div class="skeleton"><span></span><i></i><i></i></div>'.repeat(4)}</div>` : ''}`;
    } else {
      const fav = new Set(store.favs);
      const noSaves = S.tab === 'saved' && !fav.size;
      body = list.length ? dealGrid(list, store.view)
        : `<div class="empty"><span class="ei">${ic(noSaves ? 'heart' : 'tag', 26)}</span><b>${noSaves ? 'Nothing saved yet' : 'No matching deals'}</b>${noSaves ? 'Tap the heart on any deal to keep an eye on it.' : 'Try another price band or reset your filters.'}</div>`;
    }
    return `<main id="main"><div class="workspace">${head}${refinementUI()}${S.usingFallback ? '<p class="scope-note" role="status">Showing unverified deals from Amazon Now search URLs. Check Amazon Now availability before buying, or try Deep scan.</p>' : ''}${!S.scanning && (!S.products.size || S.fetchErrors.size) ? scanStatus() : ''}${scanDetails()}${body}</div></main>`;
  }
  function drawer() {
    const items = Object.entries(store.list).map(([id, q]) => [listProduct(id), q]).filter(x => x[0]);
    const tot = items.reduce((s, [p, q]) => s + p.price * q, 0), mrp = items.reduce((s, [p, q]) => s + p.mrp * q, 0);
    return `<div class="drawer ${S.panel ? 'open' : ''}"><header><b>${ic('bag', 20)}Shopping list</b><button class="hb" data-act="clearlist">Clear</button><button class="ib" data-act="closepanel" title="Close">${ic('x')}</button></header>
 <div class="dl">${items.length ? items.map(([p, q]) => `<div class="li"><img src="${esc(p.img)}" alt=""><div><a class="ti">${esc(p.title)}</a>${p.unverified ? '<span class="tg">Unverified</span>' : ''}<b>${$inr(p.price * q)}</b><s>${$inr(p.mrp * q)}</s></div><div class="qty"><button data-act="dec" data-id="${esc(p.id)}">−</button>${q}<button data-act="inc" data-id="${esc(p.id)}">+</button></div></div>`).join('') : `<div class="empty"><span class="ei">${ic('bag', 26)}</span><b>Your list is empty</b>Tap “Add to list” on any deal.</div>`}</div>
 <div class="df"><div class="row"><span class="note">Total</span><span class="tot">${$inr(tot)}</span></div><div class="row"><span class="note">You save</span><b style="color:var(--ok);font-size:16px">${$inr(mrp - tot)}</b></div>
 <div class="row" style="gap:10px;margin-top:4px"><button class="btn ghost" style="flex:1" data-act="copylist">${ic('copy', 16)}Copy list</button><button class="btn" style="flex:1" data-act="openlinks">${ic('ext', 16)}Open all</button></div></div></div>`;
  }
  function isDarkTheme() { return store.themeChoice === 'dark'; }
  function render() {
    const dark = isDarkTheme();
    const keepScroll = (root.getElementById('main') || {}).scrollTop || 0;
    const sideScroll = (root.querySelector('aside') || {}).scrollTop || 0;
    const pickScroll = (root.querySelector('.picker .pb') || {}).scrollTop, openMenu = root.querySelector('.facetmenu[open]');
    const openDetails = !!root.querySelector('.scan-details[open]');
    const menuScroll = openMenu?.querySelector('.options').scrollTop;
    const active = root.activeElement, focused = active?.dataset;
    const brandCaret = focused?.in === 'brandQuery' ? [active.selectionStart, active.selectionEnd] : null;
    const count = Object.values(store.list).reduce((a, b) => a + b, 0);
    const pincode = OFFSITE ? '' : syncDeliveryLocation();
    const deliveryLabel = OFFSITE ? '' : deliveryInfo().label;
    const where = pincode ? 'Delivering to ' + (deliveryLabel.includes(pincode) ? deliveryLabel : pincode)
      : deliveryLabel ? 'Delivering to ' + deliveryLabel : locationLoading ? 'Detecting location…' : 'Set location';
    const pages = S.scanDetails?.reduce((sum, source) => sum + source.pages, 0) || 0;
    const capture = typeof captureUI === 'function' && !OFFSITE;
    app.className = 'app' + (dark ? ' dark' : '');
    app.innerHTML = `<header class="masthead">
 <div class="logo"><span class="mk">${ic('arrowdown', 20)}</span><div><b>Amazon Now Deals</b><span class="build-badge">v${BUILD.version}</span></div></div>
 <form class="search">${ic('search', 17)}<input data-in="q" aria-label="Search deals" placeholder="Filter results or search Amazon Now" value="${esc(S.q)}">${!OFFSITE && !S.scanning ? `<button type="submit" aria-label="Search Amazon Now by keyword" title="Search Amazon Now by keyword">${ic('ext', 15)}</button>` : ''}</form><span class="sp"></span>
 <button class="hb" data-act="side" aria-label="Tools and settings" aria-controls="workspace-tools" aria-expanded="${sideOpen}">${ic('sliders', 16)}<span class="lb">Tools</span></button>
 ${capture || OFFSITE ? '' : S.scanning ? `<button class="sb stop" data-act="stop" aria-label="Stop scan">${ic('stop', 16)}<span class="lb">Stop</span></button>` : `<button class="sb" data-act="top" aria-label="Fetch top discounts">${ic('scan', 16)}<span class="lb">Top discounts</span></button>`}
 <button class="hb tgb head-secondary" data-act="tgopen" aria-label="Telegram alerts" title="Telegram alerts">${ic('send', 16)}<span class="lb">Telegram</span><span class="dot ${store.tg.on && tgReady() ? 'on' : ''}"></span></button>
 <button class="ib head-secondary" data-act="theme" title="${dark ? 'Light' : 'Dark'} mode">${ic(dark ? 'sun' : 'moon')}</button>
 <button class="hb head-secondary" data-act="panel" aria-label="Shopping list" title="Shopping list">${ic('bag')}<span class="lb">List</span>${count ? `<span class="n">${count}</span>` : ''}</button>
 <button class="ib" data-act="close" title="Close (Esc)">${ic('x')}</button></header>
 ${updateVersion ? `<div class="update-banner"><span role="status">Update available v${esc(updateVersion)}</span><button class="btn ghost" data-act="update">Reload</button></div>` : ''}
 ${!OFFSITE ? `<div class="delivery-line"><button class="location-chip" data-act="delivery">${ic('bag', 15)}<span class="location-text">${esc(where)}</span>${ic('ext', 12)}</button>
   ${locationHint ? '<span class="location-hint">Set your 6-digit pincode in <a href="https://www.amazon.in/a/addresses">Amazon addresses</a>, then reopen Amazon Now and scan again.</span>'
    : S.locationChanged ? '<span class="location-hint" role="status">Location changed. Scan again for this area.</span>' : ''}</div>` : ''}
 ${S.scanning || S.finishedAt ? `<div class="scan-progress" role="status">${S.scanning
   ? `<progress aria-label="Scan sources complete" max="${S.total}" value="${S.done}"></progress><span>${pages} pages · ${S.fetched} items · ${S.done}/${S.total} sources</span>`
   : `<span>${S.ctl.stop ? 'Stopped' : S.ctl.limited ? 'Rate limited' : S.errors ? 'Done with errors' : 'Done'} in ${Math.round((S.finishedAt - S.startedAt) / 1000)}s · ${S.products.size} deals · ${pages} pages</span>`}</div>` : ''}
 <div class="body">${sideOpen ? '<div class="scrim side" data-act="side"></div>' : ''}${sidebar()}${mainView()}</div>
 ${!OFFSITE && !capture && (S.tried || S.scanning || S.products.size) ? `<nav class="mobile-actions" aria-label="Deal controls">
   <button class="btn" data-act="${S.scanning ? 'stop' : 'top'}">${ic(S.scanning ? 'stop' : 'scan', 16)}${S.scanning ? 'Stop' : 'Scan'}</button>
   <button class="btn ghost" data-act="refine" aria-controls="deal-filters" aria-expanded="${!!S.filtersOpen}">${ic('sliders', 16)}Filters</button>
   <label class="mobile-sort"><span>Sort</span>${resultSort()}</label>
 </nav>` : ''}
 ${S.panel ? '<div class="scrim" data-act="closepanel"></div>' : ''}${drawer()}${S.pick && !S.pick.inline ? pickerUI() : ''}${S.tgm ? tgModal() : ''}<div class="toast" id="toast"></div>`;
    const m = root.getElementById('main'); if (m) m.scrollTop = keepScroll;
    const a = root.querySelector('aside'); if (a) a.scrollTop = sideScroll;
    if (pickScroll !== undefined) { // an open dialog keeps its place and does not fade in again
      const pb = root.querySelector('.picker .pb'); if (pb) pb.scrollTop = pickScroll;
      root.querySelectorAll('.picker,.scrim').forEach(el => { el.style.animation = 'none'; });
    }
    const menu = openMenu && root.getElementById(openMenu.id);
    if (menu) { menu.open = true; menu.querySelector('.options').scrollTop = menuScroll; }
    if (openDetails) {
      const details = root.querySelector('.scan-details');
      if (details) details.open = true;
    }
    if (focused?.in === 'q') { const i = root.querySelector('[data-in=q]'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
    else if (focused) {
      const controls = root.querySelectorAll('.refine [data-act],.refine [data-in],.refine [data-menu],.tabs [data-act],aside [data-in],.scan-fields [data-act],.scan-fields [data-in],.mobile-actions [data-act],.mobile-actions [data-in]');
      const next = [...controls].find(({ dataset, offsetWidth }) => offsetWidth && (focused.in ? dataset.in === focused.in : focused.menu ? dataset.menu === focused.menu : focused.act && dataset.act === focused.act && dataset.id === focused.id));
      if (next) {
        next.focus({ preventScroll: true });
        if (brandCaret) next.setSelectionRange(...brandCaret);
      }
    }
  }
  let rq = 0;
  const scheduleRender = () => {
    if (rq) return;
    const wait = S.lastScanRender === undefined ? 0 : Math.max(0, SCAN_RENDER_MS - (performance.now() - S.lastScanRender));
    rq = setTimeout(() => { rq = 0; S.lastScanRender = performance.now(); render(); }, wait);
  };
  let tt;
  function toast(msg) {
    const t = root.getElementById('toast'); if (!t) return;
    t.textContent = msg; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 3600);
  }
  async function copy(text, msg) {
    try { await navigator.clipboard.writeText(text); toast(msg || 'Copied'); }
    catch (e) { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast(msg || 'Copied'); }
  }
  function listProduct(id) {
    const live = S.products.get(id), cached = store._cache?.[id];
    return live?.unverified && cached && !cached.unverified ? cached : live || cached;
  }
  function listText() {
    const lines = Object.entries(store.list).map(([id, q]) => { const p = listProduct(id); return p ? `- ${p.title}${p.unverified ? ' (unverified)' : ''} x${q}: ${$inr(p.price * q)}${p.url ? '\n  ' + p.url : ''}` : null; }).filter(Boolean);
    return lines.join('\n');
  }
  // Add products from any source (scan, passive capture) with price-history flags.
  function ingest(items) {
    let fresh = 0;
    for (const p of items) {
      if (!allowed(p)) continue;
      const existing = S.products.get(p.id);
      if (existing) {
        const categories = categoryPathsOf(existing);
        if (!categories.includes(p.cat)) existing.categories = [...categories, p.cat];
        continue;
      }
      const prev = store.prices[p.id];
      p.isNew = prev == null; p.was = prev != null && prev > p.price ? prev : 0;
      p.unit = unitOf(p.title);
      const hs = store.hist[p.id];
      if (hs && hs.length) {
        const ps = hs.map(x => x[1]), lo = Math.min(...ps), hi = Math.max(...ps);
        p.low = Math.min(lo, p.price); p.lowEver = p.price < lo || (p.price === lo && hi > lo);
      }
      S.products.set(p.id, p); fresh++;
    }
    return fresh;
  }

  // ───────────────────────── Telegram alerts ─────────────────────────
  store.tg = Object.assign({ on: false, chat: '', minDisc: 60, drops: true, watch: true }, store.tg || {});
  if (Object.hasOwn(store.tg, 'token')) { delete store.tg.token; save(); }
  store.sent = store.sent || {};
  const tgReady = () => !!(tgToken && store.tg.chat);
  async function tgSend(text) {
    const url = 'https://api.telegram.org/bot' + tgToken + '/sendMessage';
    // Form encoding keeps this a simple request: a JSON body triggers a CORS preflight that Telegram does not answer.
    const data = new URLSearchParams({ chat_id: store.tg.chat, text, parse_mode: 'HTML', disable_web_page_preview: 'true' }).toString();
    // Userscript: GM_xmlhttpRequest is not limited by the shop's Content-Security-Policy.
    if (typeof GM_xmlhttpRequest === 'function') {
      return new Promise((res, rej) => GM_xmlhttpRequest({
        method: 'POST', url, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, data,
        onload: r => { let j = {}; try { j = JSON.parse(r.responseText); } catch (e) { /* ignore */ } if (r.status === 200) res(); else rej(new Error(j.description || 'HTTP ' + r.status)); },
        onerror: () => rej(new Error('network error'))
      }));
    }
    let r;
    try { r = await W.fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: data }); }
    catch (e) { throw new Error('this site blocks direct requests to Telegram. Use the userscript version for alerts.'); }
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.description || 'HTTP ' + r.status); }
  }
  const tgLine = p => `<b>${p.disc}% off</b> · ${esc(p.title.slice(0, 90))}\n${$inr(p.price)} <s>${$inr(p.mrp)}</s>${p.was ? ' · was ' + $inr(p.was) : ''}${p.url ? `\n<a href="${esc(p.url)}">Open on ${esc(PLATFORM)}</a>` : ''}`;
  async function notify() {
    if (OFFSITE || !store.tg.on || !tgReady()) return;
    const fav = new Set(store.favs), out = [];
    S.products.forEach(p => {
      if (!p.inStock) return;
      const hit = p.disc >= store.tg.minDisc || (store.tg.drops && p.was) || (store.tg.watch && fav.has(p.id) && (p.was || store.favAt[p.id] > p.price));
      const last = store.sent[p.id];
      if (hit && (last == null || p.price < last)) out.push(p);
    });
    if (!out.length) return;
    out.sort(SORTS.score[1]);
    const top = out.slice(0, 12);
    const head = `<b>PriceDrop Hunter · ${esc(PLATFORM)}</b>\n${out.length} new deal${out.length > 1 ? 's' : ''}${out.length > top.length ? ', best ' + top.length + ' below' : ''}`;
    try {
      await tgSend(head + '\n\n' + top.map(tgLine).join('\n\n'));
      top.forEach(p => { store.sent[p.id] = p.price; });
      const ks = Object.keys(store.sent); if (ks.length > 4000) ks.slice(0, ks.length - 4000).forEach(k => delete store.sent[k]);
      save(); toast(`Sent ${top.length} deal${top.length > 1 ? 's' : ''} to Telegram`);
    } catch (e) { toast('Telegram: ' + e.message); }
  }
  const notifySoon = debounce(() => notify(), 4000);
  async function tgTest() {
    if (!tgReady()) { S.tgm = true; render(); toast('Paste your bot token and chat ID first'); return; }
    try { await tgSend(`<b>PriceDrop Hunter</b> is connected for ${esc(PLATFORM)}.\nDeals from ${store.tg.minDisc}% off will arrive here.`); toast('Test message sent. Check Telegram.'); }
    catch (e) { toast('Telegram: ' + e.message); }
  }
  // ───────────────────────── Events ─────────────────────────
  const reFilter = debounce(() => { S.shown = CARD_BATCH; render(); }, 150);
  root.addEventListener('input', e => {
    const k = e.target.dataset && e.target.dataset.in; if (!k) return;
    if (k === 'autoWords') { store.autoWords = e.target.value; save(); const b = root.getElementById('pgo'); if (b) { b.textContent = autoLabel(); b.parentNode.disabled = !autoWords().length; } return; }
    if (k === 'q') { S.q = e.target.value; reFilter(); return; }
    if (k === 'brandQuery') { S.brandQuery = e.target.value; reFilter(); return; }
    if (P.locInput(k, e.target.value)) return;
    if (k === 'tgToken') { tgToken = e.target.value.trim(); return; }
    if (k === 'tgChat') { store.tg.chat = e.target.value.trim(); save(); return; }
    if (k === 'maxPrice') {
      if (e.target.validity?.valid === false) return;
      store[k] = +e.target.value;
      if (k === 'maxPrice') store.priceBand = '';
      save();
    }
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && e.target.dataset?.in === 'autoWords') { e.preventDefault(); root.querySelector('[data-act=pstart]')?.click(); }
  });
  root.addEventListener('change', e => {
    const k = e.target.dataset && e.target.dataset.in; if (!k || k === 'autoWords') return;
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'psort' && S.pick) { S.pick.sort = v; return; }
    if (k === 'tgMin') {
      if (!v || !e.target.validity.valid) { e.target.value = store.tg.minDisc; return; }
      store.tg.minDisc = +v; save(); return;
    }
    if (k === 'tgOn' || k === 'tgDrops' || k === 'tgWatch') {
      store.tg[{ tgOn: 'on', tgDrops: 'drops', tgWatch: 'watch' }[k]] = v; save(); render();
      if (k === 'tgOn' && v && !tgReady()) toast('Add your bot token and chat ID too');
      return;
    }
    if (k === 'minDisc') {
      if (!e.target.validity.valid) { e.target.value = store.minDisc; return; }
      store.minDisc = +v; store.discountBands = []; save();
    }
    if (k === 'minDisc' || k === 'maxPrice') { S.shown = CARD_BATCH; render(); return; }
    if (k === 'stockOnly') { store.stockOnly = v; save(); }
    else if (k === 'sort') { store.sort = v; save(); }
    else if (k === 'favOnly') S.favOnly = v; else if (k === 'newOnly') S.newOnly = v;
    else if (k === 'brand' || k === 'unitBase') S[k] = v;
    else return;
    S.shown = CARD_BATCH; render();
  });
  root.addEventListener('submit', e => {
    if (!e.target.matches('.search')) return;
    e.preventDefault();
    const keyword = S.q.trim();
    if (keyword) openPicker('top', keyword);
  });
  root.addEventListener('click', e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const a = el.dataset.act, id = el.dataset.id;
    store._cache = store._cache || {};
    switch (a) {
      case 'close': api.hide(); break;
      case 'update': void reloadBuild(); break;
      case 'delivery': {
        const button = nativeLocationButton();
        if (button) { locationRequested = true; api.hide(); button.click(); watchLocationChange(); }
        else { locationHint = !locationHint; render(); root.querySelector('[data-act=delivery]')?.focus(); }
        break;
      }
      case 'theme': store.themeChoice = isDarkTheme() ? 'light' : 'dark'; save(); render(); break;
      case 'side':
        sideOpen = !sideOpen; render();
        root.querySelector(sideOpen ? 'aside [data-act=side]' : 'header [data-act=side]')?.focus();
        break;
      case 'panel': sideOpen = false; S.panel = !S.panel; render(); break;
      case 'refine':
        S.filtersOpen = !S.filtersOpen; render();
        if (S.filtersOpen) {
          const panel = root.getElementById('deal-filters');
          panel?.querySelector('button')?.focus({ preventScroll: true });
          panel?.scrollIntoView({ block: 'start' });
        } else root.querySelector('[data-act=refine]')?.focus({ preventScroll: true });
        break;
      case 'closepanel': S.panel = false; render(); break;
      case 'grp': S.pick.groups = toggle(S.pick.groups, id); render(); break;
      case 'all': S.pick.groups = BROWSE_GROUPS.map(g => g.id); render(); break;
      case 'none': S.pick.groups = []; render(); break;
      case 'pmode': S.pick.mode = id; render(); break;
      case 'pscanpreset': applyScanPreset(S.pick, id); render(); break;
      case 'pdiscount': S.pick.discounts = toggle(S.pick.discounts, id === '' ? '' : +id); S.pick.minDisc = 0; render(); break;
      case 'pprice': S.pick.prices = toggle(S.pick.prices, id); S.pick.maxPrice = 0; render(); break;
      case 'top': case 'auto': case 'deep': openPicker(a); break;
      case 'alist': store.autoLists = store.autoLists.includes(id) ? store.autoLists.filter(x => x !== id) : store.autoLists.concat(id); save(); render(); break;
      case 'alistall': store.autoLists = AUTO_LISTS.map(l => l[0]); save(); render(); break;
      case 'alistnone': store.autoLists = []; save(); render(); break;
      case 'editfilters': openPicker(S.scanMode || 'top', S.searchTerm); break;
      case 'pstart': {
        const pick = S.pick;
        if (!pick || S.scanning || (pick.mode === 'deep' && !pick.groups.length) || (pick.mode === 'auto' && !pick.keyword && !autoWords().length)) break;
        if (pick.mode === 'deep') store.groups = pick.groups;
        Object.assign(store, { minDisc: pick.minDisc, discountBands: pick.discounts,
          maxPrice: pick.maxPrice, priceBand: pick.prices, sort: pick.sort, scanConfigured: true });
        S.pick = false; save(); scan(pick.keyword && pick.mode === 'auto' ? 'top' : pick.mode, pick.keyword); break;
      }
      case 'pclose': S.pick = false; render(); break;
      case 'stop': stopScan(); toast('Stopping…'); break;
      case 'debugreport': copy(debugReport(), 'Debug report copied'); break;
      case 'autoscroll': if (typeof autoScroll === 'function') autoScroll(); break;
      case 'tgtest': tgTest(); break;
      case 'bell': case 'tgopen': sideOpen = false; S.pick = false; S.tgm = true; render(); break;
      case 'tgclose': S.tgm = false; render(); break;
      case 'view': store.view = id; save(); render(); break;
      case 'more': S.shown += CARD_BATCH; render(); break;
      case 'fav':
        if (store.favs.includes(id)) { store.favs = store.favs.filter(x => x !== id); delete store.favAt[id]; }
        else { store.favs = store.favs.concat(id); const p = S.products.get(id); if (p) store.favAt[id] = p.price; }
        save(); render(); break;
      case 'preset': S.preset = S.preset === id ? '' : id; S.shown = CARD_BATCH; render(); break;
      case 'category': S.cat = toggle(S.cat, id); S.shown = CARD_BATCH; render(); break;
      case 'discount': store.discountBands = toggle(store.discountBands, id === '' ? '' : +id); store.minDisc = 0; S.shown = CARD_BATCH; save(); render(); break;
      case 'priceband': store.priceBand = toggle(store.priceBand, id); store.maxPrice = 0; S.shown = CARD_BATCH; save(); render(); break;
      case 'resetfilters':
        S.q = S.cat = S.brand = S.brandQuery = S.unitBase = S.preset = '';
        store.priceBand = '';
        store.discountBands = [];
        S.favOnly = S.newOnly = false; S.shown = CARD_BATCH;
        store.minDisc = store.maxPrice = 0; store.stockOnly = defaults.stockOnly; save(); render();
        break;
      case 'tab': S.tab = id; S.shown = CARD_BATCH; render(); { const m = root.getElementById('main'); if (m) m.scrollTop = 0; } break;
      case 'hide': store.hidden.push(id); save(); render(); toast('Hidden — undo via Tools › Unhide'); break;
      case 'unhide': store.hidden = []; save(); render(); break;
      case 'add': store.list[id] = (store.list[id] || 0) + 1; { const p = listProduct(id); if (p) store._cache[id] = p; } save(); render(); break;
      case 'inc': store.list[id]++; save(); render(); break;
      case 'dec': if (--store.list[id] <= 0) delete store.list[id]; save(); render(); break;
      case 'clearlist': store.list = {}; save(); render(); break;
      case 'copylist': copy(listText() || 'Empty list', 'List copied'); break;
      case 'openlinks': {
        const ids = Object.keys(store.list);
        const live = [], cached = [];
        for (const id of ids) (S.products.has(id) ? live : cached).push(id);
        [...live, ...cached].map(listProduct).filter(p => p && p.url).forEach(p => window.open(p.url, '_blank', 'noopener'));
        break;
      }
      case 'copyall': copy(filtered().slice(0, 20).map(p => `${p.disc}% off · ${p.title} · ${$inr(p.price)} (MRP ${$inr(p.mrp)})${p.url ? '\n' + p.url : ''}`).join('\n'), 'Top 20 deals copied'); break;
      case 'csv': {
        const a2 = document.createElement('a'); a2.href = URL.createObjectURL(new Blob([toCSV(filtered())], { type: 'text/csv' })); a2.download = 'amazon-now-deals.csv'; a2.click(); toast('CSV downloaded'); break;
      }
      case 'json': {
        const a2 = document.createElement('a'); a2.href = URL.createObjectURL(new Blob([JSON.stringify(filtered(), null, 2)], { type: 'application/json' })); a2.download = 'amazon-now-deals.json'; a2.click(); toast('JSON downloaded'); break;
      }
      case 'selftest': {
        const r = selfTest();
        toast(r.ok ? `Self-test passed · ${r.checks.length}/${r.checks.length} checks (parser, /s fallback, error messages, paging)` : 'Self-test FAILED: ' + r.checks.filter(c => !c.pass).map(c => c.name).join('; '));
        break;
      }
    }
  });
  const lifecycle = new AbortController();
  const stopScan = () => { S.ctl.stop = true; S.ctl.controller?.abort(); };
  document.addEventListener('keydown', e => {
    if (host.style.display === 'none') return;
    const typing = root.activeElement && /INPUT|SELECT/.test(root.activeElement.tagName);
    if (e.key === 'Escape' && sideOpen) { sideOpen = false; render(); root.querySelector('header [data-act=side]')?.focus(); }
    else if (e.key === 'Escape' && (S.pick || S.tgm)) { S.pick = false; S.tgm = false; render(); }
    else if (e.key === 'Escape') {
      if (S.panel) { S.panel = false; render(); }
      else if (typing) root.activeElement.blur();
      else api.hide();
    }
    else if (!typing && !e.metaKey && !e.ctrlKey) {
      if (e.key === '/') { e.preventDefault(); const i = root.querySelector('[data-in=q]'); i && i.focus(); }
      else if (e.key.toLowerCase() === 's' && !S.pick && !S.tgm) S.scanning ? stopScan() : openPicker('top');
    }
    if (!typing || e.key === 'Escape') e.stopPropagation();
  }, { capture: true, signal: lifecycle.signal });

  // ───────────────────────── Public API ─────────────────────────
  let prevOverflow = '';
  // Floating button left on the store page while the panel is closed (drag it up or down).
  const accent = (CSS.match(/--ac:(#[0-9a-f]{3,8})/i) || [])[1] || '#06734a';
  const fab = document.createElement('div');
  fab.style.cssText = 'all:initial;position:fixed;z-index:2147483646;right:14px;display:none';
  const fabRoot = fab.attachShadow({ mode: 'open' });
  fabRoot.innerHTML = `<style>
.f{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:center;gap:9px;padding:7px 15px 7px 7px;border-radius:999px;background:${accent};color:#fff;font:800 15px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.28),0 0 0 2px rgba(255,255,255,.9);user-select:none;-webkit-user-select:none;touch-action:none;transition:transform .15s}
.f:hover{transform:translateY(-2px)}.f.drag{cursor:grabbing;transform:scale(1.04)}
.f:focus-visible{outline:2px solid white;outline-offset:2px}
.mk{width:34px;height:34px;border-radius:50%;background:#ebf7ef;color:#06734a;display:grid;place-items:center}
.n{background:#ebf7ef;color:#06734a;border-radius:99px;padding:3px 8px;font-size:12px}.n:empty{display:none}
.x{all:unset;position:absolute;top:-7px;left:-7px;width:20px;height:20px;border-radius:50%;background:#111;color:#fff;display:grid;place-items:center;font:700 12px/1 sans-serif;cursor:pointer;opacity:.85}
.x:hover{opacity:1}
</style><div style="position:relative"><button class="f" title="Open PriceDrop Hunter · drag to move"><span class="mk"><svg viewBox="0 0 16 16" width="18" height="18"><path d="M8 2.5v8M4.5 7.2 8 11l3.5-3.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 13.8h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span>Deals<span class="n"></span></button><button class="x" title="Hide this button on this page" aria-label="Hide">×</button></div>`;
  const fabBtn = fabRoot.querySelector('.f');
  const placeFab = () => { fab.style.bottom = Math.max(8, Math.min(window.innerHeight - 64, +store.fabY || 24)) + 'px'; };
  let drag = null;
  fabBtn.addEventListener('pointerdown', e => { drag = { y: e.clientY, b: parseFloat(fab.style.bottom) || 24, moved: false }; try { fabBtn.setPointerCapture(e.pointerId); } catch (err) { /* not supported */ } });
  fabBtn.addEventListener('pointermove', e => {
    if (!drag) return;
    const dy = e.clientY - drag.y;
    if (Math.abs(dy) > 5) { drag.moved = true; fabBtn.classList.add('drag'); }
    if (drag.moved) { store.fabY = drag.b - dy; placeFab(); }
  });
  fabBtn.addEventListener('pointerup', () => {
    const moved = drag && drag.moved; drag = null; fabBtn.classList.remove('drag');
    if (moved) save(); else api.show();
  });
  fabBtn.addEventListener('click', e => { if (e.detail === 0) api.show(); });
  fabRoot.querySelector('.x').addEventListener('click', () => { fab.remove(); });
  function updateFab() {
    const n = S.products.size ? filtered().length : 0;
    fabRoot.querySelector('.n').textContent = n ? String(n) : '';
  }
  let updateVersion = '', checkingUpdate = false, reloadingBuild = false;
  async function releaseFile(path) {
    const response = await fetch(RELEASE_URL + path + '?t=' + Date.now(), { cache: 'no-store', signal: lifecycle.signal });
    if (!response.ok) throw new Error('Release unavailable');
    return response;
  }
  async function checkForUpdate() {
    if (checkingUpdate) return;
    checkingUpdate = true;
    try {
      const { version } = await (await releaseFile('version.json')).json();
      const newer = isNewerVersion(version, BUILD.version) ? version : '';
      if (!retired && newer !== updateVersion) {
        updateVersion = newer;
        if (host.style.display !== 'none') render();
      }
    } catch (e) { /* offline or blocked by the page */ }
    finally { checkingUpdate = false; }
  }
  async function reloadBuild() {
    if (reloadingBuild || !updateVersion) return;
    reloadingBuild = true;
    try {
      const code = await (await releaseFile('dist/deals.js')).text();
      if (retired) return;
      const incoming = code.match(/^\/\*! Amazon Now Deals release: (\d+\.\d+\.\d+) \*\//)?.[1];
      if (!isNewerVersion(incoming, BUILD.version)) throw new Error('Release is not yet available');
      api.takeUpdateToken = () => {
        delete api.takeUpdateToken;
        return tgToken;
      };
      if (typeof GM_xmlhttpRequest === 'function') {
        new Function('window', 'GM_xmlhttpRequest', 'unsafeWindow', code)(window, GM_xmlhttpRequest, W);
      } else {
        (0, eval)(code);
      }
      if (!isNewerVersion(window.__ANR__?.build?.version, BUILD.version)) throw new Error('Release did not start');
    } catch (e) { if (!retired || !window.__ANR__) location.reload(); }
    finally { delete api.takeUpdateToken; reloadingBuild = false; }
  }
  const api = {
    build: BUILD,
    runSelfTest() { return selfTest(); },
    show() {
      if (host.style.display === 'none') prevOverflow = document.documentElement.style.overflow;
      fab.style.display = 'none'; host.style.display = 'block'; document.documentElement.style.overflow = 'hidden';
      if (!OFFSITE && typeof captureUI !== 'function' && !S.scanning && !S.tried && !S.products.size && !S.pick) S.pick = scanDraft('top', '', true);
      render();
      void checkForUpdate();
      void refreshDeliveryLocation();
    },
    hide() { host.style.display = 'none'; document.documentElement.style.overflow = prevOverflow; updateFab(); placeFab(); fab.style.display = 'block'; },
    destroy() {
      retired = true; lifecycle.abort(); S.ctl.disposed = true; stopScan(); clearTimeout(rq); clearTimeout(tt); clearInterval(locationWatch);
      tgToken = '';
      if (host.style.display !== 'none') document.documentElement.style.overflow = prevOverflow;
      host.remove(); fab.remove(); delete window.__ANR__;
    },
    toggle() { host.style.display === 'none' ? api.show() : api.hide(); }
  };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && host.style.display !== 'none') void refreshDeliveryLocation(); }, { signal: lifecycle.signal });
  window.__ANR__ = api;
  console.log('[Amazon Now Deals] v' + BUILD.version + ' · ' + BUILD.commit);
  document.body.appendChild(host);
  document.body.appendChild(fab);
  api.show();
  if (typeof P !== 'undefined' && P.install && !OFFSITE) P.install(ingest);
})();
