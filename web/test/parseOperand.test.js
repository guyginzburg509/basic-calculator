import { describe, it, expect } from 'vitest';
import { parseOperand } from '../src/parseOperand.js';

describe('parseOperand', () => {
  it.each([
    ['5', 5],
    ['  -3.25 ', -3.25],
    ['+7', 7],
    ['.5', 0.5],
    ['5.', 5],
    ['1e3', 1000],
    ['-2.5E-3', -0.0025],
    ['0', 0],
  ])('accepts %j → %d', (text, value) => {
    expect(parseOperand(text)).toEqual({ ok: true, value });
  });

  it.each([
    ['', 'Enter a number.'],
    ['   ', 'Enter a number.'],
    ['1,5', 'Use a dot as the decimal separator (e.g. 1.5).'],
    ['abc', 'Not a valid number.'],
    ['1.2.3', 'Not a valid number.'],
    ['Infinity', 'Not a valid number.'],
    ['NaN', 'Not a valid number.'],
    ['0x10', 'Not a valid number.'],
    ['1 000', 'Not a valid number.'],
    ['1e309', 'Number is too large (max ±1.8 × 10³⁰⁸).'],
  ])('rejects %j', (text, error) => {
    expect(parseOperand(text)).toEqual({ ok: false, error });
  });
});
