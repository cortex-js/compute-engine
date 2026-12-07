/**
 * CE-739: a branch with an action needs a boolean condition.
 *
 * An `If` or a `Which` whose condition is a list selects at each position,
 * but an action (an assignment, a `Return`, a `Break`, a `Continue`) has no
 * value at each position. The interpreter ran the action when one element
 * was true, or not at all, with no rule. A list condition of a branch with
 * an action is now the `incompatible-type` error (a `boolean` expected): in
 * the canonical form when the static type of the condition is a list of
 * booleans, and at evaluation when only its value is a list.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';

type Json = unknown;

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('L', 'list<real>');
  ce.assign('L', ce.box(['List', -1, -2]));
  ce.declare('M', 'list<any>');
  ce.assign('M', ce.box(['List', ['List', 'True', 'False']]));
  return ce;
}

/** `Block(p ≔ 0, <statement>, 2p)`. */
const withP = (statement: Json): Json => [
  'Block',
  ['Declare', 'p', "'real'", 0],
  statement,
  ['Multiply', 2, 'p'],
];

const INCOMPATIBLE = /incompatible-type.*boolean/;

describe('A LIST CONDITION OF A BRANCH WITH AN ACTION (CE-739)', () => {
  // prettier-ignore
  test.each([
    ['an assignment, no element true', withP(['If', ['Greater', 'L', 0], ['Assign', 'p', 5]])],
    ['an assignment, every element true', withP(['If', ['Less', 'L', 0], ['Assign', 'p', 5]])],
    ['an assignment in the else branch', withP(['If', ['Less', 'L', 0], 1, ['Assign', 'p', 5]])],
    ['an assignment before a value in a block', withP(['If', ['Less', 'L', 0], ['Block', ['Assign', 'p', 5], 3]])],
    ['an AddTo', withP(['If', ['Less', 'L', 0], ['AddTo', 'p', 5]])],
    ['a Which', withP(['Which', ['Less', 'L', 0], ['Assign', 'p', 5], 'True', 3])],
    ['a Which with the action in a later clause', withP(['Which', ['Less', 'L', 0], 1, 'True', ['Assign', 'p', 5]])],
    ['a Return', ['Apply', ['Function', ['Block', ['If', ['Less', 'L', 0], ['Return', 5]], 3]]]],
    ['a Break', withP(['Loop', ['If', ['Less', 'L', 0], ['Break']], ['Element', 'i', ['Range', 1, 3]]])],
  ])('a condition typed as a list: %s is an error of the canonical form', (_, json) => {
    const ce = engine();
    const expr = ce.box(json as any);
    expect(expr.isValid).toBe(false);
    expect(JSON.stringify(expr.evaluate().json)).toMatch(INCOMPATIBLE);
    // The compiler declines an invalid expression.
    expect(() => compile(expr, { fallback: false } as any)).toThrow(
      /an error of the canonical form/
    );
  });

  // prettier-ignore
  test.each([
    ['If', withP(['If', ['At', 'M', 1], ['Assign', 'p', 5]])],
    ['Which', withP(['Which', ['At', 'M', 1], ['Assign', 'p', 5], 'True', 3])],
  ])('a condition whose value is a list: %s is an error at evaluation', (_, json) => {
    const ce = engine();
    const expr = ce.box(json as any);
    expect(expr.isValid).toBe(true);
    expect(JSON.stringify(expr.evaluate().json)).toMatch(INCOMPATIBLE);
  });

  // prettier-ignore
  test.each([
    // A boolean condition selects the branch whole.
    ['a boolean condition', withP(['If', ['Less', ['At', 'L', 1], 0], ['Assign', 'p', 5]]), '10'],
    // A branch with no action selects at each position.
    ['a branch with no action', ['If', ['Less', 'L', 0], 1, 2], '[1,1]'],
    // An action in the body of a function literal acts when it is called.
    ['an action in a function literal', ['Count', ['If', ['Less', 'L', 0], ['Function', ['Block', ['Declare', 'q', "'real'", 1], ['Assign', 'q', 2], 'q']], 0]], '2'],
    // A `Break` of a loop inside the branch leaves that loop only.
    ['a Break of a loop in the branch', ['If', ['Less', 'L', 0], ['Loop', ['Break']], 0], '["Nothing","Nothing"]'],
    // A write to a local that the branch declares changes nothing outside it.
    ['a write to a local of the branch', ['If', ['Less', 'L', 0], ['Block', ['Declare', 's', "'real'", 0], ['Loop', ['AddTo', 's', 'i'], ['Element', 'i', ['Range', 1, 3]]], 's'], 0], '[6,6]'],
    ['a write to a destructured local of the branch', ['If', ['Less', 'L', 0], ['Block', ['Declare', ['Tuple', 'a', 'b'], "'unknown'", ['Tuple', 1, 2]], ['AddTo', 'a', 1], 'a'], 0], '[2,2]'],
  ])('%s is not refused', (_, json, expected) => {
    const ce = engine();
    const expr = ce.box(json as any);
    expect(expr.isValid).toBe(true);
    expect(expr.evaluate().toString()).toBe(expected);
  });

  test('the parse route gives the error of the canonical form', () => {
    const ce = engine();
    ce.declare('p', 'real');
    const expr = ce.parse('\\mathrm{If}(L<0, \\mathrm{Assign}(p, 5))');
    expect(expr.isValid).toBe(false);
    expect(JSON.stringify(expr.json)).toMatch(INCOMPATIBLE);
  });

  test('the asynchronous route gives the error at evaluation', async () => {
    const ce = engine();
    const expr = ce.box(
      withP(['If', ['At', 'M', 1], ['Assign', 'p', 5]]) as any
    );
    expect(JSON.stringify((await expr.evaluateAsync()).json)).toMatch(
      INCOMPATIBLE
    );
  });

  test('a user function that shadows Return is a call, not an action', () => {
    const ce = engine();
    ce.declare('Return', {
      signature: '(real) -> real',
      evaluate: ([x]) => x,
    });
    const expr = ce.box(['If', ['Less', 'L', 0], ['Return', 5], 0]);
    expect(expr.isValid).toBe(true);
    expect(expr.evaluate().toString()).toBe('[5,5]');
  });

  test('a function value named Return is a call, not an action', () => {
    const ce = engine();
    ce.declare('Return', 'function');
    ce.assign('Return', ce.box(['Function', ['Multiply', 2, 'x'], 'x']));
    const expr = ce.box(['If', ['Less', 'L', 0], ['Return', 5], 0]);
    expect(expr.isValid).toBe(true);
    expect(expr.evaluate().toString()).toBe('[10,10]');
  });
});
