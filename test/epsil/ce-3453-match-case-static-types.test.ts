import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3453: a `MatchCase` keeps its operands raw, so a name in a case has no
// type there. The check of the declared results and of the declarations reads
// the canonical form of each case (`matchCaseClosures()` in
// `src/epsil/static-diagnostics.ts`).
//

const SP = 'type sp = record{n: integer}\nfunction sp(k: integer) { {n: k} }\n';

/** The text at the range of each `incompatible-type` diagnostic. */
function sites(source: string): string[] {
  return checkEpsil(new ComputeEngine(), source)
    .diagnostics.filter((d) => d.code === 'incompatible-type')
    .map((d) => source.slice(d.range[0], d.range[1]));
}

describe('CE-3453 A VALUE IN A MATCH CASE HAS ITS STATIC TYPE', () => {
  // The witnesses: the check reports what the run refuses.
  test.each([
    [
      `function f(k: string) -> integer { match k { "a" => 1; _ => k } }
f("b")`,
      'k',
      'The value `k` of type `string` is not compatible with the declared result type `integer`',
      'Error(ErrorCode("incompatible-type", "integer", "string"), "b")',
    ],
    [
      `type sp = record{n: integer}
function make(k: integer) -> sp { match k { 1 => sp({n: 1}); _ => ({n: k}) } }
make(2)`,
      '{n: k}',
      'The value `{"n": k}` of type `record{n: integer}` is not compatible with the declared result type `sp`',
      'Error(ErrorCode("incompatible-type", "sp", "record{n: integer}"), {"n" -> 2})',
    ],
    [
      `type sp = record{n: integer}
function make(k: integer) -> sp {
  let a = {n: k}
  match k { 1 => sp({n: 1}); _ => a }
}
make(2)`,
      'a',
      'The value `a` of type `record{n: integer}` is not compatible with the declared result type `sp`',
      'Error(ErrorCode("incompatible-type", "sp", "record{n: integer}"), {"n" -> 2})',
    ],
  ])('a witness: %s', (source, site, message, value) => {
    const { diagnostics } = checkEpsil(new ComputeEngine(), source);
    expect(
      diagnostics.map((d) => [
        d.severity,
        d.code,
        source.slice(d.range[0], d.range[1]),
        d.message[1],
      ])
    ).toEqual([['error', 'incompatible-type', site, message]]);
    expect(executeEpsil(new ComputeEngine(), source).value.toString()).toBe(
      value
    );
  });

  test.each([
    // A block, an `if` and a `match` in a case.
    [
      'function f(k: string) -> integer { match k { "a" => 1; _ => { k } } }',
      ['k'],
    ],
    [
      'function f(k: string) -> integer { match k { "a" => 1; _ => if k == "b" { 2 } else { k } } }',
      ['k'],
    ],
    [
      'function f(k: string) -> integer { match k { "a" => 1; _ => match k { "b" => 2; _ => k } } }',
      ['k'],
    ],
    // Each case is reported once, at its own site.
    [
      'function f(k: string) -> integer { match k { "a" => k; _ => "b" } }',
      ['k', '"b"'],
    ],
    // The guard narrows the type in its case.
    [
      'function f(k: string | integer) -> integer { match k { _ if k is string => k; _ => 1 } }',
      ['k'],
    ],
    // A local of the case.
    [
      `${SP}function make(k: integer) -> sp { match k { 1 => sp(1); _ => { let a = {n: k}; a } } }`,
      ['a'],
    ],
    // A local of a case is not the local of the same name outside it.
    [
      `${SP}function make(k: integer) -> sp { match k { 1 => { let a = sp(1); 0 }; _ => 0 }; let a = {n: k}; a }`,
      ['a'],
    ],
    // A declaration and a function in a case.
    [
      'function f(k: string) { match k { "a" => 1; _ => { let x: integer = k; x } } }',
      ['let x: integer = k'],
    ],
    [
      'let k = "b"\nmatch k { "a" => 1; _ => { let x: integer = k; x } }',
      ['let x: integer = k'],
    ],
    [
      'function f(k: string) { match k { "a" => 1; _ => { function g() -> integer { k }; g() } } }',
      ['k'],
    ],
  ])('a diagnostic: %s', (source, expected) => {
    expect(sites(source)).toEqual(expected);
  });

  test.each([
    'function f(k: string) -> string { match k { "a" => "q"; _ => k } }',
    // The types overlap, and a parameter without a type.
    'function f(k: real) -> integer { match k { 1 => 1; _ => k } }',
    'function f(k) -> integer { match k { "a" => 1; _ => k } }',
    // The name is bound by the pattern, not by the function.
    'function f(k: string) -> integer { match 3 { k => k } }',
    'function f(k: string) -> integer { match [1, 2] { [k, ...r] => k } }',
    // The guard narrows the type in its case and in the later cases.
    'function f(k: string | integer) -> string { match k { _ if k is string => k; _ => "z" } }',
    'function f(k: string | integer) -> integer { match k { _ if k is string => 0; _ => k } }',
    // A value made by the constructor, also in a local of the case.
    `${SP}function make(k: integer) -> sp { let a = {n: k}; match k { 1 => { let a = sp(1); a }; _ => sp(k) } }`,
    `${SP}function make(k: integer) -> sp { let a: value = {n: k}; match a { _ if a is sp => a; _ => sp(1) } }`,
  ])('no diagnostic: %s', (source) => {
    expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
  });
});

// A use of a parameter without a type (`v + 1`) gives it the type `number` in
// the whole function, but a run that does not reach that use can read another
// value: the check does not judge the parameter by that type.
describe('CE-3453 A TYPE THAT COMES ONLY FROM THE USES OF A NAME', () => {
  test.each([
    'function f(k) -> string { match k { _ if k is number => { let s = sin(k); if s > 0 { "pos" } else { "neg" } }; _ => k } }\nf("z")',
    'function f(v, kind: string) -> string { match kind { "num" => String(v + 1); _ => v } }\nf("z", "str")',
    'function f(v, kind: string) -> string { if kind == "num" { String(v + 1) } else { v } }\nf("z", "str")',
    // The case whose guard proves the type.
    'function f(k) -> string { match k { _ if k is string => k; _ => String(sin(k)) } }\nf("z")',
    // A name that the pattern binds.
    'function f(k: value) -> string { match k { n => if n is number { String(sin(n)) } else { n } } }\nf("z")',
    // A declaration.
    'function f(v, kind: string) { match kind { "num" => sin(v); _ => { let s: string = v; s } } }\nf("z", "str")',
    'function f(v, kind: string) { if kind == "num" { sin(v) } else { let s: string = v; s } }\nf("z", "str")',
    // A local that copies the parameter.
    'function f(v, kind: string) -> string { match kind { "num" => String(v + 1); _ => { let w = v; w } } }\nf("z", "str")',
  ])('no diagnostic: %s', (source) => {
    expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
    expect(executeEpsil(new ComputeEngine(), source).value.toString()).toBe(
      '"z"'
    );
  });

  // The type of an element, or of `??`, rests on the type of the parameter.
  test.each([
    'function f(v, kind: string) -> string { match kind { "num" => String(v[1] + 1); _ => v[1] } }\nf(["z"], "str")',
    'function f(v, kind: string) -> string { if kind == "num" { String(v[1] + 1) } else { v[1] } }\nf(["z"], "str")',
    'function f(v, kind: string) -> string { match kind { "num" => String(v[1] + 1); _ => first(v) } }\nf(["z"], "str")',
    'function f(v, kind: string) -> string { match kind { "num" => String(v[1] + 1); _ => { let w = v[1]; w } } }\nf(["z"], "str")',
    'function f(v, kind: string) -> string { match kind { "num" => String(v + 1); _ => v ?? "a" } }\nf("z", "str")',
    // So does the result of a function that returns its parameter.
    'function id(x) { x }\nfunction f(v, kind: string) -> string { match kind { "num" => String(id(v) + 1); _ => id(v) } }\nf("z", "str")',
    'function id(x) { x }\nfunction f(v, kind: string) -> string { if kind == "num" { String(id(v) + 1) } else { id(v) } }\nf("z", "str")',
  ])('no diagnostic: %s', (source) => {
    expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
    expect(executeEpsil(new ComputeEngine(), source).value.toString()).toBe(
      '"z"'
    );
  });

  test('no diagnostic: an index without a type can be a list', () => {
    const source =
      'function f(v, xs: list<integer>) { let s: list<integer> = xs[v]; s }\nf([1, 2], [1, 2])';
    expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
    expect(executeEpsil(new ComputeEngine(), source).value.toString()).toBe(
      '[1,2]'
    );
  });

  test('no diagnostic: the field of a record', () => {
    const source =
      'function f(v, kind: string) -> record{n: string} { if kind == "num" { {n: String(v + 1)} } else { {n: v} } }\nf("z", "str")';
    expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
    expect(executeEpsil(new ComputeEngine(), source).value.toString()).toBe(
      '{"n" -> "z"}'
    );
  });

  test.each([
    // The type of an operation, and of a local that holds a literal.
    [
      'function f(v, kind: string) -> string { match kind { "num" => "a"; _ => v + 1 } }',
      ['v + 1'],
    ],
    [
      'function f(v) -> string { let g = 3; match v { 1 => g; _ => "b" } }',
      ['g'],
    ],
    // Another field does not fit.
    [
      'function f(v) -> record{n: string, m: string} { if v + 1 > 0 { {n: v, m: 5} } else { {n: "a", m: "b"} } }',
      ['{n: v, m: 5}'],
    ],
    // The index, the count or the predicate does not give the type.
    [
      'function f(v, xs: list<integer>) { let s: string = xs[v]; s }',
      ['let s: string = xs[v]'],
    ],
    [
      'function f(i, j, m: matrix<integer>) { let s: string = m[i, j]; s }',
      ['let s: string = m[i, j]'],
    ],
    [
      'function f(p, xs: list<integer>) { let s: string = filter(xs, p); s }',
      ['let s: string = filter(xs, p)'],
    ],
    // A function whose body ends with an operation, also a recursive one.
    ['function g(x) { x + 1 }\nfunction f(v) -> string { g(v) }', ['g(v)']],
    [
      'function g(x) { if x > 0 { g(x - 1) } else { 3 } }\nfunction f(v) -> string { v + g(v) }',
      ['v + g(v)'],
    ],
    // Another element of a tuple does not fit, or the length is wrong.
    [
      'function f(v, k: string) { let p: tuple<integer, integer> = (v, k); p }',
      ['let p: tuple<integer, integer> = (v, k)'],
    ],
    [
      'function f(v) { let s = v + 1; let p: tuple<integer, integer> = (v, 1, 2); p[1] + s }',
      ['let p: tuple<integer, integer> = (v, 1, 2)'],
    ],
    // A plain literal is never a value of a nominal type.
    [
      'type sp = record{n: integer}\nfunction make(v, k: integer) -> sp { match k { 1 => sp({n: v + 1}); _ => ({n: v}) } }',
      ['{n: v}'],
    ],
  ])('a diagnostic: %s', (source, expected) => {
    expect(sites(source)).toEqual(expected);
  });
});
