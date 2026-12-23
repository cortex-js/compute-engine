import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { declareHidden } from '../utils';

//
// The frames of a runtime error record each call that the error passes
// through, innermost first. The call of a user function and the read of a
// variable record no frame, so the frames recorded in the body of a called
// function, or in an earlier statement whose value the statement reads, come
// first. When the operator of such a frame is also written in the statement,
// the frame can select an unrelated part of the statement: with
// `function g(x) { Ln(x) + 1 }`, the error of `let v = y + g("a")` has the
// frames `Ln argument 1, Add argument 1, Add argument 2`, and the frame
// `Add argument 1` selects `y`. Such a frame is not used when its call is
// not inside the argument that an outer frame of the statement selected.
//

/** The text underlined by each runtime error of the statement that starts
 * with `marker`. */
function underlines(src: string, marker = 'let v'): string[] {
  const result = executeEpsil(declareHidden(new ComputeEngine()), src);
  const at = src.indexOf(marker);
  return result.diagnostics
    .filter(
      (d) =>
        Array.isArray(d.message) &&
        d.message[0] === 'runtime-error' &&
        d.range[0] >= at
    )
    .map((d) => src.slice(d.range[0], d.range[1]));
}

/** For each `depends-on-failed` diagnostic of the statement that starts
 * with `marker`: the text it underlines, and the text of the failed
 * statement that its note points at. A statement that reads the value of a
 * failed statement gives this diagnostic in place of a `runtime-error`. */
function dependencies(src: string, marker = 'let v'): [string, string][] {
  const result = executeEpsil(declareHidden(new ComputeEngine()), src);
  const at = src.indexOf(marker);
  return result.diagnostics
    .filter(
      (d) =>
        Array.isArray(d.message) &&
        d.message[0] === 'depends-on-failed' &&
        d.range[0] >= at
    )
    .map((d) => {
      const note = d.notes![0].range!;
      return [src.slice(d.range[0], d.range[1]), src.slice(note[0], note[1])];
    });
}

describe('an error in the body of a called function', () => {
  test.each([
    ['function g(x) { Ln(x) + 1 }', 'let v = y + g("a")', 'g("a")'],
    ['function g(x) { Ln(x) }', 'let v = Ln(y) + g("a")', 'g("a")'],
    ['function g(x) { Ln(x) + 1 }', 'let v = Ln(y) + y + g("a")', 'g("a")'],
    ['function g(x) { Ln(x) + 1 }', 'let v = Sqrt(y) + g("a")', 'g("a")'],
    ['function g(x) { Ln(x) + 1 }', 'let v = Sqrt(y + g("a"))', 'g("a")'],
    // A user function and `Max` record a frame for their argument.
    [
      'function g(x) { Ln(x) + 1 }\nfunction h(a, b) { b }',
      'let v = h(y + 1, g("a"))',
      'g("a")',
    ],
    ['function g(x) { Ln(x) + 1 }', 'let v = Max(y + 1, g("a"))', 'g("a")'],
    // The frames name the `If` of the statement, then the one statement of
    // its branch.
    [
      'function g(x) { Ln(x) + 1 }',
      'let v = if y == 5 { y + g("a") } else { 0 }',
      'g("a")',
    ],
    ['function g(x) { Ln(x) + 1 }', 'let v = y - g("a")', 'g("a")'],
    // The call of `g` is deeper in the statement: the sum of the statement is
    // not inside the argument that the inner frames of the statement select.
    ['function g(x) { Ln(x) + 1 }', 'let v = y + Sqrt(g("a"))', 'g("a")'],
    ['function g(x) { Ln(x) + 1 }', 'let v = y + g("a") * 2', 'g("a")'],
    ['function g(x) { Ln(x) + 1 }', 'let v = (y + 1) * Sqrt(g("a"))', 'g("a")'],
    [
      'function g(x) { Ln(x) + 1 }\nfunction h(a, b) { b }',
      'let v = y + h(1, g("a"))',
      'g("a")',
    ],
    // The type of `v` refuses the error, and the assignment gives that error
    // with its frames.
    ['function g(x) { Ln(x) + 1 }', 'let v = 0\nv = y + g("a")', 'g("a")'],
  ])('%s, %s underlines %s', (fn, stmt, expected) => {
    expect(underlines(`${fn}\nlet y = 5\n${stmt}\n0`)).toEqual([expected]);
  });

  test('a function value made by an earlier call', () => {
    // The frames are `Multiply argument 2, Add argument 2`. The product of
    // the body is not the product `3 * y` of the statement.
    const src =
      'function g(x) { (e) => e * x }\nlet y = 5\nlet h = g("a")\nlet v = 3 * y + h(2)\n0';
    expect(dependencies(src)).toEqual([['h(2)', 'let h = g("a")']]);
  });
});

describe('an error in an element of a written list or tuple', () => {
  // A list records no frame for its elements, so the frames of the error of
  // `g("a")` all come from the body of `g`. The locator adds the frame of the
  // written list whose element holds the error.
  const fn = 'function g(x) { Ln(x) + 1 }\nlet y = 5\n';

  test.each([
    ['let v = [y + 1, g("a")]', 'g("a")'],
    ['let v = [g("a"), y + 1]', 'g("a")'],
    ['let v = (y + 1, g("a"))', 'g("a")'],
    ['let v = [[y + 1], [g("a")]]', 'g("a")'],
    ['let v = [1, "b", g("a")]', 'g("a")'],
    // A variable or a call can give a `Sequence`, which the list splices.
    // The value of a variable gives its count of values, and so does the
    // static type of a call.
    ['let v = [y, g("a")]', 'g("a")'],
    ['let z = 2\nlet v = [y, z + 1, g("a")]', 'g("a")'],
    [
      'let s = Sequence(1, 2)\nlet t = Sequence()\nlet v = [s, g("a"), t]',
      'g("a")',
    ],
    ['let t = Sequence()\nlet v = [1, t, g("a")]', 'g("a")'],
    ['function f(x) { x }\nlet v = [f(y + 1), g("a")]', 'g("a")'],
    ['function f(x) { x }\nlet v = [y + 1, g("a"), f(2)]', 'g("a")'],
    // The static type of `k()` is a tuple and that of `h()` is `nothing`:
    // two counts are not known, so the position of `g("a")` is not known.
    [
      'function h() { Sequence() }\nfunction k() { Sequence(1, 2) }\nlet v = [k(), g("a"), h()]',
      'let v = [k(), g("a"), h()]',
    ],
    [
      'function h() { Sequence() }\nfunction k() { Sequence(1, 2) }\nlet v = [h(), g("a"), k()]',
      'let v = [h(), g("a"), k()]',
    ],
    // The type of `e(x)` is `integer`, and `e(-1)` gives an empty `Sequence`:
    // a count from a static type is 0 or 1, so the positions after it are not
    // known, and neither `e(-1)` nor `y` is underlined.
    [
      'function e(x) { if x > 0 { x } else { Sequence() } }\nfunction k() { Sequence(1, 2) }\nlet v = [e(-1), g("a"), k()]',
      'let v = [e(-1), g("a"), k()]',
    ],
    [
      'function e(x) { if x > 0 { x } else { Sequence() } }\nlet v = [e(-1), y, g("a")]',
      'let v = [e(-1), y, g("a")]',
    ],
    // A spread of a variable gives the elements of its list.
    ['let w = [1]\nlet v = [y + 1, ...w, g("a")]', 'g("a")'],
    ['let w = []\nlet v = [...w, g("a")]', 'g("a")'],
    // The assignment changed `fs`, so its value does not give the count of
    // the spread: the whole statement.
    [
      'let fs = [1]\nfs = [y + 1, ...fs, g("a")]',
      'fs = [y + 1, ...fs, g("a")]',
    ],
    // The assignment to an element: its position in the new collection.
    ['let m = [[1, 2], [3, 4]]\nm[1] = [y + 1, g("a")]', 'g("a")'],
    ['let m = [[1, 2], [3, 4]]\nm[-1] = [y + 1, g("a")]', 'g("a")'],
    ['let m = [[1, 2], [3, 4]]\nlet i = 2\nm[i] = [y + 1, g("a")]', 'g("a")'],
    // A list that is an operand of an element-wise call. The frame of the
    // call is not used inside the element.
    ['let v = [y + 1, g("a")] + 1', 'g("a")'],
    ['let v = 2 * [y + 1, g("a")]', 'g("a")'],
    ['let z = 2\nlet v = [y + 1, g("a")] / z', 'g("a")'],
    ['let v = -[y + 1, g("a")]', 'g("a")'],
    ['let w: any = hidden("s")\nlet v = [1, y + Ln(w)] + 1', 'w'],
    ['let v = [[y + 1, g("a")] * 2, 3]', 'g("a")'],
    // An element after the error does not move it.
    ['let v = [g("a"), y]', 'g("a")'],
    // Another list of the statement does not compete with the element.
    ['let v = [[y + 1], g("a")]', 'g("a")'],
    ['let v = [[y + 1, 2], g("a")]', 'g("a")'],
    ['let v = [Max([y + 1, 2]), g("a")]', 'g("a")'],
    // The frames of the statement inside the element are used.
    ['let w: any = hidden("s")\nlet v = [1, y + Ln(w)]', 'w'],
    // A `Sequence` is spliced into the list, so a position of the value is
    // not a written position: the element is not known.
    ['let v: any = 0\nv = [y + 1, g("a")]', 'g("a")'],
    // The element that holds the error is not known, and another element
    // calls a function: the frames of its body select no element.
    [
      'let u = [1, 2]\nlet v = [y + 1, g("a")] + u',
      'let v = [y + 1, g("a")] + u',
    ],
    ['let v = [y + 1, g("a")] + [1, 2]', 'let v = [y + 1, g("a")] + [1, 2]'],
    ['let v = [y + 1, g("a")]^2', 'let v = [y + 1, g("a")]^2'],
    ['let v = Sqrt([y + 1, g("a")])', 'let v = Sqrt([y + 1, g("a")])'],
    [
      'let m = [[1, 2], [3, 4]]\nm[1][2] = [y + 1, g("a")]',
      'm[1][2] = [y + 1, g("a")]',
    ],
    [
      'function k() { Sequence(1, 2) }\nlet v = [k(), y + 1, g("a")]',
      'let v = [k(), y + 1, g("a")]',
    ],
    [
      'function h(a) { a }\nlet v = h([y + 1, g("a")])',
      'let v = h([y + 1, g("a")])',
    ],
    [
      'let u = [1, 2]\nlet v = [[y + 1], [g("a")]] + u',
      'let v = [[y + 1], [g("a")]] + u',
    ],
    ['let u = [1, 2]\nlet v = [[y + 1, g("a")] + u, 3]', '[y + 1, g("a")] + u'],
    // The frames select the element that calls the function, or no other
    // element calls a function.
    ['let u = [1, 2]\nlet v = [y + 1, Sqrt(g("a"))] + u', 'g("a")'],
    [
      'let u = [1, 2]\nlet w: any = hidden("s")\nlet v = [1, y + Ln(w)] + u',
      'w',
    ],
    ['let w: any = hidden("s")\nlet v = Ln(w) + Length([g(1), 2])', 'w'],
    // A set records no frame for its elements either.
    ['let v = Set(y + 1, g("a"))', 'let v = Set(y + 1, g("a"))'],
    ['let v = [Set(y + 1, g("a")), 2]', 'Set(y + 1, g("a"))'],
    // The argument of the parameter of a function literal can be an error
    // made in a function body.
    [
      'let v = Map((x) => [Ln(y) + 1, x]^2, [g("a")])',
      'let v = Map((x) => [Ln(y) + 1, x]^2, [g("a")])',
    ],
    // A `Range` or a `Linspace` keeps the error at the position of its
    // operand, with no frame: the operand is found by its position.
    ['let v = Range(y + 1, g("a"))', 'g("a")'],
    ['let v = Range(1, y + g("a"))', 'g("a")'],
    ['let v = Range(g("a"), y + 1, 2)', 'g("a")'],
    // The canonical form of `Range(x)` is `Range(1, x)`.
    ['let v = Range(y + g("a"))', 'g("a")'],
    ['let v = Linspace(y + 1, g("a"))', 'g("a")'],
    ['let v = [Range(y + 1, g("a")), 2]', 'g("a")'],
    // Another collection operator records no frame for its operand either,
    // and its value does not show the operand that holds the error.
    [
      'let v = Union(Set(y + 1), Set(g("a")))',
      'let v = Union(Set(y + 1), Set(g("a")))',
    ],
    [
      'let v = Intersection(Set(y + 1), Set(g("a")))',
      'let v = Intersection(Set(y + 1), Set(g("a")))',
    ],
    [
      'let v = SetMinus(Set(y + 1), Set(g("a")))',
      'let v = SetMinus(Set(y + 1), Set(g("a")))',
    ],
    ['let w: any = hidden("s")\nlet v = Union(Set(y + 1), Set(Ln(w)))', 'w'],
  ])('%s underlines %s', (stmt, expected) => {
    expect(underlines(`${fn}${stmt}\n0`)).toEqual([expected]);
  });

  // An element reads an error made by an earlier statement: the statement
  // gives `depends-on-failed`, which points at the element, or at the read
  // of the name when the element is not known, and its note at the failed
  // statement.
  test.each([
    [
      'let e = g("a")\nlet v = [Sequence(1, e), Sequence()]',
      'e',
      'let e = g("a")',
    ],
    ['let x = g("a")\nlet v = [y + 1, x]', 'x', 'let x = g("a")'],
    [
      'let u = [1, 2]\nlet x = g("a")\nlet v = [y + 1, x] + u',
      'x',
      'let x = g("a")',
    ],
  ])('%s: depends on the failed statement at %s', (stmt, at, failed) => {
    expect(dependencies(`${fn}${stmt}\n0`)).toEqual([[at, failed]]);
  });

  test('the list is the value of the program', () => {
    const src = `${fn}[y + 1, g("a")]`;
    const range = executeEpsil(new ComputeEngine(), src).valueRange!;
    expect(src.slice(range[0], range[1])).toEqual('g("a")');
  });

  test('the list is a statement of a function body', () => {
    const src = `${fn}function f() {\n  [y + 1, g("a")]\n  1\n}\nlet v = f()\n0`;
    expect(underlines(src, '[y + 1')).toEqual(['g("a")']);
  });

  test('a stored value that gives no value is not the element', () => {
    // `e(-1)` gives an empty `Sequence`, so position 1 of the new `m` holds
    // its old element 2, which the `let` of `m` made. The statement depends
    // on that `let`, which failed: the diagnostic points at the read of `m`.
    const src = `${fn}let m = [1, g("a")]\nfunction e(x) { if x > 0 { x } else { Sequence() } }\nm[1] = e(-1)\n0`;
    expect(dependencies(src, 'm[1] =')).toEqual([['m', 'let m = [1, g("a")]']]);
  });
});

describe('an error made by an earlier statement', () => {
  // The frames are `Sin argument 1, Multiply argument 1`: the first frame
  // was recorded by the statement that assigned `w2`.
  test.each(['Sin', 'Ln'])('%s(x) is not underlined', (fn) => {
    const src = `let q: any = "a"\nlet x = 2\nlet w2: any = ${fn}(q)\nlet v = w2 * ${fn}(x)\n0`;
    expect(dependencies(src)).toEqual([['w2', `let w2: any = ${fn}(q)`]]);
  });

  // The value of the statement holds the error of `x` in a tuple or a set:
  // the sum did not fail, and records no frame. The frames
  // `Ln argument 1, Add argument 2` recorded by the statement of `x` would
  // select the `y` of `ln(y)`.
  // The statement depends on the failed statement of `x`, so it gives
  // `depends-on-failed`. Where the `runtime-error` it replaces underlined
  // the whole statement, it underlines the read of the name.
  const prefix = 'let w: any = hidden("s")\nlet y = 2\nlet x = y + ln(w)\n';
  test.each([
    ['let v = Tuple(x, 1) + ln(y)', 'x', 'let x = y + ln(w)'],
    ['let v = Tuple(x, 1) - ln(y)', 'x', 'let x = y + ln(w)'],
    ['let v = set(x) + ln(y)', 'x', 'let x = y + ln(w)'],
    ['let v = Tuple(x) + ln(2)', 'x', 'let x = y + ln(w)'],
    // A variable holds the tuple, and the statement of `t` failed too.
    ['let t = Tuple(x, 1)\nlet v = t + ln(y)', 't', 'let t = Tuple(x, 1)'],
    // The sum records its frame, which selects the operand.
    ['let v = do { x } + ln(y)', 'do { x }', 'let x = y + ln(w)'],
    ['let v = x + ln(y)', 'x', 'let x = y + ln(w)'],
  ])('%s depends on the failed statement at %s', (stmt, at, failed) => {
    expect(dependencies(`${prefix}${stmt}\n0`)).toEqual([[at, failed]]);
  });

  // A statement that also makes an error of its own keeps the
  // `runtime-error` of that error.
  test.each([
    // The error was made by `Ln(w)`, but the other tuple can hold an error
    // made outside the statement.
    [
      'let v = Tuple(y, Ln(w)) + Tuple(x)',
      'let v = Tuple(y, Ln(w)) + Tuple(x)',
    ],
    // No other element can hold an error made outside the statement.
    ['let v = Tuple(Ln(w), 1) + Tuple(y, 2)', 'w'],
    // The error bubbled out of the statement, and the frames of the
    // statement select the argument.
    ['let v = Ln(w) + Length([x, 2])', 'w'],
  ])('%s underlines %s', (stmt, expected) => {
    expect(underlines(`${prefix}${stmt}\n0`)).toEqual([expected]);
  });
});

describe('the frames of the statement still select the argument', () => {
  const prefix = 'let w: any = hidden("s")\nlet y = 2\n';

  test.each([
    // `Exp(u)` is `Power(ExponentialE, u)`, whose frame `Power argument 2`
    // names no written call. The frame `Ln argument 1` is used.
    ['let v = Exp(Ln(w)) + y', 'w'],
    // The written power `y^2` is not inside the operand that the frame
    // `Add argument 2` selects, and its frame is not used.
    ['let v = y^2 + Exp(Ln(w))', 'w'],
    // A list records no frame. The frame `Power argument 2` of `Exp` selects
    // the `y` of the written `x^y`, which is not inside the call of a frame:
    // the frame `Ln argument 1` is still used.
    ['let x = 2\nlet v = [x^y, Exp(Ln(w))]', 'w'],
    // `Exp(u)^y` is `Power(ExponentialE, u·y)`: the frame
    // `Power argument 2` does not name the written `y`.
    ['let v = Exp(Ln(w))^y', 'w'],
    ['let v = Exp(Ln(w)^y)', 'w'],
    ['let v = Max(Exp(Ln(w))^y, 1)', 'w'],
    // The sum of the terms records frames of `Add` that are not the frames
    // of the written `Ln(w) + k`.
    ['let v = Sum(Ln(w) + k, k, 1, y)', 'w'],
    ['let v = y + Sum(Ln(w) + k, k, 1, y)', 'w'],
    ['let v = [w, 2] |> Map((e) => Ln(e) + y, _)', 'e'],
    ['let v = if y == 2 { Ln(w) } else { y + 1 }', 'w'],
    ['let v = y + Ln(w)', 'w'],
  ])('%s underlines %s', (stmt, expected) => {
    expect(underlines(`${prefix}${stmt}\n0`)).toEqual([expected]);
  });
});
