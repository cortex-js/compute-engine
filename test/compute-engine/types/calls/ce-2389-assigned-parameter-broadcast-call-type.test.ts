/**
 * CE-2389: a parameter of a function literal that the body assigns, with no
 * type annotation, is typed `unknown` for good, and the assignment can give
 * it a list. An operator that maps over lists reads it as a possible
 * collection, as it reads a `Block` local typed by a top type
 * (`isTopTypedBlockLocal`, `collection-utils.ts`), on the expression route
 * and on the descriptor route.
 *
 * Before the fix, `x ↦ Block(Assign(x, [0, 0]), K(x))` with
 * `K: (broadcastable<unknown>) -> number` was typed `(x: unknown) -> number`,
 * and its call gave the list `[1.5, 1.5]`.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { describe as describeOperand } from '../../../../src/compute-engine/boxed-expression/operand-descriptor';
import {
  isPossiblyCollectionTypedView,
  viewOfDescriptor,
} from '../../../../src/compute-engine/boxed-expression/broadcast-lift-type';
import { isPossiblyCollectionTyped } from '../../../../src/compute-engine/collection-utils';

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

/** `x ↦ Block(Assign(x, value), body)`. */
const literal = (value: unknown, body: unknown): unknown => [
  'Function',
  ['Block', ['Assign', 'x', value], body],
  'x',
];

describe('a parameter that the body of its literal assigns', () => {
  test('a call at a broadcastable<unknown> parameter is typed by the open form', () => {
    const ce = engine();
    const f = ce.box(literal(['List', 0, 0], ['K', 'x']) as never);
    // The call `K(x)` in the body.
    expect(at(f, 0, 1).type.toString()).toBe(OPEN);
    expect(f.type.toString()).toBe(`(x: unknown) -> ${OPEN}`);
    const value = ce.box(['Apply', f, 1]).evaluate();
    expect(value.toString()).toBe('[1.5,1.5]');
    expect(value.type.matches(ce.type('list'))).toBe(true);
  });

  test('an element-wise operator over it may give a list', () => {
    const ce = engine();
    for (const body of [
      ['Add', 'x', 1],
      ['Multiply', 2, 'x'],
      ['Sin', 'x'],
    ]) {
      const f = ce.box(literal(['List', 1, 2], body) as never);
      const node = at(f, 0, 1);
      const value = ce.box(['Apply', f, 1]).evaluate();
      expect(value.isCollection).toBe(true);
      // The static type of the node admits the list that it gives.
      expect(value.type.matches(node.type)).toBe(true);
    }
  });

  test('an assignment of a number keeps the wide type: the type does not follow the value', () => {
    const ce = engine();
    const f = ce.box(literal(3, ['K', 'x']) as never);
    expect(at(f, 0, 1).type.toString()).toBe(OPEN);
    expect(ce.box(['Apply', f, 1]).evaluate().re).toBeCloseTo(
      0.5 + Math.cos(3),
      12
    );
  });

  test('a parameter that the body does not assign keeps its reading', () => {
    const ce = engine();
    const f = ce.box(['Function', ['Add', 'x', 1], 'x']);
    expect(f.type.toString()).toBe('(x: unknown) -> number');
  });

  test('the descriptor route reads it as the expression route does', () => {
    const ce = engine();
    const f = ce.box(literal(['List', 0, 0], ['K', 'x']) as never);
    const x = at(f, 0, 1, 0);
    expect(x.json).toBe('x');
    expect(isPossiblyCollectionTyped(x)).toBe(true);
    const d = describeOperand(x);
    expect(d.structureOf?.()).toMatchObject({
      kind: 'symbol',
      name: 'x',
      assignedParameter: true,
    });
    expect(isPossiblyCollectionTypedView(viewOfDescriptor(d))).toBe(true);
  });

  test('a parameter that the body does not assign is not marked', () => {
    const ce = engine();
    const f = ce.box(['Function', ['Block', ['K', 'x']], 'x']);
    const x = at(f, 0, 0, 0);
    expect(x.json).toBe('x');
    expect(describeOperand(x).structureOf?.()).not.toHaveProperty(
      'assignedParameter'
    );
  });
});
