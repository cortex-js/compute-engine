import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import { isSameValue } from '../../../src/compute-engine/boxed-expression/same-value';
import { MachineNumericValue } from '../../../src/compute-engine/numeric-value/machine-numeric-value';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import { opsReads } from '../../utils';

// The membership in a literal `Set` decides a pair of concrete values of two
// domains (a number, a string, a boolean constant, a literal list): they
// differ. Two literal lists are compared by value, element by element. A
// value with an unknown stays undecided.

const ce = new ComputeEngine();

function run(source: string): string {
  return executeEpsil(ce, source).value.toString();
}

describe('the witness of CE-3518', () => {
  test.each([
    ['[3,4] in set([1,2])', 'False'],
    ['"b" in set("a",1)', 'False'],
    ['["b","a"][set("a",1)]', '["a"]'],
    ['["b","a"][_ == "a" or _ == 1]', '["a"]'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });
});

describe('the membership in a small literal set', () => {
  test.each([
    ['[1,2] in set([1,2])', 'True'],
    ['[1/2, 1] in set([0.5, 1])', 'True'],
    ['[[1], "a"] in set([[1], "a"])', 'True'],
    ['[[1], "a"] in set([[1], "b"])', 'False'],
    ['[1] in set(1, "a")', 'False'],
    ['[1] in set([1, 2], [2])', 'False'],
    ['1 in set([1], "a", true)', 'False'],
    ['true in set(1, "a", [true])', 'False'],
    ['"a" in set(1, "a")', 'True'],
    ['set([1,2],[3]) == set([3],[1,2])', 'True'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a value with an unknown stays undecided', () => {
    const s = ce.box(['Set', ['List', 1, 2], "'a'"]);
    // `x` can be `2`
    expect(s.contains(ce.box(['List', 1, 'x']))).toBeUndefined();
    // The second elements differ, whatever `x` is
    expect(s.contains(ce.box(['List', 'x', 1]))).toBe(false);
    // `x` can be a string or a number
    expect(s.contains(ce.symbol('x'))).toBeUndefined();
    expect(ce.box(['Set', 'x', 1]).contains(ce.string('b'))).toBeUndefined();
    expect(
      ce.box(['Set', 'x', 1]).contains(ce.box(['List', 1]))
    ).toBeUndefined();
    // A tuple is a value, not a list (`Equal([1, 2], (1, 2))` is `False`)
    expect(
      ce.box(['Set', ['Tuple', 1, 2]]).contains(ce.box(['List', 1, 2]))
    ).toBe(false);
  });
});

describe('the witness of CE-3828', () => {
  // A relation is a set of pairs: the membership of a pair that is not in it
  // is false.
  test('the program as written', () => {
    const lines: string[] = [];
    const engine = new ComputeEngine();
    engine.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const source = [
      'let R = set((1, 2), (2, 3))',
      'print((2, 1) in R)',
      'print((1, 2) in R, (2, 1) in [(1, 2), (2, 3)], 3 in set(1, 2))',
      'print(forAll(x in set(1, 2), (x, 1) in set((1, 1), (2, 2))))',
    ].join('\n');
    executeEpsil(engine, source);
    expect(lines).toEqual(['false', 'true false false', 'false']);
  });

  test.each([
    ['(2, 1) not in set((1, 2), (2, 3))', 'True'],
    ['contains(set((1, 2), (2, 3)), (2, 1))', 'False'],
    ['(1, 2) in set((1, 2, 3), (1.5, 2))', 'False'],
    ['(1/2, 1) in set((0.5, 1))', 'True'],
    ['(1, (2, 3)) in set((1, (2, 4)))', 'False'],
    ['3 in set((1, 2), 4)', 'False'],
    ['[1, 2] in set((1, 2))', 'False'],
    ['(1, 2) in set([1, 2])', 'False'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a tuple with an unknown', () => {
    const s = ce.box(['Set', ['Tuple', 1, 2], ['Tuple', 2, 3]]);
    // `x` can be `1`
    expect(s.contains(ce.box(['Tuple', 'x', 2]))).toBeUndefined();
    // The second elements differ, whatever `x` is
    expect(s.contains(ce.box(['Tuple', 'x', 5]))).toBe(false);
  });
});

// Above machine precision, a machine double is not equal to the rational it is
// nearest to, so the two are two elements. `isSame()` matches them at every
// precision.
describe('a machine double and the rational it is nearest to (CE-4017)', () => {
  const double = (x: number, engine = ce): Expression =>
    engine.number(new MachineNumericValue(x));
  const h = double(14 / 15);
  const R = ce.box(['Rational', 14, 15]);
  const value = (x: unknown): string =>
    ce
      .box(x as any)
      .evaluate()
      .toString();

  test('the witness as written', () => {
    const ce = new ComputeEngine(); // 21 digits
    const h = ce.number(new MachineNumericValue(14 / 15));
    const R = ce.box(['Rational', 14, 15]);
    expect(h.isEqual(R)).toBe(false);
    expect(ce.box(['Equal', ['List', h], ['List', R]]).evaluate().json).toBe(
      'False'
    );
    expect(ce.box(['Element', h, ['Set', R]]).evaluate().json).toBe('False');
    const unique = ce.box(['Unique', ['List', h, R]]).evaluate();
    expect(unique.toString()).toBe('[0.9333333333333333,14/15]');
    expect(unique.count).toBe(2);
  });

  test.each([
    [['Element', h, ['List', R]], 'False'],
    [['NotElement', h, ['Set', R]], 'True'],
    [['Element', ['Tuple', h, 1], ['Set', ['Tuple', R, 1]]], 'False'],
    [['Element', h, ['SetMinus', 'RealNumbers', R]], 'True'],
    [['Element', R, ['SetMinus', 'RealNumbers', R]], 'False'],
    [['IndexOf', ['List', R, h], h], '2'],
    [['Count', ['List', R, h], h], '1'],
    [['Length', ['Set', h, R]], '2'],
    [['Length', ['Union', ['Set', h], ['Set', R]]], '2'],
    [['Intersection', ['Set', h], ['Set', R]], '"EmptySet"'],
    [['SubsetEqual', ['Set', h], ['Set', R]], 'False'],
    [['Equal', ['Set', h], ['Set', R]], 'False'],
    [['Same', h, R], 'False'],
    [['Same', ['List', h], ['List', R]], 'False'],
    // The decimal of the shortest digits of the double is a third number
    [['Element', h, ['Set', { num: '0.9333333333333333' }]], 'False'],
  ])('%#: the two numbers are two values', (x, expected) => {
    expect(value(x)).toBe(expected);
  });

  test('a double equal to the exact number is one value with it', () => {
    const half = ['Rational', 1, 2];
    expect(value(['Element', double(0.5), ['Set', half]])).toBe('True');
    expect(value(['Unique', ['List', double(0.5), half]])).toBe('[0.5]');
    expect(value(['Same', double(0.5), half])).toBe('True');
    // A JavaScript number is the decimal of its digits
    expect(value(['Element', 0.1, ['Set', ['Rational', 1, 10]]])).toBe('True');
    const third = ce.number([1, 3]);
    expect(value(['Element', third, ['Set', third.N()]])).toBe('True');
  });

  test('the elements of two equal sets in another order', () => {
    const set = (...xs: unknown[]) =>
      ce.function('Set', xs as Expression[], { form: 'structural' });
    const [a, b] = [set(h, R, ce.One), set(R, ce.One, double(14 / 15))];
    expect(isSameValue(a, b)).toBe(true);
    expect(isSameValue(a, set(R, ce.One, ce.number([28, 30])))).toBe(false);
    const f = (...xs: unknown[]) =>
      ce.box(['Function', ['Set', ...xs], 'x'] as any);
    expect(isSameValue(f(h, 'x', R), f(R, double(14 / 15), 'x'))).toBe(true);
  });

  test('two sums that hold the two numbers are not one value', () => {
    const [a, b] = [ce.box(['Add', 'x', h]), ce.box(['Add', 'x', R])];
    expect(a.isEqual(b)).not.toBe(true);
    expect(a.isEqual(ce.box(['Add', 'x', double(14 / 15)]))).toBe(true);
    expect(ce.box(['Set', b]).contains(a)).not.toBe(true);
    expect(value(['Length', ['Set', a, b]])).not.toBe('1');
    expect(
      value(['Length', ['Intersection', ['Set', a], ['Set', b]]])
    ).not.toBe('1');
  });

  test('an assumption about the double says nothing of the rational', () => {
    const ce = new ComputeEngine();
    const h = ce.number(new MachineNumericValue(14 / 15));
    ce.declare('q', 'real');
    ce.assume(ce.box(['NotEqual', 'q', h]));
    const without = (x: Expression) =>
      ce.box(['Element', 'q', ['SetMinus', 'RealNumbers', x]]).evaluate();
    expect(without(h).json).toBe('True');
    expect(without(ce.number([14, 15])).operator).toBe('Element');
  });

  test('two exact numbers with one nearest double are not paired', () => {
    const d = double(0.1);
    const r = ce.number([1, 10]);
    const q = ce.number([10n ** 16n + 1n, 10n ** 17n]);
    const pairs = (...xs: [Expression, Expression][]) =>
      ce.box(['Set', ...xs.map(([x, y]) => ce.box(['Tuple', x, y]))]);
    const [a, b] = [pairs([r, d], [q, r]), pairs([r, r], [q, d])];
    expect(a.isSame(b)).toBe(true);
    expect(isSameValue(a, b)).toBe(false);
    expect(isSameValue(a, pairs([q, r], [r, double(0.1)]))).toBe(true);
  });

  test('`isSame()` and a comparison within a tolerance match the two', () => {
    expect(h.isSame(R)).toBe(true);
    const [a, b] = [ce.box(['Set', h]), ce.box(['Set', R])];
    expect(a.is(b)).toBe(true);
    expect(isSameValue(a, b)).toBe(false);
    expect(isSameValue(a, b, true)).toBe(true);
  });

  test('at machine precision, the two are one value', () => {
    const engine = new ComputeEngine();
    engine.precision = 'machine';
    const x = double(14 / 15, engine);
    const r = engine.number([14, 15]);
    expect(engine.box(['Element', x, ['Set', r]]).evaluate().json).toBe('True');
    expect(engine.box(['Unique', ['List', x, r]]).evaluate().count).toBe(1);
  });

  test('two copies of a list with 2^40 paths to its leaf', () => {
    const tower = (leaf: Expression): Expression => {
      let t = ce.function('List', [leaf]);
      for (let i = 0; i < 40; i++) t = ce.function('List', [t, t]);
      return t;
    };
    const [a, b, c] = [tower(h), tower(double(14 / 15)), tower(R)];
    const results: unknown[] = [];
    const reads = opsReads(() => {
      results.push(isSameValue(a, b), isSameValue(a, c), a.isEqual(b));
    });
    expect(results).toEqual([true, false, true]);
    // A walk of each path reads about 2^40 operand lists, and a walk of each
    // pair of nodes some tens of thousands
    expect(reads).toBeLessThan(1_000_000);
  });
});

describe('two sets of equal numbers with different trees (CE-4075)', () => {
  const at16 = new ComputeEngine();
  at16.precision = 16;
  const double = (x: number) => at16.number(new MachineNumericValue(x));
  const set = (...xs: unknown[]) => at16.box(['Set', ...xs] as any);
  const seventh = at16.number([1, 7]);
  const n = seventh.N();
  // A fraction that differs from 1/7 only after 30 digits
  const near = at16.number([10n ** 30n + 7n, 7n * 10n ** 30n]);
  const [d, e] = [double(0.1), double(0.10000000000000002)];

  test('the witness as written', () => {
    const ce = new ComputeEngine();
    ce.precision = 16;
    const x = ce.number([1, 7]);
    const n = x.N(); // 0.1428571428571429
    expect(x.isEqual(n)).toBe(true);
    expect(ce.box(['List', x]).isEqual(ce.box(['List', n]))).toBe(true);
    expect(ce.box(['Set', x]).isEqual(ce.box(['Set', n]))).toBe(true);
    expect(ce.box(['Equal', ['Set', x], ['Set', n]]).evaluate().json).toBe(
      'True'
    );
  });

  test.each([
    ['two machine numbers', set(d), set(e), true],
    ['two elements equal to one', set(d, e), set(d), true],
    ['another order', set(seventh, 2, "'a'"), set("'a'", n, 2), true],
    ['with an unknown', set('u', seventh), set('u', n), true],
    [
      'complex numbers',
      set(['Complex', 0.1, d]),
      set(['Complex', 0.1, e]),
      true,
    ],
    ['another number', set(seventh, 2), set(n, 3), false],
    ['two exact numbers', set(seventh), set(near), false],
    ['NaN and a number', set(NaN, d), set(e), false],
    ['two infinities', set(Infinity, d), set(-Infinity, d), false],
    // The value of `u` can be equal to both numbers
    ['one unknown, two equal numbers', set('u'), set(d, e), undefined],
    ['one unknown, two numbers', set('u'), set(d, n), false],
  ])('%s', (_, a, b, expected) => {
    expect(a.isEqual(b)).toBe(expected);
    expect(b.isEqual(a)).toBe(expected);
  });

  test('a progression is compared by its notation', () => {
    const progression = set(1.5, 2.5, 'ContinuationPlaceholder', 5.5);
    expect(progression.isEqual(set(1.5, 2.5, 3.5, 4.5, 5.5))).toBe(false);
  });

  test('numbers of two engines with different precisions', () => {
    const at30 = new ComputeEngine();
    at30.precision = 30;
    // 1/2 + 10^-20, which is 0.5 at 16 digits
    const r = at16.number([10n ** 20n + 2n, 2n * 10n ** 20n]);
    const xs = [r, r.N(), seventh, n, double(0.5)];
    const ys = [
      at30.number(new MachineNumericValue(0.5)),
      at30.number(new MachineNumericValue(1 / 7)),
      at30.box({ num: '0.1428571428571429' }),
    ];
    for (const x of xs)
      for (const y of ys) {
        const [a, b] = [set(x), at30.box(['Set', y])];
        const expected = x.isEqual(y);
        expect([`${x} ${y}`, a.isEqual(b)]).toEqual([`${x} ${y}`, expected]);
        expect([`${y} ${x}`, b.isEqual(a)]).toEqual([`${y} ${x}`, expected]);
      }
    expect(set(r).isEqual(at30.box(['Set', ys[0]]))).toBe(false);

    // `u` can be a double that is equal to both numbers at 16 digits
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    const two = machine.box([
      'Set',
      machine.number(new MachineNumericValue(0.1)),
      machine.number(new MachineNumericValue(0.10000000000000002)),
    ]);
    expect(two.isEqual(set('u'))).toBeUndefined();
    expect(set('u').isEqual(two)).toBeUndefined();
  });

  test('the sets agree with the numbers they hold, at each precision', () => {
    for (const precision of ['machine', 16, 17, 21, 30] as const) {
      const engine = new ComputeEngine();
      engine.precision = precision;
      const xs: Expression[] = [];
      for (const [p, q] of [
        [1, 7],
        [2, 3],
        [1, 10],
      ]) {
        const r = engine.number([p, q]);
        xs.push(r, r.N());
        for (const x of [p / q, p / q + 2 ** -54, p / q - 2 ** -53])
          xs.push(
            engine.number(new MachineNumericValue(x)),
            engine.box({ num: String(x) })
          );
      }
      for (const x of xs)
        for (const y of xs)
          expect([
            precision,
            `${x} ${y}`,
            engine.box(['Set', x]).isEqual(engine.box(['Set', y])),
          ]).toEqual([precision, `${x} ${y}`, x.isEqual(y)]);
    }
  });
});

describe('the membership in a large literal set', () => {
  // More elements than the size from which the index is used (32).
  const lists: Expression[] = Array.from({ length: 20 }, (_, i) =>
    ce.box(['List', i, i + 1])
  );
  const strings: Expression[] = Array.from({ length: 20 }, (_, i) =>
    ce.string(`s${i}`)
  );
  const numbers: Expression[] = Array.from({ length: 20 }, (_, i) =>
    ce.number(100 + i)
  );
  const large = (xs: Expression[]) => ce.function('Set', xs);

  test('a list target', () => {
    const s = large([...lists, ...strings, ...numbers, ce.symbol('Pi')]);
    expect(s.contains(ce.box(['List', 3, 4]))).toBe(true);
    expect(s.contains(ce.box(['List', 3, 5]))).toBe(false);
    expect(s.contains(ce.box(['List', 3]))).toBe(false);
    expect(s.contains(ce.box(['List', 0.5, 1.5]))).toBe(false);
    expect(
      large([...lists, ce.box(['List', ['Rational', 1, 2], 1])]).contains(
        ce.box(['List', 0.5, 1])
      )
    ).toBe(true);
    expect(s.contains(ce.box(['List', 'x', 4]))).toBeUndefined();
    expect(
      large([...lists, ce.symbol('x')]).contains(ce.box(['List', 3, 5]))
    ).toBeUndefined();
  });

  test('a number or a string target', () => {
    const s = large([...lists, ...strings, ...numbers]);
    expect(s.contains(ce.number(105))).toBe(true);
    expect(s.contains(ce.number(5))).toBe(false);
    expect(s.contains(ce.symbol('Pi'))).toBe(false);
    expect(s.contains(ce.string('s3'))).toBe(true);
    expect(s.contains(ce.string('t'))).toBe(false);
    expect(s.contains(ce.symbol('True'))).toBe(false);
    expect(
      large([...numbers, ...strings, ce.symbol('x')]).contains(ce.number(5))
    ).toBeUndefined();
  });

  test('a tuple target', () => {
    const tuples: Expression[] = Array.from({ length: 20 }, (_, i) =>
      ce.box(['Tuple', i, i + 1])
    );
    const s = large([...tuples, ...lists, ...numbers]);
    expect(s.contains(ce.box(['Tuple', 3, 4]))).toBe(true);
    expect(s.contains(ce.box(['Tuple', 4, 3]))).toBe(false);
    expect(s.contains(ce.box(['Tuple', 3]))).toBe(false);
    expect(s.contains(ce.box(['Tuple', 0.5, 1.5]))).toBe(false);
    // A list is not a tuple, and a number is not a tuple
    expect(s.contains(ce.box(['List', 30, 31]))).toBe(false);
    expect(s.contains(ce.number(5))).toBe(false);
    expect(s.contains(ce.box(['Tuple', 'x', 4]))).toBeUndefined();
    expect(s.contains(ce.box(['Tuple', 'x', 40]))).toBe(false);
    expect(
      large([...tuples, ce.symbol('x')]).contains(ce.box(['Tuple', 3, 5]))
    ).toBeUndefined();
  });
});
