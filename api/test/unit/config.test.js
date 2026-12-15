import { describe, it, expect } from 'vitest';
import { loadConfig, ConfigError } from '../../src/config.js';

describe('loadConfig', () => {
  it('uses safe defaults', () => {
    expect(loadConfig({})).toEqual({
      port: 3000,
      host: '0.0.0.0',
      logLevel: 'info',
      corsOrigins: ['http://localhost:5173'],
      rateLimitMax: 100,
      rateLimitWindowMs: 60_000,
      bodyLimitBytes: 1024,
      requestTimeoutMs: 5000,
      shutdownTimeoutMs: 10_000,
      trustProxy: [],
    });
  });

  it('reads overrides from the environment', () => {
    const c = loadConfig({
      PORT: '8080',
      HOST: '127.0.0.1',
      LOG_LEVEL: 'debug',
      CORS_ORIGINS: 'https://a.example, http://b.example:8080 ,',
      RATE_LIMIT_MAX: '5',
      RATE_LIMIT_WINDOW_MS: '2000',
      BODY_LIMIT_BYTES: '256',
      REQUEST_TIMEOUT_MS: '1000',
      SHUTDOWN_TIMEOUT_MS: '3000',
      TRUST_PROXY: 'loopback, 10.0.0.0/8,::1',
    });
    expect(c.trustProxy).toEqual(['loopback', '10.0.0.0/8', '::1']);
    expect(c).toMatchObject({ port: 8080, host: '127.0.0.1', logLevel: 'debug', rateLimitMax: 5 });
    expect(c.corsOrigins).toEqual(['https://a.example', 'http://b.example:8080']);
  });

  it('treats empty values as unset and allows disabling CORS', () => {
    const c = loadConfig({ PORT: '', HOST: '', LOG_LEVEL: '', CORS_ORIGINS: '' });
    expect(c).toMatchObject({ port: 3000, host: '0.0.0.0', logLevel: 'info', corsOrigins: [] });
  });

  it('is immutable', () => {
    expect(Object.isFrozen(loadConfig({}))).toBe(true);
  });

  it('fails fast listing every problem', () => {
    let err;
    try {
      loadConfig({ PORT: 'abc', RATE_LIMIT_MAX: '0', LOG_LEVEL: 'loud', CORS_ORIGINS: '*', BODY_LIMIT_BYTES: '1.5', TRUST_PROXY: 'evil.example' });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConfigError);
    expect(err.problems).toHaveLength(6);
    expect(err.message).toMatch(/PORT.*\n.*/s);
  });
});
