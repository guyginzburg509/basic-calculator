/** @type {import('../registry.js').Operation} */
export const multiply = {
  name: 'multiply',
  symbol: '×',
  description: 'Multiplies a by b',
  execute: (a, b) => a.times(b),
};
