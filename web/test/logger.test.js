import { describe, it, expect, vi } from 'vitest';
import { createLogger, levelForApiError, errorContext, silentLogger } from '../src/logger.js';

const sink = () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe('createLogger', () => {
  it('logs at or above the configured level, with a prefix and context', () => {
    const s = sink();
    const log = createLogger({ level: 'info', sink: s });
    log.debug('hidden');
    log.info('shown', { a: 1 });
    log.error('boom');
    expect(s.debug).not.toHaveBeenCalled();
    expect(s.info).toHaveBeenCalledWith('[calculator] shown', { a: 1 });
    expect(s.error).toHaveBeenCalledWith('[calculator] boom', {});
  });

  it('defaults to warn and to the console', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const log = createLogger();
    log.info('quiet');
    log.warn('loud');
    expect(info).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[calculator] loud', {});
    vi.restoreAllMocks();
  });

  it('falls back to warn for an unknown level', () => {
    const s = sink();
    const log = createLogger({ level: 'verbose', sink: s });
    log.info('x');
    log.warn('y');
    expect(s.info).not.toHaveBeenCalled();
    expect(s.warn).toHaveBeenCalledOnce();
  });

  it('silentLogger never writes', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    silentLogger.error('nothing');
    expect(error).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe('levelForApiError', () => {
  it.each([
    [{ code: 'NETWORK_ERROR' }, 'error'],
    [{ code: 'TIMEOUT' }, 'error'],
    [{ code: 'UNEXPECTED_RESPONSE', status: 502 }, 'error'],
    [{ code: 'INTERNAL_ERROR', status: 500 }, 'error'],
    [{ code: 'SOMETHING_NEW', status: 503 }, 'error'],
    [{ code: 'RATE_LIMITED', status: 429 }, 'warn'],
    [{ code: 'DIVISION_BY_ZERO', status: 422 }, 'info'],
    [{ code: 'OVERFLOW', status: 422 }, 'info'],
    [{ code: 'SOMETHING_NEW' }, 'info'], // no status: not assumed to be a server fault
  ])('%o → %s', (error, level) => {
    expect(levelForApiError(error)).toBe(level);
  });
});

describe('errorContext', () => {
  it('extracts the serialisable fields', () => {
    const err = Object.assign(new Error('too big'), { code: 'OVERFLOW', status: 422, requestId: 'r1' });
    expect(errorContext(err)).toEqual({ code: 'OVERFLOW', status: 422, requestId: 'r1', detail: 'too big' });
  });
});
