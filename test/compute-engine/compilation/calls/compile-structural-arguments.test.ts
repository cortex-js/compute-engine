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
