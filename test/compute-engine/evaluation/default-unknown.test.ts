import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';
import { engine as ce } from '../../utils';

// Operators whose variable may be omitted.
//
// `D` and `Series` read the expression as a function of the one name that it has
// (`docs/SCOPING-MODEL.md`, "Operators that expect a function"). `Solve` follows
// the same rule; its tests live in solve.test.ts.
//
// The polynomial operators infer the variable from the free variables of the input:
// the single one, or `x` when there are several and one of them is `x`. When none can
// be inferred, the expression stays inert.

describe('DEFAULT UNKNOWN INFERENCE', () => {
  describe('D', () => {
    test('one name: the derivative is a function', () => {
      expect(ce.expr(['D', ['Sin', 'y']]).evaluate().json).toEqual([
        'Function',
        ['Block', ['Cos', 'y']],
        'y',
      ]);
    });

    test.each(['a x^2', 'a b^2'])('two names in %s: an error', (latex) => {
      expect(
        ce
          .expr(['D', ce.parse(latex)])
          .evaluate()
          .toString()
      ).toContain('callback-arity');
    });

    test('D(f) of a defined function symbol is not affected', () => {
      ce.pushScope();
      try {
        ce.assign('g_du', ce.parse('t \\mapsto 2t'));
        const e = ce.expr(['D', 'g_du']);
        // The function is an ordinary argument: no variable is inferred.
        expect(e.json).toEqual(['D', 'g_du']);
      } finally {
        ce.popScope();
      }
    });

    test('pipeline: x^2 |> D', () => {
      expect(ce.parse('x^2 \\rhd \\operatorname{D}').evaluate().json).toEqual([
        'Function',
        ['Block', ['Multiply', 2, 'x']],
        'x',
      ]);
    });
  });

  describe('Series', () => {
    test('one name: the series is a function', () => {
      const implicit = ce.expr(['Series', ['Sin', 'y']]).evaluate();
      const explicit = ce.expr(['Series', ['Sin', 'y'], 'y']).evaluate();
      expect(implicit.operator).toBe('Function');
      expect(implicit.op1.op1.json).toEqual(explicit.json);
    });

    test('two names: an error', () => {
      expect(
        ce
          .expr(['Series', ce.parse('a\\sin x')])
          .evaluate()
          .toString()
      ).toContain('callback-arity');
    });
  });

  // The parameter of a literal is its variable: a coefficient is never taken as
  // the variable (CE-4757). The value is a function of that parameter.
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
      expect(lines).toEqual(['(j) => a']);
    });

    test.each([
      ['D(j => 2*j)', '(j) => 2'],
      ['integrate(j => a*j)', '(j) => 1/2 * a * j^2'],
      ['D(j => a*j, j)', 'a'],
      ['let G = 3\nD(j => G*j)', '(j) => 3'],
      ['D(j => a*x*j)', '(j) => a * x'],
      [
        'D((j, k) => a*j*k)',
        'Error(ErrorCode("unexpected-argument", "the function has 2 variables: name one, as in D(f(j, k), j)"))',
      ],
      ['(j => a*j) |> D', '(j) => a'],
      // The derivative of a function is a function: it has no variable `a`.
      [
        'D(D(j => a*j), a)',
        'Error("unexpected-argument", "the operand is a function: write its value, as in `f(a)`, and name `a`")',
      ],
      ['series(j => a*j)', '(j) => a * j'],
      // The expression is not a function, and its one name is `a`.
      [
        'D((t => a*t, t => a*t^2))',
        'Error("unexpected-argument", "the operand is a function: write its value, as in `f(a)`, and name `a`")',
      ],
      ['D((t => a*t, t => a*t^2), t)', '(a, 2a * t)'],
      [
        'D([j => a*j])',
        'Error("unexpected-argument", "the operand is a function: write its value, as in `f(a)`, and name `a`")',
      ],
      ['D(D(j => a*j))', '(j) => 0'],
      ['series(D(j => a*j))', '(j) => a'],
      ['D(a^2 * (t => a*t)(3))(2)', '36'],
    ])('%s', (source, expected) => {
      expect(run(source)).toBe(expected);
    });

    // The formula takes the value of a local or of an index when it leaves the
    // scope of that name.
    test.each([
      ['function g(p) { let q = p; D(j => q*j) }\ng(3)', '(j) => 3'],
      ['function g(p) { let q = p; D(j => q*j) }\ng(j)', '("j_1") => j'],
      [
        'function g(p) { let q = p; D(j => sum(m*q*j, (m, 1, 3))) }\ng(m)',
        '(j) => 6m',
      ],
      [
        'function g(p) { let q = p; integrate(j => q*j) }\ng(3)',
        '(j) => 3/2 * j^2',
      ],
      ['function g(p) { let q = p; series(j => q*j) }\ng(3)', '(j) => 3j'],
      ['[D(j => k*j) for k in 1..2]', '[(j) => 1,(j) => 2]'],
      // `q` is the parameter of `q => [j => q*j]`, and not the local.
      [
        'function g(p) { let q = p; D([j => q*j]) }\ng(3)',
        'Error("unexpected-argument", "the operand is a function: write its value, as in `f(q)`, and name `q`")',
      ],
      ['function g(p) { let q = p; D(D(j => q*j)) }\ng(3)', '(j) => 0'],
      ['[integrate(j => k*j) for k in 1..2]', '[(j) => 1/2 * j^2,(j) => j^2]'],
      [
        'function g(p) { let r = [D(j => p*j*k) for k in 1..2]; r }\ng(k)',
        '[(j) => k,(j) => 2k]',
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
      expect(lines).toEqual(['12', '13', '9', 'a', '9/2 * a', '12']);
    });

    test.each([
      ['series(j => a*j)(3)', '3a'],
      ['D(D(j => a*j))(3)', '0'],
      [
        'D((x, y) => a*x*y)(3, 4)',
        'Error(ErrorCode("unexpected-argument", "the function has 2 variables: name one, as in D(f(x, y), x)"))',
      ],
      [
        'integrate(D(j => a*j), a)(3)',
        'Error("unexpected-argument", "the operand is a function: write its value, as in `f(a)`, and name `a`")',
      ],
      // A list or a dictionary of functions is not a function.
      ['[D(j => a*j)](3)', '[(j) => a]'],
      ['3 |> D(j => a*j)', 'a'],
      // The function is given by its name.
      ['f(j) = 2*j^2\nD(f)(3)', '12'],
      ['f(j) = 2*j^2\nintegrate(f)(3)', '18'],
      ['let f = j => 2*j^2\nseries(f)(3)', '18'],
      ['f(j) = 2*j^2\nD(f, j)(3)', '12'],
      // The coefficient is a parameter, a local or an index.
      ['function g(p) { D(j => p*j)(3) }\ng(5)', '5'],
      ['function g(p) { let q = p; D(j => q*j)(q) }\ng(a)', 'a'],
      ['[integrate(j => k*j)(k) for k in 1..2]', '[1/2,4]'],
      // Written variables, and an expression with no literal, have a value.
      ['D(j => a*j^2, j)(3)', '(_) => Apply((a, j) => 2a * j, 3, _)'],
      ['integrate(j => 2*j, j)(3)', '9'],
      ['integrate(j => 2*j, (j, 0, 1))(3)', '1'],
      ['D(x^2)(3)', '6'],
      // A derivative that already has its argument leaves the shorthand.
      ['(D(j => 2*j)(3) + x)(5)', '7'],
      ['({k: D(j => a*j)})(3)', '{"k" -> (j) => a}'],
      // The parameter of another literal is not a free name.
      ['[D(j => a*j), a => a^2](3)', '[(j) => a,(a) => a^2]'],
      // A free name outside of the derivative is the variable of a shorthand.
      ['(x > 0 && D(j => 2*j) > 1)(-1)', 'False'],
      ['3 |> (x > 5 && D(j => 2*j) > 1)', 'False'],
      ['length([D(j => 2*j)])(3)', '1'],
      ['(x + length([D(j => 2*j)]))(3)', '4'],
      ['5 |> (x + length([D(j => 2*j)]))', '6'],
      ['(if x > 0 { x + 1 } else { D(j => 2*j) })(3)', '4'],
    ])('%s', (source, expected) => {
      expect(run(source)).toBe(expected);
    });

    // The derivative of a function is a function, not a number.
    test.each([
      '(2*D(j => a*j) + 1)(3)',
      'sin(D(j => a*j))(3)',
      '(x^2 + D(j => 2*j))(3)',
      'limit(x^2 + D(j => 2*j), 2)',
      'limit(x^2 + 1 + integrate(j => 2*j), 2)',
    ])('%s is a type error', (source) => {
      const { diagnostics } = executeEpsil(new ComputeEngine(), source);
      expect(JSON.stringify(diagnostics)).toContain('incompatible-type');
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
      ).toBe('[a,a]');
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
