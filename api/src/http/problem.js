import { CalculatorError } from '../domain/errors.js';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

/**
 * @typedef {object} Problem RFC 7807 problem details (+ `code`, `requestId`)
 * @property {string} type
 * @property {string} title
 * @property {number} status
 * @property {string} detail
 * @property {string} code
 * @property {string} [requestId]
 * @property {Array<{field: string, message: string}>} [errors]
 */

/**
 * @param {number} status
 * @param {string} code
 * @param {string} title
 * @param {string} detail
 * @returns {Problem}
 */
export function problem(status, code, title, detail) {
  return {
    type: `urn:calculator:problem:${code.toLowerCase().replaceAll('_', '-')}`,
    title,
    status,
    detail,
    code,
  };
}

/**
 * Log-level policy for rejected requests, so dashboards and alerts can tell
 * "a user divided by zero" apart from "someone is hammering or probing us":
 *  - error: server faults (5xx) - always need a human
 *  - warn:  abuse / misbehaving clients - rate limiting, oversized, malformed or
 *           wrong-type bodies (incl. prototype-poisoning attempts)
 *  - info:  ordinary user mistakes - validation, arithmetic errors, 404/405
 * @param {Problem} p
 * @returns {'error' | 'warn' | 'info'}
 */
export function logLevelFor(p) {
  if (p.status >= 500) return 'error';
  if (['RATE_LIMITED', 'PAYLOAD_TOO_LARGE', 'UNSUPPORTED_MEDIA_TYPE', 'MALFORMED_JSON'].includes(p.code)) return 'warn';
  return 'info';
}

/** Fastify framework error codes → our stable public codes. */
const FRAMEWORK_ERRORS = {
  FST_ERR_CTP_INVALID_MEDIA_TYPE: [415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported media type', 'Send the body as application/json.'],
  FST_ERR_CTP_BODY_TOO_LARGE: [413, 'PAYLOAD_TOO_LARGE', 'Payload too large', 'The request body is too large.'],
  FST_ERR_CTP_EMPTY_JSON_BODY: [400, 'MALFORMED_JSON', 'Malformed JSON', 'The request body must not be empty.'],
  // Also raised for prototype-poisoning payloads (__proto__ / constructor.prototype keys).
  FST_ERR_CTP_INVALID_JSON_BODY: [400, 'MALFORMED_JSON', 'Malformed JSON', 'The request body is not valid JSON.'],
};

/**
 * Maps any thrown error to a problem document. Unknown errors become a
 * generic 500 whose detail never includes internal messages or stacks.
 * @param {any} error
 * @returns {Problem}
 */
export function toProblem(error) {
  if (error instanceof CalculatorError) {
    return problem(error.status, error.code, error.title, error.detail);
  }
  if (error.validation) {
    const p = problem(400, 'VALIDATION_ERROR', 'Invalid request', 'The request body failed validation.');
    p.errors = error.validation.map((/** @type {any} */ v) => ({
      field: v.instancePath ? v.instancePath.slice(1) : v.params.missingProperty ?? v.params.additionalProperty ?? '',
      message: v.message,
    }));
    return p;
  }
  const known = FRAMEWORK_ERRORS[/** @type {keyof FRAMEWORK_ERRORS} */ (error.code)];
  if (known) return problem(...known);
  if (error.statusCode === 429) {
    return problem(429, 'RATE_LIMITED', 'Too many requests', error.message);
  }
  if (Number.isInteger(error.statusCode) && error.statusCode >= 400 && error.statusCode < 500) {
    return problem(error.statusCode, 'BAD_REQUEST', 'Bad request', 'The request could not be processed.');
  }
  return problem(500, 'INTERNAL_ERROR', 'Internal server error', 'An unexpected error occurred.');
}
