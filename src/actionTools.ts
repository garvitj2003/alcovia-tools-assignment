/**
 * The three action tools.
 *
 * Each one really changes something: a reschedule moves a session a family is
 * counting on, an escalation puts a task in front of a coach, feedback goes into
 * the record. So every rule that could make an action wrong is checked here,
 * before anything is written, and the change is recorded in actions_log.jsonl.
 *
 * Every check and the write that follows it happen synchronously, with no
 * await in between, so two requests cannot interleave inside one action.
 */

import { Args, str } from './args';
import {
  RESCHEDULE_MONTHLY_LIMIT,
  RESCHEDULE_NOTICE_HOURS,
  inWinterBreak,
} from './config';
import { forbidden, invalidRequest, needsClarification } from './errors';
import { Caller, requireSession, requireStudent } from './permissions';
import { Store } from './store';
import { formatTimestamp, istDay, parseTimestamp } from './time';
import { sessionView } from './views';

// A bare ISO date, or a date written the way a person writes one. Both are
// answered with a question rather than a guess; anything else has to be ISO.
const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const HUMAN_DATE = /^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/;

const MAX_REASON = 200;
const MAX_TEXT = 2000;

/** Parse the requested new time, asking rather than guessing when unclear. */
function parseNewDatetime(raw: string): number {
  const text = raw.trim();
  if (ISO_DATE_ONLY.test(text)) {
    throw needsClarification(
      `${text} is a date without a time. Ask what time the session should ` +
        `start, then pass it as an ISO 8601 timestamp such as ${text}T17:30:00+05:30.`,
    );
  }
  if (HUMAN_DATE.test(text)) {
    throw needsClarification(
      `${JSON.stringify(text)} is not a timestamp I can read without guessing. ` +
        'Ask which date and time is meant, then pass it as ISO 8601, for ' +
        'example 2026-12-28T17:30:00+05:30.',
    );
  }
  return parseTimestamp(text);
}

export function rescheduleSession(store: Store, caller: Caller, args: Args) {
  const session = requireSession(store, caller, args.session_id);
  const rawNew = str(args, 'new_datetime') as string;
  const now = store.now();

  if (session.status === 'cancelled') {
    throw forbidden(
      `Session ${session.sessionId} was cancelled, so there is nothing to ` +
        'move. Book a new session through the coach instead.',
    );
  }
  if (session.status === 'completed') {
    throw forbidden(
      `Session ${session.sessionId} is marked completed, so it cannot be rescheduled.`,
    );
  }
  if (session.startMs < now) {
    throw forbidden(
      `Session ${session.sessionId} was due to start at ` +
        `${formatTimestamp(session.startMs)}, which has passed, so it cannot ` +
        'be rescheduled. If it did not happen, escalate to the coach.',
    );
  }

  const noticeMs = session.startMs - now;
  if (noticeMs < RESCHEDULE_NOTICE_HOURS * 3_600_000) {
    const hours = (noticeMs / 3_600_000).toFixed(1);
    throw forbidden(
      `Session ${session.sessionId} starts in ${hours} hours. Sessions can ` +
        `only be moved with at least ${RESCHEDULE_NOTICE_HOURS} hours' notice. ` +
        'Escalate to the coach if it cannot be kept.',
    );
  }

  const newStart = parseNewDatetime(rawNew);
  if (newStart <= now) {
    throw invalidRequest(`The new time ${formatTimestamp(newStart)} is not in the future.`);
  }
  if (inWinterBreak(istDay(newStart))) {
    throw forbidden(
      'There are no sessions between 30 December and 3 January, so a session ' +
        'cannot be moved into that window. Offer a date before 30 December or ' +
        'after 3 January.',
    );
  }

  // A session moved on top of another session leaves the family with two
  // appointments and one mentor. The dataset never overlaps a student's own
  // sessions, so treat an overlap as a mistake to refuse, not to accept.
  const newEnd = newStart + session.durationMin * 60_000;
  const clash = [...store.sessions.values()].find(
    (other) =>
      other.studentId === session.studentId &&
      other.sessionId !== session.sessionId &&
      other.status === 'scheduled' &&
      newStart < other.startMs + other.durationMin * 60_000 &&
      other.startMs < newEnd,
  );
  if (clash) {
    throw forbidden(
      `${session.studentId} already has session ${clash.sessionId} at ` +
        `${formatTimestamp(clash.startMs)}. Pick a time that does not overlap ` +
        'it, or escalate to the coach to sort out both sessions.',
    );
  }

  // "Up to 3 sessions a month" counts sessions moved, not attempts: moving the
  // same session twice is one of the three.
  const moved = store.rescheduledSessionsThisMonth(session.studentId);
  if (!moved.has(session.sessionId) && moved.size >= RESCHEDULE_MONTHLY_LIMIT) {
    throw forbidden(
      `${session.studentId} has already moved ${moved.size} sessions this ` +
        `month, the limit is ${RESCHEDULE_MONTHLY_LIMIT}. A further change has ` +
        'to go through the coach.',
    );
  }

  const previous = session.startMs;
  session.startMs = newStart;
  store.recordAction('reschedule_session', caller.callerId, caller.role, {
    student_id: session.studentId,
    session_id: session.sessionId,
    from: formatTimestamp(previous),
    to: formatTimestamp(newStart),
  });

  return { session: sessionView(session) };
}

export function escalateToCoach(store: Store, caller: Caller, args: Args) {
  const student = requireStudent(store, caller, args.student_id);
  const reason = str(args, 'reason') as string;
  const summary = str(args, 'summary') as string;
  if (reason.length > MAX_REASON) {
    throw invalidRequest(`reason must be ${MAX_REASON} characters or fewer.`);
  }
  if (summary.length > MAX_TEXT) {
    throw invalidRequest(`summary must be ${MAX_TEXT} characters or fewer.`);
  }

  const taskId = store.nextId('escalate_to_coach', 'T');
  const coachId = student.coachId;
  store.recordAction('escalate_to_coach', caller.callerId, caller.role, {
    student_id: student.studentId,
    task_id: taskId,
    coach_id: coachId,
    reason,
    summary,
  });

  return {
    task: {
      task_id: taskId,
      student_id: student.studentId,
      coach_id: coachId,
      reason,
    },
  };
}

export function logFeedback(store: Store, caller: Caller, args: Args) {
  const student = requireStudent(store, caller, args.student_id);
  const text = str(args, 'text') as string;
  if (text.length > MAX_TEXT) {
    throw invalidRequest(`text must be ${MAX_TEXT} characters or fewer.`);
  }

  const feedbackId = store.nextId('log_feedback', 'FB');
  store.recordAction('log_feedback', caller.callerId, caller.role, {
    student_id: student.studentId,
    feedback_id: feedbackId,
    text,
  });

  return { feedback: { feedback_id: feedbackId, student_id: student.studentId } };
}
