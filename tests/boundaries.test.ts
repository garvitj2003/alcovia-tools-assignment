/**
 * Boundaries, and the places a service quietly invents an answer.
 *
 * The dataset's "now" is 2026-12-21T10:00+05:30 and every rule in this service
 * is relative to it, so the interesting cases are the instants either side of a
 * boundary: exactly 12 hours' notice, the first and last minute of the winter
 * break, a session starting exactly now, a date that looks like a date but is
 * not one. Each of these could produce a wrong answer presented as right.
 */

import fs from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { Harness, assertError, assertOk, call, load, reset, startServer } from './helpers';

let harness: Harness;

beforeAll(async () => {
  harness = await startServer();
});
afterAll(async () => {
  await harness.close();
});
beforeEach(async () => {
  await reset(harness);
});

const SRC_DIR = path.join(__dirname, '..', 'src');

describe('dates that are not dates', () => {
  const badDates = ['2026-13-01', '2026-02-30', '2026-12-32', '45/12/2026', '2026-00-10'];

  it.each(badDates)('refuses %s as a range bound', async (badDate) => {
    // These parse as dates but are not dates. Before this test they raised
    // inside the tool, which surfaced as a 500 and told the model nothing.
    const message = assertError(
      await call(harness, 'get_progress', 'P012', 'parent', {
        student_id: 'ST012',
        from: badDate,
      }),
      'invalid_request',
    );
    expect(message.toLowerCase()).toContain('date');
  });

  const humanDates = ['28/12/2026', '12/28/2026', '31-12-2026'];

  it.each(humanDates)('asks about %s as a new time instead of guessing', async (value) => {
    assertError(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: value,
      }),
      'needs_clarification',
    );
  });
});

describe('the 12 hour notice boundary', () => {
  it('allows exactly twelve hours', async () => {
    // S001 starts 2026-12-22T18:00+05:30. The FAQ says "at least 12 hours".
    harness.store.overrideNow('2026-12-22T06:00:00+05:30');
    assertOk(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2026-12-29T18:00:00+05:30',
      }),
    );
  });

  it('refuses one second under twelve hours', async () => {
    harness.store.overrideNow('2026-12-22T06:00:01+05:30');
    assertError(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2026-12-29T18:00:00+05:30',
      }),
      'forbidden',
    );
  });
});

describe('a session starting exactly now', () => {
  it('sits in exactly one bucket', async () => {
    harness.store.overrideNow('2026-12-22T18:00:00+05:30'); // S001's start time
    const upcoming = assertOk(
      await call(harness, 'list_sessions', 'P001', 'parent', {
        student_id: 'ST001',
        status: 'upcoming',
      }),
    ).sessions.map((s: any) => s.session_id);
    const past = assertOk(
      await call(harness, 'list_sessions', 'P001', 'parent', {
        student_id: 'ST001',
        status: 'past',
      }),
    ).sessions.map((s: any) => s.session_id);

    expect(upcoming).toContain('S001');
    expect(past).not.toContain('S001');
    expect(upcoming.filter((id: string) => past.includes(id))).toEqual([]);
  });
});

describe('the winter break boundary', () => {
  it('stops at 30 December and reopens on 4 January', async () => {
    // F016: no sessions from 30 December to 3 January, inclusive.
    assertOk(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2026-12-29T23:59:00+05:30',
      }),
    );
    assertError(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2026-12-30T00:00:00+05:30',
      }),
      'forbidden',
    );
    assertError(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2027-01-03T23:59:00+05:30',
      }),
      'forbidden',
    );
    assertOk(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2027-01-04T00:00:00+05:30',
      }),
    );
  });

  it('still reports a session already inside the window', async () => {
    // ST015's only session is on 3 January, inside the window. The rule governs
    // new bookings; the service does not hide or rewrite data it was given.
    const upcoming = assertOk(
      await call(harness, 'list_sessions', 'P015', 'parent', {
        student_id: 'ST015',
        status: 'upcoming',
      }),
    ).sessions;
    expect(upcoming.map((s: any) => s.session_id)).toEqual(['S068']);
  });
});

describe('the clock', () => {
  it('never comes from the machine', () => {
    const source = fs
      .readdirSync(SRC_DIR)
      .filter((file) => file.endsWith('.ts'))
      .map((file) => fs.readFileSync(path.join(SRC_DIR, file), 'utf8'))
      .join('\n');

    for (const wallClock of ['Date.now(', 'new Date()', 'performance.now(', 'process.hrtime']) {
      expect(source.includes(wallClock), `${wallClock} would let the host clock leak in`).toBe(false);
    }
  });

  it('comes from meta.json', () => {
    const meta = load('meta');
    expect(new Date(harness.store.now()).toISOString()).toBe(
      new Date(Date.parse(meta.now)).toISOString(),
    );
  });

  it('does not change answers when the server timezone changes', async () => {
    // Nothing formats with local getters: instants are shifted by a fixed
    // offset, so TZ cannot reach the output.
    const before = [
      await call(harness, 'list_sessions', 'P008', 'parent', {
        student_id: 'ST007',
        status: 'upcoming',
      }),
      await call(harness, 'get_progress', 'P012', 'parent', { student_id: 'ST012' }),
    ];

    const original = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      const after = [
        await call(harness, 'list_sessions', 'P008', 'parent', {
          student_id: 'ST007',
          status: 'upcoming',
        }),
        await call(harness, 'get_progress', 'P012', 'parent', { student_id: 'ST012' }),
      ];
      expect(after).toEqual(before);
    } finally {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    }
  });
});

describe('who may take the action', () => {
  it('lets a coach move a session on their roster', async () => {
    const data = assertOk(
      await call(harness, 'reschedule_session', 'C01', 'coach', {
        session_id: 'S001',
        new_datetime: '2027-02-01T18:00:00+05:30',
      }),
    );
    expect(data.session.start).toBe('2027-02-01T18:00:00+05:30');
  });

  it('lets a teen move their own session', async () => {
    const data = assertOk(
      await call(harness, 'reschedule_session', 'ST001', 'teen', {
        session_id: 'S001',
        new_datetime: '2027-02-01T18:00:00+05:30',
      }),
    );
    expect(data.session.session_id).toBe('S001');
  });

  it('lets a parent log feedback about their child', async () => {
    const data = assertOk(
      await call(harness, 'log_feedback', 'P001', 'parent', {
        student_id: 'ST001',
        text: 'The sessions are helping; please keep the same mentor.',
      }),
    );
    expect(data.feedback.student_id).toBe('ST001');
  });

  it('ignores extra arguments on action tools', async () => {
    assertOk(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2027-02-01T18:00:00+05:30',
        duration_min: 90,
        notify: true,
      }),
    );
    assertOk(
      await call(harness, 'log_feedback', 'P001', 'parent', {
        student_id: 'ST001',
        text: 'Fine.',
        severity: 'low',
      }),
    );
  });
});
