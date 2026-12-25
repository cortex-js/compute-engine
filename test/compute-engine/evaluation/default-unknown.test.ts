import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';
import { engine as ce } from '../../utils';

// Operators whose variable/unknown argument may be omitted. The default is
// inferred from the input's free variables: the single free variable, or `x`
// when there are several free variables and one of them is `x`. When no
// default can be inferred, the expression stays inert (no guessing).
//
// `Solve` follows the same rule; its tests live in solve.test.ts.

describe('DEFAULT UNKNOWN INFERENCE', () => {
  describe('D', () => {
    test('single free variable', () => {
      expect(ce.expr(['D', ['Sin', 'y']]).evaluate().json).toEqual([
        'Cos',
        'y',
      ]);
    });

    test('several free variables: defaults to x', () => {
      const implicit = ce.expr(['D', ce.parse('a x^2')]).evaluate();
      const explicit = ce.expr(['D', ce.parse('a x^2'), 'x']).evaluate();
      expect(implicit.isSame(explicit)).toBe(true);
    });

    test('no default (several free variables, none named x): stays inert', () => {
      const e = ce.expr(['D', ce.parse('a b^2')]);
      expect(e.operator).toBe('D');
      expect(e.nops).toBe(1);
    });

    test('D(f) of a defined function symbol is not affected', () => {
      ce.pushScope();
      try {
        ce.assign('g_du', ce.parse('t \\mapsto 2t'));
        const e = ce.expr(['D', 'g_du']);
        // Same shape as before the default-variable feature: the function
        // symbol is applied, no inferred variable is injected.
        expect(e.json).toEqual(['D', ['g_du']]);
      } finally {
        ce.popScope();
      }
    });

    test('pipeline: x^2 |> D', () => {
      expect(ce.parse('x^2 \\rhd \\operatorname{D}').evaluate().json).toEqual([
        'Multiply',
        2,
        'x',
      ]);
    });
  });

  describe('Series', () => {
    test('single free variable', () => {
      const implicit = ce.expr(['Series', ['Sin', 'y']]).evaluate();
      const explicit = ce.expr(['Series', ['Sin', 'y'], 'y']).evaluate();
      expect(implicit.isSame(explicit)).toBe(true);
    });

    test('several free variables: defaults to x', () => {
      const implicit = ce.expr(['Series', ce.parse('a\\sin x')]).evaluate();
      const explicit = ce
        .expr(['Series', ce.parse('a\\sin x'), 'x'])
        .evaluate();
      expect(implicit.isSame(explicit)).toBe(true);
    });
  });

  // The parameter of a literal is its variable: a coefficient is never taken as
  // the variable, and the operator stays unevaluated (CE-4757).
  describe('a function literal with no variable written', () => {
    const run = (source: string): string => {
      const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
      expect(diagnostics).toEqual([]);
      return String(value);
    };

    test('the derivative of a literal with a coefficient, as printed', () => {
      const lines: string[] = [];
      const engine = new ComputeEngine();
      engine.effects = {
        console: {
          log: (line) => void lines.push(line),
          readLine: () => undefined,
        },
      };
      const { diagnostics } = executeEpsil(engine, 'print(D(j => a*j))');
      expect(diagnostics).toEqual([]);
      expect(lines).toEqual(['D((j) => a * j)']);
    });

    test.each([
      ['D(j => 2*j)', 'D((j) => 2j)'],
      ['integrate(j => a*j)', 'int(a * j dj)'],
      ['D(j => a*j, j)', 'a'],
      ['let G = 3\nD(j => G*j)', 'D((j) => G * j)'],
      ['D(j => a*x*j)', 'D((j) => a * j * x)'],
      ['D((j, k) => a*j*k)', 'D((j, k) => a * j * k)'],
      ['(j => a*j) |> D', 'D((j) => a * j)'],
      ['D(D(j => a*j), a)', 'D(D((j) => a * j), a)'],
      ['series(j => a*j)', 'Series((j) => a * j)'],
      ['D((t => a*t, t => a*t^2))', 'D(((t) => a * t, (t) => a * t^2))'],
      ['D((t => a*t, t => a*t^2), t)', '(a, 2a * t)'],
      ['D([j => a*j])', 'D([(j) => a * j])'],
      ['D(D(j => a*j))', 'D(D((j) => a * j))'],
      ['series(D(j => a*j))', 'Series(D((j) => a * j))'],
      // A literal that is an argument of the formula leaves the choice.
      ['D(a^2 * (t => a*t)(3))', '9a^2'],
    ])('%s', (source, expected) => {
      expect(run(source)).toBe(expected);
    });

    // The formula takes the value of a local or of an index when it leaves the
    // scope of that name.
    test.each([
      ['function g(p) { let q = p; D(j => q*j) }\ng(3)', 'D((j) => 3j)'],
      [
        'function g(p) { let q = p; D(j => q*j) }\ng(j)',
        'D(("j_1") => j * "j_1")',
      ],
      [
        'function g(p) { let q = p; D(j => sum(m*q*j, (m, 1, 3))) }\ng(m)',
        'D((j) => sum_(m_1=1)^(3)(j * m * "m_1"))',
      ],
      ['function g(p) { let q = p; integrate(j => q*j) }\ng(3)', 'int(3j dj)'],
      [
        'function g(p) { let q = p; series(j => q*j) }\ng(3)',
        'Series((j) => 3j)',
      ],
      ['[D(j => k*j) for k in 1..2]', '[D((j) => j),D((j) => 2j)]'],
      ['function g(p) { let q = p; D([j => q*j]) }\ng(3)', 'D([(j) => 3j])'],
      ['function g(p) { let q = p; D(D(j => q*j)) }\ng(3)', 'D(D((j) => 3j))'],
      ['[integrate(j => k*j) for k in 1..2]', '[int(j dj),int(2j dj)]'],
      [
        'function g(p) { let r = [D(j => p*j*k) for k in 1..2]; r }\ng(k)',
        '[D((j) => j * k),D((j) => 2j * k)]',
      ],
    ])('%s', (source, expected) => {
      expect(run(source)).toBe(expected);
    });

    // The application keeps its argument, and never puts it in place of a
    // coefficient (CE-4759).
    test('an application, as printed', () => {
      const lines: string[] = [];
      const engine = new ComputeEngine();
      engine.effects = {
        console: {
          log: (line) => void lines.push(line),
          readLine: () => undefined,
        },
      };
      const { diagnostics } = executeEpsil(
        engine,
        `print(D(j => 2*j^2)(3))
print(D(j => 2*j^2)(3) + 1)
print(integrate(j => 2*j)(3))
print(D(j => a*j)(3))
print(integrate(j => a*j)(3))
print(D(j => 2*j^2, j)(3))`
      );
      expect(diagnostics).toEqual([]);
      expect(lines).toEqual([
        'Apply(D((j) => 2j^2), 3)',
        'Apply(D((j) => 2j^2), 3) + 1',
        'Apply(int(2j dj), 3)',
        'Apply(D((j) => a * j), 3)',
        'Apply(int(a * j dj), 3)',
        '12',
      ]);
    });

    test.each([
      ['series(j => a*j)(3)', 'Apply(Series((j) => a * j), 3)'],
      ['D(D(j => a*j))(3)', 'Apply(D(D((j) => a * j)), 3)'],
      ['D((x, y) => a*x*y)(3, 4)', 'Apply(D((x, y) => a * x * y), 3, 4)'],
      // The derivative is a part of the expression that is applied.
      ['(2*D(j => a*j) + 1)(3)', 'Apply(2D((j) => a * j) + 1, 3)'],
      ['D(D(j => a*j), a)(3)', 'Apply(D(D((j) => a * j), a), 3)'],
      ['integrate(D(j => a*j), a)(3)', 'Apply(int(D((j) => a * j) da), 3)'],
      ['sin(D(j => a*j))(3)', 'Apply(sin(D((j) => a * j)), 3)'],
      ['[D(j => a*j)](3)', 'Apply([D((j) => a * j)], 3)'],
      ['3 |> D(j => a*j)', 'Apply(D((j) => a * j), 3)'],
      // The function is given by its name.
      ['f(j) = 2*j^2\nD(f)(3)', 'Apply(D(f()), 3)'],
      ['f(j) = 2*j^2\nintegrate(f)(3)', 'Apply(int(f), 3)'],
      ['let f = j => 2*j^2\nseries(f)(3)', 'Apply(Series(f), 3)'],
      ['f(j) = 2*j^2\nD(f, j)(3)', '12'],
      // The coefficient is a parameter, a local or an index.
      ['function g(p) { D(j => p*j)(3) }\ng(5)', 'Apply(D((j) => 5j), 3)'],
      [
        'function g(p) { let q = p; D(j => q*j)(q) }\ng(a)',
        'Apply(D((j) => a * j), a)',
      ],
      [
        '[integrate(j => k*j)(k) for k in 1..2]',
        '[Apply(int(j dj), 1),Apply(int(2j dj), 2)]',
      ],
      // Written variables, and an expression with no literal, have a value.
      ['D(j => a*j^2, j)(3)', '(_) => Apply((a, j) => 2a * j, 3, _)'],
      ['integrate(j => 2*j, j)(3)', '9'],
      ['integrate(j => 2*j, (j, 0, 1))(3)', '1'],
      ['D(x^2)(3)', '6'],
      // A derivative that already has its argument leaves the shorthand.
      ['(D(j => 2*j)(3) + x)(5)', 'Apply(D((j) => 2j), 3) + 5'],
      ['floor(D(j => a*j))(3)', 'Apply(floor(D((j) => a * j)), 3)'],
      ['({k: D(j => a*j)})(3)', 'Apply({"k" -> D((j) => a * j)}, 3)'],
      // The parameter of another literal is not a free name.
      ['[D(j => a*j), a => a^2](3)', 'Apply([D((j) => a * j),(a) => a^2], 3)'],
      // A free name outside of the derivative is the variable of a shorthand.
      ['(x^2 + D(j => 2*j))(3)', 'D((j) => 2j) + 9'],
      ['(x > 0 && D(j => 2*j) > 1)(-1)', 'False'],
      ['3 |> (x > 5 && D(j => 2*j) > 1)', 'False'],
      ['(x * D(j => 2*j))(0)', '0'],
      ['integrate(x + D(j => 2*j), x)(3)', '3D((j) => 2j) + 9/2'],
      ['length([D(j => 2*j)])(3)', '1'],
      ['(x + length([D(j => 2*j)]))(3)', '4'],
      ['5 |> (x + length([D(j => 2*j)]))', '6'],
      ['(if x > 0 { x + 1 } else { D(j => 2*j) })(3)', '4'],
      // The formula of a limit is not applied: its variable is `x`.
      ['limit(x^2 + D(j => 2*j), 2)', 'D((j) => 2j) + 4'],
      ['limit(x^2 + 1 + integrate(j => 2*j), 2)', 'int(2j dj) + 5'],
    ])('%s', (source, expected) => {
      expect(run(source)).toBe(expected);
    });

    test('a long list with no derivative is applied as before', () => {
      const engine = new ComputeEngine();
      const list = ['List', ...Array.from({ length: 150_000 }, (_, i) => i)];
      const value = engine.expr(['Apply', list, 3] as any).evaluate();
      expect(value.operator).toBe('List');
    });

    test('a map applies the derivative to each element', () => {
      const engine = new ComputeEngine();
      const literal = ['Function', ['Multiply', 'a', 'j'], 'j'];
      expect(
        String(engine.expr(['Map', ['D', literal], ['List', 1, 2]]).evaluate())
      ).toBe('[Apply(D((j) => a * j), 1),Apply(D((j) => a * j), 2)]');
    });

    test('the MathJSON form writes no variable', () => {
      const literal = ['Function', ['Multiply', 'a', 'j'], 'j'];
      const engine = new ComputeEngine();
      expect(engine.expr(['D', literal]).nops).toBe(1);
      expect(engine.function('D', [engine.expr(literal)]).nops).toBe(1);
      expect(engine.expr(['Series', literal]).nops).toBe(1);
    });
  });

  describe('polynomial operators', () => {
    test('PolynomialDegree', () => {
      expect(
        ce.expr(['PolynomialDegree', ce.parse('y^3+2y')]).evaluate().re
      ).toBe(3);
    });

    test('CoefficientList prefers x among several free variables', () => {
      expect(
        ce.expr(['CoefficientList', ce.parse('a x^2 + b')]).evaluate().json
      ).toEqual(['List', 'a', 0, 'b']);
    });

    test('PolynomialQuotient infers from both operands', () => {
      expect(
        ce
          .expr(['PolynomialQuotient', ce.parse('y^3-1'), ce.parse('y-1')])
          .evaluate().json
      ).toEqual(['Add', ['Power', 'y', 2], 'y', 1]);
    });

    test('PolynomialRemainder', () => {
      expect(
        ce
          .expr(['PolynomialRemainder', ce.parse('x^3+2x+1'), ce.parse('x+1')])
          .evaluate().re
      ).toBe(-2);
    });

    test('PolynomialGCD', () => {
      expect(
        ce
          .expr(['PolynomialGCD', ce.parse('y^2-1'), ce.parse('y-1')])
          .evaluate().json
      ).toEqual(['Add', 'y', -1]);
    });

    test('Resultant', () => {
      expect(
        ce.expr(['Resultant', ce.parse('x^2-1'), ce.parse('x-1')]).evaluate().re
      ).toBe(0);
    });

    test('Cancel', () => {
      expect(
        ce.expr(['Cancel', ce.parse('\\frac{y^2-1}{y-1}')]).evaluate().json
      ).toEqual(['Add', 'y', 1]);
    });

    test('Apart (pipeline form)', () => {
      const implicit = ce
        .parse('\\frac{1}{(y+1)(y+2)} \\rhd \\operatorname{Apart}')
        .evaluate();
      const explicit = ce
        .expr(['PartialFraction', ce.parse('\\frac{1}{(y+1)(y+2)}'), 'y'])
        .evaluate();
      expect(implicit.isSame(explicit)).toBe(true);
    });

    test('PolynomialRoots', () => {
      const r = ce.expr(['PolynomialRoots', ce.parse('y^2-5y+6')]).evaluate();
      expect(r.operator).toBe('Set');
      expect(r.ops!.map((x) => x.re).sort()).toEqual([2, 3]);
    });

    test('Discriminant', () => {
      expect(
        ce.expr(['Discriminant', ce.parse('y^2-5y+6')]).evaluate().re
      ).toBe(1);
    });

    test('no default: stays inert', () => {
      const e = ce.expr(['PolynomialDegree', ce.parse('a b^2')]).evaluate();
      expect(e.operator).toBe('PolynomialDegree');
    });
  });

  // The pipe topic placeholder `_` is never a valid inferred unknown. In a
  // deferred prefix-pipeline stage
  // (`\rhd Solve` → `Function(Pipe(_, Solve), _)`)
  // the operand IS the placeholder at canonicalization time; inferring it
  // baked `_` into the unknown slot, so applying the stage computed
  // `Solve(expr, expr)` → `[0]` while the infix spelling returned `[-1]`.
  // Inference is deferred: canonicalization keeps the arity-1 form, and
  // `Solve` re-infers at evaluation once the topic value is bound.
  // (Tycho 0.72.0 report: "Prefix pipeline: unknown-inference binds to the
  // topic placeholder".)
  describe('pipe topic placeholder `_` defers inference', () => {
    const quad = ['Add', ['Power', 'x', 2], ['Multiply', 2, 'x'], 1];

    test('Solve(_) stays arity-1 (minimal repro)', () => {
      expect(ce.box(['Solve', '_']).json).toEqual(['Solve', '_']);
    });

    test('the prefix stage keeps a deferred body', () => {
      expect(ce.parse('\\rhd\\operatorname{Solve}').json).toEqual([
        'Function',
        ['Block', ['Pipe', '_', 'Solve']],
        '_',
      ]);
    });

    test('applying the prefix stage agrees with the infix spelling', () => {
      const stage = ce.parse('\\rhd\\operatorname{Solve}').json;
      const applied = ce.box(['Apply', stage, quad]).evaluate();
      expect(applied.json).toEqual(['List', -1]);
      expect(
        ce.parse('x^2+2x+1\\rhd\\operatorname{Solve}').evaluate().json
      ).toEqual(['List', -1]);
    });

    test('a hand-built deferred lambda works too', () => {
      const applied = ce
        .box(['Apply', ['Function', ['Solve', '_'], '_'], quad])
        .evaluate();
      expect(applied.json).toEqual(['List', -1]);
    });

    test('an unapplied Solve(_) evaluates to itself (inert)', () => {
      expect(ce.box(['Solve', '_']).evaluate().json).toEqual(['Solve', '_']);
    });

    test('D(_) no longer bakes the placeholder into the variable slot', () => {
      const e = ce.box(['D', '_']);
      // Previously canonicalized to D(_, _) — the derivative of the topic
      // with respect to itself. The exact deferred shape is unimportant;
      // what must not come back is `_` in the variable slot.
      expect((e.json as any[])[2]).not.toEqual('_');
    });
  });
});
