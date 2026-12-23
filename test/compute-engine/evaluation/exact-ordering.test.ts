import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { exactOrder } from '../../../src/compute-engine/boxed-expression/compare';
import { MachineNumericValue } from '../../../src/compute-engine/numeric-value/machine-numeric-value';
import { BigDecimal } from '../../../src/big-decimal';
import type { Expression } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

// The operators that order values (`Max`, `Min`, `Supremum`, `Infimum`,
// `Clamp`, `ElementMax`, `ElementMin`, `Sort`, `MaxBy`, `MinBy`, `ArgMax`,
// `ArgMin`, `Median`, `Quartiles`, `Mode`) order two DIFFERENT numbers
// exactly, with no tolerance. Before, they compared with the engine tolerance
// (1e-10): `1e-12` and `2e-12` were a tie, and a tie kept the first operand,
// so `Max(1e-12, 2e-12)` answered `1e-12`. The compiled `Math.max` was
// already exact, so the interpreter and the compiled code disagreed.
//
// Equality (`isEqual`, `Equal`) has no tolerance either (CE-1603): the
// controls below.
//
// The expected values are hand calculations: 2e-12 > 1e-12, and
// 1/3 = 0.333333333333… > 0.33333333333.

const ce = new ComputeEngine();

const evalBox = (x: any) => ce.box(x).evaluate().toString();
const evalParse = (s: string) => ce.parse(s).evaluate().toString();

describe('EXACT ORDERING OF CLOSE MACHINE NUMBERS', () => {
  test('Max and Min, box route', () => {
    expect(evalBox(['Max', 1e-12, 2e-12])).toBe('2e-12');
    expect(evalBox(['Max', 2e-12, 1e-12])).toBe('2e-12');
    expect(evalBox(['Min', 2e-12, 1e-12])).toBe('1e-12');
    expect(evalBox(['Min', 1e-12, 2e-12])).toBe('1e-12');
    expect(evalBox(['Max', 1, 1.00000000001])).toBe('1.00000000001');
    expect(evalBox(['Min', 1.00000000001, 1])).toBe('1');
  });

  test('Max and Min, parse route', () => {
    expect(evalParse('\\max(0.000000000001, 0.000000000002)')).toBe('2e-12');
    expect(evalParse('\\min(0.000000000002, 0.000000000001)')).toBe('1e-12');
  });

  test('Max and Min of a list of machine numbers', () => {
    // A list of machine numbers takes a scan over its doubles.
    expect(evalBox(['Max', ['List', 1e-12, 2e-12]])).toBe('2e-12');
    expect(evalBox(['Min', ['List', 2e-12, 1e-12]])).toBe('1e-12');
    expect(evalParse('\\max([0.000000000001, 0.000000000002])')).toBe('2e-12');
  });

  test('An exact value against a close float', () => {
    // 1/3 is larger than 0.33333333333, in either operand order.
    expect(evalBox(['Max', ['Rational', 1, 3], 0.33333333333])).toBe('1/3');
    expect(evalBox(['Max', 0.33333333333, ['Rational', 1, 3]])).toBe('1/3');
    expect(evalParse('\\max(0.33333333333, \\frac13)')).toBe('1/3');
  });

  test('Two equal values are a tie that keeps the first operand', () => {
    expect(evalBox(['Max', 1, 1.0])).toBe('1');
  });

  test('Supremum and Infimum', () => {
    expect(evalBox(['Supremum', 1e-12, 2e-12])).toBe('2e-12');
    expect(evalBox(['Infimum', 2e-12, 1e-12])).toBe('1e-12');
  });

  test('ElementMax, ElementMin and Clamp', () => {
    expect(evalBox(['ElementMax', 1e-12, 2e-12])).toBe('2e-12');
    expect(evalBox(['ElementMin', 2e-12, 1e-12])).toBe('1e-12');
    expect(evalBox(['Clamp', 1e-12, 2e-12, 3e-12])).toBe('2e-12');
    expect(evalBox(['Clamp', 5e-12, 2e-12, 3e-12])).toBe('3e-12');
    expect(
      evalParse(
        '\\operatorname{Clamp}(0.000000000005, 0.000000000002, 0.000000000003)'
      )
    ).toBe('3e-12');
  });

  test('Sort', () => {
    expect(evalBox(['Sort', ['List', 2e-12, 1e-12, 3e-12]])).toBe(
      '[1e-12,2e-12,3e-12]'
    );
    expect(
      evalParse(
        '\\operatorname{Sort}([0.000000000002, 0.000000000001, 0.000000000003])'
      )
    ).toBe('[1e-12,2e-12,3e-12]');
    // π = 3.14159265358979…, between the two floats.
    expect(
      evalParse('\\operatorname{Sort}([\\pi, 3.14159265359, 3.14159265358])')
    ).toBe('[3.14159265358,pi,3.14159265359]');
  });

  test('Sort by a key', () => {
    expect(
      evalParse(
        '\\operatorname{Sort}([2, 1, 3], x \\mapsto x \\times 10^{-12})'
      )
    ).toBe('[1,2,3]');
  });

  test('ArgMax, ArgMin, MaxBy and MinBy', () => {
    expect(evalBox(['ArgMax', ['List', 1e-12, 2e-12]])).toBe('2');
    expect(evalBox(['ArgMin', ['List', 2e-12, 1e-12]])).toBe('2');
    expect(
      evalParse(
        '\\operatorname{MaxBy}([0.000000000001, 0.000000000002], x \\mapsto x)'
      )
    ).toBe('2e-12');
    expect(
      evalParse(
        '\\operatorname{MinBy}([0.000000000002, 0.000000000001], x \\mapsto x)'
      )
    ).toBe('1e-12');
  });

  test('Median, Quartiles and Mode', () => {
    expect(evalBox(['Median', ['List', 3e-12, 1e-12, 2e-12]])).toBe('2e-12');
    expect(
      evalBox(['Quartiles', ['List', 3e-12, 1e-12, 2e-12, 4e-12, 5e-12]])
    ).toBe('(1.5e-12, 3e-12, 4.5e-12)');
    expect(evalBox(['Mode', ['List', 1e-12, 2e-12, 2e-12]])).toBe('2e-12');
  });

  test('The interpreter agrees with the compiled Math.max and Math.min', () => {
    const args = { x: 1e-12, y: 2e-12 };
    for (const [src, expected] of [
      ['\\max(x, y)', 2e-12],
      ['\\min(y, x)', 1e-12],
    ] as const) {
      const compiled = compile(ce.parse(src));
      expect(compiled?.run?.(args)).toBe(expected);
      expect(
        ce
          .parse(src)
          .subs({ x: ce.number(args.x), y: ce.number(args.y) })
          .evaluate().re
      ).toBe(expected);
    }
  });
});

describe('A TIE IS EXACT TOO', () => {
  // Two elements tie only when they are identical (`isSame`). A pair that
  // cannot be ordered and is not identical makes `Sort`, `MaxBy`, `MinBy`,
  // `ArgMax` and `ArgMin` undetermined, so the application stays
  // unevaluated. Before, such a pair tied when it was equal within the
  // engine tolerance. The two complex values below differ by 10^-12.
  const close = [
    'List',
    ['Complex', 1, 1],
    ['Add', ['Complex', 1, 1], ['Power', 10, -12]],
  ];

  test('Identical elements tie', () => {
    expect(evalBox(['Sort', ['List', 'Pi', 'Pi']])).toBe('[pi,pi]');
    expect(evalBox(['Sort', ['List', 'x', 'x']])).toBe('[x,x]');
    expect(evalParse('\\operatorname{Sort}([\\pi, \\pi])')).toBe('[pi,pi]');
    expect(evalBox(['ArgMax', ['List', 'Pi', 'Pi']])).toBe('1');
  });

  test('Equal keys keep the first element', () => {
    const abs = ['Function', ['Abs', 't'], 't'];
    expect(evalBox(['MaxBy', ['List', 1, -1, 2, -2], abs])).toBe('2');
    expect(evalBox(['ArgMax', ['List', 1, -1, 2, -2], abs])).toBe('3');
    expect(evalBox(['MinBy', ['List', 1, -1, 2, -2], abs])).toBe('1');
    expect(evalBox(['ArgMin', ['List', 1, -1, 2, -2], abs])).toBe('1');
    expect(evalBox(['Sort', ['List', 2, -1, 1, -2], abs])).toBe('[-1,1,2,-2]');
  });

  test('Two different values within the tolerance do not tie', () => {
    expect(ce.box(['Sort', close]).evaluate().operator).toBe('Sort');
    expect(
      ce.box(['MaxBy', close, ['Function', 't', 't']]).evaluate().operator
    ).toBe('MaxBy');
    expect(
      ce.box(['Sort', close, ['Function', 't', 't']]).evaluate().operator
    ).toBe('Sort');
  });
});

describe('SIGNED ZERO', () => {
  test('Max and Min of 0 and -0 agree with the compiled Math.max and Math.min', () => {
    // Math.max(-0, 0) is 0 and Math.min(0, -0) is -0.
    const max = compile(ce.parse('\\max(x, y)'))!;
    for (const [x, y] of [
      [-0, 0],
      [0, -0],
    ]) {
      const compiled = max.run!({ x, y }) as number;
      expect(Object.is(compiled, 0)).toBe(true);
      expect(Object.is(ce.box(['Max', x, y]).evaluate().re, compiled)).toBe(
        true
      );
      expect(
        Object.is(ce.function('Max', [ce.list([x, y])]).evaluate().re, compiled)
      ).toBe(true);
    }
  });
});

describe('EQUALITY OF TWO FLOATS IS EXACT', () => {
  test('isEqual and Equal', () => {
    expect(ce.box(1e-12).isEqual(ce.box(2e-12))).toBe(false);
    expect(ce.box(['Equal', 1e-12, 2e-12]).evaluate().symbol).toBe('False');
    expect(ce.box(['Less', 1e-12, 2e-12]).evaluate().symbol).toBe('True');
    expect(ce.box(2e-12).isEqual(ce.box(2e-12))).toBe(true);
  });
});

// Complex numbers have no order. Two complex values whose difference is real
// (`1 + i` and `(1 + i) + 10^-12`) must not be ordered by that difference.
describe('COMPLEX VALUES ARE NOT ORDERED', () => {
  test('ArgMax, Max and Sort stay unevaluated', () => {
    const pair = ['List', ['Complex', 1, 1], ['Add', ['Complex', 1, 1], 1e-12]];
    expect(ce.box(['ArgMax', pair] as any).evaluate().operator).toBe('ArgMax');
    expect(ce.box(['Max', 1, ['Complex', 1, 1]]).evaluate().operator).toBe(
      'Max'
    );
    expect(ce.box(['Sort', pair] as any).evaluate().operator).toBe('Sort');
  });

  test('real constants are still ordered', () => {
    expect(
      ce
        .box(['Sort', ['List', 3, 'Pi', 1]])
        .evaluate()
        .toString()
    ).toBe('[1,3,pi]');
  });
});

// A double beside an exact number and beside a decimal is read by its binary
// value. The double nearest to 14/15 is 0.93333333333333334813…, which is above
// 14/15, and its shortest digits are the decimal 0.9333333333333333, which is
// below. The three numbers are written with the same digits, so the tests
// compare the elements, not their text.
describe('A DOUBLE, A RATIONAL AND A DECIMAL HAVE ONE ORDER (CE-4015)', () => {
  /** The double, the rational and the decimal. */
  const numbers = (ce: ComputeEngine, p: number, q: number) => {
    const h = ce.number(new MachineNumericValue(p / q));
    const R = ce.box(['Rational', p, q]);
    const L = ce.number(new BigDecimal(String(p / q)));
    return { h, R, L };
  };
  const permutations = <T>([a, b, c]: [T, T, T]): T[][] => [
    [a, b, c],
    [a, c, b],
    [b, a, c],
    [b, c, a],
    [c, a, b],
    [c, b, a],
  ];

  test('the witness: Sort does not depend on the order of the input', () => {
    const ce = new ComputeEngine();
    const h = ce.number(new MachineNumericValue(14 / 15));
    const R = ce.box(['Rational', 14, 15]);
    const L = ce.box({ num: '0.9333333333333333' });
    expect([L.isLess(R), R.isLess(h), L.isLess(h)]).toEqual([true, true, true]);
    for (const xs of [
      [h, R, L],
      [R, L, h],
    ]) {
      const sorted = ce.box(['Sort', ['List', ...xs]]).evaluate();
      expect(sorted.ops!.map((x) => [L, R, h].indexOf(x))).toEqual([0, 1, 2]);
    }
  });

  // The numbers are made before the precision is set: at machine precision,
  // `ce.number()` makes a double of a decimal.
  test.each(['machine', 16, 17, 21, 50] as const)(
    'Sort, Max, Min and Ordering, at precision %s',
    (precision) => {
      const ce = new ComputeEngine();
      // No decimal here is equal to its rational, as 0.1 is to 1/10
      for (const [p, q] of [
        [14, 15],
        [-14, 15],
        [2, 3],
        [1, 7],
        [1, 3],
      ]) {
        ce.precision = 21;
        const { h, R, L } = numbers(ce, p, q);
        ce.precision = precision;
        const sorted = [h, R, L].sort((x, y) => exactOrder(x, y)!);
        for (const xs of permutations([h, R, L])) {
          const list = ce.function('List', xs);
          const result = ce.function('Sort', [list]).evaluate();
          expect(result.ops!.map((x) => sorted.indexOf(x))).toEqual([0, 1, 2]);
          expect(ce.function('Min', xs).evaluate()).toBe(sorted[0]);
          expect(ce.function('Max', xs).evaluate()).toBe(sorted[2]);
          expect(ce.function('Ordering', [list]).evaluate().toString()).toBe(
            `[${sorted.map((x) => xs.indexOf(x) + 1).join(',')}]`
          );
        }
      }
    }
  );

  test('the order is the one of the exact values', () => {
    const ce = new ComputeEngine();
    // The doubles nearest to 1/10 and to 14/15 are above, the one nearest to
    // 1/3 is below. The shortest digits of all three are at most the number.
    for (const [p, q, order] of [
      [1, 10, [1, 1, 0]],
      [14, 15, [1, 1, 1]],
      [1, 3, [-1, 1, 1]],
    ] as const) {
      const { h, R, L } = numbers(ce, p, q);
      expect([exactOrder(h, R), exactOrder(h, L), exactOrder(R, L)]).toEqual(
        order
      );
      expect(exactOrder(L, h)).toBe(-order[1]);
    }
    // A double whose shortest digits are its value is equal to the decimal
    expect(
      exactOrder(
        ce.number(new MachineNumericValue(0.5)),
        ce.number(new BigDecimal('0.5'))
      )
    ).toBe(0);
    // A decimal outside the range of the doubles
    const tiny = ce.number(new BigDecimal('1e-400'));
    expect(exactOrder(tiny, ce.number(new MachineNumericValue(5e-324)))).toBe(
      -1
    );
    const huge = ce.number(new BigDecimal('1e400'));
    expect(exactOrder(huge, ce.number(new MachineNumericValue(1e308)))).toBe(1);
  });

  test('an operand that is a double or a decimal only through its value', () => {
    const ce = new ComputeEngine();
    const { h, R, L } = numbers(ce, 14, 15);
    ce.assign('h', h);
    ce.assign('l', L);
    for (const x of [h, ce.symbol('h')])
      for (const y of [L, ce.symbol('l')])
        expect([exactOrder(x, y), exactOrder(y, x)]).toEqual([1, -1]);
    ce.precision = 'machine';
    ce.assign('h', h);
    ce.assign('l', L);
    ce.assign('r', R);
    for (const x of [h, ce.symbol('h')])
      for (const y of [L, ce.symbol('l'), R, ce.symbol('r')])
        expect([exactOrder(x, y), exactOrder(y, x)]).toEqual([1, -1]);
  });

  test('the computed double of an exact constant is a rounding', () => {
    // Math.PI is 3.14159265358979311…, below the decimal, which is below π
    const ce = new ComputeEngine();
    const decimal = ce.number(new BigDecimal('3.1415926535897932'));
    for (const precision of [21, 'machine'] as const) {
      ce.precision = precision;
      expect(exactOrder(ce.Pi, decimal)).toBe(1);
      expect(exactOrder(decimal, ce.Pi)).toBe(-1);
    }
  });

  test('a JavaScript number and a bound of a type are read by their digits', () => {
    for (const precision of ['machine', 21] as const) {
      const ce = new ComputeEngine();
      ce.precision = precision;
      ce.declare('x', 'real<0.1..>');
      expect(ce.symbol('x').isGreaterEqual(0.1)).toBe(true);
      expect(ce.symbol('x').isGreaterEqual(ce.number(0.1))).toBe(true);
    }
  });

  test('a double that a type range accepts is not outside the range', () => {
    // The double 0.1 is above 1/10, and the double 0.3 is below 3/10
    for (const [type, d] of [
      ['real<..0.1>', 0.1],
      ['real<0.3..>', 0.3],
    ] as const) {
      const ce = new ComputeEngine();
      const h = ce.number(new MachineNumericValue(d));
      ce.declare('u', type);
      expect(ce.symbol('u').isLess(h)).not.toBe(true);
      expect(ce.symbol('u').isGreater(h)).not.toBe(true);
      ce.assign('u', h);
      expect(ce.symbol('u').isEqual(h)).toBe(true);
    }
  });

  test('the smaller endpoint of an enclosure is first', () => {
    const ce = new ComputeEngine();
    const { h, L } = numbers(ce, 14, 15);
    for (const precision of [21, 16, 'machine'] as const) {
      ce.precision = precision;
      for (const xs of [
        [L, h],
        [h, L],
      ]) {
        const e = ce.function('Enclosure', xs).evaluate();
        expect(exactOrder(e.ops![0], L)).toBe(0);
        expect(exactOrder(e.ops![1], h)).toBe(0);
      }
    }
  });
});

// Above machine precision, a double is read by its binary value, also when
// the order comes from the difference of two expressions with an unknown: the
// arithmetic of a double and another number rounds the other number.
describe('A DOUBLE BESIDE AN UNKNOWN (CE-4131)', () => {
  const RELATIONS = ['Less', 'LessEqual', 'GreaterEqual', 'Greater'];
  const GREATER = ['False', 'False', 'True', 'True'];
  const LESS = ['True', 'True', 'False', 'False'];
  const relations = (
    ce: ComputeEngine,
    a: MathJsonExpression | Expression,
    b: MathJsonExpression | Expression
  ) => RELATIONS.map((op) => ce.function(op, [a, b]).evaluate().toString());

  test('the witness as written', () => {
    const ce = new ComputeEngine(); // 21 digits
    const h = ce.number(new MachineNumericValue(14 / 15)); // 0.93333333333333334813…
    const R = ce.box(['Rational', 14, 15]);
    expect(ce.box(['Greater', h, R]).evaluate().json).toBe('True');
    const [a, b] = [ce.box(['Add', 'x', h]), ce.box(['Add', 'x', R])];
    expect(ce.box(['LessEqual', a, b]).evaluate().json).toBe('False');
    expect(ce.box(['Greater', a, b]).evaluate().json).toBe('True');
    expect(a.sub(b).isSame(0)).toBe(true);
    expect(h.sub(R).isSame(0)).toBe(true);
  });

  test.each([21, 60])('the order of the constants, at %d digits', (digits) => {
    const ce = new ComputeEngine();
    ce.precision = digits;
    const double = (x: number) => ce.number(new MachineNumericValue(x));
    const h = double(14 / 15);
    const R: MathJsonExpression = ['Rational', 14, 15];
    const pairs: [any, any][] = [
      [
        ['Multiply', 2, ['Add', 'x', h]],
        ['Add', ['Multiply', 2, 'x'], ['Rational', 28, 15]],
      ],
      [
        ['Add', 'x', 'Pi', h],
        ['Add', 'x', 'Pi', R],
      ],
      [
        ['Add', 'x', h],
        ['Add', 'x', { num: '0.93333333333333334333' }],
      ],
      [
        ['Add', 'x', double(Math.SQRT2)],
        ['Add', 'x', ['Sqrt', 2]],
      ],
      [
        ['Add', 'x', 'Pi'],
        ['Add', 'x', double(Math.PI)],
      ],
    ];
    for (const [x, y] of pairs) {
      const [a, b] = [ce.box(x), ce.box(y)];
      expect(relations(ce, a, b)).toEqual(GREATER);
      expect(relations(ce, b, a)).toEqual(LESS);
      expect([exactOrder(a, b), exactOrder(b, a)]).toEqual([1, -1]);
    }
  });

  test('a symbol that holds the double', () => {
    const ce = new ComputeEngine();
    ce.assign('s', ce.number(new MachineNumericValue(14 / 15)));
    ce.assign('r', ce.box(['Rational', 14, 15]));
    const [a, b] = [ce.box(['Add', 'x', 's']), ce.box(['Add', 'x', 'r'])];
    expect([a.isGreater(b), a.isLessEqual(b)]).toEqual([true, false]);
    expect([exactOrder(a, b), exactOrder(b, a)]).toEqual([1, -1]);
  });

  test('a double with the value of the other number is a tie', () => {
    const ce = new ComputeEngine();
    const a = ce.box(['Add', 'x', ce.number(new MachineNumericValue(0.5))]);
    const b = ce.box(['Add', 'x', ['Rational', 1, 2]]);
    expect(relations(ce, a, b)).toEqual(['False', 'True', 'True', 'False']);
    expect(a.isEqual(b)).toBe(true);
  });

  test('the parts of a complex machine number', () => {
    const ce = new ComputeEngine();
    const h = 14 / 15;
    const add = (z: any) => ce.box(['Add', 'x', z]);
    const complex = (re: number, im: number) =>
      add(ce.number(new MachineNumericValue({ re, im })));
    const R: MathJsonExpression = ['Rational', 14, 15];
    expect(complex(h, 2).isLessEqual(add(['Complex', R, 2]))).toBe(false);
    // The difference is not real
    expect(complex(1, h).isLessEqual(add(['Complex', 1, R]))).toBeUndefined();
  });

  test('terms that hold two different numbers do not cancel', () => {
    const ce = new ComputeEngine();
    const h = ce.number(new MachineNumericValue(14 / 15));
    const R = ce.box(['Rational', 14, 15]);
    for (const f of [
      (c: Expression) => ce.box(['Sin', ['Add', 'x', c]]),
      (c: Expression) => ce.box(['Add', ['Multiply', c, 'x'], 1]),
    ]) {
      expect(f(h).isLessEqual(f(R))).toBeUndefined();
      expect(f(h).isGreaterEqual(f(R))).toBeUndefined();
    }
  });

  // The sum of the two doubles, rounded to 21 digits, is on the other side of
  // the fraction. The exact order was computed with bigint rationals.
  test('the sum of two doubles is not rounded', () => {
    const ce = new ComputeEngine();
    const double = (x: number) => ce.number(new MachineNumericValue(x));
    const a = ce.box(['Add', 'x', double(94 / 610), double(1003.5)]);
    const b = ce.box([
      'Add',
      'x',
      ['Rational', 94, 610],
      ['Rational', 2007, 2],
    ]);
    expect([exactOrder(a, b), exactOrder(b, a)]).toEqual([-1, 1]);
  });

  test('a term with a machine coefficient cancels', () => {
    const ce = new ComputeEngine();
    const c = ce.number(new MachineNumericValue(0.7));
    const greater = (a: any, b: any) =>
      ce.box(['Greater', a, b]).evaluate().operator;
    const cx: any = ['Multiply', c, 'x'];
    expect(
      ce
        .box([
          'Greater',
          ['Multiply', 2, ['Add', cx, 1]],
          ['Multiply', 2, c, 'x'],
        ])
        .evaluate().json
    ).toBe('True');
    // The evaluation of the first operand rounds `√0.7` to a double, so the
    // two coefficients of `√x` differ.
    expect(greater(['Add', ['Sqrt', cx], 1], ['Sqrt', cx])).toBe('Less');
  });

  test('structural operands', () => {
    const ce = new ComputeEngine();
    const h = ce.number(new MachineNumericValue(14 / 15));
    const add = (c: any) => ce.box(['Add', 'x', c], { form: 'structural' });
    expect(add(1).isLess(add(2))).toBe(true);
    expect(add(h).isGreater(add(['Rational', 14, 15]))).toBe(true);
  });

  // The number of paths to `x` is 2^60: a walk of each path does not end.
  test('an expression that holds one node at many places', () => {
    const ce = new ComputeEngine();
    let t = ce.symbol('x');
    for (let i = 0; i < 60; i++)
      t = ce.function('Multiply', [
        ce.function('Sin', [t]),
        ce.function('Cos', [t]),
      ]);
    const h = ce.number(new MachineNumericValue(14 / 15));
    const a = ce.function('Add', [t, h]);
    const b = ce.function('Add', [t, ce.box(['Rational', 14, 15])]);
    expect([a.isGreater(b), b.isGreater(a)]).toEqual([true, false]);
  });

  test('at machine precision, the double is equal to the fraction', () => {
    const ce = new ComputeEngine();
    ce.precision = 15;
    const h = ce.number(new MachineNumericValue(14 / 15));
    const a = ce.box(['Add', 'x', h]);
    const b = ce.box(['Add', 'x', ['Rational', 14, 15]]);
    expect(relations(ce, a, b)).toEqual(['False', 'True', 'True', 'False']);
  });
});
