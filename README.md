<div align="center">
  <img src="favicon.svg" width="72" height="72" alt="" />
  <h1>Amazon Now Deals</h1>
  <p><strong>Find the biggest discounts in your Amazon Now delivery area.</strong></p>
  <p>A browser bookmarklet with price filters, unit comparisons, saved deals, and a shopping list.</p>
</div>

<p align="center">
  <img alt="Version 2.4.1" src="https://img.shields.io/badge/version-2.4.1-087448" />
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/stymrj/Amazon-Now-Deals" /></a>
  <a href="https://github.com/stymrj/Amazon-Now-Deals/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/stymrj/Amazon-Now-Deals" /></a>
  <a href="https://github.com/stymrj/Amazon-Now-Deals/commits/main/"><img alt="Last commit" src="https://img.shields.io/github/last-commit/stymrj/Amazon-Now-Deals" /></a>
</p>

<p align="center">
  <a href="https://satyamraj.in/Amazon-Now-Deals/#install"><strong>Open installer</strong></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-scanning-works">How scanning works</a> ·
  <a href="#faq--troubleshooting">Troubleshooting</a>
</p>

## Preview

<p align="center">
  <img src="docs/desktop.png" width="67%" alt="Light-mode desktop results grid with discount, price and brand filters" />
  <img src="docs/mobile.png" width="24%" alt="Light-mode mobile results with Scan, Filters and Sort in the bottom bar" />
</p>

> Screenshots use sample deals. Live prices and availability depend on your delivery location.

## Features

| Find deals | Compare and save |
| --- | --- |
| **Scan what you want.** Search Amazon Now by keyword, run Top discounts, or scan selected categories. | **Compare packs.** Sort by discount, rupees saved, price, or unit price for kg, litre, and piece. |
| **Set filters first.** Combine discount bands, price bands, categories, and brands; refine results without rescanning. | **Track prices.** Save products and see price drops, lowest-seen prices, and local price history when enough readings exist. |
| **See progress.** Results appear as pages arrive, and Scan details explains what each source returned and why it stopped. | **Plan a shop.** Keep quantities and totals in your shopping list, or export deals as CSV, JSON, or text. |
| **Use desktop or mobile.** Grid and list views, a mobile action bar, and light mode by default. Toggle dark mode in Tools. | **Get optional Telegram alerts.** Send new deals and price drops from your browser. The token is kept in memory for the current session only. |

## Install

| Option | Open | What to do |
| --- | --- | --- |
| **Desktop bookmarklet** | [Installer](https://satyamraj.in/Amazon-Now-Deals/#install) · [Copyable loader](https://satyamraj.in/Amazon-Now-Deals/dist/loader.txt) | Drag **Amazon Now Deals** onto your bookmarks bar. It loads the latest published version each time. |
| **Mobile bookmarklet** | [Installer](https://satyamraj.in/Amazon-Now-Deals/#install) · [Copyable loader](https://satyamraj.in/Amazon-Now-Deals/dist/loader.txt) | Tap **Copy auto-updating bookmark**, then paste it into a bookmark’s **URL** field. |
| **Userscript** | [Install userscript](https://satyamraj.in/Amazon-Now-Deals/dist/amazon-now-deals.user.js) | Open with Tampermonkey or Violentmonkey and confirm installation. |

[Watch the installation walkthrough (MP4)](https://satyamraj.in/PriceDrop-Hunter/media/install-demo.mp4).

**Saved an older bookmark?** Replace it once with the auto-updating bookmark. Open **Offline copy (does not auto-update)** on the installer only if you need the self-contained fallback.

## Quick start

1. **Open [Amazon Now](https://www.amazon.in/tez/browse/home) in your browser**, sign in, and set your delivery address. On mobile, paste the URL into the address bar if a link opens the Amazon app instead.
2. **Run Amazon Now Deals on that tab.** On desktop, click the bookmark. On Chrome mobile, type its name in the address bar and pick the starred bookmark suggestion. On Safari mobile, open the Bookmarks menu and tap it. If you installed the userscript, use the **Deals** button if the panel isn’t already open.
3. **Choose a preset or your own filters**, pick a sort, then press **Scan**. On mobile, **Filters** and **Sort** live in the bottom bar. On desktop, look above the results.
4. **Refine or rescan.** Select **Edit filters** to reopen scan setup, **Reset filters** if filters hide too much, or **Show more** after the first 120 matching cards. To look for a particular product, submit a query in the header; typing alone filters the current results.

Keyboard shortcuts: <kbd>/</kbd> search, <kbd>S</kbd> scan setup or stop, <kbd>Esc</kbd> close.

## How scanning works

| Mode | Where it looks | When to use it |
| --- | --- | --- |
| **Top discounts** | Amazon Now’s scoped search, with supported price and discount refinements. Each source stops at 20 pages, when a discount-sorted page falls entirely below the selected minimum, or when pagination ends or repeats. | Start here for a quick scan. **Grocery steals** (70%+ under ₹50) is the default preset for a new setup; **Biggest discounts** (80%+) and **Wider search** (50%+ at any price) offer alternatives. |
| **Auto search** | Up to 56 everyday searches plus your own words, one after another, sorted by discount. Two pages each at most. | Finding deals on things you actually buy. |
| **Deep scan** | Only the Amazon Now aisles you select (up to 98). Category pagination uses the available cursors; price and discount filtering happens locally. | Search particular categories or cover more of the catalogue. Aisle pages are not ordered by discount, so this mode does not stop early based on the discounts on one page. |

Scans run up to four requests in parallel and back off when Amazon rate-limits requests. **Scan details** shows pages, parsed and kept counts, and why each source stopped. A scoped search can show **Unverified** results if Amazon omits its product-level markers; check the item on Amazon Now before buying. The browser tool uses your signed-in Amazon session and keeps your preferences, list, and history in your browser.

## Telegram alerts

**From the browser:** create a bot with [@BotFather](https://t.me/BotFather), open the bot chat and press **Start**, then get your chat ID. In the panel, open **Telegram** (in **Tools** on mobile), enter your token and chat ID, run **Send test**, and enable alerts. Deals are sent again only if they get cheaper. The userscript can send alerts if the store blocks direct requests from the bookmarklet.

**Self-hosted:** Run a public, long-polling bot with Node.js 22+, or schedule a private alert bot via GitHub Actions. The public bot has `/top`, `/setmin`, `/categories`, `/start`, and `/stop`; all results reflect the owner’s delivery area. [Read the full setup guide](docs/telegram.md) for secrets, dry runs, Docker, systemd, and PM2.

## FAQ & troubleshooting

| Question | What to try |
| --- | --- |
| **Why am I seeing an old layout?** | Check the **version badge** in the header. The loader fetches the current build each time you run it. If you see **Update available**, choose **Reload** to replace the panel in this tab. If you saved an older full-code or toggle-only hosted bookmark, replace it once with the current loader from the installer. |
| **How do I change delivery location?** | Click **Delivering to …** or **Set location** in the panel header. If Amazon’s picker isn’t available, use the address link. Reopen the panel and rescan for the new location. If the Brand ID is missing, reload Amazon Now or enter the correct ID in **Tools**. The tool does not infer an outlet name from a pincode. |
| **Why are there zero deals or a 503?** | Confirm Amazon Now shows stock in the same browser tab with your signed-in account and delivery address. Complete any verification and retry. Try **Reset filters**, a wider preset, or **Deep scan** if scoped search results are unverified. |
| **What should I send in a bug report?** | Include the build badge and **Scan details**. **Tools → Copy debug report** gives request status, counts, and active filters, and may include your delivery pincode and Brand ID. It redacts search terms and keeps only the tag structure of the empty HTML preview. Review it before sharing. Never share your cookies or Telegram token. |
| **Can I rely on the displayed prices or stock?** | No. Amazon’s endpoints are undocumented and can change. Confirm price, availability, and delivery in Amazon Now before buying. |

## Contributing

Issues and focused pull requests are welcome. Include reproduction steps or a sanitized fixture when changing Amazon parsing or scan behavior. **Tools → Self-test** runs the browser parser checks without fetching live stock.

The browser app lives in [`src/deals.js`](src/deals.js), the installer template in [`src/index.tpl.html`](src/index.tpl.html), and the Telegram backend in [`bot/`](bot/). Category and price-bracket audits are in [`scripts/`](scripts/). After changing browser code, rebuild the generated bundles and installer:

```sh
npm run build
npm test
```

## License

[MIT](LICENSE). The fetch layer adapts MIT-licensed code; see the source and license for attribution. This is an independent project and is **not affiliated with or endorsed by Amazon**.

Made by [Satyam Raj](https://www.linkedin.com/in/satyamraj1).
