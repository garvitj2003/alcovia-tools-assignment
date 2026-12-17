/**
 * Small helpers for reading arguments out of the request.
 *
 * Unknown arguments are ignored on purpose: a model that passes an extra field
 * is not making a dangerous request, and failing it would only cost the person
 * a retry. Arguments that are present but the wrong type are refused.
 */

import { invalidRequest } from './errors';

export type Args = Record<string, unknown>;

export function str(
  args: Args,
  name: string,
  options: { required?: boolean } = {},
): string | null {
  const value = args[name];
  const missing =
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '');

  if (missing) {
    if (options.required === false) return null;
    throw invalidRequest(`${name} is required.`);
  }
  if (typeof value !== 'string') {
    throw invalidRequest(`${name} must be a string.`);
  }
  return value.trim();
}
