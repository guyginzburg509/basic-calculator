import { describe, it, expect } from 'vitest';
import { toProblem, problem, logLevelFor } from '../../src/http/problem.js';

describe('toProblem', () => {
  it('maps other 4xx framework errors to a generic BAD_REQUEST', () => {
    const p = toProblem(Object.assign(new Error('internal text'), { statusCode: 418 }));
    expect(p).toMatchObject({ status: 418, code: 'BAD_REQUEST' });
    expect(p.detail).not.toContain('internal text');
  });

  it('maps unknown errors and non-4xx status codes to INTERNAL_ERROR', () => {
    expect(toProblem(new Error('boom')).code).toBe('INTERNAL_ERROR');
    expect(toProblem(Object.assign(new Error('x'), { statusCode: 503 })).code).toBe('INTERNAL_ERROR');
    expect(toProblem(Object.assign(new Error('x'), { statusCode: 'abc' })).code).toBe('INTERNAL_ERROR');
  });

  it('reports a blank field for root-level validation errors', () => {
    const p = toProblem({ validation: [{ instancePath: '', params: { type: 'object' }, message: 'must be object' }] });
    expect(p.errors).toEqual([{ field: '', message: 'must be object' }]);
  });

  it('builds kebab-case problem type URNs', () => {
    expect(problem(422, 'DIVISION_BY_ZERO', 't', 'd').type).toBe('urn:calculator:problem:division-by-zero');
  });
});

describe('logLevelFor', () => {
  it.each([
    [500, 'INTERNAL_ERROR', 'error'],
    [503, 'ANYTHING', 'error'],
    [429, 'RATE_LIMITED', 'warn'],
    [413, 'PAYLOAD_TOO_LARGE', 'warn'],
    [415, 'UNSUPPORTED_MEDIA_TYPE', 'warn'],
    [400, 'MALFORMED_JSON', 'warn'],
    [400, 'VALIDATION_ERROR', 'info'],
    [422, 'OVERFLOW', 'info'],
    [404, 'NOT_FOUND', 'info'],
  ])('%d %s → %s', (status, code, level) => {
    expect(logLevelFor(problem(status, code, 't', 'd'))).toBe(level);
  });
});
