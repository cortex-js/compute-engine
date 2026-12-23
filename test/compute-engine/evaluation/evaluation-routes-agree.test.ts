import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../src/math-json/types';

/**
 * `evaluate()` and `evaluateAsync()` give the same value. The evaluation has
 * two versions (`BoxedFunction._computeValue()` and `_computeValueAsync()`),
 * and each check of the operands must have the same answer in both
 * (`docs/plans/2026-12-22-one-evaluation-core.md`).
 *
 * A lazy result is compared by its elements: the asynchronous route lists a
 * small one (`materializeFinalResultAsync()`).
 */

const double: MathJsonExpression = ['Function', ['Multiply', 't', 2], 't'];
const overTwo: MathJsonExpression = ['Function', ['Greater', 't', 2], 't'];

const OPERANDS: MathJsonExpression[] = [
  2,
  -3,
  0.5,
  ['Rational', 1, 2],
  'x',
  'NaN',
  'Missing',
  'Nothing',
  'PositiveInfinity',
  "'ab'",
  'True',
  ['List', 1, 2, 3],
  ['List'],
  ['List', 4, 5],
  ['List', 1, 'Missing', 3],
  ['List', ['List', 1, 2], ['List', 3, 4]],
  ['Tuple', 1, 2],
  ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]],
  ['Set', 1, 2],
  ['Range', 1, 4],
  ['Map', double, ['Range', 1, 3]],
  ['Filter', ['Range', 1, 6], overTwo],
  ['Error', "'boom'"],
  ['Length', 5],
  ['Sqrt', 2],
  'xs',
  's',
  'm',
];

const UNARY = [
  ...['Negate', 'Sin', 'Sqrt', 'Floor', 'Abs', 'Not', 'Length', 'First'],
  ...['Last', 'Reverse', 'Rest', 'Sum', 'Max', 'Mean', 'Sort', 'ToUpperCase'],
  ...['Determinant', 'Factorial', 'IsMissing', 'Unique', 'Transpose', 'Half'],
  ...['Tally', 'Count', 'f', 'g', 'h', 'partial'],
];

const BINARY = [
  ...['Add', 'Multiply', 'Subtract', 'Divide', 'Power', 'Mod', 'Equal'],
  ...['Less', 'And', 'At', 'Take', 'Drop', 'Max', 'GCD', 'Join', 'Append'],
  ...['Element', 'Coalesce', 'Range', 'Root', 'Log', 'IndexOf', 'Zip', 'Dot'],
  ...['Binomial', 'k'],
];

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.assign('xs', ce.box(['List', 1, 2, 3]));
  ce.assign('s', ce.string('abc'));
  ce.assign('m', ce.box(['List', ['List', 1, 2], ['List', 3, 4]]));
  ce.assign('f', ce.box(['Function', ['Add', ['Power', 'a', 2], 1], 'a']));
  ce.declare('g', '(broadcastable<number>) -> number');
  ce.assign('g', ce.box(['Function', ['Multiply', 'a', 3], 'a']));
  ce.declare('h', {
    signature: '(number) -> number',
    evaluate: ([x]) => x.mul(2),
  });
  ce.declare('partial', {
    signature: '(number) -> number',
    requires: ([x]) => (x.isNegative === true ? false : undefined),
    definedWhen: ([x]) => (x.is(2) ? false : undefined),
    evaluate: ([x]) => x.add(1),
  });
  ce.assign(
    'k',
    ce.box(['Function', ['Add', 'a', ['Multiply', 2, 'b']], 'a', 'b'])
  );
  return ce;
}

/** The value `x` as MathJSON, with each finite lazy collection listed. */
function listed(x: Expression): string {
  const list = (e: Expression, depth: number): unknown => {
    if (depth < 4 && e.isLazyCollection && e.isFiniteCollection) {
      const elements = [...e.each()].map((y) => list(y, depth + 1));
      return [e.type.matches('set') ? 'Set' : 'List', ...elements];
    }
    if (depth < 4 && (e.operator === 'List' || e.operator === 'Tuple'))
      return [e.operator, ...e.ops!.map((y) => list(y, depth + 1))];
    return e.json;
  };
  return JSON.stringify(list(x, 0));
}

function outcome(value: () => Expression): string {
  try {
    return listed(value());
  } catch (e) {
    return `throws ${String(e)}`;
  }
}

/** The expressions whose two values differ. */
async function differences(
  expressions: MathJsonExpression[]
): Promise<string[]> {
  const result: string[] = [];
  const [sync, async_] = [engine(), engine()];
  for (const json of expressions)
    for (const numericApproximation of [false, true]) {
      const options = { numericApproximation };
      const expected = outcome(() => sync.box(json).evaluate(options));
      let actual: string;
      try {
        const value = await async_.box(json).evaluateAsync(options);
        actual = outcome(() => value);
      } catch (e) {
        actual = `throws ${String(e)}`;
      }
      if (actual !== expected)
        result.push(
          `${JSON.stringify(json)}${numericApproximation ? '.N()' : ''}: ${expected} | ${actual}`
        );
    }
  return result;
}

/** The operand of `Factorial` whose two values differ: see the last tests. */
const HALF = JSON.stringify(['Factorial', ['Rational', 1, 2]]);

describe('evaluate() and evaluateAsync() give the same value', () => {
  test.each(UNARY)('%s', async (operator) => {
    const expressions = OPERANDS.map((x): MathJsonExpression => [
      operator,
      x,
    ]).filter((x) => JSON.stringify(x) !== HALF);
    expect(await differences(expressions)).toEqual([]);
  });

  test.each(BINARY)('%s', async (operator) => {
    const expressions = OPERANDS.flatMap((x) =>
      OPERANDS.map((y): MathJsonExpression => [operator, x, y])
    );
    expect(await differences(expressions)).toEqual([]);
  });

  // The operand becomes a list only when it is evaluated. The cells are calls of
  // the operator that the expression is bound to, not of the operator that its
  // name has in the current scope.
  test('the cells of a computed list keep the binding of the operator', async () => {
    const evaluated = async (
      make: (ce: ComputeEngine) => ReturnType<ComputeEngine['box']>
    ) => {
      const ce = new ComputeEngine();
      ce.declare('items', {
        signature: '() -> any',
        evaluate: () => ce.box(['List', 1, 2, 3]),
      });
      const expr = make(ce);
      return [expr.evaluate().json, (await expr.evaluateAsync()).json];
    };
    const declareTimes = (ce: ComputeEngine, factor: number) =>
      ce.declare('times', {
        signature: '(broadcastable<number>) -> number',
        evaluate: ([x]) => x.mul(factor),
      });

    // The scope that declares the operator is no longer current.
    const outOfScope = await evaluated((ce) => {
      ce.pushScope();
      declareTimes(ce, 2);
      const expr = ce.box(['times', ['items']]);
      ce.popScope();
      return expr;
    });
    expect(outOfScope).toEqual([
      ['List', 2, 4, 6],
      ['List', 2, 4, 6],
    ]);

    // The current scope declares another operator with the same name.
    const shadowed = await evaluated((ce) => {
      declareTimes(ce, 2);
      const expr = ce.box(['times', ['items']]);
      ce.pushScope();
      declareTimes(ce, 100);
      return expr;
    });
    expect(shadowed).toEqual([
      ['List', 2, 4, 6],
      ['List', 2, 4, 6],
    ]);
  });

  // Known differences. A test here fails when the two values become equal:
  // move its expression to the tests above.
  const restricted: MathJsonExpression = [
    'If',
    ['Greater', 'x', 0],
    ['List', 1, 2],
  ];
  test.failing.each<[string, MathJsonExpression]>([
    [
      'Factorial of a half-integer (CE-4238)',
      ['Factorial', ['Rational', 1, 2]],
    ],
    ['Sum of an undecided If (CE-4240)', ['Sum', restricted]],
    [
      'lengths that differ in an undecided If (CE-4240)',
      ['Add', restricted, ['List', 1, 2, 3]],
    ],
  ])('%s', async (_, expression) => {
    expect(await differences([expression])).toEqual([]);
  });
});
