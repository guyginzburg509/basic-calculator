import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

/** Test config: silent logs, otherwise production defaults. */
export function testConfig(overrides = {}) {
  return { ...loadConfig({ LOG_LEVEL: 'silent' }), ...overrides };
}

/** @param {Record<string, unknown>} [overrides] @param {Parameters<typeof buildApp>[1]} [deps] */
export async function makeApp(overrides, deps) {
  const app = await buildApp(testConfig(overrides), deps);
  await app.ready();
  return app;
}

/** POST JSON helper returning { status, body, headers }. */
export async function post(app, url, payload, headers = {}) {
  const res = await app.inject({
    method: 'POST',
    url,
    headers: { 'content-type': 'application/json', ...headers },
    payload: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
  return { status: res.statusCode, body: res.body ? safeJson(res.body) : undefined, headers: res.headers };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * A Fastify logger config that captures structured log lines in memory.
 * @param {string} [level]
 */
export function captureLogs(level = 'debug') {
  /** @type {any[]} */
  const lines = [];
  return {
    lines,
    logger: { level, stream: { write: (line) => lines.push(JSON.parse(line)) } },
    /** @param {string} msg */
    find: (msg) => lines.filter((l) => l.msg === msg),
  };
}

export const LEVEL = { debug: 20, info: 30, warn: 40, error: 50, fatal: 60 };
