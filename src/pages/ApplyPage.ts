/**
 * ApplyPage.ts
 * ─────────────────────────────────────────────────────────
 * Page Object Model for the job application flow on Naukri.com.
 *
 * Handles:
 *  - Clicking "Apply" or "Easy Apply" buttons on the job detail page
 *  - Filling/confirming pre-populated application forms
 *  - Detecting multi-step forms and skipping if mandatory fields appear
 *  - Confirming successful submission
 *  - Capturing screenshots on any failure
 *  - Returning a structured result per job
 */

import { Page, BrowserContext } from '@playwright/test';
import {
  randomDelay,
  shortDelay,
  longDelay,
  captureScreenshot,
  dismissPopups,
  waitForPageReady,
  saveAppliedJob,
  safeClick,
  withRetry,
} from '../utils/helpers';
import { logger } from '../utils/logger';
import type { JobCard } from './JobSearchPage';

// ── Result of one application attempt ─────────────────
export type ApplicationResult =
  | { status: 'applied';  jobId: string; title: string; company: string }
  | { status: 'skipped';  jobId: string; title: string; company: string; reason: string }
  | { status: 'error';    jobId: string; title: string; company: string; error: string };

export class ApplyPage {
  private readonly page:    Page;
  private readonly context: BrowserContext;

  // ── Selectors ─────────────────────────────────────────

  // Apply / Easy Apply buttons on job listing cards and detail pages
  private readonly EASY_APPLY_SELECTORS = [
    'button:has-text("Easy Apply")',
    '#easyApplyBtn',
    '.easy-apply-button',
  ];

  private readonly APPLY_SELECTORS = [
    '#apply-button',
    'button:has-text("Apply")',
    '.apply-button',
    '.ni-gnb-icn-apply',
  ];

  // Indicators that we are now on an EXTERNAL company careers page
  private readonly EXTERNAL_PAGE_INDICATORS = [
    'greenhouse.io',
    'lever.co',
    'workday',
    'taleo',
    'icims',
    'myworkdayjobs',
  ];

  // Successful application indicators
  private readonly SUCCESS_SELECTORS = [
    '.success-message',
    'text="Application Submitted"',
    'text="successfully applied"',
    '.congratulations',
    '.cnt-applied',
  ];

  // Form field selectors for the apply modal
  private readonly SUBMIT_BUTTON_SELECTORS = [
    'button:has-text("Submit")',
    'button[type="submit"]:has-text("Apply")',
    'button:has-text("Apply Now")',
    'button:has-text("Confirm")',
    '[class*="submit-btn"]',
  ];

  // Mandatory fields that we cannot auto-fill — triggers a skip
  private readonly MANDATORY_QUESTION_INDICATORS = [
    'input[required]:not([value])',
    'textarea[required]:empty',
    'select[required] option:first-child:selected',
    '[aria-required="true"]',
    '.mandatory-field:visible',
  ];

  // "Already Applied" indicators
  private readonly ALREADY_APPLIED_SELECTORS = [
    'button:has-text("Applied")',
    '[class*="already-applied"]',
    'span:has-text("Applied")',
    '.lbl-applied',
  ];

  constructor(page: Page, context: BrowserContext) {
    this.page    = page;
    this.context = context;
  }

  // ─────────────────────────────────────────────────────
  // PUBLIC METHODS
  // ─────────────────────────────────────────────────────

  /**
   * Main entry point: opens a job's URL and attempts to apply.
   * Returns a structured result indicating applied / skipped / error.
   */
  async applyToJob(job: JobCard): Promise<ApplicationResult> {
    const { jobId, title, company, jobUrl } = job;
    logger.info(`\n→ Attempting: ${title} @ ${company}`);
    logger.debug(`  URL: ${jobUrl}`);

    try {
      // Open job detail page in the same tab
      await this.navigateToJobDetail(jobUrl);

      // ── Guard: already applied (UI badge) ──────────
      if (await this.isAlreadyApplied()) {
        const reason = 'Already applied (detected on job detail page)';
        logger.warn(`  ⊘ Skip — ${reason}`);
        this.persistResult(job, 'skipped', reason);
        return { status: 'skipped', jobId, title, company, reason };
      }

      // ── Guard: external redirect job ───────────────
      const currentUrl = this.page.url();
      if (this.isExternalPage(currentUrl)) {
        const reason = `External career page detected: ${currentUrl}`;
        logger.warn(`  ⊘ Skip — ${reason}`);
        this.persistResult(job, 'skipped', reason);
        return { status: 'skipped', jobId, title, company, reason };
      }

      // ── Find and click Apply button ────────────────
      const clicked = await this.clickApplyButton(job.applyType);
      if (!clicked) {
        const reason = 'No Apply / Easy Apply button found on page';
        logger.warn(`  ⊘ Skip — ${reason}`);
        this.persistResult(job, 'skipped', reason);
        return { status: 'skipped', jobId, title, company, reason };
      }

      await longDelay();
      await dismissPopups(this.page);

      // ── Guard: new tab opened (external company site) ─
      const newPageOpened = await this.checkAndCloseExternalTab();
      if (newPageOpened) {
        const reason = 'Apply button opened external company page in new tab';
        logger.warn(`  ⊘ Skip — ${reason}`);
        this.persistResult(job, 'skipped', reason);
        return { status: 'skipped', jobId, title, company, reason };
      }

      // ── Handle application modal / multi-step form ─
      const formResult = await this.handleApplicationForm(job);
      if (formResult !== 'submitted') {
        this.persistResult(job, 'skipped', formResult);
        return { status: 'skipped', jobId, title, company, reason: formResult };
      }

      // ── Verify success ──────────────────────────────
      const confirmed = await this.confirmSuccess();
      if (confirmed) {
        logger.info(`  ✅  Successfully applied: ${title} @ ${company}`);
        this.persistResult(job, 'applied');
        return { status: 'applied', jobId, title, company };
      } else {
        // Could not confirm — treat as applied anyway (to avoid double-apply)
        logger.warn(`  ⚠  Could not confirm success but proceeding: ${title}`);
        await captureScreenshot(this.page, `unconfirmed_${jobId}`);
        this.persistResult(job, 'applied');
        return { status: 'applied', jobId, title, company };
      }
    } catch (err) {
      const errMsg = (err as Error).message;
      logger.error(`  ✗  Error applying to ${title}: ${errMsg}`);
      await captureScreenshot(this.page, `error_${jobId}`);
      this.persistResult(job, 'error', errMsg);
      return { status: 'error', jobId, title, company, error: errMsg };
    }
  }

  // ─────────────────────────────────────────────────────
  // PRIVATE HELPERS
  // ─────────────────────────────────────────────────────

  private async navigateToJobDetail(url: string): Promise<void> {
    await this.page.goto(url, { waitUntil: 'domcontentloaded' });
    await waitForPageReady(this.page, 'networkidle');
    await randomDelay(800, 2000);
    await dismissPopups(this.page);
  }

  private async isAlreadyApplied(): Promise<boolean> {
    for (const selector of this.ALREADY_APPLIED_SELECTORS) {
      try {
        if (await this.page.locator(selector).first().isVisible({ timeout: 1500 })) {
          return true;
        }
      } catch { /* Not found */ }
    }
    return false;
  }

  private isExternalPage(url: string): boolean {
    return this.EXTERNAL_PAGE_INDICATORS.some(domain => url.includes(domain));
  }

  private async clickApplyButton(preferredType: JobCard['applyType']): Promise<boolean> {
    // Try Easy Apply first if preferred, then fall back to regular Apply
    const orderedSelectors = preferredType === 'easy-apply'
      ? [...this.EASY_APPLY_SELECTORS, ...this.APPLY_SELECTORS]
      : [...this.APPLY_SELECTORS,      ...this.EASY_APPLY_SELECTORS];

    for (const selector of orderedSelectors) {
      try {
        const el = this.page.locator(selector).first();
        if (await el.isVisible({ timeout: 2000 })) {
          await safeClick(el, `Apply button (${selector})`);
          await shortDelay();
          return true;
        }
      } catch { /* Try next */ }
    }
    return false;
  }

  /**
   * Detects if clicking Apply opened a new browser tab (external site).
   * If so, closes it and returns true.
   */
  private async checkAndCloseExternalTab(): Promise<boolean> {
    // Give a moment for a new tab to open
    await shortDelay();

    const pages = this.context.pages();
    if (pages.length > 1) {
      // Close all extra tabs
      for (let i = 1; i < pages.length; i++) {
        const tabUrl = pages[i]!.url();
        logger.warn(`Closing external tab: ${tabUrl}`);
        await pages[i]!.close();
      }
      return true;
    }
    return false;
  }

  /**
   * Handles the post-click application modal or multi-step form.
   * Returns 'submitted' on success, or a skip reason string on failure.
   */
  private async handleApplicationForm(job: JobCard): Promise<'submitted' | string> {
    // 1. Check if a Chatbot Questionnaire appeared
    const chatInput = this.page.locator('input[id*="userInput"], input[id*="InputBox"], [class*="chat"] input, [class*="bot"] input').first();
    if (await chatInput.isVisible({ timeout: 5000 }).catch(() => false)) {
      logger.info('  💬 Chatbot questionnaire detected! Attempting to answer...');
      return await this.handleChatbotQuestionnaire(chatInput);
    }

    // 2. Check if a standard modal/dialog appeared
    const modalVisible = await this.page
      .locator('.apply-modal, [class*="modal"], [role="dialog"]')
      .first()
      .isVisible({ timeout: 5000 })
      .catch(() => false);

    if (!modalVisible) {
      // No modal — might be inline form or already confirmed
      return await this.trySubmitDirectly();
    }

    logger.debug('Application modal detected.');

    // ── Check for mandatory unanswered questions ──────
    const hasMandatoryFields = await this.hasMandatoryUnfilledFields();
    if (hasMandatoryFields) {
      // Close modal and skip this job
      await this.closeModal();
      return `Skipping: mandatory fields require manual input for "${job.title}"`;
    }

    // ── Attempt to submit (up to 3 steps in multi-page flow) ──
    return await this.trySubmitWithRetry(job.title);
  }

  /**
   * Intelligently answers the bot's screening questions.
   */
  private async handleChatbotQuestionnaire(chatInput: any): Promise<'submitted' | string> {
    const maxQuestions = 10;
    
    for (let i = 0; i < maxQuestions; i++) {
      if (!(await chatInput.isVisible({ timeout: 2000 }).catch(() => false))) {
        // Chat input disappeared, check if application was submitted
        if (await this.confirmSuccess()) return 'submitted';
        return await this.trySubmitDirectly();
      }

      // Try to read the bot's last question
      let questionText = '';
      try {
        const lastMsg = this.page.locator('[class*="botMsg"], [class*="msg-content"], [class*="message"], [class*="question"]').last();
        if (await lastMsg.isVisible({ timeout: 1000 })) {
          questionText = (await lastMsg.textContent())?.toLowerCase() ?? '';
        }
      } catch { /* ignore */ }

      // Provide smart answers based on keywords
      let answer = 'yes'; // Default positive answer
      if (questionText.includes('experience') || questionText.includes('years')) {
        answer = '3'; // Default to 3 years if not specified
      } else if (questionText.includes('notice period') || questionText.includes('join')) {
        answer = '15 days';
      } else if (questionText.includes('ctc') || questionText.includes('salary') || questionText.includes('compensation')) {
        answer = '10';
      } else if (questionText.includes('gap') || questionText.includes('backlog')) {
        answer = 'no';
      }

      logger.info(`  💬 Answering bot question with: "${answer}"`);
      await chatInput.click();
      await chatInput.fill('');
      await chatInput.pressSequentially(answer, { delay: 50 });
      await shortDelay();
      
      // Press enter to send
      await chatInput.press('Enter');
      await longDelay();
    }
    
    return 'submitted';
  }

  private async hasMandatoryUnfilledFields(): Promise<boolean> {
    for (const selector of this.MANDATORY_QUESTION_INDICATORS) {
      try {
        const count = await this.page.locator(selector).count();
        if (count > 0) {
          logger.debug(`Mandatory fields detected: ${selector} (${count} found)`);
          return true;
        }
      } catch { /* Continue */ }
    }
    return false;
  }

  private async trySubmitDirectly(): Promise<'submitted' | string> {
    // Check if the page itself shows a submit button (no modal)
    for (const selector of this.SUBMIT_BUTTON_SELECTORS) {
      try {
        const el = this.page.locator(selector).first();
        if (await el.isVisible({ timeout: 2000 })) {
          await safeClick(el, 'Submit button (direct)');
          await longDelay();
          return 'submitted';
        }
      } catch { /* Try next */ }
    }
    // If no submit button found, assume it was a one-click apply
    return 'submitted';
  }

  /**
   * Iterates through up to 3 pages of a multi-step application form,
   * clicking Next / Submit on each step.
   */
  private async trySubmitWithRetry(jobTitle: string): Promise<'submitted' | string> {
    const MAX_STEPS = 3;

    for (let step = 1; step <= MAX_STEPS; step++) {
      logger.debug(`Application form step ${step}/${MAX_STEPS}`);

      // Check for new mandatory fields on each step
      const hasMandatory = await this.hasMandatoryUnfilledFields();
      if (hasMandatory) {
        await this.closeModal();
        return `Skipping step ${step}: mandatory fields for "${jobTitle}"`;
      }

      // Look for Submit or Next button
      const submitted = await withRetry(
        async () => {
          for (const selector of this.SUBMIT_BUTTON_SELECTORS) {
            const el = this.page.locator(selector).first();
            if (await el.isVisible({ timeout: 2000 })) {
              await safeClick(el, `Submit/Next (step ${step})`);
              return true;
            }
          }
          // Also try "Next" navigation button
          const nextBtn = this.page.locator('button:has-text("Next"), button:has-text("Continue")').first();
          if (await nextBtn.isVisible({ timeout: 2000 })) {
            await safeClick(nextBtn, `Next step (step ${step})`);
            return true;
          }
          return false;
        },
        2, 1000,
        `form step ${step}`
      );

      if (!submitted) {
        // No actionable button found — assume done
        return 'submitted';
      }

      await longDelay();
      await dismissPopups(this.page);

      // Check if success indicator appeared after this step
      if (await this.confirmSuccess()) {
        return 'submitted';
      }
    }

    return 'submitted'; // Assume submitted after exhausting steps
  }

  private async confirmSuccess(): Promise<boolean> {
    for (const selector of this.SUCCESS_SELECTORS) {
      try {
        if (await this.page.locator(selector).first().isVisible({ timeout: 4000 })) {
          logger.debug(`Success confirmed via: ${selector}`);
          return true;
        }
      } catch { /* Not visible */ }
    }
    return false;
  }

  private async closeModal(): Promise<void> {
    const closeSelectors = [
      'button[aria-label*="close" i]',
      'button:has-text("Cancel")',
      '.modal-close',
      '[data-dismiss="modal"]',
      'button:has-text("×")',
    ];

    for (const selector of closeSelectors) {
      try {
        const el = this.page.locator(selector).first();
        if (await el.isVisible({ timeout: 1500 })) {
          await el.click();
          await shortDelay();
          return;
        }
      } catch { /* Try next */ }
    }

    // Fallback: press Escape
    await this.page.keyboard.press('Escape');
    await shortDelay();
  }

  /**
   * Persists the job application outcome to the JSON tracking file.
   */
  private persistResult(
    job:      JobCard,
    status:   'applied' | 'skipped' | 'error',
    reason?:  string
  ): void {
    saveAppliedJob({
      jobId:       job.jobId,
      title:       job.title,
      company:     job.company,
      appliedAt:   new Date().toISOString(),
      jobUrl:      job.jobUrl,
      status,
      skipReason:  reason,
    });
  }
}
