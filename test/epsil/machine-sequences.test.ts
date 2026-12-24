import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileEpsil } from '../../src/epsil/compile-program.js';

function compile(source: string, experimentalWords = false) {
  const result = compileEpsil(source, {
    structured: true, experimentalWords, inspectSelection: true,
  });
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}

test('selects the installed numerical service for direct calls and callbacks', () => {
  const unit = compile('[fibonacci(11), map(catalanNumber, 1..4), divisors(6)]');
  expect(unit.selection?.entries).toContainEqual(expect.objectContaining({
    route: 'injected-core', name: 'Fibonacci',
  }));
  const entry = unit.link();
  const first = entry.run() as unknown[];
  expect(first).toEqual([89, [1, 2, 5, 14], [1, 2, 3, 6]]);
  (first[2] as number[]).pop();
  expect(entry.run()).toEqual([89, [1, 2, 5, 14], [1, 2, 3, 6]]);
});

test.each([
  ['count(integerPartitions(12, [3]))', 12],
  ['multinomial(...[2, 3, 1])', 60],
  ['sum(k^2, (k, 2, 5))', 54],
  ['product(k + 1, (k, 1, 4))', 120],
  ['let s = [k^2 for k in 1..oo]\n[take(s, 3), first(s)]', [[1, 4, 9], 1]],
  ['takeWhile(iterate(x => x + 2, 1), x => x < 9)', [3, 5, 7]],
  ['take(dropWhile(map(x => x^2, 1..oo), x => x < 10), 3)', [16, 25, 36]],
  ['first(filter(1..oo, x => x > 5 and isPrime(x)))', 7],
  ['take(cycle([1, 2]), 5)', [1, 2, 1, 2, 1]],
  ['integerDigits(18446744073709551617)', [...(2n ** 64n + 1n).toString()].map(Number)],
  ['sum(integerDigits(100!))', 648],
  ['isPrime(1..6)', [false, true, true, false, true, false]],
  ['divisors([4, 5])', [[1, 2, 4], [1, 5]]],
  ['fibonacci([2, 4, 6])', [1, 3, 8]],
  ['take(iterate((k, acc) => k * acc, 1), 5)', [1, 2, 6, 24, 120]],
  ['gcd(2^60 + 1, 17)', NaN],
  ['gcd([2,4],[4,6])', 2],
] as const)('runs %s', (source, expected) => {
  expect(compile(source).link().run()).toEqual(expected);
});

test.each([
  '[k for k in 1..oo]',
  'let xs = [k for k in 1..oo]\nxs',
  'let x = 1\nlet xs = [k+x for k in 1..oo]\nx = 2\ntake(xs, 2)',
  'sum(random(), (k, 1, 3))',
  'product(k, (k, 1, 99999))',
  'fibonacci(4, 2)',
])('declines %s', (source) => {
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test.each([
  'integerDigits(2^64)',
  'isPrime(2^61 - 1)',
  'digitSum(100!, 10)',
  'divisors(2^60)',
  'totient(2^60)',
  'isSquare(2^60)',
  'isTriangular(2^60)',
])('guards unsafe inputs to %s', (source) => {
  expect(() => compile(source).link().run()).toThrow(RangeError);
});

// Compute the rounded service answers from integer iteration and the
// native loop answers from double iteration. They diverge above 2^53.
function differences() {
  const f = [0n, 1n];
  const loop = [0, 1];
  for (let k = 2; k <= 301; k++) {
    f.push(f[k - 1] + f[k - 2]);
    loop.push(loop[k - 1] + loop[k - 2]);
  }
  const cassini = Number(f[299]) * Number(f[301]) - Number(f[300]) ** 2;
  const residues = f.slice(0, 200).map((x) => Number(x % 10n));
  expect(compile('[fibonacci(k) % 10 for k in 0..199]').link().run())
    .toEqual(residues);
  expect(Number(f[60]) % 10).toBe(0);
  expect(f.some((x, i) => i < 200 && Number(x) % 10 !== Number(x % 10n))).toBe(true);
  let exact = 1n;
  let factorial = 1;
  for (let i = 1; i <= 100; i++) {
    exact *= BigInt(i);
    factorial *= i;
  }
  expect(BigInt(factorial) % 10n).not.toBe(0n);
  const bern = [1];
  let row = [1, 1];
  for (let m = 1; m <= 30; m++) {
    row = [1, ...row.slice(1).map((x, i) => x + row[i]), 1];
    let sum = 0;
    let correction = 0;
    for (const [i, b] of bern.entries()) {
      const term = row[i] * b;
      const next = sum + term;
      correction += Math.abs(sum) >= Math.abs(term)
        ? sum - next + term : term - next + sum;
      sum = next;
    }
    bern.push(-(sum + correction) / (m + 1));
  }
  expect(bern[4]).not.toBe(-1 / 30);
  expect(bern[9]).not.toBe(0);
  return [
    'fibIter(100): ' + loop[100] + ' expected ' + Number(f[100]),
    'F(300) by a fold over pairs: ' + loop[300] + ' expected ' + Number(f[300]),
    'Cassini at 300: ' + cassini + ' expected 1',
    '100! exact: ' + factorial + ' expected ' + Number(exact),
    'Bernoulli 0..12: [1,-0.5,' + bern[2] + ',0,' + bern[4],
    'B(30): ' + bern[30] + ' expected ' + 8615841276005 / 14322,
    'bernoulliB matches the recurrence: [1,-0.5,' + bern[2] + ',0,' + -1 / 30,
    'odd Bernoulli numbers vanish: false expected true',
  ];
}

test.each([false, true])('combinatorics replays with bounded integers %s', (words) => {
  const source = readFileSync(
    join(__dirname, 'applications/combinatorics-and-sequences.epsil'), 'utf8'
  );
  const logs: string[] = [];
  const entry = compile(source, words).link({ log: (line) => logs.push(line) });
  expect(entry.run()).toBe('156 passed, 8 failed');
  const first = logs.splice(0);
  expect(entry.run()).toBe('156 passed, 8 failed');
  expect(logs).toEqual(first);
  const expected = differences();
  expect(first).toHaveLength(expected.length);
  expected.forEach((line, i) => expect(first[i]).toMatch('FAIL ' + line));
});
