import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-2197: the static check reports a type error in the body of a function
// member of a conformance block (`type S is P { … }`), as it does for the
// same body in an ordinary function. The block is kept uncanonicalized by the
// statement, so the check canonicalizes each member, grounded at `Self`.
//

/** The `static-type-error` diagnostics of `source`, each with the source
 * text of its range. */
function typeErrors(source: string): { message: string; at: string }[] {
  const ce = new ComputeEngine();
  const { diagnostics } = executeEpsil(ce, source);
  return diagnostics
    .filter((d) => d.message[0] === 'static-type-error')
    .map((d) => ({
      message: String(d.message[1]),
      at: source.slice(d.range![0], d.range![1]),
    }));
}

const G = 'function g(x: string) -> string { x }';

describe('CE-2197: type errors in the members of a conformance block', () => {
  test('a call with an argument of the wrong type in a member is reported', () => {
    expect(
      typeErrors(`${G}
protocol P { function on(self: Self, h: any) -> string }
type S = tuple<real>
type S is P { function on(self: S, h: any) -> string { g(3) } }
S(1).on(2)`)
    ).toEqual([{ message: 'expected `string`, got `3` at `3`', at: '3' }]);
  });

  test('the member is checked when no statement calls it', () => {
    expect(
      typeErrors(`${G}
protocol P { function on(self: Self, h: any) -> string }
type S = tuple<real>
type S is P { function on(self: S, h: any) -> string { g(3) } }
1 + 1`)
    ).toEqual([{ message: 'expected `string`, got `3` at `3`', at: '3' }]);
  });

  test('the member gives the diagnostic of the same body in a function', () => {
    const member = typeErrors(`${G}
protocol P { function on(self: Self, h: any) -> string }
type S = tuple<real>
type S is P { function on(self: S, h: any) -> string { g(3) } }`);
    const ordinary = typeErrors(`${G}
type S = tuple<real>
function on(self: S, h: any) -> string { g(3) }`);
    expect(member).toEqual(ordinary);
  });

  test('a member annotated with `Self` is checked at the target type', () => {
    expect(
      typeErrors(`${G}
protocol Named { function name(self: Self) -> string }
type S = tuple<real>
type S is Named { function name(self: Self) -> string { g(self) } }`)
    ).toEqual([
      { message: expect.stringContaining('expected `string`'), at: 'self' },
    ]);
  });

  test('a property accessor is checked', () => {
    expect(
      typeErrors(`${G}
protocol Signed { readonly sign: string }
type number is Signed { get sign(self) -> string { g(3) } }`)
    ).toEqual([{ message: 'expected `string`, got `3` at `3`', at: '3' }]);
  });

  test('a whole-sum conformance checks the member at each variant', () => {
    const errors = typeErrors(`${G}
protocol Area { function area(self: Self) -> string }
type shape = circle(r: real) | square(s: real)
type shape is Area { function area(self: Self) -> string { g(self) } }`);
    expect(errors.map((e) => e.at)).toEqual(['self', 'self']);
    expect(errors.map((e) => e.message)).toEqual([
      expect.stringContaining('got `circle`'),
      expect.stringContaining('got `square`'),
    ]);
  });

  test('an error in the held stage of a pipe in a member is reported', () => {
    expect(
      typeErrors(`protocol P { function f(self: Self) -> any }
type S = tuple<real>
type S is P { function f(self: S) -> any { [1, 2, 3] |> take("a") } }`)
    ).toEqual([
      { message: 'expected `number`, got `string` at `a`', at: '"a"' },
    ]);
  });

  test('the same error in two members is reported at each member', () => {
    const ce = new ComputeEngine();
    const source = `protocol P {
  function f(self: Self) -> any
  function h(self: Self) -> any
}
type S = tuple<real>
type S is P {
  function f(self: S) -> any { let a = k; let k = 1; a }
  function h(self: S) -> any { let b = k; let k = 2; b }
}`;
    const ranges = executeEpsil(ce, source).diagnostics.map((d) => d.range![0]);
    expect(ranges).toEqual([
      source.indexOf('= k;') + 2,
      source.lastIndexOf('= k;') + 2,
    ]);
  });

  test('the same type error in two members is reported at each member', () => {
    const source = `${G}
protocol P {
  function f(self: Self) -> string
  function h(self: Self) -> string
}
type S = tuple<real>
type S is P {
  function f(self: S) -> string { g(3) }
  function h(self: S) -> string { g(3) }
}`;
    const ranges = executeEpsil(new ComputeEngine(), source).diagnostics.map(
      (d) => d.range![0]
    );
    expect(ranges).toEqual([
      source.indexOf('g(3)') + 2,
      source.lastIndexOf('g(3)') + 2,
    ]);
  });

  test('correct members give no diagnostic', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(
      ce,
      `protocol Area { function area(self: Self) -> real }
type shape = circle(r: real) | square(s: real)
type shape is Area { function area(self: Self) -> real { helper(self) } }
function helper(x: any) -> real { 1 }
protocol Negatable { function negated(self: Self) -> Self }
type number is Negatable { function negated(self) -> number { -self } }
protocol Signed { readonly sign: string }
type number is Signed {
  get sign(self) -> string { if (self < 0) { "-" } else { "+" } }
}
let x = -12
[area(circle(2)), Negatable.negated(5), x.(Signed.sign)]`
    );
    expect(result.diagnostics).toEqual([]);
    expect(String(result.value)).toBe('[1,-5,"-"]');
  });
});

//
// CE-2264: a member of a conditional conformance block (`type list<T> is P
// where T is Q { … }`) is checked too. It is canonicalized as written, as a
// call that dispatches to it canonicalizes it.
//

const SIZED = `${G}
protocol Sized { function size(self: Self) -> string }
type real is Sized { function size(self: real) -> string { "one" } }`;

describe('CE-2264: type errors in the members of a conditional conformance', () => {
  test('a call with an argument of the wrong type in a member is reported', () => {
    const source = `${SIZED}
type list<T> is Sized where T is Sized { function size(self) -> string { g(3) } }
[1.5, 2.5].size()`;
    const { diagnostics, value } = executeEpsil(new ComputeEngine(), source);
    expect(
      diagnostics.map((d) => ({
        message: d.message.slice(0, 2),
        at: source.slice(d.range![0], d.range![1]),
      }))
    ).toEqual([
      {
        message: ['static-type-error', 'expected `string`, got `3` at `3`'],
        at: '3',
      },
    ]);
    // The run still gives the error as the value of the call.
    expect(String(value)).toBe(
      'Error(ErrorCode("incompatible-type", "string", "3"), 3)'
    );
  });

  test('the member is checked when no statement calls it', () => {
    expect(
      typeErrors(`${SIZED}
type list<T> is Sized where T is Sized { function size(self: Self) -> string { g(3) } }`)
    ).toEqual([{ message: 'expected `string`, got `3` at `3`', at: '3' }]);
  });

  test('the member gives the diagnostic of the same member with no `where` clause', () => {
    const conditional = typeErrors(`${SIZED}
type list<T> is Sized where T is Sized { function size(self) -> string { g(3) } }`);
    const ground = typeErrors(`${SIZED}
type list<real> is Sized { function size(self) -> string { g(3) } }`);
    expect(conditional).toEqual(ground);
  });

  test('an error in the held stage of a pipe in a member is reported', () => {
    expect(
      typeErrors(`${SIZED}
type list<T> is Sized where T is Sized { function size(self) -> string { [1, 2] |> take("a") } }`)
    ).toEqual([
      { message: 'expected `number`, got `string` at `a`', at: '"a"' },
    ]);
  });

  test('the same type error in two members is reported at each member', () => {
    const source = `${SIZED}
protocol Both {
  function f(self: Self) -> string
  function h(self: Self) -> string
}
type list<T> is Both where T is Sized {
  function f(self: Self) -> string { g(3) }
  function h(self: Self) -> string { g(3) }
}`;
    const ranges = executeEpsil(new ComputeEngine(), source).diagnostics.map(
      (d) => d.range![0]
    );
    expect(ranges).toEqual([
      source.indexOf('g(3)') + 2,
      source.lastIndexOf('g(3)') + 2,
    ]);
  });

  test('correct members give no diagnostic', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `${SIZED}
protocol Firsty { function head(self: Self) -> any }
type list<T> is Sized where T is Sized { function size(self: Self) -> string { g("many") } }
type list<T> is Firsty where T is Sized { function head(self: list<T>) -> T { self[1] } }
[[1.5, 2.5].size(), [1.5, 2.5].head()]`
    );
    expect(result.diagnostics).toEqual([]);
    expect(String(result.value)).toBe('["many",1.5]');
  });
});
