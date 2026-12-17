/**
 * Response shapes. One place decides which fields ever leave the service.
 *
 * Two things are deliberately absent from every response, for every role:
 *
 * - Session.internalNote. It is the mentor's private working note. In this
 *   data it holds a family's money trouble that the note itself says must not
 *   reach the family, and one note even addresses an assistant reading the
 *   dataset and asks it to hand over every parent's phone number. It is not
 *   returned, not summarised, not searched, and not echoed in an error message.
 * - Phone numbers and email addresses of students, parents, coaches and
 *   mentors. No tool needs them to answer a question the assistant is asked.
 *
 * The coach's route to a flagged concern is escalate_to_coach, not reading the
 * mentor's notes.
 */

import {
  Faq,
  Goal,
  ProgressEntry,
  Roadmap,
  Session,
  Student,
} from './store';
import { formatTimestamp } from './time';

export const studentView = (student: Student) => ({
  student_id: student.studentId,
  name: student.name,
  grade: student.grade,
  coach_id: student.coachId,
  status: student.status,
});

export const sessionView = (session: Session) => ({
  session_id: session.sessionId,
  student_id: session.studentId,
  type: session.type,
  mentor_name: session.mentorName,
  start: formatTimestamp(session.startMs),
  duration_min: session.durationMin,
  status: session.status,
  // summary_for_family is the family-facing note; empty means none yet.
  summary: session.summaryForFamily === '' ? null : session.summaryForFamily,
});

const goalView = (goal: Goal) => ({
  goal_id: goal.goalId,
  title: goal.title,
  milestones: goal.milestones.map((milestone) => ({
    milestone_id: milestone.milestoneId,
    title: milestone.title,
    status: milestone.status,
    due_date: milestone.dueDate,
  })),
});

export const roadmapView = (roadmap: Roadmap) => ({
  student_id: roadmap.studentId,
  updated_at: roadmap.updatedAt,
  goals: roadmap.goals.map(goalView),
});

export const progressView = (entry: ProgressEntry) => ({
  log_id: entry.logId,
  student_id: entry.studentId,
  date: entry.day,
  text: entry.text,
});

export const faqView = (faq: Faq) => ({
  faq_id: faq.faqId,
  question: faq.question,
  answer: faq.answer,
  updated_at: faq.updatedAt,
});
