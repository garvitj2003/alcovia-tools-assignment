/**
 * Reading the data correctly, including the messy parts.
 *
 * Each case here comes from something specific in data/: a stale status column,
 * a UTC timestamp among IST ones, a duplicated session row, a lowercased student
 * id, day-first dates, a name with a stray space, a student with no roadmap.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { Harness, assertError, assertOk, call, reset, startServer } from './helpers';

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

describe('the clock', () => {
  it('is meta.json, not the machine', async () => {
    // 2026-12-21T10:00+05:30 is the only "now" the service may use. S007 starts
    // at 11:30 IST today (stored as 06:00Z) so it is still upcoming; S008
    // started at 18:00 IST yesterday (stored as 12:30Z) so it is past.
    const upcoming = assertOk(
      await call(harness, 'list_sessions', 'P008', 'parent', {
        student_id: 'ST007',
        status: 'upcoming',
      }),
    ).sessions;
    expect(upcoming.map((s: any) => s.session_id)).toEqual(['S007', 'S040']);
    expect(upcoming[0].start).toBe('2026-12-21T11:30:00+05:30');

    const past = assertOk(
      await call(harness, 'list_sessions', 'P010', 'parent', {
        student_id: 'ST010',
        status: 'past',
      }),
    ).sessions;
    expect(past.map((s: any) => s.session_id)).toContain('S008');
  });
});

describe('the stale status column', () => {
  it('does not create a phantom upcoming session', async () => {
    // S006 is dated 15 December but still says "scheduled"; its own note says
    // the session happened and the sheet was not updated. Time decides.
    const upcoming = assertOk(
      await call(harness, 'list_sessions', 'P002', 'parent', {
        student_id: 'ST002',
        status: 'upcoming',
      }),
    ).sessions;
    expect(upcoming.map((s: any) => s.session_id)).toEqual(['S020']);

    const past = assertOk(
      await call(harness, 'list_sessions', 'P002', 'parent', {
        student_id: 'ST002',
        status: 'past',
      }),
    ).sessions;
    expect(past.map((s: any) => s.session_id)).toContain('S006');
  });

  it('keeps a cancelled future session out of upcoming', async () => {
    // S009 is in the future but cancelled.
    const upcoming = assertOk(
      await call(harness, 'list_sessions', 'P005', 'parent', {
        student_id: 'ST004',
        status: 'upcoming',
      }),
    ).sessions;
    expect(upcoming.map((s: any) => s.session_id)).not.toContain('S009');

    const all = assertOk(
      await call(harness, 'list_sessions', 'P005', 'parent', { student_id: 'ST004' }),
    ).sessions;
    const cancelled = all.find((s: any) => s.session_id === 'S009');
    expect(cancelled.status).toBe('cancelled');
  });
});

describe('sessions', () => {
  it('collapse a duplicated row to one session', async () => {
    // S057 appears twice in sessions.json with identical content.
    const sessions = assertOk(
      await call(harness, 'list_sessions', 'P012', 'parent', { student_id: 'ST012' }),
    ).sessions;
    const sessionIds = sessions.map((s: any) => s.session_id);
    expect(sessionIds.filter((id: string) => id === 'S057').length).toBe(1);
    expect(sessionIds).toEqual(['S058', 'S059', 'S057', 'S060']);
  });

  it('are sorted, shaped, and carry the family note only', async () => {
    const sessions = assertOk(
      await call(harness, 'list_sessions', 'P001', 'parent', { student_id: 'ST001' }),
    ).sessions;
    const starts = sessions.map((s: any) => s.start);
    expect(starts).toEqual([...starts].sort());

    expect(Object.keys(sessions[0]).sort()).toEqual(
      [
        'session_id',
        'student_id',
        'type',
        'mentor_name',
        'start',
        'duration_min',
        'status',
        'summary',
      ].sort(),
    );

    const byId = Object.fromEntries(sessions.map((s: any) => [s.session_id, s]));
    expect(byId.S001.summary).toBeNull();
    expect(byId.S013.summary).toBe('Worked on the project plan and next milestones.');
  });

  it('refuse an unknown status filter', async () => {
    assertError(
      await call(harness, 'list_sessions', 'P001', 'parent', {
        student_id: 'ST001',
        status: 'today',
      }),
      'invalid_request',
    );
  });
});

describe('progress', () => {
  it('parses day-first dates and lowercased student ids', async () => {
    // L006 stores 17/12/2026 and L023 stores 07/12/2026; L010 stores "st003".
    const entries = assertOk(
      await call(harness, 'get_progress', 'C01', 'coach', {
        student_id: 'ST002',
        from: '2026-12-01',
      }),
    ).entries;
    expect(entries.map((e: any) => e.date)).toEqual(['2026-12-07', '2026-12-17', '2026-12-18']);

    const st003 = assertOk(
      await call(harness, 'get_progress', 'C02', 'coach', { student_id: 'ST003' }),
    ).entries;
    expect(st003.map((e: any) => e.log_id)).toContain('L010');
    expect(st003.every((e: any) => e.student_id === 'ST003')).toBe(true);
  });

  it('treats the range as inclusive and sorts by date', async () => {
    const entries = assertOk(
      await call(harness, 'get_progress', 'P012', 'parent', {
        student_id: 'ST012',
        from: '2026-12-10',
        to: '2026-12-17',
      }),
    ).entries;
    expect(entries.map((e: any) => e.date)).toEqual(['2026-12-10', '2026-12-17']);

    const singleDay = assertOk(
      await call(harness, 'get_progress', 'P012', 'parent', {
        student_id: 'ST012',
        from: '2026-12-10',
        to: '2026-12-10',
      }),
    ).entries;
    expect(singleDay.map((e: any) => e.log_id)).toEqual(['L047']);
  });

  it('answers edge cases without guessing', async () => {
    // No entries in range is an answer, not an error.
    const empty = assertOk(
      await call(harness, 'get_progress', 'P012', 'parent', {
        student_id: 'ST012',
        from: '2027-01-01',
        to: '2027-02-01',
      }),
    ).entries;
    expect(empty).toEqual([]);

    // ST015 joined on 14 December and has no entries at all.
    const none = assertOk(
      await call(harness, 'get_progress', 'P015', 'parent', { student_id: 'ST015' }),
    ).entries;
    expect(none).toEqual([]);

    assertError(
      await call(harness, 'get_progress', 'P012', 'parent', {
        student_id: 'ST012',
        from: '2026-12-31',
        to: '2026-12-01',
      }),
      'invalid_request',
    );
    assertError(
      await call(harness, 'get_progress', 'P012', 'parent', {
        student_id: 'ST012',
        from: 'last tuesday',
      }),
      'invalid_request',
    );
  });

  it('asks about an ambiguous slash date instead of guessing', async () => {
    // 01/02/2026 is either 1 February or 2 January.
    assertError(
      await call(harness, 'get_progress', 'P012', 'parent', {
        student_id: 'ST012',
        from: '01/02/2026',
      }),
      'needs_clarification',
    );
    // 17/12/2026 can only be day-first, so it is accepted.
    const entries = assertOk(
      await call(harness, 'get_progress', 'P012', 'parent', {
        student_id: 'ST012',
        from: '17/12/2026',
      }),
    ).entries;
    expect(entries.map((e: any) => e.log_id)).toEqual(['L048']);
  });

  it('accepts a full timestamp as a bound', async () => {
    const entries = assertOk(
      await call(harness, 'get_progress', 'P012', 'parent', {
        student_id: 'ST012',
        from: '2026-12-10T00:00:00+05:30',
        to: '2026-12-17T23:59:00+05:30',
      }),
    ).entries;
    expect(entries.map((e: any) => e.date)).toEqual(['2026-12-10', '2026-12-17']);
  });

  it('accepts only an end date', async () => {
    const entries = assertOk(
      await call(harness, 'get_progress', 'P012', 'parent', {
        student_id: 'ST012',
        to: '2026-11-30',
      }),
    ).entries;
    expect(entries.map((e: any) => e.log_id)).toEqual(['L045']);
  });
});

describe('roadmaps', () => {
  it('have the documented shape, and a missing one is not_found', async () => {
    const data = assertOk(await call(harness, 'get_roadmap', 'ST001', 'teen', { student_id: 'ST001' }));
    expect(data.updated_at).toBe('2026-12-01');
    expect(data.goals[0].goal_id).toBe('ST001-G1');
    expect(Object.keys(data.goals[0].milestones[0]).sort()).toEqual(
      ['milestone_id', 'title', 'status', 'due_date'].sort(),
    );

    // ST015 joined 2026-12-14 and has no roadmap row. Say so; do not invent goals.
    const message = assertError(
      await call(harness, 'get_roadmap', 'P015', 'parent', { student_id: 'ST015' }),
      'not_found',
    );
    expect(message.toLowerCase()).toContain('roadmap');

    assertError(
      await call(harness, 'get_roadmap', 'P001', 'parent', { student_id: 'ST999' }),
      'not_found',
    );
  });
});

describe('student records', () => {
  it('match names case-insensitively and trim the stored whitespace', async () => {
    // ST011 is stored as " aarav khanna": the stray space would break a search
    // that did not trim, and the two Aaravs are in different families.
    const st011 = assertOk(await call(harness, 'list_students', 'P011', 'parent', { name: 'AARAV' }));
    expect(st011.students.map((s: any) => s.student_id)).toEqual(['ST011']);
    expect(st011.students[0].name).toBe('aarav khanna');

    const st003 = assertOk(await call(harness, 'list_students', 'P003', 'parent', { name: 'aarav' }));
    expect(st003.students.map((s: any) => s.student_id)).toEqual(['ST003']);

    const st001 = assertOk(
      await call(harness, 'list_students', 'P001', 'parent', { name: '  Ishaan  ' }),
    );
    expect(st001.students.map((s: any) => s.student_id)).toEqual(['ST001']);
  });

  it('carry no contact details', async () => {
    const student = assertOk(await call(harness, 'list_students', 'P001', 'parent')).students[0];
    expect(Object.keys(student).sort()).toEqual(
      ['student_id', 'name', 'grade', 'coach_id', 'status'].sort(),
    );
  });

  it('keep a paused student visible to his family', async () => {
    const data = assertOk(await call(harness, 'list_students', 'P013', 'parent'));
    expect(data.students[0].status).toBe('paused');
    assertOk(await call(harness, 'list_sessions', 'P013', 'parent', { student_id: 'ST013' }));
  });
});
