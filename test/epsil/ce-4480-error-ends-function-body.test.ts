import { ComputeEngine } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

// A statement whose value is an error ends the body of a function. The
// compiled program must stop at the same statement as the interpreter.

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

const witness = `function f(n: integer) {
  let result = RuntimeError("no")
  if n > 0 { result = 1 }
  result
}
f(1)`;

test('the witness gives the error', () => {
  expect(interpret(witness).value.toString()).toBe('Error("no")');
  const { value } = run(witness);
  expect(value).toBeInstanceOf(Error);
  expect((value as Error).message).toBe('no');
});

describe('a statement with an error value ends the body', () => {
  // Each body reads the text `s`, and prints when it goes past the error.
  const bodies = {
    'a declaration': 'let y = numberFrom(s)\nprint("after")\n3',
    'a constant': 'const y = numberFrom(s)\nprint("after")\n3',
    'a destructuring declaration':
      'let (a, b) = if s == "bad" { RuntimeError("k") } else { (1, 2) }\nprint("after")\na',
    'an assignment': 'let y = 1\ny = numberFrom(s)\nprint("after")\ny',
    'an element of an array':
      'let a = arrayFrom([1, 2], "any")\na[1] = numberFrom(s)\nprint("after")\na[1]',
    'a field of an object':
      'let b = B(n: 1)\nb.n = numberFrom(s)\nprint("after")\nb.n',
    'an element of an array in an object':
      'let b = L(xs: arrayFrom([1, 2], "any"))\nb.xs[1] = numberFrom(s)\nprint("after")\n3',
    'an expression': 'numberFrom(s)\nprint("after")\n3',
    'a call': 'parse(s)\nprint("after")\n3',
    'a call of a function whose body ends early':
      'let y = early(s)\nprint("after")\ny',
    'a call of a local function':
      'let g = (t) => numberFrom(t)\nlet y = g(s)\nprint("after")\ny',
    'a pipe': 'let y = s |> numberFrom\nprint("after")\ny',
    'a callback':
      'let y = reduce([1, 2], (a, b) => numberFrom(s), 0)\nprint("after")\ny',
    'an element that is an error':
      'let xs = [numberFrom(s), 2]\nlet y = xs[1]\nprint("after")\ny',
    'a loop variable that is an error':
      'for x in [numberFrom(s), 2] { x\nprint("in") }\nprint("after")\n3',
    'a default value': 'let y = numberFrom(s) ?? 3\nprint("after")\ny',
    'a branch':
      'let y = 1\nif s == "bad" { RuntimeError("k")\nprint("in") }\nprint("after")\ny',
    'a loop':
      'let y = 0\nfor i in 1..3 { if i == 2 { y = numberFrom(s) } else { y = y + 1 }\nprint(i) }\nprint("after")\ny',
    'a while loop':
      'let n = 0\nwhile n < 3 { n = n + 1\nlet y = numberFrom(s)\nprint("in") }\nprint("after")\nn',
    'a match':
      'match s { "bad" => RuntimeError("m")\n_ => 1 }\nprint("after")\n3',
    'a block that is a value':
      'let y = do { let z = numberFrom(s)\nprint("in")\n5 }\nprint("after")\ny',
  };
  const library = `type B = object{n: any}
type L = object{xs: array<any>}
function parse(t) { numberFrom(t) }
function early(t) { let y = numberFrom(t)
print("early")
7 }
`;
  test.each(Object.entries(bodies))('%s', (_name, body) => {
    const define = library + 'function f(s) {' + body + '}\n';
    const bad = define + 'isError(f("bad"))';
    const expected = interpret(bad);
    expect(expected.value.json).toBe('True');
    expect(expected.lines).not.toContain('after');
    expect(run(bad)).toEqual({ value: true, lines: expected.lines });

    const good = define + 'f("9")';
    const reference = interpret(good);
    expect(reference.lines).toContain('after');
    expect(run(good)).toEqual({
      value: reference.value.re,
      lines: reference.lines,
    });
  });
});

// A persistent cell write or a destructuring with a matching shape stores
// the failed part. The next statement still runs and can read other parts.
test.each([
  ['a list element', 'let x = [1, 2]\nx[1] = numberFrom(s)', 'x[2]', 'x[1]', 2],
  [
    'the last list element',
    'let x = [1, 2, 3]\nx[-1] = numberFrom(s)',
    'x[1]',
    'x[3]',
    1,
  ],
  ['a range', 'let x = [1, 2, 3]\nx[1..2] = numberFrom(s)', 'x[3]', 'x[2]', 3],
  [
    'a matrix element',
    'let x = [[1, 2], [3, 4]]\nx[1][2] = numberFrom(s)',
    'x[2][2]',
    'x[1][2]',
    4,
  ],
  [
    'a dictionary entry',
    'let x = {a: 1, b: 2}\nx["a"] = numberFrom(s)',
    'x["b"]',
    'x["a"]',
    2,
  ],
  [
    'a dictionary with an _array key',
    'let x = {a: 1, _array: 2}\nx["a"] = numberFrom(s)',
    'x["_array"]',
    'x["a"]',
    2,
  ],
  ['a tuple', 'let a = 1\nlet b = 2\n(a,b) := (3, numberFrom(s))', 'a', 'b', 3],
  [
    'a nested tuple',
    'let a = 4\nlet b = 5\nlet c = 6\n((a,b),c) := ((1,numberFrom(s)),3)',
    'a+c',
    'b',
    4,
  ],
] as const)(
  '%s permits a failed part and continues',
  (_, write, other, cell, expectedOther) => {
    const define = `function f(s) { ${write}
print("after")
[${other}, ${cell}] }`;
    for (const text of ['bad', '9']) {
      const failed = text === 'bad';
      const source = `${define}
let parts = f("${text}")
[parts[1], ${failed ? 'isError(parts[2])' : 'parts[2]'}]`;
      const reference = interpret(source);
      expect(reference.value.json).toEqual([
        'List',
        expectedOther,
        failed ? 'True' : 9,
      ]);
      expect(reference.lines).toEqual(['after']);
      expect(run(source)).toEqual({
        value: [expectedOther, failed ? true : 9],
        lines: ['after'],
      });
    }
  }
);

test('a binding that reads a failed cell ends the body after the write', () => {
  const define = `function f(s) { let y = [1,2]
y[1] = numberFrom(s)
print("stored")
let z = y[1]
print("read")
z }`;
  const bad = define + '\nisError(f("bad"))';
  expect(interpret(bad)).toMatchObject({
    value: { json: 'True' },
    lines: ['stored'],
  });
  expect(run(bad)).toEqual({ value: true, lines: ['stored'] });
  const good = define + '\nf("9")';
  expect(interpret(good)).toMatchObject({
    value: { re: 9 },
    lines: ['stored', 'read'],
  });
  expect(run(good)).toEqual({ value: 9, lines: ['stored', 'read'] });
});

test('a mixed destructuring stores both parts after checking the destinations', () => {
  const define = `function f(s) { let a = 1
let xs = [5,6]
(a,xs[1]) := (3,numberFrom(s))
print("after")
[a,xs[1],xs[2]] }`;
  for (const text of ['bad', '9']) {
    const failed = text === 'bad';
    const source = `${define}
let parts = f("${text}")
[parts[1],${failed ? 'isError(parts[2])' : 'parts[2]'},parts[3]]`;
    const reference = interpret(source);
    expect(reference.value.json).toEqual(['List', 3, failed ? 'True' : 9, 6]);
    expect(reference.lines).toEqual(['after']);
    // A compiled write must establish every destination before committing any.
    expect(compileEpsil(source, { structured: true })).toMatchObject({
      kind: 'declined',
      message: expect.stringContaining('validate all destinations'),
    });
  }
});

test.each(['0', '4', '-4'])(
  'the invalid index %s ends the body independently of the replacement',
  (index) => {
    const define = `function f(s) { let xs = [1, 2, 3]
xs[${index}] = numberFrom(s)
print("after")
3 }`;
    for (const text of ['bad', '9']) {
      const source = `${define}\nf("${text}")`;
      const reference = interpret(source);
      expect(reference.value.toString()).toContain('out-of-range');
      expect(reference.lines).toEqual([]);
      const actual = run(source);
      expect(actual.value).toBeInstanceOf(Error);
      expect((actual.value as Error).message).toContain('out-of-range');
      expect(actual.lines).toEqual([]);
    }
  }
);

test('a predicate selects all matching cells of a list', () => {
  const source = `function f(s) { let xs = [1,2,3]
xs[_ > 1] = numberFrom(s)
print("after")
xs }
let bad = f("bad")
[bad[1], isError(bad[2]), isError(bad[3]), f("9")]`;
  const reference = interpret(source);
  expect(reference.value.json).toEqual([
    'List',
    1,
    'True',
    'True',
    ['List', 1, 9, 9],
  ]);
  expect(reference.lines).toEqual(['after', 'after']);
  expect(run(source)).toEqual({
    value: [1, true, true, [1, 9, 9]],
    lines: ['after', 'after'],
  });
});

test('an error at a discarded position is not a failure', () => {
  const source =
    'function f(s) { let a = 1\n(a, _) := (5, numberFrom(s))\na }\nf("bad")';
  expect(interpret(source).value.re).toBe(5);
  expect(run(source).value).toBe(5);
});

test('the object of a field is computed before the value', () => {
  const source = `type B = object{n: any}
function f(s) { let i = 1
let xs = [B(n: 1), B(n: 2)]
function g() scope { i = 2
numberFrom(s) }
xs[i].n = g()
[xs[1].n, xs[2].n] }
f("9")`;
  expect(interpret(source).value.json).toEqual(['List', 9, 2]);
  expect(run(source).value).toEqual([9, 2]);
});

test('outer variables show the stored values after a function exits', () => {
  const source = `let a = 1
let b = 2
function f(s) scope { a = numberFrom(s) }
function g(s) scope { (a,b) := (5,numberFrom(s)) }
[isError(f("bad")), isError(a), isError(g("bad")), a, isError(b)]`;
  expect(interpret(source).value.json).toEqual([
    'List',
    'True',
    'True',
    'False',
    5,
    'True',
  ]);
  expect(run(source).value).toEqual([true, true, false, 5, true]);
});

describe('a statement of the program', () => {
  // The interpreter reports the error and runs the next statement. An entry
  // cannot report it, and throws the error.
  test.each([
    witness.replace('"no"', '"not a numeral"') + '\n4',
    'function f(s) { let y = numberFrom(s)\n3 }\nf("bad")\n4',
    'function f(s) { let y = numberFrom(s)\n3 }\nlet z = f("bad")\n4',
    'if true { let y = numberFrom("bad")\nprint("in") }\n4',
    'for s in ["bad"] { let y = numberFrom(s)\nprint("in") }\n4',
    'let xs = [numberFrom("bad"), 2]\nlet a = xs[1]\n4',
  ])('throws the error: %s', (source) => {
    expect(interpret(source)).toMatchObject({ value: { re: 4 }, lines: [] });
    expect(() => run(source)).toThrow('not a numeral');
  });

  test('gives its value when there is no error', () => {
    const source =
      'let xs = [1, 2]\nfor s in ["7", "8"] { let y = numberFrom(s)\nxs[1] = y }\nxs[1] = numberFrom("9")\nxs';
    expect(interpret(source).value.json).toEqual(['List', 9, 2]);
    expect(run(source).value).toEqual([9, 2]);
  });

  test('gives the error of the last statement', () => {
    const source = 'for s in ["1", "bad"] { let y = numberFrom(s)\nprint(y) }';
    const { value, lines } = interpret(source);
    expect(value.operator).toBe('Error');
    const actual = run(source);
    expect(actual.value).toBeInstanceOf(Error);
    expect(actual.lines).toEqual(lines);
  });
});

test('a program with no error value has no check', () => {
  const unit = compileEpsil(
    'function f(xs) { let y = xs[1]\ny = y + 1\ny }\nf([1, 2])',
    { structured: true }
  );
  if (unit.kind !== 'compiled') throw Error(unit.message);
  expect(unit.program.code).not.toContain('instanceof');
});
