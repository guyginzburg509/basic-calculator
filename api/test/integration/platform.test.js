import { describe, it, expect, afterEach } from 'vitest';
import { makeApp, post } from '../helpers.js';
import { createCalculator } from '../../src/domain/calculator.js';
import { createRegistry, DEFAULT_OPERATIONS } from '../../src/domain/registry.js';

const apps = [];
const track = async (...args) => {
  const app = await makeApp(...args);
  apps.push(app);
  return app;
};
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
});

describe('request ids (observability)', () => {
  it('generates a UUID request id and returns it', async () => {
    const app = await track();
    const res = await post(app, '/api/v1/add', { a: 1, b: 2 });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('propagates a safe incoming x-request-id', async () => {
    const app = await track();
    const res = await post(app, '/api/v1/divide', { a: 1, b: 0 }, { 'x-request-id': 'trace-abc.123' });
    expect(res.headers['x-request-id']).toBe('trace-abc.123');
    expect(res.body.requestId).toBe('trace-abc.123');
  });

  it.each(['<script>', 'a'.repeat(65), 'has space'])('replaces an unsafe incoming id %s', async (id) => {
    const app = await track();
    const res = await post(app, '/api/v1/add', { a: 1, b: 2 }, { 'x-request-id': id });
    expect(res.headers['x-request-id']).not.toBe(id);
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('health', () => {
  it('live and ready return 200', async () => {
    const app = await track();
    expect((await app.inject('/health/live')).json()).toEqual({ status: 'ok' });
    expect((await app.inject('/health/ready')).json()).toEqual({ status: 'ready' });
  });

  it('ready returns 503 while shutting down', async () => {
    const app = await track();
    app.lifecycle.ready = false;
    const res = await app.inject('/health/ready');
    expect(res.statusCode).toBe(503);
    expect(res.json()).toEqual({ status: 'shutting_down' });
  });
});

describe('metrics', () => {
  it('exposes Prometheus metrics for calculations, errors and latency', async () => {
    const app = await track();
    await post(app, '/api/v1/add', { a: 1, b: 2 });
    await post(app, '/api/v1/divide', { a: 1, b: 0 });
    await post(app, '/api/v1/unknown', { a: 1, b: 0 });
    const res = await app.inject('/metrics');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/plain/);
    expect(res.body).toContain('calculator_operations_total{operation="add",outcome="success"} 1');
    expect(res.body).toContain('calculator_operations_total{operation="divide",outcome="error"} 1');
    expect(res.body).toContain('calculator_errors_total{code="DIVISION_BY_ZERO"} 1');
    expect(res.body).toContain('calculator_errors_total{code="NOT_FOUND"} 1');
    expect(res.body).toMatch(/http_request_duration_seconds_count\{method="POST",route="\/api\/v1\/add",status="200"\} 1/);
    expect(res.body).toMatch(/http_request_duration_seconds_count\{method="POST",route="unmatched",status="404"\} 1/);
    expect(res.body).toContain('process_cpu_user_seconds_total');
  });

  it('keeps metrics isolated between app instances', async () => {
    const a = await track();
    const b = await track();
    await post(a, '/api/v1/add', { a: 1, b: 2 });
    expect((await b.inject('/metrics')).body).not.toContain('operation="add",outcome="success"');
  });
});

describe('security', () => {
  it('sets security headers (helmet)', async () => {
    const app = await track();
    const res = await app.inject('/health/live');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['content-security-policy']).toBeTruthy();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows CORS only for configured origins', async () => {
    const app = await track({ corsOrigins: ['http://allowed.test'] });
    const ok = await app.inject({ url: '/api/v1/operations', headers: { origin: 'http://allowed.test' } });
    expect(ok.headers['access-control-allow-origin']).toBe('http://allowed.test');
    const bad = await app.inject({ url: '/api/v1/operations', headers: { origin: 'http://evil.test' } });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rate-limits per client and returns 429 RATE_LIMITED with Retry-After', async () => {
    const app = await track({ rateLimitMax: 2 });
    await post(app, '/api/v1/add', { a: 1, b: 2 });
    await post(app, '/api/v1/add', { a: 1, b: 2 });
    const res = await post(app, '/api/v1/add', { a: 1, b: 2 });
    expect(res.status).toBe(429);
    expect(res.body).toMatchObject({ code: 'RATE_LIMITED', status: 429 });
    expect(res.headers['retry-after']).toBeTruthy();
  });

  it('behind a trusted proxy, rate-limits each real client separately', async () => {
    const app = await track({ rateLimitMax: 1, trustProxy: ['loopback'] });
    const from = (ip) => post(app, '/api/v1/add', { a: 1, b: 2 }, { 'x-forwarded-for': ip });
    expect((await from('10.0.0.1')).status).toBe(200);
    expect((await from('10.0.0.2')).status).toBe(200); // different user, own budget
    expect((await from('10.0.0.1')).status).toBe(429);
  });

  it('without a trusted proxy, ignores X-Forwarded-For (no IP spoofing to dodge the limit)', async () => {
    const app = await track({ rateLimitMax: 1 });
    const from = (ip) => post(app, '/api/v1/add', { a: 1, b: 2 }, { 'x-forwarded-for': ip });
    expect((await from('10.0.0.1')).status).toBe(200);
    expect((await from('10.0.0.2')).status).toBe(429);
  });

  it('never rate-limits health and metrics (probes must keep working)', async () => {
    const app = await track({ rateLimitMax: 1 });
    for (let i = 0; i < 3; i += 1) {
      expect((await app.inject('/health/live')).statusCode).toBe(200);
      expect((await app.inject('/health/ready')).statusCode).toBe(200);
      expect((await app.inject('/metrics')).statusCode).toBe(200);
    }
  });

  it('hides internal error details behind a generic 500', async () => {
    const broken = {
      operations: () => [{ name: 'add', symbol: '+', description: 'x' }],
      calculate: () => {
        throw new Error('db password is hunter2');
      },
    };
    const app = await track({}, { calculator: broken, logger: false });
    const res = await post(app, '/api/v1/add', { a: 1, b: 2 });
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ code: 'INTERNAL_ERROR', detail: 'An unexpected error occurred.' });
    expect(JSON.stringify(res.body)).not.toContain('hunter2');
  });
});

describe('extensibility', () => {
  it('exposes a newly registered operation as a route automatically', async () => {
    const power = { name: 'power', symbol: '^', description: 'a^b', execute: (a, b) => a.pow(b) };
    const calculator = createCalculator(createRegistry([...DEFAULT_OPERATIONS, power]));
    const app = await track({}, { calculator });
    expect((await post(app, '/api/v1/power', { a: 2, b: 8 })).body.result).toBe(256);
    const ops = (await app.inject('/api/v1/operations')).json().operations.map((o) => o.name);
    expect(ops).toContain('power');
  });
});
