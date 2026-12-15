/** @type {import('../registry.js').Operation} */
export const subtract = {
  name: 'subtract',
  symbol: '−',
  description: 'Subtracts b from a',
  execute: (a, b) => a.minus(b),
};
