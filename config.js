/**
 * config.js
 * -----------------------------------------------------------------------
 * Central place to tune WHICH projects trigger a Telegram notification.
 * Edit the arrays/values below — no other file needs to change.
 * -----------------------------------------------------------------------
 */

export const config = {
  // The page to monitor (development / programming category, sorted by latest).
  targetUrl: 'https://mostaql.com/projects?category=development&sort=latest',

  // How often to re-check the page, in seconds (base interval).
  pollIntervalSeconds: 20,

  // Bonus: random jitter range (in seconds) added to the base interval so
  // requests don't look perfectly robotic. Final delay = base + random(min,max).
  randomDelay: {
    minSeconds: 18,
    maxSeconds: 25
  },

  // A project is notified ONLY if its title or description contains AT LEAST
  // ONE of these keywords (case-insensitive). Leave empty [] to match everything.
  keywords: [
    'node',
    'node.js',
    'javascript',
    'react',
    'next.js',
    'api',
    'automation',
    'bot',
    'scraping',
    'python',
    'برمجة',
    'موقع',
    'تطبيق',
    'ويب',
    'website',
    'web app',
    'developer',
    'مبرمج'
  ],

  // A project is REJECTED if its title or description contains ANY of these
  // (case-insensitive), even if a keyword above matched.
  excludedKeywords: [
    'تصميم شعار',
    'logo design',
    'مقال',
    'ترجمة'
  ],

  // Minimum budget (in the currency shown on Mostaql, typically USD).
  // If the project's budget cannot be parsed, this filter is skipped
  // (the notification is allowed through) since we can't be sure it fails it.
  minimumBudget: 0
};

export default config;
