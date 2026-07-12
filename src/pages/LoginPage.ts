/**
 * LoginPage.ts
 * ─────────────────────────────────────────────────────────
 * Page Object Model for Naukri.com login flow.
 *
 * Flow:
 *  1. Navigate to login page
 *  2. Fill email / mobile number
 *  3. Click "Send OTP" (or "Get OTP")
 *  4. *** PAUSE — user manually enters OTP in the browser ***
 *  5. Wait for successful login detection (profile icon visible)
 *  6. Save browser storage state for session reuse
 */

import { Page, BrowserContext } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import {
  randomDelay,
  shortDelay,
  longDelay,
  captureScreenshot,
  waitForPageReady,
  dismissPopups,
  safeClick,
} from '../utils/helpers';
import { logger } from '../utils/logger';

export class LoginPage {
  private readonly page:    Page;
  private readonly context: BrowserContext;

  // ── Locators ─────────────────────────────────────────
  // Using multiple fallback selectors for resilience against Naukri UI changes
  private readonly loginLinkSelectors = [
    '#login_Layer',
    'a:has-text("Login")',
    '.nI-gNb-lg-rg a',
  ];

  private readonly emailInputSelectors = [
    'input[placeholder*="Email ID"]',
    'input[placeholder*="Username"]',
    '#usernameField',
    '.login-layer input[type="text"]',
  ];

  private readonly passwordInputSelectors = [
    'input[placeholder*="password" i]',
    '#passwordField',
    'input[type="password"]',
  ];

  private readonly continueButtonSelectors = [
    'button:has-text("Login")',
    'button[type="submit"]',
    '.login-layer button',
    'button:has-text("Send OTP")',
  ];

  /** Locators that confirm the user is logged in */
  private readonly loggedInIndicatorSelectors = [
    '.nI-gNb-DP-avatar',          // Avatar/profile icon
    '[class*="profile"] img',
    'a[title*="Profile"]',
    '.user-name',
    '[data-ga-track*="profile"]',
    'a[href*="/mnjuser/profile"]',
    '.view-profile-wrapper',
  ];

  constructor(page: Page, context: BrowserContext) {
    this.page    = page;
    this.context = context;
  }

  // ─────────────────────────────────────────────────────
  // PUBLIC METHODS
  // ─────────────────────────────────────────────────────

  /**
   * Full manual-OTP login flow:
   *  - Navigates, fills credentials, pauses for OTP
   *  - Returns true if login was detected as successful
   */
  async loginWithOTP(email: string, otpTimeoutMs: number = 120_000): Promise<boolean> {
    logger.section('NAUKRI LOGIN — MANUAL OTP FLOW');

    try {
      await this.navigateToLogin();
      await this.fillEmail(email);
      await this.clickContinueOrSendOTP();

      logger.info('⏳  OTP sent. Please enter the OTP in the browser window...');
      logger.info(`   Waiting up to ${otpTimeoutMs / 1000}s for manual OTP entry.`);

      const loggedIn = await this.waitForLoginSuccess(otpTimeoutMs);

      if (loggedIn) {
        logger.info('✅  Login successful!');
        await longDelay();
      } else {
        logger.error('❌  Login not detected within timeout.');
        await captureScreenshot(this.page, 'login_failed');
      }

      return loggedIn;
    } catch (err) {
      logger.error('Login flow error', err);
      await captureScreenshot(this.page, 'login_error');
      throw err;
    }
  }

  /**
   * Full password-based login flow.
   */
  async loginWithPassword(email: string, password: string): Promise<boolean> {
    logger.section('NAUKRI LOGIN — PASSWORD FLOW');

    try {
      await this.navigateToLogin();
      await this.fillEmail(email);
      await this.fillPassword(password);
      await this.clickContinueOrSendOTP();

      logger.info('Waiting for successful login detection...');
      const loggedIn = await this.waitForLoginSuccess(15_000);

      if (loggedIn) {
        logger.info('✅  Login successful!');
        await longDelay();
      } else {
        logger.error('❌  Login not detected within timeout.');
        await captureScreenshot(this.page, 'login_failed');
      }

      return loggedIn;
    } catch (err) {
      logger.error('Login flow error', err);
      await captureScreenshot(this.page, 'login_error');
      throw err;
    }
  }

  /**
   * Checks if the user is already logged in (e.g., via restored storage state).
   */
  async isLoggedIn(): Promise<boolean> {
    for (const selector of this.loggedInIndicatorSelectors) {
      try {
        const el = this.page.locator(selector).first();
        if (await el.isVisible({ timeout: 3000 })) {
          logger.info(`Already logged in — detected via: ${selector}`);
          return true;
        }
      } catch {
        // Not visible — try next
      }
    }
    return false;
  }

  /**
   * Saves the current browser storage state (cookies + localStorage)
   * to a JSON file for session reuse in subsequent runs.
   */
  async saveStorageState(filePath: string): Promise<void> {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    await this.context.storageState({ path: filePath });
    logger.info(`Storage state saved to: ${filePath}`);
  }

  // ─────────────────────────────────────────────────────
  // PRIVATE HELPERS
  // ─────────────────────────────────────────────────────

  private async navigateToLogin(): Promise<void> {
    logger.info('Navigating to Naukri login page...');
    await this.page.goto('https://www.naukri.com/nlogin/login', { waitUntil: 'domcontentloaded' });
    await waitForPageReady(this.page);
    await longDelay();
    await dismissPopups(this.page);

    const currentUrl = this.page.url();
    // Naukri sometimes redirects direct /nlogin/login traffic to the homepage.
    // If we land on the homepage, we must click the Login button to open the modal.
    if (currentUrl === 'https://www.naukri.com/' || currentUrl.includes('naukri.com/?')) {
      logger.info('Redirected to homepage. Clicking Login button to open modal...');
      try {
        const loginBtn = this.page.locator('#login_Layer, a:has-text("Login")').first();
        await safeClick(loginBtn, 'Login Button');
        await longDelay(); // wait for modal to open
      } catch (error) {
        logger.warn('Could not click the Login link on the home page!', error);
        throw new Error('Failed to open login modal on the homepage.');
      }
    }
  }

  private async fillEmail(email: string): Promise<void> {
    logger.info(`Entering email/mobile: ${email}`);
    await randomDelay(500, 1000);

    for (const selector of this.emailInputSelectors) {
      try {
        const el = this.page.locator(selector).first();
        await el.waitFor({ state: 'visible', timeout: 3000 });
        await el.clear();
        // Type character by character with random delay to mimic human
        await el.pressSequentially(email, { delay: 80 });
        logger.debug(`Filled email using: ${selector}`);
        await shortDelay();
        return;
      } catch {
        // Try next
      }
    }

    throw new Error('Could not locate email/mobile input field on login page.');
  }

  private async fillPassword(password: string): Promise<void> {
    logger.info('Entering password');
    await randomDelay(300, 800);

    for (const selector of this.passwordInputSelectors) {
      try {
        const el = this.page.locator(selector).first();
        await el.waitFor({ state: 'visible', timeout: 3000 });
        await el.clear();
        await el.pressSequentially(password, { delay: 60 });
        logger.debug(`Filled password using: ${selector}`);
        await shortDelay();
        return;
      } catch {
        // Try next
      }
    }

    logger.warn('Could not locate password input field on login page. It might be hidden or on the next step.');
  }

  private async clickContinueOrSendOTP(): Promise<void> {
    logger.info('Clicking Continue / Send OTP button...');
    await randomDelay(600, 1200);

    for (const selector of this.continueButtonSelectors) {
      try {
        const el = this.page.locator(selector).first();
        await el.waitFor({ state: 'visible', timeout: 3000 });
        await el.click();
        logger.debug(`Clicked continue button: ${selector}`);
        await longDelay();
        return;
      } catch {
        // Try next
      }
    }

    // Fallback: press Enter in case button is not found
    logger.warn('Continue button not found — pressing Enter as fallback');
    await this.page.keyboard.press('Enter');
    await longDelay();
  }

  /**
   * Polls for login success indicators for up to [timeoutMs] milliseconds.
   * This long wait is intentional — the user needs time to receive and enter OTP.
   */
  private async waitForLoginSuccess(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
      for (const selector of this.loggedInIndicatorSelectors) {
        try {
          const el = this.page.locator(selector).first();
          if (await el.isVisible({ timeout: 2000 })) {
            return true;
          }
        } catch {
          // Not yet visible
        }
      }

      // Also check URL — Naukri redirects to / or /mnjuser/homepage after login
      const url = this.page.url();
      if (url.includes('/mnjuser/') || url.includes('naukri.com/#')) {
        logger.debug(`Login detected via URL: ${url}`);
        return true;
      }

      await new Promise(resolve => setTimeout(resolve, 2000)); // Poll every 2s
    }

    return false;
  }
}
