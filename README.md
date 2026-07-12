# Naukri Job Application Automation
> Production-grade Playwright + TypeScript framework to automate job applications on [Naukri.com](https://www.naukri.com).

---

## 📁 Framework Structure

```
naukri-playwright-automation/
├── playwright.config.ts          # Playwright configuration (retries, trace, screenshots)
├── tsconfig.json                 # TypeScript strict mode config
├── package.json
├── .env                          # Your credentials & filters (git-ignored)
├── .env.example                  # Template for .env
├── .gitignore
│
├── src/
│   ├── pages/                    # Page Object Models
│   │   ├── LoginPage.ts          # Manual OTP login + session save
│   │   ├── JobSearchPage.ts      # Search, filter, scrape, paginate
│   │   └── ApplyPage.ts          # Apply / Easy Apply flow
│   │
│   ├── utils/
│   │   ├── logger.ts             # Colourised console + file logger
│   │   └── helpers.ts            # Config, delays, screenshots, retry, tracking
│   │
│   ├── tests/
│   │   ├── auth.setup.ts         # One-time OTP login + save storage state
│   │   └── naukriApply.spec.ts   # Main automation test
│   │
│   └── data/
│       ├── appliedJobs.json      # Persistent tracking of applied jobs
│       └── auth-state.json       # Saved browser session (auto-generated)
│
├── logs/                         # Auto-created log files per run
├── test-results/                 # Screenshots, videos, traces
└── playwright-report/            # HTML test report
```

---

## ⚙️ Prerequisites

- **Node.js** >= 18.x — [Download](https://nodejs.org)
- **npm** >= 9.x (bundled with Node)
- A **Naukri.com** account with OTP-enabled login

---

## 🚀 Installation

### 1. Clone / download the project

```bash
cd naukri-playwright-automation
```

### 2. Install dependencies

```bash
npm install
```

### 3. Install Playwright browsers

```bash
npm run install:browsers
```

### 4. Configure environment variables

```bash
# Copy the template
copy .env.example .env

# Open .env and fill in your details
notepad .env
```

Your `.env` should look like:
```env
NAUKRI_EMAIL=your@email.com
NAUKRI_PASSWORD=yourpassword
JOB_SKILLS=Playwright,TypeScript,Automation
JOB_LOCATION=Pune
JOB_EXPERIENCE=2
MAX_APPLICATIONS=15
```

---

## 🔐 Login — Manual OTP Flow

Naukri uses OTP-based login. The automation handles this gracefully:

1. Opens the browser (headed mode)
2. Fills your email/mobile
3. Clicks "Send OTP" / "Continue"
4. **Pauses and waits up to 2 minutes** for you to manually enter the OTP
5. Detects successful login automatically
6. **Saves the session** to `src/data/auth-state.json` for future reuse

---

## ▶️ Running the Automation

### Step 1 — First-time login (saves session)

Run this **once** (or whenever your session expires):

```bash
npx playwright test --project=setup --headed
```

This opens Chrome, lets you enter OTP, then saves your session.

### Step 2 — Run the job application automation

```bash
# Headed mode (recommended — you can monitor progress)
npm run test:headed

# Or run a specific project
npx playwright test --project=naukri-automation --headed
```

---

## 🛠️ All npm Commands

| Command | Description |
|---------|-------------|
| `npm test` | Run all tests (headless) |
| `npm run test:headed` | Run in headed browser (visible) |
| `npm run test:debug` | Run in debug/step mode |
| `npm run test:ui` | Open Playwright UI mode |
| `npm run test:trace` | Run with trace recording |
| `npm run report` | Open HTML test report |
| `npm run codegen` | Open Playwright codegen on Naukri |
| `npm run install:browsers` | Install Playwright browsers |

---

## 🐛 Debugging

### Option 1 — Playwright Debug Mode (step-through)

```bash
npm run test:debug
```

This opens the Playwright Inspector. Use it to:
- Step through each action
- Inspect locators live
- Pause at any point

### Option 2 — UI Mode (visual timeline)

```bash
npm run test:ui
```

Gives a full visual timeline of all actions, network requests, and screenshots.

### Option 3 — Slow Motion

In your `.env`:
```env
SLOW_MO=500   # Slow down all actions by 500ms
```

### Option 4 — Trace Viewer

Traces are automatically captured on first retry. To view:

```bash
npx playwright show-trace test-results/<trace-file>.zip
```

Or open [trace.playwright.dev](https://trace.playwright.dev) and drag in the zip.

---

## 💾 Session Reuse (Auth State)

The framework saves your authenticated session to:
```
src/data/auth-state.json
```

This file contains your cookies and localStorage. On subsequent runs, Playwright loads this file and **skips the login step entirely**.

**When to re-run setup:**
- Session expires (Naukri sessions last ~7–30 days)
- You see a login prompt appearing during automation
- You change your Naukri account

```bash
# Re-run setup to refresh session
npx playwright test --project=setup --headed
```

> ⚠️ `auth-state.json` is git-ignored. Never commit it to version control.

---

## 📊 Applied Jobs Tracking

Every job attempt is recorded in:
```
src/data/appliedJobs.json
```

Schema:
```json
[
  {
    "jobId": "12345678",
    "title": "Automation Engineer",
    "company": "Acme Corp",
    "appliedAt": "2024-01-15T10:30:00.000Z",
    "jobUrl": "https://www.naukri.com/job-listings/...",
    "status": "applied",
    "skipReason": null
  }
]
```

Status values: `applied` | `skipped` | `error`

The framework checks this file before applying, so **already-applied jobs are never re-applied**.

---

## ⚙️ Configuration Reference

| Variable | Default | Description |
|----------|---------|-------------|
| `NAUKRI_EMAIL` | — | Email or mobile for login |
| `NAUKRI_PASSWORD` | — | Account password |
| `JOB_SKILLS` | `Playwright` | Comma-separated skills |
| `JOB_LOCATION` | `Pune` | Job location filter |
| `JOB_EXPERIENCE` | `2` | Years of experience |
| `MAX_APPLICATIONS` | `15` | Max jobs per run |
| `SLOW_MO` | `0` | Action slow-down (ms) |
| `OTP_WAIT_TIMEOUT` | `120000` | OTP entry window (ms) |
| `STORAGE_STATE_PATH` | `./src/data/auth-state.json` | Session file path |
| `LOG_LEVEL` | `info` | `debug`/`info`/`warn`/`error` |

---

## 🏗️ Architecture

```
┌────────────────────────────────────────────────────────┐
│                  naukriApply.spec.ts                   │
│         (Test orchestrator — controls the flow)        │
└────────────┬───────────────┬───────────────────────────┘
             │               │
     ┌───────▼──────┐ ┌──────▼──────────┐ ┌─────────────┐
     │  LoginPage   │ │ JobSearchPage   │ │  ApplyPage  │
     │  - OTP flow  │ │ - Search/filter │ │ - Apply btn │
     │  - Session   │ │ - Card scrape   │ │ - Form fill │
     │    save      │ │ - Pagination    │ │ - Skip logic│
     └───────┬──────┘ └──────┬──────────┘ └──────┬──────┘
             │               │                   │
             └───────────────▼───────────────────┘
                        ┌────────┐
                        │ Utils  │
                        │logger  │
                        │helpers │
                        └────────┘
```

---

## 🛡️ Best Practices Implemented

| Practice | Implementation |
|----------|---------------|
| **Locator resilience** | Multiple fallback selectors per element |
| **Retry logic** | `withRetry()` wrapper on flaky operations |
| **Human-like delays** | `randomDelay()` between all actions |
| **Bot detection bypass** | `--disable-blink-features=AutomationControlled` |
| **Screenshot on failure** | Auto-captured to `test-results/screenshots/` |
| **Trace viewer** | Enabled on first retry |
| **Session reuse** | `storageState` JSON for persistent auth |
| **Job deduplication** | JSON tracking file checked before applying |
| **External site guard** | Closes new tabs, skips external redirects |
| **Mandatory field detection** | Skips jobs requiring manual input |
| **Async/await throughout** | No synchronous blocking calls |
| **TypeScript strict mode** | Full type safety enforced |
| **Config via .env** | No hard-coded credentials or values |

---

## ⚠️ Important Notes

1. **Use responsibly** — Automated applications may violate Naukri's Terms of Service. Use at your own risk.
2. **Review before applying** — Consider the `MAX_APPLICATIONS` limit to avoid mass-applying to irrelevant jobs.
3. **Keep sessions secure** — Never share or commit your `.env` or `auth-state.json`.
4. **Monitor the first run** — Watch the headed browser to ensure correct behaviour before letting it run unattended.

---

## 📝 Logs

Logs are saved per-run in the `logs/` directory:
```
logs/run-2024-01-15T10-30-00-000Z.log
```

Adjust verbosity with `LOG_LEVEL=debug` in `.env`.

---

*Built with ❤️ using Playwright + TypeScript*
