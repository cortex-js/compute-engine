import { limit } from '../../../../src/numerics.js';

// Deterministic scale sweep. Each reference follows from a rational limit,
// the Taylor series at zero, or the amplitude of a sine. A decline of a
// finite limit is counted separately from a correct rejection of a wave.
type Sample = (x: number) => number;
type Case = [name: string, f: Sample, point: number, expected: number | null];
const cases: Case[] = [];
for (const k of [0, 3, 6, 9, 12, 15, 17, 18, 20, 25]) {
  const a = 10 ** k;
  cases.push(
    [`decay 1e${k}`, (x) => a / (a + x), Infinity, 0],
    [`rise 1e-${k}`, (x) => x / (1 / a + x), 0, 0],
    [`exponential 1e${k}`, (x) => 1 - Math.exp(-x / a), Infinity, 1],
    [`sinc 1e${k}`, (x) => Math.sin(a * x) / (a * x), 0, 1],
    [`wave 1e-${k}`, (x) => Math.sin(x) / a, Infinity, null],
    [`damped 1e${k}`, (x) => 1 + Math.sin(a * x) / x, Infinity, 1]
  );
  // Beyond this point the callback rounds to exactly 1 at every input.
  if (k <= 15)
    cases.push([`offset 1e-${k}`, (x) => 1 + Math.sin(x) / a, Infinity, null]);
  for (const b of [1, 100, 10000])
    cases.push([
      `plateau ${b} and 1e${k}`,
      (x) => x / (a + x) + (2 * x) / (b + x),
      Infinity,
      3,
    ]);
}

// Small decaying perturbations must remain distinguishable from the
// persistent oscillations above, even on a much larger constant offset.
for (const k of [4, 5, 6, 8, 10, 12, 14, 15]) {
  const b = 10 ** -k;
  cases.push(
    [`small decay 1e-${k}`, (x) => 1 + b / x, Infinity, 1],
    [`small damped 1e-${k}`, (x) => 1 + b * Math.sin(x) / x, Infinity, 1]
  );
}

for (const d of [1, 2, 8, 32, 128, 512, 1024]) {
  cases.push(
    [`sine cancellation /${d}`, (x) => {
      const t = x / d;
      return (t - Math.sin(t)) / t ** 3 + x ** 0.1;
    }, 0, 1 / 6],
    [`cosine cancellation /${d}`, (x) => {
      const t = x / d;
      return ((1 - Math.cos(t)) / t ** 2) * (1 + 1e8 * x + x ** 0.05);
    }, 0, 0.5]
  );
}

test('numeric limits across scales, cancellation and oscillation', () => {
  const wrong: string[] = [];
  const declined: string[] = [];
  let rejected = 0;
  let correct = 0;
  for (const [name, f, point, expected] of cases) {
    const value = limit(f, point);
    if (Number.isNaN(value)) {
      if (expected === null) rejected++;
      else declined.push(name);
    } else if (
      expected !== null &&
      Math.abs(value - expected) <= 1e-6 * Math.max(1, Math.abs(expected))
    ) correct++;
    else wrong.push(`${name} gave ${value}, expected ${expected ?? 'NaN'}`);
  }
  if (process.env.CE_NUMERIC_REPORT)
    process.stdout.write(JSON.stringify({ correct, rejected, declined, wrong }) + '\n');
  expect(wrong).toEqual([]);
  expect(rejected).toBe(16);
  // Allow future improvements, but catch a change that simply refuses more.
  expect(declined.length).toBeLessThanOrEqual(31);
});
