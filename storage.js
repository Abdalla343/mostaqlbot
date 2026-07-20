/**
 * storage.js
 * -----------------------------------------------------------------------
 * Handles persistence of "already seen" project URLs/IDs in a local JSON
 * file (data/projects.json). This is how we avoid sending duplicate
 * Telegram notifications across restarts of the script.
 * -----------------------------------------------------------------------
 */

import { promises as fs } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { log } from './logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'projects.json');

/**
 * Shape of the JSON file on disk:
 * {
 *   "initialized": true,
 *   "seenIds": ["1261038", "1261018", ...],
 *   "lastUpdated": "2026-07-20T12:00:00.000Z"
 * }
 */

/**
 * Ensures the data directory and file exist. If the file does not exist,
 * it is created with an empty, non-initialized state.
 */
async function ensureDataFile() {
  await fs.mkdir(DATA_DIR, { recursive: true });

  try {
    await fs.access(DATA_FILE);
  } catch {
    const initialState = {
      initialized: false,
      seenIds: [],
      lastUpdated: new Date().toISOString()
    };
    await fs.writeFile(DATA_FILE, JSON.stringify(initialState, null, 2), 'utf-8');
    log.info(`Created new storage file at ${DATA_FILE}`);
  }
}

/**
 * Reads and parses the JSON storage file, self-healing if it's corrupted.
 * @returns {Promise<{initialized: boolean, seenIds: string[], lastUpdated: string}>}
 */
export async function readState() {
  await ensureDataFile();

  try {
    const raw = await fs.readFile(DATA_FILE, 'utf-8');
    const parsed = JSON.parse(raw);

    // Defensive defaults in case the file was manually edited/corrupted.
    return {
      initialized: Boolean(parsed.initialized),
      seenIds: Array.isArray(parsed.seenIds) ? parsed.seenIds : [],
      lastUpdated: parsed.lastUpdated || new Date().toISOString()
    };
  } catch (err) {
    log.warn(`Storage file was corrupted or unreadable (${err.message}). Reinitializing.`);
    const freshState = { initialized: false, seenIds: [], lastUpdated: new Date().toISOString() };
    await fs.writeFile(DATA_FILE, JSON.stringify(freshState, null, 2), 'utf-8');
    return freshState;
  }
}

/**
 * Persists the given state to disk.
 * @param {{initialized: boolean, seenIds: string[]}} state
 */
export async function writeState(state) {
  const payload = {
    initialized: true,
    seenIds: state.seenIds,
    lastUpdated: new Date().toISOString()
  };
  await fs.writeFile(DATA_FILE, JSON.stringify(payload, null, 2), 'utf-8');
}

/**
 * Given the freshly scraped list of projects, figures out which ones are
 * brand new (not previously seen), updates the storage file, and returns
 * the new ones.
 *
 * On the very first run (storage not yet initialized), ALL scraped
 * projects are recorded as "seen" but NONE are returned as "new" — this
 * satisfies the "no notifications on first run" requirement.
 *
 * @param {Array<{id: string}>} projects
 * @returns {Promise<Array<{id: string}>>} newly discovered projects
 */
export async function getNewProjects(projects) {
  const state = await readState();
  const seenSet = new Set(state.seenIds);

  const isFirstRun = !state.initialized;

  const newProjects = isFirstRun ? [] : projects.filter((p) => !seenSet.has(p.id));

  // Merge all currently-scraped IDs into the seen set (cap the list size so
  // the file doesn't grow forever).
  for (const p of projects) {
    seenSet.add(p.id);
  }
  const MAX_STORED_IDS = 2000;
  let mergedIds = Array.from(seenSet);
  if (mergedIds.length > MAX_STORED_IDS) {
    mergedIds = mergedIds.slice(mergedIds.length - MAX_STORED_IDS);
  }

  await writeState({ initialized: true, seenIds: mergedIds });

  if (isFirstRun) {
    log.info(`First run detected. Initialized storage with ${projects.length} existing project(s). No notifications sent.`);
  }

  return newProjects;
}
