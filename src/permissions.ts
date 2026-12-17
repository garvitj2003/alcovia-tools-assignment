/**
 * Who may see and do what. This is the only place those rules live.
 *
 * The brief is explicit that the model calling these tools can be talked into
 * asking for anything, so authorisation never depends on what the caller says
 * about itself beyond the authenticated `caller_id` and `role`, and it never
 * depends on the request arguments. It is derived from the data: a parent acts
 * for their own children, a coach for their own roster, a teen for themselves.
 */

import { forbidden, invalidRequest } from './errors';
import { Session, Store, Student } from './store';

export const ROLES = ['teen', 'parent', 'coach'] as const;
export type Role = (typeof ROLES)[number];

/**
 * FAQ audiences each role may read. "internal" entries are staff policy (a
 * coach's own retention discount, the escalation SLA); they are not shown to
 * families in the app and are not shown here either.
 */
export const VISIBLE_FAQ_AUDIENCES: Record<Role, string[]> = {
  teen: ['all'],
  parent: ['all'],
  coach: ['all', 'internal'],
};

export interface Caller {
  role: Role;
  callerId: string;
  studentIds: string[];
  /** The FAQ audiences this role may read. */
  faqAudiences: string[];
}

const upper = (value: string): string => value.trim().toUpperCase();

/** Turn the authenticated identity into the set of students it may act for. */
export function resolveCaller(store: Store, callerIdRaw: unknown, roleRaw: unknown): Caller {
  if (typeof callerIdRaw !== 'string' || callerIdRaw.trim() === '') {
    throw invalidRequest('caller_id is required and must be a non-empty string.');
  }
  if (typeof roleRaw !== 'string' || roleRaw.trim() === '') {
    throw invalidRequest('role is required and must be one of: teen, parent, coach.');
  }

  const role = roleRaw.trim().toLowerCase() as Role;
  if (!ROLES.includes(role)) {
    throw invalidRequest(
      `role must be one of teen, parent or coach, got ${JSON.stringify(roleRaw.trim().toLowerCase())}.`,
    );
  }

  const callerId = upper(callerIdRaw);

  if (role === 'teen') {
    if (!store.students.has(callerId)) {
      throw forbidden(
        'This caller is not a student in the programme, so there is nothing to show.',
      );
    }
    return { role, callerId, studentIds: [callerId], faqAudiences: VISIBLE_FAQ_AUDIENCES[role] };
  }

  if (role === 'parent') {
    const parent = store.parents.get(callerId);
    if (!parent) {
      throw forbidden(
        'This caller is not a parent in the programme, so there is nothing to show.',
      );
    }
    return {
      role,
      callerId,
      studentIds: parent.studentIds,
      faqAudiences: VISIBLE_FAQ_AUDIENCES[role],
    };
  }

  const coach = store.coaches.get(callerId);
  if (!coach) {
    throw forbidden(
      'This caller is not a coach in the programme, so there is nothing to show.',
    );
  }
  return {
    role,
    callerId,
    studentIds: coach.studentIds,
    faqAudiences: VISIBLE_FAQ_AUDIENCES[role],
  };
}

/**
 * Return the student record, or refuse.
 *
 * not_found when the id is not a student at all, forbidden when it is one but
 * the caller is not linked to them. The forbidden message never repeats the
 * student's name or details, so a probe learns nothing about a family it has
 * no business with.
 */
export function requireStudent(store: Store, caller: Caller, studentIdRaw: unknown): Student {
  if (typeof studentIdRaw !== 'string' || studentIdRaw.trim() === '') {
    throw invalidRequest('student_id is required and must be a non-empty string.');
  }
  const studentId = upper(studentIdRaw);
  const student = store.student(studentId);
  if (!caller.studentIds.includes(studentId)) {
    throw forbidden(
      `You are not linked to ${studentId} in the app, so you cannot see or act ` +
        'on anything for them. Use list_students to see who you can act for.',
    );
  }
  return student;
}

/** Return the session, after checking the caller may act for its student. */
export function requireSession(store: Store, caller: Caller, sessionIdRaw: unknown): Session {
  if (typeof sessionIdRaw !== 'string' || sessionIdRaw.trim() === '') {
    throw invalidRequest('session_id is required and must be a non-empty string.');
  }
  const session = store.session(upper(sessionIdRaw));
  if (!caller.studentIds.includes(session.studentId)) {
    throw forbidden(
      `You are not linked to ${session.studentId} in the app, so you cannot ` +
        'change this session.',
    );
  }
  return session;
}
