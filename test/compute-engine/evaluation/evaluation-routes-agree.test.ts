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

type Options = Parameters<Expression['evaluate']>[0];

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
  ['If', ['Greater', 'x', 0], ['List', 1, 2]],
  ['If', ['Greater', 'x', 0], ['List']],
  ['If', ['Greater', 'x', 0], ['Range', 1, 'PositiveInfinity']],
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

  // The steps after the handler: an error in the result, a string that is known
  // only after the evaluation, a lazy result to materialize, a pole.
  const boom: MathJsonExpression = ['Error', "'boom'"];
  test.each<[string, MathJsonExpression, Options, unknown]>([
    [
      'the error of an operand that a selection takes',
      ['Sin', ['If', 'False', 5, boom]],
      {},
      [
        'Error',
        "'boom'",
        ['ErrorTrace', ['ErrorFrame', "'If'", 3], ['ErrorFrame', "'Sin'", 1]],
      ],
    ],
    [
      'an error that a selection does not take',
      ['Add', 1, ['If', 'True', 5, boom]],
      {},
      6,
    ],
    ['a string that an operand computes', ['Reverse', ['name']], {}, "'cba'"],
    [
      'a lazy result, materialized',
      ['Insert', ['Range', 1, 200], 2, 99],
      { materialization: true },
      ['List', 1, 99, ...Array.from({ length: 199 }, (_, i) => i + 2)],
    ],
    [
      'a pole',
      ['Digamma', ['Subtract', 1, 3]],
      { numericApproximation: true },
      'ComplexInfinity',
    ],
  ])('%s', async (_, json, options, expected) => {
    const boxed = () => {
      const ce = new ComputeEngine();
      ce.declare('name', {
        signature: '() -> any',
        evaluate: () => ce.string('abc'),
      });
      return ce.box(json);
    };
    expect(boxed().evaluate(options).json).toEqual(expected);
    expect((await boxed().evaluateAsync(options)).json).toEqual(expected);
  });

  // A list under a condition that is not decided (CE-4240): the held value, then
  // its value when the condition is true and when it is false.
  const restricted: MathJsonExpression = [
    'If',
    ['Greater', 'x', 0],
    ['List', 1, 2],
  ];
  const heldList: MathJsonExpression = ['If', ['Less', 0, 'x'], ['List', 1, 2]];
  const lengths: MathJsonExpression = [
    'Error',
    "'incompatible-dimensions'",
    "'2 vs 3'",
    ['ErrorTrace', ['ErrorFrame', "'If'", 2]],
  ];
  test.each<
    [
      string,
      MathJsonExpression,
      { held: unknown; whenTrue: unknown; whenFalse: unknown },
    ]
  >([
    [
      'Sum',
      ['Sum', restricted],
      {
        held: ['If', ['Less', 0, 'x'], 3, 'Missing'],
        whenTrue: 3,
        whenFalse: 'Missing',
      },
    ],
    [
      'Sum of a computed list',
      ['Sum', ['Add', restricted, 1]],
      {
        held: ['If', ['Less', 0, 'x'], 5, 'Missing'],
        whenTrue: 5,
        whenFalse: 'Missing',
      },
    ],
    [
      'Sum of an empty list',
      ['Sum', ['If', ['Greater', 'x', 0], ['List']]],
      {
        held: ['If', ['Less', 0, 'x'], 0, 'Missing'],
        whenTrue: 0,
        whenFalse: 'Missing',
      },
    ],
    ...['Add', 'Multiply', 'Divide', 'Power', 'Root', 'Log', 'Binomial'].map(
      (op): [string, MathJsonExpression, any] => [
        `${op} of lists of different lengths`,
        [op, restricted, ['List', 1, 2, 3]],
        {
          held: [
            'If',
            ['Less', 0, 'x'],
            [op, ['List', 1, 2], ['List', 1, 2, 3]],
          ],
          whenTrue: lengths,
          whenFalse: 'Missing',
        },
      ]
    ),
  ])(
    '%s under an undecided condition',
    async (_, json, { held, whenTrue, whenFalse }) => {
      for (const route of ['evaluate', 'evaluateAsync'] as const) {
        const ce = new ComputeEngine();
        const value = await ce.box(json)[route]();
        expect(value.json).toEqual(held);
        ce.assign('x', 1);
        expect((await value[route]()).json).toEqual(whenTrue);
        ce.assign('x', -1);
        expect((await value[route]()).json).toEqual(whenFalse);
      }
    }
  );

  // The reduction of a restricted list, written in place or held by the name
  // `L`, is absent where the condition fails (CE-4499).
  test.each<[MathJsonExpression, number]>([
    [['Product', ['Add', restricted, 1]], 6],
    [['Sum', ['Multiply', 2, 'L']], 6],
    [['Sum', 'L'], 3],
    [['Product', 'L'], 2],
    [['Product', ['Rest', 'L']], 2],
    [['Reduce', 'L', 'Add', 0], 3],
    [['Fold', 'Add', 0, ['Multiply', 2, 'L']], 6],
  ])('%j is Missing when the condition is false', async (json, present) => {
    for (const route of ['evaluate', 'evaluateAsync'] as const) {
      const engine = () => {
        const ce = new ComputeEngine();
        ce.assign('L', ce.box(restricted));
        return ce;
      };
      const ce = engine();
      const value = await ce.box(json)[route]();
      expect(value.json).toEqual(['If', ['Less', 0, 'x'], present, 'Missing']);
      ce.assign('x', -1);
      expect((await value[route]()).json).toEqual('Missing');
      ce.assign('x', 1);
      expect((await value[route]()).json).toEqual(present);

      const assigned = engine();
      assigned.assign('x', -1);
      expect((await assigned.box(json)[route]()).json).toEqual('Missing');
    }
  });

  // CE-5419. A call can reveal a scalar guard only after its operands have
  // been evaluated. It selects the returned list as a whole, as for a name.
  test.each<MathJsonExpression[]>([
    ['Sin', ['F', 'x']],
    ['Negate', ['F', 'x']],
    ['Power', ['F', 'x'], 2],
    ['Add', 1, ['F', 'x']],
    ['Multiply', 2, ['F', 'x']],
    ['Sum', ['Sin', ['F', 'x']]],
    ['Product', ['Sin', ['F', 'x']]],
    ['Max', ['Sin', ['F', 'x']]],
  ])('%s keeps the whole guard returned by a call', async (...json) => {
    for (const route of ['evaluate', 'evaluateAsync'] as const) {
      const ce = new ComputeEngine();
      ce.assign('F', ce.box([
        'Function', ['If', ['Greater', 't', 0], ['List', 1, 2]], 't',
      ]));
      const expr = ce.box(json);
      const held = await expr[route]();
      ce.assign('x', -1);
      expect((await expr[route]()).json).toBe('Missing');
      expect((await held[route]()).json).toBe('Missing');
      ce.assign('x', 1);
      expect((await held[route]()).json).toEqual((await expr[route]()).json);
    }
  });

  test('lifting a returned restriction runs its source once', async () => {
    for (const route of ['evaluate', 'evaluateAsync'] as const) {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('Source', {
        signature: '() -> list<integer>',
        pure: false,
        evaluate: () => {
          calls++;
          return ce.box(restricted).evaluate();
        },
      });
      const held = await ce.box(['Negate', ['Source']])[route]();
      expect(calls).toBe(1);
      ce.assign('x', 1);
      expect((await held[route]()).json).toEqual(['List', -1, -2]);
      ce.assign('x', -1);
      expect((await held[route]()).json).toBe('Missing');
      expect(calls).toBe(1);
    }
  });

  // A reduction that reads the elements of a restricted list keeps the
  // restriction whole, so that the list is absent where the condition fails,
  // and not a list of `NaN` cells (CE-5017).
  test.each<[MathJsonExpression, MathJsonExpression, number]>([
    [['Max', 'L'], ['Max', heldList], 2],
    [['Min', 'L', 5], ['Min', 5, heldList], 1],
    [['Supremum', 'L'], ['Supremum', heldList], 2],
    [['Max', ['List', restricted, 3]], ['Max', 3, heldList], 3],
    [['GCD', 'L', 4], ['GCD', 4, heldList], 1],
    [['LCM', 'L'], ['LCM', heldList], 2],
    [['Sum', ['F', 'x']], ['If', ['Less', 0, 'x'], 3, 'Missing'], 3],
    [['Product', ['F', 'x']], ['If', ['Less', 0, 'x'], 2, 'Missing'], 2],
    [['Sum', ['Rest', ['F', 'x']]], ['If', ['Less', 0, 'x'], 2, 'Missing'], 2],
    [
      ['Sum', 'k', ['Element', 'k', 'L']],
      ['Sum', 'k', ['Element', 'k', 'L']],
      3,
    ],
    [
      ['Product', 'k', ['Element', 'k', ['F', 'x']]],
      ['Product', 'k', ['Element', 'k', ['F', 'x']]],
      2,
    ],
    // The elements of the restricted list are 1 and 2, not a range.
    [
      ['Sum', ['Power', 'k', 2], ['Element', 'k', ['Reverse', 'L']]],
      ['Sum', ['Power', 'k', 2], ['Element', 'k', ['Reverse', 'L']]],
      5,
    ],
  ])(
    '%j is Missing when the condition becomes false',
    async (json, held, present) => {
      for (const route of ['evaluate', 'evaluateAsync'] as const) {
        const engine = () => {
          const ce = new ComputeEngine();
          ce.assign('L', ce.box(restricted));
          ce.assign(
            'F',
            ce.box([
              'Function',
              ['If', ['Greater', 't', 0], ['List', 1, 2]],
              't',
            ])
          );
          return ce;
        };
        const ce = engine();
        const value = await ce.box(json)[route]();
        expect(value.json).toEqual(held);
        ce.assign('x', -1);
        expect((await value[route]()).json).toEqual('Missing');
        ce.assign('x', 1);
        expect((await value[route]()).json).toEqual(present);

        const assigned = engine();
        assigned.assign('x', -1);
        expect((await assigned.box(json)[route]()).json).toEqual('Missing');
      }
    }
  );

  test('the sum of a local that holds a restricted list is Missing when the condition becomes false', async () => {
    for (const route of ['evaluate', 'evaluateAsync'] as const) {
      const ce = new ComputeEngine();
      const value = await ce
        .box([
          'Block',
          ['Declare', 'm', "'unknown'"],
          ['Assign', 'm', restricted],
          ['Sum', 'm'],
        ])
        [route]();
      expect(value.json).toEqual(['If', ['Less', 0, 'x'], 3, 'Missing']);
      ce.assign('x', -1);
      expect((await value[route]()).json).toEqual('Missing');
    }
  });

  test('a restricted element makes a reduction NaN, not Missing', async () => {
    const list: MathJsonExpression = [
      'List',
      ['If', ['Greater', 'x', 0], 1],
      2,
    ];
    for (const route of ['evaluate', 'evaluateAsync'] as const)
      for (const json of [
        ['Max', list],
        ['Sum', list],
        ['Sum', 'k', ['Element', 'k', list]],
      ] as MathJsonExpression[]) {
        const ce = new ComputeEngine();
        const value = await ce.box(json)[route]();
        ce.assign('x', -1);
        expect((await value[route]()).json).toEqual('NaN');
      }
  });

  test('a NaN beside an undecided list does not decide the reduction', async () => {
    for (const route of ['evaluate', 'evaluateAsync'] as const)
      for (const json of [
        ['Max', 'NaN', 'L'],
        ['Min', ['List', 'NaN', restricted], 3],
        ['GCD', 'L', 'NaN'],
        ['LCM', ['List', 'NaN', restricted]],
      ] as MathJsonExpression[])
        for (const [x, expected] of [
          [-1, 'Missing'],
          [1, 'NaN'],
        ] as const) {
          const ce = new ComputeEngine();
          ce.assign('L', ce.box(restricted));
          const value = await ce.box(json)[route]();
          ce.assign('x', x);
          expect((await value[route]()).json).toEqual(expected);
          expect((await ce.box(json)[route]()).json).toEqual(expected);
        }
  });

  test('the filter of an index over an undecided list is not evaluated', async () => {
    for (const route of ['evaluate', 'evaluateAsync'] as const) {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('Accept', {
        signature: '(number) -> boolean',
        pure: false,
        evaluate: () => {
          calls += 1;
          return ce.True;
        },
      });
      ce.assign('L', ce.box(restricted));
      const value = await ce
        .box(['Sum', 'k', ['Element', 'k', 'L', ['Accept', 'k']]])
        [route]();
      expect(calls).toBe(0);
      ce.assign('x', 1);
      expect((await value[route]()).json).toEqual(3);
      expect(calls).toBe(2);
    }
  });

  test('a reduction of an absent collection is Missing', async () => {
    for (const route of ['evaluate', 'evaluateAsync'] as const)
      for (const json of [
        ['Sum', 'k', ['Element', 'k', 'Missing']],
        ['Product', 'k', ['Element', 'k', 'Missing']],
        ['GCD', 'Missing', 4],
        ['LCM', 6, 'Missing'],
        ['GCD', ['List', 'NaN', 'Missing']],
      ] as MathJsonExpression[])
        expect((await new ComputeEngine().box(json)[route]()).json).toEqual(
          'Missing'
        );
  });

  test('a list of conditions restricts the cells, not the collection', async () => {
    const masked: MathJsonExpression = ['If', 'B', ['List', 1, 2]];
    for (const route of ['evaluate', 'evaluateAsync'] as const)
      for (const json of [
        ['Sum', masked],
        ['Product', masked],
        ['Sum', 'L'],
        ['Reduce', 'L', 'Add', 0],
      ] as MathJsonExpression[]) {
        const ce = new ComputeEngine();
        ce.declare('B', 'list<boolean>');
        ce.assign('L', ce.box(masked));
        const value = await ce.box(json)[route]();
        expect(value.json).toEqual(json);
        ce.assign('B', ce.box(['List', 'True', 'False']));
        expect((await value[route]()).json).toEqual('NaN');
      }
  });

  test('the product of an infinite list held by a name stays unevaluated', async () => {
    for (const route of ['evaluate', 'evaluateAsync'] as const) {
      const ce = new ComputeEngine();
      const infinite: MathJsonExpression = ['Range', 1, 'PositiveInfinity'];
      ce.assign('L', ce.box(['If', ['Greater', 'x', 0], infinite]));
      expect((await ce.box(['Product', 'L'])[route]()).json).toEqual([
        'If',
        ['Less', 0, 'x'],
        ['Reduce', infinite, 'Multiply', 1],
        'Missing',
      ]);
      ce.assign('x', 1);
      const product = await ce.box(['Product', 'L'])[route]();
      expect(product.json).toEqual(['Product', 'L']);
    }
  });

  test('the sum of a restricted list evaluates an impure element once', async () => {
    for (const route of ['evaluate', 'evaluateAsync'] as const) {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('Tick', {
        signature: '() -> integer',
        pure: false,
        evaluate: () => ce.number(++calls),
      });
      ce.assign('x', 1);
      const list: MathJsonExpression = ['List', ['Tick'], 10];
      const sum = ce.box(['Sum', ['If', ['Greater', 'x', 0], list]]);
      expect((await sum[route]()).json).toEqual(11);
      expect(calls).toBe(1);
    }
  });

  // Known differences. A test here fails when the two values become equal:
  // move its expression to the tests above.
  test.failing.each<[string, MathJsonExpression]>([
    [
      'Factorial of a half-integer (CE-4238)',
      ['Factorial', ['Rational', 1, 2]],
    ],
  ])('%s', async (_, expression) => {
    expect(await differences([expression])).toEqual([]);
  });
});
