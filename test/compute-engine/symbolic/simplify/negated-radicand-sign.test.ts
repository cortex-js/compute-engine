import { ComputeEngine } from '../../../../src/compute-engine';
import type { MathJsonExpression as Expression } from '../../../../src/math-json/types';

// `root(-a, n) -> -root(a, n)` must only fire when it removes a sign. On a
// radicand such as `sin(4)`, negative but written with no sign, it added one,
// arithmetic pulled it back out, and simplification never ended.

const ce = new ComputeEngine();

const NEG_HALF_PLUS_I: Expression = [
  'Add',
  ['Rational', -1, 2],
  ['Multiply', ['Divide', ['Sqrt', 3], 2], 'ImaginaryUnit'],
];

const COEFFICIENTS: Expression[] = [
  ['Add', 1, ['Sqrt', 3]],
  ['Subtract', -1, ['Sqrt', 3]],
  NEG_HALF_PLUS_I,
];

/** `undefined` if `input.simplify()` keeps the value, else what went wrong */
function defect(input: Expression): string | undefined {
  const expr = ce.expr(input);
  const label = JSON.stringify(input);
  let result: ReturnType<typeof expr.simplify>;
  try {
    result = expr.simplify();
  } catch (e) {
    return `${label}: ${(e as Error).message}`;
  }
  const a = expr.N();
  const b = result.N();
  if (Math.hypot(a.re - b.re, a.im - b.im) <= 1e-10) return undefined;
  return `${label}: ${a.toString()} became ${b.toString()}`;
}

/** Is there a `Root` of a negative radicand anywhere in the expression? */
function hasNegativeRadicand(e: any): boolean {
  if (e.operator === 'Root' && e.op1.N().re < 0) return true;
  return e.ops?.some(hasNegativeRadicand) ?? false;
}

describe('SIGN EXTRACTION FROM AN ODD ROOT', () => {
  test('the reported input simplifies and keeps its value', () => {
    expect(
      defect([
        'Multiply',
        NEG_HALF_PLUS_I,
        [
          'Negate',
          [
            'Power',
            ['Negate', ['Sin', ['Divide', ['Multiply', 10, 'Pi'], 9]]],
            ['Rational', 1, 3],
          ],
        ],
      ])
    ).toBeUndefined();
  });

  const RADICANDS: Expression[] = [
    ['Sin', 4],
    ['Cos', 2],
    ['Sin', ['Divide', ['Multiply', 10, 'Pi'], 9]],
    ['Tan', 2],
    ['Multiply', 2, ['Sin', 4]],
    ['Divide', ['Sin', 4], 2],
    ['Multiply', ['Sin', 4], ['Cos', 1]],
    ['Divide', 1, ['Sin', 4]],
    ['Csc', 4],
    ['Divide', ['Sin', 4], ['Cos', 1]],
    ['Divide', -1, ['Sin', 4]],
    ['Add', ['Sin', 4], ['Cos', 2]],
    ['Add', ['Sin', 4], ['Cos', 2], ['Negate', ['Sin', 1]]],
  ];

  test.each(RADICANDS.map((r) => [JSON.stringify(r), r]))(
    'a coefficient times an odd root of %s keeps its value',
    (_, r) => {
      const failures: string[] = [];
      for (const c of COEFFICIENTS)
        for (const x of [r as Expression, ['Negate', r] as Expression])
          for (const n of [3, 5, 7]) {
            const failure = defect(['Multiply', c, ['Root', x, n]]);
            if (failure) failures.push(failure);
          }
      expect(failures).toEqual([]);
    }
  );

  const NEGATIVE: Expression[] = [-2, ['Negate', 'Pi'], ['Negate', ['Sin', 1]]];

  test.each(NEGATIVE.map((x) => [JSON.stringify(x), x]))(
    'the sign of %s is extracted',
    (_, x) => {
      const input: Expression = ['Root', x as Expression, 3];
      expect(defect(input)).toBeUndefined();
      expect(hasNegativeRadicand(ce.expr(input).simplify())).toBe(false);
    }
  );

  test.each(NEGATIVE.slice(1).map((x) => [JSON.stringify(x), x]))(
    'the sign of %s is extracted next to a sum coefficient',
    (_, x) => {
      const input: Expression = [
        'Multiply',
        COEFFICIENTS[0],
        ['Root', x as Expression, 3],
      ];
      expect(defect(input)).toBeUndefined();
      expect(hasNegativeRadicand(ce.expr(input).simplify())).toBe(false);
    }
  );

  test('a sum coefficient times root(-2, 3) keeps its value', () => {
    expect(
      defect(['Multiply', COEFFICIENTS[0], ['Root', -2, 3]])
    ).toBeUndefined();
  });

  test.each(RADICANDS.slice(-2).map((r) => [JSON.stringify(r), r]))(
    'cube roots of %s and of its opposite cancel',
    (_, r) => {
      const root: Expression = ['Root', r as Expression, 3];
      const opposite: Expression = [
        'Root',
        ce.expr(['Negate', r as Expression]).json,
        3,
      ];
      expect(
        ce.expr(['Add', root, opposite]).simplify().toString()
      ).toBe('0');
    }
  );

  test('root(-1 + sin(4), 3) still loses its sign', () => {
    expect(
      ce
        .expr(['Root', ['Add', -1, ['Sin', 4]], 3])
        .simplify()
        .toString()
    ).toBe('-root(3)(1 - sin(4))');
  });
});
