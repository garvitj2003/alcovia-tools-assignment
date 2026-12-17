/**
 * Policy constants and paths.
 *
 * Everything here was decided by reading data/faqs.json and data/meta.json.
 * Each constant names the FAQ it came from, so a reviewer can check the rule
 * against the data and change one line if the policy is different.
 */

import path from 'node:path';

export const DATA_DIR =
  process.env.ALCOVIA_DATA_DIR ?? path.join(__dirname, '..', 'data');

export const ACTIONS_LOG =
  process.env.ALCOVIA_ACTIONS_LOG ?? path.join(__dirname, '..', 'actions_log.jsonl');

// F017 "How do I reschedule a session?" (updated 2026-09-01) supersedes F002
// (updated 2025-08-10): 12 hours' notice, up to 3 sessions a month.
export const RESCHEDULE_NOTICE_HOURS = 12;
export const RESCHEDULE_MONTHLY_LIMIT = 3;

// F016 "Is there a winter break?": no sessions from 30 December to 3 January.
// Enforced on new bookings only; existing rows are never rewritten.
export const WINTER_BREAK_START = '2026-12-30';
export const WINTER_BREAK_END = '2027-01-03';

export const inWinterBreak = (day: string): boolean =>
  day >= WINTER_BREAK_START && day <= WINTER_BREAK_END;
