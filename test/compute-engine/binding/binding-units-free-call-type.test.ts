import { ComputeEngine } from '../../../src/compute-engine';
import { isFreeCallHead } from '../../../src/compute-engine/boxed-expression/type-guards';

// Slice 1 of binding units: a call
// whose head has no definition (a free call head, `isFreeCallHead()`) reads
// the `function` reading of its unit (rule 2 of
// `docs/plans/2026-11-09-binding-units-slice-1-spec.md`). Its type and its
// broadcast behavior are those of a call of a head with the inferred type
// `function`: the result is `unknown`, and a collection operand binds whole.

function engine(): ComputeEngine {
  return new ComputeEngine();
}

function withList(): ComputeEngine {
  const ce = engine();
  ce.assign('L', ce.box(['List', 1, 3, 5]));
  return ce;
}

describe('BINDING UNITS: THE TYPE OF A CALL WITH A FREE HEAD', () => {
  test('the call has a free head, and typing it declares no name', () => {
    const ce = engine();
    const call = ce.box(['foo', ['List', 1, 3, 5]]);
    expect(isFreeCallHead(call)).toBe(true);
    expect(call.type.toString()).toBe('unknown');
    expect(ce.lookupDefinition('foo')).toBeUndefined();
  });

  test.each([
    ['a scalar operand', ['foo', 'x'], 'unknown'],
    ['no operand', ['foo'], 'unknown'],
    ['a list operand', ['foo', ['List', 1, 3, 5]], 'unknown'],
    ['a list and a scalar', ['foo', ['List', 1, 2], 3], 'unknown'],
    [
      'lists of different lengths',
      ['foo', ['List', 1, 2], ['List', 3, 4, 5]],
      'unknown',
    ],
    [
      'a nested list',
      ['foo', ['List', ['List', 1, 2], ['List', 3, 4]]],
      'unknown',
    ],
    ['a numeric tuple', ['foo', ['Tuple', 1, 2]], 'unknown'],
    ['a set', ['foo', ['Set', 1, 2]], 'unknown'],
    ['a range', ['foo', ['Range', 1, 5]], 'unknown'],
    [
      'an operator over the call',
      ['Add', ['foo', ['List', 1, 2]], 1],
      'list<list<any> | number | tuple> | number | tuple',
    ],
  ] as const)('%s', (_label, json, expected) => {
    const ce = engine();
    expect(ce.box(json as any).type.toString()).toBe(expected);
  });

  test('a call over a list symbol binds it whole', () => {
    const ce = withList();
    expect(ce.box(['foo', 'L']).type.toString()).toBe('unknown');
  });

  test('the call promises no shape', () => {
    const ce = engine();
    expect(ce.box(['foo', ['List', 1, 2]]).staticShape).toBeUndefined();
    expect(
      ce.box(['AbsArg', ['foo', ['List', 1, 2]]]).staticShape
    ).toBeUndefined();
  });

  test('a selection over the call takes the call whole', () => {
    // The call is typed `unknown`, not a list, so the selection is not held.
    const ce = withList();
    const value = ce
      .box(['Which', ['Less', 'L', 2], ['foo', 'L'], 'True', 0])
      .evaluate();
    expect(value.json).toEqual(['List', ['foo', ['List', 1, 3, 5]], 0, 0]);
  });

  test('the call reads a definition of the head made after the boxing', () => {
    const ce = engine();
    const call = ce.box(['foo', ['List', 1, 3, 5]]);
    expect(call.type.toString()).toBe('unknown');
    ce.assign('foo', ce.box(['Function', ['Multiply', 2, 'x'], 'x']));
    expect(call.evaluate().json).toEqual(['List', 2, 6, 10]);
  });
});

describe('BINDING UNITS: ENUMERABILITY OF A CALL WITH A FREE HEAD', () => {
  test('the call is a definite false', () => {
    const ce = engine();
    expect(ce.box(['Total', ['List', 1, 2]]).isEnumerableCollection).toBe(
      false
    );
  });

  test('an operator over the call is not known before evaluation', () => {
    // The call binds its list whole, so its value can be a list.
    const ce = engine();
    const e = ce.box(['Add', 'x', ['Total', ['List', 1, 2]]]);
    expect(e.isEnumerableCollection).toBeUndefined();
    expect(e.evaluate().isEnumerableCollection).toBeUndefined();
    expect([...e.evaluate().each()]).toHaveLength(0);
  });
});
