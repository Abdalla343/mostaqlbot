/**
 * index.js
 * -----------------------------------------------------------------------
 * Entry point. Wires together the scraper, storage, filter and Telegram
 * modules into a continuously-running monitor:
 *
 *   1. Launch a headless Playwright browser (once).
 *   2. Every ~20s (with jitter), scrape the latest Mostaql dev projects.
 *   3. Diff against data/projects.json to find brand-new projects.
 *   4. Apply config.js keyword/budget filters.
 *   5. Send a Telegram message for each project that passes the filters.
 *   6. Repeat forever until Ctrl+C (graceful shutdown).
 * -----------------------------------------------------------------------
 */

import 'dotenv/config';
import { log } from './logger.js';
import { config } from './config.js';
import { launchBrowser, scrapeProjectList, fetchProjectBudgetDetail } from './scraper.js';
import { getNewProjects } from './storage.js';
import { notifyNewProject } from './telegram.js';

const BOT_TOKEN = process.env.BOT_TOKEN;
const CHAT_ID = process.env.CHAT_ID;

if (!BOT_TOKEN || !CHAT_ID) {
  log.error('BOT_TOKEN and/or CHAT_ID are missing. Copy .env.example to .env and fill them in.');
  process.exit(1);
}

const telegramCreds = { botToken: BOT_TOKEN, chatId: CHAT_ID };



let browser = null;
let isShuttingDown = false;
let isCycleRunning = false;
let cycleTimer = null;

/**
 * Parses a free-text budget string (e.g. "$100 - $500", "300 ريال") into a
 * single numeric value used for the minimumBudget comparison. Uses the
 * LOWER bound of a range (conservative) or the single number found.
 * Returns null if nothing numeric can be parsed.
 */
function parseBudgetToNumber(budgetText) {
  if (!budgetText) return null;
  const numbers = budgetText.match(/\d[\d,.]*/g);
  if (!numbers || numbers.length === 0) return null;
  const cleaned = numbers.map((n) => parseFloat(n.replace(/,/g, '')));
  return Math.min(...cleaned);
}

/**
 * Applies the config.js keyword / excludedKeyword / minimumBudget rules to
 * a single project. Returns true if it should be notified.
 */
function passesFilters(project) {
  const haystack = `${project.title} ${project.description || ''}`.toLowerCase();

  const hasKeyword =
    config.keywords.length === 0 ||
    config.keywords.some((kw) => haystack.includes(kw.toLowerCase()));

  if (!hasKeyword) return false;

  const hasExcluded = config.excludedKeywords.some((kw) => haystack.includes(kw.toLowerCase()));
  if (hasExcluded) return false;

  if (config.minimumBudget && config.minimumBudget > 0) {
    const numericBudget = parseBudgetToNumber(project.budget);
    // If we truly can't determine a budget, don't block the notification —
    // we'd rather over-notify than silently miss a good lead.
    if (numericBudget !== null && numericBudget < config.minimumBudget) {
      return false;
    }
  }

  return true;
}

/**
 * Runs one full monitoring cycle: scrape -> diff -> filter -> notify.
 * Any error is caught here so the outer scheduler keeps running.
 */
async function runCycle() {
  
  if (isCycleRunning) {
    log.warn('Previous cycle still running — skipping this tick.');
    return;
  }
  isCycleRunning = true;

  try {
    log.info('Starting monitoring cycle...');
    const projects = await scrapeProjectList(browser, config.targetUrl);

    const newProjects = await getNewProjects(projects);

    if (newProjects.length === 0) {
      log.info('No new projects since last check.');
      return;
    }

    log.success(`Found ${newProjects.length} new project(s). Applying filters...`);

    for (const project of newProjects) {
      try {
        // If the listing didn't expose a budget, try the detail page once
        // (cheap: only happens for genuinely new projects, not every poll).
        if (!project.budget) {
          project.budget = await fetchProjectBudgetDetail(browser, project.url);
        }

        if (!passesFilters(project)) {
          log.info(`Skipped (filtered out): "${project.title}"`);
          continue;
        }

        log.info(`New matching project: "${project.title}" — notifying via Telegram...`);
        await notifyNewProject(project, telegramCreds);
      } catch (perProjectErr) {
        // Never let one bad project crash the whole cycle.
        log.error(`Failed to process project "${project.title}": ${perProjectErr.message}`);
      }
    }
  } catch (err) {
    log.error(`Monitoring cycle failed: ${err.message}`);
  } finally {
    isCycleRunning = false;
  }
}

/**
 * Computes the next delay in milliseconds using the configured base
 * interval plus a random jitter (bonus requirement: 18-25s randomized
 * spacing between requests).
 */
function nextDelayMs() {
  const { minSeconds, maxSeconds } = config.randomDelay;
  const jitter = Math.floor(Math.random() * (maxSeconds - minSeconds + 1)) + minSeconds;
  return jitter * 1000;
}

/**
 * Self-rescheduling loop (instead of setInterval) so that a slow/stuck
 * cycle can never overlap with the next one, and so each tick can use a
 * freshly randomized delay.
 */
function scheduleNextCycle() {
  if (isShuttingDown) return;
  const delay = nextDelayMs();
  log.debug(`Next check in ${delay / 1000}s.`);
  cycleTimer = setTimeout(async () => {
    await runCycle();
    scheduleNextCycle();
  }, delay);
}

/**
 * Graceful shutdown handler for Ctrl+C / SIGTERM.
 */
async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  log.warn(`Received ${signal}. Shutting down gracefully...`);
  if (cycleTimer) clearTimeout(cycleTimer);

  try {
    if (browser) {
      await browser.close();
      log.info('Browser closed.');
    }
  } catch (err) {
    log.error(`Error while closing browser: ${err.message}`);
  }

  log.success('Shutdown complete. Goodbye!');
  process.exit(0);
}

/**
 * Top-level bootstrap with auto-restart: if something outside the normal
 * per-cycle try/catch throws unexpectedly (e.g. the browser process
 * crashes entirely), we relaunch the whole monitor instead of dying.
 */
async function main() {
  log.info('=== Mostaql Project Monitor starting ===');
  log.info(`Target URL: ${config.targetUrl}`);
  log.info(`Polling every ~${config.pollIntervalSeconds}s (jitter ${config.randomDelay.minSeconds}-${config.randomDelay.maxSeconds}s).`);

  browser = await launchBrowser();

  // Run the first cycle immediately, then keep going on the jittered timer.
  await runCycle();
  scheduleNextCycle();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// Catch anything that slips past the inner error handling and auto-restart
// the whole process after a short delay, instead of exiting silently.
process.on('unhandledRejection', (reason) => {
  log.error(`Unhandled rejection: ${reason instanceof Error ? reason.stack : reason}`);
});

process.on('uncaughtException', async (err) => {
  log.error(`Uncaught exception: ${err.stack || err.message}`);
  log.warn('Attempting to recover by restarting the browser in 5s...');
  try {
    if (browser) await browser.close().catch(() => {});
  } catch {
    /* ignore */
  }
  setTimeout(() => {
    main().catch((fatalErr) => {
      log.error(`Fatal error on restart: ${fatalErr.stack || fatalErr.message}`);
      process.exit(1);
    });
  }, 5000);
});

main().catch((err) => {
  log.error(`Fatal startup error: ${err.stack || err.message}`);
  process.exit(1);
});
