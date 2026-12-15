import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { makeApp, post } from '../helpers.js';

let app;
beforeAll(async () => {
  app = await makeApp();
});
afterAll(() => app.close());

const expectProblem = (res, status, code) => {
  expect(res.status).toBe(status);
  expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
  expect(res.body).toMatchObject({ status, code, type: expect.stringMatching(/^urn:calculator:problem:/) });
  expect(res.body.title).toBeTruthy();
  expect(res.body.detail).toBeTruthy();
  expect(res.body.requestId).toBeTruthy();
  expect(JSON.stringify(res.body)).not.toMatch(/at .*\.js:\d+/); // never leak stack traces
};

describe('POST /api/v1/<operation> - happy paths', () => {
  it.each([
    ['add', 2, 3, 5],
    ['subtract', 10, 4, 6],
    ['multiply', 6, 7, 42],
    ['divide', 1, 4, 0.25],
    ['add', 0.1, 0.2, 0.3],
    ['multiply', -2.5, 4, -10],
    ['divide', 1e308, 10, 1e307],
  ])('%s(%d, %d) → %d', async (op, a, b, result) => {
    const res = await post(app, `/api/v1/${op}`, { a, b });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ operation: op, a, b, result, warnings: [] });
  });

  it('accepts a trailing slash', async () => {
    expect((await post(app, '/api/v1/add/', { a: 1, b: 1 })).body.result).toBe(2);
  });

  it('accepts JSON with a charset parameter', async () => {
    const res = await post(app, '/api/v1/add', { a: 1, b: 1 }, { 'content-type': 'application/json; charset=utf-8' });
    expect(res.status).toBe(200);
  });

  it('returns a PRECISION_LOSS warning for unrepresentable large integers', async () => {
    const res = await post(app, '/api/v1/add', { a: Number.MAX_SAFE_INTEGER, b: 2 });
    expect(res.status).toBe(200);
    expect(res.body.warnings).toEqual(['PRECISION_LOSS']);
  });

  it('normalises -0 to 0', async () => {
    const res = await post(app, '/api/v1/multiply', '{"a":-0,"b":5}');
    expect(res.body.result).toBe(0);
    expect(Object.is(res.body.result, -0)).toBe(false);
  });
});

describe('arithmetic errors → 422', () => {
  it.each([
    ['divide', 5, 0, 'DIVISION_BY_ZERO'],
    ['divide', 0, 0, 'DIVISION_BY_ZERO'],
    ['multiply', 1e308, 10, 'OVERFLOW'],
    ['add', 1.7976931348623157e308, 1.7976931348623157e308, 'OVERFLOW'],
    ['subtract', -1e308, 1e308, 'OVERFLOW'],
    ['divide', 1e308, 1e-10, 'OVERFLOW'],
    ['multiply', 1e-200, 1e-200, 'UNDERFLOW'],
    ['divide', 5e-324, 10, 'UNDERFLOW'],
  ])('%s(%d, %d) → %s', async (op, a, b, code) => {
    expectProblem(await post(app, `/api/v1/${op}`, { a, b }), 422, code);
  });
});

describe('input validation → 400', () => {
  it.each([
    ['missing b', { a: 1 }, 'b'],
    ['missing a', { b: 1 }, 'a'],
    ['numeric string', { a: '5', b: 1 }, 'a'],
    ['null operand', { a: 1, b: null }, 'b'],
    ['boolean operand', { a: true, b: 1 }, 'a'],
    ['array operand', { a: [1], b: 1 }, 'a'],
    ['object operand', { a: { n: 1 }, b: 1 }, 'a'],
    ['extra field', { a: 1, b: 2, c: 3 }, 'c'],
  ])('%s → VALIDATION_ERROR', async (_label, payload, field) => {
    const res = await post(app, '/api/v1/add', payload);
    expectProblem(res, 400, 'VALIDATION_ERROR');
    expect(res.body.errors.map((e) => e.field)).toContain(field);
  });

  it.each(['[1,2]', '42', 'null', '"text"'])('non-object body %s → VALIDATION_ERROR', async (payload) => {
    expectProblem(await post(app, '/api/v1/add', payload), 400, 'VALIDATION_ERROR');
  });

  it.each([
    ['{"a":1e309,"b":1}', 'a'],
    ['{"a":1,"b":-1e309}', 'b'],
  ])('out-of-range literal %s → INVALID_NUMBER', async (payload, field) => {
    const res = await post(app, '/api/v1/add', payload);
    expectProblem(res, 400, 'INVALID_NUMBER');
    expect(res.body.detail).toContain(`"${field}"`);
  });

  it.each(['{"a":1,', '{a:1,b:2}', "{'a':1}", 'NaN'])('malformed JSON %s → MALFORMED_JSON', async (payload) => {
    expectProblem(await post(app, '/api/v1/add', payload), 400, 'MALFORMED_JSON');
  });

  it('empty body → MALFORMED_JSON', async () => {
    expectProblem(await post(app, '/api/v1/add', ''), 400, 'MALFORMED_JSON');
  });

  it.each([
    '{"a":1,"b":2,"__proto__":{"polluted":true}}',
    '{"a":1,"b":2,"constructor":{"prototype":{"polluted":true}}}',
  ])('prototype-pollution attempt %s → rejected', async (payload) => {
    const res = await post(app, '/api/v1/add', payload);
    expectProblem(res, 400, 'MALFORMED_JSON');
    expect({}.polluted).toBeUndefined();
  });

  it('non-JSON content type → 415 UNSUPPORTED_MEDIA_TYPE', async () => {
    const res = await post(app, '/api/v1/add', 'a=1&b=2', { 'content-type': 'application/x-www-form-urlencoded' });
    expectProblem(res, 415, 'UNSUPPORTED_MEDIA_TYPE');
  });

  it('oversized body → 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await post(app, '/api/v1/add', { a: 1, b: 2, pad: 'x'.repeat(2000) });
    expectProblem(res, 413, 'PAYLOAD_TOO_LARGE');
  });
});

describe('routing', () => {
  it('unknown operation → 404 NOT_FOUND', async () => {
    const res = await post(app, '/api/v1/modulo', { a: 1, b: 2 });
    expectProblem(res, 404, 'NOT_FOUND');
    expect(res.body.detail).toContain('/api/v1/modulo');
  });

  it('does not echo query strings into the 404 detail', async () => {
    const res = await post(app, '/nope?secret=1', {});
    expect(res.body.detail).not.toContain('secret');
  });

  it.each(['GET', 'PUT', 'PATCH', 'DELETE'])('%s on an operation → 405 with Allow: POST', async (method) => {
    const res = await app.inject({ method, url: '/api/v1/add' });
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toBe('POST');
    expect(res.json()).toMatchObject({ code: 'METHOD_NOT_ALLOWED', status: 405 });
  });

  it('GET /api/v1/operations lists the operations', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/operations' });
    expect(res.statusCode).toBe(200);
    expect(res.json().operations).toEqual([
      { name: 'add', symbol: '+', description: expect.any(String) },
      { name: 'subtract', symbol: '−', description: expect.any(String) },
      { name: 'multiply', symbol: '×', description: expect.any(String) },
      { name: 'divide', symbol: '÷', description: expect.any(String) },
    ]);
  });
});
