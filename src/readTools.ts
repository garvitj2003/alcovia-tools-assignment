/** The five read-only tools. */

import { Args, str } from './args';
import { invalidRequest } from './errors';
import { search as searchFaqs } from './faqs';
import { Caller, requireStudent } from './permissions';
import { Store, Student, isPast, isUpcoming } from './store';
import { parseDateArgument } from './time';
import { faqView, progressView, roadmapView, sessionView, studentView } from './views';

export function listStudents(store: Store, caller: Caller, args: Args) {
  const nameFilter = str(args, 'name', { required: false });
  let students = caller.studentIds
    .map((studentId) => store.students.get(studentId))
    .filter((student): student is Student => student !== undefined);

  if (nameFilter) {
    const needle = nameFilter.toLowerCase();
    students = students.filter((student) => student.name.toLowerCase().includes(needle));
  }

  students.sort((left, right) => left.studentId.localeCompare(right.studentId));
  return { students: students.map(studentView) };
}

export function getRoadmap(store: Store, caller: Caller, args: Args) {
  const student = requireStudent(store, caller, args.student_id);
  return roadmapView(store.roadmap(student.studentId));
}

export function listSessions(store: Store, caller: Caller, args: Args) {
  const student = requireStudent(store, caller, args.student_id);
  const statusArg = str(args, 'status', { required: false });
  const status = statusArg === null ? null : statusArg.toLowerCase();
  if (status !== null && status !== 'upcoming' && status !== 'past') {
    throw invalidRequest(
      `status must be 'upcoming', 'past' or left out, got ${JSON.stringify(args.status)}.`,
    );
  }

  const now = store.now();
  let sessions = [...store.sessions.values()].filter(
    (session) => session.studentId === student.studentId,
  );
  if (status === 'upcoming') sessions = sessions.filter((session) => isUpcoming(session, now));
  if (status === 'past') sessions = sessions.filter((session) => isPast(session, now));
  sessions.sort((left, right) => left.startMs - right.startMs);
  return { sessions: sessions.map(sessionView) };
}

export function getProgress(store: Store, caller: Caller, args: Args) {
  const student = requireStudent(store, caller, args.student_id);
  const fromArg = str(args, 'from', { required: false });
  const toArg = str(args, 'to', { required: false });
  const start = fromArg === null ? null : parseDateArgument(fromArg, 'from');
  const end = toArg === null ? null : parseDateArgument(toArg, 'to');
  if (start !== null && end !== null && start > end) {
    throw invalidRequest(`'from' (${start}) is after 'to' (${end}).`);
  }

  let entries = store.progress.filter((entry) => entry.studentId === student.studentId);
  if (start !== null) entries = entries.filter((entry) => entry.day >= start);
  if (end !== null) entries = entries.filter((entry) => entry.day <= end);
  entries.sort((left, right) =>
    left.day === right.day
      ? left.logId.localeCompare(right.logId)
      : left.day.localeCompare(right.day),
  );
  return { entries: entries.map(progressView) };
}

export function searchFaqsTool(store: Store, caller: Caller, args: Args) {
  const query = str(args, 'query') as string;
  const results = searchFaqs(store.faqs, caller.faqAudiences, query);
  return { results: results.map(faqView) };
}
