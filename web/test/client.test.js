import { describe, it, expect, vi, afterEach } from 'vitest';
import { createApiClient, ApiError } from '../src/api/client.js';

const jsonResponse = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const capture = async (promise) => {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  throw new Error('expected rejection');
};

afterEach(() => vi.unstubAllGlobals());

describe('api client', () => {
  it('lists operations', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { operations: [{ name: 'add' }] }));
    const client = createApiClient({ baseUrl: 'http://api', fetchImpl });
    expect(await client.listOperations()).toEqual([{ name: 'add' }]);
    expect(fetchImpl.mock.calls[0][0]).toBe('http://api/api/v1/operations');
  });

  it('posts operands as JSON and returns the result', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { result: 3 }));
    const client = createApiClient({ fetchImpl });
    expect(await client.calculate('add', 1, 2)).toEqual({ result: 3 });
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('/api/v1/add');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ a: 1, b: 2 });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('turns problem documents into ApiError', async () => {
    const fetchImpl = async () =>
      jsonResponse(422, { code: 'OVERFLOW', detail: 'too big', requestId: 'r1' });
    const err = await capture(createApiClient({ fetchImpl }).calculate('multiply', 1e308, 10));
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ code: 'OVERFLOW', message: 'too big', status: 422, requestId: 'r1', retryAfter: undefined });
  });

  it('reads Retry-After on 429', async () => {
    const fetchImpl = async () => jsonResponse(429, { code: 'RATE_LIMITED', detail: 'slow down' }, { 'retry-after': '12' });
    const err = await capture(createApiClient({ fetchImpl }).calculate('add', 1, 1));
    expect(err).toMatchObject({ code: 'RATE_LIMITED', retryAfter: 12 });
  });

  it('maps network failures to NETWORK_ERROR', async () => {
    const fetchImpl = async () => {
      throw new TypeError('Failed to fetch');
    };
    expect(await capture(createApiClient({ fetchImpl }).listOperations())).toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('maps timeouts to TIMEOUT', async () => {
    const fetchImpl = (_url, { signal }) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    const err = await capture(createApiClient({ fetchImpl, timeoutMs: 10 }).listOperations());
    expect(err).toMatchObject({ code: 'TIMEOUT' });
  });

  it.each([
    ['HTML error page', () => new Response('<h1>Bad gateway</h1>', { status: 502 })],
    ['JSON without code', () => jsonResponse(500, { oops: true })],
  ])('maps %s to UNEXPECTED_RESPONSE', async (_label, make) => {
    const err = await capture(createApiClient({ fetchImpl: async () => make() }).listOperations());
    expect(err).toMatchObject({ code: 'UNEXPECTED_RESPONSE', status: expect.any(Number) });
  });

  it('treats a 200 with an unparseable body as unexpected', async () => {
    const err = await capture(createApiClient({ fetchImpl: async () => new Response('not json') }).listOperations());
    expect(err).toMatchObject({ code: 'UNEXPECTED_RESPONSE', status: 200 });
  });

  it('uses the global fetch by default', async () => {
    const globalFetch = vi.fn(async () => jsonResponse(200, { operations: [] }));
    vi.stubGlobal('fetch', globalFetch);
    await createApiClient().listOperations();
    expect(globalFetch).toHaveBeenCalledOnce();
  });

  it('url-encodes the operation name', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, {}));
    await createApiClient({ fetchImpl }).calculate('a/b', 1, 1);
    expect(fetchImpl.mock.calls[0][0]).toBe('/api/v1/a%2Fb');
  });
});
