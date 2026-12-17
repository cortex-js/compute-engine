// #638. Calls preserve the record layout of the argument and can prove
// a returned list's width from the length parameter of the lowered body.
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';
import { sliceProgram } from '../../../../src/compute-engine/compilation/ir/index.js';
import { ALL_PASSES } from '../../../../src/compute-engine/compilation/ir/passes.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';

function program(source: string) {
  const ce = new ComputeEngine();
  ce.declare('n', 'integer');
  const { diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

function plain(value: Expression): unknown {
  if (typeof value.string === 'string') return value.string;
  if (value.operator === 'Tuple') return value.ops!.map(plain);
  if (value.isCollection) return [...value.each()].map(plain);
  if (value.symbol === 'True') return true;
  if (value.symbol === 'False') return false;
  return value.re;
}

function agrees(source: string) {
  const ce = program(source);
  ce.jit = 'off';
  const result = compile(ce.expr(['sample', 'n']), { fallback: false });
  for (const n of [0, 1, 3])
    expect(result.run!({ n } as never)).toEqual(
      plain(ce.expr(['sample', n]).evaluate())
    );
  return ce;
}

function declines(source: string, reason: RegExp) {
  const ce = program(source);
  expect(() => compile(ce.expr(['sample', 'n']), { fallback: false }))
    .toThrow(reason);
}

describe('integer arguments of untyped functions', () => {
  test.each(['[n,n+1]', '1..n', 'reverse([n,n+1])', 'map(k => k+1, [n,n+1])'])(
    'maps integer arithmetic over %s',
    (xs) => {
      agrees(`
function inc(x) { x + 1 }
function sample(n: integer) { inc(${xs}) }`);
    }
  );

  test('preserves a whole point across calls', () => {
    agrees(`
function pass(x) { x }
function twice(x) { pass(x) * 2 }
function sample(n: integer) { twice((n,n+1)) }`);
  });

  test.each(['[n,n+1]', '(n,n+1)'])('reads a forwarded %s', (xs) => {
    agrees(`
function pass(x) { x }
function read(x) { x[1] }
function sample(n: integer) { read(pass(${xs})) }`);
  });

  test.each([
    ['[n,n+1]', '[n,n+0.5]'],
    ['(n,n+1)', '(n,n+0.5)'],
  ])('keeps %s and %s distinct in either order', (a, b) => {
    for (const [first, second] of [[a, b], [b, a]])
      agrees(`
function pass(x) { x }
function sample(n: integer) { (pass(${first}), pass(${second})) }`);
  });

  test('an integer coordinate does not prove the entire point', () => {
    // The point is a point of reals, so `read` gives a real. The engine infers
    // an integer result of `sample`, which takes that real (CE-3032).
    agrees(`
function read(x) { x[1] }
function sample(n: integer) { read((n,n+0.5)) }`);
    agrees(`
function read(x) { x[2] }
function sample(n: integer) { read((n,n+0.5)) }`);
    declines(`
function read(x) { x[1] }
function sample(n: integer) -> integer { read((n,n+0.5)) }`,
      /body of .*sample.* is not .*integer/);
  });
});

describe('structural parameters', () => {
  test('binds a mixed tuple whole and preserves a choice in a field', () => {
    agrees(`
function echo(t: tuple<integer, boolean>) -> tuple<integer, boolean> { t }
function score(t: tuple<integer, boolean | integer>) {
  let v = t[2]
  if v is boolean { 9 } else { v + t[1] }
}
function sample(n: integer) {
  (echo((n,true)), score((n,if n == 0 { false } else { n })))
}`);
  });

  test('specializes the same function for both field orders', () => {
    agrees(`
function read(t: record{a: integer, b: boolean}) { if t.b { t.a } else { 0 } }
function sample(n: integer) {
  (read({a:n,b:true}), read({b:true,a:n+1}), read({b:false,a:n}))
}`);
  });

  test('an any parameter cannot prove the next call', () => {
    declines(`
function read(t: record{a: integer}) { t.a }
function indirect(t: any) { read(t) }
function sample(n: integer) { indirect({a:n}) }`, /parameter .* is not a scalar/);
  });

  test('a structural parameter still stops a recursive cycle', () => {
    declines(`
function step(t: tuple<integer, boolean>) -> integer {
  if t[1] <= 0 { 0 } else { step((t[1]-1,true)) }
}
function sample(n: integer) { step((n,true)) }`, /cycle of calls with a record/);
  });
});

describe('lengths proved at the call', () => {
  test.each(['x', 'reverse(x)', 'map(i => i + 1, x)', 'pass(x)'])(
    'returns a pair through %s',
    (body) => {
      agrees(`
function pass(x: list<integer>) { x }
function consume(x: list<integer>) { ${body} }
function sample(n: integer) { consume([n,n+1]) }`);
    }
  );

  test('the second argument determines the width at each call', () => {
    agrees(`
function takeB(a: list<integer>, b: list<integer>) { reverse(b) }
function pair(n: integer) -> vector<integer^2> { takeB([n], [n,n+1]) }
function triple(n: integer) -> vector<integer^3> { takeB([n], [n,n+1,n+2]) }
function sample(n: integer) { (pair(n), triple(n)) }`);
  });

  test('a constant length from a nested call also proves the outer result', () => {
    agrees(`
function consume(x: list<integer>) { reverse(x) }
function pair(n: integer) -> vector<integer^2> { consume([n,n+1]) }
function sample(n: integer) { pair(n) }`);
  });

  test.each(['rest(x)', 'filter(x, i => i > 1)'])(
    'the argument length does not prove the result of %s',
    (body) => {
      declines(`
function consume(x: list<integer>) { ${body} }
function sample(n: integer) -> vector<integer^2> { consume([n,n+1]) }`,
        /body of .*sample.* is not .*vector/);
    }
  );

  test.each(['[]', '[n]', '1..n', 'if n == 1 { [n] } else { [n,n+1] }'])(
    'a second argument of %s does not prove two elements',
    (arg) => {
      declines(`
function takeB(a: list<integer>, b: list<integer>) { b }
function sample(n: integer) -> vector<integer^2> { takeB([n,n+1], ${arg}) }`,
        /body of .*sample.* is not .*vector/);
    }
  );
});

describe('layouts supplied by the call', () => {
  test.each(['("a",n+1)', '(n,n+1)', '(false,n+1,true)'])(
    'reads a mixed tuple and %s in either order',
    (other) => {
      for (const args of [['(true,n)', other], [other, '(true,n)']])
        agrees(`
function read(v) { v[2] }
function sample(n: integer) { (read(${args[0]}), read(${args[1]})) }`);
    }
  );

  test('keeps dictionary field order per call', () => {
    agrees(`
function read(v) { v.a }
function sample(n: integer) { (read({a:n,b:true}), read({b:false,a:n+1})) }`);
  });

  test.each(['v', 'v: any'])('binds fixed matrices whole at %s', (param) => {
    const ce = agrees(`
function read(${param}) { v[2][2] }
function sample(n: integer) {
  (read([[n,2],[3,n]]), read([[n,2],[3,n+1]]),
   read([[n,2,3],[4,n+2,6]]), read([[n,2],[4,n+3],[3,4]]))
}`);
    // Count before inlining. The two 2×2 calls share a function.
    const ir = sliceProgram(ce.expr(['sample', 'n']), {
      target: 'javascript',
      passes: { ...ALL_PASSES, inline: false },
    });
    expect(ir.functions.filter((f) => f.source === 'read')).toHaveLength(3);
  });
});

describe('results proved by the body', () => {
  test.each(['let k = n; k', 'other(n)', 'if n == 0 { 1 } else { n }'])(
    'retains an integer through a real declaration for %s',
    (body) => {
      agrees(`
function integerOnly(x: integer) { x + 1 }
function other(n: integer) -> real { n + 1 }
function produce(n: integer) -> real { ${body} }
function sample(n: integer) { integerOnly(produce(n)) }`);
    }
  );

  test('a fractional result cannot satisfy an integer parameter', () => {
    declines(`
function integerOnly(x: integer) { x + 1 }
function produce(n: integer) -> real { n/2 }
function sample(n: integer) { integerOnly(produce(n)) }`,
      /argument of .*integerOnly.* is not .*integer/);
  });

  test('a complex declaration selects the complex square root', () => {
    const ce = program(`
function produce(n: integer) -> complex { n }
function sample(n: integer) { sqrt(produce(n)) }`);
    const result = compile(ce.expr(['sample', 'n']), { fallback: false });
    expect(result.run!({ n: -1 } as never)).toEqual({ re: 0, im: 1 });
  });

  test('an open result preserves the matrix width', () => {
    agrees(`
function produce(n: integer) -> any { [[n,n+1],[n+2,n+3]] }
function sample(n: integer) { produce(n)[2][2] }`);
  });

  test.each(['', ' -> any', ' -> list', ' -> list<string>'])(
    'returns strings through produce(n)%s',
    (result) => {
      agrees(`
function produce(n: integer)${result} { [if n == 0 { "a" } else { "b" },"c"] }
function sample(n: integer) { produce(n) }`);
    }
  );
});

describe('matrix parameters on recursive calls', () => {
  test('reuses the same shape', () => {
    agrees(`
function step(v: any, k: integer) -> integer {
  if k <= 0 { v[1][1] } else { step(v,k-1) }
}
function sample(n: integer) { step([[n,1],[2,n]],n) }`);
  });

  test('declines before specializing a new shape on a cycle', () => {
    declines(`
function step(v: any, k: integer) -> integer {
  if k <= 0 { v[1][1] } else { step([v[1],v[2],v[1]],k-1) }
}
function sample(n: integer) { step([[n,1],[2,n]],n) }`,
      /recursive call .*different matrix shape/);
  });
});

describe('transparent tuple parameters on JavaScript', () => {
  const pair = `
type alias pair = tuple<left: integer, right: integer>
type alias point = pair
function total(p: point) -> integer { let (a,b) = p; a+b }`;

  test('a call keeps the integer lane through two aliases', () => {
    agrees(pair + '\nfunction sample(n:integer) { total((n,n+1)) }');
  });

  test('a positional input takes the tuple whole', () => {
    const ce = program(pair);
    ce.jit = 'off';
    const fn = ce.expr(['Function', ['total', 'p'], ['Typed', 'p', "'point'"]]);
    const js = compile(fn, { fallback: false });
    for (const [x, y] of [[3, 4], [0, -2]]) {
      const reference = ce.expr(['total', ['Tuple', x, y]]).evaluate();
      expect(reference.re).toBe(x + y);
      expect(js.run!([x, y] as never)).toBe(reference.re);
    }
  });

  test('a free input supplied by a plot host still declines', () => {
    const ce = program(pair);
    ce.declare('q', 'point');
    expect(() => compile(ce.expr(['total', 'q']), {
      vars: { q: 'q' },
      fallback: false,
    })).toThrow(/the vars name `q` of type `point`/);
  });

  test('a real coordinate cannot prove an integer pair', () => {
    declines(pair + '\nfunction sample(n:integer) { total((n,n/2)) }',
      /argument of .*total.* is not .*tuple<integer, integer>/);
  });

  test('a date can be destructured or indexed in a nested call', () => {
    agrees(`
type alias date = tuple<year: integer, month: integer, day: integer>
function serial(d: date) -> integer {
  let (y,m,dd) = d
  360*y + 30*m + min(dd,30)
}
function days(a:date,b:date) -> integer {
  serial(b) - (360*a[1] + 30*a[2] + min(a[3],30))
}
function sample(n:integer) { days((2023,8,31),(2024,2,26+n)) }`);
  });
});

describe('result aliases (CE-3240)', () => {
  test.each(['-> poly', '', '-> list', '-> collection'])('keeps a polynomial result %s', (result) => {
    agrees(`
type alias poly = list<number>
function pass(p: poly) ${result} { p }
function sample(n: integer) { pass([n, n+1]) }`);
  });

  test('keeps the tuple axis of a point', () => {
    agrees(`
type alias P = tuple<real, real>
function center(x: real) -> P { (x, 2*x) }
function sample(n: integer) { center(n) }`);
  });

  test('a real list does not prove an integer result', () => {
    declines(`
type alias poly = list<integer>
function sample(n: integer) -> poly { [n, n/2] }`,
      /body of .*sample.* is not .*list<integer>/);
  });
});

describe('named record parameters (CE-3232)', () => {
  test('uses the layout at each call, including reordered fields', () => {
    agrees(`
type alias P = record{a: real, b: real}
function diff(p: P) -> real { p.a - p.b }
function sample(n: integer) { (diff({a:n,b:2}), diff({b:n,a:1})) }`);
  });

  test('requires proof of the declared fields', () => {
    declines(`
type alias P = record{a: real, b: real}
function diff(p: P) -> real { p.a - p.b }
function indirect(t: any) { diff(t) }
function sample(n: integer) { indirect({a:n,b:2}) }`,
      /parameter .* is not a scalar/);
  });
});

describe('Epsil application bindings', () => {
  test('winding binds each edge in both guards (CE-3260)', () => {
    agrees(`
type alias P = tuple<real, real>
cross2(u: P, v: P) = u[1] * v[2] - u[2] * v[1]
orient(a: P, b: P, c: P) = sign(cross2(b - a, c - a))
function winding(vs: list<P>, q: P) -> integer {
  let n = length(vs)
  sum([
    match (vs[i], vs[i % n + 1]) {
      (a, b) if a[2] <= q[2] and b[2] > q[2] and orient(a, b, q) > 0 => 1
      (a, b) if a[2] > q[2] and b[2] <= q[2] and orient(a, b, q) < 0 => -1
      _ => 0
    }
    for i in 1..n
  ])
}
function sample(n: integer) { winding([(0,0),(4,0),(0,4)], (n,1)) }`);
  });

  test('quadrature rule fields are proven from the actual lists', () => {
    agrees(`
type rule = record{nodes: list<real>, weights: list<real>}
function rule(nodes: list, weights: list, degree: integer) { {nodes, weights} }
function sample(n: integer) {
  let r = rule([n,0.5],[0.25,1],n)
  [...r.nodes,...r.weights]
}`);
  });

  test('a whole digit list keeps its integer lane through a helper', () => {
    agrees(`
bits(x: integer, n: integer = 32) = integerDigits(x, 2, n)
fromBits(v) = fromDigits(v, 2)
function sample(n: integer) -> integer {
  let v = bits(n, 8)
  fromBits((v + rotateLeft(v, 1) + bits(0x63, 8)) % 2)
}`);
    agrees('function sample(n: integer) -> integer { fromDigits([1,n]) }');
  });

  test.each(['[1,n+0.5], 2', '[1,n], 2.5'])(
    'fractional digits or bases stay real in fromDigits(%s)',
    (args) => {
      agrees(`function sample(n: integer) { fromDigits(${args}) }`);
      declines(
        `function sample(n: integer) -> integer { fromDigits(${args}) }`,
        /body of .*sample.* is not .*integer/
      );
    }
  );

  test('mdPad packs the length in either byte order (CE-3258)', () => {
    agrees(`
function mdPad(msg: list<integer>, littleEndian: boolean = false) -> list<integer> {
  let n = length(msg)
  let zeros = (55 - n) % 64
  let len = integerDigits(8n, 256, 8)
  [...msg, 0x80, ...repeat(0, zeros), ...(reverse(len) if littleEndian else len)]
}
function sample(n: integer) { mdPad(repeat(65, n), n > 1) }`);
  });

  test('an explicit map topic packs big-endian words (CE-3256)', () => {
    agrees(`
beWords(bytes) = partition(bytes, 4) |> map(b => fromDigits(b, 256), _)
function sample(n: integer) { beWords([1,2,n,4,5,6,7,8]) }`);
    declines('function sample(n: integer) { [n] |> map(_,_) }', /Pipe/);
  });

  test('a pair binds both coordinates in the filter and body (CE-3250)', () => {
    agrees(`
function addPairs(a:list<tuple<integer,integer>>) { [x+y for (x,y) in a if x < y] }
function sample(n: integer) { addPairs([(n,1),(2,n)]) }`);
    agrees(`
function addPairs(a) { [x+y for (x,y) in a] }
function sample(n: integer) { addPairs([(n,1),(2,n)]) }`);
    declines(`
function sample(n: integer) { [r == 0 for (q,r) in [(1,0.5),(2,0.25)] if q == n] }`,
      /guarded comprehension/);
  });

  test('leapfrog keeps the previous time step during the parallel update (CE-3242)', () => {
    agrees(`
function interior(u: list) { drop(drop(u, 1), -1) }
function lefts(u: list) { drop(u, -2) }
function rights(u: list) { drop(u, 2) }
function withBoundary(v, a, b) -> list { [a, ...v, b] }
function leapfrog(u0: list, c2: real, steps: integer) -> list {
  let prev: any = u0
  let cur: any = withBoundary(interior(u0) + c2 / 2 * (lefts(u0) - 2 * interior(u0) + rights(u0)), 0, 0)
  for k in 2..steps {
    let next = withBoundary(2 * interior(cur) - interior(prev) + c2 * (lefts(cur) - 2 * interior(cur) + rights(cur)), 0, 0)
    (prev, cur) := (cur, next)
  }
  cur
}
function sample(n: integer) { leapfrog([0,0.5,1,0.5,0],1,n+1) }`);
  });

  test('whole lists can be replaced and swapped after destructuring (CE-3242)', () => {
    agrees(`
function swap(x:list<real>, y:list<real>) {
  let (u,v) = (x,y)
  (u,v) := (v,u)
  (u,v)
}
function sample(n: integer) { swap([n,1],[2]) }`);
    declines(`
function sample(n: integer) { let (u,v) = ([n],[2]); (u,v) := (v,reverse(u)); u }`,
      /computed list/);
  });

  test('a local table can grow from one row or no rows (CE-3244, CE-3246)', () => {
    agrees(`
function sample(n: integer) {
  let a:list<list<real>> = []
  let r = [[n]]
  for k in 1..n { a = [...a,[n,k]]; r = [...r,[k,n]] }
  [sum(row) for row in r] + [0,...[sum(row) for row in a]]
}`);
    declines(`
function sample(n: integer) {
  let a:list<list<integer>>=[]
  for k in 1..n { a=[...a,[k,0.5]] }
  a
}`, /real row/);
    declines(`
function sample(n: integer) { let a:list<list<real>>=[]; a=[...a,["x"]]; a }`,
      /list|type/i);
  });

  test('an integer table rejects a real cell in a record', () => {
    declines(`
type tbl = record{a:list<list<integer>>}
function tbl(a:list) { {a} }
function sample(n: integer) { tbl([[n],[2,0.5]]) }`, /payload|type/);
  });

  test('a tableau retains empty and unequal rows (CE-3248, CE-3262)', () => {
    agrees(`
type tableau = record{a:list<list<number>>, b:list<number>}
function tableau(a:list,b:list) { {a,b} }
function rowSums(t: tableau) { [sum(row) for row in t.a] }
function aTimes(t: tableau, v: list) {
  [sum([t.a[i][j] * v[j] for j in 1..i - 1]) for i in 1..length(t.b)]
}
function sums(a:list<list<real>>) { [sum(row) for row in a] }
function sample(n: integer) {
  let t = tableau([[],[1/2],[0,n]], [1,2,3])
  (rowSums(t), aTimes(t,[1,2,3]), sums([[]]))
}`);
  });
});

describe('numeric rows at whole bindings (CE-3268)', () => {
  test('indexes ragged rows at a list parameter', () => {
    agrees(`
function heads(a: list) { [a[i][1] for i in 1..length(a)] }
function sample(n: integer) { heads([[n,2],[3]]) }`);
  });

  test('specializes an untyped map for integer and real rows', () => {
    agrees(`
function sums(a) { map(p => sum(p), a) }
function sample(n: integer) { (sums([[n,2],[3]]), sums([[n],[2,0.5]])) }`);
  });

  test('counts changes of sign along a polynomial chain', () => {
    agrees(`
type alias poly = list<number>
peval(p: poly, a) = fold((acc, c) => acc * a + c, 0, reverse(p))
function signChanges(chain, a) -> integer {
  let signs = filter(map(p => sign(peval(p, a)), chain), s => s != 0)
  count(1..length(signs) - 1, k => signs[k] != signs[k + 1])
}
function sample(n: integer) { signChanges([[-1,0,1],[0,2],[1]], n) }`);
  });

  test('combines stage vectors into a copy of the initial state', () => {
    agrees(`
function combine(y, h, w: list, ks: list) {
  let r = y
  for i in 1..length(w) { if w[i] != 0 { r = r + h * w[i] * ks[i] } }
  r
}
function sample(n: integer) { combine([1.25,n], 0.5, [1,2], [[1,2],[3,4]]) }`);
  });

  test('a nonnumeric row cannot supply the cell type', () => {
    declines(`
function heads(a: list) { [a[i][1] for i in 1..length(a)] }
function sample(n: integer) { heads([[n,2],["a"]]) }`, /a list is required/);
  });

  test('a copy and a constant read retain the positional layout', () => {
    agrees(`
function pack(a: list) { (a, a[1]) }
function sample(n: integer) { pack([[n,2],[3]]) }`);
  });

  test('ragged rows cannot establish a matrix width', () => {
    declines(`
function flip(a: list) { transpose(a) }
function sample(n: integer) { flip([[n,2],[3]]) }`, /Transpose/);
  });
});

describe('alias layouts inside function signatures (CE-3240)', () => {
  test('returns a chain whose rows retain a polynomial alias', () => {
    agrees(`
type alias poly = list<number>
function chain(p: poly, k: integer) -> list<poly> { [p, take(p,k)] }
function sample(n: integer) { chain([n,2.5],n) }`);
  });

  test('keeps the argument width for a cross product', () => {
    agrees(`
type alias vec3 = list<real>
function normal(r: vec3, v: vec3) { cross(r,v) }
function sample(n: integer) { normal([n,2,3], [4,5,6]) }`);
  });
});
