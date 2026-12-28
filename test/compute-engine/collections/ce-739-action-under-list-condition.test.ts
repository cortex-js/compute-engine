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
import { checkEpsil } from '../../../src/epsil/check-epsil';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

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

/** The value of an Epsil program, and the codes of its diagnostics. */
function run(source: string): { value: string; codes: string[] } {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  return {
    value: value.toString(),
    codes: diagnostics.map((d) => String(d.message[0])),
  };
}

/** The witness of CE-3912, with `body` as the first case of the `match`. */
const variantCase = (body: string): string => `
type res = good(data: list<integer>) | bad
function f(r: res, c: list<integer>) -> boolean {
  let ok = true
  match r {
    ${body}
    _ => do { ok = false }
  }
  ok
}
f(good([1, 2]), [1, 2])`;

// `==` and `!=` compare two lists as whole values, so the condition is one
// boolean when a parameter with no type (a name that a pattern binds is one)
// receives a list.
describe('A LIST COMPARED WITH A PARAMETER OF UNKNOWN TYPE (CE-3912)', () => {
  test('the witness: an if with no else in the body of a variant case', () => {
    const source = `type res = good(data: list<integer>) | bad
function f(r: res, c: list<integer>) -> boolean {
  let ok = true
  match r {
    good(data) => if data == c { ok = false }
    _ => do { ok = false }
  }
  ok
}
f(good([1, 2]), [1, 2])`;
    expect(run(source)).toEqual({ value: 'False', codes: [] });
    expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
  });

  // prettier-ignore
  test.each([
    ['good(data) => if data != c { ok = false }', 'True'],
    ['good(data) => if not (data == c) { ok = false }', 'True'],
    ['good(data) => if data == c && ok { ok = false }', 'False'],
    ['good(data) => if data == c && not ok { ok = false }', 'True'],
    ['good(data) => if not (data == c && not ok) { ok = false }', 'False'],
    ['good(data) => if data == [1, 2] { ok = false } else { ok = true }', 'False'],
  ])('%s', (body, value) => {
    expect(run(variantCase(body))).toEqual({ value, codes: [] });
  });

  // prettier-ignore
  test.each([
    ['an action', 'function f(v, c: list<integer>) { let k = 0; if v == c { k = 1 }; k }\nf([1, 2], [1, 2])', '1'],
    ['a list of lists', 'function f(v) { let k = 0; if v == [[1, 2], [3, 4]] { k = 1 }; k }\nf([[1, 2], [3, 4]])', '1'],
    ['an else if', 'function f(v) { let k = 0; if v == [1, 2] { k = 1 } else if v == [3] { k = 2 }; k }\nf([3])', '2'],
    ['a while', 'function f(v) { let i = 0; while v == [1, 2] && i < 3 { i = i + 1 }; i }\nf([1, 2])', '3'],
    ['branches that are strings', 'function f(v) { if v == [1, 2] { "yes" } else { "no" } }\nf([1, 2])', '"yes"'],
    ['branches of two lengths', 'function f(v) { if v == [1, 2] { [7] } else { [3, 4, 5] } }\nf([1, 2])', '[7]'],
    ['a number selects at each position', 'function f(v) { if v == [1, 2] { 5 } else { 6 } }\nf(2)', '[6,5]'],
  ])('a function parameter: %s', (_, source, value) => {
    expect(run(source)).toEqual({ value, codes: [] });
  });

  test('an argument that makes the condition a list is an error at evaluation', () => {
    const { value, codes } = run(
      'function f(v) { let k = 0; if v == [1, 2] { k = 1 }; k }\nf(1)'
    );
    expect(codes).toEqual([]);
    expect(value).toMatch(INCOMPATIBLE);
  });

  // The operands after a deciding comparison are not evaluated: no effect,
  // and no error.
  // prettier-ignore
  test.each([
    ['v == [1, 2] && bump()', '[3]', '0'],
    ['v != [1, 2] || bump()', '[3]', '0'],
    ['1 > 2 && v == [1, 2] && bump()', '[3]', '0'],
    ['v == [1, 2] && bump()', '[1, 2]', '1'],
  ])('the condition %s at v = %s', (cond, arg, count) => {
    const { value, codes } = run(`let n = 0
function bump() scope { n = n + 1; true }
function f(v) scope { let k = 0; if ${cond} { k = 1 }; k }
f(${arg})
n`);
    expect(codes).toEqual([]);
    expect(value).toBe(count);
    // The value of the same operands outside of a condition.
    expect(
      run(`let n = 0
function bump() scope { n = n + 1; true }
function f(v) scope { let k = ${cond}; k }
f(${arg})
n`)
    ).toEqual({ value: count, codes: [] });
  });

  test('an operand after a deciding comparison gives no error', () => {
    expect(
      run(
        'function f(v, w) { let k = 0; if v == [1, 2] && sqrt(w) > 1 { k = 1 }; k }\nf([3], "s")'
      ).value
    ).toBe('0');
  });

  test.each(['v', 'v: any'])(
    'a number and a point as branches are an error when the condition is a list (%s)',
    (parameter) => {
      expect(
        run(
          `function f(${parameter}) { if v == [1, 2] { (3, 4) } else { 0 } }\nf(1)`
        ).value
      ).toMatch(/incompatible-type/);
    }
  );

  test('a condition that is a list for every argument is a static error', () => {
    const { codes } = run(
      'function f(v, c: list<integer>) { let k = 0; if v == c && c < 3 { k = 1 }; k }\nf([1, 2], [1, 2])'
    );
    expect(codes).toEqual(['static-type-error']);
  });

  // An operand with a list type and a scalar value does not hide the operand
  // that decides the connective.
  // prettier-ignore
  test.each([
    [['Not', ['And', ['Equal', 'v', ['List', 1, 2]], 'False']], '1'],
    [['Or', ['Equal', 'v', ['List', 5, 6]], 'True'], '1'],
    [['Not', ['Or', ['Equal', 'v', ['List', 1, 2]], 'False']], '2'],
  ])('the condition %j', (cond, expected) => {
    const ce = new ComputeEngine();
    const f = ['Function', ['If', cond, 1, 2], 'v'];
    expect(
      ce
        .box(['Apply', f, ['List', 1, 2]] as any)
        .evaluate()
        .toString()
    ).toBe(expected);
  });
});
