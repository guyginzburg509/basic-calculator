import { describe, it, expect } from 'vitest';
import { createCalculator, WARNINGS } from '../../src/domain/calculator.js';
import { createRegistry, DEFAULT_OPERATIONS } from '../../src/domain/registry.js';
import {
  CalculatorError,
  DivisionByZeroError,
  InvalidNumberError,
  OverflowError,
  UnderflowError,
  UnknownOperationError,
} from '../../src/domain/errors.js';

const calc = createCalculator();
const run = (op, a, b) => calc.calculate(op, a, b).result;

describe('basic arithmetic', () => {
  it.each([
    ['add', 2, 3, 5],
    ['subtract', 2, 3, -1],
    ['multiply', 4, 2.5, 10],
    ['divide', 10, 4, 2.5],
  ])('%s(%d, %d) = %d', (op, a, b, expected) => {
    expect(run(op, a, b)).toBe(expected);
  });

  it('returns the operation, operands and an empty warnings list', () => {
    expect(calc.calculate('add', 1, 2)).toEqual({ operation: 'add', a: 1, b: 2, result: 3, warnings: [] });
  });
});

describe('floating-point precision (decimal arithmetic)', () => {
  it.each([
    ['add', 0.1, 0.2, 0.3],
    ['subtract', 0.3, 0.1, 0.2],
    ['multiply', 1.1, 3, 3.3],
    ['divide', 0.3, 0.1, 3],
    ['add', 1e-10, 1e10, 10000000000.0000000001],
  ])('%s(%d, %d) = %d exactly', (op, a, b, expected) => {
    expect(run(op, a, b)).toBe(expected);
  });

  it('rounds repeating decimals to the nearest double', () => {
    expect(run('divide', 1, 3)).toBe(1 / 3);
    expect(run('divide', 2, 3)).toBe(2 / 3);
    expect(run('divide', -1, 3)).toBe(-1 / 3);
  });
});

describe('signs and zero', () => {
  it.each([
    ['add', -5, -7, -12],
    ['subtract', -5, -7, 2],
    ['multiply', -3, 4, -12],
    ['multiply', -3, -4, 12],
    ['divide', -12, 4, -3],
    ['divide', -12, -4, 3],
  ])('%s(%d, %d) = %d', (op, a, b, expected) => {
    expect(run(op, a, b)).toBe(expected);
  });

  it('normalises negative zero to 0', () => {
    expect(Object.is(run('multiply', -5, 0), 0)).toBe(true);
    expect(Object.is(run('divide', -0, 5), 0)).toBe(true);
    expect(Object.is(run('add', -0, -0), 0)).toBe(true);
    expect(Object.is(run('subtract', 3, 3), 0)).toBe(true);
  });

  it('0 / x = 0', () => {
    expect(run('divide', 0, 5)).toBe(0);
  });

  it.each([
    [5, 0],
    [0, 0],
    [5, -0],
    [-5, 0],
  ])('divide(%d, %d) throws DivisionByZeroError', (a, b) => {
    expect(() => run('divide', a, b)).toThrow(DivisionByZeroError);
  });
});

describe('range limits', () => {
  it.each([
    ['add', 1e308, 1e308],
    ['subtract', -1e308, 1e308],
    ['multiply', 1e308, 10],
    ['multiply', -1e308, 10],
    ['divide', 1e308, 1e-10],
    ['multiply', Number.MAX_VALUE, Number.MAX_VALUE],
  ])('%s(%d, %d) throws OverflowError', (op, a, b) => {
    expect(() => run(op, a, b)).toThrow(OverflowError);
  });

  it('handles values right at the edge without overflowing', () => {
    expect(run('add', Number.MAX_VALUE, 0)).toBe(Number.MAX_VALUE);
    expect(run('multiply', Number.MAX_VALUE, -1)).toBe(-Number.MAX_VALUE);
    // MAX_VALUE + 1 is far below the next representable double: rounds back
    expect(run('add', Number.MAX_VALUE, 1)).toBe(Number.MAX_VALUE);
  });

  it.each([
    ['multiply', 1e-200, 1e-200],
    ['divide', Number.MIN_VALUE, 10],
    ['divide', -1e-300, 1e100],
  ])('%s(%d, %d) throws UnderflowError', (op, a, b) => {
    expect(() => run(op, a, b)).toThrow(UnderflowError);
  });

  it('accepts the smallest positive number', () => {
    expect(run('add', Number.MIN_VALUE, 0)).toBe(Number.MIN_VALUE);
  });
});

describe('precision-loss warning for large integers', () => {
  it('warns when the exact integer result is not representable', () => {
    const r = calc.calculate('add', Number.MAX_SAFE_INTEGER, 2);
    expect(r.warnings).toEqual([WARNINGS.PRECISION_LOSS]);
    expect(r.result).toBe(9007199254740992); // exact answer is ...993
  });

  it('does not warn for safe integers', () => {
    expect(calc.calculate('add', Number.MAX_SAFE_INTEGER - 1, 1).warnings).toEqual([]);
  });

  it('does not warn for large results that are exactly representable', () => {
    expect(calc.calculate('multiply', 1e300, 1).warnings).toEqual([]);
    expect(calc.calculate('add', Number.MAX_SAFE_INTEGER, 1).warnings).toEqual([]); // 2^53 is exact
  });

  it('does not warn for ordinary fraction rounding', () => {
    expect(calc.calculate('divide', 1, 3).warnings).toEqual([]);
  });
});

describe('input validation (defence in depth)', () => {
  it.each([
    ['a', '5', 1],
    ['a', null, 1],
    ['a', undefined, 1],
    ['a', true, 1],
    ['a', [1], 1],
    ['a', { v: 1 }, 1],
    ['a', Number.NaN, 1],
    ['a', Number.POSITIVE_INFINITY, 1],
    ['b', 1, Number.NEGATIVE_INFINITY],
    ['b', 1, 10n],
  ])('rejects invalid operand %s = %o', (field, a, b) => {
    const err = (() => {
      try {
        run('add', a, b);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(InvalidNumberError);
    expect(err.field).toBe(field);
    expect(err.code).toBe('INVALID_NUMBER');
  });

  it('rejects unknown operations', () => {
    expect(() => run('modulo', 1, 2)).toThrow(UnknownOperationError);
  });

  it('lists the available operations', () => {
    expect(calc.operations().map((o) => o.name)).toEqual(['add', 'subtract', 'multiply', 'divide']);
  });
});

describe('error objects', () => {
  it('carry a stable code, status, title and detail', () => {
    for (const err of [
      new DivisionByZeroError(),
      new OverflowError(),
      new UnderflowError(),
      new UnknownOperationError('x'),
      new InvalidNumberError('a'),
    ]) {
      expect(err).toBeInstanceOf(CalculatorError);
      expect(err.code).toMatch(/^[A-Z_]+$/);
      expect(err.status).toBeGreaterThanOrEqual(400);
      expect(err.title).toBeTruthy();
      expect(err.detail).toBe(err.message);
      expect(err.name).toBe(err.constructor.name);
    }
  });
});

describe('extensibility', () => {
  it('supports new operations by registering them', () => {
    const power = { name: 'power', symbol: '^', description: 'a to the power of b', execute: (a, b) => a.pow(b) };
    const extended = createCalculator(createRegistry([...DEFAULT_OPERATIONS, power]));
    expect(extended.calculate('power', 2, 10).result).toBe(1024);
    expect(extended.calculate('add', 1, 1).result).toBe(2);
  });
});
