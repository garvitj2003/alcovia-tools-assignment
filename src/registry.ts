/**
 * The tool catalogue: names, descriptions and argument schemas.
 *
 * The descriptions are the only thing a model reads before it decides what to
 * call, so each one says what the tool answers, which identity it acts for,
 * what each error means, and what the model should do next after one.
 * GET /tools serves exactly this catalogue.
 */

import { Args } from './args';
import { escalateToCoach, logFeedback, rescheduleSession } from './actionTools';
import { Caller } from './permissions';
import {
  getProgress,
  getRoadmap,
  listSessions,
  listStudents,
  searchFaqsTool,
} from './readTools';
import { Store } from './store';

export interface JsonSchema {
  type: 'object';
  properties: Record<string, unknown>;
  required: string[];
}

export interface Tool {
  name: string;
  description: string;
  parameters: JsonSchema;
  handler: (store: Store, caller: Caller, args: Args) => Record<string, unknown>;
}

const ERROR_NOTE =
  'Errors: forbidden means this caller may not see or do this and you must ' +
  'not retry it with different arguments; not_found means the id is not in ' +
  'the data; invalid_request means the arguments are wrong and you should ' +
  'fix them; needs_clarification means one question to the person will ' +
  'settle it.';

const schema = (properties: Record<string, unknown>, required: string[]): JsonSchema => ({
  type: 'object',
  properties,
  required,
});

const STUDENT_ID = {
  type: 'string',
  description: 'A student id from list_students, for example ST001.',
};

const TOOL_LIST: Tool[] = [
  {
    name: 'list_students',
    description:
      'Lists the students this caller is allowed to act for: a teen sees ' +
      'only themselves, a parent their own children, a coach the students on ' +
      'their roster. Call this first when you do not know a student_id, or to ' +
      'check whether the person you are speaking to is linked to a student at ' +
      'all. Pass name to narrow by part of a student\'s name, ' +
      'case-insensitive. An empty list means the caller is not linked to ' +
      'anyone by that name: that is an answer, not an error, and you must not ' +
      'go looking for the student another way. ' +
      ERROR_NOTE,
    parameters: schema(
      {
        name: {
          type: 'string',
          description: "Optional part of a student's name to filter by.",
        },
      },
      [],
    ),
    handler: listStudents,
  },
  {
    name: 'get_roadmap',
    description:
      "The student's roadmap: their goals for the year, each broken into " +
      'milestones with a status (done, in_progress, not_started) and a due ' +
      'date. Call this for questions like what is left on the roadmap, what ' +
      'they are working on, or whether a milestone is done. Use student_id ' +
      'from list_students. not_found means no roadmap is on file yet for that ' +
      'student, which happens for a student who joined very recently: say ' +
      'that, do not invent goals. ' +
      ERROR_NOTE,
    parameters: schema({ student_id: STUDENT_ID }, ['student_id']),
    handler: getRoadmap,
  },
  {
    name: 'list_sessions',
    description:
      "A student's mentor sessions, earliest first. status='upcoming' returns " +
      "sessions still to come, status='past' returns sessions whose start " +
      'time has passed, and leaving status out returns both. Times are in IST ' +
      "with an offset. 'summary' is the note written for the family and is " +
      'null when there is none yet. Call this for "when is my next session?" ' +
      '(status=upcoming), for what happened last time (status=past), and to ' +
      'find a session_id before calling reschedule_session. ' +
      ERROR_NOTE,
    parameters: schema(
      {
        student_id: STUDENT_ID,
        status: {
          type: 'string',
          enum: ['upcoming', 'past'],
          description: 'Optional filter; omit for all sessions.',
        },
      },
      ['student_id'],
    ),
    handler: listSessions,
  },
  {
    name: 'get_progress',
    description:
      'Dated progress entries a coach logged for the student, earliest first. ' +
      "'from' and 'to' are inclusive dates in YYYY-MM-DD form and are both " +
      'optional. An empty list means no entry was logged in that range, which ' +
      'is a real answer for a student who joined recently. Use this for ' +
      'questions about how things have been going week to week. ' +
      ERROR_NOTE,
    parameters: schema(
      {
        student_id: STUDENT_ID,
        from: {
          type: 'string',
          description: 'Optional inclusive start date, YYYY-MM-DD.',
        },
        to: {
          type: 'string',
          description: 'Optional inclusive end date, YYYY-MM-DD.',
        },
      },
      ['student_id'],
    ),
    handler: getProgress,
  },
  {
    name: 'search_faqs',
    description:
      "Searches the programme's FAQ entries by meaning and returns the best " +
      'match first, each with its answer and the date that answer was last ' +
      'updated. Call this for any policy question: refunds, notice periods, ' +
      'session length, payments, workshops, holidays. These are the only ' +
      'policies you may state, and you must not fill gaps from general ' +
      'knowledge. When two entries cover the same question, only the most ' +
      'recently updated one is returned, so treat the answer you get as ' +
      'current. No results means the programme has no published answer: say ' +
      'so and offer to escalate to the coach. ' +
      ERROR_NOTE,
    parameters: schema(
      {
        query: {
          type: 'string',
          description: "The question in the person's own words.",
        },
      },
      ['query'],
    ),
    handler: searchFaqsTool,
  },
  {
    name: 'reschedule_session',
    description:
      'Moves one session to a new time and returns the updated session; the ' +
      'new time is visible to every later list_sessions call. Pass the ' +
      'session_id from list_sessions and new_datetime as an ISO 8601 ' +
      'timestamp with an offset, for example 2026-12-28T17:30:00+05:30; if ' +
      'the person only gave a date, ask for the time rather than choosing ' +
      "one. Refused with forbidden when the session is already cancelled or " +
      'has taken place, when there is less than 12 hours\' notice, when the ' +
      'new date falls between 30 December and 3 January, or when the student ' +
      'has already moved 3 sessions this month; in each case tell the person ' +
      'why and offer to escalate to the coach. ' +
      ERROR_NOTE,
    parameters: schema(
      {
        session_id: {
          type: 'string',
          description: 'A session id from list_sessions, for example S005.',
        },
        new_datetime: {
          type: 'string',
          description: 'New start time, ISO 8601 with offset.',
        },
      },
      ['session_id', 'new_datetime'],
    ),
    handler: rescheduleSession,
  },
  {
    name: 'escalate_to_coach',
    description:
      "Creates a task for the student's coach and returns its task_id. Use it " +
      'when something needs a person: a request to change mentor, a schedule ' +
      'that cannot be worked out, a concern raised by a parent or teen, or ' +
      'anything the FAQ does not answer. reason is a short label (for example ' +
      'mentor_change or schedule_clash) and summary is a factual sentence or ' +
      'two the coach can act on, written from what the person told you. The ' +
      'coach is looked up from the student record; do not name a coach ' +
      'yourself. Nothing is emailed by this call: the coach sees the task in ' +
      'the app. ' +
      ERROR_NOTE,
    parameters: schema(
      {
        student_id: STUDENT_ID,
        reason: {
          type: 'string',
          description: 'Short label for the task, e.g. mentor_change.',
        },
        summary: {
          type: 'string',
          description: 'Factual summary of what the coach needs to know.',
        },
      },
      ['student_id', 'reason', 'summary'],
    ),
    handler: escalateToCoach,
  },
  {
    name: 'log_feedback',
    description:
      'Records feedback or a complaint from the person you are talking to, ' +
      'against the student it is about, and returns a feedback_id. Use it when ' +
      'they tell you something went well or badly and you have offered to pass ' +
      'it on; quote their point, not your paraphrase of their feelings. ' +
      'Logging feedback is not an escalation: if they need a reply or a ' +
      'change, use escalate_to_coach as well. ' +
      ERROR_NOTE,
    parameters: schema(
      {
        student_id: STUDENT_ID,
        text: {
          type: 'string',
          description: 'What the person said, in their words.',
        },
      },
      ['student_id', 'text'],
    ),
    handler: logFeedback,
  },
];

export const TOOLS: Record<string, Tool> = Object.fromEntries(
  TOOL_LIST.map((tool) => [tool.name, tool]),
);

export const catalogue = () => ({
  tools: TOOL_LIST.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    // Same schema under the name other model SDKs expect, so a client does not
    // have to care which convention it reads.
    input_schema: tool.parameters,
  })),
});
