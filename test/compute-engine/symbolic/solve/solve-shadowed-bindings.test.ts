import { ComputeEngine } from '../../../../src/compute-engine';

// CE-1784: in a scope where a user function shadows a library operator
// (`Divide`, `Sqrt`), the solver builds its roots with the library operator,
// and it does not read a call of the user function as the library operator.

type Roots = ReadonlyArray<ReturnType<ComputeEngine['symbol']>> | null;

const jsonOf = (roots: unknown) => (roots as Roots)?.map((r) => r.json) ?? null;

const numbersOf = (roots: unknown) =>
  (roots as Roots)?.map((r) => r.N().re).sort((a, b) => a - b) ?? null;

function withUserFunction<T>(
  ce: ComputeEngine,
  name: string,
  body: unknown,
  f: () => T
): T {
  ce.pushScope();
  try {
    ce.declare(name, 'function');
    ce.assign(name, ce.expr(body as any));
    return f();
  } finally {
    ce.popScope();
  }
}

describe('CE-1784: solve in a scope with a user function of a library name', () => {
  test('a linear equation with a user Divide', () => {
    const ce = new ComputeEngine();
    withUserFunction(ce, 'Divide', ['Function', 1000, 'u', 'v'], () => {
      const eq = ce.expr(['Equal', ['Multiply', 2, 'x'], 3]);
      expect(jsonOf(eq.solve('x'))).toEqual([['Rational', 3, 2]]);
      const eq2 = ce.expr(['Equal', ['Add', ['Multiply', 3, 'x'], 1], 0]);
      expect(jsonOf(eq2.solve('x'))).toEqual([['Rational', -1, 3]]);
    });
    // Outside the scope, the same answer.
    const eq = ce.expr(['Equal', ['Multiply', 2, 'x'], 3]);
    expect(jsonOf(eq.solve('x'))).toEqual([['Rational', 3, 2]]);
  });

  test('a quadratic equation with a user Divide', () => {
    const ce = new ComputeEngine();
    withUserFunction(ce, 'Divide', ['Function', 1000, 'u', 'v'], () => {
      expect(
        numbersOf(ce.expr(['Equal', ['Power', 'x', 2], 2]).solve('x'))
      ).toEqual([-Math.SQRT2, Math.SQRT2]);
      const eq = ce.expr([
        'Equal',
        ['Add', ['Power', 'x', 2], ['Multiply', 3, 'x'], 1],
        0,
      ]);
      const r = (-3 + Math.sqrt(5)) / 2;
      const s = (-3 - Math.sqrt(5)) / 2;
      const roots = numbersOf(eq.solve('x'))!;
      expect(roots[0]).toBeCloseTo(s, 12);
      expect(roots[1]).toBeCloseTo(r, 12);
    });
  });

  test('the roots of a user Sqrt scope are library square roots', () => {
    const ce = new ComputeEngine();
    withUserFunction(ce, 'Sqrt', ['Function', ['Add', 'u', 1], 'u'], () => {
      const roots = numbersOf(
        ce.expr(['Equal', ['Power', 'x', 2], 2]).solve('x')
      );
      expect(roots).toEqual([-Math.SQRT2, Math.SQRT2]);
    });
  });

  test('a call of the user function keeps its value', () => {
    const ce = new ComputeEngine();
    withUserFunction(ce, 'Divide', ['Function', 1000, 'u', 'v'], () => {
      // `Divide(x, 2)` is 1000: the equation `1000 = 3` has no root. The
      // `Solve` operator inlines the call and finds this. `expr.solve()`
      // cannot invert a call of a user function, so it gives no answer
      // (CE-2160), as for a user function `g`.
      const eq = ce.expr(['Equal', ['Divide', 'x', 2], 3]);
      expect(jsonOf(eq.solve('x'))).toBeNull();
      expect(
        ce.box(['Solve', ['Equal', ['Divide', 'x', 2], 3], 'x']).evaluate().json
      ).toEqual(['List']);
    });
    withUserFunction(ce, 'Sqrt', ['Function', ['Add', 'u', 1], 'u'], () => {
      // `Sqrt(x)` is `x + 1`: the root of `Sqrt(x) = 3` in 0..3 is 2.
      expect(
        ce
          .box([
            'Solve',
            ['Equal', ['Sqrt', 'x'], 3],
            ['Element', 'x', ['Range', 0, 3]],
          ])
          .evaluate().json
      ).toEqual(['List', 2]);
    });
  });

  // CE-2160: the rules of the root finder read a head by its name. A call of
  // a user `Sqrt` is a call of a user function that the root finder cannot
  // invert: `expr.solve()` gives no answer, and never the empty list, which
  // states that there is no root.
  test('expr.solve() of a call of a user Sqrt or Sin gives no answer', () => {
    const ce = new ComputeEngine();
    withUserFunction(ce, 'Sqrt', ['Function', ['Add', 'u', 1], 'u'], () => {
      for (const eq of [
        ['Equal', ['Sqrt', 'x'], 3],
        ['Equal', ['Add', ['Sqrt', 'x'], 1], 3],
        ['Equal', ['Multiply', 2, ['Sqrt', 'x']], 'x'],
        ['Equal', ['Multiply', 'x', ['Sqrt', 'x']], 0],
      ])
        expect(jsonOf(ce.expr(eq as any).solve('x'))).toBeNull();
      // The `Solve` operator inlines the call: `x + 1 = 3`.
      expect(
        ce.box(['Solve', ['Equal', ['Sqrt', 'x'], 3], 'x']).evaluate().json
      ).toEqual(['List', 2]);
      // An equation with no call of the user function is solved.
      expect(
        numbersOf(ce.expr(['Equal', ['Power', 'x', 2], 4]).solve('x'))
      ).toEqual([-2, 2]);
    });
    withUserFunction(ce, 'Sin', ['Function', ['Subtract', 'u', 1], 'u'], () => {
      expect(jsonOf(ce.expr(['Equal', ['Sin', 'x'], 0]).solve('x'))).toBeNull();
    });
    // Outside the scope, the library square root.
    expect(jsonOf(ce.expr(['Equal', ['Sqrt', 'x'], 3]).solve('x'))).toEqual([
      9,
    ]);
  });

  // CE-2162: the `Solve` operator inlines the call of the user function, and
  // the reduced equation does not name `Divide`: its roots are built with the
  // library `Divide`. A call that is not inlined (a recursive definition)
  // gives no answer, and never the empty list.
  test('an equation that also calls a user Divide', () => {
    const ce = new ComputeEngine();
    withUserFunction(ce, 'Divide', ['Function', 1000, 'u', 'v'], () => {
      // `Divide(y, 2)` is 1000: `y + 1000 = 1003`
      expect(
        ce
          .box([
            'Solve',
            ['Equal', ['Add', 'y', ['Divide', 'y', 2]], 1003],
            'y',
          ])
          .evaluate().json
      ).toEqual(['List', 3]);
      const eq: any = [
        'Equal',
        ['Add', ['Multiply', 2, 'x'], ['Divide', 'x', 2]],
        1003,
      ];
      expect(ce.box(['Solve', eq, 'x']).evaluate().json).toEqual([
        'List',
        ['Rational', 3, 2],
      ]);
      expect(jsonOf(ce.expr(eq).solve('x'))).toBeNull();
      expect(
        ce
          .box([
            'Solve',
            ['Equal', ['Add', 'y', ['Divide', 'y', 2]], 1003],
            ['Element', 'y', ['Range', 0, 10]],
          ])
          .evaluate().json
      ).toEqual(['List', 3]);
    });
    withUserFunction(
      ce,
      'Divide',
      [
        'Function',
        ['If', ['Greater', 'u', 1e9], ['Divide', 0, 'v'], 1000],
        'u',
        'v',
      ],
      () => {
        // `Divide(1, 2)` is 1000. The call is not inlined by `solve()`, and
        // `Solve` evaluates it.
        const eq: any = [
          'Equal',
          ['Add', ['Multiply', 2, 'x'], ['Divide', 1, 2]],
          1003,
        ];
        expect(jsonOf(ce.expr(eq).solve('x'))).toBeNull();
        expect(ce.box(['Solve', eq, 'x']).evaluate().json).toEqual([
          'List',
          ['Rational', 3, 2],
        ]);
      }
    );
  });

  test('a user variable with a library name keeps its binding in Solve', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    try {
      ce.declare('D', 'real');
      ce.declare('N', 'real');
      // `D` and `N` are library functions; here they are user variables.
      expect(
        ce.box(['Solve', ['Equal', ['Add', 'x', 'D'], 3], 'x']).evaluate().json
      ).toEqual(['List', ['Add', ['Negate', 'D'], 3]]);
      expect(
        ce.box(['Solve', ['Equal', ['Multiply', 2, 'N'], 3], 'N']).evaluate()
          .json
      ).toEqual(['List', ['Rational', 3, 2]]);
    } finally {
      ce.popScope();
    }
  });

  test('a user value of Pi in the equation keeps its value', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    try {
      ce.declare('Pi', { value: 3 });
      expect(jsonOf(ce.expr(['Equal', 'x', 'Pi']).solve('x'))).toEqual([3]);
      expect(
        ce.box(['Solve', ['Equal', 'x', ['Evaluate', 'Pi']], 'x']).evaluate()
          .json
      ).toEqual(['List', 3]);
      // The root 3 is not in [0, 2]
      expect(
        ce
          .function('Solve', [
            ce.expr(['Equal', 'x', ['Evaluate', 'Pi']]),
            ce.expr(['Element', 'x', ['Interval', 0, 2]]),
          ])
          .evaluate().json
      ).toEqual(['List']);
    } finally {
      ce.popScope();
    }
  });

  test('the Solve operator with a user Divide', () => {
    const ce = new ComputeEngine();
    withUserFunction(ce, 'Divide', ['Function', 1000, 'u', 'v'], () => {
      expect(
        ce.box(['Solve', ['Equal', ['Multiply', 2, 'x'], 3], 'x']).evaluate()
          .json
      ).toEqual(['List', ['Rational', 3, 2]]);
      expect(
        ce
          .box([
            'Solve',
            ['Equal', ['Multiply', 2, 'x'], 4],
            ['Element', 'x', 'Integers'],
          ])
          .evaluate().json
      ).toEqual(['List', 2]);
      // A transformer head is reduced before the equation is solved
      expect(
        ce
          .box(['Solve', ['Equal', ['Simplify', ['Multiply', 2, 'x']], 3], 'x'])
          .evaluate().json
      ).toEqual(['List', ['Rational', 3, 2]]);
      expect(
        ce.parse('\\operatorname{Solve}(2x=3, x)').evaluate().json
      ).toEqual(['List', ['Rational', 3, 2]]);
    });
  });

  test('a system with a user Divide', () => {
    const ce = new ComputeEngine();
    withUserFunction(ce, 'Divide', ['Function', 1000, 'u', 'v'], () => {
      const sol = ce
        .expr([
          'List',
          ['Equal', ['Add', 'x', 'y'], 3],
          ['Equal', ['Subtract', 'x', 'y'], 2],
        ])
        .solve(['x', 'y']) as Record<string, { json: unknown }>;
      expect(sol.x.json).toEqual(['Rational', 5, 2]);
      expect(sol.y.json).toEqual(['Rational', 1, 2]);
    });
  });

  test('a call of the user function held by a lazy operator keeps its value', () => {
    const ce = new ComputeEngine();
    withUserFunction(ce, 'Divide', ['Function', 1000, 'u', 'v'], () => {
      // `Simplify(Divide(x, 2))` is 1000: `1000 = 3` has no root (not `6`)
      expect(
        ce
          .box(['Solve', ['Equal', ['Simplify', ['Divide', 'x', 2]], 3], 'x'])
          .evaluate().json
      ).toEqual(['List']);
      // An equation with the topic `_` is solved in the current scope
      expect(
        ce
          .box([
            'Apply',
            ['Function', ['Solve', ['Equal', ['Divide', '_', 2], 3]], '_'],
            'x',
          ])
          .evaluate().json
      ).not.toEqual(['List', 6]);
    });
  });

  test('an unknown with a library name keeps its declared type', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    try {
      ce.declare('Pi', 'complex');
      // Three roots: the real cube root of 2 and two complex roots
      const roots = ce.expr(['Equal', ['Power', 'Pi', 3], 2]).solve('Pi');
      expect((roots as unknown[]).length).toBe(3);
    } finally {
      ce.popScope();
    }
  });
});
