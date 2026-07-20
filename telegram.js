/**
 * telegram.js
 * -----------------------------------------------------------------------
 * Sends formatted "new project" notifications to a Telegram chat using
 * the Bot API. Reads BOT_TOKEN / CHAT_ID from environment variables
 * (populated from .env by dotenv in index.js).
 * -----------------------------------------------------------------------
 */

import fetch from 'node-fetch';
import { log } from './logger.js';

const TELEGRAM_API_BASE = 'https://api.telegram.org';

/**
 * Escapes characters that have special meaning in Telegram's Markdown
 * parser so project titles/descriptions can't break message formatting.
 */
function escapeMarkdown(text = '') {
  return String(text).replace(/([_*[\]()~`>#+\-=|{}.!])/g, '\\$1');
}

/**
 * Builds the notification text for a single project.
 * @param {{title: string, url: string, budget: string, publishedAt: string}} project
 */
export function formatProjectMessage(project) {
  const { title, url, budget, publishedAt } = project;

  return (
    `🚀 *New Mostaql Project*\n\n` +
    `*Title:*\n${escapeMarkdown(title)}\n\n` +
    `*Budget:*\n${escapeMarkdown(budget || 'Not specified')}\n\n` +
    `*Published:*\n${escapeMarkdown(publishedAt || 'Unknown')}\n\n` +
    `*Link:*\n${url}`
  );
}

/**
 * Sends a single message to the configured Telegram chat.
 * Retries once on transient network failure.
 *
 * @param {string} text - Markdown-formatted message text.
 * @param {{botToken: string, chatId: string}} creds
 */
export async function sendTelegramMessage(text, creds) {
  const { botToken, chatId } = creds;

  if (!botToken || !chatId) {
    log.error('Cannot send Telegram message: BOT_TOKEN or CHAT_ID is missing from environment.');
    return false;
  }

  const url = `${TELEGRAM_API_BASE}/bot${botToken}/sendMessage`;
  const body = {
    chat_id: chatId,
    text,
    parse_mode: 'Markdown',
    disable_web_page_preview: false
  };

  const MAX_ATTEMPTS = 2;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok || data.ok === false) {
        throw new Error(
          `Telegram API responded with status ${response.status}: ${data.description || 'Unknown error'}`
        );
      }

      log.success('Telegram notification sent.');
      return true;
    } catch (err) {
      log.error(`Telegram send attempt ${attempt}/${MAX_ATTEMPTS} failed: ${err.message}`);
      if (attempt < MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }

  log.error('Giving up on sending this Telegram notification after retries.');
  return false;
}

/**
 * Convenience wrapper: formats and sends a notification for one project.
 * @param {object} project
 * @param {{botToken: string, chatId: string}} creds
 */
export async function notifyNewProject(project, creds) {
  const text = formatProjectMessage(project);
  return sendTelegramMessage(text, creds);
}
