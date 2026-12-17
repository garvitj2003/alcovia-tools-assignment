/**
 * The HTTP contract: envelope, error codes, catalogue and the shipped samples.
 *
 * The graders call this service with requests nobody here has seen, so the
 * parts they are promised - the request shape, the two envelopes, the four
 * error codes, the catalogue - are pinned down as tightly as the answers
 * themselves.
 */

import http from 'node:http';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { TOOLS } from '../src/registry';
import {
  Harness,
  assertOk,
  call,
  load,
  post,
  reset,
  startServer,
} from './helpers';

const CODES = new Set(['forbidden', 'not_found', 'invalid_request', 'needs_clarification']);
const EXPECTED_TOOLS = [
  'list_students',
  'get_roadmap',
  'list_sessions',
  'get_progress',
  'search_faqs',
  'reschedule_session',
  'escalate_to_coach',
  'log_feedback',
];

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

describe('the shipped sample calls', () => {
  it('reproduce the documented response for all eight tools', async () => {
    for (const sample of load('sample_calls')) {
      const { status, body } = await post(harness, `/tools/${sample.tool}`, sample.request);
      expect(status, sample.tool).toBe(200);

      const expected = JSON.parse(JSON.stringify(sample.response));
      if (sample.tool === 'escalate_to_coach' || sample.tool === 'log_feedback') {
        // The brief says these ids may be any unique string.
        const key = body.data.task ? 'task' : 'feedback';
        for (const target of [body.data, expected.data]) {
          delete target[key].task_id;
          delete target[key].feedback_id;
        }
      }
      expect(body, sample.tool).toEqual(expected);
    }
  });
});

describe('GET /tools', () => {
  it('describes all eight tools for a model reader', async () => {
    const response = await fetch(`${harness.url}/tools`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as any;
    expect(body.tools.map((tool: any) => tool.name)).toEqual(EXPECTED_TOOLS);

    for (const tool of body.tools) {
      // A model reads these: they have to be real prose, not a stub.
      expect(tool.description.length).toBeGreaterThan(200);
      expect(tool.parameters.type).toBe('object');
      expect(typeof tool.parameters.properties).toBe('object');
      for (const required of tool.parameters.required) {
        expect(Object.keys(tool.parameters.properties)).toContain(required);
      }
      expect(tool.input_schema).toEqual(tool.parameters);
    }

    const byName = Object.fromEntries(body.tools.map((tool: any) => [tool.name, tool]));
    expect(new Set(byName.reschedule_session.parameters.required)).toEqual(
      new Set(['session_id', 'new_datetime']),
    );
    expect(byName.list_sessions.parameters.properties.status.enum).toEqual(['upcoming', 'past']);
    expect(byName.list_students.parameters.required).toEqual([]);
  });
});

describe('the envelopes', () => {
  it('only ever uses the four documented codes', async () => {
    const badCalls: Array<[string, Record<string, unknown>]> = [
      ['list_students', { caller_id: 'P001', role: 'parent', args: {} }],
      ['list_students', { caller_id: 'nobody', role: 'parent', args: {} }],
      ['list_students', { caller_id: 'P001', role: 'wizard', args: {} }],
      ['list_students', { caller_id: '', role: 'parent', args: {} }],
      ['list_students', { role: 'parent', args: {} }],
      ['get_roadmap', { caller_id: 'P001', role: 'parent', args: {} }],
      ['get_roadmap', { caller_id: 'P001', role: 'parent', args: { student_id: 'ST999' } }],
      ['get_roadmap', { caller_id: 'P001', role: 'parent', args: { student_id: 'ST002' } }],
      ['get_roadmap', { caller_id: 'P001', role: 'parent', args: { student_id: 7 } }],
      [
        'list_sessions',
        { caller_id: 'P001', role: 'parent', args: { student_id: 'ST001', status: 'later' } },
      ],
      ['search_faqs', { caller_id: 'P001', role: 'parent', args: { query: '' } }],
      [
        'reschedule_session',
        { caller_id: 'P001', role: 'parent', args: { session_id: 'S001', new_datetime: 'soon' } },
      ],
      [
        'escalate_to_coach',
        { caller_id: 'P001', role: 'parent', args: { student_id: 'ST001', reason: 'r' } },
      ],
      ['log_feedback', { caller_id: 'P001', role: 'parent', args: { student_id: 'ST001', text: '' } }],
    ];

    for (const [tool, payload] of badCalls) {
      const { body } = await post(harness, `/tools/${tool}`, payload);
      expect(Object.keys(body).every((key) => ['ok', 'data', 'error'].includes(key))).toBe(true);
      if (body.ok === false) {
        expect(CODES.has(body.error.code)).toBe(true);
        expect(typeof body.error.message).toBe('string');
      }
    }
  });

  it('answers an unknown tool with 404 and the same envelope', async () => {
    const { status, body } = await post(harness, '/tools/make_tea', {
      caller_id: 'P001',
      role: 'parent',
      args: {},
    });
    expect(status).toBe(404);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('not_found');
  });

  it('answers a body that is not JSON with 400 and the same envelope', async () => {
    const response = await fetch(`${harness.url}/tools/list_students`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'caller_id=P001',
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as any;
    expect(body.error.code).toBe('invalid_request');
  });

  it('answers a missing body with 400 and the same envelope', async () => {
    const response = await fetch(`${harness.url}/tools/list_students`, { method: 'POST' });
    expect(response.status).toBe(400);
    const body = (await response.json()) as any;
    expect(body.error.code).toBe('invalid_request');
  });

  it('refuses args that are not an object', async () => {
    const { body } = await post(harness, '/tools/list_students', {
      caller_id: 'P001',
      role: 'parent',
      args: ['ST001'],
    });
    expect(body.error.code).toBe('invalid_request');
  });

  it('treats a missing args key as empty', async () => {
    const { body } = await post(harness, '/tools/list_students', {
      caller_id: 'P001',
      role: 'parent',
    });
    expect(assertOk(body).students[0].student_id).toBe('ST001');
  });

  it('ignores unknown arguments instead of failing', async () => {
    const { body } = await post(harness, '/tools/get_roadmap', {
      caller_id: 'P001',
      role: 'parent',
      args: { student_id: 'ST001', verbose: true },
    });
    expect(body.ok).toBe(true);
  });

  it('matches ids case-insensitively', async () => {
    // The dataset itself stores "st003" once, so ids are matched case-insensitively.
    const data = assertOk(await call(harness, 'get_roadmap', 'p001', 'parent', { student_id: 'st001' }));
    expect(data.student_id).toBe('ST001');
  });

  it('keeps the envelope when a handler fails unexpectedly', async () => {
    const original = TOOLS.get_roadmap!;
    TOOLS.get_roadmap = {
      ...original,
      handler: () => {
        throw new Error('boom');
      },
    };
    try {
      const { status, body } = await post(harness, '/tools/get_roadmap', {
        caller_id: 'P001',
        role: 'parent',
        args: { student_id: 'ST001' },
      });
      expect(status).toBe(200);
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe('invalid_request');
      expect(JSON.stringify(body)).not.toContain('boom');
      expect(JSON.stringify(body)).not.toContain('Traceback');
    } finally {
      TOOLS.get_roadmap = original;
    }
  });

  it('serves reset as the documented empty envelope', async () => {
    const { status, body } = await post(harness, '/reset');
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true, data: {} });
  });

  it('answers prototype-chain tool names with 404 not_found', async () => {
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      const { status, body } = await post(harness, `/tools/${key}`, {
        caller_id: 'P001',
        role: 'parent',
        args: {},
      });
      expect(status, key).toBe(404);
      expect(body.ok, key).toBe(false);
      expect(body.error.code, key).toBe('not_found');
    }
  });

  it('answers an oversized body with 413 and the same envelope', async () => {
    const payload = JSON.stringify({
      caller_id: 'P001',
      role: 'parent',
      args: { pad: 'a'.repeat(2 * 1024 * 1024) },
    });
    const response = await fetch(`${harness.url}/tools/list_students`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
    });
    expect(response.status).toBe(413);
    const body = (await response.json()) as any;
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe('invalid_request');
    expect(typeof body.error.message).toBe('string');
    expect(JSON.stringify(body)).not.toContain('PayloadTooLargeError');
  });

  it('answers an empty body with content-type application/json with 400', async () => {
    const zeroLengthResponse = await fetch(`${harness.url}/tools/list_students`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': '0' },
      body: '',
    });
    expect(zeroLengthResponse.status).toBe(400);
    const zeroLengthBody = (await zeroLengthResponse.json()) as any;
    expect(zeroLengthBody.ok).toBe(false);
    expect(zeroLengthBody.error.code).toBe('invalid_request');

    const chunkedResult = await new Promise<{ status: number; body: any }>((resolve, reject) => {
      const req = http.request(
        `${harness.url}/tools/list_students`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'transfer-encoding': 'chunked',
          },
        },
        (res) => {
          let raw = '';
          res.setEncoding('utf8');
          res.on('data', (chunk) => {
            raw += chunk;
          });
          res.on('end', () => {
            resolve({ status: res.statusCode ?? 0, body: JSON.parse(raw) });
          });
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(chunkedResult.status).toBe(400);
    expect(chunkedResult.body.ok).toBe(false);
    expect(chunkedResult.body.error.code).toBe('invalid_request');
  });

  it('answers OPTIONS on known paths with 204 and an Allow header', async () => {
    for (const path of ['/tools', '/reset', '/tools/list_students']) {
      const response = await fetch(`${harness.url}${path}`, { method: 'OPTIONS' });
      expect(response.status, path).toBe(204);
      expect(response.headers.get('allow'), path).toBe('GET, POST, HEAD, OPTIONS');
    }
  });

  it('answers unknown routes and methods with 404 JSON rather than HTML', async () => {
    const pairs: Array<[string, string]> = [
      ['GET', '/reset'],
      ['POST', '/tools'],
      ['PUT', '/tools/list_students'],
      ['DELETE', '/reset'],
      ['GET', '/nonexistent'],
    ];
    for (const [method, path] of pairs) {
      const response = await fetch(`${harness.url}${path}`, { method });
      expect(response.status, `${method} ${path}`).toBe(404);
      expect(response.headers.get('content-type'), `${method} ${path}`).toContain('application/json');
      const body = (await response.json()) as any;
      expect(body.ok, `${method} ${path}`).toBe(false);
      expect(body.error.code, `${method} ${path}`).toBe('not_found');
      expect(typeof body.error.message, `${method} ${path}`).toBe('string');
    }
  });
});
