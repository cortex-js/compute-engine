/**
 * A function in a field of a record, called through the record (CE-3496.4,
 * `docs/COMPILATION-MODEL.md`, "Function values"): a record made by its
 * constructor function, and a list of records whose functions differ, where
 * the call is a branch on the index of the function.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import { executeEpsil } from '../../../../src/epsil';

const CH = `type ch = record{ g: (real) -> number, k: integer }
function ch(g: (real) -> number, k: integer) { {g, k} }
function all(cs: list<ch>, x: real) { map(c => c.g(x), cs) }
function sumOf(cs: list<ch>, x: real) {
  let s = 0
  for c in cs { s = s + c.g(x) * c.k }
  s
}
`;
const UN = `type un = record{ g: function, k: integer }
function un(g: function, k: integer) { {g, k} }
`;
const TWO = '[ch(x => x + 1, 1), ch(x => x^2, 2)]';

function program(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const definition = ce.lookupDefinition('go') as any;
  const run = () =>
    compile(definition.operator._lambdaLiteral, {
      to: 'javascript',
      fallback: false,
    } as any) as any;
  return { ce, run };
}

const flat = (x: any): any[] =>
  Array.isArray(x) || ArrayBuffer.isView(x)
    ? [...(x as any)].flatMap(flat)
    : [x];
const reference = (x: any): any[] =>
  x.operator === 'Tuple'
    ? x.ops.flatMap(reference)
    : x.isCollection
      ? [...x.each()].flatMap(reference)
      : [x.N().re];

describe('CE-3496.4: a call through a field that holds a function', () => {
  test.each<[string, string]>([
    ['one function', `${CH}function go(u: real) { all([ch(x => x + 1, 1)], u) }`],
    ['two functions', `${CH}function go(u: real) { all(${TWO}, u) }`],
    [
      'three functions',
      `${CH}function go(u: real) { all([ch(x => x + 1, 1), ch(x => x^2, 2), ch(x => sin(x), 3)], u) }`,
    ],
    [
      'two elements with equal functions',
      `${CH}function go(u: real) { all([ch(x => x + 1, 1), ch(x => x + 1, 2), ch(x => 2 * x, 3)], u) }`,
    ],
    ['a loop over the records', `${CH}function go(u: real) { sumOf(${TWO}, u) }`],
    [
      'an element at an index',
      `${CH}function f(cs: list<ch>, x: real) { let s = 0; for i in 1..2 { s = s + cs[i].g(x) * cs[i].k }; s }
function go(u: real) { f(${TWO}, u) }`,
    ],
    [
      'a list passed through two functions',
      `${CH}function pre(cs: list<ch>, x: real) { all(cs, x) }\nfunction go(u: real) { pre(${TWO}, u) }`,
    ],
    [
      'two lists of different functions given to one function',
      `${CH}function go(u: real) { sumOf(${TWO}, u) + 100 * sumOf([ch(x => x - 1, 1), ch(x => 7, 2)], u) }`,
    ],
    [
      'functions of an integer and of a real result',
      `${CH}function go(u: real) { all([ch(x => 3, 1), ch(x => x / 2, 2)], u) }`,
    ],
    [
      'a record local that is written',
      `${CH}function f(cs: list<ch>, x: real) { let c = cs[1]; let s = c.g(x); c = cs[2]; s + 10 * c.g(x) }
function go(u: real) { f(${TWO}, u) }`,
    ],
    [
      'a record that a function returns',
      `${CH}function pick(cs: list<ch>, u: real) { if u > 1 { cs[1] } else { cs[2] } }
function go(u: real) { let c = pick(${TWO}, u); c.g(u) }`,
    ],
    [
      'a parameter with the name of a local of the caller',
      `${CH}function f(cs: list<ch>, x: real) { let y = 100; map(c => c.g(x) + y, cs) }
function go(u: real) { f([ch(y => y + 1, 1), ch(y => y^2, 2)], u) }`,
    ],
    [
      'functions that give a list',
      `${UN}function f(cs: list<un>, x: real) { let s = [0, 0]; for c in cs { s = s + c.g(x) }; s }
function go(u: real) { f([un(x => [x, 1], 1), un(x => [1, x^2], 2)], u) }`,
    ],
    [
      'a record with a signature, given directly',
      `${CH}function one(c: ch, x: real) { c.g(x) * c.k }\nfunction go(u: real) { one(ch(x => x^2, 3), u) }`,
    ],
    [
      'two fields that hold functions',
      `type tw = record{ f: (real) -> number, g: (real) -> number }
function tw(f: (real) -> number, g: (real) -> number) { {f, g} }
function both(cs: list<tw>, x: real) { map(c => c.f(c.g(x)), cs) }
function go(u: real) { both([tw(x => x + 1, x => 2 * x), tw(x => x^2, x => 3 * x)], u) }`,
    ],
    [
      'an argument with an effect, evaluated once',
      `${UN}function f(cs: list<un>) { let n = 0; let s = 0; for c in cs { s = 10 * s + c.g(do { n = n + 1; n }) }; (s, n) }
function go(u: real) { f([un(x => x + 1, 1), un(x => x^2, 2)]) }`,
    ],
    [
      'the index before the argument',
      `${CH}function f(cs: list<ch>, x: real) { let n = 1; let s = cs[do { n = 2; 2 }].g(n * x); (s, n) }
function go(u: real) { f(${TWO}, u) }`,
    ],
    [
      'a random argument',
      `${UN}function f(cs: list<un>) { let s = 0; for c in cs { s = 10 * s + c.g(random()) }; s + random() }
function go(u: real) { withRandomSeed(5, f([un(x => x + 1, 1), un(x => x^2, 2)])) }`,
    ],
  ])('%s', (_, source) => {
    const { ce, run } = program(source);
    const { run: f } = run();
    for (const u of [3, 0.5]) {
      const want = reference(ce.box(['go', u] as any).evaluate());
      const got = flat(f(u));
      expect(got).toHaveLength(want.length);
      got.forEach((x, i) => expect(x).toBeCloseTo(want[i], 10));
    }
  });

  test('a call is a branch, with no test for one function', () => {
    const body = (list: string) =>
      program(`${CH}function go(u: real) { sumOf(${list}, u) }`).run().code;
    expect(body(TWO)).toMatch(/\.g === 0/);
    expect(body('[ch(x => x + 1, 1)]')).not.toMatch(/\.g\b/);
  });

  const many = (n: number) =>
    `[${Array.from({ length: n }, (_, k) => `ch(x => x + ${k}, 1)`).join(', ')}]`;
  test('at most 16 functions in one field', () => {
    const at = (n: number) =>
      program(`${CH}function go(u: real) { sumOf(${many(n)}, u) }`);
    expect(at(16).run().run(2)).toBe(152);
    expect(() => at(17).run()).toThrow(/more than 16 different functions/);
  });

  test('a call in an argument of another one, up to 256 branches', () => {
    const at = (n: number) =>
      program(`${CH}function f(cs: list<ch>, x: real) { let s = 0; for c in cs { s = s + c.g(c.g(c.g(x))) }; s }
function go(u: real) { f(${many(n)}, u) }`);
    const { ce, run } = at(4);
    expect(run().run(2)).toBe(ce.box(['go', 2]).evaluate().re);
    expect(() => at(8).run()).toThrow(/more than 256 branches/);
  });

  test.each<[string, string, RegExp]>([
    [
      'a function that binds a local',
      `${CH}function go(u: real) { sumOf([ch(x => { let t = 2 * x; t * t }, 1), ch(x => x, 2)], u) }`,
      /binds no other name/,
    ],
    [
      'a function that reads a name of its caller',
      `${CH}function go(u: real) { sumOf([ch(x => x + u, 1), ch(x => x^2, 2)], u) }`,
      /reads only its parameters/,
    ],
    [
      'a function given by its name',
      `${CH}function go(u: real) { sumOf([ch(sin, 1), ch(cos, 2)], u) }`,
      /not a function literal/,
    ],
    [
      'a list given back to the host',
      `${CH}function go(u: real) { ${TWO} }`,
      /a record with a function in a field/,
    ],
    [
      'a record given back to the host',
      `${CH}function go(u: real) { ch(x => x + 1, 1) }`,
      /a record with a function in a field/,
    ],
    [
      'a dictionary given back to the host',
      `function f(h) { {f: h, k: 2} }\nfunction go(u: real) { f(x => x + 1) }`,
      /a record with a function in a field/,
    ],
    [
      'the function read as a value',
      `${CH}function f(cs: list<ch>) { let h = cs[1].g; h(2) }\nfunction go(u: real) { f(${TWO}) }`,
      /other than as the head of a call/,
    ],
    [
      'two records compared',
      `${CH}function go(u: real) { let a = ${TWO}; a[1] == a[2] }`,
      /other than as the head of a call/,
    ],
    [
      'results of two shapes',
      `${UN}function f(cs: list<un>, x: real) { cs[2].g(x) }\nfunction go(u: real) { f([un(x => x, 1), un(x => [x, x], 2)], u) }`,
      /arms of two types/,
    ],
    [
      'functions of two arities',
      `${UN}function f(cs: list<un>, x: real) { cs[1].g(x) }\nfunction go(u: real) { f([un(x => x, 1), un((x, y) => x + y, 2)], u) }`,
      /one parameter per argument/,
    ],
  ])('declines %s', (_, source, why) => {
    expect(() => program(source).run()).toThrow(why);
  });

  test('a list that a program variable holds is read at compile time', () => {
    const { ce } = program(
      `${CH}let cs = ${TWO}\nfunction go(u: real) { sumOf(cs, u) }`
    );
    const symbolDeps = new Set<string>();
    const call = ce.box(['go', 3] as any);
    const js = compile(call, { fallback: false, symbolDeps } as any) as any;
    expect(call.evaluate().re).toBe(22);
    expect(js.run()).toBe(22);
    expect(symbolDeps.has('cs')).toBe(true);
  });

  // The form of the corpus function `gillespie`
  // (test/epsil/applications/chemistry.epsil): the host gives the records.
  test('records that were evaluated before the compilation', () => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const list = executeEpsil(ce, CH + TWO).value!;
    for (const x of [3, 0.5]) {
      const call = ce.function('sumOf', [list, ce.number(x)]);
      const js = compile(call, { fallback: false } as any) as any;
      expect(js.run()).toBeCloseTo(call.evaluate().N().re, 10);
    }
  });

  test('a list literal of no element still compiles', () => {
    const ce = new ComputeEngine();
    for (const to of ['javascript', 'interval-js'])
      expect(
        compile(ce.parse('\\operatorname{Length}([])'), { to } as any).success
      ).toBe(true);
  });
});
