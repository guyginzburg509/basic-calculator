import { add } from './operations/add.js';
import { subtract } from './operations/subtract.js';
import { multiply } from './operations/multiply.js';
import { divide } from './operations/divide.js';

/**
 * @typedef {import('decimal.js').default} Decimal
 * @typedef {object} Operation
 * @property {string} name        URL-safe identifier; becomes the route POST /api/v1/<name>
 * @property {string} symbol      display symbol for UIs
 * @property {string} description human-readable description
 * @property {(a: Decimal, b: Decimal) => Decimal} execute exact (decimal) implementation
 */

const NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

/**
 * Builds an immutable operation registry. Validates every entry up front so a
 * badly-registered operation fails at startup, not on the first request.
 * EXTENSIBILITY: to add an operation, create a file in ./operations and add it
 * to DEFAULT_OPERATIONS below; routes, schemas, metrics and the UI pick it up.
 * @param {Operation[]} operations
 */
export function createRegistry(operations) {
  /** @type {Map<string, Operation>} */
  const byName = new Map();
  for (const op of operations) {
    if (!op || !NAME_PATTERN.test(op.name ?? '') || typeof op.execute !== 'function') {
      throw new TypeError(`Invalid operation definition: ${JSON.stringify(op?.name)}`);
    }
    if (byName.has(op.name)) {
      throw new TypeError(`Duplicate operation name: "${op.name}"`);
    }
    byName.set(op.name, Object.freeze({ ...op }));
  }
  return Object.freeze({
    /** @param {string} name */
    get: (name) => byName.get(name),
    /** @param {string} name */
    has: (name) => byName.has(name),
    names: () => [...byName.keys()],
    /** Public, serialisable description of all operations. */
    describe: () =>
      [...byName.values()].map(({ name, symbol, description }) => ({ name, symbol, description })),
  });
}

export const DEFAULT_OPERATIONS = [add, subtract, multiply, divide];

export const defaultRegistry = createRegistry(DEFAULT_OPERATIONS);
