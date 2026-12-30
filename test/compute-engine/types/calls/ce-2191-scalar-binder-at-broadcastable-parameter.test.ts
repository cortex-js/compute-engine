/**
 * CE-2191: a call at a parameter declared `broadcastable<T>` whose argument
 * is the variable of a scalar binder (`D`, `Integrate`, `Limit`) keeps the
 * result of the signature. The variable takes one number at a time, so the
 * call does not map over it.
 *
 * The variable of `Integrate` and of `Limit` is a parameter of the function
 * literal that the canonical form makes from the integrand: the scope of
 * that literal binds it, not the scope of the binder. Its type, inferred
 * from its use at the `broadcastable<unknown>` parameter, is
 * `broadcastable<unknown>`, and the call was typed with the open form
 * `list<list<any> | number | tuple> | number | tuple`.
 *
 * Witness: Tycho, desmos-import-undrawn-rows. The importer classified
 * `\int_{-1}^{1} K(x) dx` as a curve, not as a number row.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { isScalarBinderVariable } from '../../../../src/compute-engine/boxed-expression/canonical-utils';

const OPEN = 'list<list<any> | number | tuple> | number | tuple';

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('K', {
    type: '(broadcastable<unknown>) -> number',
    value: ['Function', ['Block', ['Add', 0.5, ['Cos', 'x']]], 'x'],
  });
  return ce;
}

const at = (e: Expression, ...path: number[]): Expression => {
  let x = e;
  for (const i of path) x = (x as unknown as { ops: Expression[] }).ops[i];
  return x;
};

describe('a call at a broadcastable<unknown> parameter of a scalar-binder variable', () => {
  test('the integrand of a definite integral, boxed', () => {
    const ce = engine();
    const e = ce.box(['Integrate', ['K', 'x'], ['Tuple', 'x', -1, 1]]);
    expect(e.json).toEqual([
      'Integrate',
      ['Function', ['Block', ['K', 'x']], 'x'],
      ['Limits', 'x', -1, 1],
    ]);
    // The call `K(x)` in the body of the integrand.
    expect(at(e, 0, 0, 0).type.toString()).toBe('number');
    expect(at(e, 0).type.toString()).toBe('(x: unknown) -> number');
    expect(e.type.toString()).toBe('number');
    expect(e.N().re).toBeCloseTo(2.682941969615793, 12);
  });

  test('the integrand of a definite integral, parsed', () => {
    const ce = engine();
    const e = ce.parse(String.raw`\int_{-1}^{1} K(x)\,dx`);
    expect(at(e, 0, 0, 0).type.toString()).toBe('number');
    expect(e.type.toString()).toBe('number');
  });

  test('an indefinite integral and a double integral', () => {
    const ce = engine();
    const indefinite = ce.box(['Integrate', ['K', 'x'], 'x']);
    expect(at(indefinite, 0).type.toString()).toBe('(x: unknown) -> number');
    const double = ce.box([
      'Integrate',
      ['Multiply', ['K', 'x'], ['K', 'y']],
      ['Tuple', 'x', 0, 1],
      ['Tuple', 'y', 0, 1],
    ]);
    expect(at(double, 0).type.toString()).toBe(
      '(x: unknown, y: unknown) -> number'
    );
  });

  test('a list bound still gives a list of integrals', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['K', 'x'],
      ['Tuple', 'x', 0, ['List', 1, 2]],
    ]);
    expect(e.type.toString()).toBe('list<number>');
    expect(at(e, 0, 0, 0).type.toString()).toBe('number');
  });

  test('a call over a list in the integrand still maps', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Add', ['K', 'x'], ['K', ['List', 1, 2]]],
      ['Tuple', 'x', 0, 1],
    ]);
    expect(at(e, 0).type.toString()).toBe('(x: unknown) -> list<number>');
  });

  test('the variable of a derivative', () => {
    const ce = engine();
    const e = ce.box(['D', ['K', 'x'], 'x']);
    expect(at(e, 0).type.toString()).toBe('number');
  });

  test('a derivative in the body of a function', () => {
    const ce = engine();
    ce.declare('E', {
      value: ['Function', ['D', ['Multiply', 't', ['K', 'x']], 'x'], 't'],
    });
    // K(x) stays scalar. The other factor can supply a point (CE-3850).
    expect(ce.box('E').type.toString()).toBe('(t: unknown) -> unknown');
    expect(ce.box(['E', 2]).evaluate().toString()).toBe('-2sin(x)');
    expect(ce.box(['E', ['Tuple', 2, 3]]).evaluate().toString()).toBe(
      '(-2sin(x), -3sin(x))'
    );
  });

  test('the variable of a limit, in both forms', () => {
    const ce = engine();
    const literal = ce.box(['Limit', ['Function', ['K', 'x'], 'x'], 0]);
    expect(at(literal, 0).type.toString()).toBe('(x: unknown) -> number');
    const explicit = ce.box(['Limit', ['K', 'x'], 'x', 0]);
    expect(at(explicit, 0).type.toString()).toBe('(x: unknown) -> number');
    const parsed = ce.parse(String.raw`\lim_{x\to 0} K(x)`);
    expect(at(parsed, 0).type.toString()).toBe('(x: unknown) -> number');
    expect(parsed.N().re).toBeCloseTo(1.5, 12);
  });

  test('an integrand with an annotated parameter', () => {
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', ['K', 'x'], ['Typed', 'x', "'any'"]],
      ['Tuple', 'x', 0, 1],
    ] as never);
    expect(at(e, 0, 0, 0).type.toString()).toBe('number');
  });

  test('an integration variable that the body assigns is not marked', () => {
    // After `x := [0, 0]`, `K(x)` is `[1.5, 1.5]`. The type of `K(x)` is
    // `number` with or without the mark (CE-2389), so the mark itself is
    // tested.
    const ce = engine();
    const e = ce.box([
      'Integrate',
      ['Function', ['Block', ['Assign', 'x', ['List', 0, 0]], ['K', 'x']], 'x'],
      ['Tuple', 'x', 0, 1],
    ] as never);
    expect(isScalarBinderVariable(at(e, 0, 0, 1, 0))).toBe(false);
    const plain = ce.box(['Integrate', ['K', 'x'], ['Tuple', 'x', 0, 1]]);
    expect(isScalarBinderVariable(at(plain, 0, 0, 0, 0))).toBe(true);
  });

  test('a canonical literal that the caller holds is not marked', () => {
    // The caller can apply the same literal to a list outside the binder,
    // so its type stays the open form there. This is wider than the value
    // in the integral, and it is never narrower than a value.
    const ce = engine();
    const g = ce.box(['Function', ['K', 'x'], 'x']);
    const open = g.type.toString();
    const integral = ce.box(['Integrate', g, ['Tuple', 'x', 0, 1]]);
    expect(at(integral, 0)).toBe(g);
    expect(g.type.toString()).toBe(open);
    expect(at(ce.box(['Limit', g, 0]), 0)).toBe(g);
    expect(g.type.toString()).toBe(open);
    // In parentheses, the operand is unwrapped to the same literal.
    expect(at(ce.box(['Limit', ['Delimiter', g], 0] as never), 0)).toBe(g);
    expect(g.type.toString()).toBe(open);
    expect(ce.box(['Apply', g, ['List', 0, 0]]).evaluate().json).toEqual([
      'List',
      1.5,
      1.5,
    ]);
  });

  test('the index of a sum keeps its typing', () => {
    const ce = engine();
    const e = ce.box(['Sum', ['K', 'k'], ['Limits', 'k', 1, 3]]);
    expect(at(e, 0).type.toString()).toBe('number');
  });

  test('an argument that is no binder variable keeps the open form', () => {
    // `L[1]` is not the variable of a binder: it can be a list.
    const ce = engine();
    ce.declare('L', 'list<unknown>');
    expect(ce.box(['K', ['At', 'L', 1]]).type.toString()).toBe(OPEN);
  });
});
