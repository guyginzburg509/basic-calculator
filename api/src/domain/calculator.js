import Decimal from 'decimal.js';
import {
  InvalidNumberError,
  OverflowError,
  UnderflowError,
  UnknownOperationError,
} from './errors.js';
import { defaultRegistry } from './registry.js';

/**
 * Isolated Decimal constructor so global Decimal settings elsewhere can't
 * change our behaviour. 40 significant digits is far beyond IEEE-754 double
 * (~17), so intermediate results are exact for every practical input; the
 * exponent range is huge, so overflow/underflow is detected by us, not hidden.
 */
const Dec = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });

const MAX_SAFE = new Dec(Number.MAX_SAFE_INTEGER);

export const WARNINGS = Object.freeze({
  PRECISION_LOSS: 'PRECISION_LOSS',
});

/**
 * @param {unknown} value
 * @param {string} field
 */
function toDecimal(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new InvalidNumberError(field);
  }
  // new Dec(number) goes through the shortest round-trip string ("0.1"),
  // which is what the user typed - that's what makes 0.1 + 0.2 === 0.3.
  return new Dec(value);
}

/**
 * Converts an exact decimal result back to a JS number, detecting every way
 * that conversion can go wrong.
 * @param {Decimal} exact
 * @returns {{ result: number, warnings: string[] }}
 */
function toSafeNumber(exact) {
  const result = exact.toNumber();
  if (!Number.isFinite(result)) throw new OverflowError();
  if (result === 0 && !exact.isZero()) throw new UnderflowError();

  /** @type {string[]} */
  const warnings = [];
  // Large integers beyond 2^53 can't all be represented: tell the caller
  // when the returned number differs from the exact answer.
  if (exact.abs().greaterThan(MAX_SAFE) && !new Dec(result).equals(exact)) {
    warnings.push(WARNINGS.PRECISION_LOSS);
  }
  // Normalise -0 to 0: "-0" is surprising to users and not meaningful here.
  return { result: result === 0 ? 0 : result, warnings };
}

/**
 * Creates a calculator bound to a registry (inject a custom registry in tests
 * or to enable extra operations).
 * @param {ReturnType<import('./registry.js').createRegistry>} registry
 */
export function createCalculator(registry = defaultRegistry) {
  return {
    operations: () => registry.describe(),
    /**
     * @param {string} operation
     * @param {unknown} a
     * @param {unknown} b
     * @returns {{ operation: string, a: number, b: number, result: number, warnings: string[] }}
     */
    calculate(operation, a, b) {
      const op = registry.get(operation);
      if (!op) throw new UnknownOperationError(operation);
      const exact = op.execute(toDecimal(a, 'a'), toDecimal(b, 'b'));
      return { operation, a: /** @type {number} */ (a), b: /** @type {number} */ (b), ...toSafeNumber(exact) };
    },
  };
}
