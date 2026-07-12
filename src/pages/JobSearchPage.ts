/**
 * JobSearchPage.ts
 * ─────────────────────────────────────────────────────────
 * Page Object Model for Naukri.com job search and listing page.
 *
 * Responsibilities:
 *  - Build and execute a filtered job search (skills + location + experience)
 *  - Scrape job cards from the listing page
 *  - Detect "Apply" / "Easy Apply" buttons
 *  - Handle pagination automatically
 *  - Skip already-applied or external-redirect jobs
 */

import { Page } from '@playwright/test';
import {
  shortDelay,
  longDelay,
  dismissPopups,
  waitForPageReady,
  isAlreadyApplied,
  extractJobId,
} from '../utils/helpers';
import { logger } from '../utils/logger';

// ── Data structure for a scraped job card ──────────────
export interface JobCard {
  jobId:       string;
  title:       string;
  company:     string;
  location:    string;
  jobUrl:      string;
  applyType:   'easy-apply' | 'apply' | 'external' | 'unknown';
  isApplied:   boolean;
}

export class JobSearchPage {
  private readonly page: Page;

  // ── Selectors ─────────────────────────────────────────
  private readonly searchKeywordInput = [
    'input[placeholder*="skill" i]',
    'input[placeholder*="keyword" i]',
    '#seachBox',
    'input[id="seachBox"]',
    '.nI-gNb-sb__placeholder',
  ];

  private readonly searchLocationInput = [
    'input[placeholder*="location" i]',
    'input[placeholder*="city" i]',
    '#locationSearch',
    'input[id="locationSearch"]',
  ];

  private readonly searchSubmitButton = [
    'button[type="submit"]',
    '.search-btn',
    'button:has-text("Search")',
    '.qsb-submit',
  ];

  // Job listing cards
  private readonly JOB_CARD_SELECTOR = 'article.jobTuple, .srp-jobtuple-wrapper, [data-job-id]';
  private readonly JOB_TITLE_SELECTOR = 'a.title, [class*="job-title"], .title';
  private readonly JOB_COMPANY_SELECTOR = '.companyInfo a, .comp-name, [class*="company"]';
  private readonly JOB_LOCATION_SELECTOR = '.location span, .loc, [class*="loc"]';
  private readonly APPLIED_TAG_SELECTOR = '.applied, [class*="applied"], .lbl-applied';

  // Pagination
  private readonly NEXT_PAGE_SELECTOR = 'a.next-btn, [class*="next-btn"], a:has-text("Next")';

  constructor(page: Page) {
    this.page = page;
  }

  // ─────────────────────────────────────────────────────
  // PUBLIC METHODS
  // ─────────────────────────────────────────────────────

  /**
   * Navigates to Naukri home and performs a job search with
   * the provided skills (comma-separated) and location filters.
   */
  async searchJobs(skills: string[], location: string, experience: string): Promise<void> {
    logger.section(`JOB SEARCH — Skills: ${skills.join(', ')} | Location: ${location}`);

    await this.page.goto('https://www.naukri.com/', { waitUntil: 'domcontentloaded' });
    await waitForPageReady(this.page);
    await longDelay();
    await dismissPopups(this.page);

    // Fill skill/keyword field
    const keywordQuery = skills.join(' ');
    await this.fillSearchField(this.searchKeywordInput, keywordQuery, 'keyword/skills');

    // Fill location field
    await this.fillSearchField(this.searchLocationInput, location, 'location');

    await shortDelay();

    // Submit search
    await this.clickSearchButton();

    await waitForPageReady(this.page, 'networkidle');
    await longDelay();
    await dismissPopups(this.page);

    // Apply experience filter via URL param if provided
    if (experience) {
      await this.applyExperienceFilter(experience);
    }

    logger.info(`Search results page loaded: ${this.page.url()}`);
  }

  /**
   * Navigates directly to Naukri search results via URL construction.
   * More reliable than UI interaction for filters.
   */
  async navigateToSearchResults(skills: string[], location: string, experience: string, page: number = 1): Promise<void> {
    const skillsEncoded    = encodeURIComponent(skills.join('-').toLowerCase());
    const locationEncoded  = encodeURIComponent(location.toLowerCase());
    
    // Naukri search URL structure: https://www.naukri.com/playwright-jobs-in-pune?k=playwright&l=pune&experience=2
    let searchUrl = `https://www.naukri.com/${skillsEncoded}-jobs-in-${locationEncoded}`;
    
    const params = new URLSearchParams();
    params.set('k', skills.join(','));
    params.set('l', location);
    if (experience) params.set('experience', experience);
    if (page > 1) params.set('pageNo', page.toString());

    searchUrl += `?${params.toString()}`;

    logger.info(`Navigating to search URL: ${searchUrl}`);
    await this.page.goto(searchUrl, { waitUntil: 'domcontentloaded' });
    await waitForPageReady(this.page, 'networkidle');
    await longDelay();
    await dismissPopups(this.page);
  }

  /**
   * Scrapes all job cards visible on the current listing page.
   * Filters out already-applied and external jobs.
   */
  async getJobCards(): Promise<JobCard[]> {
    logger.info('Scraping job cards from current page...');

    // Wait for cards to appear
    try {
      await this.page.waitForSelector(this.JOB_CARD_SELECTOR, { timeout: 20_000 });
    } catch {
      logger.warn('No job cards found on this page.');
      return [];
    }

    const cards = await this.page.locator(this.JOB_CARD_SELECTOR).all();
    logger.info(`Found ${cards.length} job cards.`);

    const jobs: JobCard[] = [];

    for (const card of cards) {
      try {
        // --- Extract title & URL ---
        const titleEl  = card.locator(this.JOB_TITLE_SELECTOR).first();
        const title    = (await titleEl.textContent())?.trim() ?? 'Unknown Title';
        const jobUrl   = (await titleEl.getAttribute('href')) ?? '';
        const fullUrl  = jobUrl.startsWith('http') ? jobUrl : `https://www.naukri.com${jobUrl}`;

        // --- Extract company ---
        const companyEl = card.locator(this.JOB_COMPANY_SELECTOR).first();
        const company   = (await companyEl.textContent())?.trim() ?? 'Unknown Company';

        // --- Extract location ---
        const locEl     = card.locator(this.JOB_LOCATION_SELECTOR).first();
        const location  = (await locEl.textContent())?.trim() ?? '';

        // --- Detect apply type ---
        const cardText = (await card.innerText()).toLowerCase();
        let applyType: JobCard['applyType'] = 'unknown';

        if (cardText.includes('easy apply')) {
          applyType = 'easy-apply';
        } else if (cardText.includes('apply')) {
          applyType = 'apply';
        }

        // --- Check "Applied" tag ---
        const appliedTagVisible = await card.locator(this.APPLIED_TAG_SELECTOR).isVisible()
          .catch(() => false);

        // --- Extract job ID ---
        const jobId = extractJobId(fullUrl);

        // --- Check history file ---
        const alreadyApplied = appliedTagVisible || isAlreadyApplied(jobId);

        jobs.push({
          jobId,
          title,
          company,
          location,
          jobUrl:   fullUrl,
          applyType,
          isApplied: alreadyApplied,
        });

        logger.debug(`Card: ${title} @ ${company} [${applyType}] applied=${alreadyApplied}`);
      } catch (err) {
        logger.warn(`Error parsing job card: ${(err as Error).message}`);
      }
    }

    return jobs;
  }

  /**
   * Clicks the "Next" pagination button.
   * Returns true if navigation succeeded, false if no next page.
   */
  async goToNextPage(): Promise<boolean> {
    logger.info('Attempting to go to next page...');
    
    // Try UI click first
    for (const selector of this.NEXT_PAGE_SELECTOR.split(',')) {
      try {
        const el = this.page.locator(selector.trim()).first();
        if (await el.isVisible({ timeout: 5000 })) {
          const isDisabled = await el.getAttribute('class');
          if (isDisabled?.includes('disabled') || await el.getAttribute('aria-disabled') === 'true') {
            logger.info('Next page button is disabled — no more pages.');
            return false;
          }
          
          await el.scrollIntoViewIfNeeded();
          await el.click({ timeout: 10000 });
          await waitForPageReady(this.page, 'networkidle');
          await longDelay();
          await dismissPopups(this.page);
          logger.info(`Navigated to next page via UI: ${this.page.url()}`);
          return true;
        }
      } catch (err) {
        logger.debug(`UI pagination failed for ${selector}: ${(err as Error).message}`);
      }
    }

    logger.info('Could not find or click Next button in UI.');
    return false;
  }

  /**
   * Returns the total number of results shown on the search page.
   */
  async getTotalResultsCount(): Promise<number> {
    try {
      const el = this.page.locator('[class*="result"] strong, .search-result-count').first();
      const text = await el.textContent({ timeout: 5000 });
      const match = text?.replace(/,/g, '').match(/\d+/);
      return match ? parseInt(match[0], 10) : 0;
    } catch {
      return 0;
    }
  }

  // ─────────────────────────────────────────────────────
  // PRIVATE HELPERS
  // ─────────────────────────────────────────────────────

  private async fillSearchField(
    selectors: string[],
    value:     string,
    label:     string
  ): Promise<void> {
    for (const selector of selectors) {
      try {
        const el = this.page.locator(selector).first();
        if (await el.isVisible({ timeout: 3000 })) {
          await el.click();
          await el.selectText();
          await el.fill('');
          await el.pressSequentially(value, { delay: 60 });
          await shortDelay();

          // Dismiss any autocomplete suggestions by pressing Escape, then Tab
          await this.page.keyboard.press('Escape');
          await shortDelay();
          logger.debug(`Filled ${label} field with: ${value}`);
          return;
        }
      } catch {
        // Try next selector
      }
    }
    logger.warn(`Could not fill ${label} field — field not found.`);
  }

  private async clickSearchButton(): Promise<void> {
    for (const selector of this.searchSubmitButton) {
      try {
        const el = this.page.locator(selector).first();
        if (await el.isVisible({ timeout: 3000 })) {
          await el.click();
          await shortDelay();
          logger.debug(`Clicked search button: ${selector}`);
          return;
        }
      } catch {
        // Try next
      }
    }
    // Fallback: press Enter
    logger.warn('Search button not found — pressing Enter');
    await this.page.keyboard.press('Enter');
  }

  private async applyExperienceFilter(experience: string): Promise<void> {
    logger.info(`Applying experience filter: ${experience} years`);
    try {
      // Try clicking experience filter dropdown
      const expFilter = this.page.locator('[class*="experience"] button, [data-filter="experience"]').first();
      if (await expFilter.isVisible({ timeout: 3000 })) {
        await expFilter.click();
        await shortDelay();

        // Look for matching option
        const expOption = this.page.locator(`[class*="experience"] li:has-text("${experience}")`).first();
        if (await expOption.isVisible({ timeout: 3000 })) {
          await expOption.click();
          await waitForPageReady(this.page, 'networkidle');
          await longDelay();
        }
      }
    } catch {
      logger.debug('Experience filter UI not found — skipping.');
    }
  }
}
