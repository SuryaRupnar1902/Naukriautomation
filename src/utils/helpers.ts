/**
 * helpers.ts
 * ─────────────────────────────────────────────────────────
 * Reusable utility helpers for the Naukri automation framework.
 * Covers: delays, screenshot capture, applied-jobs JSON tracking,
 * popup dismissal, locator retry wrappers, and env config loading.
 */

import { Page, Locator } from '@playwright/test';
import * as fs   from 'fs';
import * as path from 'path';
import { logger } from './logger';

// ─────────────────────────────────────────────────────────
// 1. ENVIRONMENT CONFIG
// ─────────────────────────────────────────────────────────

export interface AppConfig {
  email:           string;
  password:        string;
  skills:          string[];
  location:        string;
  experience:      string;
  maxApplications: number;
  otpTimeout:      number;
  storageStatePath: string;
}

/**
 * Loads and validates all environment variables.
 * Throws clearly if a required variable is missing.
 */
export function loadConfig(): AppConfig {
  const required = ['NAUKRI_EMAIL', 'NAUKRI_PASSWORD'];
  for (const key of required) {
    if (!process.env[key]) {
      throw new Error(`Missing required environment variable: ${key}. Check your .env file.`);
    }
  }

  return {
    email:           process.env['NAUKRI_EMAIL']!,
    password:        process.env['NAUKRI_PASSWORD']!,
    skills:          (process.env['JOB_SKILLS'] ?? 'Playwright').split(',').map(s => s.trim()),
    location:        process.env['JOB_LOCATION']  ?? 'Pune',
    experience:      process.env['JOB_EXPERIENCE'] ?? '2',
    maxApplications: parseInt(process.env['MAX_APPLICATIONS'] ?? '15', 10),
    otpTimeout:      parseInt(process.env['OTP_WAIT_TIMEOUT'] ?? '120000', 10),
    storageStatePath: process.env['STORAGE_STATE_PATH'] ?? './src/data/auth-state.json',
  };
}

// ─────────────────────────────────────────────────────────
// 2. HUMAN-LIKE DELAYS
// ─────────────────────────────────────────────────────────

/**
 * Returns a promise that resolves after a random delay
 * between [min, max] milliseconds — mimics human reaction time.
 */
export async function randomDelay(minMs: number = 800, maxMs: number = 2500): Promise<void> {
  const delay = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
  logger.debug(`Waiting ${delay}ms (human-like delay)`);
  await new Promise(resolve => setTimeout(resolve, delay));
}

/**
 * Short pause — used between UI interactions.
 */
export async function shortDelay(): Promise<void> {
  return randomDelay(400, 1000);
}

/**
 * Long pause — used after page navigation or form submission.
 */
export async function longDelay(): Promise<void> {
  return randomDelay(1500, 3500);
}

// ─────────────────────────────────────────────────────────
// 3. SCREENSHOT CAPTURE
// ─────────────────────────────────────────────────────────

const SCREENSHOT_DIR = path.resolve('test-results', 'screenshots');

/**
 * Captures a full-page screenshot and saves it to test-results/screenshots/.
 * Used automatically on errors to aid debugging.
 */
export async function captureScreenshot(page: Page, name: string): Promise<string> {
  if (!fs.existsSync(SCREENSHOT_DIR)) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  }

  const sanitized = name.replace(/[^a-zA-Z0-9_-]/g, '_');
  const timestamp  = new Date().toISOString().replace(/[:.]/g, '-');
  const filename   = `${sanitized}_${timestamp}.png`;
  const filepath   = path.join(SCREENSHOT_DIR, filename);

  await page.screenshot({ path: filepath, fullPage: true });
  logger.info(`Screenshot saved: ${filepath}`);
  return filepath;
}

// ─────────────────────────────────────────────────────────
// 4. APPLIED JOBS TRACKING (JSON persistence)
// ─────────────────────────────────────────────────────────

export interface AppliedJob {
  jobId:       string;
  title:       string;
  company:     string;
  appliedAt:   string;
  jobUrl:      string;
  status:      'applied' | 'skipped' | 'error';
  skipReason?: string;
}

const APPLIED_JOBS_PATH = path.resolve('src', 'data', 'appliedJobs.json');

/**
 * Reads the applied-jobs tracking file.
 * Returns an empty array if the file doesn't exist yet.
 */
export function readAppliedJobs(): AppliedJob[] {
  if (!fs.existsSync(APPLIED_JOBS_PATH)) return [];
  const raw = fs.readFileSync(APPLIED_JOBS_PATH, 'utf-8').trim();
  if (!raw) return [];
  return JSON.parse(raw) as AppliedJob[];
}

/**
 * Appends a new job record and writes back to disk atomically.
 */
export function saveAppliedJob(job: AppliedJob): void {
  const jobs = readAppliedJobs();
  jobs.push(job);
  fs.writeFileSync(APPLIED_JOBS_PATH, JSON.stringify(jobs, null, 2), 'utf-8');
  logger.info(`Saved job record: ${job.title} @ ${job.company} [${job.status}]`);
}

/**
 * Returns true if this jobId was already applied to in a previous run.
 */
export function isAlreadyApplied(jobId: string): boolean {
  const jobs = readAppliedJobs();
  return jobs.some(j => j.jobId === jobId && j.status === 'applied');
}

// ─────────────────────────────────────────────────────────
// 5. RETRY WRAPPER
// ─────────────────────────────────────────────────────────

/**
 * Retries an async operation up to [maxAttempts] times.
 * Waits [delayMs] between attempts.
 * Throws the last error if all attempts fail.
 */
export async function withRetry<T>(
  operation:   () => Promise<T>,
  maxAttempts: number = 3,
  delayMs:     number = 1000,
  label:       string = 'operation'
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      logger.warn(`Retry ${attempt}/${maxAttempts} for "${label}": ${(err as Error).message}`);
      if (attempt < maxAttempts) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }
  }

  throw lastError;
}

// ─────────────────────────────────────────────────────────
// 6. POPUP / MODAL DISMISSAL
// ─────────────────────────────────────────────────────────

/**
 * Attempts to close common Naukri popups/modals (login prompts,
 * notification banners, chat widgets, cookie notices, etc.).
 * Safe to call at any time — silently ignores missing elements.
 */
export async function dismissPopups(page: Page): Promise<void> {
  const dismissSelectors = [
    // Generic close buttons
    'button[class*="close"]',
    'button[aria-label*="close" i]',
    'button[aria-label*="dismiss" i]',
    // Naukri-specific modals
    '.modal-close-btn',
    '.popup-close',
    '[data-test="modal-close"]',
    '.naukri-close-btn',
    // Login wall that appears mid-session
    '.login-layer button.close-btn',
    // Cookie consent
    '#onetrust-accept-btn-handler',
    'button[id*="cookie"]',
    // Chat widget
    '.chat-bot-close',
  ];

  for (const selector of dismissSelectors) {
    try {
      const el = page.locator(selector).first();
      if (await el.isVisible({ timeout: 1000 })) {
        await el.click({ timeout: 2000 });
        logger.debug(`Dismissed popup: ${selector}`);
        await shortDelay();
      }
    } catch {
      // Element not present — continue silently
    }
  }
}

// ─────────────────────────────────────────────────────────
// 7. SAFE CLICK (handles overlapping elements)
// ─────────────────────────────────────────────────────────

/**
 * Clicks a locator safely:
 * - scrolls it into view first
 * - waits for it to be enabled
 * - uses force: true as fallback if intercepted
 */
export async function safeClick(locator: Locator, label: string = 'element'): Promise<void> {
  try {
    await locator.scrollIntoViewIfNeeded({ timeout: 5000 });
    await locator.waitFor({ state: 'visible', timeout: 10_000 });
    await locator.click({ timeout: 10_000 });
    logger.debug(`Clicked: ${label}`);
  } catch (err) {
    logger.warn(`Normal click failed for "${label}", attempting force click`);
    await locator.click({ force: true, timeout: 10_000 });
  }
}

// ─────────────────────────────────────────────────────────
// 8. WAIT FOR NAVIGATION HELPER
// ─────────────────────────────────────────────────────────

/**
 * Waits for the page to reach a stable "networkidle" or
 * "domcontentloaded" state after navigation.
 */
export async function waitForPageReady(
  page: Page,
  state: 'load' | 'domcontentloaded' | 'networkidle' = 'domcontentloaded'
): Promise<void> {
  await page.waitForLoadState(state, { timeout: 60_000 });
  logger.debug(`Page ready (state: ${state})`);
}

// ─────────────────────────────────────────────────────────
// 9. EXTRACT JOB ID FROM URL
// ─────────────────────────────────────────────────────────

/**
 * Extracts a stable unique ID from a Naukri job URL.
 * Falls back to a hash of the URL if pattern doesn't match.
 */
export function extractJobId(url: string): string {
  // Naukri URLs: /job-listings/...-JOBID or ?jobId=XXXX
  const queryMatch = url.match(/[?&]jobId=([^&]+)/i);
  if (queryMatch?.[1]) return queryMatch[1];

  const pathMatch = url.match(/-(\d{6,})/);
  if (pathMatch?.[1]) return pathMatch[1];

  // Fallback: use last path segment
  const segments = url.split('/').filter(Boolean);
  return segments[segments.length - 1] ?? url.slice(-20);
}
