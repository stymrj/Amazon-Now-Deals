'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');
const { compose, loadEnv, catalogGroups, scanCatalog } = require('./core');
const platform = require('./platform');
const config = require('./config.json');

const ROOT = path.join(__dirname, '..');
const HELP = 'Commands:\n/top — show current deals\n/setmin <0–100> — set your minimum discount\n/categories — choose categories\n/stop — pause alerts\n/start — resume alerts';
const MAX_SEEN = 2000;
const OFFSET_MAX_IDLE_MS = 5 * 86_400_000;

function readState(file) {
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Number.isSafeInteger(state.offset) || !state.users || Array.isArray(state.users) || typeof state.users !== 'object') {
      throw new Error('Invalid subscriber state');
    }
    return state;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { offset: 0, users: {} };
  }
}

function createBot({
  env = process.env, cfg = config, store = platform, fetch = globalThis.fetch,
  stateFile = path.resolve(env.BOT_STATE_FILE || path.join(ROOT, 'data', 'subscribers.json')),
  scanMs = Math.max(5, Number(env.BOT_SCAN_MINUTES) || 30) * 60_000,
  warn = console.warn, signal
} = {}) {
  const groups = catalogGroups(cfg, env);
  const state = readState(stateFile);
  let catalog, inFlight, updatedAt = 0;

  function save() {
    fs.mkdirSync(path.dirname(stateFile), { recursive: true, mode: 0o700 });
    const temp = stateFile + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(temp, stateFile);
  }

  function request(url, options, duration) {
    const timeout = AbortSignal.timeout(duration);
    return fetch(url, { ...options, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  }

  async function telegram(method, data) {
    const response = await request(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(data)
    }, method === 'getUpdates' ? 40_000 : 15_000);
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.ok) {
      const code = body.error_code || response.status;
      throw Object.assign(new Error(`Telegram ${method} failed (HTTP ${code})`), {
        code, retryAfter: Number(body.parameters?.retry_after) || 0
      });
    }
    return body.result;
  }
  const tell = (chatId, text, extra) => telegram('sendMessage', { chat_id: chatId, text, ...extra });
  const newUser = () => ({ active: false, min: cfg.minDiscount ?? 60, categories: [], seen: [] });
  const userFor = chatId => state.users[chatId] ||= newUser();

  async function refresh() {
    if (!inFlight) {
      inFlight = scanCatalog(store, cfg, env, { fetch: (url, options) => request(url, options, 15_000), log: () => {} })
        .then(({ found, blocked, failed, aisleCount }) => {
          if (blocked || failed === aisleCount) throw new Error('Amazon Now catalog unavailable');
          if (failed) warn(`Amazon Now: ${failed} of ${aisleCount} aisles failed.`);
          catalog = [...found.values()].filter(p => p.inStock)
            .sort((a, b) => b.disc - a.disc || (b.mrp - b.price) - (a.mrp - a.price));
          updatedAt = Date.now();
          return catalog;
        }).finally(() => { inFlight = null; });
    }
    return inFlight;
  }

  const matches = (item, user) => item.disc >= user.min &&
    (!user.categories.length || user.categories.some(group => item.groups.has(group)));

  function keyboard(user) {
    const choices = groups.map(g => ({
      text: `${user.categories.includes(g.id) ? '✓ ' : ''}${g.name}`, callback_data: 'cat:' + g.id
    }));
    const rows = [[{ text: user.categories.length ? 'All categories' : '✓ All categories', callback_data: 'cat:all' }]];
    for (let i = 0; i < choices.length; i += 2) rows.push(choices.slice(i, i + 2));
    rows.push([{ text: 'Done', callback_data: 'cat:done' }]);
    return { inline_keyboard: rows };
  }

  async function sendDeals(chatId, title, deals) {
    for (const text of compose('<b>Amazon Now</b>', [[title, deals]], 'Amazon')) {
      await tell(chatId, text, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
    }
  }

  async function handle(update, commit) {
    const query = update.callback_query;
    const chat = (query?.message || update.message)?.chat;
    if (chat?.type !== 'private' || !Number.isSafeInteger(chat.id) || chat.id <= 0) return;
    const chatId = chat.id;
    if (query) {
      if (query.from?.id !== chatId || !query.data?.startsWith('cat:')) return;
      await telegram('answerCallbackQuery', { callback_query_id: query.id });
      const choice = query.data.slice(4), user = userFor(chatId);
      const message = { chat_id: chatId, message_id: query.message.message_id };
      if (choice === 'done') {
        await telegram('editMessageText', { ...message, text: 'Category preferences saved.', reply_markup: { inline_keyboard: [] } });
        return;
      }
      if (choice === 'all') {
        if (!user.categories.length) return;
        user.categories = [];
      } else if (groups.some(g => g.id === choice)) {
        user.categories = user.categories.includes(choice)
          ? user.categories.filter(g => g !== choice)
          : [...user.categories, choice];
      } else return;
      commit();
      await telegram('editMessageReplyMarkup', { ...message, reply_markup: keyboard(user) });
      return;
    }

    const parts = update.message.text?.trim().match(/^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/);
    if (!parts) return;
    const [, command, arg] = parts;
    switch (command.toLowerCase()) {
      case 'start':
        userFor(chatId).active = true;
        save();
        await tell(chatId, 'Free Amazon Now alerts are on. Prices and stock are for the bot’s configured delivery area.\n\n' + HELP);
        break;
      case 'stop':
        if (state.users[chatId]) { state.users[chatId].active = false; save(); }
        await tell(chatId, 'Alerts paused. Use /start to resume, or /top any time.');
        break;
      case 'setmin':
        if (!/^\d{1,3}$/.test(arg || '') || Number(arg) > 100) {
          await tell(chatId, 'Enter a whole percentage from 0 to 100, e.g. /setmin 60');
          break;
        }
        userFor(chatId).min = Number(arg);
        save();
        await tell(chatId, `Minimum discount set to ${Number(arg)}%.`);
        break;
      case 'categories':
        await tell(chatId, 'Tap to select multiple categories. With none selected, all categories are included.',
          { reply_markup: keyboard(state.users[chatId] || newUser()) });
        break;
      case 'top': {
        let current;
        try { current = catalog && Date.now() - updatedAt < scanMs ? catalog : await refresh(); }
        catch { await tell(chatId, 'Amazon Now deals are temporarily unavailable. Try again later.'); break; }
        const user = state.users[chatId] || newUser();
        const deals = current.filter(p => matches(p, user)).slice(0, 10);
        if (deals.length) await sendDeals(chatId, 'Top discounts', deals);
        else await tell(chatId, 'No deals match your preferences. Try /setmin or /categories.');
        break;
      }
      default: await tell(chatId, HELP);
    }
  }

  async function pollOnce() {
    const offset = Date.now() - state.lastUpdateAt < OFFSET_MAX_IDLE_MS ? state.offset : 0;
    const updates = await telegram('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] });
    for (const update of updates) {
      if (signal?.aborted) break;
      let saved = false;
      const commit = () => {
        if (saved) return;
        state.offset = update.update_id + 1;
        state.lastUpdateAt = Date.now();
        save();
        saved = true;
      };
      try { await handle(update, commit); }
      catch { warn('Telegram update could not be processed.'); }
      commit();
    }
  }

  async function notify() {
    if (!Object.values(state.users).some(user => user.active)) return;
    const current = await refresh();
    for (const [chatId, user] of Object.entries(state.users)) {
      if (signal?.aborted) break;
      if (!user.active) continue;
      const seen = new Set(user.seen);
      const deals = current.filter(p => !seen.has(p.id) && matches(p, user)).slice(0, 5);
      if (!deals.length) continue;
      try { await sendDeals(Number(chatId), 'New deals for you', deals); }
      catch (error) {
        if (error.code === 403) { user.active = false; save(); }
        else warn('Telegram notification could not be sent.');
        if (error.retryAfter) break;
        continue;
      }
      user.seen = [...seen, ...deals.map(p => p.id)].slice(-MAX_SEEN);
      save();
    }
  }

  async function run() {
    const loop = async (task, interval) => {
      while (!signal?.aborted) {
        let delay = interval;
        try { await task(); }
        catch (error) {
          if (signal?.aborted) break;
          warn(interval ? 'Amazon Now scan failed. Verify your session and delivery area.' : 'Telegram polling failed. Check the token and use only one poller.');
          delay = Math.max(interval, 5000, (error.retryAfter || 0) * 1000);
        }
        if (delay) await wait(delay, undefined, { signal }).catch(error => { if (error.name !== 'AbortError') throw error; });
      }
    };
    await Promise.all([loop(pollOnce, 0), loop(notify, scanMs)]);
  }

  return { pollOnce, notify, run };
}

if (require.main === module) {
  async function main() {
    loadEnv(path.join(ROOT, '.env'));
    const missing = ['TELEGRAM_BOT_TOKEN', ...platform.required].filter(key => !process.env[key]);
    if (missing.length) { console.error('Missing settings: ' + missing.join(', ')); process.exitCode = 1; return; }
    if (!catalogGroups(config, process.env).length) { console.error('GROUPS must include a category ID from bot/config.json.'); process.exitCode = 1; return; }
    const shutdown = new AbortController();
    process.once('SIGINT', () => shutdown.abort());
    process.once('SIGTERM', () => shutdown.abort());
    await createBot({ signal: shutdown.signal }).run();
  }
  main().catch(() => { console.error('Could not run the Telegram bot. Check state file permissions and configuration.'); process.exitCode = 1; });
}

module.exports = { createBot };
