import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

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
    // An alias is not a nominal type.
    'type alias pair = tuple<real, real>\nfunction make(k: real) -> pair { (k, k) }',
    'type alias pair = tuple<real, real>\nfunction g(k: real) {\n  let x: pair = (k, 1)\n  x\n}',
  ])('no diagnostic: %s', (source) => {
    expect(sites(source)).toEqual([]);
  });
});

// A name that always holds a plain literal is judged as that literal.
describe('CE-3303 A PLAIN VALUE IN A VARIABLE AT A NOMINAL TYPE', () => {
  const SP =
    'type sp = record{n: integer}\nfunction sp(k: integer) { {n: k} }\n';

  // The witnesses: the check reports what the run refuses.
  test.each([
    [
      `type sp = record{n: integer}
function make(k: integer) -> sp {
  let a = {n: k}
  a
}
make(2)`,
      'a',
      'The value `a` of type `record{n: integer}` is not compatible with the declared result type `sp`',
      'Error(ErrorCode("incompatible-type", "sp", "record{n: integer}"), {"n" -> 2})',
    ],
    [
      `type pt = tuple<real, real>
function make(k: real) -> pt {
  let a = (k, k)
  a
}
make(2)`,
      'a',
      'The value `a` of type `tuple<real, real>` is not compatible with the declared result type `pt`',
      'Error(ErrorCode("incompatible-type", "pt", "tuple<integer, integer>"), (2, 2))',
    ],
    // A parameter: no value has both record types.
    [
      `type sp = record{n: integer}
function make(r: record{n: string}) -> sp | integer { r }
make({n: "a"})`,
      'r',
      'The value `r` of type `record{n: string}` is not compatible with the declared result type `integer | sp`',
      'Error(ErrorCode("incompatible-type", "integer | sp", "record{n: string}"), {"n" -> "a"})',
    ],
  ])('a witness: %s', (source, site, message, value) => {
    const found = checkEpsil(new ComputeEngine(), source).diagnostics.filter(
      (d) => d.code === 'incompatible-type'
    );
    expect(found.map((d) => source.slice(d.range[0], d.range[1]))).toEqual([
      site,
    ]);
    expect(found[0].message[1]).toBe(message);
    expect(executeEpsil(new ComputeEngine(), source).value.toString()).toBe(
      value
    );
  });

  test.each([
    // A constant, a list, a set, and a name that holds another name.
    [`${SP}function make(k: integer) -> sp { const a = {n: k}; a }`, 'a'],
    [
      'type v = list<real>\nfunction make(k: real) -> v { let a = [k, 1]; a }',
      'a',
    ],
    [
      'type s = set<integer>\nfunction make(k: integer) -> s { let a = set(k); a }',
      'a',
    ],
    [
      `${SP}function make(k: integer) -> sp { let a = {n: k}; let b = a; b }`,
      'b',
    ],
    // An annotation that is not the nominal type.
    [
      `${SP}function make(k: integer) -> sp { let a: record{n: integer} = {n: k}; a }`,
      'a',
    ],
    // A union, and a branch.
    [
      `${SP}function make(k: integer) -> sp | nothing { let a = {n: k}; if k > 3 { a } else { nothing } }`,
      'a',
    ],
    // A declaration, in a function and in a block.
    [
      `${SP}function make(k: integer) { let a = {n: k}; let x: sp = a; x }`,
      'let x: sp = a',
    ],
    [`${SP}do { let a = {n: 1}; let x: sp = a; x }`, 'let x: sp = a'],
    // The local of an outer function.
    [
      `${SP}function make(k: integer) -> sp { let a = {n: k}; function g() -> sp { a }; g() }`,
      'a',
    ],
    // The outer `a` is plain, and the inner one is not.
    [
      `${SP}function make(k: integer) -> sp { let a = {n: k}; if k > 0 { let a = sp(1); a } else { a } }`,
      'a',
    ],
    // The declaration that fails is reported, and not the read of its name.
    [
      `${SP}function make(k: integer) -> sp { let a: sp = {n: k}; a }`,
      'let a: sp = {n: k}',
    ],
  ])('a diagnostic: %s', (source, site) => {
    expect(sites(source)).toEqual([site]);
  });

  test.each([
    // The local can have another value at the read.
    `${SP}function make(k: integer) -> sp { let a: value = {n: k}; a = sp(3); a }`,
    `${SP}function make(k: integer) -> sp { let a: value = {n: k}; let g = () => { a = sp(1) }; g(); a }`,
    `${SP}function make(k: integer) -> sp { let a: value = {n: k}; match k { 1 => 0; _ => { a = sp(7); 0 } }; a }`,
    // The assignment is refused, with an error of its own.
    `${SP}function make(k: integer) -> sp { let a = {n: k}; for i in 1..2 { a = sp(i) }; a }`,
    // The value is made by the constructor.
    `${SP}function make(k: integer) -> sp { let a = sp(k); a }`,
    // The body of the constructor function gives the payload.
    'type sp = record{n: integer}\nfunction sp(k: integer) -> sp { let a = {n: k}; a }',
    // Another member of the union holds the plain value.
    `${SP}function make(k: integer) -> sp | record{n: real} { let a = {n: k}; a }`,
    `${SP}function make(k: integer) -> sp | record{n: real} { let a = {n: 0 / 0}; a }`,
    // An alias is not a nominal type.
    'type alias pair = tuple<real, real>\nfunction make(k: real) -> pair { let a = (k, k); a }',
    // The type of the local admits an `sp`, so the program can test it.
    `${SP}function make(k: integer) -> sp { let a: value = {n: k}; let g = (x) => x is sp; if g(a) { a } else { sp(1) } }`,
    `${SP}function make(k: integer) -> sp { let a: value = {n: k}; let b = [a]; if b[1] is sp { a } else { sp(1) } }`,
    `${SP}function make(k: integer) -> sp { let a: sp | record{n: integer} = {n: k}; if a is sp { a } else { sp(1) } }`,
    `${SP}function make(k: integer) -> sp { let a: value = {n: k}; if a is sp { a } else { sp(1) } }`,
    `${SP}function make(k: integer) -> sp { let a: sp | record{n: integer} = {n: k}; if k > 0 && a is sp { a } else { sp(1) } }`,
    `${SP}function make(k: integer) -> sp { let a: sp | record{n: integer} = {n: k}; let b = a; if b is sp { a } else { sp(1) } }`,
    `${SP}function make(k: integer) -> sp { let a: value = {n: k}; if a is sp { let x: sp = a; x } else { sp(1) } }`,
    // The run gives the list, whose type it does not refuse.
    'function make(k: integer) -> list<integer> { let a = [1.5]; a }',
  ])('no diagnostic: %s', (source) => {
    expect(sites(source)).toEqual([]);
  });
});

// The function that returns a value outside its declared result type gives
// the error, not a later function that receives the value.
describe('CE-3301 A RESULT THAT IS NOT OF THE DECLARED NOMINAL TYPE', () => {
  const run = (source: string): string =>
    executeEpsil(new ComputeEngine(), source).value.toString();

  const SP =
    'type sp = record{n: integer}\nfunction sp(k: integer) { {n: k} }\n';
  const UNITS = 'type meters = real\ntype feet = real\n';
  const OPT = 'type opt<T> = some(v: T) | none()\n';
  const COUNTERS =
    'type Counter = object{n: integer}\ntype Other = object{n: integer}\n';

  const mismatch = (expected: string, actual: string, value: string) =>
    `Error(ErrorCode("incompatible-type", "${expected}", "${actual}"), ${value})`;

  test('the witness', () => {
    const source = `type sp = record{n: integer}
function sp(k: integer) { {n: k} }
type sps = list<sp>
function make(k: integer) -> sps { [sp(k)] }
function h(s: sps) { 1 }
(make(2), h(make(2)))`;
    // The call of `h` gives the error of `make`, its argument.
    const error = mismatch('sps', 'list<sp^1>', '[sp({"n" -> 2})]');
    expect(run(source)).toBe(`(${error}, ${error})`);
    expect(sites(source)).toEqual(['[sp(k)]']);
  });

  // The value of the call, and the sites that the static check reports.
  test.each([
    [
      'type s = set<integer>\nfunction make(k: integer) -> s { set(k) }\nmake(2)',
      mismatch('s', 'set<integer>', 'Set(2)'),
      ['set(k)'],
    ],
    [
      `${SP}type pair = tuple<sp, sp>\nfunction make(k: integer) -> pair { (sp(k), sp(k)) }\nmake(2)`,
      mismatch('pair', 'tuple<sp, sp>', '(sp({"n" -> 2}), sp({"n" -> 2}))'),
      ['(sp(k), sp(k))'],
    ],
    [
      `${SP}type sq = record{q: integer}\nfunction make(k: integer) -> sq { sp(k) }\nmake(2)`,
      mismatch('sq', 'sp', 'sp({"n" -> 2})'),
      ['sp(k)'],
    ],
    [
      `${SP}function make(k: integer) -> sp | integer { set(k) }\nmake(2)`,
      mismatch('integer | sp', 'set<integer>', 'Set(2)'),
      ['set(k)'],
    ],
    [
      `${SP}function make(k: integer) -> sp | nothing { [sp(k)] }\nmake(2)`,
      mismatch('nothing | sp', 'list<sp^1>', '[sp({"n" -> 2})]'),
      ['[sp(k)]'],
    ],
    // Two nominal types with one definition are two types.
    [
      `${UNITS}function make(k: real) -> meters { feet(k) }\nmake(3)`,
      mismatch('meters', 'feet', 'feet(3)'),
      ['feet(k)'],
    ],
    [
      `${COUNTERS}function make(k: integer) -> Counter { Other(n: k) }\nmake(1)`,
      mismatch('Counter', 'Other', 'Other(n: 1)'),
      ['Other(n: k)'],
    ],
    // A plain list is not an `s`, also with a symbolic element.
    [
      'type s = list<integer>\nfunction make(k) -> s { [k] }\nmake(z)',
      mismatch('s', 'vector<1>', '[z]'),
      [],
    ],
    // A lazy collection.
    [
      'type s = list<integer>\nfunction make(k: integer) -> s { 1..k }\nmake(2)',
      mismatch('s', 'range', '1..2'),
      [],
    ],
    // A tagged value at a type that its definition does not overlap.
    [
      `${UNITS}function make(k: real) -> string { meters(k) }\nmake(3)`,
      mismatch('string', 'meters', 'meters(3)'),
      ['meters(k)'],
    ],
    // An element of a collection.
    [
      `${UNITS}function make(k: real) -> list<meters> { [feet(k)] }\nmake(3)`,
      mismatch('list<meters>', 'list<feet^1>', '[feet(3)]'),
      [],
    ],
    [
      'function make(k: integer) -> set<string> { set(k) }\nmake(1)',
      mismatch('set<string>', 'set<integer>', 'Set(1)'),
      [],
    ],
    // A type argument.
    [
      `${OPT}function make(k: integer) -> opt<string> { some(k) }\nmake(1)`,
      mismatch('none | some<string>', 'some<integer>', 'some(1)'),
      [],
    ],
    [
      `${UNITS}${OPT}function make(k: integer) -> opt<meters> { some(feet(k)) }\nmake(1)`,
      mismatch('none | some<meters>', 'some<feet>', 'some(feet(1))'),
      [],
    ],
    // A lazy collection that is not a broadcast, in a call with a list
    // argument.
    [
      'type s = list<integer>\nfunction make(xs: list<integer>) -> s { map(x => x + 1, xs) }\nmake([1, 2])',
      mismatch('s', 'vector<integer^2>', 'Map((x) => x + 1, [1,2])'),
      [],
    ],
    [
      'type s = list<integer>\nfunction make(xs: list<integer>, k: integer) -> s { 1..k }\nmake([1, 2], 2)',
      mismatch('s', 'range', '1..2'),
      [],
    ],
  ])('an error: %s', (source, value, reported) => {
    expect(run(source)).toBe(value);
    expect(sites(source)).toEqual(reported);
  });

  test.each([
    // A value that the constructor of the type makes.
    [
      `${SP}type sps = list<sp>\nfunction make(k: integer) -> sps { sps([sp(k)]) }\nmake(2)`,
      'sps([sp({"n" -> 2})])',
    ],
    [
      `${SP}function make(k: integer) -> list<sp> { [sp(k)] }\nmake(2)`,
      '[sp({"n" -> 2})]',
    ],
    [
      `${COUNTERS}function make(k: integer) -> Counter { Counter(n: k) }\nmake(1)`,
      'Counter(n: 1)',
    ],
    // A member of the union holds the plain list, with an absent element too.
    [
      'type s = list<integer>\nfunction make(k) -> s | list<integer> { [Missing, k] }\nmake(1)',
      '["Missing",1]',
    ],
    // The definition of the type, as compiled code accepts it.
    [
      'type XS = tuple<x: real, s: string>\nfunction make(k: real) -> tuple<x: real, s: string> { XS(k, "a") }\nmake(3)',
      'XS(3, "a")',
    ],
    // A type that admits every value.
    [
      `${UNITS}function make(k: real) -> value { meters(k) }\nmake(3)`,
      'meters(3)',
    ],
    // The broadcast over a list argument.
    [
      `${SP}function make(k: list<integer>) -> sp { map(x => sp(x), k) }\nmake([2, 3])`,
      '[sp({"n" -> 2}),sp({"n" -> 3})]',
    ],
    [
      `${SP}function make(k: list<list<integer>>) -> sp { map(r => map(x => sp(x), r), k) }\nmake([[2], [3]])`,
      '[[sp({"n" -> 2})],[sp({"n" -> 3})]]',
    ],
    // A broadcast over a symbolic argument.
    [
      `${UNITS}function make(xs) -> meters { map(x => meters(x), xs) }\nmake(z)`,
      'Map((x) => meters(x), z)',
    ],
    // A recursive element type ends the check, with no decision.
    [
      `type alias tree = list<tree>\n${SP}function kids(k) -> tree { [] }\nfunction make(xs) -> sp { map(x => kids(x), xs) }\nmake(z)`,
      'Map((x) => kids(x), z)',
    ],
    // An absent payload.
    [
      `${OPT}function make(k) -> opt<real> { some(Missing) }\nmake(1)`,
      'some("Missing")',
    ],
    [
      `${OPT}function make(k) -> opt<real> { some(0 / 0) }\nmake(1)`,
      'some(NaN)',
    ],
    // The float of a rational, in a tagged value and next to one.
    [
      `${OPT}function make(k: integer) -> opt<rational> { some(1 / k) }\nN(make(4))`,
      'some(0.25)',
    ],
    [
      `${UNITS}function make(k: integer) -> tuple<rational, meters> { (1 / k, meters(k)) }\nN(make(4))`,
      '(0.25, meters(4))',
    ],
    // `NaN` and `Missing` are not judged.
    [
      `${UNITS}function make(k) -> list<meters> { [meters(k), Missing] }\nmake(1)`,
      '[meters(1),"Missing"]',
    ],
    // A symbolic value can still conform.
    [`${SP}function make(k) -> sp { z }\nmake(2)`, 'z'],
    [`${OPT}function make(k) -> opt<integer> { some(z) }\nmake(3)`, 'some(z)'],
  ])('a value: %s', (source, value) => {
    expect(run(source)).toBe(value);
    expect(sites(source)).toEqual([]);
  });

  test('the asynchronous route gives the same error', async () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'type s = set<integer>\nfunction make(k: integer) -> s { set(k) }'
    );
    const value = await ce.box(['make', 2]).evaluateAsync();
    expect(value.toString()).toBe(mismatch('s', 'set<integer>', 'Set(2)'));
  });
});
