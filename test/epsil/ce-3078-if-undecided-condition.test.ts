import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';

//
// CE-3078: an Epsil `if` used as a statement whose condition is neither
// `True` nor `False` is the `incompatible-type` error (expected `boolean`, at
// the condition), as the condition of a `while` is (CE-1303). The `if` is a
// statement when its value is discarded (it is not the last statement of its
// block, function body or program), or when it is the last statement and one
// of its branches is run for its effect: it writes a variable that outlives
// the block that the `if` ends (a loop body, a `do` block and a branch are
// blocks of their own; a parameter dies with the function body), prints,
// calls a function that changes a variable outside it, or runs `break` or
// `continue`. An `if` used as a value stays symbolic. It used to run neither
// branch and say nothing.
//

type Run = {
  value: string;
  diagnostics: string[];
  ranges: ([number, number] | undefined)[];
};

function messages(r: { diagnostics: { message: unknown }[] }): string[] {
  return r.diagnostics.map((d) =>
    Array.isArray(d.message) ? d.message.join(' | ') : String(d.message)
  );
}

function summary(r: ReturnType<typeof executeEpsil>): Run {
  return {
    value: r.value.toString(),
    diagnostics: messages(r),
    ranges: r.diagnostics.map((d) => d.range),
  };
}

function run(source: string): Run {
  return summary(executeEpsil(new ComputeEngine(), source));
}

async function runAsync(source: string): Promise<Run> {
  return summary(await executeEpsilAsync(new ComputeEngine(), source));
}

/** The range of the first occurrence of `text` in `source`. */
function rangeOf(source: string, text: string): [number, number] {
  const start = source.indexOf(text);
  return [start, start + text.length];
}

/** The message of the error at the condition `cond` (as it is printed). */
function undecided(cond: string, frames = 'in If argument 1'): string {
  return (
    'runtime-error | incompatible type: boolean at `' +
    cond +
    '` | ' +
    frames +
    ' | incompatible-type | incompatible type: boolean'
  );
}

/** The message of the error at a call whose body has the undecided `if`. */
function undecidedInCall(cond: string): string {
  return (
    'runtime-error | incompatible type: boolean at `' +
    cond +
    '` | in If argument 1 | incompatible-type'
  );
}

const ERROR_VALUE = (cond: string) =>
  `Error(ErrorCode("incompatible-type", "boolean"), ${cond})`;

describe('CE-3078: an if statement with an undecided condition is an error', () => {
  test('the witness of the issue', () => {
    const src = 'let n = 0\nif (1, 1) < (2, 1) { n = 1 } else { n = 2 }\nn';
    const r = run(src);
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([undecided('(1, 1) < (2, 1)')]);
    expect(r.ranges).toEqual([rangeOf(src, '(1, 1) < (2, 1)')]);
  });

  test('an if with no else', () => {
    const src = 'let n = 0\nif m > 0 { n = 1 }\nn';
    const r = run(src);
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([undecided('0 < m')]);
    expect(r.ranges).toEqual([rangeOf(src, 'm > 0')]);
  });

  test('a branch with a value, whose value is discarded', () => {
    const r = run('let n = 0\nif m > 0 { 5 } else { 6 }\nn');
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([undecided('0 < m')]);
  });

  test('an else if chain names the undecided condition', () => {
    const src =
      'let n = 0\n' +
      'if 1 > 2 { n = 1 } else if m > 0 { n = 2 } else { n = 3 }\n' +
      'n';
    const r = run(src);
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([
      undecided('0 < m', 'in If argument 1, in If argument 3'),
    ]);
    expect(r.ranges).toEqual([rangeOf(src, 'm > 0')]);
  });

  test('an else if chain with no final else', () => {
    const r = run(
      'let n = 0\nif m > 0 { n = 1 } else if m < -1 { n = 2 }\nn'
    );
    expect(r.value).toBe('0');
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0]).toContain(
      'incompatible type: boolean at `0 < m`'
    );
  });

  test('a decided else if chain is unchanged', () => {
    const r = run(
      'let n = 0\n' +
        'if 1 > 2 { n = 1 } else if 3 > 2 { n = 2 } else { n = 3 }\n' +
        'n'
    );
    expect(r).toMatchObject({ value: '2', diagnostics: [] });
  });

  test('the last statement of the program, with an assignment', () => {
    expect(run('let n = 0\nif m > 0 { n = 1 } else { n = 2 }').value).toBe(
      ERROR_VALUE('0 < m')
    );
  });

  test('the last statement of the program, with a print', () => {
    expect(run('if m > 0 { print(1) } else { print(2) }').value).toBe(
      ERROR_VALUE('0 < m')
    );
  });

  test('the test helper of the issue, the last statement of a function', () => {
    const src =
      'let passed = 0\nlet failed = 0\n' +
      'function check(actual, expected) scope {\n' +
      '  if actual == expected { passed = passed + 1 }\n' +
      '  else { failed = failed + 1 }\n' +
      '}\n' +
      'check(2, 2)\ncheck(m, 2)\ncheck(3, 2)\n[passed, failed]';
    const r = run(src);
    expect(r.value).toBe('[1,1]');
    expect(r.diagnostics).toEqual([undecidedInCall('m == 2')]);
    expect(r.ranges).toEqual([rangeOf(src, 'check(m, 2)')]);
  });

  test('an if nested in the branch of an if statement', () => {
    const r = run('let n = 0\nif true { if m > 0 { n = 1 } }\nn');
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([
      undecided('0 < m', 'in If argument 1, in If argument 2'),
    ]);
  });

  test('a break in a for loop ends the loop with the error', () => {
    const r = run(
      'let s = 0\nfor x in [1, 2, 3] { if x > m { break }; s = s + x }\ns'
    );
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([undecided('m < x')]);
  });

  test('the last statement of a do block, with an assignment', () => {
    const r = run('let n = 0\nlet y = do { if m > 0 { n = 1 } }\n[n, y]');
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0]).toContain(
      'incompatible type: boolean at `0 < m`'
    );
  });

  test('the last statement of a loop body, with a break', () => {
    const r = run(
      'let s = 0\nfor x in [1, 2] { s = s + x; if x > m { break } }\ns'
    );
    expect(r.value).toBe('1');
    expect(r.diagnostics).toEqual([undecided('m < x')]);
  });

  test('the last statement of a function, with a call that changes a variable', () => {
    const r = run(
      'let n = 0\nfunction bump() scope { n = n + 1 }\n' +
        'function g() scope { if t > 0 { bump() } else { 0 } }\ng()\nn'
    );
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([undecidedInCall('0 < t')]);
  });

  test('executeEpsilAsync gives the same error', async () => {
    const r = await runAsync('let n = 0\nif m > 0 { n = 1 } else { n = 2 }\nn');
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([undecided('0 < m')]);
  });
});

describe('CE-3078: a branch that writes an outer variable and gives a value', () => {
  // The write is at any place in the branch: the branch still gives a value.
  const CHECK =
    'let p = 0\n' +
    'function check(c) scope {\n' +
    '  if c { p = p + 1; true } else { p = p - 1; false }\n' +
    '}\n';

  test('a variable outside the function', () => {
    const src = CHECK + 'check(q > 1)\np';
    const r = run(src);
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([undecidedInCall('1 < q')]);
    expect(r.ranges).toEqual([rangeOf(src, 'check(q > 1)')]);
  });

  test('a variable outside the function, asynchronously', async () => {
    const r = await runAsync(CHECK + 'check(q > 1)\np');
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([undecidedInCall('1 < q')]);
  });

  test('a decided condition runs the branch', () => {
    expect(run(CHECK + 'check(3 > 1)\np')).toMatchObject({
      value: '1',
      diagnostics: [],
    });
  });

  test('a variable of the program, the last statement of the program', () => {
    expect(run('let n = 0\nif m > 0 { n = 1; n } else { 0 }').value).toBe(
      ERROR_VALUE('0 < m')
    );
  });

  test('a variable of the program, asynchronously', async () => {
    expect(
      (await runAsync('let n = 0\nif m > 0 { n = 1; n } else { 0 }')).value
    ).toBe(ERROR_VALUE('0 < m'));
  });

  test('a store into an element of a variable outside the function', () => {
    const src =
      'let xs = [1, 2]\n' +
      'function h() scope { if t > 0 { xs[1] = 5; 1 } else { 0 } }\n' +
      'h()\nxs';
    const r = run(src);
    expect(r.value).toBe('[1,2]');
    expect(r.diagnostics).toEqual([undecidedInCall('0 < t')]);
  });

  test('a store into an element, asynchronously', async () => {
    const r = await runAsync(
      'let xs = [1, 2]\n' +
        'function h() scope { if t > 0 { xs[1] = 5; 1 } else { 0 } }\n' +
        'h()\nxs'
    );
    expect(r.value).toBe('[1,2]');
    expect(r.diagnostics).toEqual([undecidedInCall('0 < t')]);
  });

  test('a variable of the program, in a do block', () => {
    const r = run(
      'let n = 0\nlet y = do { if m > 0 { n = 1; n } else { 0 } }\ny'
    );
    expect(r.diagnostics).toHaveLength(1);
    expect(r.diagnostics[0]).toContain(
      'incompatible type: boolean at `0 < m`'
    );
  });
});

describe('CE-3078: an if that ends a loop body, a do block or a branch', () => {
  // A variable of the function outlives the loop body, the `do` block or the
  // branch that the `if` ends: the function reads it afterwards.
  const TOTAL =
    'function total(xs, m) {\n' +
    '  let s = 0\n' +
    '  for x in xs { if x > m { s = s + x } }\n' +
    '  s\n' +
    '}\n';
  const WHILE =
    'function w(m) {\n' +
    '  let s = 0\n' +
    '  let i = 0\n' +
    '  while i <= 3 { i = i + 1; if i > m { s = s + i; s } else { 0 } }\n' +
    '  s\n' +
    '}\n';

  test('a for loop body in a function', () => {
    expect(run(TOTAL + 'total([1, 2, 3], q)').value).toBe(
      ERROR_VALUE('q < x')
    );
    expect(run(TOTAL + 'total([1, 2, 3], 1)')).toMatchObject({
      value: '5',
      diagnostics: [],
    });
  });

  test('a for loop body in a function, asynchronously', async () => {
    expect((await runAsync(TOTAL + 'total([1, 2, 3], q)')).value).toBe(
      ERROR_VALUE('q < x')
    );
  });

  test('a while loop body in a function', () => {
    expect(run(WHILE + 'w(q)').value).toBe(ERROR_VALUE('q < i'));
  });

  test('a while loop body in a function, asynchronously', async () => {
    expect((await runAsync(WHILE + 'w(q)')).value).toBe(ERROR_VALUE('q < i'));
  });

  test('a do block in a function', () => {
    expect(
      run('function g(m) { let k = 0; do { if m > 0 { k = 1 } }; k }\ng(q)')
        .value
    ).toBe(ERROR_VALUE('0 < q'));
  });

  test('a branch in a function', () => {
    expect(
      run(
        'function g(m) {\n' +
          '  let k = 0\n' +
          '  if true { if m > 0 { k = 1; 5 } else { 6 } }\n' +
          '  k\n' +
          '}\n' +
          'g(q)'
      ).value
    ).toBe(ERROR_VALUE('0 < q'));
  });

  test('a for loop body at the top level of a program', () => {
    const r = run(
      'let s = 0\nfor x in [1, 2, 3] { if x > q { s = s + x } }\ns'
    );
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([undecided('q < x')]);
  });

  test('a loop body that writes only its own variable', () => {
    // `t` is declared by the loop body that the `if` ends, so it dies with
    // the body. The only diagnostic is the warning that `t` is not read.
    const r = run(
      'let r = 0\nfor x in [1, 2] { let t = 0; if x > q { t = x } }\nr'
    );
    expect(r).toMatchObject({
      value: '0',
      diagnostics: ['unused-variable | t'],
    });
  });

  test('a function body that writes its parameter', () => {
    const r = run(
      'function f(a, b) { if b > 0 { a = a + 1; a } else { 0 } }\nf(2, t)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value).not.toMatch(/^Error/);
  });
});

describe('CE-3078: a branch that computes a value with a loop or a callback', () => {
  // The effects of a loop or of a call hold the writes of its body: a write
  // to a variable that dies with the branch or the function body is not an
  // effect, and a write to a variable that outlives it is.
  const SYMBOLIC: [string, string][] = [
    [
      'a for loop on a local of the branch',
      'function f(n) {\n' +
        '  if n > 0 { let s = 0; for k in 1..3 { s = s + k }; s } else { 0 }\n' +
        '}',
    ],
    [
      'a while loop on locals of the branch',
      'function f(n) {\n' +
        '  if n > 0 {\n' +
        '    let s = 0\n' +
        '    let i = 0\n' +
        '    while i < 3 { i = i + 1; s = s + i }\n' +
        '    s\n' +
        '  } else { 0 }\n' +
        '}',
    ],
    [
      'a for loop on a local of the function body',
      'function f(n) {\n' +
        '  let s = 0\n' +
        '  if n > 0 { for k in 1..3 { s = s + k }; s } else { 0 }\n' +
        '}',
    ],
    [
      'a parallel loop',
      'function f(n) {\n' +
        '  if n > 0 { let s = 0; parallel for k in 1..3 { let u = k; u }; s }\n' +
        '  else { 0 }\n' +
        '}',
    ],
    [
      'a match case that writes its own local',
      'function f(n) {\n' +
        '  if n > 0 { match n { 1 => { let t = 0; t = 1; t }; _ => 2 } }\n' +
        '  else { 0 }\n' +
        '}',
    ],
    [
      'a comprehension whose body writes its own local',
      'function f(n) {\n' +
        '  if n > 0 { [do { let t = k; t = t + 1; t } for k in 1..3] }\n' +
        '  else { 0 }\n' +
        '}',
    ],
    [
      'a map whose function writes its own local',
      'function f(n) {\n' +
        '  if n > 0 { map(x => do { let t = x; t = t + 1; t }, [1, 2]) }\n' +
        '  else { 0 }\n' +
        '}',
    ],
    [
      'a fold whose function writes its own local',
      'function f(n) {\n' +
        '  if n > 0 {\n' +
        '    fold((a, x) => do { let t = a; t = t + x; t }, 0, [1, 2])\n' +
        '  } else { 0 }\n' +
        '}',
    ],
  ];

  test.each(SYMBOLIC)('%s stays symbolic', (_, fn) => {
    const r = run(fn + '\nf(q)');
    expect(r.value).toMatch(/^If\(0 < q, /);
    expect(r.diagnostics.filter((d) => d.startsWith('runtime-error'))).toEqual(
      []
    );
  });

  const ERRORS: [string, string][] = [
    [
      'a map whose function writes an outer variable',
      'function f(n) scope {\n' +
        '  if n > 0 { map(x => do { c = c + x; x }, [1, 2]) } else { 0 }\n' +
        '}',
    ],
    [
      'a fold whose function writes an outer variable',
      'function f(n) scope {\n' +
        '  if n > 0 { fold((a, x) => do { c = c + x; a + x }, 0, [1, 2]) }\n' +
        '  else { 0 }\n' +
        '}',
    ],
    [
      'a comprehension whose body writes an outer variable',
      'function f(n) scope {\n' +
        '  if n > 0 { [do { c = c + k; k } for k in 1..3] } else { 0 }\n' +
        '}',
    ],
    [
      'a match case that writes an outer variable',
      'function f(n) scope {\n' +
        '  if n > 0 { match n { 1 => { c = 1; 2 }; _ => 3 } } else { 0 }\n' +
        '}',
    ],
    [
      'a call of a function with the scope effect',
      'function bump() scope { c = c + 1 }\n' +
        'function f(n) scope { if n > 0 { bump(); 1 } else { 0 } }',
    ],
    [
      'a for loop that writes a variable of the function body',
      'function f(n) {\n' +
        '  let s = 0\n' +
        '  if n > 0 { for k in 1..3 { s = s + k } } else { 0 }\n' +
        '  s\n' +
        '}',
    ],
  ];

  test.each(ERRORS)('%s is the error', (_, fn) => {
    const r = run('let c = 0\n' + fn + '\nlet v = f(q)\nc');
    expect(r.value).toBe('0');
    expect(r.diagnostics).toEqual([undecidedInCall('0 < q')]);
  });
});

describe('CE-3078: an if used as a value stays symbolic', () => {
  test('the last statement of the program, with values', () => {
    expect(run('if m > 0 { 1 } else { 2 }')).toMatchObject({
      value: 'If(0 < m, {1}, {2})',
      diagnostics: [],
    });
  });

  test('an initializer', () => {
    expect(run('let y = if m > 0 { 1 } else { 2 }\ny')).toMatchObject({
      value: 'If(0 < m, {1}, {2})',
      diagnostics: [],
    });
  });

  test('an initializer whose branches assign', () => {
    expect(
      run('let n = 0\nlet y = if m > 0 { n = 1 } else { n = 2 }\n[n, y]')
    ).toMatchObject({
      value: '[0,If(0 < m, {Assign(n, 1)}, {Assign(n, 2)})]',
      diagnostics: [],
    });
  });

  test('a branch that writes a local of the function and gives a value', () => {
    const r = run(
      'function f(a) { let k = a; if t > 0 { k = k + 1; k } else { 0 } }\n' +
        'f(2)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value).toMatch(
      /^If\(0 < t, \{\s*Assign\(k, k \+ 1\);\s*k\s*\}, \{0\}\)$/
    );
  });

  test('a branch that writes a local, asynchronously', async () => {
    const r = await runAsync(
      'function f(a) { let k = a; if t > 0 { k = k + 1; k } else { 0 } }\n' +
        'f(2)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value).toMatch(/^If\(0 < t, /);
  });

  test('a branch that stores into an element of a local', () => {
    const r = run(
      'function g(a) { let ys = [a]; ' +
        'if t > 0 { ys[1] = 5; ys } else { ys } }\ng(2)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value).toMatch(/^If\(0 < t, /);
  });

  test('a branch that writes a local of the do block', () => {
    const r = run('do { let k = 1; if t > 0 { k = 2; k } else { 0 } }');
    expect(r.diagnostics).toEqual([]);
    expect(r.value).toMatch(/^If\(0 < t, /);
  });

  test('a branch that writes a local of the branch', () => {
    const r = run(
      'function f(a) { if t > 0 { let j = a; j = j + 1; j } else { 0 } }\n' +
        'f(1)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value).toMatch(/^If\(0 < t, /);
  });

  test('an initializer whose branch writes an outer variable', () => {
    const r = run('let n = 0\nlet y = if m > 0 { n = 1; n } else { 0 }\nn');
    expect(r).toMatchObject({ value: '0', diagnostics: [] });
  });

  test('an operand', () => {
    expect(run('let y = (if m > 0 { 1 } else { 2 }) + 1\ny')).toMatchObject({
      value: 'If(0 < m, {1}, {2}) + 1',
      diagnostics: [],
    });
  });

  test('an argument', () => {
    expect(
      run('function g(v) { v }\ng(if m > 0 { 1 } else { 2 })')
    ).toMatchObject({ value: 'If(0 < m, {1}, {2})', diagnostics: [] });
  });

  test('the value of a function body', () => {
    expect(
      run('function f(x) { if x > 0 { x } else { -x } }\nf(y)')
    ).toMatchObject({ value: 'If(0 < y, {y}, {-y})', diagnostics: [] });
  });

  test('the conditional expression', () => {
    expect(run('abs2(x) = x if x > 0 else -x\nabs2(y)')).toMatchObject({
      value: 'If(0 < y, y, -y)',
      diagnostics: [],
    });
  });

  test('a conditional expression whose value is discarded', () => {
    expect(run('let n = 0\n1 if m > 0 else 2\nn')).toMatchObject({
      value: '0',
      diagnostics: [],
    });
  });

  test('the If operator from MathJSON', () => {
    const ce = new ComputeEngine();
    ce.declare('n', { type: 'integer', value: 0 });
    const block = ce.box([
      'Block',
      ['If', ['Less', 0, 'm'], ['Assign', 'n', 1], ['Assign', 'n', 2]],
      'n',
    ]);
    expect(block.evaluate().toString()).toBe('0');
    expect(
      ce.box(['If', ['Less', 0, 'm'], 1, 2]).evaluate().toString()
    ).toBe('If(0 < m, 1, 2)');
  });

  test('the If operator from LaTeX', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .parse('\\text{if } x>0 \\text{ then } 1 \\text{ else } 2')
        .evaluate()
        .toString()
    ).toBe('If(0 < x, 1, 2)');
  });
});

describe('CE-3078: a branch with a held effect', () => {
  test('a `Hold` runs nothing, so the `if` is a value', () => {
    const r = run('if m > 0 { Hold(print(1)) } else { Hold(0) }');
    expect(r.diagnostics).toEqual([]);
    expect(r.value).toMatch(/^If\(0 < m, /);
  });

  test('a `ReleaseHold` of a content that writes only its own local', () => {
    const r = run(
      'if m > 0 { ReleaseHold(Hold(do { let k = 0; k = k + 1; k })) } else { 0 }'
    );
    expect(r.value).toMatch(/^If\(0 < m, /);
  });

  test.each([
    ['of a literal', 'if m > 0 { ReleaseHold(Hold(print(1))) } else { 0 }'],
    [
      'of a literal with an unknown call too',
      'if m > 0 { ReleaseHold(Hold(do { print(1); mystery(0) })) } else { 0 }',
    ],
    [
      'of a constant',
      'const h = Hold(print(1))\nif m > 0 { ReleaseHold(h) } else { 0 }',
    ],
  ])('a `ReleaseHold` %s runs the content: an error', (_, source) => {
    expect(run(source).value).toBe(
      'Error(ErrorCode("incompatible-type", "boolean"), 0 < m)'
    );
  });
});
