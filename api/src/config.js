/**
 * 12-factor configuration: everything comes from environment variables,
 * validated once at startup. Invalid config fails fast with every problem
 * listed, instead of surfacing as a confusing runtime error later.
 */
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'];

export class ConfigError extends Error {
  /** @param {string[]} problems */
  constructor(problems) {
    super(`Invalid configuration:\n - ${problems.join('\n - ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

/**
 * @typedef {object} Config
 * @property {number} port
 * @property {string} host
 * @property {string} logLevel
 * @property {string[]} corsOrigins
 * @property {number} rateLimitMax       requests per window per client IP
 * @property {number} rateLimitWindowMs
 * @property {number} bodyLimitBytes
 * @property {number} requestTimeoutMs
 * @property {number} shutdownTimeoutMs
 * @property {string[]} trustProxy      reverse-proxy addresses/CIDRs trusted to set X-Forwarded-For ([] = none)
 */

/**
 * @param {Record<string, string | undefined>} env
 * @returns {Readonly<Config>}
 */
export function loadConfig(env = process.env) {
  /** @type {string[]} */
  const problems = [];

  /**
   * @param {string} name
   * @param {number} fallback
   * @param {number} min
   * @param {number} max
   */
  const int = (name, fallback, min, max) => {
    const raw = env[name];
    if (raw === undefined || raw === '') return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < min || value > max) {
      problems.push(`${name} must be an integer between ${min} and ${max} (got "${raw}")`);
      return fallback;
    }
    return value;
  };

  /** Comma-separated list; blank entries are ignored. @param {string} name @param {string} fallback */
  const list = (name, fallback) =>
    (env[name] ?? fallback)
      .split(',')
      .map((v) => v.trim())
      .filter(Boolean);

  const logLevel = env.LOG_LEVEL || 'info';
  if (!LOG_LEVELS.includes(logLevel)) {
    problems.push(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')} (got "${logLevel}")`);
  }

  const corsOrigins = list('CORS_ORIGINS', 'http://localhost:5173');
  for (const origin of corsOrigins) {
    if (!/^https?:\/\/[^\s/]+$/.test(origin)) {
      problems.push(`CORS_ORIGINS entry "${origin}" must look like http(s)://host[:port]`);
    }
  }

  // Addresses, CIDR ranges or proxy-addr names (loopback, linklocal, uniquelocal).
  const trustProxy = list('TRUST_PROXY', '');
  for (const entry of trustProxy) {
    if (!/^(loopback|linklocal|uniquelocal|[0-9a-fA-F:.]+(\/\d{1,3})?)$/.test(entry)) {
      problems.push(`TRUST_PROXY entry "${entry}" must be an IP, a CIDR range, loopback, linklocal or uniquelocal`);
    }
  }

  const config = {
    port: int('PORT', 3000, 0, 65535),
    host: env.HOST || '0.0.0.0',
    logLevel,
    corsOrigins,
    rateLimitMax: int('RATE_LIMIT_MAX', 100, 1, 1_000_000),
    rateLimitWindowMs: int('RATE_LIMIT_WINDOW_MS', 60_000, 1000, 86_400_000),
    bodyLimitBytes: int('BODY_LIMIT_BYTES', 1024, 64, 1_048_576),
    requestTimeoutMs: int('REQUEST_TIMEOUT_MS', 5000, 100, 120_000),
    shutdownTimeoutMs: int('SHUTDOWN_TIMEOUT_MS', 10_000, 100, 120_000),
    trustProxy,
  };

  if (problems.length > 0) throw new ConfigError(problems);
  return Object.freeze(config);
}
