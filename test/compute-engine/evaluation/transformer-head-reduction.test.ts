import { ComputeEngine } from '../../../src/compute-engine';
import '../../utils'; // For snapshot serializers

// A structural algorithm that holds its expression operand (Solve, Integrate,
// Limit) must reduce a transformer head (Simplify, Expand, Factor, …) before
// running: `Solve(Simplify(eq), x)` means "simplify, then solve", not "solve
// an expression whose operator is Simplify" (which finds no roots). This is
// how a multi-stage pipeline (`expr |> Simplify |> Solve`) reaches the
// algorithm. (Tycho 0.72.0 report, open item 7.)
//
// Blanket evaluation would be unsound: an `Equal` collapses to a boolean, and
// assigned symbol values would substitute into the unknown. Only the curated
// transformer heads are reduced — see `reduceTransformerHead()` in
// boxed-expression/utils.ts.

const ce = new ComputeEngine();

describe('Transformer-head reduction in hold operators', () => {
  describe('Solve', () => {
    test('Solve(Simplify(expr), x) solves the simplified expression', () => {
      const e = ce.box([
        'Solve',
        ['Simplify', ['Add', ['Power', 'x', 2], ['Multiply', 2, 'x'], 1]],
        'x',
      ]);
      expect(e.evaluate().json).toEqual(['List', -1]);
    });

    test('the pipeline `expr |> Simplify |> Solve` (Tycho repro)', () => {
      const e = ce.parse(
        'x^2+2x+1\\rhd\\operatorname{Simplify}\\rhd\\operatorname{Solve}'
      );
      expect(e.evaluate().json).toEqual(['List', -1]);
    });

    test('Solve(Expand(product), x) solves the expanded polynomial', () => {
      const e = ce.box([
        'Solve',
        ['Expand', ['Multiply', ['Add', 'x', 1], ['Add', 'x', 2]]],
        'x',
      ]);
      expect(e.evaluate().json).toEqual(['List', -1, -2]);
    });

    test('an Equal equation still solves (no relational collapse)', () => {
      const e = ce.box(['Solve', ['Equal', ['Power', 'x', 2], 1], 'x']);
      expect(e.evaluate().json).toEqual(['List', 1, -1]);
    });

    test('unknown inference still works through a transformer head', () => {
      const e = ce.box(['Solve', ['Simplify', ['Add', ['Power', 'x', 2], -4]]]);
      expect(e.evaluate().json).toEqual(['List', 2, -2]);
    });
  });

  describe('Integrate', () => {
    test('∫ Simplify(x²) dx integrates the simplified integrand', () => {
      const e = ce.box(['Integrate', ['Simplify', ['Power', 'x', 2]], 'x']);
      expect(e.evaluate().json).toEqual([
        'Multiply',
        ['Rational', 1, 3],
        ['Power', 'x', 3],
      ]);
    });

    test('plain and nested definite integrals are unchanged', () => {
      expect(ce.parse('\\int_0^1 x^2 dx').evaluate().json).toEqual([
        'Rational',
        1,
        3,
      ]);
      expect(
        ce.parse('\\int_0^1\\int_3^4 xy\\,dx\\,dy').evaluate().json
      ).toEqual(['Rational', 7, 4]);
    });
  });

  describe('Limit', () => {
    test('Limit(Simplify(sin x / x), 0) computes the limit', () => {
      const e = ce.box([
        'Limit',
        ['Simplify', ['Divide', ['Sin', 'x'], 'x']],
        0,
      ]);
      expect(e.evaluate().json).toEqual(1);
    });

    test('plain limit is unchanged', () => {
      expect(
        ce.parse('\\lim_{x\\to 0}\\frac{\\sin x}{x}').evaluate().json
      ).toEqual(1);
    });
  });

  // CE-1640
  describe('D', () => {
    const square = ['Power', ['Add', 'x', 1], 2];

    test('D(Expand((x + 1)²), x) differentiates the expanded expression', () => {
      const e = ce.box(['D', ['Expand', square], 'x']);
      expect(e.evaluate().json).toEqual(['Add', ['Multiply', 2, 'x'], 2]);
    });

    test('D(Simplify((x + 1)²), x) differentiates the simplified expression', () => {
      const e = ce.box(['D', ['Simplify', square], 'x']);
      expect(e.evaluate().json).toEqual(['Add', ['Multiply', 2, 'x'], 2]);
    });

    test('the derivative of a transformer call parsed from LaTeX', () => {
      const e = ce.parse('\\frac{d}{dx}\\operatorname{Expand}((x+1)^2)');
      expect(e.evaluate().json).toEqual(['Add', ['Multiply', 2, 'x'], 2]);
    });

    test('an Abs that the transformer adds is not differentiated', () => {
      const e = ce.box(['D', ['Simplify', ['Sqrt', ['Power', 'x', 2]]], 'x']);
      expect(e.evaluate().operator).toEqual('D');
    });

    test('a transformer call inside a product follows the product rule', () => {
      const e = ce.box([
        'D',
        ['Multiply', 'x', ['Factor', ['Add', ['Power', 'x', 2], -1]]],
        'x',
      ]);
      // 2x² + (x − 1)(x + 1) = 3x² − 1
      expect(e.evaluate().toString()).toEqual('2x^2 + (x - 1) * (x + 1)');
    });

    test('the variable of differentiation stays symbolic when it has a value', () => {
      const ce2 = new ComputeEngine();
      ce2.assign('x', 5);
      const e = ce2.box(['D', ['Expand', square], 'x']);
      expect(e.evaluate().json).toEqual(['Add', ['Multiply', 2, 'x'], 2]);
    });

    test('the second derivative of a transformer call', () => {
      const e = ce.box(['D', ['Expand', square], 'x', 'x']);
      expect(e.evaluate().json).toEqual(2);
    });
  });

  // The reduction evaluates a transformer in the scope of the block that
  // holds it, and rebuilds the block on its own scope: the statement then
  // reads the local of the block (CE-2766).
  describe('A transformer in a statement of a block', () => {
    const block = (statement: unknown) => [
      'Block',
      ['Declare', 'a', "'integer'"],
      ['Assign', 'a', 3],
      statement,
    ];

    test('an integral reads the local of the block', () => {
      const e = ce.box([
        'Integrate',
        ['Multiply', 'x', ['Evaluate', block(['Expand', ['Multiply', 2, 'a']])]],
        'x',
      ]);
      expect(e.evaluate().json).toEqual(['Multiply', 3, ['Power', 'x', 2]]);
    });

    test('a limit reads the local of the block when the variable has a value', () => {
      const ce2 = new ComputeEngine();
      ce2.assign('x', 5);
      const e = ce2.box([
        'Limit',
        block(['Expand', ['Multiply', 'a', 'x', ['Add', 'x', 1]]]),
        'x',
        1,
      ]);
      expect(e.evaluate().json).toEqual(6);
    });

    test('a limit reads the local of the block next to an inlined call', () => {
      const ce2 = new ComputeEngine();
      ce2
        .box(['Assign', 'c0', ['Function', ['Multiply', 7, 'a'], 'a']])
        .evaluate();
      const e = ce2.box([
        'Limit',
        [
          'Block',
          ['Declare', 'c', "'integer'"],
          ['Assign', 'c', 5],
          ['Add', ['Multiply', 'c', ['Power', 'x', 2]], ['c0', 1]],
        ],
        'x',
        1,
      ]);
      expect(e.evaluate().json).toEqual(12);
    });

    test('the block that Expand returns keeps its local', () => {
      const ce2 = new ComputeEngine();
      ce2.assign('k', 2);
      const e = ce2.box([
        'Expand',
        [
          'Block',
          ['Declare', 'j', "'integer'"],
          ['Assign', 'j', 5],
          ['Multiply', 'j', 'k', 'x'],
        ],
      ]);
      expect(e.evaluate().evaluate().json).toEqual(['Multiply', 10, 'x']);
    });

    test('a transformer in the initial value of a local is evaluated by the block', () => {
      const ce2 = new ComputeEngine();
      ce2.assign('t', 4);
      const e = ce2.box([
        'Integrate',
        [
          'Multiply',
          'x',
          [
            'Block',
            ['Declare', 'u', "'integer'", ['Evaluate', ['Expand', ['Multiply', 2, 't']]]],
            'u',
          ],
        ],
        'x',
      ]);
      // The local `u` is 2 × 4 = 8, and ∫ 8x dx = 4x²
      expect(e.evaluate().json).toEqual(['Multiply', 4, ['Power', 'x', 2]]);
    });

    test('a transformer under the index of a sum reads the index', () => {
      const e = ce.box([
        'Integrate',
        [
          'Sum',
          ['Expand', ['Power', ['Add', 'n', 'x'], 2]],
          ['Limits', 'n', 1, 3],
        ],
        'x',
      ]);
      // ∫ Σₙ (n + x)² dx = x³ + 6x² + 14x
      expect(e.evaluate().json).toEqual([
        'Add',
        ['Power', 'x', 3],
        ['Multiply', 6, ['Power', 'x', 2]],
        ['Multiply', 14, 'x'],
      ]);
    });
  });
});
