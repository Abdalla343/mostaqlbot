/**
 * scraper.js
 * -----------------------------------------------------------------------
 * All Playwright browser-automation logic lives here:
 *   - launching/reusing a headless Chromium browser
 *   - navigating to the Mostaql "latest development projects" page
 *   - waiting for real content (and detecting Cloudflare interstitials)
 *   - extracting structured project data from the DOM
 *   - (optionally) visiting a single project's detail page to read its
 *     exact budget, used only for brand-new projects before notifying.
 * -----------------------------------------------------------------------
 *
 * NOTE ON SELECTORS: Mostaql (like most sites) can change its CSS class
 * names at any time, which is the #1 reason scrapers silently break.
 * To make this resilient, extraction is primarily driven by matching the
 * *href pattern* of project links (`/project/<id>-<slug>`) rather than
 * brittle class names, then reading the text around each link. If Mostaql
 * changes its markup significantly, adjust the selectors in
 * `extractProjectsFromPage()` below — that is the only place you'll need
 * to touch.
 */

import { chromium } from 'playwright';
import { log } from './logger.js';

const PROJECT_LINK_REGEX = /\/project\/(\d+)-[^/?#]*$/;

/**
 * Launches a single shared headless Chromium browser instance.
 * Reused across polling cycles for efficiency; index.js is responsible
 * for closing it on shutdown.
 */
export async function launchBrowser() {
  const headless = process.env.HEADLESS !== 'false';
  log.info(`Launching Chromium (headless=${headless})...`);

  const browser = await chromium.launch({
    headless,
    args: ['--disable-blink-features=AutomationControlled']
  });

  return browser;
}

/**
 * Creates a fresh browser context + page with a realistic user agent,
 * to reduce the chance of being served a bot-challenge page.
 */
async function newPage(browser) {
  const context = await browser.newContext({
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    viewport: { width: 1366, height: 900 },
    locale: 'ar-EG'
  });
  const page = await context.newPage();
  return { context, page };
}

/**
 * Detects common Cloudflare "please wait" / challenge interstitials so the
 * caller can retry instead of parsing a bogus empty page.
 * @param {import('playwright').Page} page
 */
async function isCloudflareChallenge(page) {
  try {
    const title = (await page.title()) || '';
    const bodyText = (await page.locator('body').innerText().catch(() => '')) || '';

    const signals = [
      'Just a moment',
      'Checking your browser',
      'cf-browser-verification',
      'DDoS protection by Cloudflare',
      'Attention Required! | Cloudflare'
    ];

    return signals.some(
      (signal) =>
        title.toLowerCase().includes(signal.toLowerCase()) ||
        bodyText.toLowerCase().includes(signal.toLowerCase())
    );
  } catch {
    return false;
  }
}

/**
 * Extracts the list of projects currently rendered on the page.
 * Runs inside the browser context via page.evaluate for speed.
 * @param {import('playwright').Page} page
 */
async function extractProjectsFromPage(page) {
  const raw = await page.evaluate(() => {
    // Grab every anchor that points to a real project detail page
    // (excludes "مشروع مماثل" template links and register/favorite links).
    const anchors = Array.from(document.querySelectorAll('a[href*="/project/"]')).filter(
      (a) => /\/project\/\d+-/.test(a.getAttribute('href') || '') && !a.href.includes('template=')
    );

    // De-duplicate by href, keeping the first (title) anchor for each project,
    // since Mostaql sometimes renders a second hidden/duplicate link per card.
    const seenHrefs = new Set();
    const results = [];

    for (const anchor of anchors) {
      const href = anchor.href;
      if (seenHrefs.has(href)) continue;

      const title = anchor.textContent.trim();
      if (!title) continue; // skip icon-only links with no title text

      seenHrefs.add(href);

      // Walk up the DOM to find a reasonably-sized container that holds
      // both the title and the surrounding metadata (time, bids, description).
      let container = anchor.closest('tr, li, .card, article, .media') || anchor.parentElement;
      // Climb a couple more levels if the immediate container is too small.
      let hops = 0;
      while (container && container.innerText.trim().length < 40 && container.parentElement && hops < 4) {
        container = container.parentElement;
        hops++;
      }

      const containerText = container ? container.innerText.replace(/\s+/g, ' ').trim() : '';

      results.push({ href, title, containerText });
    }

    return results;
  });

  // Post-process (regex parsing) outside the browser for maintainability.
  return raw.map((item) => parseProjectRow(item));
}

/**
 * Parses the raw text blob around a project link into structured fields.
 * @param {{href: string, title: string, containerText: string}} item
 */
function parseProjectRow(item) {
  const { href, title, containerText } = item;

  const idMatch = href.match(PROJECT_LINK_REGEX);
  const id = idMatch ? idMatch[1] : href;

  // Publishing time: Arabic relative time following "منذ" (e.g. "منذ 14 دقيقة").
  const timeMatch = containerText.match(/منذ\s+[^\n]*?(?=\s+\d+\s*(?:عرض|عروض|مشاهدة)|\s*$)/);
  const publishedAt = timeMatch ? timeMatch[0].trim() : 'Unknown';

  // Budget: look for currency patterns like "$100 - $500", "100 - 500 $",
  // "SR", "ريال", "دولار". Falls back to null if the listing doesn't show one
  // (Mostaql often only reveals the exact budget on the project detail page).
  const budgetMatch = containerText.match(
    /(\$\s?\d[\d,.]*(?:\s?-\s?\$?\s?\d[\d,.]*)?|\d[\d,.]*\s?-\s?\d[\d,.]*\s?\$|\d[\d,.]*\s?(?:ريال|دولار|SR|USD))/i
  );
  const budget = budgetMatch ? budgetMatch[0].trim() : null;

  // Short description: strip the title and the metadata bits out of the
  // container text, leaving whatever body text remains (best-effort).
  let description = containerText.replace(title, '').trim();
  if (publishedAt !== 'Unknown') description = description.replace(publishedAt, '').trim();
  // Trim obvious UI noise words that leak in from buttons/links.
  description = description
    .replace(/مشروع مماثل|أضف إلى المفضلة|تبليغ عن محتوى/g, '')
    .replace(/\d+\s*(?:عرض|عروض|مشاهدة)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (description.length > 300) description = description.slice(0, 300).trim() + '...';

  return {
    id,
    title,
    url: href,
    budget,
    publishedAt,
    description: description || null
  };
}

/**
 * Navigates to the target URL, waits for real content to render, and
 * extracts the current list of projects. Retries automatically on
 * transient failures (network hiccups, Cloudflare interstitials, etc).
 *
 * @param {import('playwright').Browser} browser
 * @param {string} targetUrl
 * @param {number} maxRetries
 * @returns {Promise<Array<object>>}
 */
export async function scrapeProjectList(browser, targetUrl, maxRetries = 3) {
  let lastError = null;

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    let context;
    let page;
    try {
      ({ context, page } = await newPage(browser));

      log.info(`Navigating to ${targetUrl} (attempt ${attempt}/${maxRetries})...`);
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });

      // Wait for the network to settle and give any client-side rendering
      // (or Cloudflare challenge) a moment to resolve.
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {
        log.warn('networkidle timeout reached — continuing anyway.');
      });

      if (await isCloudflareChallenge(page)) {
        log.warn('Cloudflare challenge page detected. Waiting and retrying...');
        await page.waitForTimeout(5000);
        if (await isCloudflareChallenge(page)) {
          throw new Error('Still stuck behind a Cloudflare challenge after waiting.');
        }
      }

      // Wait specifically for at least one REAL project detail link to appear
      // (href matching /project/<numeric-id>-<slug>). We deliberately avoid a
      // loose 'a[href*="/project/"]' selector here: Mostaql's sidebar contains
      // a hidden "/project/create" link that matches that loose pattern but is
      // never visible, which made waitForSelector time out even when the
      // actual project list had already rendered.
      await page.waitForFunction(
        () => document.querySelectorAll('a[href*="/project/"]').length > 0 &&
          Array.from(document.querySelectorAll('a[href*="/project/"]')).some((a) =>
            /\/project\/\d+-/.test(a.getAttribute('href') || '')
          ),
        { timeout: 15000 }
      );

      const projects = await extractProjectsFromPage(page);

      if (projects.length === 0) {
        throw new Error('Page loaded but no projects were found — markup may have changed.');
      }

      log.success(`Extracted ${projects.length} project(s) from the listing page.`);
      return projects;
    } catch (err) {
      lastError = err;
      log.error(`Scrape attempt ${attempt}/${maxRetries} failed: ${err.message}`);
      if (attempt < maxRetries) {
        const backoffMs = 3000 * attempt;
        log.info(`Retrying in ${backoffMs / 1000}s...`);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    } finally {
      if (context) await context.close().catch(() => {});
    }
  }

  throw lastError || new Error('Unknown scraping failure.');
}

/**
 * Visits a single project's detail page to try to read a more precise
 * budget figure. Used sparingly (only for brand-new projects) so it
 * doesn't slow down the main 20s polling loop. Fails gracefully.
 *
 * @param {import('playwright').Browser} browser
 * @param {string} projectUrl
 * @returns {Promise<string|null>}
 */
export async function fetchProjectBudgetDetail(browser, projectUrl) {
  let context;
  try {
    let page;
    ({ context, page } = await newPage(browser));

    await page.goto(projectUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForTimeout(1000);

    const bodyText = await page.locator('body').innerText().catch(() => '');
    const budgetMatch = bodyText.match(
      /(\$\s?\d[\d,.]*(?:\s?-\s?\$?\s?\d[\d,.]*)?|\d[\d,.]*\s?-\s?\d[\d,.]*\s?\$|\d[\d,.]*\s?(?:ريال|دولار|SR|USD))/i
    );

    return budgetMatch ? budgetMatch[0].trim() : null;
  } catch (err) {
    log.warn(`Could not fetch budget detail for ${projectUrl}: ${err.message}`);
    return null;
  } finally {
    if (context) await context.close().catch(() => {});
  }
}
