import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.js';

describe('List reductions', () => {
  /**
   * The derivative of a number that an operator computes from a whole list
   * (`Mean`, `Variance` of a list) stays a `D`: the chain rule
   * `F′(g)·g′` has no correct form when `g` is a list, because the partial
   * derivative is a gradient and the product a dot product. The `Multiply` of
   * the chain rule multiplies each element, and would give a list for the
   * derivative of a number.
   *
   * The formula is evaluated first, so an operator that has a value for a list
   * of formulas (`Norm`, `MatrixMultiply`) is differentiated in that value.
   * `Min` and `Max` are in `derivative-min-max-of-list.test.ts`.
   *
   * Corpus: the Desmos document `neyret/lwuwgb9ic5` (Tycho) draws
   * `|m_2 - m| / sqrt((d/dx (m_2 - m))^2 + (d/dy (m_2 - m))^2)`, where `m` and
   * `m_2` are the smallest and the second smallest of the squared distances
   * to N points. With a list for each derivative, the value of the quotient
   * had more than 12 million nodes for 64 points.
   */

  const x2 = ['Power', 'x', 2];
  const shifted = ['Power', ['Add', 'x', -1], 2];
  const list = ['List', x2, shifted];

  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('y', 'real');
    return ce;
  }

  describe('CE-1602: the derivative of a number computed from a list', () => {
    test.each(['Mean', 'Median', 'Variance', 'StandardDeviation'])(
      '%s of a list stays a D, and a number',
      (op) => {
        const ce = engine();
        const result = ce.expr(['D', [op, list], 'x'] as never).evaluate();
        expect(result.json).toEqual(['D', [op, list], 'x']);
        expect(result.type.matches('number')).toBe(true);
      }
    );

    test('the norm of a list is a number, and so is its derivative', () => {
      const ce = engine();
      const result = ce.expr(['D', ['Norm', list], 'x'] as never).evaluate();
      expect(result.type.matches('number')).toBe(true);
      // d/dx √(x⁴ + (x-1)⁴) = 2(x³ + (x-1)³) / √(x⁴ + (x-1)⁴)
      for (const x of [-0.4, 0.7, 2])
        expect(result.subs({ x }).N().re).toBeCloseTo(
          (2 * (x ** 3 + (x - 1) ** 3)) / Math.hypot(x ** 2, (x - 1) ** 2),
          10
        );
    });

    test('a list among several arguments of Min', () => {
      const ce = engine();
      const result = ce.expr(['D', ['Min', x2, list], 'x'] as never).evaluate();
      expect(result.type.matches('number')).toBe(true);
      // The smallest is `(x - 1)^2` at 0.7, and `x^2` at 0.2.
      expect(result.subs({ x: 0.7 }).N().re).toBeCloseTo(-0.6, 10);
      expect(result.subs({ x: 0.2 }).N().re).toBeCloseTo(0.4, 10);
    });

    test('a function declared with a list parameter and a number result', () => {
      const ce = engine();
      ce.declare('g', '(list<number>) -> number');
      const result = ce.expr(['D', ['g', list], 'x'] as never).evaluate();
      expect(result.json).toEqual(['D', ['g', list], 'x']);
    });

    test('the rules around the call still apply', () => {
      const ce = engine();
      // `d/dx Mean(L)^2` is `2·Mean(L)·d/dx Mean(L)`: the power rule applies,
      // and only the derivative of `Mean(L)` stays a `D`.
      const result = ce
        .expr(['D', ['Power', ['Mean', list], 2], 'x'] as never)
        .evaluate();
      expect(result.operator).toBe('Multiply');
      expect(result.type.matches('number')).toBe(true);
      expect(JSON.stringify(result.json)).toContain(
        JSON.stringify(['D', ['Mean', list], 'x'])
      );
    });

    test('a second derivative stays a number', () => {
      const ce = engine();
      const result = ce
        .expr(['D', ['D', ['Mean', list], 'x'], 'x'] as never)
        .evaluate();
      expect(result.type.matches('number')).toBe(true);
      expect(JSON.stringify(result.json)).not.toContain('"List",["List"');
    });

    test('the explanation shows no chain-rule step for the declined call', () => {
      const ce = engine();
      const explanation = ce
        .expr(['Mean', list] as never)
        .explain('D', { variable: 'x', verbosity: 'verbose' });
      expect(explanation.result.json).toEqual(['D', ['Mean', list], 'x']);
      // A chain-rule step would show `Apply(Derivative(Mean, 1), …)`.
      expect(
        JSON.stringify(explanation.steps.map((step) => step.value.json))
      ).not.toContain('Derivative');
    });

    test('an operator applied to each element keeps the chain rule', () => {
      const ce = engine();
      // `Sin` of a list is a list: the chain rule applies to each element.
      expect(
        ce.expr(['D', ['Sin', list], 'x'] as never).evaluate().json
      ).toEqual(
        ce
          .expr([
            'List',
            ['D', ['Sin', x2], 'x'],
            ['D', ['Sin', shifted], 'x'],
          ] as never)
          .evaluate().json
      );
      // A function with a broadcastable parameter is applied to each element
      // too: the derivative is the list of the derivatives of the calls on the
      // elements, `[2x·f′(x²), (2x - 2)·f′((x - 1)²)]`, not `f′` of the whole
      // list.
      ce.declare('f', '(broadcastable<number>) -> number');
      const mapped = ce.expr(['D', ['f', list], 'x'] as never).evaluate();
      expect(mapped.json).toEqual(
        ce
          .expr([
            'List',
            ['D', ['f', x2], 'x'],
            ['D', ['f', shifted], 'x'],
          ] as never)
          .evaluate().json
      );
      expect(JSON.stringify(mapped.json)).not.toContain('"List",["Power"');
      expect(mapped.type.matches('list')).toBe(true);
    });

    test('the minimum of two numbers is the one of their list', () => {
      const ce = engine();
      const result = ce
        .expr(['D', ['Min', x2, shifted], 'x'] as never)
        .evaluate();
      expect(result.operator).toBe('At');
      const ofList = ce.expr(['D', ['Min', list], 'x'] as never).evaluate();
      expect(result.isSame(ofList)).toBe(true);
    });

    test('an element selected by its position keeps its derivative', () => {
      const ce = engine();
      expect(
        ce.expr(['D', ['First', list], 'x'] as never).evaluate().json
      ).toEqual(['Multiply', 2, 'x']);
    });

    test('the corpus form: the second smallest squared distance', () => {
      const ce = engine();
      const points = [
        'List',
        ...Array.from({ length: 12 }, (_, k) => [
          'Tuple',
          k / 12,
          (k * k) / 144,
        ]),
      ];
      const distances = [
        'Add',
        ['Power', ['Add', 'x', ['Negate', ['PointX', points]]], 2],
        ['Power', ['Add', 'y', ['Negate', ['PointY', points]]], 2],
      ];
      const smallest = ['Min', distances];
      const withoutSmallest = [
        'Apply',
        [
          'Function',
          ['Block', ['Which', ['Equal', 'k', smallest], 1e9, 'True', 'k']],
          'k',
        ],
        distances,
      ];
      const gap = ['Add', ['Negate', smallest], ['Min', withoutSmallest]];
      const slope = [
        'Sqrt',
        ['Add', ['Power', ['D', gap, 'x'], 2], ['Power', ['D', gap, 'y'], 2]],
      ];
      const result = ce
        .expr(['Divide', ['Abs', gap], slope] as never)
        .evaluate();
      // The quotient is one number: with a list for each derivative, it was a
      // `Which` of a list of 12 conditions and two lists of 12 quotients.
      expect(result.operator).toBe('Divide');
      expect(result.type.matches('number')).toBe(true);
    });
  });
});

describe('Collection-valued arguments that bind whole', () => {
  /**
   * The chain rule `F′(g)·g′` multiplies each element of `g′`. For an argument
   * that can be a collection, that is correct only when the call is the list
   * of the calls of `F` on the elements. Any other call declines: the
   * derivative stays a `D`, with the type of the call, not a list or a matrix
   * of the wrong shape.
   *
   * CE-1602 declined a call whose type is a number. This file holds the other
   * calls: a call whose type is a union or `expression` inside `D`, a tuple,
   * a list that is not the list of the element calls, and an argument whose
   * type is a union with a collection member.
   */

  const x2 = ['Power', 'x', 2];
  const shifted = ['Power', ['Add', 'x', -1], 2];
  const list = ['List', x2, shifted];

  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('U', 'number | list<number>');
    ce.declare('V', 'list<number>');
    return ce;
  }

  function derivative(ce: ComputeEngine, f: unknown) {
    return ce.expr(['D', f, 'x'] as never).evaluate();
  }

  describe('CE-1608: the derivative of a call that does not map over a collection', () => {
    test('MatrixMultiply of two lists is the derivative of their dot product', () => {
      const ce = engine();
      const result = derivative(ce, ['MatrixMultiply', list, list]);
      expect(result.toString()).toBe('4x^3 + 4(x - 1)^3');
    });

    test('Min of a union with a list stays a D, and a number', () => {
      const ce = engine();
      const result = derivative(ce, ['Min', ['Multiply', 'x', 'U']]);
      expect(result.operator).toBe('D');
      expect(result.type.matches('number')).toBe(true);
    });

    test('Quartiles of a list stays a D, and a tuple', () => {
      const ce = engine();
      const result = derivative(ce, ['Quartiles', list]);
      expect(result.operator).toBe('D');
      expect(result.type.matches('tuple')).toBe(true);
    });

    // CE-3122: the call is reduced to its closed form, a number. The
    // polynomial variable is `x`, the symbol of the matrix: the value of
    // the call is `-1`, as the interpreter gives it, and its derivative `0`.
    test('CharacteristicPolynomial of a matrix is the derivative of its value', () => {
      const ce = engine();
      const matrix = ['List', ['List', 'x', 1], ['List', 1, x2]];
      expect(
        ce.expr(['CharacteristicPolynomial', matrix] as never).evaluate().json
      ).toBe(-1);
      const result = derivative(ce, ['CharacteristicPolynomial', matrix]);
      expect(result.json).toBe(0);
    });

    test('a call that gives a list but does not map stays a D', () => {
      const ce = engine();
      ce.declare('g', '(list<number>) -> list<number>');
      expect(derivative(ce, ['Sort', ['Multiply', 'x', 'V']]).operator).toBe(
        'D'
      );
      expect(derivative(ce, ['g', ['Multiply', 'x', 'V']]).operator).toBe('D');
    });

    test('an alias of a union with a list is read as its union', () => {
      const ce = engine();
      ce.declareType('mix', 'number | list<number>', { alias: true });
      ce.declare('W', 'mix');
      const result = derivative(ce, ['Min', ['Multiply', 'x', 'W']]);
      expect(result.operator).toBe('D');
    });

    test('a function with a body and a derivative key runs as usual', () => {
      const ce = engine();
      ce.declare('K', {
        signature: '(list<number>) -> list<number>',
        evaluate: ce.expr(['Function', ['Power', 'z', 3], 'z']),
        derivative: [['Function', 42, 'z']],
      });
      const result = derivative(ce, ['K', ['Multiply', 'x', 'V']]);
      expect(result.toString()).toBe('3V^3 * x^2');
    });

    test('a function of unknown type of a union with a list stays a D', () => {
      const ce = engine();
      const result = derivative(ce, ['h', ['Multiply', 'x', 'U']]);
      expect(result.operator).toBe('D');
    });

    test('a call that maps over a list keeps the chain rule', () => {
      const ce = engine();
      ce.declare('k', '(broadcastable<number>) -> number');
      expect(derivative(ce, ['k', ['Multiply', 'x', 'V']]).json).toEqual([
        'Multiply',
        'V',
        ['Apply', ['Derivative', 'k', 1], ['Multiply', 'V', 'x']],
      ]);
      expect(derivative(ce, ['Sin', ['Multiply', 'x', 'V']]).json).toEqual([
        'Multiply',
        ['Cos', ['Multiply', 'V', 'x']],
        'V',
      ]);
    });

    test('a function that is not declared does not map: its call over a list stays a D', () => {
      const ce = engine();
      // The call is one value of type `unknown` (P1 of
      // `docs/plans/2026-11-28-parameter-binding-model.md`).
      expect(derivative(ce, ['h', ['Multiply', 'x', 'V']]).operator).toBe('D');
      expect(derivative(ce, ['h', 'x', ['Multiply', 'x', 'V']]).operator).toBe(
        'D'
      );
    });

    test('a scalar argument of a call over a list keeps the chain rule', () => {
      const ce = engine();
      ce.declare(
        'h',
        '(broadcastable<number>, broadcastable<number>) -> number'
      );
      const result = derivative(ce, ['h', 'x', ['Multiply', 'x', 'V']]);
      expect(result.operator).toBe('Add');
      expect(result.type.matches('list<number>')).toBe(true);
    });
  });
});

describe('Broadcasting over lists', () => {
  /**
   * A call that maps over a list written out as a `List` literal is the list
   * of the calls on its elements, so its derivative is the list of their
   * derivatives: `f′` is applied at each element, not at the whole list.
   * Before this rule, `D(f([x², (x − 1)²]), x)` gave `f′([x², (x − 1)²])` in
   * each element.
   *
   * Only a parameter declared `broadcastable<T>` maps (P1 to P3 of
   * `docs/plans/2026-11-28-parameter-binding-model.md`): a list at a parameter
   * declared `number` is an error, and a call of a function that is not
   * declared is one value.
   */

  const ce = new ComputeEngine();
  ce.declare('f', '(broadcastable<number>) -> number');
  ce.declare('g', '(broadcastable<number>, broadcastable<number>) -> number');
  ce.declare('h', '(list<number>, broadcastable<number>) -> number');
  ce.declare('u', '(number) -> number');
  ce.declare('L', 'list<number>');

  const x2 = ['Power', 'x', 2];
  const x3 = ['Power', 'x', 3];

  function d(json: unknown): string {
    return ce
      .box(['D', json, 'x'] as never)
      .evaluate()
      .toString();
  }

  /** The derivative of each element call, in a list. */
  function each(...calls: unknown[]): string {
    return ce
      .box(['List', ...calls.map((c) => ['D', c, 'x'])] as never)
      .evaluate()
      .toString();
  }

  describe('CE-2005: the derivative of a call that maps over a list', () => {
    test('a declared broadcastable parameter', () => {
      const y = ['Power', ['Subtract', 'x', 1], 2];
      expect(d(['f', ['List', x2, y]])).toBe(
        '[2x * Apply(Derivative(f, 1), x^2),' +
          '2x * Apply(Derivative(f, 1), (x - 1)^2) - 2Apply(Derivative(f, 1), (x - 1)^2)]'
      );
    });

    test('a list of lists maps at each depth', () => {
      expect(d(['f', ['List', ['List', 'x', x2], 'x']])).toBe(
        '[[Apply(Derivative(f, 1), x),2x * Apply(Derivative(f, 1), x^2)],' +
          'Apply(Derivative(f, 1), x)]'
      );
    });

    test('a second broadcastable parameter maps too, and a list one binds whole', () => {
      expect(d(['g', ['List', 'x', x2], ['List', 'x', 'y']])).toBe(
        each(['g', 'x', 'x'], ['g', x2, 'y'])
      );
      expect(d(['g', 'x', ['List', 'x', x3]])).toBe(
        each(['g', 'x', 'x'], ['g', 'x', x3])
      );
      // The derivative of each call stays unevaluated (CE-2120 is the
      // derivative of a call with a list at a parameter that binds it whole).
      expect(d(['h', ['List', 'x', 'x'], ['List', 'x', x2]])).toBe(
        '[D(h([x,x], x), x),D(h([x,x], x^2), x)]'
      );
      expect(d(['h', ['List', 'y', 'y'], ['List', 'x', x2]])).toBe(
        each(['h', ['List', 'y', 'y'], 'x'], ['h', ['List', 'y', 'y'], x2])
      );
    });

    test('a list at a parameter declared number is an error', () => {
      expect(d(['u', ['List', 'x', x2]])).toBe(
        'Error(ErrorCode("incompatible-type", "number", "vector<2>"), [x,x^2])'
      );
    });

    test('a function that is not declared: the derivative stays unevaluated', () => {
      // The call is one value of type `unknown`, whatever its argument is.
      expect(d(['F', ['List', 'x', x2]])).toBe('D(F([x,x^2]), x)');
    });

    test('lists of different lengths: the derivative stays unevaluated', () => {
      expect(d(['g', ['List', 'x', 'y', 'z'], ['List', 'x', 'y']])).toBe(
        'D(g([x,y,z], [x,y]), x)'
      );
    });

    test('another mapped argument that can be a list: unevaluated', () => {
      expect(d(['g', 'L', ['List', 'x', x2]])).toBe('D(g(L, [x,x^2]), x)');
    });

    test('a list at a slot whose elements are lists: unevaluated', () => {
      ce.declare('fl', '(broadcastable<list<number>>) -> number');
      expect(d(['fl', ['List', ['List', 'x', 'x'], ['List', 'x', 'x']]])).toBe(
        'D(fl([[x,x],[x,x]]), x)'
      );
      // `unknown` can hold a list: the evaluation maps one rank only.
      ce.declare('fu', '(broadcastable<unknown>) -> number');
      expect(d(['fu', ['List', ['List', 'x', x2]]])).toBe(
        'D(fu([[x,x^2]]), x)'
      );
    });

    test('a string or a function argument stays whole', () => {
      ce.declare('s', '(string, broadcastable<number>) -> number');
      expect(d(['s', "'tag'", ['List', 'x', x2]])).toBe(
        each(['s', "'tag'", 'x'], ['s', "'tag'", x2])
      );
      ce.declare('fa', '((number) -> number, broadcastable<number>) -> number');
      ce.assign('fa', ce.box(['Function', ['Apply', 'h', 't'], 'h', 't']));
      expect(d(['fa', 'Sin', ['List', 'x', x2]])).toBe(
        '[cos(x),2x * cos(x^2)]'
      );
    });

    test('a scalar argument is unchanged', () => {
      expect(d(['f', x2])).toBe('2x * Apply(Derivative(f, 1), x^2)');
    });
  });

  describe('CE-2588: a host function with a broadcastable parameter', () => {
    /**
     * Inside `D(RA(x), x)`, the variable `x` gets the type of the parameter,
     * `broadcastable<number>`, and so does the body `|x|`. `Abs` maps over a
     * tensor of numbers, so the scalar rule applies: the operand is not a
     * norm. Witness: GitHub #699.
     */
    function hostEngine(sig: string): ComputeEngine {
      const host = new ComputeEngine();
      host.declare('RA', {
        signature: sig,
        evaluate: (ops) => host.function('Abs', [ops[0]]).evaluate(),
      });
      return host;
    }

    function dHost(host: ComputeEngine, json: unknown): string {
      return host
        .box(['D', json, 'x'] as never)
        .evaluate()
        .toString();
    }

    test.each(['(number) -> number', '(broadcastable<number>) -> number'])(
      'the body of %s is differentiated',
      (sig) => {
        const host = hostEngine(sig);
        expect(dHost(host, ['RA', 'x'])).toBe('Sign(x)');
        expect(dHost(host, ['RA', ['Sin', 'x']])).toBe('cos(x) * Sign(sin(x))');
      }
    );

    test('a list argument maps', () => {
      const host = hostEngine('(broadcastable<number>) -> number');
      expect(dHost(host, ['RA', ['List', 'x', x2]])).toBe(
        '[Sign(x),2x * Sign(x^2)]'
      );
    });

    test('|x| next to a broadcastable call', () => {
      expect(d(['Multiply', ['f', 'x'], ['Abs', 'x']])).toBe(
        '|x| * Apply(Derivative(f, 1), x) + Sign(x) * f(x)'
      );
    });

    test('a tuple is a norm, a list maps, and a complex operand stays unevaluated', () => {
      const host = new ComputeEngine();
      host.declare('W', 'broadcastable<complex>');
      expect(dHost(host, ['Abs', ['Multiply', 'W', 'x']])).toBe(
        'D(|W * x|, x)'
      );
      expect(dHost(host, ['Abs', ['List', 'x', x2]])).toBe(
        '[Sign(x),2x * Sign(x^2)]'
      );
      const norm = host.box(['D', ['Abs', ['Tuple', 'x', 2]], 'x']).evaluate();
      expect(norm.subs({ x: 1.5 }).N().re).toBeCloseTo(0.6, 10);
    });
  });
});

describe('cellwise derivatives with unresolved rank', () => {
  test('the square inside the arctangent derivative is cellwise too', () => {
    const ce = new ComputeEngine();
    ce.declare('W', 'any');
    const d = ce.box(['D', ['Arctan', ['Multiply', 't', 'W']], 't']).evaluate();
    ce.assign('W', ce.box(['List', ['List', 1, 2], ['List', 3, 5]]));
    ce.assign('t', 1);
    expect(d.evaluate().toString()).toBe('[[1/2,2/5],[3/10,5/26]]');
  });

  test.each([
    'any',
    'tensor<number>',
    'number | matrix',
    'list',
    'broadcastable<number>',
  ])(
    'a derivative stored before a %s assignment combines corresponding cells',
    (type) => {
      const ce = new ComputeEngine();
      ce.declare('W', type);
      const d = ce.box(['D', ['Sin', ['Multiply', 't', 'W']], 't']).evaluate();
      const m = ce.box(['List', ['List', 1, 2], ['List', 3, 5]]);
      ce.assign('W', m);
      ce.assign('t', 0);
      expect(d.N().toString()).toBe('[[1,2],[3,5]]');
      ce.assign('t', 1);
      const expected = ce.box(['D', ['Sin', ['Multiply', 't', m]], 't']);
      expect(d.N().toString()).toBe(expected.evaluate().N().toString());
    }
  );

  test.each(['2', '[1,2]', '[[1,2],[3,5]]', '[[1,2],[3]]'])(
    'at t = 0 the derivative of sin(t*u) gives u for %s',
    (arg) => {
      const ce = new ComputeEngine();
      const result = executeEpsil(
        ce,
        `function f(u) { D(sin(t*u),t) }\nlet d=f(${arg})\nlet t=0\nd`
      );
      expect(result.value.toString()).toBe(arg);
    }
  );
});

describe('CE-5025: a function applied to each element of a matrix', () => {
  /**
   * The product `f′(g)·g′` of the chain rule is taken element by element. The
   * `Multiply` of two matrices is the matrix product, and `g^2` in a formula
   * such as `1/(1 + g^2)` is the matrix power.
   */

  const run = (source: string): string =>
    String(executeEpsil(new ComputeEngine(), source).value);

  test.each([
    ['sin([[t, 2t], [3t, 5t]])', '[[sin(t),sin(2t)],[sin(3t),sin(5t)]]'],
    [
      'D(sin([[t, 2t], [3t, 5t]]), t)',
      '[[cos(t),2cos(2t)],[3cos(3t),5cos(5t)]]',
    ],
    ['D(ln([[t, 2t], [3t, 5t]]), t)', '[[1 / t,1 / t],[1 / t,1 / t]]'],
    ['D(sin([[t], [2t]]), t)', '[[cos(t)],[2cos(2t)]]'],
    ['D(sin([[t, 2t]]), t)', '[[cos(t),2cos(2t)]]'],
    ['D(sin([t, 2t]), t)', '[cos(t),2cos(2t)]'],
    // The matrix is the value of a sum, a product or a call.
    ['D(sin(t*[[1, 2]] + 1), t)', '[[cos(t + 1),2cos(2t + 1)]]'],
    ['g(x) = [[x, 2x]]; D(sin(g(t)), t)', '[[cos(t),2cos(2t)]]'],
    [
      'h(x: broadcastable<number>) = x^2 + 1; D(h(t*[[1, 2], [3, 5]]), t)',
      '[[2t,8t],[18t,50t]]',
    ],
    // The function is called for each cell, also inside another function.
    [
      'h(x: broadcastable<number>) = x^2; D(sin(h([[t, 2t], [3t, 5t]])), t)',
      '[[2t * cos(t^2),8t * cos(4t^2)],[18t * cos(9t^2),50t * cos(25t^2)]]',
    ],
    ['D(sin([[t, 2], [3]]), t)', '[[cos(t),0],[0]]'],
    ['D(D(sin([[t, 2t]]), t), t)', '[[-sin(t),-4sin(2t)]]'],
    ['D(sin([[1, 2], [3, 4]]), t)', '[[0,0],[0,0]]'],
    // Rows are paired with the elements of a list, as in the quotient.
    ['D([t, t^2] / [[t, 2t], [3t, 5t]], t)', '[[0,0],[1/3,1/5]]'],
    // These products are matrix products.
    ['D([[t, 2t], [3t, 5t]]^2, t)', '[[14t,24t],[36t,62t]]'],
  ])('%s is %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a Matrix literal of LaTeX', () => {
    const ce = new ComputeEngine();
    const d = ce.parse(
      '\\frac{d}{dt}\\sin(\\begin{pmatrix}t&2t\\\\3t&5t\\end{pmatrix})'
    );
    expect(d.evaluate().toString()).toBe(
      '[[cos(t),2cos(2t)],[3cos(3t),5cos(5t)]]'
    );
  });

  const m = 'let m = [[1, 2], [3, 5]]; ';

  test.each([
    ['sin(t*m)', Math.cos(1)],
    ['exp(t*m)', Math.exp(1)],
    ['ln(sin(t*m))', 1 / Math.tan(1)],
  ] as const)('an inferred list has its value in D(%s, t)', (formula, cell) => {
    const ce = new ComputeEngine();
    const d = executeEpsil(ce, m + `D(${formula}, t)`).value;
    expect(d.has('m')).toBe(false);
    ce.assign('t', 1);
    expect(d.N().at(1)?.at(1)?.re).toBeCloseTo(cell, 12);
  });

  test('a declared matrix uses HadamardProduct in the rules of the explanation', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'matrix');
    ce.assign('A', ce.box(['List', ['List', 1, 2], ['List', 3, 5]]));
    for (const f of ['\\sin(tA)', '\\exp(tA)']) {
      const steps = ce.parse(f).explain('D', { variable: 't' }).steps;
      expect(steps.length).toBeGreaterThan(0);
      // The last step gives the value, where `A` has its value.
      const rules = steps.filter((x) => x.id !== 'derivative.simplify');
      expect(rules.length).toBeGreaterThan(0);
      for (const step of rules)
        expect(step.value.toString()).toMatch(/^HadamardProduct\(/);
    }
  });

  test.each(['list', 'list<list<number>>', 'any'])(
    'a %s of uneven rows has the same derivative before and after assignment',
    (type) => {
      const ce = new ComputeEngine();
      ce.declare('W', type);
      const formula = ['Sin', ['Multiply', 't', 'W']] as const;
      const d = () => ce.box(['D', formula, 't']).evaluate();
      const early = d();
      const rows = ce.box(['List', ['List', 1, 2], ['List', 3]]);
      ce.assign('W', rows);
      const late = d();
      const { steps } = ce.box(formula).explain('D', { variable: 't' });
      expect(steps.length).toBeGreaterThan(0);
      ce.assign('t', 1);
      const literal = ce.box(['D', ['Sin', ['Multiply', 't', rows]], 't']);
      const expected = literal.evaluate().N().toString();
      expect(early.N().toString()).toBe(expected);
      expect(late.N().toString()).toBe(expected);
      expect(steps.at(-1)!.value.N().toString()).toBe(expected);
    }
  );

  test('a square in the scalar derivative stays cellwise for a matrix', () => {
    expect(run(m + 'let d = D(arctan(t*m), t); let t = 1; d')).toBe(
      '[[1/2,2/5],[3/10,5/26]]'
    );
  });

  test('a name that holds the matrix is read in any call', () => {
    const h = 'h(x: broadcastable<number>) = x^2 + 1; ';
    expect(run(m + 'D(BesselJ(2, t*m), t)')).toBe(
      run('D(BesselJ(2, [[t, 2t], [3t, 5t]]), t)')
    );
    expect(run(m + 'D(t / m, t)')).toBe('[[1,1/2],[1/3,1/5]]');
    expect(run(m + h + 'D(h(t*m), t)')).toBe('[[2t,8t],[18t,50t]]');
    expect(run(m + h + 'D(sin(h(t*m)), t)')).toBe(
      '[[2t * cos(t^2 + 1),8t * cos(4t^2 + 1)],[18t * cos(9t^2 + 1),50t * cos(25t^2 + 1)]]'
    );
    expect(run(m + h + 'D(t*h(m), t)')).toBe('[[2,5],[10,26]]');
  });

  test('the derivative of each cell equals a central difference', () => {
    const ce = new ComputeEngine();
    const at = (source: string): number[] =>
      executeEpsil(ce, source)
        .value!.N()
        .ops!.flatMap((row) => row.ops!.map((cell) => cell.re));
    const M = '[[t/9, 2t/9], [3t/9, 5t/9]]';
    const calls = [
      `arctan(${M})`,
      `arcsin(${M})`,
      `tanh(${M})`,
      `sqrt(${M})`,
      `Root(${M}, 3)`,
      `2^${M}`,
      `${M}^t`,
      `1/${M}`,
      `${M}/[[t, 1], [t, t^2]]`,
      `Log(${M}, 3)`,
      `BesselJ(2, ${M})`,
      `Gamma(2.5, ${M})`,
      `LambertW(${M})`,
      `sin(cos(${M}))`,
    ];
    calls.forEach((call, i) => {
      executeEpsil(ce, `f${i}(t) = ${call}; d${i}(t) = D(${call}, t)`);
      const derivative = at(`d${i}(1.1)`);
      const above = at(`f${i}(1.1001)`);
      const below = at(`f${i}(1.0999)`);
      expect(derivative.length).toBe(4);
      derivative.forEach((x, k) =>
        expect(x).toBeCloseTo((above[k] - below[k]) / 2e-4, 5)
      );
    });
  });
});
