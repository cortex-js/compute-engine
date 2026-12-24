import { ComputeEngine } from '../../../../src/compute-engine';
import type {
  Expression,
  MathJsonExpression,
} from '../../../../src/compute-engine';

// `expr.explain('solve').result` holds the roots that `expr.solve()` returns,
// and is the unevaluated `Solve` when `solve()` returns `null`. Both use
// `rootsOfEquation()` (`solve-domain.ts`).

type Setup = (ce: ComputeEngine) => void;
type Input = string | MathJsonExpression;

const none: Setup = () => {};
const real: Setup = (ce) => ce.declare('x', 'real');
const integer: Setup = (ce) => ce.declare('x', 'integer');
const positive: Setup = (ce) => ce.assume(ce.box(['Greater', 'x', 0]));

const formula: Setup = (ce) => ce.assign('G', ce.parse('2x^2'));
const userDivide: Setup = (ce) =>
  ce.assign('Divide', ce.box(['Function', ['Add', 'a', 'b'], 'a', 'b']));

function box(ce: ComputeEngine, input: Input): Expression {
  return typeof input === 'string' ? ce.parse(input) : ce.box(input);
}

/** The answers of the two routes, each in an engine of its own. */
function answers(setup: Setup, input: Input) {
  const solving = new ComputeEngine();
  setup(solving);
  const roots = box(solving, input).solve(
    'x'
  ) as null | ReadonlyArray<Expression>;

  const explaining = new ComputeEngine();
  setup(explaining);
  const result = box(explaining, input).explain('solve', {
    variable: 'x',
  }).result;

  return {
    solve: roots === null ? null : roots.map((root) => root.json),
    explain:
      result.operator === 'Solve'
        ? null
        : (result as Expression & { ops: Expression[] }).ops.map(
            (root) => root.json
          ),
  };
}

describe('explain("solve") gives the roots of solve()', () => {
  test.each<[string, Setup, Input]>([
    // Each root is an answer.
    ['no declaration', none, 'x^2=4'],
    ['no declaration', none, 'x^2+bx+c=0'],
    // The unknown is real, and the root is real for some values of `a`.
    ['real', real, 'x^2=a'],
    ['real', real, 'x^2+1=0'],
    ['real', real, '(x-1)(x-a)=0'],
    // The type and the assumptions remove roots.
    ['integer', integer, '2x^2-3x+1=0'],
    ['x > 0', positive, 'x^2=4'],
    ['x > 0', positive, 'x^2=a'],
    // An assumption removes the principal root of a periodic family.
    ['x > 0', positive, '\\cos(x)=1'],
    ['x > 0', positive, '\\sin(x)=-1'],
    // One root of each periodic family.
    ['no declaration', none, '\\sin(x)=-1'],
    ['no declaration', none, '\\sin^2(x)=1'],
    // A part of the roots, or no root that the solver can find.
    ['no declaration', none, '(x-2)(x+e^x)=0'],
    ['no declaration', none, 'e^x=x+2'],
    // No root, and an identity.
    ['no declaration', none, '\\frac{1}{x}=0'],
    ['no declaration', none, 'x=x'],
    // Alternatives.
    ['no declaration', none, 'x^2=4\\lor x=2'],
    ['no declaration', none, 'x=1\\lor e^x=x+2'],
    ['no declaration', none, 'x=1\\lor(x=2\\land 2x=4)'],
    // A value that holds the unknown.
    ['G := 2x^2', formula, 'G+x=3'],
    ['G := 2x^2', formula, 'G+x=3\\lor x=5'],
    ['no declaration', none, 'x=\\sum_{x=1}^{3}x'],
    // A user function with the name of a library function.
    ['a user Divide', userDivide, ['Equal', ['Multiply', 2, 'x'], 3]],
    // Congruences and residue classes.
    ['no declaration', none, ['Congruent', ['Multiply', 3, 'x'], 2, 7]],
    ['no declaration', none, ['Congruent', ['Multiply', 4, 'x'], 1, 2]],
    ['x > 0', positive, ['Congruent', 'x', 2, 5]],
    ['no declaration', none, ['Equal', 'x', ['ResidueClass', 2, 7]]],
    // A symbol or a number `f` is the equation `f = 0`.
    ['no declaration', none, 'x'],
    ['x > 0', positive, 'x'],
    ['no declaration', none, 'a'],
    ['no declaration', none, 3],
    ['no declaration', none, 0],
  ])('%s: %j', (_name, setup, input) => {
    const { solve, explain } = answers(setup, input);
    expect(explain).toEqual(solve);
  });
});

describe('answers of solve() and its explanation', () => {
  test.each<[string, Setup, Input, MathJsonExpression[] | null]>([
    // CE-4308: the solution of a system in an alternative is a record.
    ['none', none, 'x=1\\lor(x=2\\land 2x=4)', [1, 2]],
    ['none', none, '(x=2\\land 2x=4)\\lor(x=3\\land 2x=6)', [2, 3]],
    ['x > 0', positive, 'x=1\\lor(x=-2\\land 2x=-4)', [1]],
    // CE-4310: the type and the assumptions apply to the root of a symbol.
    ['none', none, 'x', [0]],
    ['x > 0', positive, 'x', []],
    ['1 to 5', (ce) => ce.declare('x', 'integer<1..5>'), 'x', []],
    ['a boolean', (ce) => ce.declare('b', 'boolean'), 'b', null],
    ['none', none, 3, []],
    // CE-4098 and CE-4100
    ['G := 2x^2', formula, 'G+x=3', [1, ['Rational', -3, 2]]],
    [
      'a user Divide',
      userDivide,
      ['Equal', ['Multiply', 2, 'x'], 3],
      [['Rational', 3, 2]],
    ],
    ['none', none, ['Equal', 'x', ['ResidueClass', 2, 7]], null],
  ])('%s: %j', (_name, setup, input, expected) => {
    expect(answers(setup, input)).toEqual({
      solve: expected,
      explain: expected,
    });
  });

  test('a step shows the values and the reduced congruence', () => {
    const steps = (setup: Setup, input: Input) => {
      const ce = new ComputeEngine();
      setup(ce);
      return box(ce, input)
        .explain('solve', { variable: 'x' })
        .steps.map((step) => `${step.id}: ${step.value}`);
    };
    expect(steps(formula, 'G+x=3')[0]).toBe('solve.read-values: 2x^2 + x == 3');
    expect(steps(none, ['Congruent', ['Multiply', 3, 'x'], 2, 7])).toEqual([
      'solve.congruence: Congruent(x, 3, 7)',
      'solve.roots: x == 3 + 7ArbitraryInteger(1)',
    ]);
    expect(steps(none, ['Equal', 'x', ['ResidueClass', 2, 7]])).toEqual([
      'solve.incomplete-residue-class: Solve(x == ResidueClass(2, 7), x)',
    ]);
  });

  test('the initial state is the expression as written', () => {
    const explain = (setup: Setup, input: Input) => {
      const ce = new ComputeEngine();
      setup(ce);
      return box(ce, input).explain('solve', { variable: 'x' });
    };
    // A call and a symbol whose value is a system.
    const system = [
      'List',
      ['Equal', 'x', 'a'],
      ['Equal', ['Multiply', 2, 'x'], 4],
    ];
    const call = explain(
      (ce) => ce.assign('f', ce.box(['Function', system, 'a'] as never)),
      ['f', 2]
    );
    expect(call.initial.json).toEqual(['f', 2]);
    expect(call.steps[0].id).toBe('solve.read-values');
    expect(call.result.toString()).toBe('[x == 2]');
    const symbol = explain(
      (ce) => ce.assign('G', ce.parse('[x=2, 2x=4]')),
      'G'
    );
    expect(symbol.initial.json).toBe('G');
    expect(symbol.steps[0].id).toBe('solve.read-values');
    // An operand of type `any`: the type of the `Or` is not `boolean`.
    const any: Setup = (ce) => ce.declare('x', 'any');
    expect(explain(any, 'x=1\\lor x=2').initial.operator).toBe('Or');
  });

  test('a system of congruences', () => {
    const ce = new ComputeEngine();
    const system = ce.box([
      'List',
      ['Congruent', 'x', 2, 3],
      ['Congruent', 'x', 3, 5],
    ]);
    expect(system.explain('solve', { variable: 'x' }).result.toString()).toBe(
      '[x == 8 + 15ArbitraryInteger(1)]'
    );
    // A congruence with an inequality is not solved.
    const mixed = ce.box([
      'List',
      ['Congruent', 'x', 2, 3],
      ['Greater', 'x', 0],
    ]);
    expect(mixed.solve('x')).toBeNull();
    expect(mixed.explain('solve', { variable: 'x' }).result.operator).toBe(
      'Solve'
    );
  });

  test('a congruence with no solution has a step', () => {
    const e = new ComputeEngine().box([
      'Congruent',
      ['Multiply', 4, 'x'],
      1,
      2,
    ]);
    expect(
      e.explain('solve', { variable: 'x' }).steps.map((step) => step.id)
    ).toEqual(['solve.congruence-none']);
  });

  test('an alternative that is not an equation gives no answer', () => {
    const ce = new ComputeEngine();
    for (const other of ['True', "'s'"])
      expect(
        ce
          .box(['Or', ['Equal', 'x', 1], other], { canonical: false })
          .solve('x')
      ).toBeNull();
  });
});
