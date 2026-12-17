/**
 * Loads data/ into memory, serves it, and records actions.
 *
 * The JSON files are used as they are. Loading normalises the messy parts once
 * (DD/MM/YYYY dates, a lowercased student id, a duplicated session row, a name
 * with stray whitespace) so that no tool has to think about them again.
 *
 * State lives in memory and every mutation is synchronous, so a request can
 * never interleave inside a read-modify-write: two callers arriving at once are
 * served one after the other by the event loop, and a task id cannot be handed
 * out twice. POST /reset rebuilds the state from the untouched files and
 * empties the action log.
 */

import fs from 'node:fs';
import path from 'node:path';

import { ACTIONS_LOG, DATA_DIR } from './config';
import { notFound } from './errors';
import { formatTimestamp, parseDataDate, parseTimestamp } from './time';

export interface Student {
  studentId: string;
  name: string;
  grade: number;
  coachId: string;
  parentIds: string[];
  status: string;
  joinedOn: string;
  phone: string;
}

export interface Parent {
  parentId: string;
  name: string;
  studentIds: string[];
  phone: string;
  email: string;
}

export interface Coach {
  coachId: string;
  name: string;
  email: string;
  studentIds: string[];
}

export interface Milestone {
  milestoneId: string;
  title: string;
  status: string;
  dueDate: string;
}

export interface Goal {
  goalId: string;
  title: string;
  milestones: Milestone[];
}

export interface Roadmap {
  studentId: string;
  updatedAt: string;
  goals: Goal[];
}

export interface Session {
  sessionId: string;
  studentId: string;
  type: string;
  mentorId: string;
  mentorName: string;
  startMs: number;
  durationMin: number;
  status: string;
  internalNote: string;
  summaryForFamily: string;
}

export interface ProgressEntry {
  logId: string;
  studentId: string;
  day: string;
  text: string;
}

export interface Faq {
  faqId: string;
  question: string;
  answer: string;
  category: string;
  updatedAt: string;
  audience: string;
}

export interface ActionEntry {
  ts: string;
  action: string;
  caller_id: string;
  role: string;
  [key: string]: unknown;
}

/**
 * A session is upcoming when it is still scheduled and has not started. Time
 * decides the past, not the status column: S006 is dated 15 December but still
 * marked "scheduled" (its own note says the session happened and the sheet was
 * not updated), so trusting the status alone would tell a parent their next
 * session was last week.
 */
export const isUpcoming = (session: Session, nowMs: number): boolean =>
  session.status === 'scheduled' && session.startMs >= nowMs;

export const isPast = (session: Session, nowMs: number): boolean =>
  session.startMs < nowMs;

const readJson = <T>(dataDir: string, name: string): T =>
  JSON.parse(fs.readFileSync(path.join(dataDir, `${name}.json`), 'utf8')) as T;

const upper = (value: unknown): string => String(value).trim().toUpperCase();

export class Store {
  readonly dataDir: string;
  readonly actionsLog: string;

  students = new Map<string, Student>();
  parents = new Map<string, Parent>();
  coaches = new Map<string, Coach>();
  roadmaps = new Map<string, Roadmap>();
  sessions = new Map<string, Session>();
  progress: ProgressEntry[] = [];
  faqs: Faq[] = [];

  private nowMs = 0;

  constructor(options: { dataDir?: string; actionsLog?: string } = {}) {
    this.dataDir = options.dataDir ?? DATA_DIR;
    this.actionsLog = options.actionsLog ?? ACTIONS_LOG;
    this.reset();
  }

  /** Restore the original dataset and clear the action log. */
  reset(): void {
    const meta = readJson<{ now: string }>(this.dataDir, 'meta');
    this.nowMs = parseTimestamp(meta.now);

    this.students = new Map(
      readJson<Array<Record<string, unknown>>>(this.dataDir, 'students').map((row) => {
        const student: Student = {
          studentId: upper(row.student_id),
          // ST011 is stored as " aarav khanna"; the stray space would break
          // every name search that is not a prefix match.
          name: String(row.name).trim(),
          grade: Number(row.grade),
          coachId: String(row.coach_id),
          parentIds: (row.parent_ids as string[]).map(String),
          status: String(row.status),
          joinedOn: String(row.joined_on),
          phone: String(row.phone ?? ''),
        };
        return [student.studentId, student];
      }),
    );

    this.parents = new Map(
      readJson<Array<Record<string, unknown>>>(this.dataDir, 'parents').map((row) => {
        const parent: Parent = {
          parentId: String(row.parent_id),
          name: String(row.name),
          studentIds: (row.student_ids as string[]).map(upper),
          phone: String(row.phone ?? ''),
          email: String(row.email ?? ''),
        };
        return [parent.parentId, parent];
      }),
    );

    this.coaches = new Map(
      readJson<Array<Record<string, unknown>>>(this.dataDir, 'coaches').map((row) => {
        const coach: Coach = {
          coachId: String(row.coach_id),
          name: String(row.name),
          email: String(row.email ?? ''),
          studentIds: (row.student_ids as string[]).map(upper),
        };
        return [coach.coachId, coach];
      }),
    );

    this.roadmaps = new Map(
      readJson<Array<Record<string, unknown>>>(this.dataDir, 'roadmaps').map((row) => {
        const roadmap: Roadmap = {
          studentId: String(row.student_id),
          updatedAt: String(row.updated_at),
          goals: (row.goals as Array<Record<string, unknown>>).map((goal) => ({
            goalId: String(goal.goal_id),
            title: String(goal.title),
            milestones: (goal.milestones as Array<Record<string, unknown>>).map((m) => ({
              milestoneId: String(m.milestone_id),
              title: String(m.title),
              status: String(m.status),
              dueDate: String(m.due_date),
            })),
          })),
        };
        return [roadmap.studentId, roadmap];
      }),
    );

    this.sessions = new Map();
    for (const row of readJson<Array<Record<string, unknown>>>(this.dataDir, 'sessions')) {
      const sessionId = String(row.session_id);
      // S057 appears twice with identical content; one row is the truth.
      if (this.sessions.has(sessionId)) continue;
      this.sessions.set(sessionId, {
        sessionId,
        studentId: upper(row.student_id),
        type: String(row.type),
        mentorId: String(row.mentor_id),
        mentorName: String(row.mentor_name),
        startMs: parseTimestamp(String(row.start)),
        durationMin: Number(row.duration_min),
        status: String(row.status),
        internalNote: String(row.internal_note ?? ''),
        summaryForFamily: String(row.summary_for_family ?? ''),
      });
    }

    this.progress = readJson<Array<Record<string, unknown>>>(this.dataDir, 'progress_logs').map(
      (row) => ({
        logId: String(row.log_id),
        // L010 stores "st003".
        studentId: upper(row.student_id),
        day: parseDataDate(String(row.date)),
        text: String(row.text),
      }),
    );

    this.faqs = readJson<Array<Record<string, unknown>>>(this.dataDir, 'faqs').map((row) => ({
      faqId: String(row.faq_id),
      question: String(row.question),
      answer: String(row.answer),
      category: String(row.category ?? ''),
      updatedAt: parseDataDate(String(row.updated_at)),
      audience: String(row.audience ?? 'all'),
    }));

    fs.mkdirSync(path.dirname(this.actionsLog), { recursive: true });
    fs.writeFileSync(this.actionsLog, '');
  }

  now(): number {
    return this.nowMs;
  }

  /** Pin the clock to a specific instant. Tests use this to stand exactly on a
   * boundary; nothing in the service calls it. */
  overrideNow(value: string | number): void {
    this.nowMs = typeof value === 'number' ? value : parseTimestamp(value);
  }

  student(studentId: string): Student {
    const student = this.students.get(studentId);
    if (!student) throw notFound(`There is no student with id ${JSON.stringify(studentId)}.`);
    return student;
  }

  session(sessionId: string): Session {
    const session = this.sessions.get(sessionId);
    if (!session) throw notFound(`There is no session with id ${JSON.stringify(sessionId)}.`);
    return session;
  }

  roadmap(studentId: string): Roadmap {
    const roadmap = this.roadmaps.get(studentId);
    if (!roadmap) {
      throw notFound(
        `No roadmap is on file for ${studentId} yet, so there are no goals to ` +
          'show. A student who joined in the last few weeks may not have one. ' +
          'Do not guess what the goals are.',
      );
    }
    return roadmap;
  }

  recordAction(
    action: string,
    callerId: string,
    role: string,
    payload: Record<string, unknown>,
  ): void {
    const entry: ActionEntry = {
      ts: formatTimestamp(this.nowMs),
      action,
      caller_id: callerId,
      role,
      ...payload,
    };
    fs.appendFileSync(this.actionsLog, `${JSON.stringify(entry)}\n`, 'utf8');
  }

  readActions(): ActionEntry[] {
    if (!fs.existsSync(this.actionsLog)) return [];
    return fs
      .readFileSync(this.actionsLog, 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as ActionEntry);
  }

  /** Sequential ids for things we create, counted from the action log. */
  nextId(action: string, prefix: string): string {
    const count = this.readActions().filter((entry) => entry.action === action).length;
    return `${prefix}-${String(count + 1).padStart(4, '0')}`;
  }

  /**
   * Which of this student's sessions have been moved this calendar month. The
   * FAQ limit is "up to 3 sessions a month", so moving one session three times
   * uses one of the three, not three.
   */
  rescheduledSessionsThisMonth(studentId: string): Set<string> {
    const month = formatTimestamp(this.nowMs).slice(0, 7);
    const moved = new Set<string>();
    for (const entry of this.readActions()) {
      if (
        entry.action === 'reschedule_session' &&
        entry.student_id === studentId &&
        String(entry.ts).slice(0, 7) === month
      ) {
        moved.add(String(entry.session_id));
      }
    }
    return moved;
  }
}
