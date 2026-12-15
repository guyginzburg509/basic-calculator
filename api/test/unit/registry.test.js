import { describe, it, expect } from 'vitest';
import { createRegistry, defaultRegistry } from '../../src/domain/registry.js';

const op = (name) => ({ name, symbol: '?', description: 'test', execute: (a) => a });

describe('operation registry', () => {
  it('exposes the four default operations', () => {
    expect(defaultRegistry.names()).toEqual(['add', 'subtract', 'multiply', 'divide']);
    expect(defaultRegistry.has('add')).toBe(true);
    expect(defaultRegistry.has('modulo')).toBe(false);
    expect(defaultRegistry.get('modulo')).toBeUndefined();
  });

  it('describes operations without leaking implementation', () => {
    for (const d of defaultRegistry.describe()) {
      expect(Object.keys(d).sort()).toEqual(['description', 'name', 'symbol']);
    }
  });

  it('rejects duplicate names', () => {
    expect(() => createRegistry([op('x'), op('x')])).toThrow(/Duplicate/);
  });

  it.each([
    ['missing entry', undefined],
    ['missing name', { execute: () => 0 }],
    ['unsafe name', op('../etc')],
    ['uppercase name', op('Add')],
    ['missing execute', { name: 'x' }],
  ])('rejects invalid definitions (%s)', (_label, def) => {
    expect(() => createRegistry([def])).toThrow(TypeError);
  });

  it('freezes registered operations', () => {
    const registry = createRegistry([op('x')]);
    expect(Object.isFrozen(registry.get('x'))).toBe(true);
    expect(Object.isFrozen(registry)).toBe(true);
  });
});
