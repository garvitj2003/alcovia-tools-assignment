/**
 * FAQ search, including the precedence rule for duplicated questions.
 *
 * data/faqs.json asks two questions twice with different answers:
 *
 *   F002 (2025-08-10) reschedule: 24 hours' notice, 2 a month
 *   F017 (2026-09-01) reschedule: 12 hours' notice, 3 a month
 *   F003 (2026-06-01) refund: full refund within 30 days of joining
 *   F018 (2026-07-15) refund: pro-rata within 14 days of the programme start
 *
 * The newer row is the policy in force; the older ones are stale. Serving both
 * would hand a model two contradicting answers to the same question, which is
 * the "wrong answer presented as right" the brief warns about. So for each
 * question only the most recently updated entry is searchable. That is also why
 * the reschedule rules in config.ts are the F017 numbers.
 */

import { Faq } from './store';

const STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'does', 'for',
  'from', 'get', 'how', 'i', 'if', 'in', 'is', 'it', 'me', 'my', 'of', 'on',
  'or', 'our', 'that', 'the', 'their', 'there', 'this', 'to', 'was', 'we',
  'what', 'when', 'where', 'which', 'who', 'why', 'will', 'with', 'you',
]);

const stem = (token: string): string => {
  for (const suffix of ['ing', 'ed']) {
    if (token.endsWith(suffix) && token.length - suffix.length >= 3) {
      return token.slice(0, -suffix.length);
    }
  }
  if (token.endsWith('s') && token.length > 3) return token.slice(0, -1);
  return token;
};

const tokens = (text: string): Set<string> => {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const kept = words.filter((word) => !STOPWORDS.has(word)).map(stem);
  return new Set(kept);
};

const overlap = (a: Set<string>, b: Set<string>): number => {
  let count = 0;
  for (const value of a) if (b.has(value)) count += 1;
  return count;
};

/** Drop entries this role may not read, and stale duplicates. */
export function currentFaqs(faqs: Faq[], audiences: string[]): Faq[] {
  const readable = faqs.filter((faq) => audiences.includes(faq.audience));
  const newest = new Map<string, Faq>();
  for (const faq of readable) {
    const key = faq.question.trim().toLowerCase();
    const kept = newest.get(key);
    if (!kept || faq.updatedAt > kept.updatedAt) newest.set(key, faq);
  }
  return [...newest.values()];
}

export function search(
  faqs: Faq[],
  audiences: string[],
  query: string,
  limit = 5,
): Faq[] {
  const wanted = tokens(query);
  if (wanted.size === 0) return [];

  const scored: Array<{ score: number; faq: Faq }> = [];
  for (const faq of currentFaqs(faqs, audiences)) {
    const question = tokens(faq.question);
    const answer = tokens(faq.answer);
    // A match in the question is what the asker is looking for; a match in the
    // answer is supporting evidence.
    const score = 3 * overlap(wanted, question) + 1 * overlap(wanted, answer);
    if (score === 0) continue;
    scored.push({ score, faq });
  }

  // Best match first; between equals the more recently updated entry wins.
  scored.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score;
    return right.faq.updatedAt.localeCompare(left.faq.updatedAt);
  });

  // Keep only entries that are in the same league as the best match. A query
  // about session length should not come back with every entry that happens to
  // contain the word "session": a list of near-misses invites the model to
  // answer from the wrong one.
  const best = scored[0];
  const kept = best ? scored.filter((entry) => entry.score >= 0.5 * best.score) : [];
  return kept.slice(0, limit).map((entry) => entry.faq);
}
