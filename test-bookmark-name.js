// Regression test: the install-page bookmarklet button must be named after
// its store. Browsers name a dragged bookmark after the link text, so a
// generic "PriceDrop Hunter" label made every tool's bookmark identical.
// Usage: node test-bookmark-name.js
const fs = require('fs'), path = require('path');
const EXPECTED = 'Amazon Now Deals';
function bmText(html) {
  // The #bm href holds a whole bookmarklet, whose code contains '>' and
  // '</a>' sequences, so a plain regex cannot find the end of the opening
  // tag. Scan from the '<a' tracking double-quote state instead: the
  // attribute values contain no literal '"' (build.js escapes them), so
  // the first '>' outside quotes ends the opening tag.
  const i = html.indexOf('id="bm"');
  if (i < 0) throw new Error('no #bm install button found');
  const aStart = html.lastIndexOf('<a', i);
  let j = aStart, inQ = false;
  for (; j < html.length; j++) {
    const c = html[j];
    if (c === '"') inQ = !inQ;
    else if (c === '>' && !inQ) break;
  }
  const close = html.indexOf('</a>', j);
  if (close < 0) throw new Error('no closing </a> for #bm button');
  return html.slice(j + 1, close).replace(/<[^>]+>/g, '').trim();
}
let fail = 0;
for (const f of ['src/index.tpl.html', 'index.html']) {
  const p = path.join(__dirname, f);
  const got = bmText(fs.readFileSync(p, 'utf8'));
  if (got !== EXPECTED) { console.error(`FAIL ${f}: bookmark button is ${JSON.stringify(got)}, expected ${JSON.stringify(EXPECTED)}`); fail = 1; }
  else console.log(`ok ${f}: bookmark button is ${JSON.stringify(got)}`);
}
if (fail) process.exit(1);
console.log('PASS: bookmark name is per-store in template and built page');

async function checkInstaller() {
  const assert = require('node:assert/strict');
  const vm = require('node:vm');
  const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
  const loader = fs.readFileSync(path.join(__dirname, 'dist/loader.txt'), 'utf8');
  const offline = fs.readFileSync(path.join(__dirname, 'dist/bookmarklet.txt'), 'utf8');
  const hrefs = [...html.matchAll(/\bhref="(javascript:[^"]+)"/g)].map(([, href]) => href.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
  assert.deepEqual(hrefs, [loader], 'only the current loader should be installed from a link');
  assert.ok(!html.includes(offline.slice(0, 100)), 'do not embed the offline bundle in the page');
  assert.match(html, /<details><summary>Offline copy \(does not auto-update\)<\/summary><a href="dist\/bookmarklet\.txt"/);
  assert.ok(html.includes('Saved an older bookmark? Replace it once with this one; after that it updates itself.'));

  const copied = [];
  const nodes = {
    bm: { getAttribute: () => hrefs[0], addEventListener() {} },
    code: {}, copym: {}, copy: {}, copyloader: { querySelector: () => null },
    toast: { classList: { add() {} } }, theme: {}
  };
  vm.runInNewContext(html.match(/<script>\s*(\(function\(\)\{[\s\S]*?)<\/script>/)[1], {
    document: { getElementById: id => nodes[id], querySelectorAll: () => [], documentElement: { setAttribute() {} } },
    navigator: { clipboard: { writeText: async text => { copied.push(text); } } },
    localStorage: { getItem: () => 'light' },
    setTimeout() {}, clearTimeout() {}
  });
  assert.equal(nodes.code.value, loader);
  for (const id of ['copym', 'copy', 'copyloader']) await nodes[id].onclick({ currentTarget: nodes[id] });
  assert.deepEqual(copied, [loader, loader, loader]);
  console.log('PASS: all installer copy controls and the desktop link use the auto-updating loader; offline copy is collapsed');
}
checkInstaller().catch(error => { console.error(error); process.exitCode = 1; });
