import { compileEpsil } from '../../src/epsil/compile-program.js';

function run(source: string) {
  const result = compileEpsil(source, { structured: true });
  if (result.kind !== 'compiled') throw new Error(result.message);
  return result.program.link().run({});
}

describe('machine program patterns', () => {
  test('pins see the outer scope while the case body sees a shadowing capture', () => {
    expect(run(`let top = 8
      match [3, 8] {
        [top, = top] => top
        _ => 0
      }`)).toBe(3);
  });

  test('an opcode guard applies to both alternatives', () => {
    expect(run(`let OpMinus = 4
      let OpBang = 5
      match 4 {
        = OpMinus | = OpBang if false => 0
        = OpBang | = OpMinus => 1
        _ => 2
      }`)).toBe(1);
  });

  test('nested variants bind payloads for guards and fall through on false', () => {
    expect(run(`type Obj = intV(v: integer) | boolV(b: boolean) | nullV
      match (intV(4), intV(5)) {
        (boolV(_), _) => 1
        (intV(x), intV(y)) if x > y => x
        (intV(x), intV(y)) => y
        _ => 0
      }`)).toBe(5);
  });

  test('a typed guard distinguishes numeric and text option defaults', () => {
    expect(run(`type Arg = option(d: integer | string) | flag
      function value(a: Arg) {
        match a {
          option(d) if d is integer => d
          _ => 0
        }
      }
      [value(option(4)), value(option("4")), value(flag())]`))
      .toEqual([4, 0, 0]);
  });

  test('a record constructor binds payloads by field order', () => {
    expect(run(`type Pt = record{x: integer, y: integer}
      match Pt(2, 3) {
        Pt(a, b) => a + b
        _ => 0
      }`)).toBe(5);
  });

  test('tuple and list shapes differ, and a repeated name requires equal values', () => {
    expect(run(`match (1, 2) {
        [x, y] => 0
        (x, x) => 1
        (x, y) => x + y
      }`)).toBe(3);
  });

  test('a rest before a tuple captures only the preceding intervals', () => {
    expect(run(`match [(1, 2), (3, 4)] {
        [...before, (p, q)] => [...before, (p, q + 1)]
        _ => []
      }`)).toEqual([[1, 2], [3, 5]]);
  });

  test('a middle rest may be empty but both endpoints are required', () => {
    expect(run(`function swapEnds(xs) {
        match xs {
          [x, ...mid, y] => [y, mid, x]
          _ => []
        }
      }
      [swapEnds([3, 4, 5, 6]), swapEnds([3, 4]), swapEnds([3])]`))
      .toEqual([[6, 4, 5, 3], [4, 3], []]);
  });

  test('while let consumes the tail until the list is empty', () => {
    expect(run(`let r = 0
      let lines = [1, 2, 3]
      while let [line, ...tail] = lines {
        r += line
        lines = [tail]
      }
      r`)).toBe(6);
  });

  test('a range pattern matches the whole interval', () => {
    expect(run(`match 2.5 {
        1..5 => 1
        _ => 0
      }`)).toBe(1);
  });
});

test('nominal tuples and sum constructors quote nested strings', () => {
  const result = compileEpsil(
    `type msg = tuple<s: string, id: integer>
     type reply = answer(s: string) | absent
     print(msg("hello", 2))
     print(answer("yes"))
     print("done")
     42`,
    { structured: true }
  );
  if (result.kind !== 'compiled') throw new Error(result.message);
  const lines: string[] = [];
  expect(result.program.link({ log: (s) => lines.push(s) }).run({})).toBe(42);
  expect(lines).toEqual(['msg("hello", 2)', 'answer("yes")', 'done']);
});
