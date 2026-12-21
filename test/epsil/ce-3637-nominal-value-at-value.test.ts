import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3637: a nominal type whose definition is a value type is a subtype of
// `value` (`isNominalValue()` in `src/common/type/subtype.ts`), so a
// parameter or a variable declared `value` admits a value of that type. The
// nominal type is still not a subtype of its definition.
//

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

/** The code and the text of each diagnostic of the check. */
function diagnostics(source: string): string[] {
  return checkEpsil(new ComputeEngine(), source).diagnostics.map(
    (d) => `${d.code}: ${source.slice(d.range[0], d.range[1])}`
  );
}

describe('CE-3637 A NOMINAL VALUE AT `value`', () => {
  test('the witness', () => {
    const source = `type meters = real
function g(x: value) { x }
g(meters(3))`;
    expect(run(source)).toBe('meters(3)');
    expect(diagnostics(source)).toEqual([]);
  });

  test.each([
    // The other two programs of the issue.
    [
      'type meters = real\nfunction f() { let x: value = meters(3)\nx }\nf()',
      'meters(3)',
    ],
    [
      'type meters = real\nfunction f() { let x: list<value> = [meters(3)]\nx }\nf()',
      '[meters(3)]',
    ],
    ['type meters = real\nlet x: value = meters(3)\nx', 'meters(3)'],
    [
      'type meters = real\nfunction g(x: list<value>) { x }\ng([meters(3)])',
      '[meters(3)]',
    ],
    // `expression` is a supertype of `value`.
    [
      'type meters = real\nfunction g(x: expression) { x }\ng(meters(3))',
      'meters(3)',
    ],
    // A constructor of a sum type, a nominal tuple, a generic nominal type.
    [
      'type shape = circle(real) | square(real)\nfunction g(x: value) { x }\ng(circle(3))',
      'circle(3)',
    ],
    [
      'type XS = tuple<x: real, s: string>\nfunction g(x: value) { x }\ng(XS(2, "a"))',
      'XS(2, "a")',
    ],
    ['type box<T> = tuple<T>\nfunction g(x: value) { x }\ng(box(3))', 'box(3)'],
    // A nested application of a generic nominal type.
    [
      'type wrap<T> = T\nfunction g(x: value) { x }\ng(wrap(wrap(3)))',
      'wrap(wrap(3))',
    ],
    // A constructor with no argument, and a variable of the sum type.
    ['type tri = yes | no\nfunction g(x: value) { x }\ng(yes())', 'yes()'],
    [
      'type tri = yes | no\nfunction g(x: list<value>) { x }\ng([yes()])',
      '[yes()]',
    ],
    [
      'type opt = none | some(real)\nfunction g(x: value) { x }\nfunction h(y: opt) { g(y) }\nh(none())',
      'none()',
    ],
    // A constructor with no argument is still not a `real`.
    ['type tri = yes | no\nfunction g(x: !real) { x }\ng(yes())', 'yes()'],
    // A recursive sum type with a positional payload.
    [
      'type nat = zero | succ(nat)\nfunction g(x: value) { x }\ng(succ(succ(zero())))',
      'succ(succ(zero()))',
    ],
    [
      'type nat = zero | succ(nat)\nfunction g(x: value) { x }\nfunction h(y: nat) { g(y) }\nh(succ(zero()))',
      'succ(zero())',
    ],
  ])('admits: %s', (source, value) => {
    expect(run(source)).toBe(value);
    expect(diagnostics(source)).toEqual([]);
  });

  test.each([
    // The nominal type is not a subtype of its definition.
    [
      'type meters = real\nfunction g(x: real) { x }\ng(meters(3))',
      'Error(ErrorCode("incompatible-type", "real", "meters"), meters(3))',
    ],
    // A nominal type defined as `expression` is not a value.
    [
      'type E = expression\nfunction g(x: value) { x }\ng(E(3))',
      'Error(ErrorCode("incompatible-type", "value", "E"), E(3))',
    ],
    // A constructor with no argument is a value, so it is not a `!value`.
    [
      'type tri = yes | no\nfunction g(x: !value) { x }\ng(yes())',
      'Error(ErrorCode("incompatible-type", "!value", "yes"), yes())',
    ],
    // A recursive sum type with an arm that is not a value.
    [
      'type t = a(t) | b(expression)\nfunction g(x: value) { x }\ng(a(b(1)))',
      'Error(ErrorCode("incompatible-type", "value", "a"), a(b(1)))',
    ],
    // A nominal type defined as a constructor with no argument is a value.
    [
      'type tri = yes | no\ntype wrapped = yes\nfunction g(x: !value) { x }\ng(wrapped(yes()))',
      'Error(ErrorCode("incompatible-type", "!value", "wrapped"), wrapped(yes()))',
    ],
  ])('refuses: %s', (source, value) => {
    expect(run(source)).toBe(value);
  });
});
