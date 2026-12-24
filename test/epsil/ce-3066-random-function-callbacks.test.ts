import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { withoutUnreadLocals } from '../utils';

//
// CE-3066: a function declared `random` whose body draws and calls only
// pure functions is accepted.
//
// - A local list given to a library operator at a position that takes no
//   callback (`indexWhere(xs, c => c > u)`) is not a callback, so it is not
//   an unresolved head (`docs/EFFECTS-MODEL.md`, "Projection and
//   discharge").
// - The call of a field of a value whose type is declared
//   (`c.rate(c.k)` with `c: ch`) has the effects that the arrow of the
//   field states, as the call of a parameter of that type has
//   (`docs/EFFECTS-MODEL.md`, "A computed callee").
//
// A program that only defines a function reports no refusal: each program
// below ends with an expression.
//

function run(source: string): {
  ce: ComputeEngine;
  value: unknown;
  diagnostics: string[];
} {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(ce, source);
  return {
    ce,
    value: value.json,
    diagnostics: withoutUnreadLocals(diagnostics).map((d) =>
      d.message.map(String).join(' ')
    ),
  };
}

const ANY = 'got `any effects`';

describe('CE-3066: A LOCAL LIST AT A POSITION THAT TAKES NO CALLBACK', () => {
  test('the witness: sampling with `indexWhere` over a local list', () => {
    const { value, diagnostics } = run(`bit(k, q) = Mod(floor(k / 2^q), 2)
function sample(probs: list, n: integer, shots: integer) random -> dictionary<integer> {
  let cdf = N(fold((acc, p) => [...acc, last(acc) + p], [0], probs))
  let counts: dictionary<integer> = {}
  for s in 1..shots {
    let u = random()
    let k = indexWhere(cdf, c => c > u) - 2
    let label = stringJoin([String(bit(k, q)) for q in Range(n - 1, 0, -1)])
    counts[label] = (counts[label] ?? 0) + 1
  }
  counts
}
let c = withRandomSeed(7, sample([1/2, 0, 0, 1/2], 2, 10))
[c["00"] + c["11"], c["00"] == withRandomSeed(7, sample([1/2, 0, 0, 1/2], 2, 10))["00"]]`);
    expect(diagnostics).toEqual([]);
    expect(value).toEqual(['List', 10, 'True']);
  });

  test('a local list given to `indexWhere`', () => {
    const { value, diagnostics } = run(
      'function a(probs: list) random -> integer { let xs = probs; indexWhere(xs, c => c > random()) }\n' +
        'withRandomSeed(1, a([2, 3]))'
    );
    expect(diagnostics).toEqual([]);
    expect(value).toBe(1);
  });

  test('a local list given to `indexWhere` in a pure function', () => {
    const { ce, value, diagnostics } = run(
      'function a(probs: list) -> integer { let xs = probs; indexWhere(xs, c => c > 0.5) }\na([0, 1])'
    );
    expect(diagnostics).toEqual([]);
    expect(value).toBe(2);
    const def = ce.lookupDefinition('a');
    expect(
      def !== undefined && 'operator' in def && def.operator.effects
    ).toBeFalsy();
  });

  test('a local that holds a drawing function, at the callback position', () => {
    const { diagnostics } = run(
      'function a(xs: list) pure -> integer { let p = c => c > random(); indexWhere(xs, p) }\na([1])'
    );
    expect(diagnostics.some((d) => d.includes('random'))).toBe(true);
  });

  test('a local whose function is not known, at the callback position', () => {
    // `p` holds a function that the walk cannot read: unknown effects. The
    // effects that a function states are trusted for it (CE-3984).
    const { ce, diagnostics } = run(
      `function a(xs: list, fs: list<function>) { let p = fs[1]; indexWhere(xs, p) }
function b(xs: list, fs: list<function>) random -> integer { let p = fs[1]; indexWhere(xs, p) }
"ok"`
    );
    expect(diagnostics).toEqual([]);
    expect(ce.box('a').type.toString()).toMatch(/ any -> /);
    expect(ce.box('b').type.toString()).toMatch(/ random -> /);
  });
});

describe('CE-3066: THE CALL OF A FUNCTION-TYPED FIELD', () => {
  test('the witness: a field whose arrow states no effect is pure', () => {
    const { value, diagnostics } =
      run(`type ch = record{rate: (integer) -> real, k: integer}
function ch(rate, k: integer) { {rate: rate, k: k} }
function fire(c: ch) random -> real { c.rate(c.k) * random() }
function fireAll(c: ch) -> real { c.rate(c.k) }
"ok"`);
    expect(diagnostics).toEqual([]);
    expect(value).toBe("'ok'");
  });

  test('a field whose arrow states `random` gives its effect', () => {
    const { diagnostics } =
      run(`type rc = record{rate: (integer) random -> real, k: integer}
function fire(c: rc) pure -> real { c.rate(c.k) }
"ok"`);
    expect(diagnostics.some((d) => d.includes('random'))).toBe(true);
    expect(diagnostics.some((d) => d.includes(ANY))).toBe(false);
  });

  test('a field whose arrow states `random`, in a `random` function', () => {
    const { diagnostics } =
      run(`type rc = record{rate: (integer) random -> real, k: integer}
function fire(c: rc) random -> real { c.rate(c.k) }`);
    expect(diagnostics).toEqual([]);
  });

  test('a field whose type is a transparent alias of an arrow', () => {
    const { diagnostics } = run(`type alias Rate = (integer) -> real
type alias RandomRate = (integer) random -> real
type rc = record{rate: Rate, other: RandomRate}
function fire(c: rc) random -> real { c.rate(1) * random() }
function firePure(c: rc) pure -> real { c.other(1) }
"ok"`);
    expect(diagnostics.some((d) => d.includes(ANY))).toBe(false);
    expect(diagnostics.some((d) => d.includes('got `random effects`'))).toBe(
      true
    );
  });

  test('a field of an element of a declared list', () => {
    const { diagnostics } =
      run(`type ch = record{rate: (integer) -> real, k: integer}
function fire(cs: list<ch>) random -> real { cs[1].rate(cs[1].k) * random() }`);
    expect(diagnostics).toEqual([]);
  });

  test('a field of a parameter that a loop binds again', () => {
    // In the loop, `c` is an element of `ds`: the callee is not known. The
    // effects that a function states are trusted for it (CE-3984).
    const { ce, diagnostics } =
      run(`type ch = record{rate: (integer) -> real, k: integer}
function fire(c: ch, ds) { let t = 0; for c in ds { t += c.rate(1) }; t * random() }
function fireRandom(c: ch, ds) random -> real { let t = 0; for c in ds { t += c.rate(1) }; t * random() }
"ok"`);
    expect(diagnostics).toEqual([]);
    expect(ce.box('fire').type.toString()).toMatch(/ any -> /);
    expect(ce.box('fireRandom').type.toString()).toMatch(/ random -> /);
  });
});
