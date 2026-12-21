import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3822: the guard of a `match` case, and the predicate of a `Rule`
// written as a function literal, get the warning `undecided-condition` when
// they call a function that nothing defines, as the condition of an `if`
// does.
//

/** The diagnostics of `epsil check` on `source`: the message and the source
 * text of the range. */
function check(source: string): { message: unknown[]; at: string }[] {
  const { diagnostics } = checkEpsil(new ComputeEngine(), source);
  return diagnostics.map((d) => ({
    message: [...d.message],
    at: source.slice(d.range[0], d.range[1]),
  }));
}

const WITNESS = `function sq(t) {
  match t {
    a^q if isInteger(q) => "integer power"
    _ => "other"
  }
}
print(sq(x^2))
print(replaceAll(a^3, Rule(_x^_n, _x, (x, n) => isInteger(n))))`;

describe('CE-3822: an undecided guard or rule predicate', () => {
  test('the witness gets a warning at the guard and at the predicate', () => {
    expect(check(WITNESS)).toEqual([
      { message: ['undecided-condition', 'isInteger', ''], at: 'isInteger(q)' },
      { message: ['undecided-condition', 'isInteger', ''], at: 'isInteger(n)' },
    ]);
  });

  test('the run of the witness warns once at each site', () => {
    const { diagnostics } = executeEpsil(new ComputeEngine(), WITNESS);
    expect(diagnostics.map((d) => d.message)).toEqual([
      ['undecided-condition', 'isInteger', ''],
      ['undecided-condition', 'isInteger', ''],
    ]);
  });

  test.each([
    [
      'a guard with a close library name',
      'function f(t) { match t { a^q if isPrme(q) => 1; _ => 0 } }',
      ['undecided-condition', 'isPrme', 'isPrime'],
      'isPrme(q)',
    ],
    [
      'an operand of && in a guard',
      'function f(t) { match t { a^q if isPrime(q) && foo(q) => 1; _ => 0 } }',
      ['undecided-condition', 'foo', ''],
      'foo(q)',
    ],
    [
      'a predicate with a block body',
      'replaceAll(a^3, Rule(_x^_n, _x, (x, n) => { isInteger(n) }))',
      ['undecided-condition', 'isInteger', ''],
      'isInteger(n)',
    ],
    [
      'a rule stored in a variable',
      'let r = Rule(_x^_n, _x, (x, n) => isFoo(n))\nreplaceAll(a^3, r)',
      ['undecided-condition', 'isFoo', ''],
      'isFoo(n)',
    ],
    [
      'a rule in a list of rules',
      'replaceAll(a^3, [Rule(_x, 1, (x) => isOdd(x)), Rule(_x^_n, _x, (x, n) => isFoo(n))])',
      ['undecided-condition', 'isFoo', ''],
      'isFoo(n)',
    ],
    [
      'a rule in a pipe',
      'let s = [sin(2)]\ns |> Rule(sin(_x), 0, x => isBig(x))',
      ['undecided-condition', 'isBig', ''],
      'isBig(x)',
    ],
    [
      'a predicate of a qualified rule',
      'replaceAll(a^3, std::Rule(_x, 1, (x) => isFoo(x)))',
      ['undecided-condition', 'isFoo', ''],
      'isFoo(x)',
    ],
    [
      'a guard of a match in a predicate',
      'replaceAll(a, Rule(_x, 1, (x) => match x { h if isFoo(h) => true; _ => false }))',
      ['undecided-condition', 'isFoo', ''],
      'isFoo(h)',
    ],
    [
      'the condition of an if in a predicate',
      'replaceAll(a^3, Rule(_x^_n, _x, (x, n) => { if foo(n) { true } else { false } }))',
      ['undecided-condition', 'foo', ''],
      'foo(n)',
    ],
  ])('%s is reported', (_name, source, message, at) => {
    expect(check(source)).toEqual([{ message, at }]);
  });

  test.each([
    [
      'a type test',
      'function f(t) { match t { a^q if q is integer => 1; _ => 0 } }',
    ],
    [
      'a library function',
      'function f(t) { match t { a^q if isPrime(q) => 1; _ => 0 } }',
    ],
    [
      'a parameter in a guard',
      'function f(t, h) { match t { a^q if h(q) => 1; _ => 0 } }',
    ],
    [
      'a function defined later',
      'function f(t) { match t { a^q if r(q) => 1; _ => 0 } }\nr(x) = x > 0',
    ],
    [
      'a local function in a guard',
      'function f(t) { let p = (n) => n > 2; match t { a^k if p(k) => 1; _ => 0 } }',
    ],
    [
      'a comparison in a guard',
      'function f(t) { match t { a^q if foo(q) > 1 => 1; _ => 0 } }',
    ],
    [
      'a library predicate',
      'replaceAll(a^3, Rule(_x^_n, _x, (x, n) => isPrime(n)))',
    ],
    [
      'a comparison predicate',
      'replaceAll(a^3, Rule(_x^_n, _x, (x, n) => n > 1))',
    ],
    [
      'a parameter in a predicate',
      'function g(h) { replaceAll(a^3, Rule(_x^_n, _x, (x, n) => h(n))) }',
    ],
    [
      'a parameter of the predicate',
      'replaceAll(a^3, Rule(_x^_n, _x, (x, n) => x(n)))',
    ],
    [
      'a program function in a predicate',
      'r(x) = x > 0\nreplaceAll(a^3, Rule(_x^_n, _x, (x, n) => r(n)))',
    ],
    [
      'a function value in a predicate',
      'let p = (x) => x > 1\nreplaceAll(a^3, Rule(_x^_n, _x, (x, n) => p(n)))',
    ],
    [
      'a local of a block predicate',
      'replaceAll(a^3, Rule(_x^_n, _x, (x, n) => { let ok = (k) => k > 1; ok(n) }))',
    ],
    [
      'a predicate given by name',
      'function g(p) { replaceAll(a^3, Rule(_x^_n, _x, p)) }',
    ],
    [
      'a typed parameter of the predicate',
      'replaceAll(a^3, Rule(_h, 1, (h: function) => h(2)))',
    ],
    [
      'a parameter with a default value',
      'replaceAll(a^3, Rule(_x^_n, _x, (x, n = 2) => n(2)))',
    ],
    ['a held rule', 'Hold(Rule(_x, 1, (x) => foo(x)))'],
    [
      'a capture of a case called in an if of its body',
      'function f(t) { match t { h => (1 if h(2) else 0) } }',
    ],
    [
      'a capture of a case called in a predicate of its body',
      'function f(t) { match t { h => replaceAll(a^3, Rule(_x, 1, (x) => h(x))) } }',
    ],
    ['an if in the pattern of a rule', 'let r = Rule(If(foo(_x), 1, 2), 0)'],
    [
      'a capture called in a guard of a match in a predicate',
      'replaceAll(a, Rule(_x, 1, (x) => match x { [h, ...r] if h(r) => true; _ => false }))',
    ],
  ])('%s is not reported', (_name, source) => {
    expect(check(source)).toEqual([]);
  });
});
