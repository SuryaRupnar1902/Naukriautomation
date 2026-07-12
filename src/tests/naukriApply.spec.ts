/**
 * naukriApply.spec.ts
 * ─────────────────────────────────────────────────────────
 * Main Playwright test — orchestrates the full Naukri job
 * application automation flow.
 *
 * Flow:
 *  1. Load config from .env
 *  2. Verify login (via restored storage state or fresh OTP login)
 *  3. Navigate to job search results using configured filters
 *  4. Iterate pages, scraping job cards
 *  5. Apply to eligible jobs (Easy Apply / Apply only)
 *  6. Skip applied, external, or mandatory-field jobs
 *  7. Stop after MAX_APPLICATIONS successful applications
 *  8. Persist every outcome to appliedJobs.json
 *  9. Print a summary report at the end
 *
 * Run:
 *   npx playwright test --project=naukri-automation --headed
 */

import { test, expect } from '@playwright/test';
import * as dotenv from 'dotenv';
import * as path from 'path';

import { LoginPage }     from '../pages/LoginPage';
import { JobSearchPage } from '../pages/JobSearchPage';
import { ApplyPage }     from '../pages/ApplyPage';
import {
  loadConfig,
  randomDelay,
  longDelay,
  captureScreenshot,
  dismissPopups,
} from '../utils/helpers';
import { logger } from '../utils/logger';
import type { ApplicationResult } from '../pages/ApplyPage';

// ── Load environment variables ───────────────────────────
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

// ─────────────────────────────────────────────────────────
// TEST SUITE
// ─────────────────────────────────────────────────────────
test.describe('Naukri Job Application Automation', () => {

  // Extend timeout for the full automation run (30 minutes max)
  test.setTimeout(30 * 60 * 1000);

  test('Apply to jobs matching configured skills and location', async ({
    page,
    context,
  }) => {

    // ── 1. Load config ─────────────────────────────────
    const config = loadConfig();
    logger.section('NAUKRI AUTOMATION STARTING');
    logger.info('Configuration loaded:', {
      skills:          config.skills,
      location:        config.location,
      experience:      config.experience,
      maxApplications: config.maxApplications,
    });

    // ── 2. Initialise Page Objects ──────────────────────
    const loginPage     = new LoginPage(page, context);
    const jobSearchPage = new JobSearchPage(page);
    const applyPage     = new ApplyPage(page, context);

    // ── 3. Verify / establish login ─────────────────────
    logger.section('STEP 1 — LOGIN VERIFICATION');

    await page.goto('https://www.naukri.com', { waitUntil: 'domcontentloaded' });
    const isLoggedIn = await loginPage.isLoggedIn();

    if (!isLoggedIn) {
      logger.info('No active session found — initiating password login...');
      const loginSuccess = await loginPage.loginWithPassword(config.email, config.password);

      if (!loginSuccess) {
        await captureScreenshot(page, 'login_failure');
        throw new Error(
          '❌ Login failed. Ensure credentials are correct.'
        );
      }

      // Save state for future runs
      await loginPage.saveStorageState(config.storageStatePath);
    } else {
      logger.info('✅ Active session restored from storage state.');
    }

    // ── 4. Navigate to search results ──────────────────
    logger.section('STEP 2 — JOB SEARCH');

    let pageNumber    = 1;
    await jobSearchPage.navigateToSearchResults(
      config.skills,
      config.location,
      config.experience,
      pageNumber
    );

    const totalResults = await jobSearchPage.getTotalResultsCount();
    logger.info(`Total search results: ${totalResults}`);

    // ── 5. Application loop ─────────────────────────────
    logger.section('STEP 3 — APPLYING TO JOBS');

    // Tracking counters
    const results: ApplicationResult[] = [];
    let appliedCount  = 0;
    let skippedCount  = 0;
    let errorCount    = 0;
    let continueLoop  = true;

    while (continueLoop && appliedCount < config.maxApplications) {
      logger.info(`\n📄 Processing page ${pageNumber}...`);
      
      if (pageNumber > 1) {
        await jobSearchPage.navigateToSearchResults(
          config.skills,
          config.location,
          config.experience,
          pageNumber
        );
      }
      
      await dismissPopups(page);

      // Scrape job cards on current page
      const jobCards = await jobSearchPage.getJobCards();
      logger.info(`Jobs on page ${pageNumber}: ${jobCards.length}`);

      if (jobCards.length === 0) {
        logger.warn('No job cards found on this page — stopping.');
        break;
      }

      // ── Process each job card ─────────────────────
      for (const job of jobCards) {

        // Check global limit
        if (appliedCount >= config.maxApplications) {
          logger.info(`🎯 Reached max applications (${config.maxApplications}). Stopping.`);
          continueLoop = false;
          break;
        }

        // Skip already-applied jobs (from JSON history)
        if (job.isApplied) {
          logger.info(`  ⊘ Skip (already applied): ${job.title} @ ${job.company}`);
          skippedCount++;
          continue;
        }

        // Skip external-type jobs detected at card level
        if (job.applyType === 'external' || job.applyType === 'unknown') {
          logger.info(`  ⊘ Skip (no apply button): ${job.title} @ ${job.company}`);
          skippedCount++;
          continue;
        }

        // ── Apply ──────────────────────────────────
        await randomDelay(1200, 3000); // Human-like delay between applications

        const result = await applyPage.applyToJob(job);
        results.push(result);

        switch (result.status) {
          case 'applied':
            appliedCount++;
            logger.info(`  ✅ [${appliedCount}/${config.maxApplications}] Applied: ${result.title}`);
            break;
          case 'skipped':
            skippedCount++;
            logger.warn(`  ⊘ Skipped: ${result.title} — ${result.reason}`);
            break;
          case 'error':
            errorCount++;
            logger.error(`  ✗ Error: ${result.title} — ${result.error}`);
            break;
        }

        // Navigate back to search results
        await page.goBack({ waitUntil: 'domcontentloaded' }).catch(async () => {
          // If goBack fails, re-navigate to search page
          await jobSearchPage.navigateToSearchResults(
            config.skills,
            config.location,
            config.experience
          );
        });

        await longDelay();
        await dismissPopups(page);
      }

      // ── Pagination ──────────────────────────────────
      if (continueLoop && appliedCount < config.maxApplications) {
        const hasNextPage = await jobSearchPage.goToNextPage();
        pageNumber++;
        
        if (!hasNextPage) {
          logger.info('UI Pagination reached end. Stopping.');
          break;
        }
        await longDelay();
      }
    }

    // ── 6. Summary Report ───────────────────────────────
    logger.section('AUTOMATION COMPLETE — SUMMARY');
    logger.info(`Total Applied:  ${appliedCount}`);
    logger.info(`Total Skipped:  ${skippedCount}`);
    logger.info(`Total Errors:   ${errorCount}`);
    logger.info(`Pages Visited:  ${pageNumber}`);
    logger.info(`Results saved to: src/data/appliedJobs.json`);

    if (appliedCount > 0) {
      logger.info('\n🎉 Applied Jobs:');
      results
        .filter(r => r.status === 'applied')
        .forEach((r, i) => logger.info(`  ${i + 1}. ${r.title} @ ${r.company}`));
    }

    // ── 7. Assert minimum progress ──────────────────────
    // Soft assertion — warn but don't fail if 0 applications
    if (appliedCount === 0 && totalResults > 0) {
      logger.warn(
        '⚠️  No applications were submitted despite results being found. '
        + 'Check locators, login state, or Naukri UI changes.'
      );
    }

    // Verify login remained active throughout
    expect(await loginPage.isLoggedIn()).toBe(true);
  });
});
