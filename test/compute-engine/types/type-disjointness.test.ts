import { provablyDisjointByTag } from '../../../src/common/type/utils';
import { ComputeEngine } from '../../../src/compute-engine';

/**
 * `BoxedType.isDisjointFrom()` — the "do these two types share any value"
 * predicate. Consumers reach for `matches()` for this and get the wrong
 * answer, because `matches()` is subtyping (`this <: other`), not overlap.
 */

describe('a NOMINAL reference answers disjointness from its definition', () => {
  // A nominal type is not a subtype of its definition, but its values still
  // have the definition's shape, so disjointness is inherited: nothing that
  // fails to inhabit the definition inhabits the name. Before that rule the
  // predicate declined on every nominal reference, so a type spelled by NAME
  // and the same type spelled STRUCTURALLY got different answers — and the
  // lambda-body finiteness widening in
  // `src/compute-engine/boxed-expression/effects-inference.ts`, which fires
  // when a parameter slot is not provably disjoint from `infinity` and `nan`,
  // widened a body claim for the named spelling only. That consequence is
  // pinned in `protocol-property-effects.test.ts` ("a NESTED and an INDEXED
  // receiver both infer `state`").
  //
  // An `object{…}` body may only be the definition of a named type, so the
  // object case has no structural spelling of its own; `record{…}` is the
  // structural counterpart it is compared against here.
  const nom = new ComputeEngine();
  nom.declareType('Outer', 'object{x: real}');
  nom.declareType('Rec', 'record{x: real}');
  nom.declareType('RecAlias', 'record{x: real}', { alias: true });

  it('the named and the structural spelling agree on `infinity` and `nan`', () => {
    for (const spelling of ['Outer', 'Rec', 'RecAlias', 'record{x: real}']) {
      expect(nom.type(spelling).isDisjointFrom('infinity')).toBe(true);
      expect(nom.type(spelling).isDisjointFrom('nan')).toBe(true);
      expect(nom.type(spelling).isDisjointFrom('signed_infinity')).toBe(true);
    }
  });

  it('a primitive-bodied nominal type is disjoint from what its body is', () => {
    expect(nom.type('Outer').isDisjointFrom('string')).toBe(true);
    // In-file control that the verdicts above are not a blanket `true`: the
    // body of `Rec` overlaps this one.
    expect(nom.type('Rec').isDisjointFrom('record{x: number}')).toBe(false);
  });

  it('never claims two names over the same body are disjoint', () => {
    // Only the positive direction is inherited. Two distinct nominal types
    // with the same definition overlap as far as this predicate can tell, and
    // claiming otherwise would feed negation subtyping (`A <: !B`).
    nom.declareType('Meters', 'number');
    nom.declareType('Feet', 'number');
    expect(nom.type('Meters').isDisjointFrom('Feet')).toBe(false);
    expect(nom.type('Meters').isDisjointFrom('number')).toBe(false);
    expect(nom.type('number').isDisjointFrom('Meters')).toBe(false);
  });

  it('terminates on a RECURSIVE nominal type', () => {
    // The definition mentions the name it defines, so an unguarded unfold
    // would spin.
    nom.declareType('Node', 'object{kids: list<Node>}');
    expect(nom.type('Node').isDisjointFrom('string')).toBe(true);
    expect(nom.type('Node').isDisjointFrom('Node')).toBe(false);
  });
});

describe('`provablyDisjointByTag` reads the tag of a nominal value', () => {
  const ce = new ComputeEngine();
  ce.declareType('Meters', 'number');
  ce.declareType('Feet', 'number');
  ce.declareType('Length', 'Meters | Feet', { alias: true });
  ce.declareType('Body', 'object{x: real}');
  // A finite value of `Chain` holds a finite number of `Meters`.
  ce.declareType('Chain', 'nothing | tuple<Meters, Chain>', { alias: true });
  ce.declareType('Cell', 'tuple<x: T>', { typeParams: 'T' });
  // Aliases that reach themselves with no smaller value.
  ce.declareType('Tree', 'number | broadcastable<Tree>', { alias: true });
  ce.declareType('TreeM', 'Meters | broadcastable<TreeM>', { alias: true });
  ce.declareType('Meet', 'number | (Meet & list<any>)', { alias: true });
  const disjoint = (a: string, b: string): boolean => {
    const answer = provablyDisjointByTag(ce.type(a).type, ce.type(b).type);
    // The relation is symmetric.
    expect(provablyDisjointByTag(ce.type(b).type, ce.type(a).type)).toBe(
      answer
    );
    return answer;
  };

  it.each([
    ['Meters', 'Feet'],
    ['Meters', 'number'],
    ['Meters', 'Feet | string'],
    ['Meters', '!Meters'],
    ['Meters', 'broadcastable<Feet>'],
    ['tuple<Meters, string>', 'tuple<Feet, string>'],
    ['Meters', 'Tree'],
    ['tuple<Meters>', 'tuple<Tree>'],
    ['Meters', 'Meet'],
  ])('%s and %s share no value', (a, b) => {
    expect(disjoint(a, b)).toBe(true);
  });

  it.each([
    ['Meters', 'Meters'],
    ['Meters', 'Length'],
    ['Length', 'Length'],
    ['Meters', 'Meters | string'],
    ['Meters', '!Feet'],
    ['Meters', '!number'],
    ['Meters', 'broadcastable<Meters>'],
    ['Meters', 'value'],
    ['Meters', 'any'],
    ['Meters', 'unknown'],
    ['Body', 'object'],
    ['list<Meters>', 'list<Feet>'],
    ['tuple<Meters, string>', 'tuple<Length, string>'],
    ['Chain', 'Chain'],
    ['Meters', 'TreeM'],
    ['Cell<integer>', 'Cell<string>'],
  ])('%s and %s can share a value', (a, b) => {
    expect(disjoint(a, b)).toBe(false);
  });
});
