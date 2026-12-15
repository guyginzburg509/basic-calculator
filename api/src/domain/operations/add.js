/** @type {import('../registry.js').Operation} */
export const add = {
  name: 'add',
  symbol: '+',
  description: 'Adds b to a',
  execute: (a, b) => a.plus(b),
};
