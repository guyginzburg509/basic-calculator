/**
 * Thin API client. Every failure - HTTP problem, network error, timeout,
 * garbage response - becomes an ApiError with a stable `code`, so the UI has
 * exactly one error shape to render.
 */
export class ApiError extends Error {
  /**
   * @param {object} p
   * @param {string} p.code
   * @param {string} p.detail
   * @param {number} [p.status]
   * @param {string} [p.requestId]
   * @param {number} [p.retryAfter] seconds
   */
  constructor({ code, detail, status, requestId, retryAfter }) {
    super(detail);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.requestId = requestId;
    this.retryAfter = retryAfter;
  }
}

/**
 * @param {object} [options]
 * @param {string} [options.baseUrl]   '' = same origin (dev proxy / reverse proxy)
 * @param {typeof fetch} [options.fetchImpl]
 * @param {number} [options.timeoutMs]
 */
export function createApiClient({ baseUrl = '', fetchImpl = (...args) => fetch(...args), timeoutMs = 5000 } = {}) {
  /**
   * @param {string} path
   * @param {RequestInit} [init]
   */
  async function request(path, init = {}) {
    let response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (err?.name === 'TimeoutError') {
        throw new ApiError({ code: 'TIMEOUT', detail: 'The server took too long to respond.' });
      }
      throw new ApiError({ code: 'NETWORK_ERROR', detail: 'Could not reach the server.' });
    }

    let body;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }

    if (response.ok && body !== undefined) return body;
    if (body?.code) {
      const retry = Number(response.headers.get('retry-after'));
      throw new ApiError({
        code: body.code,
        detail: body.detail,
        status: response.status,
        requestId: body.requestId,
        retryAfter: Number.isFinite(retry) && retry > 0 ? retry : undefined,
      });
    }
    throw new ApiError({
      code: 'UNEXPECTED_RESPONSE',
      detail: `Unexpected response from the server (HTTP ${response.status}).`,
      status: response.status,
    });
  }

  return {
    /** @returns {Promise<Array<{name: string, symbol: string, description: string}>>} */
    async listOperations() {
      return (await request('/api/v1/operations')).operations;
    },
    /**
     * @param {string} operation
     * @param {number} a
     * @param {number} b
     */
    calculate(operation, a, b) {
      return request(`/api/v1/${encodeURIComponent(operation)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ a, b }),
      });
    },
  };
}
