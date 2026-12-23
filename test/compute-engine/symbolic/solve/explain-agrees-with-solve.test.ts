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
  ])('%s: %j', (_name, setup, input) => {
    const { solve, explain } = answers(setup, input);
    expect(explain).toEqual(solve);
  });
});

// The code before and around the root check is not shared yet
// (`docs/plans/2026-12-23-one-root-check.md`, stages 2 and 3). A row moves to
// the table above when its difference is fixed.
describe('known differences of explain("solve") and solve()', () => {
  test.each<[string, Setup, Input]>([
    [
      'CE-4098, a value that holds the unknown',
      (ce) => ce.assign('G', ce.parse('2x^2')),
      'G+x=3',
    ],
    [
      'CE-4098, a user function with a library name',
      (ce) =>
        ce.assign('Divide', ce.box(['Function', ['Add', 'a', 'b'], 'a', 'b'])),
      ['Equal', ['Multiply', 2, 'x'], 3],
    ],
    ['CE-4100, a congruence', none, ['Congruent', ['Multiply', 3, 'x'], 2, 7]],
    ['a residue class', none, ['Equal', 'x', ['ResidueClass', 2, 7]]],
    ['CE-4310, a symbol', positive, 'x'],
    ['CE-4308, a system in an alternative', none, 'x=1\\lor(x=2\\land 2x=4)'],
  ])('%s', (_name, setup, input) => {
    const { solve, explain } = answers(setup, input);
    expect(explain).not.toEqual(solve);
  });
});
