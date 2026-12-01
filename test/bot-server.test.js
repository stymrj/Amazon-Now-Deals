'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createBot } = require('../bot/server');
const platform = require('../bot/platform');

const env = { TELEGRAM_BOT_TOKEN: 'fixture', AMAZON_COOKIE: 'fixture', AMAZON_BRAND_ID: 'fixture' };
const cfg = {
  minDiscount: 60,
  groups: [
    { id: 'pantry', name: 'Pantry', subs: [['101', 'Rice']] },
    { id: 'snacks', name: 'Snacks', subs: [['102', 'Chocolate']] },
    { id: 'drinks', name: 'Drinks', subs: [['103', 'Juice']] }
  ]
};
const product = (asin, title, percentage) => ({
  asin, title, buyingPrice: 100 - percentage, listPrice: 100, savings: { percentage }
});
const catalog = {
  101: [product('B0PANTRY01', 'Pantry Rice', 75), product('B0SHARED01', 'Shared Chocolate', 95)],
  102: [product('B0SHARED01', 'Shared Chocolate', 95), product('B0SNACKS01', 'Snacks Biscuits', 85)],
  103: [product('B0DRINKS01', 'Drinks Juice', 90)]
};

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'amazon-now-bot-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const stateFile = path.join(directory, 'state.json');
  const calls = [], requests = [], updates = [], warnings = [];
  let id = 0, amazonStatus = 200, beforeReplyMarkup;
  const chat = id => ({ id, type: 'private' });
  const enqueue = partial => updates.push({ update_id: ++id, ...partial });
  const fetch = async (url, options) => {
    const target = new URL(url);
    if (target.hostname === 'www.amazon.in') {
      assert.equal(options.headers.cookie, env.AMAZON_COOKIE);
      assert.equal(target.searchParams.get('brandId'), env.AMAZON_BRAND_ID);
      const node = target.searchParams.get('nodeId');
      requests.push(node);
      return amazonStatus !== 200 ? new Response('', { status: amazonStatus }) :
        Response.json({ data: { products: catalog[node], metadata: { hasMoreWidgets: false } } });
    }
    assert.equal(target.origin, 'https://api.telegram.org');
    const method = target.pathname.split('/').at(-1), data = JSON.parse(options.body);
    calls.push({ method, ...data });
    if (method === 'editMessageReplyMarkup') beforeReplyMarkup?.();
    return Response.json({ ok: true, result: method === 'getUpdates' ? updates.filter(update => update.update_id >= data.offset) : true });
  };
  const store = { ...platform,
    fetchPage: (job, page, ctx, offset) => platform.fetchPage(job, page, { ...ctx, sleep: async () => {} }, offset)
  };
  return {
    bot: () => createBot({ env, cfg, fetch, store, stateFile, warn: message => warnings.push(message) }),
    command: (id, text) => enqueue({ message: { chat: chat(id), text } }),
    category: (id, data) => enqueue({ callback_query: {
      id: String(id), from: { id }, data: 'cat:' + data, message: { chat: chat(id), message_id: 7 }
    } }),
    block: () => { amazonStatus = 403; },
    setAmazonStatus: status => { amazonStatus = status; },
    onReplyMarkup: callback => { beforeReplyMarkup = callback; },
    seed: state => fs.writeFileSync(stateFile, JSON.stringify(state)),
    messages: id => calls.filter(c => c.method === 'sendMessage' && c.chat_id === id).map(c => c.text),
    saved: () => JSON.parse(fs.readFileSync(stateFile, 'utf8')),
    calls, requests, warnings
  };
}

test('long polling saves validated commands and keeps a multi-select category keyboard', async t => {
  const f = fixture(t), bot = f.bot();
  f.command(1, '/start');
  f.command(1, '/setmin 80');
  f.command(1, '/setmin 101');
  f.command(1, '/categories');
  f.category(1, 'pantry');
  f.category(1, 'snacks');
  f.category(1, 'done');
  f.command(1, '/top');
  await bot.pollOnce();
  assert.deepEqual(f.warnings, []);
  assert.equal(f.calls[0].timeout, 30);
  const { lastUpdateAt, ...saved } = f.saved();
  assert.ok(lastUpdateAt > 0);
  assert.deepEqual(saved, { offset: 9, users: { 1: { active: true, min: 80, categories: ['pantry', 'snacks'], seen: [] } } });
  assert.match(f.messages(1)[0], /configured delivery area/);
  assert.match(f.messages(1)[2], /whole percentage from 0 to 100/);
  const markup = f.calls.filter(c => c.method === 'editMessageReplyMarkup').at(-1).reply_markup;
  assert.deepEqual(markup.inline_keyboard[1].map(item => item.text), ['✓ Pantry', '✓ Snacks']);
  assert.equal(f.calls.filter(c => c.method === 'answerCallbackQuery').length, 3);
  assert.equal(f.calls.filter(c => c.method === 'editMessageText').length, 1);
  const top = f.messages(1).at(-1);
  assert.match(top, /95% off.*Shared Chocolate[\s\S]*85% off.*Snacks Biscuits/);
  assert.doesNotMatch(top, /Drinks Juice|Pantry Rice/);
  assert.equal(top.match(/Shared Chocolate/g).length, 1);
  f.command(1, '/top');
  await bot.pollOnce();
  assert.deepEqual(f.requests.sort(), ['101', '102', '103']);
});

test('periodic notifications share one scan, dedupe per subscriber after restart, and respect /stop', async t => {
  const f = fixture(t), bot = f.bot();
  f.command(1, '/start');
  f.category(1, 'snacks');
  f.command(2, '/start');
  f.category(2, 'pantry');
  f.command(3, '/start');
  f.command(3, '/stop');
  await bot.pollOnce();
  await bot.notify();
  assert.equal(f.requests.length, 3);
  assert.match(f.messages(1).at(-1), /Shared Chocolate[\s\S]*Snacks Biscuits/);
  assert.match(f.messages(2).at(-1), /Shared Chocolate[\s\S]*Pantry Rice/);
  assert.doesNotMatch(f.messages(3).join('\n'), /New deals for you/);
  const restarted = f.bot();
  const before = f.calls.length;
  await restarted.notify();
  assert.equal(f.calls.length, before);
  await restarted.pollOnce();
  assert.equal(f.calls.at(-1).offset, 7);
  assert.deepEqual(f.saved().users[1].seen, ['B0SHARED01', 'B0SNACKS01']);
  assert.deepEqual(f.saved().users[2].seen, ['B0SHARED01', 'B0PANTRY01']);
  assert.deepEqual(f.saved().users[3].seen, []);
});

test('a rejected Amazon session produces a helpful /top reply instead of fake empty results', async t => {
  const f = fixture(t);
  f.block();
  f.command(1, '/top');
  await f.bot().pollOnce();
  assert.match(f.messages(1).at(-1), /temporarily unavailable/);
  assert.deepEqual(f.warnings, []);
});

test('long polling accepts a lower update ID after a week of inactivity', async t => {
  const f = fixture(t);
  f.seed({ offset: 500, lastUpdateAt: Date.now() - 7 * 86_400_000, users: {} });
  f.command(1, '/start');
  const bot = f.bot();
  await bot.pollOnce();
  assert.equal(f.calls[0].offset, 0);
  assert.equal(f.saved().users[1].active, true);
  await bot.pollOnce();
  assert.equal(f.calls.at(-1).offset, 2);
  assert.equal(f.messages(1).length, 1);
});

test('a category toggle and its next offset reach disk together before editing the keyboard', async t => {
  const f = fixture(t), bot = f.bot();
  f.command(1, '/categories');
  f.category(1, 'pantry');
  let atReply;
  f.onReplyMarkup(() => { atReply = f.saved(); });
  await bot.pollOnce();
  assert.deepEqual(atReply.users[1].categories, ['pantry']);
  assert.equal(atReply.offset, 3);
  f.seed(atReply);
  await f.bot().pollOnce();
  assert.deepEqual(f.saved().users[1].categories, ['pantry']);
});

test('failed HTTP requests do not install an empty cache, and the next /top retries', async t => {
  const f = fixture(t), bot = f.bot();
  f.setAmazonStatus(500);
  f.command(1, '/top');
  await bot.pollOnce();
  assert.match(f.messages(1).at(-1), /temporarily unavailable/);
  f.setAmazonStatus(200);
  f.command(1, '/top');
  await bot.pollOnce();
  assert.match(f.messages(1).at(-1), /95% off/);
  assert.equal(f.requests.length, 6);
});
