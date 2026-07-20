# Mostaql Project Monitor

A production-ready Node.js bot that watches the **latest development projects**
on [Mostaql](https://mostaql.com/projects?category=development&sort=latest)
and sends a Telegram notification the moment a new, matching project is
posted.

Built with **Playwright** (Chromium, headless), ES Modules, and a small,
dependency-free-ish architecture: one file per responsibility.

---

## Features

- 🔄 Runs continuously, re-checking every ~20 seconds (18-25s randomized jitter)
- 🕶️ Headless Chromium via Playwright, with a realistic user agent
- 🧠 Waits for real content to load, and detects/retries Cloudflare "please wait" pages
- 💾 Local JSON storage of seen project IDs — **no duplicate notifications, ever**
- 🙈 Silent first run — it learns the current state without spamming you
- 🎯 Configurable keyword / excluded-keyword / minimum-budget filtering (`config.js`)
- 📲 Clean, formatted Telegram messages
- 🎨 Colorized, timestamped console logs (chalk)
- ♻️ Automatic retries on scrape failure, and auto-restart on uncaught crashes
- 🧯 Graceful shutdown on `Ctrl+C` (closes the browser cleanly)

---

## Folder structure

```
project/
│
├── index.js            # Entry point: scheduler, filtering, orchestration
├── scraper.js           # Playwright logic: navigate, wait, extract projects
├── telegram.js           # Telegram Bot API notifications
├── storage.js            # Local JSON "seen projects" persistence
├── config.js             # Keywords / excludedKeywords / minimumBudget
├── logger.js              # Shared colorized, timestamped console logger
├── .env.example            # Template for BOT_TOKEN / CHAT_ID
├── package.json
├── data/
│   └── projects.json        # Auto-created/managed at runtime
└── README.md
```

---

## 1. Installation

Requires **Node.js 18+**.

```bash
# 1. Install dependencies
npm install

# 2. Install the Playwright Chromium browser binary
npx playwright install chromium
# (npm install already runs this automatically via the postinstall script,
#  but running it manually is a good sanity check, especially on Linux
#  where you may need: npx playwright install --with-deps chromium)
```

---

## 2. Configure Telegram

1. Create a bot with [@BotFather](https://t.me/BotFather) on Telegram and copy the **bot token**.
2. Get your **chat ID** (message [@userinfobot](https://t.me/userinfobot), or add the bot to a
   group/channel and use the `getUpdates` API to find the group's chat ID).
3. Copy the env template and fill in your values:

```bash
cp .env.example .env
```

```ini
BOT_TOKEN=123456789:AAAA-your-telegram-bot-token-here
CHAT_ID=123456789
HEADLESS=true
```

---

## 3. Configure filtering

Edit `config.js` to control which new projects actually trigger a
notification:

```js
export const config = {
  keywords: ['node', 'react', 'api', 'automation', ...],
  excludedKeywords: ['logo design', 'ترجمة', ...],
  minimumBudget: 0,
  // ...
};
```

- `keywords`: at least one must appear in the title or description (case-insensitive). Leave `[]` to match everything.
- `excludedKeywords`: if any appear, the project is skipped — even if a keyword matched.
- `minimumBudget`: numeric floor. Projects with an unreadable/unlisted budget are **allowed through** rather than silently dropped (Mostaql doesn't always show a budget in the listing; the bot makes one extra request to the project's detail page to try to read it before deciding).

---

## 4. Run it

```bash
npm start
```

or directly:

```bash
node index.js
```

On the **very first run**, the bot scrapes the current listing, saves every
project ID it sees into `data/projects.json`, and sends **no** notifications
— this is the intended "baseline" behavior. From the second cycle onward,
only genuinely new projects (and ones that pass your `config.js` filters)
will trigger a Telegram message.

Stop it anytime with `Ctrl+C` — it shuts down gracefully, closing the
browser cleanly before exiting.

---

## Telegram message format

```
🚀 New Mostaql Project

Title:
{title}

Budget:
{budget}

Published:
{time}

Link:
{url}
```

---

## Design notes

- **Why `setTimeout` self-scheduling instead of `node-cron`?** Cron is great
  for fixed wall-clock schedules (e.g. "every day at 9am"), but this bot
  needs a *randomized* interval (18-25s) and must never let two scraping
  cycles overlap if one runs long. A self-rescheduling `setTimeout` loop
  (queue the next run only after the current one finishes) satisfies both
  requirements more directly than a fixed cron expression would.
- **Selector resilience:** Mostaql's CSS class names can change at any time.
  Extraction is driven primarily by the `href` pattern of project links
  (`/project/<id>-<slug>`) rather than specific class names, then parses
  the surrounding text with regex for time/budget/description. If Mostaql
  changes its markup drastically, `extractProjectsFromPage()` in
  `scraper.js` is the only place you should need to edit.
- **Budget extraction:** the listing page doesn't always expose a budget
  figure for every project. When it's missing, the bot makes a single,
  lightweight visit to that specific project's detail page (only for
  *brand-new* projects, not on every poll) to try to read it before
  applying `minimumBudget` filtering.

---

## Troubleshooting

- **"BOT_TOKEN and/or CHAT_ID are missing"** — make sure you copied
  `.env.example` to `.env` and filled in real values.
- **No projects extracted / "markup may have changed"** — Mostaql may have
  changed its HTML structure, or you're being served a Cloudflare
  challenge repeatedly. Try running with `HEADLESS=false` locally to watch
  what the browser sees.
- **Telegram send fails with 400/401** — double check the bot token and
  that the chat ID is correct (and that you've started a conversation with
  your bot at least once, or added it to the target group/channel).
