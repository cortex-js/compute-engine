import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';

//
// CE-3196: a list, tuple, set or dictionary literal builds a plain value,
// which is never a value of a nominal type. The check of the program reports
// such a literal at a declared result or a declared type that names a
// nominal type (`plainStructureAtNominal` in
// `src/epsil/static-diagnostics.ts`), as the run does. The body of the
// constructor function of the type gives the payload, and is not judged.
//

/** The text at the range of each `incompatible-type` diagnostic. */
function sites(source: string): string[] {
  return checkEpsil(new ComputeEngine(), source)
    .diagnostics.filter((d) => d.code === 'incompatible-type')
    .map((d) => source.slice(d.range[0], d.range[1]));
}

describe('CE-3196 PLAIN VALUE AT A NOMINAL TYPE', () => {
  test.each([
    // The witness.
    [
      'type sp = record{n: integer}\nfunction make(k: integer) -> sp { {n: k} }',
      '{n: k}',
    ],
    [
      'type sp = record{n: integer}\nfunction make(k: integer) -> sp { {n: 2} }',
      '{n: 2}',
    ],
    [
      'type pt = tuple<real, real>\nfunction make(k: real) -> pt { (k, k) }',
      '(k, k)',
    ],
    ['type v = list<real>\nfunction make(k: real) -> v { [k, 1] }', '[k, 1]'],
    // A union whose other members cannot hold the value.
    [
      'type sp = record{n: integer}\nfunction make(k: integer) -> sp | nothing { {n: k} }',
      '{n: k}',
    ],
    // A scalar at a union with a nominal member.
    [
      'type sp = record{n: integer}\nfunction make(k: integer) -> sp | integer { "a" }',
      '"a"',
    ],
    // A branch.
    [
      'type sp = record{n: integer}\nfunction sp(k: integer) { {n: k} }\nfunction make(k: integer) -> sp { if k > 0 { sp(k) } else { {n: 0} } }',
      '{n: 0}',
    ],
    // A declaration in a function body.
    [
      'type sp = record{n: integer}\nfunction g(k: integer) {\n  let x: sp = {n: k}\n  x\n}',
      'let x: sp = {n: k}',
    ],
    [
      'type pt = tuple<real, real>\nfunction g(k: real) {\n  let x: pt = (k, 1)\n  x\n}',
      'let x: pt = (k, 1)',
    ],
  ])('%s', (source, site) => {
    expect(sites(source)).toEqual([site]);
  });

  test('the message names the nominal type', () => {
    const [d] = checkEpsil(
      new ComputeEngine(),
      'type sp = record{n: integer}\nfunction make(k: integer) -> sp { {n: k} }'
    ).diagnostics.filter((d) => d.code === 'incompatible-type');
    expect(d.message[1]).toBe(
      'The value `{"n": k}` of type `record{n: integer}` is not compatible with the declared result type `sp`'
    );
  });

  test.each([
    // The body of a constructor function gives the payload.
    'type sp = record{n: integer}\nfunction sp(k: integer) -> sp { {n: k} }',
    'type pt = tuple<x: real, y: real>\nfunction pt(r: real) -> pt { (r, 2 * r) }',
    // A value built by the constructor.
    'type sp = record{n: integer}\nfunction sp(k: integer) { {n: k} }\nfunction make(k: integer) -> sp { sp(k) }',
    'type pt = tuple<real, real>\nfunction make(k: real) -> pt { pt(k, k) }',
    // A member of the union holds the plain value.
    'type sp = record{n: integer}\nfunction make(k: integer) -> sp | record{n: integer} { {n: k} }',
    // The run does not judge these results yet (CE-3301).
    'type sp = record{n: integer}\nfunction sp(k: integer) { {n: k} }\ntype sps = list<sp>\nfunction make(k: integer) -> sps { [sp(k)] }',
    'type s = set<integer>\nfunction make(k: integer) -> s { set(k) }',
    'type sp = record{n: integer}\nfunction make(k: integer) -> sp | integer { set(k) }',
    'type sp = record{n: integer}\nfunction sp(k: integer) { {n: k} }\ntype sq = record{q: integer}\nfunction make(k: integer) -> sq { sp(k) }',
    // An alias is not a nominal type.
    'type alias pair = tuple<real, real>\nfunction make(k: real) -> pair { (k, k) }',
    'type alias pair = tuple<real, real>\nfunction g(k: real) {\n  let x: pair = (k, 1)\n  x\n}',
  ])('no diagnostic: %s', (source) => {
    expect(sites(source)).toEqual([]);
  });
});
