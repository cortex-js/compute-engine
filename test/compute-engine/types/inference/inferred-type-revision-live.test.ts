import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

// R4 of `docs/plans/2026-08-22-type-handlers-on-types.md` §4.2 (re-ratified
// 2026-08-22): the revision of an INFERRED type against its value is a LIVE
// READ WITH NO WRITE. `_reviseInferredType` computes the value's current
// type — a memo keyed on `ce._anyVersion` — and answers with it when it
// refutes the recorded guess; it writes nothing (no `_type`, no
// `_writeVersion` bump, no journal entry, no `type-write` event) and keeps
// no once-per-generation gate. These are the four §4.2 acceptance criteria.

describe('R4 — the inferred-type revision is a pure live read', () => {
  test('prerequisite 1a: mutual recursion terminates with today’s answers', () => {
    // Termination relies on the expression type memo's in-flight window
    // (`cache.ts`), which answers a re-entrant read with the previous
    // value — there is no once-per-generation gate any more.
    ce.assign('a', ce.box(['Add', 'b', 1]));
    ce.assign('b', ce.box(['Add', 'a', 1]));
    expect(ce.symbol('a').type.toString()).toBe('number');
    expect(ce.symbol('b').type.toString()).toBe('number');
  });

  test('prerequisite 1b: an eight-deep chain over one base symbol propagates', () => {
    ce.assign('c1', ce.box(['Add', 'base', 1]));
    for (let i = 2; i <= 8; i++)
      ce.assign(`c${i}`, ce.box(['Add', `c${i - 1}`, 1]));
    expect(ce.symbol('c8').type.toString()).toBe('number');
    // Refute the whole chain's guess with one write to the base…
    ce.assign('base', ce.box(['List', 10, 30]));
    // …and every link revises on read, through seven inferred links.
    expect(ce.symbol('c8').type.toString()).toBe('vector<integer^2>');
    expect(ce.box('c8').evaluate().toString()).toBe('[18,38]');
  });

  test('prerequisite 2: the revised answer survives an unrelated write', () => {
    // The §2.5 staleness defect: the old once-per-generation gate was keyed
    // on `_semanticVersion` while the value-type memo it guarded was keyed
    // on `_anyVersion`, so a revision could be skipped for a whole
    // generation after an unrelated write. With the gate gone this cannot
    // regress.
    ce.assign('y', ce.box(['Add', 'x', 1]));
    expect(ce.symbol('y').type.toString()).toBe('number');
    ce.assign('x', ce.box(['List', 10, 30]));
    expect(ce.symbol('y').type.toString()).toBe('vector<integer^2>');
    ce.assign('z', 1); // unrelated
    expect(ce.symbol('y').type.toString()).toBe('vector<integer^2>');
  });

  test('the read writes nothing, and the returned type is identity-stable', () => {
    ce.assign('y', ce.box(['Add', 'x', 1]));
    ce.assign('x', ce.box(['List', 10, 30]));
    const record = (ce.lookupDefinition('y') as any).value;
    const before = record._writeVersion;
    const t1 = ce.symbol('y').type;
    const t2 = ce.symbol('y').type;
    expect(record._writeVersion).toBe(before);
    // Prerequisite 3: the returned `BoxedType` is the value's own memoized
    // type, stable within a generation, so caches keyed on `BoxedType`
    // identity (the R-D5 display projection) do not miss on every read.
    expect(t1).toBe(t2);
  });
});

// CE-566. The live type of the stored value of an inferred symbol is remembered
// against the bindings that value reads (`_liveValueType`,
// `boxed-value-definition.ts`), not against the engine-wide `any` axis, which
// every call of a function literal advances. These tests check that the
// remembered type follows a change of a binding that the value reads.

describe('live type of a stored value follows its dependencies', () => {
  test('a symbol typed from a value that reads a list is retyped when the list changes', () => {
    ce.assign('L', ce.expr(['List', 1, 2, 3]));
    ce.assign('C', ce.expr(['Map', ['Function', ['Add', 'k', 1], 'k'], 'L']));
    expect(ce.symbol('C').type.toString()).toBe('vector<integer^3>');
    // Calls of a function literal advance the `any` axis between the reads.
    ce.assign('F', ce.expr(['Function', ['Add', 'x', 1], 'x']));
    for (let i = 0; i < 3; i++) ce.expr(['F', i]).evaluate();
    expect(ce.symbol('C').type.toString()).toBe('vector<integer^3>');
    ce.assign('L', ce.expr(['List', 1, 2, 3, 4, 5]));
    expect(ce.symbol('C').type.toString()).toBe('vector<integer^5>');
  });

  test('the value read by a stored function follows a change of its dependency', () => {
    ce.assign('L', ce.expr(['List', 3, 1, 4, 1, 5]));
    ce.assign('C', ce.expr(['Map', ['Function', ['Add', 'k', 1], 'k'], 'L']));
    ce.assign('X', ce.expr(['Function', ['At', 'C', 'l'], 'l']));
    expect(ce.expr(['X', 2]).evaluate().json).toBe(2);
    ce.assign('L', ce.expr(['List', 10, 20, 30]));
    expect(ce.expr(['X', 2]).evaluate().json).toBe(21);
    expect(ce.expr(['X', 3]).evaluate().json).toBe(31);
  });
});

// CE-566. A symbol whose type was inferred from its assigned value, and whose
// value is an expression that reads other symbols (`C_0 := Sum(…)` over `C`
// and `U`), has the static type of that value (decision D16): it follows a
// change of the TYPE of the symbols the value reads, which their assignments
// set, and reads none of their values.

type ValueDef = {
  declaredType: { toString(): string };
  storedValue: Expression | undefined;
};

function valueDef(ce: ComputeEngine, name: string): ValueDef {
  const def = ce.lookupDefinition(name) as unknown as
    { value: ValueDef } | undefined;
  if (def === undefined || !('value' in def))
    throw new Error(`no value definition for ${name}`);
  return def.value;
}

function chainEngine(): ComputeEngine {
  ce.assign('L', ce.box(['List', 3, 1, 3, 2]));
  ce.assign('C', ce.box(['Map', ['Function', ['Add', 'k', 1], 'k'], 'L']));
  ce.assign('U', ce.box(['Unique', 'C']));
  ce.assign(
    'C_0',
    ce.box([
      'Sum',
      ['If', ['Equal', 'C', ['At', 'U', 'i']], 'i', 0],
      ['Limits', 'i', 1, ['Length', 'U']],
    ])
  );
  ce.assign('X', ce.box(['Function', ['At', 'C_0', 'l'], 'l']));
  return ce;
}

describe('CE-566: the type of a formula follows the types of the names it reads', () => {
  test('a change of L to a list of another length and element type', () => {
    const ce = chainEngine();
    expect(ce.box('C_0').type.toString()).toBe('vector<integer^4>');
    expect(ce.box('C_0').evaluate().toString()).toBe('[1,2,1,3]');
    expect(ce.box(['X', 4]).evaluate().toString()).toBe('3');

    ce.assign('L', ce.box(['List', 0.5, 2.5]));
    expect(valueDef(ce, 'C_0').declaredType.toString()).toBe(
      'vector<integer^2>'
    );
    expect(ce.box('C_0').type.toString()).toBe('vector<integer^2>');
    expect(ce.box('C_0').evaluate().toString()).toBe('[1,2]');
    expect(ce.box(['X', 2]).evaluate().toString()).toBe('2');

    ce.assign('L', ce.box(['List', 3, 1, 3, 2]));
    expect(ce.box('C_0').type.toString()).toBe('vector<integer^4>');
    expect(ce.box(['X', 4]).evaluate().toString()).toBe('3');
  });

  test('a rejected scalar leaves the collection and its dependents intact', () => {
    const ce = chainEngine();
    expect(ce.box('C_0').type.toString()).toBe('vector<integer^4>');
    expect(() => ce.assign('C', 5)).toThrow(/not compatible/);
    expect(ce.box('C_0').type.toString()).toBe('vector<integer^4>');
    ce.assign('C', ce.box(['List', 7, 8, 7]));
    expect(ce.box('C_0').type.toString()).toBe('vector<integer^3>');
    expect(ce.box('C_0').evaluate().toString()).toBe('[1,2,1]');
    expect(ce.box(['X', 3]).evaluate().toString()).toBe('1');
  });

  test('the type of the call X(1) and its value follow a change of L', () => {
    const ce = chainEngine();
    const call = ce.box(['X', 1]);
    expect(call.evaluate().toString()).toBe('1');
    ce.assign('L', ce.box(['List', 9, 9]));
    expect(ce.box('C_0').type.toString()).toBe('vector<integer^2>');
    expect(ce.box(['X', 1]).evaluate().toString()).toBe('1');
    expect(ce.box(['X', 2]).evaluate().toString()).toBe('1');
  });

  test('a write of the same type moves no type', () => {
    const ce = chainEngine();
    const def = valueDef(ce, 'C_0');
    expect(def.declaredType.toString()).toBe('vector<integer^4>');
    ce.box(['X', 1]).evaluate();
    const version = (
      ce as unknown as { _configurationLifecycle: { typeVersion: number } }
    )._configurationLifecycle.typeVersion;
    // `L` holds another list of the same type: its type, and so the type of
    // `C_0`, do not change, and no type is computed again.
    ce.assign('L', ce.box(['List', 2, 2, 1, 3]));
    expect(
      (ce as unknown as { _configurationLifecycle: { typeVersion: number } })
        ._configurationLifecycle.typeVersion
    ).toBe(version);
    expect(def.declaredType.toString()).toBe('vector<integer^4>');
    expect(ce.box('C_0').evaluate().toString()).toBe('[1,1,2,3]');
  });
});
