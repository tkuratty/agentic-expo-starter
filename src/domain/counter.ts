/**
 * An example of the domain layer: plain TypeScript with no React Native, Expo or Node imports
 * (ESLint enforces this). Keep decisions here so they can be tested on any machine, and keep
 * screens in src/app thin. Replace this file with your own logic.
 */
export type Counter = { readonly count: number; readonly max: number };

export function createCounter(max: number): Counter {
  if (!Number.isInteger(max) || max < 1) throw new RangeError('max must be a positive integer');
  return { count: 0, max };
}

/** Adds one, stopping at the maximum. */
export function increment(counter: Counter): Counter {
  return { ...counter, count: Math.min(counter.count + 1, counter.max) };
}

export function isFull(counter: Counter): boolean {
  return counter.count >= counter.max;
}

export function counterLabel(counter: Counter): string {
  return isFull(counter) ? `${String(counter.count)} (full)` : String(counter.count);
}
