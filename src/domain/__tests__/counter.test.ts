import { describe, expect, it } from 'vitest';

import { counterLabel, createCounter, increment, isFull } from '../counter';

describe('counter', () => {
  it('starts at zero', () => {
    expect(createCounter(3)).toEqual({ count: 0, max: 3 });
  });

  it('rejects a maximum that is not a positive integer', () => {
    expect(() => createCounter(0)).toThrow(RangeError);
    expect(() => createCounter(1.5)).toThrow(RangeError);
    expect(createCounter(1).max).toBe(1);
  });

  it('adds one up to the maximum and then stops', () => {
    const one = increment(createCounter(2));
    expect(one.count).toBe(1);
    expect(isFull(one)).toBe(false);
    const two = increment(one);
    expect(two.count).toBe(2);
    expect(isFull(two)).toBe(true);
    expect(increment(two).count).toBe(2);
  });

  it('labels a full counter', () => {
    expect(counterLabel(createCounter(1))).toBe('0');
    expect(counterLabel(increment(createCounter(1)))).toBe('1 (full)');
  });
});
