# PriceDrop Hunter for Amazon Now — v2

Find the biggest discounts across Amazon Now or scan the categories you pick. It runs in your own browser as a bookmarklet or userscript. Nothing is uploaded and there is no account.

**Live page:** https://satyamraj.in/Amazon-Now-Deals/

## What's new in v2 (2026-11-08)

- **Full catalogue:** 12 browse groups, 98 subcategories (Grocery & Staples, Dairy, Bread & Eggs, Snacks, Sweets & Treats, Beverages & Drinks, Ice Creams & Frozen, Personal Care & Beauty, Oral Care & Health, Home Care & Cleaning, Kitchen & Home, Fresh Produce & Meat, Baby Care, Paan Corner) plus 7 keyword groups — up from 3 browse aisles. Only the Ice Cream Store node uses the `merch` endpoint; the rest use `category`.
- **Blank-results fix:** a scan that fetches nothing now says why instead of showing an empty grid — signed out / no Brand ID, robot check, Amazon 503 rush-hour page, or rate limit. The empty state shows how many products the last scan fetched and the exact fetch problem.
- **Second fetch shape:** when the `tez/browse` JSON endpoint returns nothing for a keyword, the scan retries once against the Amazon Now global search page (`/s?i=amazontez`) and parses its product cards (relaxed `div[data-asin]` selector, sponsored cards skipped).
- **Better Brand ID detection:** session storage, URL params, page links carrying `brandId`/`qcbrand`/`almBrandId`, `a-state` scripts, and page HTML — so the scan works without pasting the ID by hand.
- **Smarter paging:** follows `data.metadata.hasMoreWidgets` and `nextOffset` from `tez/browse` when provided, scanning 2 pages per category by default (up to 5 in the picker).
- **Highest-discount fix:** the parser now reads every price shape the API sends — MRP as a string (`"₹999"`) or plain number, prices keyed `value` / `max` / `text` instead of only `amount`, and savings percents as strings, floats or 0–1 fractions. Before, those items parsed to 0% off (or dropped entirely) and the 30% minimum-discount filter hid them, so the deepest discounts never appeared. The same fix is in the Telegram bot path. Covered by `fixtures/sample-high-discount.json` and section 7 of `node test-results-tab.js`.
- **In-browser self-test:** a Self-test button in the sidebar runs the parser, the `/s` fallback and the error messages over built-in fixtures and reports pass/fail. Same checks run in `node test-results-tab.js`.
- **JSON export** alongside CSV; CSV building is now a shared helper covered by the test.
- **Bot:** `bot/platform.js` now reports paging from `data.metadata` (page size corrected to 10) and `bot/config.json` adds Dairy, Snacks, Beverages and Home Care groups. Audit helpers in `scripts/` (`audit-category-pages.js`, `audit-bracket-pages.js`) check per-category item counts and 70%-off deals per price bracket.
- **Bookmark name fixed:** the install button now reads **Amazon Now Deals** instead of the generic “PriceDrop Hunter”, so the bookmark you drag to your bookmarks bar is named after this store.

## Why v2 is stronger

The browser tool already had what a plain deal list doesn't, and v2 keeps all of it: price history with a sparkline on every product you've seen, lowest-ever and price-drop labels, saved-item tracking with per-item drop alerts, a cross-category best-deals row, unit price (per kg / litre / piece) with a value sort, one-tap presets, a shopping list with totals, CSV/JSON export, and light/dark themes. On top of that, v2 adds the reliability layer a deal finder needs most: two fetch shapes with a fallback, retries with backoff on 429/503, real paging signals instead of guessed offsets, and diagnostics that name the cause of zero results. The Telegram bot dedupes by product and keeps a 30-day price history (`data/state.json`), so it sends new deals and price drops — not the same list every run. It cannot report restocks: Amazon exposes no stock status, so every product is treated as available.

## Features

- Asks which categories to scan, then shows the biggest discounts first
- Best deals of each category in one swipeable row, with See all
- Ranks by percent off and rupees saved together
- Labels products that are new, cheaper than last time, or at their lowest price ever
- Price history sparkline on every product you have seen before
- Saved items strip showing how much each one dropped since you saved it
- Unit price (per kg, litre or piece) with a value sort
- One-tap discount tiers, rupee price bands, and deal signals: save ₹100+, price drops, lowest ever
- A setup checklist on first open, plus a scan-status line when a scan fetched nothing
- Filters: product and brand search, category, brand, and comparable units (kg, litre, piece)
- Shopping list with quantities, total and total savings
- CSV and JSON export, copy-to-share text
- Grid and list views, light and dark themes, keyboard shortcuts
- Settings, saved items and price history stay in your browser

## Install

![Install walkthrough](https://satyamraj.in/PriceDrop-Hunter/media/install-demo.gif)

[Watch the walkthrough video (MP4)](https://satyamraj.in/PriceDrop-Hunter/media/install-demo.mp4)

**Bookmarklet (desktop).** Run `node build.js`, open `index.html`, and drag the **Amazon Now Deals** button to your bookmarks bar. Open amazon.in and click the bookmark.

**Bookmarklet (mobile).** On the install page, tap **Copy mobile loader**. It is a bookmark of about 380 characters that loads the latest version from GitHub Pages, so it fits on any phone. Create a bookmark named **Amazon Now Deals**, paste it as the address, and run it from the address bar on amazon.in. The full bookmarklet (about 65 KB, no network needed) is in `dist/bookmarklet.txt`.

**Userscript.** Install `dist/amazon-now-deals.user.js` in Tampermonkey or Violentmonkey. A small Deals button appears on every amazon.in page.

## Use

Open the tool on Amazon Now, choose discount bands, price bands, and a sort order, then press **Scan**. **Top discounts** searches across the store; **Deep scan** checks only the categories you select. Choose all categories to sweep all 98 aisles. Results appear as pages arrive. **Edit filters** opens the scan setup again, with your saved choices. Press **Self-test** in Tools to check the parser without scanning.

The default minimum is **50% off** and the default sort is **Highest discount**. Change or combine bands above the cards; a deal matches any band within each active filter, but must match all active filters. **Reset filters** clears refinements. Every tab offers sorting by discount, savings, price, or unit price. Choose a unit to compare packs on the same basis. Open **Tools** for custom limits and exports.

Keyboard shortcuts: `/` search, `S` open Top discounts setup or stop a scan, `Esc` close.

## Telegram alerts (browser)

Hunter can send new deals, price drops and cheaper saved items to your Telegram.

1. In Telegram, open `@BotFather`, send `/newbot`, and copy the bot token.
2. Open your new bot and press **Start**.
3. Get your chat ID from `@userinfobot`, or open `https://api.telegram.org/bot<token>/getUpdates` and copy `chat.id`.
4. On the store, open Hunter, press **Telegram** in the top bar, paste the token and chat ID, press **Send test**, then switch alerts on.

Each deal is sent once, and again only if its price drops further. Use the userscript for alerts: some shops block bookmarklets from calling Telegram, while the userscript sends through `GM_xmlhttpRequest`. The token is stored only in your browser.

## Telegram bot (GitHub Actions)

Hunter can also run on its own, without a browser, on GitHub Actions. Every 30 minutes between 08:31 and 00:01 IST (03:01–18:31 UTC) it scans Amazon Now, compares with the previous run (kept in `data/state.json`), and sends what changed to Telegram: a morning catalogue, new deals, and price drops. Identical prices are not re-sent.

1. Fork [github.com/stymrj/Amazon-Now-Deals](https://github.com/stymrj/Amazon-Now-Deals).
2. Create a bot with `@BotFather` (`TELEGRAM_BOT_TOKEN`) and get your chat ID from `@userinfobot` (`TELEGRAM_CHAT_ID`).
3. On amazon.in/tez/browse/home while logged in, copy the Cookie header from DevTools → Network (`AMAZON_COOKIE`) and the `brandId` from a `tez/browse` request URL (`AMAZON_BRAND_ID`). Hunter's sidebar also has a Brand ID field — it auto-detects the ID for scans, or paste the ID there to save it.
4. In your fork, add those four as **Secrets**, and set the **Variable** `BOT_ENABLED` = `true`.
5. In **Actions**, enable workflows, run **Telegram deal alerts** with **Print the messages instead of sending them** ticked to preview, then run it again for real.

Optional variables: `MIN_DISCOUNT`, `THRESHOLDS` (e.g. `staples=55,icecream=55`), `GROUPS`, `PAGES` (1–5), `DIGEST_HOUR_IST`, `MAX_WORKERS` (default 3), `MAX_ALERTS` (default 40), `RUNNER` (`self-hosted` if GitHub's IPs get blocked). Groups and thresholds live in `bot/config.json`.

Local run: `cp .env.example .env`, then `node bot/run.js --dry-run` (prints, sends nothing) or `node bot/run.js`. Node 18+, no `npm install` needed.

A session cookie works like your password for that site. Keep it only in GitHub **Secrets** or your local `.env` (already in `.gitignore`), never in a commit or an issue. If one ever leaks, log out of all devices on Amazon to cancel it. Cookies expire; when the bot reports that Amazon refused the session, copy a fresh one.

## Public Telegram bot (server)

Run a second bot that anyone can use free of charge. Share its `https://t.me/YOUR_BOT_USERNAME` link. Users open a private chat and send:

| Command | What it does |
| --- | --- |
| `/start` | Subscribe or resume personalized alerts. |
| `/top` | Get up to 10 matching deals, highest discount first. No subscription required. |
| `/setmin 60` | Change the minimum discount (whole percentage from 0 to 100). |
| `/categories` | Pick several categories with buttons. No selection means all categories. |
| `/stop` | Pause alerts without losing preferences. |

### Setup

1. Create a bot with `@BotFather`. Use a separate token if you also run the scheduled GitHub Actions bot. Run only **one** public bot instance per token. Long polling needs outbound HTTPS; no public web port or webhook is required.
2. Copy `.env.example` to `.env` and restrict it with `chmod 600 .env`. Set `TELEGRAM_BOT_TOKEN`, `AMAZON_COOKIE`, and `AMAZON_BRAND_ID` using the owner’s Amazon Now session as above. Leave `TELEGRAM_CHAT_ID` blank for the public bot. Do not share the owner’s Amazon cookie with users.
3. With Node.js 22+, run `npm start` (no dependencies to install). Send `/top` to confirm the host can read Amazon Now before sharing the link.

The bot scans once for everyone, every 30 minutes by default (`BOT_SCAN_MINUTES`, minimum 5). `GROUPS`, `PAGES`, and `MAX_WORKERS` have the same meaning as for the scheduled scanner. Alerts send up to five new matching products per subscriber per scan and remember the last 2,000 products sent per chat. State is stored in `data/subscribers.json` unless `BOT_STATE_FILE` is set. Keep this file private, back it up, and put it on persistent storage. All deals reflect **the owner’s delivery area**, not each user's address. If Amazon rejects the host or the cookie expires, the bot cannot fetch deals until the session works on that host.

### Keep it running

**Docker** (named volume preserves subscribers on rebuild):

```sh
docker build -t amazon-now-bot .
docker run -d --name amazon-now-bot --restart unless-stopped \
  --env-file .env -v amazon-now-state:/app/data amazon-now-bot
```

**systemd**: Put the repo in e.g. `/opt/amazon-now-deals`, readable by a dedicated unprivileged user that can also write to its `data/` directory. Save this as `/etc/systemd/system/amazon-now-bot.service`, substituting your user, repo, and absolute Node.js path:

```ini
[Unit]
Description=Amazon Now public Telegram bot
After=network-online.target

[Service]
User=amazonbot
WorkingDirectory=/opt/amazon-now-deals
ExecStart=/usr/bin/node bot/server.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

Run `sudo systemctl daemon-reload && sudo systemctl enable --now amazon-now-bot`.

**PM2**: From the repo, run `pm2 start bot/server.js --name amazon-now-bot`, then `pm2 startup` (follow its instructions) and `pm2 save`.

**No-cost host options**: use an always-on computer you already own, or check for an always-on cloud VM free tier, such as Oracle Cloud Always Free where available. Check limits, availability, and persistent disk terms before choosing one. Sleeping web-service tiers and GitHub Actions aren’t suitable for a continuously polling bot. No deployment is performed by this repo; the host and credentials are yours.

## Troubleshooting a scan

- Start with **70%+ under ₹50 (grocery steals)**, the default for an unconfigured Quick scan. It makes one store-scoped search with Amazon's 70% and price refiners. Choose **80%+ off** or **50%+ · Any price** to broaden your scan; you can also combine your own bands.
- Quick scans stop each source at 20 pages or when a discount-sorted page is entirely below your minimum. **Scan details** shows why each source stopped. **Deep scan** keeps its category coverage: aisle pages aren't sorted by discount, so skipping their later pages could miss a deal.
- The status stays visible after a scan finishes or is stopped. The first 120 matching deals render initially; use **Show more** for the next batch. If the brand dropdown doesn't list the brand you want, try **Find a brand**.

- Check the **version badge** in the panel header. If an older hosted bookmark only toggles the panel, replace it with the latest mobile loader from the install page.
- Run a scan and open **Tools → Copy debug report** to inspect the request statuses, counts, active filters, detected Brand ID, and delivery pincode. The report redacts search terms and keeps only the tag structure of the beginning of an empty HTML response. Review the report before sharing it.
- If Amazon's scoped search results have no verifiable Amazon Now cards, the panel may show unverified matches with a warning. Try **Deep scan** to get verified Amazon Now category results. The tool does not infer an outlet name from your pincode.

## How it gets data

**Top discounts** uses Amazon Now's discount-sorted search with the supported discount and price refinements. In addition to stopping at the last or a repeated page, each sorted search stops when a nonempty page is entirely below the scan's minimum discount. **Deep scan** uses the `tez/browse` category and merch endpoints, where price and discount filters apply locally. Scans run up to four requests in parallel and retain retry backoff for HTTP 429/503.

## Troubleshooting

- **Blank results / "0 products":** read the message under the checklist — it names the cause. Sign in to Amazon, open amazon.in/tez/browse/home so your Amazon Now address and Brand ID are set, then scan again.
- **Robot check / 503:** Amazon did not return product results for your session. Open Amazon Now normally and confirm it works with your signed-in session and delivery address before retrying.
- **Only some categories empty:** that aisle may genuinely have no deals at your minimum discount — lower it, or pick fewer categories for a faster scan (98 aisles × 2 pages takes a while).
- **Telegram test fails in the bookmarklet:** install the userscript; some shops block bookmarklets from calling Telegram.
- **Bot run fails with `Missing settings: …`:** the named secret is not set in your fork — add it under Settings → Secrets and variables → Actions.
- **Bot run exits 1, `TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not set`:** set both secrets; a scheduled run with `BOT_ENABLED=true` but no Telegram credentials is a failed run, not a quiet skip.
- **Bot reports `Amazon refused the session (HTTP 401/403)` or `returned a web page instead of data (signed out or a robot check)`:** the session cookie expired or Amazon challenged it — copy a fresh `AMAZON_COOKIE` from a logged-in tab.
- **Scheduled runs do nothing:** set the repository **Variable** `BOT_ENABLED` to `true` — the schedule is gated on it. Manual runs from Actions always run.

## Testing

```bash
node build.js                                           # rebuilds dist/ and index.html
node test-results-tab.js                                # browser logic with offline fixtures
node test/bot-platform.test.js                          # bot fetching and paging with stubbed fetch
node test-bookmark-name.js                              # store-specific bookmark label
```

The browser tests use fixtures, not the live site: the parser, fallback, cutoff and error paths are verified offline. Live Amazon Now endpoints still need a manual browser test — sign in, scan a keyword, and confirm cards appear.

## Limitations

- You must be signed in to Amazon with an Amazon Now address; otherwise Amazon returns no data and Hunter tells you so.
- Stock status is not exposed, so every product is treated as available.
- The endpoints are undocumented and can change.

## Project layout

```
src/deals.js         the app (one file, no dependencies)
src/index.tpl.html   install page template
scripts/             category + price-bracket audit helpers (run on amazon.in)
fixtures/            sample tez payload used by the regression test
test/                bot platform test (stubbed fetch)
bot/                 Telegram bot: run.js, core.js, platform.js, config.json
.github/workflows/   telegram-bot.yml (every 30 min, 08:31–00:01 IST)
.env.example         settings for local runs
build.js             builds dist/ and index.html
```

Run `node build.js` after any change.

## License

MIT — see `LICENSE`. The fetch layer adapts MIT-licensed code; the original copyright notice is preserved in `LICENSE`.

---

Made with ♥ by [Satyam Raj](https://www.linkedin.com/in/satyamraj1)
