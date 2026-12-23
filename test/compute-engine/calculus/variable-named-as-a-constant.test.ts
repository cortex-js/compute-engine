import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

/**
 * The value of `D`, of `Series` and of an indefinite `Integrate` is an
 * expression in the variable of the caller. When the name of the variable is
 * a constant that boxing replaces by its value (`i`, `e`), no expression of
 * the caller can hold the variable, and the operator stays unevaluated
 * (`docs/SCOPING-MODEL.md`, "Binders").
 */

function evaluated(json: unknown, setup?: (ce: ComputeEngine) => void): string {
  const ce = new ComputeEngine();
  setup?.(ce);
  return ce
    .box(json as any)
    .evaluate()
    .toString();
}

const double = (v: string) => ['Multiply', 2, v];
const cube = (v: string) => ['Power', v, 3];
const fn = (body: unknown, ...params: string[]) => [
  'Function',
  body,
  ...params,
];

describe('a variable with the name of a constant (CE-4089)', () => {
  test('the witness of CE-4089, as written', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', ['Multiply', 2, 'i'], 'i'],
      ['Limits', 'i', 'Nothing', 'Nothing'],
    ]);
    expect(e.evaluate().isSame(e)).toBe(true);
    expect(e.N().isSame(e)).toBe(true);
    expect(
      ce
        .box(['Integrate', ['Multiply', 2, 'i'], 'i'])
        .evaluate()
        .isSame(e)
    ).toBe(true);
  });

  test('the witness of CE-4301, as written', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['Derivative', ['Function', ['Power', 'i', 3], 'i']])
        .evaluate()
        .toString()
    ).toBe('(i) => 3i^2');
    expect(
      ce
        .box(['Apply', ['Derivative', ['Function', ['Power', 'i', 3], 'i']], 2])
        .evaluate()
        .toString()
    ).toBe('12');
  });

  test('the controls of CE-4089: `x` and `Pi`', () => {
    expect(evaluated(['Integrate', double('x'), 'x'])).toBe('x^2');
    expect(evaluated(['Integrate', double('Pi'), 'Pi'])).toBe('pi^2');
  });

  test('the asynchronous evaluation', async () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Integrate', double('i'), 'i']);
    expect((await e.evaluateAsync()).isSame(e)).toBe(true);
  });

  describe.each(['i', 'e'])('the variable %s', (v) => {
    test.each([
      [
        'a limit that names no variable',
        ['Integrate', fn(double(v), v), ['Limits', 'Nothing', 'Nothing']],
      ],
      ['a constant integrand', ['Integrate', 5, v]],
      ['a list integrand', ['Integrate', ['List', double(v), 1], v]],
      ['an iterated integral', ['Integrate', ['Multiply', v, 'y'], 'y', v]],
      ['a derivative', ['D', cube(v), v]],
      ['a second derivative', ['D', cube(v), v, v]],
      ['the derivative of an integral', ['D', ['Integrate', double(v), v], v]],
      ['a series', ['Series', ['Sin', v], v, 0, 3]],
    ])('%s stays unevaluated', (_, json) => {
      const ce = new ComputeEngine();
      const e = ce.box(json as any);
      expect(e.evaluate().isSame(e)).toBe(true);
      expect(e.N().isSame(e)).toBe(true);
    });

    test('a coefficient with a value', () => {
      const json = ['Integrate', ['Multiply', 'a', v], v];
      const setup = (ce: ComputeEngine) => ce.assign('a', 2);
      expect(evaluated(json, setup)).toBe(`int(a * ${v} d${v})`);
    });

    test('a value that does not hold the variable is computed', () => {
      expect(evaluated(['D', double(v), v])).toBe('2');
      expect(evaluated(['D', ['Multiply', 'y', v], v])).toBe('y');
      expect(evaluated(['D', cube(v), v, v, v])).toBe('6');
      expect(evaluated(['Series', 5, v, 0, 2])).toBe('5');
    });

    test('a variable that the caller binds has a value', () => {
      const integral = ['Integrate', double(v), v];
      expect(evaluated(['Apply', fn(integral, v), 3])).toBe('9');
      expect(evaluated(['Apply', fn(integral, v), 'z'])).toBe('z^2');
      expect(evaluated(['Integrate', integral, ['Limits', v, 0, 3]])).toBe('9');
      expect(evaluated(['Sum', integral, ['Limits', v, 1, 3]])).toBe('14');
      expect(evaluated(integral, (ce) => ce.declare(v, 'real'))).toBe(`${v}^2`);
      expect(evaluated(['Apply', fn(['D', cube(v), v], v), 2])).toBe('12');
    });

    test('a call of a function that binds the variable of the caller', () => {
      const run = (body: string, call: string) =>
        executeEpsil(
          new ComputeEngine(),
          `hold function h(f, bind v) { ${body} }; ${call}`
        ).value.toString();
      const d = 'D(f, v)';
      expect(run(d, `h(${v}^3, ${v})`)).toBe(`h(${v}^3, ${v})`);
      expect(run('Integrate(f, v)', `h(2${v}, ${v})`)).toBe(`h(2${v}, ${v})`);
      expect(run('Series(f, v, 0, 3)', `h(sin(${v}), ${v})`)).toBe(
        `h(sin(${v}), ${v})`
      );
      expect(run(d, `h(2${v}, ${v})`)).toBe('2');
      expect(run('integrate(f, (v, 0, 2))', `h(2${v}, ${v})`)).toBe('4');
      expect(run(d, `function g(${v}) { h(${v}^3, ${v}) }; g(2)`)).toBe('12');
    });

    test.each(['Expand', 'Factor', 'Simplify'])(
      'simplify() of a %s does not read the variable as the constant',
      (head) => {
        for (const json of [
          ['D', cube(v), v],
          ['Integrate', double(v), v],
          ['Integrate', cube(v), ['Limits', v, 0, 'n']],
        ]) {
          const e = new ComputeEngine().box([head, json] as any);
          expect(e.simplify().json).toEqual(e.json);
        }
      }
    );

    test.each<[string, unknown, string]>([
      ['a power', ['Derivative', fn(cube(v), v)], `(${v}) => 3${v}^2`],
      ['a product', ['Derivative', fn(double(v), v)], `(${v}) => 2`],
      ['a sine', ['Derivative', fn(['Sin', v], v)], `(${v}) => cos(${v})`],
      ['the order 2', ['Derivative', fn(cube(v), v), 2], `(${v}) => 6${v}`],
      [
        'the first of two parameters',
        ['Derivative', fn(['Multiply', cube(v), 'y'], v, 'y')],
        `(${v}, y) => 3y * ${v}^2`,
      ],
      [
        'a mixed partial derivative',
        ['Derivative', fn(['Multiply', cube(v), cube('y')], 'y', v), 1, 1],
        `(y, ${v}) => 9${v}^2 * y^2`,
      ],
      [
        'a derivative in the body, in the same name',
        ['Derivative', fn(['D', cube(v), v], v)],
        `(${v}) => 6${v}`,
      ],
      [
        'a sum in the body, with an index of the same name',
        [
          'Derivative',
          fn(['Multiply', v, ['Sum', cube(v), ['Limits', v, 1, 'n']]], v),
        ],
        // The index keeps its name, and the parameter gets a new one.
        `("${v}_1") => sum_(${v}=1)^(n)(${v}^3)`,
      ],
      [
        'a partial derivative with such a sum',
        [
          'Derivative',
          fn(
            ['Multiply', 'y', cube(v), ['Sum', v, ['Limits', v, 1, 3]]],
            v,
            'y'
          ),
          2,
          1,
        ],
        `("${v}_1", y) => 6 * "${v}_1" * sum_(${v}=1)^(3)(${v})`,
      ],
    ])('the derivative of a function of it: %s (CE-4301)', (_, json, value) => {
      expect(evaluated(json)).toBe(value);
    });

    test('the derivative of a function of it, at a point (CE-4301)', () => {
      const at = (f: unknown, x: number, setup?: (ce: ComputeEngine) => void) =>
        evaluated(['Apply', ['Derivative', f], x], setup);
      expect(at(fn(cube(v), v), 2)).toBe('12');
      expect(at(fn(double(v), v), 2)).toBe('2');
      // The constant and the parameter of the same name stay apart.
      const square = ['Power', v, 2];
      expect(at(fn(['Multiply', 'ImaginaryUnit', square], v), 3)).toBe('6i');
      expect(at(fn(['Multiply', 'ExponentialE', square], v), 3)).toBe('6e');
    });

    test('a function given as MathJSON keeps its constant (CE-4301)', () => {
      const ce = new ComputeEngine();
      ce.declare('h', {
        signature: '(number) -> number',
        evaluate: ['Function', ['Multiply', v, 'y'], 'y'],
      });
      const f = fn(['h', ['Power', v, 2]], v);
      const value = ce.box(['Apply', ['Derivative', f], 3] as any).N();
      const expected = ce.box(['Multiply', 6, v]).N();
      expect(value.isEqual(expected)).toBe(true);
    });

    test('the derivative of a function with a local (CE-4301)', () => {
      const f = (local: unknown, index: string) =>
        fn(
          [
            'Block',
            ['Declare', 't'],
            ['Assign', 't', local],
            ['Multiply', 't', v, ['Sum', index, ['Limits', index, 1, 3]]],
          ],
          v
        );
      const square = ['Power', v, 2];
      const at2 = (g: unknown) => evaluated(['Apply', ['Derivative', g], 2]);
      expect(at2(f(square, 'k'))).toBe('72');
      // The index has the name of a symbol of the local, and is renamed.
      expect(at2(f(square, v))).toBe('72');
      expect(at2(f(['Multiply', 'k', v], 'k'))).toBe('24k');
      const setup = (ce: ComputeEngine) =>
        ce.assign('g', ce.box(f(square, v) as any));
      expect(evaluated(['D', ['g', 'z'], 'z'], setup)).toBe('18z^2');
    });

    test('with a rest parameter, it stays unevaluated (CE-4301)', () => {
      const e = new ComputeEngine().box([
        'Derivative',
        ['Function', ['Multiply', v, v], v, ['Spread', 'r']],
      ] as any);
      expect(e.evaluate().isSame(e)).toBe(true);
    });

    test('a `derivative` key keeps its constant (CE-4301)', () => {
      const ce = new ComputeEngine();
      ce.declare('q', {
        signature: '(number) -> number',
        derivative: [['Function', ['Multiply', v, 't'], 't']],
      });
      const sum = ['Sum', v, ['Limits', v, 1, 3]];
      const expected = ce.box(['Multiply', 12, v]).N();
      for (const call of [
        ['Apply', ['Derivative', fn(['Multiply', ['q', v], sum], v)], 2],
        [
          'Apply',
          ['Derivative', fn(['Multiply', ['q', 'y'], sum], 'y', v), 1, 0],
          2,
          9,
        ],
      ])
        expect(
          ce
            .box(call as any)
            .N()
            .isEqual(expected)
        ).toBe(true);
    });

    test('the value at a point', () => {
      const ce = new ComputeEngine();
      const at = (json: any) =>
        ce
          .box(json)
          .subs({ [v]: 4 })
          .evaluate()
          .toString();
      expect(at(['Integrate', double(v), v])).toBe('16');
      expect(at(['D', cube(v), v])).toBe('48');
    });
  });
});
