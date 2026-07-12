/**
 * auth.setup.ts
 * ─────────────────────────────────────────────────────────
 * One-time setup test that performs manual-OTP login and
 * saves the authenticated browser state to a JSON file.
 *
 * Run this ONCE to create the auth state:
 *   npx playwright test --project=setup
 *
 * After this, subsequent runs reuse the saved session via:
 *   storageState: './src/data/auth-state.json'
 *
 * The auth state includes cookies and localStorage, so you
 * won't need to log in again until the session expires.
 */

import * as fs from 'fs';
import { test as setup } from '@playwright/test';
import * as dotenv from 'dotenv';
import * as path from 'path';
import { LoginPage } from '../pages/LoginPage';
import { loadConfig } from '../utils/helpers';
import { logger } from '../utils/logger';

// Load env vars
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

setup('Authenticate and save storage state', async ({ browser }) => {
  logger.section('AUTH SETUP — Saving browser session');

  const config = loadConfig();

  let context;
  if (fs.existsSync(config.storageStatePath)) {
    context = await browser.newContext({ storageState: config.storageStatePath });
  } else {
    context = await browser.newContext();
  }
  const page = await context.newPage();

  const loginPage = new LoginPage(page, context);

  // ── Check if already logged in (session file already valid) ──
  await page.goto('https://www.naukri.com', { waitUntil: 'domcontentloaded' });
  const alreadyLoggedIn = await loginPage.isLoggedIn();

  if (alreadyLoggedIn) {
    logger.info('Session is still active — no need to re-login.');
  } else {
    logger.info('No active session — starting password login...');

    const success = await loginPage.loginWithPassword(config.email, config.password);

    if (!success) {
      throw new Error(
        'Login failed or timed out. '
        + 'Please check your credentials.'
      );
    }
  }

  // ── Save storage state ──────────────────────────────────────
  await loginPage.saveStorageState(config.storageStatePath);

  logger.info(`✅  Auth state saved to: ${config.storageStatePath}`);
  logger.info('   You can now run the main test without logging in again.');
});
