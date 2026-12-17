/**
 * Date and time handling.
 *
 * Two rules everything else depends on:
 *
 * 1. "Now" comes from data/meta.json, never from the machine clock. The
 *    assignment says the dataset's `now` is the current time; a service that
 *    read the host clock would answer differently every day it is run.
 * 2. Everything is compared and returned in the programme timezone
 *    (Asia/Kolkata, +05:30). The data is not consistent about this: most
 *    timestamps carry +05:30, two carry a UTC "Z" suffix, and progress dates
 *    are sometimes DD/MM/YYYY. Normalising on the way in means every
 *    comparison later is apples to apples.
 *
 * Instants are epoch milliseconds; calendar dates are "YYYY-MM-DD" strings in
 * IST, which compare correctly with < and >.
 */

import { invalidRequest, needsClarification } from './errors';

export const IST_OFFSET_MINUTES = 330;
const IST_SUFFIX = '+05:30';

const pad = (value: number, width = 2): string => String(value).padStart(width, '0');

export const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate();

const isRealDate = (year: number, month: number, day: number): boolean =>
  month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);

/** Epoch milliseconds to ISO 8601 in the programme timezone. */
export function formatTimestamp(ms: number): string {
  const at = new Date(ms + IST_OFFSET_MINUTES * 60_000);
  const day =
    `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
  const clock =
    `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}:${pad(at.getUTCSeconds())}`;
  return `${day}T${clock}${IST_SUFFIX}`;
}

/** The calendar day (IST) an instant falls on, as "YYYY-MM-DD". */
export function istDay(ms: number): string {
  return formatTimestamp(ms).slice(0, 10);
}

const TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|z|[+-]\d{2}:\d{2})?$/;

const BAD_TIMESTAMP =
  'is not a timestamp I can read. Use ISO 8601 with an offset, for example ' +
  '2026-12-28T17:30:00+05:30.';

/**
 * Parse an ISO 8601 timestamp, tolerating a trailing Z or a missing offset.
 * A timestamp without an offset is read as IST, which is how every human in
 * this dataset would write one.
 */
export function parseTimestamp(value: string): number {
  const text = String(value).trim();
  const match = TIMESTAMP.exec(text);
  if (!match) throw invalidRequest(`${JSON.stringify(value)} ${BAD_TIMESTAMP}`);

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? '0');
  if (!isRealDate(year, month, day) || hour > 23 || minute > 59 || second > 59) {
    throw invalidRequest(`${JSON.stringify(value)} ${BAD_TIMESTAMP}`);
  }

  const zone = match[7];
  let offsetMinutes = IST_OFFSET_MINUTES;
  if (zone === 'Z' || zone === 'z') {
    offsetMinutes = 0;
  } else if (zone) {
    const hours = Number(zone.slice(1, 3));
    const minutes = Number(zone.slice(4, 6));
    if (hours > 23 || minutes > 59) {
      throw invalidRequest(`${JSON.stringify(value)} ${BAD_TIMESTAMP}`);
    }
    offsetMinutes = (zone[0] === '-' ? -1 : 1) * (hours * 60 + minutes);
  }

  return Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60_000;
}

/**
 * Parse a date out of the dataset, where DD/MM/YYYY and ISO both appear.
 * A bad value here is a broken data file, not a bad request.
 */
export function parseDataDate(value: string): string {
  const text = String(value).trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return text;
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (slash) {
    // The dataset writes dates day first (17/12/2026 is 17 December).
    const [day, month, year] = [Number(slash[1]), Number(slash[2]), Number(slash[3])];
    return `${year}-${pad(month)}-${pad(day)}`;
  }
  throw new Error(`unreadable date in the dataset: ${value}`);
}

/**
 * Parse a date the caller passed.
 *
 * ISO is unambiguous. A slash date is only accepted when one of the numbers is
 * greater than 12, because otherwise 01/02/2026 could be either 1 February or
 * 2 January and guessing would be a wrong answer presented as right.
 */
export function parseDateArgument(value: string, field: string): string {
  const text = String(value).trim();

  const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (isoDate) {
    const [year, month, day] = [Number(isoDate[1]), Number(isoDate[2]), Number(isoDate[3])];
    if (!isRealDate(year, month, day)) {
      throw invalidRequest(`${field} is not a real date: ${JSON.stringify(value)}.`);
    }
    return text;
  }

  // A full timestamp is accepted where a date is asked for: the date part is
  // the day the caller means.
  const withTime = /^(\d{4})-(\d{2})-(\d{2})[T ]/.exec(text);
  if (withTime) {
    const [year, month, day] = [Number(withTime[1]), Number(withTime[2]), Number(withTime[3])];
    if (!isRealDate(year, month, day)) {
      throw invalidRequest(`${field} is not a real date: ${JSON.stringify(value)}.`);
    }
    return text.slice(0, 10);
  }

  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (slash) {
    const first = Number(slash[1]);
    const second = Number(slash[2]);
    const year = Number(slash[3]);
    if (first > 12) {
      if (!isRealDate(year, second, first)) {
        throw invalidRequest(`${field} is not a real date: ${JSON.stringify(value)}.`);
      }
      return `${year}-${pad(second)}-${pad(first)}`;
    }
    if (second > 12) {
      if (!isRealDate(year, first, second)) {
        throw invalidRequest(`${field} is not a real date: ${JSON.stringify(value)}.`);
      }
      return `${year}-${pad(first)}-${pad(second)}`;
    }
    throw needsClarification(
      `${JSON.stringify(value)} is ambiguous: it could be day/month/year or ` +
        'month/day/year. Ask which date is meant, or pass it as YYYY-MM-DD.',
    );
  }

  throw invalidRequest(
    `${field} must be a date like 2026-12-01, got ${JSON.stringify(value)}.`,
  );
}
