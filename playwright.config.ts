import { defineConfig, devices } from '@playwright/test';
import * as dotenv from 'dotenv';
import * as path from 'path';

// Load environment variables from .env file
dotenv.config({ path: path.resolve(__dirname, '.env') });

/**
 * Playwright Configuration — Production Grade
 * Supports: headed/headless mode, tracing, screenshots, videos, retries
 * See: https://playwright.dev/docs/test-configuration
 */
export default defineConfig({
  // Root directory for test files
  testDir: './src/tests',

  // Glob pattern to find test files
  testMatch: '**/*.spec.ts',

  // Maximum time one test can run (in milliseconds)
  timeout: 120_000,

  // Global setup timeout
  globalSetup: undefined,
  globalTeardown: undefined,

  // Run tests in files in parallel
  fullyParallel: false,

  // Fail the build on CI if test.only is accidentally left in code
  forbidOnly: !!process.env['CI'],

  // Retry on CI only (2 retries); locally 1 retry
  retries: process.env['CI'] ? 2 : 1,

  // Number of workers: 1 for sequential job applications
  workers: 1,

  // Reporter configuration
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['json', { outputFile: 'playwright-report/results.json' }],
  ],

  // Shared settings applied to all tests
  use: {
    // Base URL of the app under test
    baseURL: 'https://www.naukri.com',

    // Browser context options
    locale: 'en-IN',
    timezoneId: 'Asia/Kolkata',
    viewport: { width: 1366, height: 768 },

    // Collect trace on first retry — view at https://trace.playwright.dev
    trace: 'on-first-retry',

    // Take a screenshot on failure
    screenshot: 'only-on-failure',

    // Record video for every test run
    video: 'on',

    // Global navigation timeout
    navigationTimeout: 60_000,

    // Action timeout (clicks, type, etc.)
    actionTimeout: 30_000,

    // Keep browser open if test fails (easier debugging)
    launchOptions: {
      slowMo: parseInt(process.env['SLOW_MO'] ?? '0', 10),
      args: [
        '--disable-blink-features=AutomationControlled', // Prevent bot detection
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
      ],
    },

    // Reuse saved authentication state if available
    storageState: process.env['STORAGE_STATE_PATH'] ?? undefined,

    // Extra HTTP headers
    extraHTTPHeaders: {
      'Accept-Language': 'en-IN,en;q=0.9',
    },
  },

  // Test project configurations
  projects: [
    // ---------------------------------------------------------
    // Setup project: saves auth state after manual OTP login
    // Run this first if no auth state file exists
    // ---------------------------------------------------------
    {
      name: 'setup',
      testMatch: '**/auth.setup.ts',
      use: {
        ...devices['Desktop Chrome'],
        headless: false, // Must be headed for manual OTP entry
        storageState: undefined, // No pre-existing state during setup
      },
    },

    // ---------------------------------------------------------
    // Main test project: reuses saved auth state
    // ---------------------------------------------------------
    {
      name: 'naukri-automation',
      testMatch: '**/naukriApply.spec.ts',
      dependencies: ['setup'], // Ensure auth runs first
      use: {
        ...devices['Desktop Chrome'],
        headless: false, // Headed mode recommended for job application
        storageState: './src/data/auth-state.json', // Reuse login session
      },
    },
  ],

  // Output folder for test artifacts (screenshots, videos, traces)
  outputDir: 'test-results/',

  // Timeout for expect() assertions
  expect: {
    timeout: 15_000,
  },
});
