import {
  ComputeEngine,
  checkEpsil,
  epsilDiagnosticMessage,
  executeEpsil,
} from '../../src/epsil';

//
// `"a" + "b"`: the way of JavaScript and Python to concatenate two strings.
// In Epsil `+` adds numbers. A sum whose operands are all strings names
// `join` in place of the type error, with the fixit `join(a, b)`.
//

function check(source: string) {
  return checkEpsil(new ComputeEngine(), source).diagnostics.map((d) => ({
    code: d.message[0],
    engineCode: d.code,
    message: epsilDiagnosticMessage(d),
    text: source.slice(d.range[0], d.range[1]),
    fixits: d.fixits?.map((f) => f[2]),
  }));
}

/** The source after the fixits of its first diagnostic are applied. */
function fixed(source: string): string {
  const [d] = checkEpsil(new ComputeEngine(), source).diagnostics;
  let result = source;
  for (const [start, end, value] of [...(d.fixits ?? [])].reverse())
    result = result.slice(0, start) + value + result.slice(end);
  return result;
}

describe('a sum of strings names `join`', () => {
  test('two literals: the message, the range of the sum and the fixit', () => {
    expect(check('"hello" + "la Terre"')).toEqual([
      {
        code: 'add-of-strings',
        // The engine code of the type error stays, for a host that reads it.
        engineCode: 'incompatible-type',
        message: 'Use `join` to concatenate strings',
        text: '"hello" + "la Terre"',
        fixits: ['join("hello", "la Terre")'],
      },
    ]);
  });

  test('the fixed source gives the concatenation', () => {
    for (const [source, value] of [
      ['"hello" + "la Terre"', 'hellola Terre'],
      ['let s = "x"\nlet t = (s + "y") + s\nt', 'xyx'],
      ['let s = "x"\ns += "y"\ns', 'xy'],
      ['function f(a: string, b: string) { a + b }\nf("p", "q")', 'pq'],
    ]) {
      const source2 = fixed(source);
      expect(checkEpsil(new ComputeEngine(), source2).diagnostics).toEqual([]);
      const result = executeEpsil(new ComputeEngine(), source2).value;
      expect(result.json).toEqual(`'${value}'`);
    }
  });

  test('a chain of sums is one call of `join`', () => {
    expect(check('"a" + "b" + "c"')).toMatchObject([
      { text: '"a" + "b" + "c"', fixits: ['join("a", "b", "c")'] },
    ]);
    expect(check('let s = "x"\nlet t = (s + "y") + s')).toMatchObject([
      { text: '(s + "y") + s', fixits: ['join(s, "y", s)'] },
    ]);
  });

  test('a sum inside another call keeps its own range', () => {
    expect(check('("a" + "b") * 2')).toMatchObject([
      { code: 'add-of-strings', text: '"a" + "b"', fixits: ['join("a", "b")'] },
    ]);
  });

  test('typed parameters', () => {
    expect(check('function f(a: string, b: string) { a + b }')).toMatchObject([
      { code: 'add-of-strings', text: 'a + b', fixits: ['join(a, b)'] },
    ]);
  });

  test('`s += "b"` as a statement: the fixit is an assignment', () => {
    expect(check('let s = "x"\ns += "y"')).toMatchObject([
      { code: 'add-of-strings', text: 's += "y"', fixits: ['s = join(s, "y")'] },
    ]);
    expect(
      check('function g(a: string) { let t = "x"; t += a; t }')
    ).toMatchObject([
      { code: 'add-of-strings', text: 't += a', fixits: ['t = join(t, a)'] },
    ]);
  });
});

describe('the sum is found among the other sums of the statement', () => {
  test('a string sum beside a sum of numbers', () => {
    expect(check('let s = "x"\nlet n = 1\ns += String(n + 1)')).toMatchObject([
      {
        code: 'add-of-strings',
        text: 's += String(n + 1)',
        fixits: ['s = join(s, String(n + 1))'],
      },
    ]);
    expect(
      check('let a = "a"\nlet b = "b"\nlet n = length(a + b) + 2')
    ).toMatchObject([
      { code: 'add-of-strings', text: 'a + b', fixits: ['join(a, b)'] },
    ]);
    expect(check('let s = "x"\nlet t = 1 + 2 + length(s + "a")')).toMatchObject(
      [{ code: 'add-of-strings', text: 's + "a"', fixits: ['join(s, "a")'] }]
    );
  });

  test('one operand in two sums: each sum is reported', () => {
    expect(
      check('let name = "a"\nlet labels = [name + "_x", name + "_y"]')
    ).toMatchObject([
      {
        code: 'add-of-strings',
        text: 'name + "_x"',
        fixits: ['join(name, "_x")'],
      },
      {
        code: 'add-of-strings',
        text: 'name + "_y"',
        fixits: ['join(name, "_y")'],
      },
    ]);
  });

  test('operands of different string types: one diagnostic', () => {
    expect(
      check(
        'function tag(kind: "b" | "i", text: string) -> string { "<" + kind + ">" + text }'
      )
    ).toMatchObject([
      {
        code: 'add-of-strings',
        text: '"<" + kind + ">" + text',
        fixits: ['join("<", kind, ">", text)'],
      },
    ]);
  });
});

describe('a sum that `join` does not replace keeps the type error', () => {
  test('a string and a number: `join` would give a list', () => {
    for (const source of [
      '"a" + 1',
      'let n = 3\n"n = " + n',
      'let x = 1\nx + "a" + 2',
    ]) {
      const diagnostics = check(source);
      expect(diagnostics.map((d) => d.code)).toEqual(['static-type-error']);
      expect(diagnostics[0].message).toMatch(
        /^Expected `number`, got `string`/
      );
      expect(diagnostics[0].fixits).toBeUndefined();
    }
  });

  test('a subtraction, and a list of strings', () => {
    for (const source of ['"a" - "b"', '"a" + "b" - "c"', '["a", "b"] + "c"'])
      for (const d of check(source)) expect(d.code).toBe('static-type-error');
  });
});

describe('the sum and the other errors of the program', () => {
  test('the run does not report the sum a second time', () => {
    for (const source of [
      'let s = "a"\nprint(s + "b")\n1',
      '"a" + "b"\n1',
      'let s = "a"\nlet t = s + "b"\n1',
      'let s = "a"\nprint((s + "b") + ("c" + s))\n1',
    ]) {
      const { diagnostics } = executeEpsil(new ComputeEngine(), source);
      expect(diagnostics.map((d) => d.message[0])).toEqual(['add-of-strings']);
    }
  });

  test('a sum does not hide another type error of the statement', () => {
    // The two errors have the same description, and `join` is not the
    // remedy of the second one.
    for (const source of [
      'let s = "a"; let t = "b"\n[s + t, s * 2]',
      'function f(a: string, b: string, n: string) {\n  print(a + b)\n  n * 2\n}',
    ])
      expect(check(source).map((d) => [d.code, d.text])).toEqual([
        ['add-of-strings', source.includes('s + t') ? 's + t' : 'a + b'],
        ['static-type-error', source.includes('s * 2') ? 's' : 'n'],
      ]);
  });

  test('two sums of one statement are two diagnostics', () => {
    const source = 'let s = "a"; let t = "b"\n[s + t, t + "c"]';
    expect(check(source).map((d) => [d.code, d.text])).toEqual([
      ['add-of-strings', 's + t'],
      ['add-of-strings', 't + "c"'],
    ]);
    // Two sums of the same operands are the same canonical sum: the first
    // one is reported, and the second one after the first is corrected.
    const same = 'let s = "a"; let t = "b"\n[s + t, t + s]';
    expect(check(same).map((d) => [d.code, d.text])).toEqual([
      ['add-of-strings', 's + t'],
    ]);
  });
});
