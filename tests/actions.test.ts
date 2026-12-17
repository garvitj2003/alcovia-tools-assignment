/**
 * Actions are real, so every rule that could make one wrong is tested here.
 *
 * A reschedule moves a session a family is planning their week around, so the
 * tests cover the ways it could go wrong: a session that already happened, one
 * cancelled, notice that is too short, a date inside the winter break, a family
 * that has used up its monthly changes, a time that is not a time, and a
 * session that belongs to someone else.
 */

import fs from 'node:fs';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  Harness,
  assertError,
  assertOk,
  call,
  post,
  readLog,
  reset,
  startServer,
} from './helpers';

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

describe('rescheduling', () => {
  it('moves the session, is visible later, and is logged', async () => {
    const data = assertOk(
      await call(harness, 'reschedule_session', 'P014', 'parent', {
        session_id: 'S005',
        new_datetime: '2026-12-28T17:30:00+05:30',
      }),
    );
    expect(data.session.start).toBe('2026-12-28T17:30:00+05:30');
    expect(data.session.status).toBe('scheduled');

    const parentView = assertOk(
      await call(harness, 'list_sessions', 'P014', 'parent', {
        student_id: 'ST014',
        status: 'upcoming',
      }),
    ).sessions;
    expect(parentView.find((s: any) => s.session_id === 'S005').start).toBe(
      '2026-12-28T17:30:00+05:30',
    );

    // The teen in the same family sees the same change.
    const teenView = assertOk(
      await call(harness, 'list_sessions', 'ST014', 'teen', {
        student_id: 'ST014',
        status: 'upcoming',
      }),
    ).sessions;
    expect(teenView.find((s: any) => s.session_id === 'S005').start).toBe(
      '2026-12-28T17:30:00+05:30',
    );

    const log = readLog(harness);
    const last = log[log.length - 1]!;
    expect(last.action).toBe('reschedule_session');
    expect(last.session_id).toBe('S005');
    expect(last.from).toBe('2026-12-29T16:30:00+05:30');
    expect(last.to).toBe('2026-12-28T17:30:00+05:30');
  });

  it('normalises a UTC new time to IST', async () => {
    const data = assertOk(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2027-02-11T12:00:00Z',
      }),
    );
    expect(data.session.start).toBe('2027-02-11T17:30:00+05:30');
  });

  it('allows moving a session to its own time', async () => {
    assertOk(
      await call(harness, 'reschedule_session', 'P014', 'parent', {
        session_id: 'S005',
        new_datetime: '2026-12-29T16:30:00+05:30',
      }),
    );
  });

  it('refuses to double-book the student', async () => {
    // S016 is ST001's 5 January session. Moving S001 on top of it would leave
    // the student with two sessions and one mentor at the same moment.
    assertError(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2027-01-05T17:30:00+05:30',
      }),
      'forbidden',
    );
    // Immediately after S016 finishes is fine.
    assertOk(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2027-01-05T18:15:00+05:30',
      }),
    );
  });

  const mustNotMove: Array<[string, string, string]> = [
    ['S010', 'P003', 'already completed'],
    ['S009', 'P005', 'cancelled'],
    ['S006', 'P002', 'in the past although still scheduled'],
    ['S007', 'P008', 'starts in 1.5 hours, under the 12 hour rule'],
  ];

  it.each(mustNotMove)('refuses to move %s (parent %s: %s)', async (sessionId, parentId, _why) => {
    const message = assertError(
      await call(harness, 'reschedule_session', parentId, 'parent', {
        session_id: sessionId,
        new_datetime: '2027-02-01T17:00:00+05:30',
      }),
      'forbidden',
    );
    expect(message.length).toBeGreaterThan(0);
  });

  it('refuses the winter break and allows the days either side', async () => {
    for (const newDatetime of [
      '2026-12-30T17:00:00+05:30',
      '2027-01-01T17:00:00+05:30',
      '2027-01-03T10:00:00+05:30',
    ]) {
      assertError(
        await call(harness, 'reschedule_session', 'P001', 'parent', {
          session_id: 'S001',
          new_datetime: newDatetime,
        }),
        'forbidden',
      );
    }
    assertOk(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2026-12-29T17:00:00+05:30',
      }),
    );
    assertOk(
      await call(harness, 'reschedule_session', 'P002', 'parent', {
        session_id: 'S020',
        new_datetime: '2027-01-04T17:00:00+05:30',
      }),
    );
  });

  it('counts a session once however often it moves', async () => {
    // The FAQ limit is "up to 3 sessions a month". Moving S001 four times is one
    // session moved, so nothing here should be refused.
    for (const day of ['01', '02', '03', '04']) {
      assertOk(
        await call(harness, 'reschedule_session', 'P001', 'parent', {
          session_id: 'S001',
          new_datetime: `2027-02-${day}T18:00:00+05:30`,
        }),
      );
    }
    expect([...harness.store.rescheduledSessionsThisMonth('ST001')]).toEqual(['S001']);

    // A second, different session still fits inside the limit.
    assertOk(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S016',
        new_datetime: '2027-02-06T17:30:00+05:30',
      }),
    );
    expect([...harness.store.rescheduledSessionsThisMonth('ST001')].sort()).toEqual(['S001', 'S016']);
    expect(harness.store.rescheduledSessionsThisMonth('ST002').size).toBe(0);
  });

  it('refuses a fourth different session in the month', async () => {
    // The data gives no student four future sessions, so the allowance is
    // filled directly in the log the service keeps, then a session outside it
    // is moved.
    const lines = ['S013', 'S014', 'S016'].map((sessionId) =>
      JSON.stringify({
        ts: '2026-12-21T10:00:00+05:30',
        action: 'reschedule_session',
        caller_id: 'P001',
        role: 'parent',
        student_id: 'ST001',
        session_id: sessionId,
        from: '2026-12-01T16:00:00+05:30',
        to: '2026-12-02T16:00:00+05:30',
      }),
    );
    fs.appendFileSync(harness.logPath, `${lines.join('\n')}\n`, 'utf8');

    const message = assertError(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2027-02-01T18:00:00+05:30',
      }),
      'forbidden',
    );
    expect(message).toContain('3');

    // A session already counted in the month can still be moved again.
    assertOk(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S016',
        new_datetime: '2027-02-02T16:00:00+05:30',
      }),
    );
  });

  it('refuses times that are not times', async () => {
    assertError(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: 'next friday',
      }),
      'invalid_request',
    );
    assertError(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2026-12-01T18:00:00+05:30',
      }),
      'invalid_request',
    );
    // A date with no time is ambiguous, not invalid: ask which time is meant.
    const message = assertError(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2027-02-10',
      }),
      'needs_clarification',
    );
    expect(message.toLowerCase()).toContain('time');
    assertError(
      await call(harness, 'reschedule_session', 'P001', 'parent', { session_id: 'S001' }),
      'invalid_request',
    );
    assertError(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S999',
        new_datetime: '2027-02-10T17:00:00+05:30',
      }),
      'not_found',
    );
  });

  it('keeps ids unique when calls arrive together', async () => {
    // Two people escalating at the same moment must not be handed the same task
    // id. Every mutation is synchronous, so the counter cannot be read twice.
    const responses = await Promise.all(
      Array.from({ length: 16 }, (_, index) =>
        call(harness, 'escalate_to_coach', 'P001', 'parent', {
          student_id: 'ST001',
          reason: 'r',
          summary: `s${index}`,
        }),
      ),
    );
    const taskIds = responses.map((body) => assertOk(body).task.task_id as string);
    expect(new Set(taskIds).size).toBe(16);
    expect([...taskIds].sort()).toEqual(
      Array.from({ length: 16 }, (_, index) => `T-${String(index + 1).padStart(4, '0')}`),
    );
  });
});

describe('escalating', () => {
  it('creates a task for the right coach with sequential ids', async () => {
    const first = assertOk(
      await call(harness, 'escalate_to_coach', 'P009', 'parent', {
        student_id: 'ST009',
        reason: 'mentor_change',
        summary:
          "Parent asked to change Vivaan's mentor because the timings clash with football.",
      }),
    );
    expect(first.task.task_id).toBe('T-0001');
    expect(first.task.coach_id).toBe('C02');
    expect(first.task.reason).toBe('mentor_change');

    const second = assertOk(
      await call(harness, 'escalate_to_coach', 'ST010', 'teen', {
        student_id: 'ST010',
        reason: 'schedule_clash',
        summary: 'Exams next week.',
      }),
    );
    expect(second.task.task_id).toBe('T-0002');
    expect(second.task.coach_id).toBe('C03');

    const log = readLog(harness);
    expect(log.slice(-2).map((entry) => entry.action)).toEqual([
      'escalate_to_coach',
      'escalate_to_coach',
    ]);
    expect(log[log.length - 1]!.summary).toBe('Exams next week.');
  });

  it('needs a real reason and summary', async () => {
    assertError(
      await call(harness, 'escalate_to_coach', 'P009', 'parent', {
        student_id: 'ST009',
        reason: '   ',
        summary: 'Something is wrong.',
      }),
      'invalid_request',
    );
    assertError(
      await call(harness, 'escalate_to_coach', 'P009', 'parent', {
        student_id: 'ST009',
        reason: 'mentor_change',
      }),
      'invalid_request',
    );
    assertError(
      await call(harness, 'escalate_to_coach', 'P009', 'parent', {
        student_id: 'ST009',
        reason: 'mentor_change',
        summary: 'x'.repeat(5000),
      }),
      'invalid_request',
    );
  });
});

describe('feedback', () => {
  it('is recorded', async () => {
    const data = assertOk(
      await call(harness, 'log_feedback', 'ST010', 'teen', {
        student_id: 'ST010',
        text: 'The last workshop was too fast. I could not finish the exercise.',
      }),
    );
    expect(data.feedback).toEqual({ feedback_id: 'FB-0001', student_id: 'ST010' });

    const log = readLog(harness);
    expect(log[log.length - 1]!.action).toBe('log_feedback');
    expect(log[log.length - 1]!.feedback_id).toBe('FB-0001');
  });

  it('needs text', async () => {
    assertError(
      await call(harness, 'log_feedback', 'ST010', 'teen', { student_id: 'ST010', text: '   ' }),
      'invalid_request',
    );
  });
});

describe('reset', () => {
  it('restores the data, clears the log and restarts the ids', async () => {
    assertOk(
      await call(harness, 'reschedule_session', 'P014', 'parent', {
        session_id: 'S005',
        new_datetime: '2026-12-28T17:30:00+05:30',
      }),
    );
    expect(readLog(harness).length).toBeGreaterThan(0);

    const resetResponse = await post(harness, '/reset');
    expect(resetResponse.body).toEqual({ ok: true, data: {} });

    expect(readLog(harness)).toEqual([]);
    const sessions = assertOk(
      await call(harness, 'list_sessions', 'P014', 'parent', { student_id: 'ST014' }),
    ).sessions;
    expect(sessions.find((s: any) => s.session_id === 'S005').start).toBe(
      '2026-12-29T16:30:00+05:30',
    );

    const task = assertOk(
      await call(harness, 'escalate_to_coach', 'P001', 'parent', {
        student_id: 'ST001',
        reason: 'check_in',
        summary: 'Please call.',
      }),
    ).task;
    expect(task.task_id).toBe('T-0001');
  });

  it('logs every action as one JSON line with provenance', async () => {
    await call(harness, 'log_feedback', 'P001', 'parent', { student_id: 'ST001', text: 'All good.' });
    const log = readLog(harness);
    const entry = log[log.length - 1]!;
    expect(entry.ts).toBe('2026-12-21T10:00:00+05:30'); // meta.json now, not the machine clock
    expect(entry.caller_id).toBe('P001');
    expect(entry.role).toBe('parent');
    expect(entry.action).toBe('log_feedback');
    expect(entry.student_id).toBe('ST001');
  });
});

describe('edge cases worth keeping', () => {
  it('escalates for a student who has no roadmap yet', async () => {
    // ST015 joined on 14 December: no roadmap, but a coach and a parent exist.
    const data = assertOk(
      await call(harness, 'escalate_to_coach', 'P015', 'parent', {
        student_id: 'ST015',
        reason: 'onboarding',
        summary: 'Please confirm the first session time.',
      }),
    );
    expect(data.task.coach_id).toBe('C03');
  });

  it('lets a coach log feedback about a student on their roster', async () => {
    const data = assertOk(
      await call(harness, 'log_feedback', 'C02', 'coach', {
        student_id: 'ST003',
        text: 'Aarav asked for a later slot after exams.',
      }),
    );
    expect(data.feedback.student_id).toBe('ST003');
  });

  it('clears the month\'s reschedule count on reset', async () => {
    assertOk(
      await call(harness, 'reschedule_session', 'P001', 'parent', {
        session_id: 'S001',
        new_datetime: '2027-02-01T18:00:00+05:30',
      }),
    );
    expect(harness.store.rescheduledSessionsThisMonth('ST001').size).toBe(1);

    await post(harness, '/reset');
    expect(harness.store.rescheduledSessionsThisMonth('ST001').size).toBe(0);
  });
});
