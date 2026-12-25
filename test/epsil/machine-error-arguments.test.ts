import { ComputeEngine } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

// A call whose argument is an error has that error as its value, and does not
// run. The compiled program must give the error where the interpreter does.

function interpret(source: string) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const lines: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  const { value } = executeEpsil(ce, source, { mode: 'interpret' });
  return { value: value!, lines };
}

function run(source: string) {
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const lines: string[] = [];
  const value = unit.program.link({ log: (line) => lines.push(line) }).run();
  return { value, lines };
}

const notNumeral = '`NumberFrom`: "bad" is not a numeral';

// The programs of CE-4609, as written there.
describe('the witnesses give the error and print nothing', () => {
  test.each([
    `function f(s) { print("in"); 3 }
function g(s) { f(numberFrom(s)) }
g("bad")`,
    'function g(s) { print(numberFrom(s)); 4 }\ng("bad")',
    'function g(s) { if numberFrom(s) == 3 { "three" } else { "other" } }\ng("bad")',
    'function g(s) { if numberFrom(s) != 3 { "three" } else { "other" } }\ng("bad")',
  ])('%s', (source) => {
    const expected = interpret(source);
    expect(expected.value.operator).toBe('Error');
    expect(expected.lines).toEqual([]);
    const { value, lines } = run(source);
    expect(value).toBeInstanceOf(Error);
    expect((value as Error).message).toBe(notNumeral);
    expect(lines).toEqual([]);
  });
});

const library = `type B = object{n: any}
function three(x) { print("in"); 3 }
function two(x, y) { print("in"); 3 }
function rest(...xs) { print("in"); 3 }
function typed(x: number) -> number { print("in"); 3 }
function optional(x, k = 2) { print("in"); k }
function fact(0) { 1 }
function fact(n: integer) { n * 2 }
function seen(x) { isError(x) }
function show(x) { print("p{x}"); x }
function yes(x) { print("yes"); true }
function no(x) { print("no"); false }
function items(s) { if s == "bad" { RuntimeError("k") } else { [1, 2] } }
function record(s) { if s == "bad" { RuntimeError("k") } else { {name: 3} } }
function call(f, x) { f(x) }
function count(n, x) { if n == 0 { 3 } else { count(n - 1, x) } }
`;

/** Compare the two routes for an argument that is an error, and tell whether
 * the function gives an error. */
function compareError(body: string) {
  const define = library + 'function g(s) { ' + body + ' }\n';
  const bad = define + 'isError(g("bad"))';
  const expected = interpret(bad);
  expect(run(bad)).toEqual({
    value: expected.value.json === 'True',
    lines: expected.lines,
  });
  return expected.value.json === 'True';
}

/** Compare the two routes also for an argument that is not an error. */
function compare(body: string) {
  const define = library + 'function g(s) { ' + body + ' }\n';
  const good = define + 'g("9") == 3';
  const reference = interpret(good);
  expect(run(good)).toEqual({
    value: reference.value.json === 'True',
    lines: reference.lines,
  });
  return compareError(body);
}

describe('the value of the function is the error', () => {
  test.each([
    'three(numberFrom(s))',
    'three(three(numberFrom(s)))',
    'two(show(1), numberFrom(s))',
    'two(numberFrom(s), show(1))',
    'two(x: 1, y: numberFrom(s))',
    'rest(1, numberFrom(s))',
    'rest(...[1, numberFrom(s)])',
    'typed(numberFrom(s))',
    'optional(numberFrom(s))',
    'fact(numberFrom(s))',
    'count(3, numberFrom(s))',
    'seen(numberFrom(s))',
    'call(three, numberFrom(s))',
    'call(isError, numberFrom(s))',
    'let h = three; h(numberFrom(s))',
    '(x => 3)(numberFrom(s))',
    'let o = {f: three}; o.f(numberFrom(s))',
    'B(n: numberFrom(s)); 3',
    'numberFrom(s) |> three',
    'numberFrom(s) |> two(_, 1)',
    'numberFrom(s) |> isMissing',
    'numberFrom(s) |> isError(_)',
    'numberFrom(s) |> two(show(1), _)',
    '1 |> two(numberFrom(s))',
    'numberFrom(s) |> two(show(1))',
    'rest(...items(s))',
    'three(numberFrom(s)); print("after"); 3',
    'print(numberFrom(s), show(1)); 3',
    'show(1) == numberFrom(s)',
    'numberFrom(s) == show(1) == show(2)',
    'not (numberFrom(s) == 3)',
    '"v{numberFrom(s)}"',
    '[1, 2][numberFrom(s)]',
    'contains([1], numberFrom(s))',
    'max(...[numberFrom(s), 2])',
    'length(items(s))',
    'record(s).name',
    'let c = 0; for x in items(s) { c = c + 1 }; c',
    'length([x for x in items(s)])',
    'if not (numberFrom(s) == 3) { 1 } else { 2 }',
    'let y = if numberFrom(s) == 3 { 1 } else { 2 }; print("after"); y',
    'let c = 0; while numberFrom(s) != 3 { c = c + 1; if c > 2 { break } }; c',
    'let xs = 1..9 |> listFrom; xs[numberFrom(s)] = 5; 3',
    'reduce([numberFrom(s), 2], (a, b) => 3)',
    'let xs = [numberFrom(s)]; for x in xs { three(x) }; print("after"); 3',
  ])('%s', (body) => {
    expect(compare(body)).toBe(true);
  });
});

test('the first error of the arguments is the value', () => {
  const source =
    'function f(a, b) { 3 }\nfunction g(s) { f(RuntimeError("k"), numberFrom(s)) }\ng("bad")';
  expect(interpret(source).value.toString()).toBe('Error("k")');
  expect((run(source).value as Error).message).toBe('k');
});

// `and` and `or` compute the operands after an error: one can decide.
test.each([
  ['numberFrom(s) == 3 or yes(1)', false],
  ['numberFrom(s) == 3 or no(1)', true],
  ['numberFrom(s) == 3 and yes(1)', true],
  ['numberFrom(s) == 3 and no(1)', false],
  ['no(1) and numberFrom(s) == 3', false],
])('%s', (body, isError) => {
  expect(compare(body)).toBe(isError);
});

// Another operand decides these connectives, so an error is not the value.
test.each([
  'implies(numberFrom(s) == 3, true)',
  'nand(numberFrom(s) == 3, false)',
  'nor(numberFrom(s) == 3, true)',
])('%s throws and does not give the error', (body) => {
  const source = library + 'function g(s) { ' + body + ' }\nisError(g("bad"))';
  expect(interpret(source).value.json).toBe('False');
  expect(() => run(source)).toThrow('Expected a proposition.');
});

// These expressions observe an error or keep it as an element.
test.each([
  'isError(numberFrom(s))',
  'numberFrom(s) |> isError',
  'append([1], numberFrom(s))',
  'three([numberFrom(s)])',
  'match numberFrom(s) { 3 => "three"; _ => "other" }',
])('%s is not an error', (body) => {
  expect(compareError(body)).toBe(false);
});

test.each([
  'map(three, [numberFrom(s), 2])',
  'map(x => isError(x), [numberFrom(s), 2])',
  'map(isMissing, [numberFrom(s), 2])',
  'map(rest, [numberFrom(s), 2])',
  'map((...xs) => 3, [numberFrom(s), 2])',
  '[three(x) for x in [numberFrom(s), 2]]',
])('the element of a callback is the error: %s', (body) => {
  const define = library + 'function g(s) { ' + body + ' }\n';
  const source =
    define + 'let r = listFrom(g("bad"))\n[isError(r[1]), isError(r[2])]';
  const expected = interpret(source);
  expect(expected.value.json).toEqual(['List', 'True', 'False']);
  expect(run(source)).toEqual({ value: [true, false], lines: expected.lines });
});

// Arithmetic and the comparisons of order have no test, and never give a
// number or a boolean.
test.each([
  'numberFrom(s) + 1',
  'typed(numberFrom(s)) < 3',
  'typed(numberFrom(s)) * 2',
  'let a = [1, 2]; a[numberFrom(s)] += 7; a',
  'let d = {...record(s), b: 1}; d.b',
])('%s throws', (body) => {
  const source = library + 'function g(s) { ' + body + ' }\ng("bad")';
  expect(interpret(source).value.operator).toBe('Error');
  expect(() => run(source)).toThrow();
});

// An unbounded sequence has no value to test.
test.each([
  'cycle(xs) |> take(_, 3)',
  'cycle(xs) |> drop(_, 1) |> take(_, 3)',
  'take(cycle(xs), 3)',
  'take(cycle(xs), numberFrom("3"))',
  'take(iterate(x => 2 * x, 1), 3)',
  'iterate(x => 2 * x, 1) |> take(_, 3)',
])('a program that can hold an error compiles %s', (body) => {
  const source =
    'let xs = [1, 2]\nlet ys = [numberFrom("1"), 2]\n' +
    `[isError(ys[1]), sum(${body})]`;
  const { value } = interpret(source);
  const [, , sum] = value.json as [string, string, number];
  expect(run(source).value).toEqual([false, sum]);
});

test('a call with no argument that can be an error has no test', () => {
  const unit = compileEpsil(
    'function f(x) { x + 1 }\nfunction g(s) { let n = numberFrom(s)\nf(n) }\ng("9")',
    { structured: true }
  );
  if (unit.kind !== 'compiled') throw Error(unit.message);
  // The one test is that of the declaration.
  expect(unit.program.code.match(/instanceof/g)).toHaveLength(1);
});
