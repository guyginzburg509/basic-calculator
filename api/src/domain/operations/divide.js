import { DivisionByZeroError } from '../errors.js';

/** @type {import('../registry.js').Operation} */
export const divide = {
  name: 'divide',
  symbol: '÷',
  description: 'Divides a by b (b must not be zero)',
  execute: (a, b) => {
    if (b.isZero()) throw new DivisionByZeroError();
    return a.dividedBy(b);
  },
};
