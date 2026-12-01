# Self-host Telegram alerts

[← Back to Amazon Now Deals](../README.md)

## Scheduled alerts (GitHub Actions)

Hunter can also run on its own, without a browser, on GitHub Actions. Every 30 minutes between 08:31 and 00:01 IST (03:01–18:31 UTC) it scans Amazon Now, compares with the previous run (kept in `data/state.json`), and sends what changed to Telegram: a morning catalogue, new deals, and price drops. Identical prices are not re-sent.

1. Fork [github.com/stymrj/Amazon-Now-Deals](https://github.com/stymrj/Amazon-Now-Deals).
2. Create a bot with `@BotFather` (`TELEGRAM_BOT_TOKEN`) and get your chat ID from `@userinfobot` (`TELEGRAM_CHAT_ID`).
3. On amazon.in/tez/browse/home while logged in, copy the Cookie header from DevTools → Network (`AMAZON_COOKIE`) and the `brandId` from a `tez/browse` request URL (`AMAZON_BRAND_ID`). Hunter's sidebar also has a Brand ID field — it auto-detects the ID for scans, or paste the ID there to save it.
4. In your fork, add those four as **Secrets**, and set the **Variable** `BOT_ENABLED` = `true`.
5. In **Actions**, enable workflows, run **Telegram deal alerts** with **Print the messages instead of sending them** ticked to preview, then run it again for real.

Optional variables: `MIN_DISCOUNT`, `THRESHOLDS` (e.g. `staples=55,icecream=55`), `GROUPS`, `PAGES` (1–5), `DIGEST_HOUR_IST`, `MAX_WORKERS` (default 3), `MAX_ALERTS` (default 40), `RUNNER` (`self-hosted` if GitHub's IPs get blocked). Groups and thresholds live in `bot/config.json`.

Local run: `cp .env.example .env`, then `node bot/run.js --dry-run` (prints, sends nothing) or `node bot/run.js`. Use Node.js 22+ to match the project’s supported version; no `npm install` needed.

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

## Troubleshooting

- **Missing settings:** Add the named secrets under your fork’s **Settings → Secrets and variables → Actions**. A workflow can skip when its required secrets are missing; the live scanner also requires both Telegram values.
- **Amazon refuses the session (401/403) or returns a robot-check page:** Verify the Amazon Now session and delivery address on your own account, then refresh `AMAZON_COOKIE` if expired. Keep it private.
- **Scheduled runs do nothing:** Check that the repository variable `BOT_ENABLED` is `true`. A manual workflow run bypasses the scheduling gate.
