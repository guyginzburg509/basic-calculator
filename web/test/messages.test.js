import { describe, it, expect } from 'vitest';
import { errorMessage, warningMessage } from '../src/messages.js';

describe('messages', () => {
  it('maps known codes to friendly text', () => {
    expect(errorMessage({ code: 'OVERFLOW', message: 'x' })).toMatch(/too large/);
    expect(errorMessage({ code: 'UNDERFLOW', message: 'x' })).toMatch(/too close to zero/);
    expect(errorMessage({ code: 'DIVISION_BY_ZERO', message: 'x' })).toMatch(/divide by zero/);
  });

  it('falls back to the server detail for unknown codes', () => {
    expect(errorMessage({ code: 'NEW_CODE', message: 'Server says hi' })).toBe('Server says hi');
  });

  it('appends a retry hint when provided', () => {
    expect(errorMessage({ code: 'RATE_LIMITED', message: 'x', retryAfter: 30 })).toMatch(/Retry in 30s\.$/);
  });

  it('maps warnings, falling back to the code', () => {
    expect(warningMessage('PRECISION_LOSS')).toMatch(/rounded/);
    expect(warningMessage('OTHER')).toBe('OTHER');
  });
});
