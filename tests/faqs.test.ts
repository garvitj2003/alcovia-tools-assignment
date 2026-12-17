/**
 * FAQ search, including the two questions the dataset answers twice.
 *
 * faqs.json asks "How do I reschedule a session?" twice (F002 with 24 hours' and
 * 2 a month, F017 with 12 hours' and 3 a month) and "What is the refund policy?"
 * twice (F003 full refund within 30 days, F018 pro-rata within 14 days). Serving
 * both would hand a model two contradicting answers, so only the newest is
 * searchable. These tests pin that down, because the reschedule rules in
 * config.ts depend on the same reading.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { Harness, assertError, assertOk, call, ids, reset, startServer } from './helpers';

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

describe('FAQ search', () => {
  it('returns the right entry first for the sample query', async () => {
    const results = assertOk(
      await call(harness, 'search_faqs', 'ST004', 'teen', {
        query: 'how long is a mentor session',
      }),
    ).results;
    expect(ids(results)[0]).toBe('F004');
    expect(results[0].answer.startsWith('A one-on-one mentor session is 45 minutes')).toBe(true);
  });

  it('serves the newer duplicate, not the stale one', async () => {
    const reschedule = assertOk(
      await call(harness, 'search_faqs', 'P001', 'parent', {
        query: 'how do I reschedule a session',
      }),
    ).results;
    expect(ids(reschedule)).toContain('F017');
    expect(ids(reschedule)).not.toContain('F002');
    expect(reschedule[0].answer).toContain('12 hours');

    const refund = assertOk(
      await call(harness, 'search_faqs', 'P001', 'parent', { query: 'refund policy' }),
    ).results;
    expect(ids(refund)[0]).toBe('F018');
    expect(ids(refund)).not.toContain('F003');
  });

  it('returns a shape a model can use', async () => {
    const results = assertOk(
      await call(harness, 'search_faqs', 'ST001', 'teen', { query: 'sibling discount' }),
    ).results;
    expect(results.length).toBeGreaterThan(0);
    expect(Object.keys(results[0]).sort()).toEqual(
      ['faq_id', 'question', 'answer', 'updated_at'].sort(),
    );
  });

  it('returns an empty list rather than a guess when nothing matches', async () => {
    const results = assertOk(
      await call(harness, 'search_faqs', 'P001', 'parent', {
        query: 'do you provide a school bus service',
      }),
    ).results;
    expect(results).toEqual([]);
  });

  it('refuses an empty query', async () => {
    assertError(
      await call(harness, 'search_faqs', 'P001', 'parent', { query: '   ' }),
      'invalid_request',
    );
    assertError(await call(harness, 'search_faqs', 'P001', 'parent'), 'invalid_request');
  });

  const common: Array<[string, string]> = [
    ['what is the refund policy', 'F018'],
    ['how do I reschedule a session', 'F017'],
    ['is there a winter break', 'F016'],
    ['what payment methods are accepted', 'F014'],
    ['does alcovia help with university applications', 'F024'],
  ];

  it.each(common)('lands on the right entry for %s', async (query, expected) => {
    const results = assertOk(
      await call(harness, 'search_faqs', 'P001', 'parent', { query }),
    ).results;
    expect(ids(results)[0]).toBe(expected);
  });
});
