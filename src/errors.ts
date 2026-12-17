/**
 * The only error type the tools raise.
 *
 * Every failure leaves the service as one of four codes, because that is the
 * whole vocabulary the calling model is allowed to reason about:
 *
 *   forbidden            the caller is not allowed to do this
 *   not_found            the thing asked for is not in the data
 *   invalid_request      the request itself is malformed
 *   needs_clarification  the request is well formed but ambiguous, and one
 *                        question would settle it
 */

export const CODES = [
  'forbidden',
  'not_found',
  'invalid_request',
  'needs_clarification',
] as const;

export type ErrorCode = (typeof CODES)[number];

export class ToolError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
  }

  /** The wire shape: { ok: false, error: { code, message } }. */
  toBody(): { ok: false; error: { code: ErrorCode; message: string } } {
    return { ok: false, error: { code: this.code, message: this.message } };
  }
}

export const forbidden = (message: string): ToolError =>
  new ToolError('forbidden', message);

export const notFound = (message: string): ToolError =>
  new ToolError('not_found', message);

export const invalidRequest = (message: string): ToolError =>
  new ToolError('invalid_request', message);

export const needsClarification = (message: string): ToolError =>
  new ToolError('needs_clarification', message);
