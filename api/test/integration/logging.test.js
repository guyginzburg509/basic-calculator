import { describe, it, expect, afterEach } from 'vitest';
import { makeApp, post, captureLogs, LEVEL } from '../helpers.js';

const apps = [];
async function setup(overrides = {}, deps = {}) {
  const logs = captureLogs();
  const app = await makeApp(overrides, { logger: logs.logger, ...deps });
  apps.push(app);
  return { app, logs };
}
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

describe('structured logging', () => {
  it('logs the registered operations at startup', async () => {
    const { logs } = await setup();
    const [line] = logs.find('calculator operations registered');
    expect(line.level).toBe(LEVEL.info);
    expect(line.operations).toEqual(['add', 'subtract', 'multiply', 'divide']);
  });

  it('logs successful calculations at debug only (operands are user data)', async () => {
    const { app, logs } = await setup();
    const res = await post(app, '/api/v1/add', { a: 2, b: 3 }, { 'x-request-id': 'calc-1' });
    expect(res.status).toBe(200);
    const [line] = logs.find('calculated');
    expect(line).toMatchObject({ level: LEVEL.debug, operation: 'add', a: 2, b: 3, result: 5, reqId: 'calc-1' });
  });

  it('logs results that lost precision at warn', async () => {
    const { app, logs } = await setup();
    await post(app, '/api/v1/add', { a: Number.MAX_SAFE_INTEGER, b: 2 });
    const [line] = logs.find('calculation returned with warnings');
    expect(line).toMatchObject({ level: LEVEL.warn, operation: 'add', warnings: ['PRECISION_LOSS'] });
    expect(logs.find('calculated')).toHaveLength(0);
  });

  it.each([
    ['arithmetic error (user mistake)', '/api/v1/divide', '{"a":1,"b":0}', {}, 'DIVISION_BY_ZERO', LEVEL.info],
    ['validation error (user mistake)', '/api/v1/add', '{"a":"1","b":0}', {}, 'VALIDATION_ERROR', LEVEL.info],
    ['malformed / poisoned JSON (suspicious)', '/api/v1/add', '{"__proto__":{}}', {}, 'MALFORMED_JSON', LEVEL.warn],
    ['oversized body (suspicious)', '/api/v1/add', JSON.stringify({ a: 1, b: 2, p: 'x'.repeat(2000) }), {}, 'PAYLOAD_TOO_LARGE', LEVEL.warn],
    ['wrong content type (suspicious)', '/api/v1/add', 'a=1', { 'content-type': 'application/x-www-form-urlencoded' }, 'UNSUPPORTED_MEDIA_TYPE', LEVEL.warn],
  ])('logs a %s at the right level', async (_label, url, payload, headers, code, level) => {
    const { app, logs } = await setup();
    await post(app, url, payload, headers);
    const [line] = logs.find('request rejected');
    expect(line).toMatchObject({ level, code, status: expect.any(Number), detail: expect.any(String) });
  });

  it('logs rate limiting at warn', async () => {
    const { app, logs } = await setup({ rateLimitMax: 1 });
    await post(app, '/api/v1/add', { a: 1, b: 1 });
    await post(app, '/api/v1/add', { a: 1, b: 1 });
    expect(logs.find('request rejected')).toEqual([expect.objectContaining({ level: LEVEL.warn, code: 'RATE_LIMITED', status: 429 })]);
  });

  it('logs server faults at error with the stack trace, server-side only', async () => {
    const broken = {
      operations: () => [{ name: 'add', symbol: '+', description: 'x' }],
      calculate: () => {
        throw new Error('boom');
      },
    };
    const { app, logs } = await setup({}, { calculator: broken });
    await post(app, '/api/v1/add', { a: 1, b: 1 });
    const [line] = logs.find('unhandled error');
    expect(line).toMatchObject({ level: LEVEL.error, code: 'INTERNAL_ERROR' });
    expect(line.err.stack).toContain('boom');
  });

  it('logs unknown routes and wrong methods at info', async () => {
    const { app, logs } = await setup();
    await post(app, '/api/v1/modulo?x=secret', {});
    await app.inject({ method: 'GET', url: '/api/v1/add' });
    expect(logs.find('route not found')).toEqual([
      expect.objectContaining({ level: LEVEL.info, method: 'POST', path: '/api/v1/modulo' }),
    ]);
    expect(JSON.stringify(logs.find('route not found'))).not.toContain('secret');
    expect(logs.find('method not allowed')).toEqual([
      expect.objectContaining({ level: LEVEL.info, method: 'GET', operation: 'add' }),
    ]);
  });

  it('warns when an unsafe x-request-id is replaced, with a bounded sample', async () => {
    const { app, logs } = await setup();
    const evil = `bad id\n${'x'.repeat(200)}`;
    await post(app, '/api/v1/add', { a: 1, b: 1 }, { 'x-request-id': evil.replace('\n', ' ') });
    const [line] = logs.find('unsafe x-request-id replaced');
    expect(line.level).toBe(LEVEL.warn);
    expect(line.rejectedRequestId).toHaveLength(80);
  });

  it('does not warn for a safe x-request-id or when none is sent', async () => {
    const { app, logs } = await setup();
    await post(app, '/api/v1/add', { a: 1, b: 1 }, { 'x-request-id': 'ok-123' });
    await post(app, '/api/v1/add', { a: 1, b: 1 });
    expect(logs.find('unsafe x-request-id replaced')).toHaveLength(0);
  });

  it('keeps health and metrics probes out of the info log stream', async () => {
    const { app, logs } = await setup();
    await app.inject('/health/live');
    await app.inject('/health/ready');
    await app.inject('/metrics');
    await post(app, '/api/v1/add', { a: 1, b: 1 });
    const urls = logs.find('incoming request').map((l) => l.req.url);
    expect(urls).toEqual(['/api/v1/add']);
  });
});
