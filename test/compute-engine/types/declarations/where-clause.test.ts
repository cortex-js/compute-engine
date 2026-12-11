import { ComputeEngine } from '../../../../src/compute-engine';

//
// The `is` protocol-conformance slot (protocols design P19, phase 4). These
// three cases were pinned as `protocol-conformance-unsupported` rejections
// while the slot was inert; they now DECLARE, and the constraint is checked at
// the call site against the engine's conformance registry.
//
// The type layer alone still has no registry to consult, so a RESOLVER-LESS
// parse keeps rejecting the slot rather than silently dropping the constraint.
//
describe('WHERE CLAUSE — the `is` protocol slot', () => {
  /** `type <target> is P₁ & P₂ …` — the conformance statement, box route. */
  function conform(
    ce: ComputeEngine,
    target: string,
    protocols: string[]
  ): void {
    ce.box([
      'Program',
      ['DeclareConformance', { str: target }, ['List', ...protocols]] as any,
    ]).evaluate();
  }

  /** An engine with `Hashable` and `Comparable` declared, `string` conforming
   * to both and `boolean` to neither. */
  function engineWithProtocols(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', {});
    ce.declareProtocol('Comparable', {});
    conform(ce, 'string', ['Hashable', 'Comparable']);
    return ce;
  }

  test('bounded form declares and round-trips', () => {
    const ce = engineWithProtocols();
    expect(ce.type('(T) -> T where T: collection is Hashable').toString()).toBe(
      '(T) -> T where T: collection is Hashable'
    );
  });

  test('bound-less `is` form declares and round-trips', () => {
    const ce = engineWithProtocols();
    expect(ce.type('(T) -> T where T is Hashable').toString()).toBe(
      '(T) -> T where T is Hashable'
    );
  });

  test('conjunction of protocols declares and round-trips', () => {
    const ce = engineWithProtocols();
    expect(
      ce
        .type('(xs: list<T>) -> list<T> where T is Comparable & Hashable')
        .toString()
    ).toBe('(xs: list<T>) -> list<T> where T is Comparable & Hashable');
  });

  test('a conforming solved type passes; a non-conforming one does not', () => {
    const ce = engineWithProtocols();
    ce.declare('idOf', { signature: '(T) -> T where T is Hashable' });
    expect(ce.box(['idOf', { str: 'a' }]).isValid).toBe(true);
    expect(ce.box(['idOf', true]).toString()).toContain(
      'protocol-constraint-unsatisfied'
    );
  });

  test('`&` requires EVERY protocol', () => {
    const ce = engineWithProtocols();
    ce.declareProtocol('Countable', {});
    ce.declare('bothOf', {
      signature: '(T) -> T where T is Hashable & Countable',
    });
    expect(ce.box(['bothOf', { str: 'a' }]).toString()).toContain(
      'protocol-constraint-unsatisfied'
    );
    conform(ce, 'string', ['Countable']);
    expect(ce.box(['bothOf', { str: 'a' }]).isValid).toBe(true);
  });
});

describe('WHERE CLAUSE — host API reserved names (inversion)', () => {
  let ce: ComputeEngine;
  beforeAll(() => {
    ce = new ComputeEngine();
  });

  test('`where` cannot be declared as a type name', () => {
    expect(() => ce.declareType('where', 'number')).toThrow(
      /reserved/
    );
  });

  test('`forall` is now an ordinary declarable type name', () => {
    expect(() => ce.declareType('forall', 'number')).not.toThrow();
    expect(ce.type('(forall) -> forall').toString()).toBe(
      '(forall) -> forall'
    );
  });
});

describe('WHERE CLAUSE — delayed shadowing (D13, type level)', () => {
  let ce: ComputeEngine;
  beforeAll(() => {
    ce = new ComputeEngine();
    ce.declareType('point', 'tuple<number, number>');
  });

  test('`(point) -> point` alone is the nominal (ground)', () => {
    const t = ce.type('(point) -> point');
    expect(t.isPolymorphic).toBe(false);
    expect(t.toString()).toBe('(point) -> point');
  });

  test('`… where point` makes it the variable (polytype)', () => {
    const t = ce.type('(point) -> point where point');
    expect(t.isPolymorphic).toBe(true);
    expect(t.toString()).toBe('(point) -> point where point');
  });

  test('the polytype matches a ground instance the nominal would reject', () => {
    // With `point` quantified, the signature admits any type at the
    // argument — the identity polytype — so a number instance matches.
    expect(
      ce.type('(number) -> number').matches('(T) -> T where T')
    ).toBe(true);
  });
});
