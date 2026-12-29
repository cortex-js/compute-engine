import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

function run(src: string): { ce: ComputeEngine; value: any } {
  const ce = new ComputeEngine();
  const result: any = executeEpsil(ce, src);
  expect(result.diagnostics ?? []).toEqual([]);
  return { ce, value: result.value };
}

describe('CE-3216: only pure branches can wait for a condition', () => {
  test.each([
    'let n = 0\nlet y = if m > 0 { n = 7; n } else { 0 }\ny',
    'let n = 0\nlet y = if m > 0 { n += 7; n } else { 0 }\ny',
    'let n = 0\nlet k = 4\nlet y = if m > 0 { n = 7; n + k } else { k }\ny',
    'let n = 0\nlet y = if m > 0 { n = 7; n + 1 } else { n }\ny',
    'let n = 1\nlet y = if m > 0 { n = n + 1; n } else { 0 }\ny',
    'let n = 0\nlet y = if m > 0 { while n < 3 { n = n + 1 }; n } else { 0 }\ny',
    'let n = 0\nlet k = 2\nlet y = if m > 0 { match k {\n 1 => { n = 7; n }\n _ => n\n} } else { 0 }\nn = 100\ny',
    'let L = [0, 0]\nlet k = 1\nlet y = if m > 0 { L[k] += 7; L } else { 0 }\nk = 2\ny',
    'let g = () => 1\nlet f = () => 2\nfunction reset() scope { f = g; 0 }\nf = () => { reset(); 5 }\nlet y = if m > 0 { f() } else { 0 }\nf = () => 9\ny',
    'let n = 0\nfunction w(a) scope { n = 7; a }\nlet y = if m > 0 { w(n) } else { 0 }\nn = 100\ny',
    'let n = 0\nlet c = () => { n = 7; 0 }\nlet y = if m > 0 { [n, c()] } else { 0 }\nn = 100\ny',
    'function f() { let n = 0; let y = if m > 0 { n = 7; n } else { 0 }; y }\nf()',
    'let n = 0\nlet c = () => { n = 7; 0 }\nlet y = if m > 0 { c(); n } else { 0 }\ny',
    'let n = 1\nlet y = if m > 0 { if n < 0 { n = 7 }; n } else { 0 }\nn = 100\ny',
    'function f() {\n  let n = 0\n  if m > 0 { n = 7; n } else { 0 }\n}\nf()',
    'let n = 2\nlet s = 0\nlet y = if m > 0 { for i in 1..n { s = s + i; n = 0 }; s } else { 0 }\nn = 100\ny',
    'let n = 0\nlet y = if m > 0 { do { n = 7; true } && n == 7 } else { false }\ny',
    'let L = [1, 2, 3]\nlet k = 2\nlet y = if m > 0 { L[k] = 9; L[2] } else { 0 }\nk = 3\ny',
    'let y = if m > 0 { random() } else { 0 }\ny',
    'let y = if m > 0 { 1 } else { print(3) }\ny',
  ])('rejects an effect before storage in %s', (src) => {
    const ce = new ComputeEngine();
    const result = executeEpsil(ce, src);
    expect(result.value.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "boolean"), 0 < m)'
    );
    ce.assign('m', 5);
    expect(result.value.evaluate().operator).toBe('Error');
  });

  test.each([
    ['If', 'C', ['Assign', 'n', 7]],
    ['If', 'C', 1, ['Random']],
    ['If', 'C', ['mystery', ['Random']], 0],
    ['If', 'C', ['Block', ['mystery', 1], ['Assign', 'n', 7]], 0],
    ['Which', 'C', 1, 'True', ['Assign', 'n', 7]],
    ['Which', 'C', 1, ['Less', ['Random'], 0.5], 2],
  ])('checks the deferred operands of %s', async (...ops) => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    ce.assign('n', 0);
    const expr = ce.box(ops as any);
    expect(expr.evaluate().operator).toBe('Error');
    expect((await expr.evaluateAsync()).operator).toBe('Error');
    expect(ce.symbol('n').evaluate().toString()).toBe('0');
  });

  test.each([
    ['let m = 1\nlet n = 0\nlet y = if m > 0 { n = 7; n } else { 0 }\ny', '7'],
    ['let m = 0\nlet n = 0\nlet y = if m > 0 { n += 7; n } else { 0 }\nn', '0'],
    ['let y = if m > 0 { let n = 1; n += 2; n } else { 0 }\ny', '3'],
    ['let y = if m > 0 { mystery(2) } else { 0 }\ny', 'mystery(2)'],
  ])('evaluates %s', (src, expected) => {
    const { ce, value } = run(src);
    ce.assign('m', 5);
    expect(value.evaluate().toString()).toBe(expected);
  });

  test.each([
    [
      'a function literal that is not called writes nothing',
      'let n = 0\nlet y = if m > 0 { [() => { n = 7; 0 }, n] } else { 0 }\nn = 100\ny',
      '["If",["Less",0,"m"],["Block",["List",["Function",["Block",["Assign","n",7],0]],0]],["Block",0]]',
      '[() => {\n    Assign(n, 7);\n     0\n},0]',
    ],
    [
      'a closure that is read and not called writes nothing',
      'let n = 0\nlet c = () => { n = 7; 0 }\nlet y = if m > 0 { [c, n] } else { 0 }\nn = 100\ny',
      '["If",["Less",0,"m"],["Block",["List",["Function",["Block",["Assign","n",7],0]],0]],["Block",0]]',
      '[() => {\n    Assign(n, 7);\n     0\n},0]',
    ],
    [
      'a local of a called function is not a write of the caller',
      'function sq(x) { let r = x * x; r }\nlet r = 2\nlet y = if m > 0 { sq(3) + r } else { 0 }\nr = 100\ny',
      '["If",["Less",0,"m"],["Block",["Add",2,["sq",3]]],["Block",0]]',
      '11',
    ],
  ])('%s', (_, src, form, after) => {
    const { ce, value } = run(src);
    expect(JSON.stringify(value.json)).toBe(form);
    ce.assign('m', 5);
    expect(value.evaluate().toString()).toBe(after);
  });

  test('a local of a called function is not a write of a local of the caller', () => {
    const { value } = run(
      'function sq(x) { let r = x * x; r }\nfunction f() { let r = 2; let y = if m > 0 { sq(3) + r } else { 0 }; y }\nf()'
    );
    expect(JSON.stringify(value.json)).toBe(
      '["If",["Less",0,"m"],["Block",["Add",2,["sq",3]]],["Block",0]]'
    );
  });

  test('a local of a call that is not written is replaced', () => {
    const { value } = run(
      'function f(a) {\n  let k = 3\n  let y = if m > 0 { k + a } else { k }\n  y\n}\nf(2)'
    );
    expect(JSON.stringify(value.json)).toBe(
      '["If",["Less",0,"m"],["Block",5],["Block",3]]'
    );
  });

  test.each([
    [
      'a held write does not run, and the read after it reads the value at the store',
      ['Block', ['Hold', ['Assign', 'n', 7]], 'n'],
      '["If","C",["Block",["Hold",["Assign","n",7]],0],0]',
    ],
    [
      'a released write cannot be deferred',
      ['Block', ['ReleaseHold', ['Hold', ['Assign', 'n', 7]]], 'n'],
      'Error',
    ],
  ])('%s', (_, branch, form) => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const r = ce
      .box([
        'Block',
        ['Declare', 'n', "'unknown'", 0],
        ['Declare', 'y', "'unknown'", ['If', 'C', branch as any, 0]],
        ['Assign', 'n', 100],
        'y',
      ])
      .evaluate();
    if (form === 'Error') expect(r.operator).toBe('Error');
    else expect(JSON.stringify(r.json)).toBe(form);
  });

  test('a local update and a quotation can wait together', () => {
    const { ce, value } = run(
      'let y = if m > 0 { let k = 0; k += 1; Hold(print(k)) } else { 0 }\ny'
    );
    expect(value.operator).toBe('If');
    ce.assign('m', 1);
    expect(value.evaluate().operator).toBe('Hold');
  });

  test('Which ignores clauses after a default and arms of false guards', () => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const expr = ce.box([
      'Which',
      'C',
      1,
      'False',
      ['Random'],
      'True',
      2,
      'True',
      ['Random'],
    ]);
    expect(expr.evaluate().operator).toBe('Which');
  });

  test('an index read after a write in an earlier index keeps its name', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        ['Declare', 'k', "'unknown'", 1],
        [
          'Declare',
          'h',
          "'unknown'",
          [
            'Hold',
            ['Assign', ['At', 'A', ['Block', ['Assign', 'k', 2], 1], 'k'], 7],
          ],
        ],
        'h',
      ])
      .evaluate();
    expect(JSON.stringify(r.json)).toBe(
      '["Hold",["Assign",["At","A",["Block",["Assign","k",2],1],"k"],7]]'
    );
  });

  test('a function definition cannot be deferred', () => {
    const ce = new ComputeEngine();
    ce.declare('C', 'boolean');
    const r = ce
      .box([
        'Block',
        ['Declare', 'x', "'unknown'", 3],
        [
          'Declare',
          'y',
          "'unknown'",
          [
            'If',
            'C',
            ['Block', ['Assign', ['f', 'x'], ['Power', 'x', 2]], 'x'],
            0,
          ],
        ],
        ['Assign', 'x', 100],
        'y',
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
  });

  test('a quotation keeps the names on both sides of a sequence definition', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        ['Declare', 'n', "'unknown'", 3],
        [
          'Declare',
          'h',
          "'unknown'",
          ['Hold', ['Assign', ['Subscript', 'a', 'n'], ['Add', 'n', 1]]],
        ],
        'h',
      ])
      .evaluate();
    expect(JSON.stringify(r.json)).toBe(
      '["Hold",["Assign",["Subscript","a","n"],["Add","n",1]]]'
    );
  });

  test('a held value that writes a local keeps it', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        ['Declare', 'b', "'unknown'", 1],
        [
          'Declare',
          'h',
          "'unknown'",
          ['Hold', ['Block', ['AddTo', 'b', 4], 'b']],
        ],
        'h',
      ])
      .evaluate();
    expect(JSON.stringify(r.json)).toBe(
      '["Hold",["Block",["AddTo","b",4],"b"]]'
    );
  });
});

describe('CE-4745: a stored calculus operator keeps the names that its formula writes', () => {
  const FORMULA = 'limit(j => { c = 5*j; c*j }, 2)';

  function printed(source: string): string[] {
    const lines: string[] = [];
    const ce = new ComputeEngine();
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    expect(executeEpsil(ce, source).diagnostics).toEqual([]);
    return lines.map((line) => line.replace(/\s+/g, ' '));
  }

  test('the witness', () => {
    const limit = 'lim_(j -> 2) { Assign(c, 5j); c * j }';
    expect(printed(`let c = 0\nprint(${FORMULA})`)).toEqual([limit]);
    expect(
      printed(`let c = 0\nlet r = ${FORMULA}\nprint([r, c])\nprint(r)`)
    ).toEqual([`[${limit},0]`, limit]);
  });

  // The other names of the formula, and the operands after it, have their
  // values.
  test.each([
    ['0', FORMULA, 'lim_(j -> 2) { Assign(c, 5j); c * j }'],
    [
      '0',
      'limit(j => { c = 5*j; c*j*k }, 2)',
      'lim_(j -> 2) { Assign(c, 5j); 7c * j }',
    ],
    [
      '3',
      'limit(j => { c = 5*j; c*j }, c)',
      'lim_(j -> 3) { Assign(c, 5j); c * j }',
    ],
    [
      '0',
      '[limit(j => { c = 5*j; c*j }, 2), c]',
      '[lim_(j -> 2) { Assign(c, 5j); c * j },0]',
    ],
    [
      '0',
      'limit(j => { c += 5*j; c*j }, 2)',
      'lim_(j -> 2) { AddTo(c, 5j); c * j }',
    ],
    [
      '0',
      'limit(j => { let g = (x => { c = x; 0 }); g(5*j); c*j }, 2)',
      'lim_(j -> 2) { Declare(g, {"value" -> (x) => { Assign(c, x); 0 }}); g(5j); c * j }',
    ],
    [
      '0',
      'D(j => { c = 5*j; c*j })',
      'Derivative((j) => { Assign(c, 5j); c * j }, 1)',
    ],
    [
      '0',
      'D(do { c = c + 5*j; c*j }, j)',
      'D({ Assign(c, c + 5j); c * j }, j)',
    ],
    [
      '0',
      'integrate(do { c = 5*j; c*j }, (j, 0, 1))',
      'int_(0)^(1)({ Assign(c, 5j); c * j } dj)',
    ],
    [
      '4',
      'solve(do { c = 5*j; c*j - k }, j in [c, 1])',
      'Solve({ Assign(c, 5j); c * j - 7 }, Element(j, [4,1]))',
    ],
    // A name that the formula does not write has its value, and so has one that
    // is written only as a local of a block in the formula.
    ['2', 'limit(j => c*j*q(j), 2)', '4q(2)'],
    ['0', 'limit(j => { let c = 5*j; c*j }, 2)', '20'],
  ])('with c = %s, %s', (c, formula, expected) => {
    const { value } = run(`let c = ${c}\nlet k = 7\nlet r = ${formula}\nr`);
    expect(value.toString().replace(/\s+/g, ' ')).toBe(expected);
  });

  test('a field of an object', () => {
    const { value } = run(
      'type P = object{a: number}\nlet c = P(a: 1)\nlet r = limit(j => { c.a = 5*j; c.a*q(j) }, 2)\nr'
    );
    expect(value.toString().replace(/\s+/g, ' ')).toBe(
      'lim_(j -> 2) { Assign(Field(c, "a"), 5j); Field(c, "a") * q(j) }'
    );
  });

  // The block writes its own local: the other `c` is the variable.
  test.each([
    [
      'limit(j => do { let c = 0; c = 5*j; q(c*j) } - c*w(j), 2)',
      'lim_(j -> 2) {-7w(j) + { Declare(c, {"value" -> 0}); Assign(c, 5j); q(c * j) }}',
    ],
    [
      'solve(do { let c = 0; c = 5*j; c*j } - c, j)',
      'Solve({ Declare(c, {"value" -> 0}); Assign(c, 5j); c * j } - 7, j)',
    ],
    // The initializer of the local writes the variable.
    [
      'solve(do { let c = do { c = 5*j; 1 }; c*j } - c, j)',
      'Solve(-c + { Declare(c, {"value" -> { Assign(c, 5j); 1 }}); c * j }, j)',
    ],
    // The function of the local writes the local.
    [
      'limit(j => do { let c = (x => { c = x; 1 }); c(j) } - c*w(j), 2)',
      'lim_(j -> 2) {-7w(j) + { Declare(c, {"value" -> (x) => { Assign(c, x); 1 }}); c(j) }}',
    ],
  ])('a local of a block in %s', (formula, expected) => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, `let c = 7\nlet r = ${formula}\nr`);
    expect(value!.toString().replace(/\s+/g, ' ')).toBe(expected);
  });

  test('a local of a function', () => {
    const { value } = run(
      `function f(k) { let c = 0; let r = limit(j => { c = 5*j; c*j*k }, 2); r }\nf(3)`
    );
    expect(value.toString().replace(/\s+/g, ' ')).toBe(
      'lim_(j -> 2) { Assign(c, 5j); 3c * j }'
    );
  });
});
