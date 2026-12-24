import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileEpsil } from '../../src/epsil/compile-program.js';

function prepare(source: string, experimentalWords = true) {
  const unit = compileEpsil(source, { structured: true, experimentalWords });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  return unit.program;
}

function check(source: string, expected: unknown) {
  const entry = prepare(source).link();
  for (let i = 0; i < 2; i++) expect(entry.run()).toStrictEqual(expected);
}

const counter = `type Counter = object{value: integer}
function step(c: Counter) state -> integer {
  c.value = (c.value + 9007199254740993) % 2^64
  c.value
}
let c = Counter(value: 7)
`;

const app = readFileSync(
  join(__dirname, 'applications/probability-and-simulation.epsil'),
  'utf8'
);
const generator = app.slice(app.indexOf('const M64'), app.indexOf('let sm ='));
const streams = app.slice(app.indexOf('type Stream'), app.indexOf('let g0 ='));

// Independent unsigned 64-bit oracle. All conversions to Number are after
// reduction, including the comparison of the last word with its neighbor.
function mix(seed: bigint) {
  const u = (x: bigint) => BigInt.asUintN(64, x);
  const next = u(seed + 0x9e3779b97f4a7c15n);
  const a = u((next ^ (next >> 30n)) * 0xbf58476d1ce4e5b9n);
  const b = u((a ^ (a >> 27n)) * 0x94d049bb133111ebn);
  return { next, value: b ^ (b >> 31n) };
}

describe('Private bounded word selection', () => {
  test('keeps digits through a product and a reduction', () => {
    check(
      '[9007199254740992%97,9007199254740993%97,(4294967295*4294967295)%97]',
      [
        Number(9007199254740992n % 97n),
        Number(9007199254740993n % 97n),
        Number(4294967295n ** 2n % 97n),
      ]
    );
  });

  test('retains initial digits before the first narrowing write', () => {
    check('let x=9007199254740993\nx=x%97\nx%31', 2);
  });

  test('reduces each write and narrows only the observed residue', () => {
    check(
      `let x=123
      for i in 1..3 {x=(x+9007199254740993)%2^64}
      x%123`,
      Number((123n + 3n * 9007199254740993n) % 123n)
    );
  });

  test('the caller observes exactly one counter update per invocation', () => {
    check(counter + '[step(c)%97,step(c)%97]', [
      Number(9007199254741000n % 97n),
      Number(18014398509481993n % 97n),
    ]);
  });

  test.each([
    '9007199254740993.5%37',
    '9007199254740993%0',
    'bitShiftRight(9007199254740993,64)%3',
    'function bitXor(a,b){a+b}\nbitXor(9007199254740993,1)%3',
    'let x=1\nx=(x+9007199254740993)%2^64\n[x%31,x+1]',
    'let x=1\nx=(x+9007199254740993)%2^64\nx=0.5\nx%31',
    'let x=1\nfor i in 1..4 {x=(x*4294967295)%2^32}\nx%5',
    '((2^64)*(2^64))%97',
    '(-9007199254740993)%97',
    counter + 'let alias=c\nstep(alias)%31',
    counter + '[step(c)%31,step(c)]',
    counter + 'step(c)',
    counter + 'c.value=1\nstep(c)%31',
  ])('preserves the ordinary plan for %s', (source) => {
    expect(prepare(source).code).toBe(prepare(source, false).code);
  });

  test('five full outputs distinguish adjacent expected integers', () => {
    let seed = 1234567n;
    const words = Array.from({ length: 5 }, () => {
      const { next, value } = mix(seed);
      seed = next;
      return value;
    });
    // The call computes each element once. The interpreter computes an element
    // of an operand of `==` again, so that program declines (CE-4473).
    const source =
      generator +
      `let sm=SplitMix(state:1234567)
      function same(a,b) {a==b}
      same([next64(sm) for k in 1..5],[`;
    check(source + words.join() + '])', true);
    words[4] += 1n;
    check(source + words.join() + '])', false);
  });

  test('all stream seeds are reduced before conversion', () => {
    const seeds = [
      ...new Set(
        [...app.matchAll(/newStream\((\d+)\)/g)].map((m) => BigInt(m[1]))
      ),
    ];
    expect(seeds).toHaveLength(22);
    const source =
      generator +
      'const MINSTD=2^31-1\n' +
      streams +
      '[' +
      seeds.map((s) => 'newStream(' + s + ').state').join() +
      ']';
    const expected = seeds.map((s) =>
      Number((mix(s).value % 2147483646n) + 1n)
    );
    expect(new Set(expected).size).toBe(22);
    check(source, expected);
  });

  test('the bounded stream leaves only the two tight theory bounds', () => {
    const logs: string[] = [];
    const entry = prepare(app).link({ log: (s) => logs.push(s) });
    for (let run = 0; run < 2; run++) {
      expect(entry.run()).toBe('155 passed, 2 failed');
      expect(logs.splice(0)).toEqual([
        'FAIL theoretical correlation: -0.9676700714345171 expected -0.9676700714345184',
        'FAIL variance reduction in theory: 30.93109216045873 expected 30.931092160460064',
      ]);
    }
  });

  test('the strict control repeats with fourteen failures', () => {
    const logs: string[] = [];
    const strict = app.replace('actual ≈ expected', 'actual == expected');
    const entry = prepare(strict).link({ log: (s) => logs.push(s) });
    expect(entry.run()).toBe('143 passed, 14 failed');
    const first = logs.splice(0);
    expect(first.map((s) => s.split(':')[0].slice(5))).toEqual([
      'binomial mass',
      'negative binomial mass',
      'binomial sums to 1',
      'alias table',
      'alias face probabilities',
      'theoretical correlation',
      'variance reduction in theory',
      'stationary distribution',
      'mean return time',
      'hitting times',
      'observed difference',
      'Erlang C',
      'M/M/2 Wq',
      'Poisson mean and variance',
    ]);
    expect(entry.run()).toBe('143 passed, 14 failed');
    expect(logs).toEqual(first);
  });
});
