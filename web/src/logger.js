/**
 * Minimal leveled logger for the browser. Dev builds log everything; production
 * logs warn+ only. Every entry is prefixed and carries a structured context
 * (including the server's requestId when there is one, to correlate with API logs).
 * The sink is injectable, e.g. to forward errors to a monitoring service later.
 */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

/**
 * @param {{ level?: keyof LEVELS, sink?: Pick<Console, 'debug' | 'info' | 'warn' | 'error'> }} [options]
 */
export function createLogger({ level = 'warn', sink = console } = {}) {
  const min = LEVELS[level] ?? LEVELS.warn;
  /** @param {'debug' | 'info' | 'warn' | 'error'} name */
  const at = (name) => (/** @type {string} */ message, context = {}) => {
    if (LEVELS[name] >= min) sink[name](`[calculator] ${message}`, context);
  };
  return { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') };
}

export const silentLogger = createLogger({ level: 'silent' });

/** Client-side failures, not server answers: something is wrong with the service or network. */
const SERVICE_FAILURES = new Set(['NETWORK_ERROR', 'TIMEOUT', 'UNEXPECTED_RESPONSE', 'INTERNAL_ERROR']);

/**
 * Same policy as the API: real failures → error, throttling → warn,
 * ordinary user mistakes (division by zero, overflow, …) → info.
 * @param {{ code: string, status?: number }} error
 * @returns {'error' | 'warn' | 'info'}
 */
export function levelForApiError(error) {
  if (SERVICE_FAILURES.has(error.code) || (error.status ?? 0) >= 500) return 'error';
  if (error.code === 'RATE_LIMITED') return 'warn';
  return 'info';
}

/** Structured, serialisable context for an ApiError. @param {any} error */
export function errorContext(error) {
  return { code: error.code, status: error.status, requestId: error.requestId, detail: error.message };
}
