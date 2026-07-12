/**
 * logger.ts
 * ─────────────────────────────────────────────────────────
 * Lightweight, colourised console logger with log-level filtering.
 * Writes timestamped entries and can persist to a log file.
 *
 * Log levels (ascending severity): debug → info → warn → error
 * Set LOG_LEVEL in .env to control verbosity.
 */

import * as fs from 'fs';
import * as path from 'path';

// ── Types ────────────────────────────────────────────────
type LogLevel = 'debug' | 'info' | 'warn' | 'error';

// ── ANSI colour codes for terminal output ────────────────
const COLOURS: Record<LogLevel, string> = {
  debug: '\x1b[36m', // Cyan
  info:  '\x1b[32m', // Green
  warn:  '\x1b[33m', // Yellow
  error: '\x1b[31m', // Red
};
const RESET = '\x1b[0m';
const DIM   = '\x1b[2m';

// ── Severity ranking so we can filter ────────────────────
const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 0,
  info:  1,
  warn:  2,
  error: 3,
};

// ── Resolve configured log level from env (default: info) ─
const configuredLevel: LogLevel =
  (process.env['LOG_LEVEL'] as LogLevel | undefined) ?? 'info';

// ── Log directory & file ─────────────────────────────────
const LOG_DIR  = path.resolve('logs');
const LOG_FILE = path.join(LOG_DIR, `run-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);

// Ensure log directory exists
if (!fs.existsSync(LOG_DIR)) {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

// ── Internal write helper ────────────────────────────────
function write(level: LogLevel, message: string, meta?: unknown): void {
  // Skip if below configured threshold
  if (LEVEL_RANK[level] < LEVEL_RANK[configuredLevel]) return;

  const timestamp = new Date().toISOString();
  const tag       = `[${level.toUpperCase().padEnd(5)}]`;
  const colour    = COLOURS[level];

  // Console output — colourised
  const metaStr = meta !== undefined ? ` ${JSON.stringify(meta)}` : '';
  console.log(
    `${DIM}${timestamp}${RESET} ${colour}${tag}${RESET} ${message}${DIM}${metaStr}${RESET}`
  );

  // File output — plain text
  const fileLine = `${timestamp} ${tag} ${message}${metaStr}\n`;
  fs.appendFileSync(LOG_FILE, fileLine, 'utf-8');
}

// ── Public logger API ────────────────────────────────────
export const logger = {
  debug: (message: string, meta?: unknown) => write('debug', message, meta),
  info:  (message: string, meta?: unknown) => write('info',  message, meta),
  warn:  (message: string, meta?: unknown) => write('warn',  message, meta),
  error: (message: string, meta?: unknown) => write('error', message, meta),

  /** Log a section separator for readability */
  section: (title: string): void => {
    const line = '─'.repeat(60);
    console.log(`\n${DIM}${line}${RESET}`);
    console.log(`  \x1b[1m${title}\x1b[0m`);
    console.log(`${DIM}${line}${RESET}\n`);
    fs.appendFileSync(LOG_FILE, `\n${'─'.repeat(60)}\n  ${title}\n${'─'.repeat(60)}\n`, 'utf-8');
  },
};
