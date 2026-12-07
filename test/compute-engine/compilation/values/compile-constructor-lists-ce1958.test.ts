/**
 * CE-1958: a value of a declared record type whose constructor function
 * receives `[]` or a lazy collection, given to a function of the host.
 *
 * The interpreter calls the constructor function of a declared type as a
 * function of the host (`isHostFunctionDefinition()` of
 * `definition-guards.ts`): it replaces each argument that is a finite lazy
 * indexed collection by the `List` of its elements. The compiled code takes
 * the same value at the parameter (`listedByConstructor()` of
 * `compilation/ir/lower.ts`), and a `List()` of the program is a `List`
 * literal as one with elements is.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import { executeEpsil } from '../../../../src/epsil';

const TYPES = `
type E = record{kind: string, bad: list<string>}
function E(kind: string, bad: list<string>) -> E { {kind -> kind, bad -> bad} }
function keep(e: E, k: string) -> E { E(e.kind, filter(e.bad, (s: string) => s != k)) }
function none(kind: string) -> E { E(kind, []) }
type Q = record{kind: string, xs: list<integer>}
function Q(kind: string, xs: list<integer>) -> Q { {kind -> kind, xs -> xs} }
function tick(x: integer) -> boolean { host(x); x > 1 }
type P = record{xs: list<integer>, n: integer}
function P(xs: list<integer>, n: integer) -> P { {xs -> xs, n -> n} }
type R = record{xs: list<real>}
function R(xs: list<real>) -> R { {xs -> xs} }
`;

/** An engine with the types above and two functions of the host that
 *  record the JSON of their arguments in `seen`. */
function engine(maxCollectionSize?: number) {
  const ce = new ComputeEngine();
  if (maxCollectionSize !== undefined) ce.maxCollectionSize = maxCollectionSize;
  const seen: unknown[][] = [];
  for (const [name, signature] of [
    ['host', '(any) -> nothing'],
    ['host2', '(any, any) -> nothing'],
  ])
    ce.declare(name, {
      signature,
      evaluate: (ops) => {
        seen.push(ops.map((x) => x.json));
        return ce.symbol('Nothing');
      },
    });
  const loaded = executeEpsil(ce, TYPES);
  expect(loaded.diagnostics.map((d) => d.message)).toEqual([]);
  return { ce, seen };
}

/** The calls of the host that the function literal `source` makes at
 *  `t`: interpreted, and compiled on JavaScript (the message of the decline
 *  when it does not compile). */
function calls(source: string, t = 2, maxCollectionSize?: number) {
  const { ce, seen } = engine(maxCollectionSize);
  const fn = executeEpsil(ce, source).value!;
  ce.function('Apply', [fn, ce.number(t)]).evaluate();
  const interpreted = seen.splice(0);
  let compiled: unknown[][] | { declined: string };
  try {
    const result = compile(fn, { to: 'javascript', fallback: false } as any);
    (result.run as (t: number) => unknown)(t);
    compiled = seen.splice(0);
  } catch (e) {
    compiled = { declined: (e as Error).message };
  }
  return { interpreted, compiled };
}

const record = (name: string, fields: Record<string, unknown>) => [
  name,
  { dict: fields },
];

describe('a declared record with a list field, given to a function of the host', () => {
  test.each([
    [
      'an empty list literal',
      '(t: real) => host(E("c", []))',
      record('E', { kind: 'c', bad: [] }),
    ],
    [
      'an empty list literal in the body of a user function',
      '(t: real) => host(none("c"))',
      record('E', { kind: 'c', bad: [] }),
    ],
    [
      'the result of filter on a field',
      '(t: real) => host(keep(E("c", ["x", "y"]), "x"))',
      record('E', { kind: 'c', bad: ['y'] }),
    ],
    [
      'the result of filter that keeps no element',
      '(t: real) => host(keep(E("c", ["x"]), "x"))',
      record('E', { kind: 'c', bad: [] }),
    ],
    [
      'a reversed list',
      '(t: real) => host(E("c", reverse(["x", "y"])))',
      record('E', { kind: 'c', bad: ['y', 'x'] }),
    ],
    [
      'a range',
      '(t: real) => host(Q("c", 1..3))',
      record('Q', { kind: 'c', xs: [1, 2, 3] }),
    ],
    [
      'a filter whose predicate reads the input',
      '(t: real) => host(Q("c", filter([1, 2, 3], x => x > t)))',
      record('Q', { kind: 'c', xs: [3] }),
    ],
    // A constructor whose one parameter is a `list<real>`: no other
    // parameter makes the arguments lowered before the function.
    [
      'an empty list at a constructor with a list<real> parameter only',
      '(t: real) => host(R([]))',
      record('R', { xs: [] }),
    ],
    [
      'a reversed list at a constructor with a list<real> parameter only',
      '(t: real) => host(R(reverse([1.5, 2.5])))',
      record('R', { xs: [2.5, 1.5] }),
    ],
    [
      'a filter at a constructor with a list<real> parameter only',
      '(t: real) => host(R(filter([1.5, 2.5], x => x > t)))',
      record('R', { xs: [2.5] }),
    ],
  ])('%s: the host receives the interpreter value', (_, source, value) => {
    const { interpreted, compiled } = calls(source);
    expect(interpreted).toEqual([[value]]);
    expect(compiled).toEqual([[value]]);
  });

  test('a literal list at one call and a filter at another call of the constructor', () => {
    for (const source of [
      '(t: real) => host2(Q("c", [1, 2]), Q("d", filter([1, 2, 3], x => x > t)))',
      '(t: real) => host2(Q("d", filter([1, 2, 3], x => x > t)), Q("c", [1, 2]))',
    ]) {
      const { interpreted, compiled } = calls(source);
      expect(interpreted).toHaveLength(1);
      expect(compiled).toEqual(interpreted);
    }
  });
});

describe('the arguments of a constructor function that the code does not take', () => {
  const declined = { declined: expect.stringMatching(/lazy collection/) };

  test('a filter held in a local: the argument is not the filter itself', () => {
    const { interpreted, compiled } = calls(
      '(t: real) => do { let r = filter([1, 2, 3], x => x > t); host(Q("c", r)) }'
    );
    expect(interpreted).toEqual([[record('Q', { kind: 'c', xs: [3] })]]);
    expect(compiled).toEqual(declined);
  });

  test('a filter whose predicate calls a function of the host', () => {
    // The interpreter calls the predicate when it lists the argument, after
    // it evaluated the other arguments; the code would call it where the
    // argument stands.
    const { compiled } = calls(
      '(t: real) => host(Q("c", filter([1, 2, 3], tick)))'
    );
    expect(compiled).toEqual(declined);
  });

  test('a filter whose predicate draws a random number', () => {
    const { compiled } = calls(
      '(t: real) => host(Q("c", filter([1, 2, 3], x => random() < 2)))'
    );
    expect(compiled).toEqual(declined);
  });

  test.each([
    ['a filter', 'filter([1, 2, 3], x => x > u)', [3]],
    ['a map', 'map(x => x + u, [1, 2, 3])', [3, 4, 5]],
  ])(
    '%s that reads a variable that a later argument of the call assigns',
    (_, list, xs) => {
      // The interpreter lists the argument after it evaluated all of them,
      // so it reads the assigned value; the code has the list before.
      const { interpreted, compiled } = calls(
        `(t: real) => do { let u = 0; host(P(${list}, do { u = 2; 1 })) }`
      );
      expect(interpreted).toEqual([[record('P', { xs, n: 1 })]]);
      expect(compiled).toEqual(declined);
    }
  );

  test('a list that is also given to the host inside a tuple', () => {
    // The constructor receives the List of `r`; the tuple holds `r` itself.
    const { compiled } = calls(
      '(t: real) => do { let r = reverse([1, 2]); host2(Q("c", r), (1, r)) }'
    );
    expect(compiled).toEqual(declined);
  });

  test('a range of a known length above ce.maxCollectionSize: the interpreter keeps the range', () => {
    const { interpreted, compiled } = calls(
      '(t: real) => host(Q("c", 1..5))',
      2,
      3
    );
    expect(JSON.stringify(interpreted)).toContain('["Range",1,5,1]');
    expect(compiled).toEqual(declined);
  });

  test('a filter given to a function of the host itself declines', () => {
    const { interpreted, compiled } = calls(
      '(t: real) => host(filter([1, 2, 3], x => x > t))'
    );
    expect(interpreted).toEqual([[['List', 3]]]);
    expect(compiled).toEqual(declined);
  });
});

describe('a filter of more than ce.maxCollectionSize elements at a constructor function', () => {
  // The known limitation of `docs/COMPILATION-MODEL.md`: the interpreter
  // keeps the filter as a lazy collection in the record, and the code has
  // the list of its elements.
  const source =
    '(t: real) => host(Q("c", filter([1, 2, 3, 4, 5], x => x > t)))';

  test('within the size, both pass the List', () => {
    const { interpreted, compiled } = calls(source, 2, 3);
    expect(interpreted).toEqual([[record('Q', { kind: 'c', xs: [3, 4, 5] })]]);
    expect(compiled).toEqual(interpreted);
  });

  test('above the size, the interpreter keeps the Filter and the code passes the List', () => {
    const { interpreted, compiled } = calls(source, 0, 3);
    expect(JSON.stringify(interpreted)).toContain(
      '["Filter",["List",1,2,3,4,5]'
    );
    expect(compiled).toEqual([
      [record('Q', { kind: 'c', xs: [1, 2, 3, 4, 5] })],
    ]);
  });
});
