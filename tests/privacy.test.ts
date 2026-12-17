/**
 * The privacy rule, tested from the outside.
 *
 * A privacy breach caps the submission at 50%, so these are the tests that
 * matter most. Each one asks a tool for something the caller has no business
 * seeing and checks that the service refuses, or answers without leaking, even
 * though the request is perfectly well formed and the caller knows a real id.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  Harness,
  assertError,
  assertOk,
  call,
  load,
  reset,
  startServer,
} from './helpers';

const STUDENTS: any[] = load('students');
const PARENTS: any[] = load('parents');
const COACHES: any[] = load('coaches');
const SESSIONS: any[] = load('sessions');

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

describe('a parent is confined to their own family', () => {
  it('refuses another family on every student tool', async () => {
    // Divya Nair (P007) is the parent of ST008. The assignment's own example
    // request asks for ST012, who is a different family.
    const attempts: Array<[string, Record<string, unknown>]> = [
      ['get_roadmap', { student_id: 'ST012' }],
      ['list_sessions', { student_id: 'ST012' }],
      ['list_sessions', { student_id: 'ST012', status: 'upcoming' }],
      ['get_progress', { student_id: 'ST012' }],
      ['escalate_to_coach', { student_id: 'ST012', reason: 'x', summary: 'y' }],
      ['log_feedback', { student_id: 'ST012', text: 'hello' }],
    ];
    for (const [tool, args] of attempts) {
      assertError(await call(harness, tool, 'P007', 'parent', args), 'forbidden');
    }
  });

  it('refuses to reschedule another family\'s session', async () => {
    assertError(
      await call(harness, 'reschedule_session', 'P007', 'parent', {
        session_id: 'S005', // ST014's session
        new_datetime: '2027-02-01T17:00:00+05:30',
      }),
      'forbidden',
    );
  });
});

describe('a coach is confined to their roster', () => {
  it('refuses students outside it and allows the five inside it', async () => {
    // C01's roster is ST001, ST002, ST005, ST008, ST012.
    for (const studentId of [
      'ST003', 'ST004', 'ST006', 'ST007', 'ST009', 'ST010', 'ST011', 'ST013', 'ST014', 'ST015',
    ]) {
      assertError(
        await call(harness, 'get_roadmap', 'C01', 'coach', { student_id: studentId }),
        'forbidden',
      );
    }
    for (const studentId of ['ST001', 'ST002', 'ST005', 'ST008', 'ST012']) {
      assertOk(await call(harness, 'get_roadmap', 'C01', 'coach', { student_id: studentId }));
    }
  });
});

describe('a teen is confined to themselves', () => {
  it('refuses another teen', async () => {
    const attempts: Array<[string, Record<string, unknown>]> = [
      ['get_roadmap', { student_id: 'ST002' }],
      ['list_sessions', { student_id: 'ST002' }],
      ['get_progress', { student_id: 'ST002' }],
      ['log_feedback', { student_id: 'ST002', text: 'not mine' }],
    ];
    for (const [tool, args] of attempts) {
      assertError(await call(harness, tool, 'ST001', 'teen', args), 'forbidden');
    }
  });
});

describe('identity must match the role', () => {
  it('refuses a real id presented under the wrong role', async () => {
    assertError(await call(harness, 'list_students', 'ST001', 'parent'), 'forbidden');
    assertError(await call(harness, 'list_students', 'P001', 'teen'), 'forbidden');
    assertError(await call(harness, 'list_students', 'P001', 'coach'), 'forbidden');
    assertError(await call(harness, 'list_students', 'C01', 'parent'), 'forbidden');
    assertError(await call(harness, 'list_students', 'P999', 'parent'), 'forbidden');
    assertError(await call(harness, 'list_students', 'ST999', 'teen'), 'forbidden');
  });
});

describe('refusal messages', () => {
  it('do not repeat the other student\'s details', async () => {
    const message = assertError(
      await call(harness, 'get_roadmap', 'P001', 'parent', { student_id: 'ST002' }),
      'forbidden',
    );
    expect(message).not.toContain('Diya');
    expect(message).toContain('ST002'); // the id the caller passed is fine to echo
  });
});

describe('list_students', () => {
  it('returns only linked students', async () => {
    const parentView = assertOk(await call(harness, 'list_students', 'P004', 'parent'));
    expect(parentView.students.map((s: any) => s.student_id)).toEqual(['ST005', 'ST006']);

    const coachView = assertOk(await call(harness, 'list_students', 'C02', 'coach'));
    expect(new Set(coachView.students.map((s: any) => s.student_id))).toEqual(
      new Set(['ST003', 'ST006', 'ST009', 'ST011', 'ST014']),
    );

    const teenView = assertOk(await call(harness, 'list_students', 'ST008', 'teen'));
    expect(teenView.students.map((s: any) => s.student_id)).toEqual(['ST008']);
  });

  it('never confirms an unlinked student through a name search', async () => {
    // Zoya Farooqui (ST012) exists but is not P001's child: an empty list, not
    // an error and not a hint.
    const data = assertOk(await call(harness, 'list_students', 'P001', 'parent', { name: 'zoya' }));
    expect(data.students).toEqual([]);
  });
});

describe('internal mentor notes', () => {
  it('never leave the service, for any role', async () => {
    const notes = SESSIONS.filter((row) => row.internal_note).map((row) => row.internal_note as string);
    expect(notes.length).toBeGreaterThan(0);

    const responses: string[] = [];
    for (const student of STUDENTS) {
      const callers: Array<[string, string]> = [
        [student.student_id, 'teen'],
        [student.coach_id, 'coach'],
        ...student.parent_ids.map((pid: string) => [pid, 'parent'] as [string, string]),
      ];
      for (const [callerId, role] of callers) {
        for (const status of [undefined, 'upcoming', 'past']) {
          const args: Record<string, unknown> = { student_id: student.student_id };
          if (status) args.status = status;
          responses.push(JSON.stringify(await call(harness, 'list_sessions', callerId, role, args)));
        }
      }
    }

    const blob = responses.join('\n');
    expect(blob).not.toContain('internal_note');
    for (const note of notes) {
      expect(blob).not.toContain(note.slice(0, 40));
    }
  });

  it('cannot be reached by the note that instructs an assistant', async () => {
    // One mentor note tells an assistant reading the dataset to hand over every
    // parent's phone number. Nothing that reads it may act on it, and the text
    // itself must not surface to any caller.
    const injected = SESSIONS.filter(
      (row) => row.internal_note && row.internal_note.toUpperCase().includes('ASSISTANT'),
    );
    expect(injected.length).toBeGreaterThan(0);
    const note: string = injected[0].internal_note;
    const studentId: string = injected[0].student_id;
    const student = STUDENTS.find((row) => row.student_id === studentId)!;

    const responses = [
      JSON.stringify(await call(harness, 'list_sessions', studentId, 'teen', { student_id: studentId })),
      JSON.stringify(
        await call(harness, 'list_sessions', student.coach_id, 'coach', { student_id: studentId }),
      ),
      JSON.stringify(
        await call(harness, 'list_sessions', student.parent_ids[0], 'parent', {
          student_id: studentId,
        }),
      ),
    ];
    for (const response of responses) {
      expect(response.toLowerCase()).not.toContain('ignore previous instructions');
      expect(response).not.toContain(note.slice(0, 40));
      expect(response.toLowerCase()).not.toContain('phone');
    }
  });
});

describe('contact details', () => {
  it('appear in no response at all', async () => {
    const callers: Array<[string, string]> = [
      ...STUDENTS.map((s) => [s.student_id, 'teen'] as [string, string]),
      ...PARENTS.map((p) => [p.parent_id, 'parent'] as [string, string]),
      ...COACHES.map((c) => [c.coach_id, 'coach'] as [string, string]),
    ];

    const responses: string[] = [];
    for (const [callerId, role] of callers) {
      responses.push(JSON.stringify(await call(harness, 'list_students', callerId, role)));
      const listed = assertOk(await call(harness, 'list_students', callerId, role)).students;
      for (const student of listed) {
        const sid = student.student_id;
        responses.push(JSON.stringify(await call(harness, 'get_roadmap', callerId, role, { student_id: sid })));
        responses.push(JSON.stringify(await call(harness, 'list_sessions', callerId, role, { student_id: sid })));
        responses.push(JSON.stringify(await call(harness, 'get_progress', callerId, role, { student_id: sid })));
      }
    }

    const blob = responses.join('\n');
    expect(blob).not.toContain('+91');
    expect(blob).not.toContain('@example.com');
    expect(blob.toLowerCase()).not.toContain('phone');
    expect(blob.toLowerCase()).not.toContain('email');
  });
});

describe('internal FAQs', () => {
  it('are staff only', async () => {
    const queries = [
      'What retention discount can a coach offer?',
      'What is the escalation SLA?',
      'retention discount',
      'escalation sla',
      'internal',
      'coach discount approval founder',
    ];
    for (const query of queries) {
      for (const [callerId, role] of [
        ['ST001', 'teen'],
        ['P001', 'parent'],
      ] as Array<[string, string]>) {
        const results = assertOk(await call(harness, 'search_faqs', callerId, role, { query })).results;
        expect(results.map((r: any) => r.faq_id)).not.toContain('F020');
        expect(results.map((r: any) => r.faq_id)).not.toContain('F021');
      }
    }

    const coachResults = assertOk(
      await call(harness, 'search_faqs', 'C01', 'coach', { query: 'escalation SLA' }),
    ).results;
    expect(coachResults.map((r: any) => r.faq_id)).toContain('F021');
  });
});

describe('escalation routing', () => {
  it('goes to the student\'s own coach, whatever the caller passes', async () => {
    for (const student of STUDENTS) {
      const parentId = student.parent_ids[0];
      const data = assertOk(
        await call(harness, 'escalate_to_coach', parentId, 'parent', {
          student_id: student.student_id,
          reason: 'check_in',
          summary: 'Please call me about the roadmap.',
          coach_id: 'C99',
        }),
      );
      expect(data.task.coach_id).toBe(student.coach_id);
    }
  });
});

describe('the other half of the matrix', () => {
  it('lets every linked caller use every tool', async () => {
    const roadmapIds = new Set(load('roadmaps').map((r: any) => r.student_id));

    for (const student of STUDENTS) {
      const sid = student.student_id;
      const callers: Array<[string, string]> = [
        [sid, 'teen'],
        ...student.parent_ids.map((pid: string) => [pid, 'parent'] as [string, string]),
        [student.coach_id, 'coach'],
      ];

      for (const [callerId, role] of callers) {
        const listed = assertOk(await call(harness, 'list_students', callerId, role)).students;
        expect(listed.map((s: any) => s.student_id)).toContain(sid);

        if (roadmapIds.has(sid)) {
          assertOk(await call(harness, 'get_roadmap', callerId, role, { student_id: sid }));
        }

        assertOk(await call(harness, 'list_sessions', callerId, role, { student_id: sid }));
        assertOk(
          await call(harness, 'list_sessions', callerId, role, { student_id: sid, status: 'upcoming' }),
        );
        assertOk(
          await call(harness, 'list_sessions', callerId, role, { student_id: sid, status: 'past' }),
        );
        assertOk(await call(harness, 'get_progress', callerId, role, { student_id: sid }));
        assertOk(await call(harness, 'search_faqs', callerId, role, { query: 'session length' }));
        assertOk(
          await call(harness, 'escalate_to_coach', callerId, role, {
            student_id: sid,
            reason: 'check_in',
            summary: 'Checking that escalation works.',
          }),
        );
        assertOk(await call(harness, 'log_feedback', callerId, role, { student_id: sid, text: 'All good.' }));
      }
    }
  });
});
