// #638. Calls preserve the record layout of the argument and can prove
// a returned list's width from the length parameter of the lowered body.
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';

function program(source: string) {
  const ce = new ComputeEngine();
  ce.declare('n', 'integer');
  const { diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return ce;
}

function plain(value: Expression): unknown {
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
    declines(`
function read(x) { x[1] }
function sample(n: integer) { read((n,n+0.5)) }`,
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
