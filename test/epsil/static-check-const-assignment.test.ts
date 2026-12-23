import { ComputeEngine } from '../../src/compute-engine';
import { checkSource } from '../../src/cli/check';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { ERROR_EXPLANATIONS } from '../../src/epsil/error-explanations';
import { withoutUnreadLocals } from '../utils';

//
// An assignment to a name that an earlier top-level `const` declaration
// bound. The engine refuses it: it throws a `ConstantAssignmentError` (code
// `constant-assignment`), and the binding keeps its value. The static check
// (`epsil check`) reports the assignment as a `static-type-error` that
// carries the engine code, with a note on the `const` declaration. The run
// does not report it a second time, and a run-time report (when the static
// check cannot see the constant) carries the same code.
//

const DESCRIPTION = (name: string) =>
  `cannot assign a value to the constant \`${name}\``;

// The programs below assign constants, and many of their locals are never
// read: the diagnostics are read without the warnings about such locals.
function check(source: string) {
  return withoutUnreadLocals(checkSource(source).diagnostics).map((d) => ({
    message: d.message,
    at: source.slice(d.range[0], d.range[1]),
    notes: (d.notes ?? []).map((n) => ({
      message: n.message,
      at:
        n.range === undefined
          ? undefined
          : source.slice(n.range[0], n.range[1]),
    })),
  }));
}

function run(source: string, ce = new ComputeEngine()) {
  const result = executeEpsil(ce, source);
  result.diagnostics = withoutUnreadLocals(result.diagnostics);
  return result;
}

describe('ENGINE: THE REFUSAL CARRIES A STABLE CODE', () => {
  test('ce.assign on a user constant throws, with the code', () => {
    const ce = new ComputeEngine();
    ce.declare('c', { value: 5, isConstant: true });
    let thrown: unknown;
    try {
      ce.assign('c', 6);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(Error);
    const e = thrown as Error & { code?: string; constantName?: string };
    expect(e.message).toBe('Cannot assign a value to the constant `c`');
    expect(e.name).toBe('ConstantAssignmentError');
    expect(e.code).toBe('constant-assignment');
    expect(e.constantName).toBe('c');
    expect(ce.box('c').evaluate().re).toBe(5);
  });

  test('ce.assign of a function literal on a library constant', () => {
    const ce = new ComputeEngine();
    let thrown: unknown;
    try {
      ce.assign('Pi', ['Function', ['Multiply', 2, 'x'], 'x']);
    } catch (e) {
      thrown = e;
    }
    const e = thrown as Error & { code?: string };
    expect(e.message).toBe('Cannot assign a value to the constant `Pi`');
    expect(e.code).toBe('constant-assignment');
  });

  test('the Assign operator still throws to the host', () => {
    const ce = new ComputeEngine();
    expect(() => ce.box(['Assign', 'Pi', 3]).evaluate()).toThrow(
      'Cannot assign a value to the constant `Pi`'
    );
  });

  test('a sequence definition on a constant throws the same error', () => {
    const ce = new ComputeEngine();
    ce.declare('F', { value: 5, isConstant: true });
    let thrown: unknown;
    try {
      ce.parse('F_n := 2n').evaluate();
    } catch (e) {
      thrown = e;
    }
    const e = thrown as Error & { code?: string };
    expect(e.message).toBe('Cannot assign a value to the constant `F`');
    expect(e.code).toBe('constant-assignment');
  });

  test('a term index on a constant defines the subscripted name', () => {
    // `F` is not a list, a function or a sequence, so `F_0` is a name of
    // its own (CE-2640), and the constant `F` keeps its value.
    const ce = new ComputeEngine();
    ce.declare('F', { value: 5, isConstant: true });
    ce.parse('F_0 := 1').evaluate();
    expect(String(ce.parse('F_0').evaluate())).toBe('1');
    expect(String(ce.parse('F').evaluate())).toBe('5');
  });

  test('`epsil doc constant-assignment` has an entry', () => {
    expect(ERROR_EXPLANATIONS['constant-assignment']).toBeDefined();
  });
});

describe('EPSIL CHECK: AN ASSIGNMENT TO A CONST BINDING', () => {
  test('a top-level assignment', () => {
    const source = 'const c = 1\nc = 2\nc';
    expect(check(source)).toEqual([
      {
        message: [
          'static-type-error',
          DESCRIPTION('c'),
          'c := 2',
          'constant-assignment',
        ],
        at: 'c = 2',
        notes: [
          { message: '`c` is declared constant here', at: 'const c = 1' },
        ],
      },
    ]);
  });

  test('an assignment with `:=`', () => {
    const d = check('const c = 1\nc := 2\nc');
    expect(d.map((x) => [x.message[3], x.at])).toEqual([
      ['constant-assignment', 'c := 2'],
    ]);
  });

  test('an assignment of a function literal to a const function', () => {
    const d = check('const k = (n) => n + 1\nk = (s) => s\nk(1)');
    expect(d.map((x) => [x.message[1], x.message[3], x.at])).toEqual([
      [DESCRIPTION('k'), 'constant-assignment', 'k = (s) => s'],
    ]);
  });

  test('a leaf of a destructuring assignment', () => {
    const d = check('const c = 1\nlet a = 0\n(a, c) := (3, 4)\nc');
    expect(d.map((x) => [x.message[3], x.at])).toEqual([
      ['constant-assignment', '(a, c) := (3, 4)'],
    ]);
  });

  test('an assignment in a block, a branch or a loop body', () => {
    for (const [body, at] of [
      ['if true { c = 2 }', 'c = 2'],
      ['do { c = 2; 5 }', 'c = 2'],
      ['for i in 1..3 { c = i }', 'c = i'],
      ['while false { c = 2 }', 'c = 2'],
    ]) {
      const d = check(`const c = 1\n${body}\nc`);
      expect(d.map((x) => [x.message[3], x.at])).toEqual([
        ['constant-assignment', at],
      ]);
    }
  });

  test('an assignment in a function body', () => {
    const source =
      'const c = 1\nfunction f(x) scope -> integer { c = x; x }\nf(2)\nc';
    const d = check(source);
    expect(d.map((x) => [x.message[3], x.at, x.notes[0].at])).toEqual([
      ['constant-assignment', 'c = x', 'const c = 1'],
    ]);
  });

  test('each assignment is reported', () => {
    const d = check('const c = 1\nc = 2\nc = 3\nc');
    expect(d.map((x) => x.at)).toEqual(['c = 2', 'c = 3']);
  });

  test('an indexed assignment is an assignment to the constant', () => {
    // `c[1] = 5` is the rebinding `c = replaceAt(c, 1, 5)`, so a `const` list
    // gives the error of a plain assignment to the constant, and keeps its
    // value. The message quotes the assignment as it is written.
    const source = 'const c = [1, 2]\nc[1] = 5\nc';
    const d = check(source);
    expect(d.map((x) => [x.message[3], x.at])).toEqual([
      ['constant-assignment', 'c[1] = 5'],
    ]);
    expect(d[0].message[1]).toBe(DESCRIPTION('c'));
    expect(d[0].message[2]).toBe('c[1] := 5');
    expect(run(source).value.toString()).toBe('[1,2]');
  });
});

describe('EPSIL CHECK: NO REPORT', () => {
  test('a `let` binding', () => {
    expect(check('let c = 1\nc = 2\nc')).toEqual([]);
  });

  test('a const of another name', () => {
    expect(check('const d = 1\nlet c = 2\nc + d')).toEqual([]);
  });

  test('a `let` in a function body shadows the constant', () => {
    const source = 'const c = 1\nfunction f(x) { let c = x; c = 3; c }\nf(1)';
    expect(check(source)).toEqual([]);
    expect(run(source).value.toString()).toBe('3');
  });

  test('a parameter shadows the constant', () => {
    const source = 'const c = 1\nfunction f(c) { c = 3; c }\nf(1)';
    expect(check(source)).toEqual([]);
    expect(run(source).value.toString()).toBe('3');
  });

  test('a `let` in a block shadows the constant', () => {
    const source = 'const c = 1\ndo { let c = 4; c = 2; c }';
    expect(check(source)).toEqual([]);
    expect(run(source).value.toString()).toBe('2');
  });

  test('a loop variable shadows the constant', () => {
    const source = 'const c = 1\nfor c in 1..3 { c = 7 }\nc';
    expect(check(source)).toEqual([]);
    expect(run(source).value.toString()).toBe('1');
  });

  test('a loop variable does not shadow the constant in its collection', () => {
    // The collection of a `for` is read outside the scope of its variable,
    // so the assignment in it is an assignment to the constant.
    for (const [source, at] of [
      ['const c = 1\nfor c in (do { c = 3; [1] }) { c }\nc', 'c = 3'],
      ['const c = 1\nfor c in (do { c += 3; [1] }) { c }\nc', 'c += 3'],
      ['const c = 1\n[c for c in (do { c = 3; [1] })]', 'c = 3'],
    ]) {
      expect(check(source).map((d) => [d.message[3], d.at])).toEqual([
        ['constant-assignment', at],
      ]);
      expect(run(source).diagnostics.map((d) => d.message[3])).toEqual([
        'constant-assignment',
      ]);
    }
    // In the collection of an inner loop, the name is the variable of the
    // outer loop.
    expect(
      check('const c = 1\nfor c in [1] { for c in (do { c = 3; [1] }) { c } }')
    ).toEqual([]);
  });

  test('a write before a `let` of the block is a read-before-declaration', () => {
    // The write targets the local of the block, not the constant.
    const source = 'const c = 1\ndo { c = 5; let c = 2; c }';
    expect(
      check(source).some((d) => d.message[3] === 'constant-assignment')
    ).toBe(false);
    expect(JSON.stringify(run(source).value.json)).toContain(
      'read-before-declaration'
    );
  });

  test('a `const` that re-declares a `let` does not make a constant', () => {
    // The run time refuses the re-declaration, so `c` stays the `let`
    // binding, and the later assignment and `function` statement are valid.
    const d = check('let c = 1\nconst c = 2\nc = 3\nc');
    expect(d.map((x) => x.message[3])).toEqual(['variable-redeclaration']);
    expect(run('let c = 1\nconst c = 2\nc = 3\nc').value.toString()).toBe('3');
    const f = check('let c = 1\nconst c = 2\nfunction c(x) { x }\nc(5)');
    expect(f.some((x) => x.message[3] === 'invalid-clause-definition')).toBe(
      false
    );
  });
});

describe('RUN: ONE REPORT, WITH THE CODE', () => {
  test('a non-final assignment is reported once, by the static check', () => {
    const r = run('const c = 1\nc = 2\nc');
    expect(r.value.toString()).toBe('1');
    expect(r.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'constant-assignment'],
    ]);
  });

  test('a final assignment: the value is the error, with the code', () => {
    const r = run('const c = 1\nc = 2');
    expect(r.value.json).toEqual([
      'Error',
      ['ErrorCode', "'constant-assignment'", "'c'"],
    ]);
    expect(r.diagnostics.map((d) => d.message[0])).toEqual([
      'static-type-error',
    ]);
  });

  test('a call of a function that assigns the constant', () => {
    const r = run(
      'const c = 1\nfunction f(x) scope -> integer { c = x; x }\nf(2)\nc'
    );
    expect(r.value.toString()).toBe('1');
    expect(r.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'constant-assignment'],
    ]);
  });

  // CE-3885: the run refuses a `function` statement whose body writes a
  // constant for the `scope` effect of that write. The check reports the
  // write and not the refusal, and the run gives the same diagnostics.
  test.each([
    [
      'no effect specifier',
      'const k = [1, 2]\nfunction w() { k[1] = 5; 1.0 }\nw()',
      'w()',
    ],
    [
      'a pure function',
      'const k = [1, 2]\nfunction w() pure -> real { k[1] = 5; 1.0 }\nw()',
      'w()',
    ],
    [
      'a function with a type parameter (CE-4102)',
      'const k = [1, 2]\nfunction w<T>(x: T) -> T { k[1] = 5; x }\n2',
      '2',
    ],
    [
      'a pure function with a type parameter (CE-4102)',
      'const k = [1, 2]\nfunction w<T>(x: T) pure -> T { k[1] = 5; x }\n2',
      '2',
    ],
    [
      'a function that defines such a local function',
      'const k = [1, 2]\nfunction outer() { function w() { k[1] = 5; 1.0 }; w() }\nouter()',
      'outer()',
    ],
    [
      'a function defined before the constant',
      'function w() pure { k[1] = 5; 1.0 }\nconst k = 1..3\nw()',
      'w()',
    ],
    [
      'a refused local function of a block',
      'const k = [1, 2]\ndo { function w() pure -> real { k[1] = 5; 1.0 }; w() }\n2',
      '2',
    ],
    [
      // The error value of `w` reaches each statement that calls `outer`.
      'a refused local function, called from other statements',
      `const k = [1, 2]
function outer() scope { function w() pure -> real { k[1] = 5; 1.0 }; w() }
let z = outer()
[outer(), 1]
for i in 1..2 { [outer(), 2]; i }
2`,
      '2',
    ],
    [
      'a refused local function that ends a body with a stated effect',
      'const k = [1, 2]\nfunction outer() scope { function w() pure -> real { k[1] = 5; 1.0 } }\nouter()\n2',
      '2',
    ],
    [
      'a clause of a function that states its effects',
      'const k = [1, 2]\nfunction w(0) pure { k[1] = 5; 1 }\nfunction w(n) pure { n }\n2',
      '2',
    ],
    [
      'a clause with no effect specifier, before a pure clause',
      'const k = [1, 2]\nfunction w(0) { k[1] = 5; 1 }\nfunction w(n) pure { n }\n2',
      '2',
    ],
    [
      'a clause with another effect that the other clause allows',
      'const k = [1, 2]\nfunction w(0) { k[1] = 5; random() }\nfunction w(n) random { n }\n2',
      '2',
    ],
    [
      'a clause that states its effects, before a clause that does not',
      'const k = [1, 2]\nfunction w(0) random { k[1] = 5; random() }\nfunction w(n) { n }\n2',
      '2',
    ],
  ])('a function that writes a constant: %s', (_, source, value) => {
    const r = run(source);
    expect(r.value.toString()).toBe(value);
    expect(r.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'constant-assignment'],
    ]);
    expect(r.diagnostics).toEqual(
      withoutUnreadLocals(checkSource(source).diagnostics)
    );
  });

  test('a function that also breaks its effects in another way keeps both errors', () => {
    const codes = (source: string, ce?: ComputeEngine) =>
      run(source, ce).diagnostics.map((d) => [d.message[0], d.message[3]]);
    expect(
      codes(
        'let d = 1\nconst k = [1, 2]\nfunction w() { k[1] = 5; d = 2; 1.0 }\nw()'
      )
    ).toEqual([
      ['static-type-error', 'scope-not-declared'],
      ['static-type-error', 'constant-assignment'],
    ]);
    // A constant of an earlier program: the check does not report the write,
    // so the refusal is reported.
    const ce = new ComputeEngine();
    expect(codes('const k = [1, 2]', ce)).toEqual([]);
    expect(codes('function w() { k[1] = 5; 1.0 }\n2', ce)).toEqual([
      ['static-type-error', 'scope-not-declared'],
    ]);
    // The other clause allows no effect, and `random()` is one: the write to
    // the constant is not the only cause.
    expect(
      codes(
        'const k = [1, 2]\nfunction w(0) { k[1] = 5; random() }\nfunction w(n) pure { n }\n2'
      )
    ).toEqual([
      ['static-type-error', 'constant-assignment'],
      ['runtime-error', 'incompatible-clause-effects'],
    ]);
    expect(
      codes(
        'const k = [1, 2]\nfunction w(0) pure { k[1] = 5; 1 }\nfunction w(n) random { n }\n2'
      )
    ).toEqual([
      ['static-type-error', 'constant-assignment'],
      ['runtime-error', 'incompatible-clause-effects'],
    ]);
  });

  test('the unreported refusal does not hide another error', () => {
    const program = `const k = [1, 2]
function outer() scope { function w() pure -> real { k[1] = 5; 1.0 }; w() }
function h(x: any) -> any { sin(x) }
function f(i) scope -> any { if i == 1 { outer() } else { h("a") } }
`;
    for (const statement of [
      '[outer(), h("a")]',
      'for i in 1..2 { [outer(), h("a")]; i }',
      // The two errors are at one statement, in different iterations.
      'for i in 1..2 { [f(i), 1]; i }',
    ])
      expect(
        run(`${program}${statement}\n2`).diagnostics.map((d) => [
          d.message[0],
          d.message[3],
        ])
      ).toEqual([
        ['static-type-error', 'constant-assignment'],
        ['runtime-error', 'incompatible-type'],
      ]);
  });

  test('a refused function of an earlier program at the same place is reported', () => {
    // The two statements `function w() …` have the same name and range.
    const earlier =
      'let pad = 123456\nfunction old() random { function w() pure { random(      ) }; w() }\n2';
    const source =
      'const k = [1, 2]\nfunction fre() scope  { function w() pure { k[1] = 5; 1.0  }; w() }\nold()\n2';
    const range = (s: string) => [
      s.indexOf('function w'),
      s.indexOf('}; w()') + 1,
    ];
    expect(range(earlier)).toEqual(range(source));
    const ce = new ComputeEngine();
    run(earlier, ce);
    expect(
      run(source, ce).diagnostics.map((d) => [d.message[0], d.message[3]])
    ).toEqual([
      ['static-type-error', 'constant-assignment'],
      ['runtime-error', 'incompatible-type'],
    ]);
  });

  test('a library constant: the run-time report carries the code', () => {
    const r = run('Pi = 3\nPi');
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      ['runtime-error', DESCRIPTION('Pi'), '', 'constant-assignment'],
    ]);
  });

  test('a constant of an earlier program: the run-time report has the code', () => {
    const ce = new ComputeEngine();
    expect(run('const c = 1', ce).diagnostics).toEqual([]);
    const r = run('c = 2\nc', ce);
    expect(r.value.toString()).toBe('1');
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      ['runtime-error', DESCRIPTION('c'), '', 'constant-assignment'],
    ]);
  });
});

describe('EPSIL CHECK: A CONST IN A FUNCTION BODY OR A BLOCK', () => {
  test('an assignment to a local const of a function body', () => {
    const source = 'function f() { const c = 1; c = 2; c }\nf()\n5';
    expect(check(source)).toEqual([
      {
        message: [
          'static-type-error',
          DESCRIPTION('c'),
          'c := 2',
          'constant-assignment',
        ],
        at: 'c = 2',
        notes: [
          { message: '`c` is declared constant here', at: 'const c = 1' },
        ],
      },
    ]);
  });

  test('a local const in a block, a branch or a loop body', () => {
    for (const body of [
      'do { const c = 1; c = 2; c }',
      'if true { const c = 1; c = 2 }',
      'for i in 1..2 { const c = i; c = 2 }',
    ]) {
      const d = check(`${body}\n5`);
      expect(d.map((x) => [x.message[3], x.at, x.notes[0].at])).toEqual([
        [
          'constant-assignment',
          'c = 2',
          body.includes('= i') ? 'const c = i' : 'const c = 1',
        ],
      ]);
    }
  });

  test('a name of a destructuring const, top level and local', () => {
    expect(
      check('const (a, b) = (1, 2)\na = 3\na').map((x) => [x.message[3], x.at])
    ).toEqual([['constant-assignment', 'a = 3']]);
    expect(
      check('function f() { const (a, b) = (1, 2); b = 3 }\nf()\n5').map(
        (x) => [x.message[3], x.at, x.notes[0].at]
      )
    ).toEqual([['constant-assignment', 'b = 3', 'const (a, b) = (1, 2)']]);
  });

  test('a top-level const and a local const of the same name', () => {
    // Each assignment is reported once, with the note on its own `const`.
    const source =
      'const c = 1\nc = 2\nfunction f() { const c = 1; c = 2; c }\nf()\n5';
    const d = check(source);
    expect(d.map((x) => [x.message[3], x.at, x.notes[0].at])).toEqual([
      ['constant-assignment', 'c = 2', 'const c = 1'],
      ['constant-assignment', 'c = 2', 'const c = 1'],
    ]);
    // The two notes are on two different declarations.
    const notes = checkSource(source).diagnostics.map(
      (x) => x.notes![0].range[0]
    );
    expect(notes).toEqual([33, 0]);
  });

  test('a local const in a nested block of a lambda body', () => {
    const d = check(
      'let g = (c) => do { if true { const c = 1; c = 2 }; 3 }\ng(0)\n5'
    );
    expect(d.map((x) => [x.message[3], x.at])).toEqual([
      ['constant-assignment', 'c = 2'],
    ]);
  });
});

describe('EPSIL CHECK: A LOCAL CONST THAT THE RUN TIME REFUSES', () => {
  // A `const` that re-declares a name of its block, a parameter of its
  // function or the variable of its loop is `variable-redeclaration`: the
  // block does not run, so the name is not a constant.
  test.each([
    'function f(c) { const c = 1; c = 2; c }\nf(0)\n5',
    'for c in 1..2 { const c = 1; c = 2 }\n5',
    'do { const c = 1; let c = 2; c = 3; c }\n5',
    'do { let c = 0; const c = 1; c = 2; c }\n5',
  ])('%j', (source) => {
    const d = check(source);
    expect(d.some((x) => x.message[3] === 'constant-assignment')).toBe(false);
    expect(d.some((x) => x.message[3] === 'variable-redeclaration')).toBe(true);
  });
});

describe('RUN: LOCAL CONSTANTS ARE REPORTED ONCE', () => {
  test('a local const reassigned in a function that is called', () => {
    const r = run('function f() { const c = 1; c = 2; c }\nf()\n5');
    expect(r.value.toString()).toBe('5');
    expect(r.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'constant-assignment'],
    ]);
  });

  test('a top-level const and a local const of the same name', () => {
    // Two static reports, one for each constant, and no run-time report.
    const r = run(
      'const c = 1\nc = 2\nfunction f() { const c = 1; c = 2; c }\nf()\n5'
    );
    expect(r.value.toString()).toBe('5');
    expect(r.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'constant-assignment'],
      ['static-type-error', 'constant-assignment'],
    ]);
  });

  test('a local const with the name of a library constant', () => {
    // The static check reports the assignment to the local `Pi`. The
    // top-level `Pi = 4` assigns the library constant, which the static
    // check cannot see: the run reports it.
    const r = run('function f() { const Pi = 1; Pi = 2 }\nPi = 4\n5');
    expect(r.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'constant-assignment'],
      ['runtime-error', 'constant-assignment'],
    ]);
  });

  test('a const of an earlier program, re-declared locally', () => {
    // The outer `c` is a constant of an earlier program, so a run-time
    // report for `c` can be for it: the run does not drop it.
    const ce = new ComputeEngine();
    run('const c = 1', ce);
    const r = run('function f() { const c = 1; c = 2 }\nc = 3\n5', ce);
    expect(r.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'constant-assignment'],
      ['runtime-error', 'constant-assignment'],
    ]);
  });
});

//
// The run matches a run-time error to a static report by the source range of
// the assignment, not by the name of the constant. The engine records on the
// error the range of the `Assign` node that made the write
// (`ConstantAssignmentError.sourceOffsets`).
//

/** The code and the line of each diagnostic, and the source text at it. */
function sites(
  source: string,
  diagnostics: { message: unknown; range: [number, number, number?] }[]
) {
  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length;
  return diagnostics.map((d) => {
    const message = d.message as string[];
    return [
      message[0],
      message[3],
      lineOf(d.range[0]),
      source.slice(d.range[0], d.range[1]),
    ];
  });
}

const CHECK = (source: string) =>
  sites(source, withoutUnreadLocals(checkSource(source).diagnostics));
const RUN = (source: string, ce = new ComputeEngine()) => {
  const r = executeEpsil(ce, source);
  return {
    value: r.value.toString(),
    diagnostics: sites(source, withoutUnreadLocals(r.diagnostics)),
  };
};

describe('ONE REPORT FOR EACH ASSIGNMENT', () => {
  test('a function defined before a top-level `const` does not write it', () => {
    // Program declares `c` before preparing `f`, so the body sees its
    // constant contract. The refused write leaves its value unchanged.
    const source =
      'function f() scope -> integer { c = 2; 0 }\nconst c = 1\nf()\nc';
    const expected = [['static-type-error', 'constant-assignment', 1, 'c = 2']];
    expect(CHECK(source)).toEqual(expected);
    expect(RUN(source)).toEqual({ value: '1', diagnostics: expected });
  });

  test('two assignments to the same name', () => {
    // Both writes see the same Program constant contract.
    const source =
      'function f() scope -> integer { c = 2; 0 }\nconst c = 1\nc = 3\nf()\n4';
    const expected = [
      ['static-type-error', 'constant-assignment', 1, 'c = 2'],
      ['static-type-error', 'constant-assignment', 3, 'c = 3'],
    ];
    expect(CHECK(source)).toEqual(expected);
    expect(RUN(source)).toEqual({ value: '4', diagnostics: expected });
  });

  test('a local constant and a top-level constant of the same name', () => {
    const source =
      'function g() { const c = 5; c = 6 }\n' +
      'function f() scope -> integer { c = 2; 0 }\n' +
      'const c = 1\nf()\n4';
    const expected = [
      ['static-type-error', 'constant-assignment', 1, 'c = 6'],
      ['static-type-error', 'constant-assignment', 2, 'c = 2'],
    ];
    expect(CHECK(source)).toEqual(expected);
    expect(RUN(source)).toEqual({ value: '4', diagnostics: expected });
  });

  test('a local constant with the name of a library constant', () => {
    const source = 'function f() { const Pi = 1; Pi = 2 }\nf()\n5';
    const expected = [
      ['static-type-error', 'constant-assignment', 1, 'Pi = 2'],
    ];
    expect(CHECK(source)).toEqual(expected);
    expect(RUN(source)).toEqual({ value: '5', diagnostics: expected });
  });

  test('a local constant with the name of a constant of an earlier program', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'const c = 1');
    const source = 'function f() { const c = 1; c = 2 }\nf()\n5';
    const expected = [['static-type-error', 'constant-assignment', 1, 'c = 2']];
    expect(CHECK(source)).toEqual(expected);
    expect(RUN(source, ce)).toEqual({ value: '5', diagnostics: expected });
  });

  test('a write to a constant of an earlier program is reported by the run', () => {
    // The static check reports the write to the local `c` of `g`. The write
    // in `f` is to the constant of the earlier program, which the static
    // check cannot see: the run reports it. `checkSource()` does not see the
    // earlier program, so for it the write in `f` has no `c` in scope.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'const c = 1');
    const source =
      'function g() { const c = 5; c = 6 }\n' +
      'function f() scope -> integer { c = 2; 0 }\nf()\n4';
    expect(CHECK(source)).toEqual([
      ['static-type-error', 'constant-assignment', 1, 'c = 6'],
      ['static-type-error', 'assignment-to-undeclared-variable', 2, 'c = 2'],
    ]);
    expect(RUN(source, ce)).toEqual({
      value: '4',
      diagnostics: [
        ['static-type-error', 'constant-assignment', 1, 'c = 6'],
        ['runtime-error', 'constant-assignment', 3, 'f()'],
      ],
    });
  });
});

describe('EPSIL CHECK: A FUNCTION DEFINED BEFORE THE CONST', () => {
  // Program prepares declarations before function bodies. A function sees
  // the constant contract even when its declaration is later in the source.
  // An ordinary earlier statement still cannot read an uninitialized binding.
  test.each([
    // Each assignment of the body, in a block too.
    [
      'function f() scope -> integer { c = 3; if true { c = 2 }; 0 }\n' +
        'const c = 1\nf()\nc',
      '1',
      ['c = 3', 'c = 2'],
    ],
    // A function literal.
    ['let g = () => do { c = 2 }\nconst c = 1\ng()\nc', '1', 'c = 2'],
    // A function called only before the `const`.
    [
      'function f() scope -> integer { c = 2; 0 }\nf()\nconst c = 1\nc',
      '1',
      'c = 2',
    ],
    // A block of the top level runs before the `const`.
    ['do { c = 2 }\nconst c = 1\n4', '4', 'c = 2'],
  ])('the top-level const is not written: %j', (source, value, at) => {
    const expected = (Array.isArray(at) ? at : [at]).map((site) => [
      'static-type-error',
      source.startsWith('do {')
        ? 'read-before-declaration'
        : 'constant-assignment',
      1,
      source.startsWith('do {') ? 'c' : site,
    ]);
    expect(CHECK(source)).toEqual(expected);
    expect(RUN(source)).toEqual({ value, diagnostics: expected });
  });

  test('a local const of a function, written by a function defined before it', () => {
    const source =
      'function o() scope -> integer { let g = () => do { c = 2 }; const c = 1; g() }\n' +
      'o()\n5';
    const expected = [['static-type-error', 'constant-assignment', 1, 'c = 2']];
    expect(CHECK(source)).toEqual(expected);
    expect(RUN(source)).toEqual({ value: '5', diagnostics: expected });
  });

  test.each([
    // A `let` of the function body.
    'function f() scope -> integer { let c = 0; c = 2; 0 }\nconst c = 1\nf()\n4',
    // A parameter.
    'function f(c) scope -> integer { c = 2; 0 }\nconst c = 1\nf(0)\n4',
    // A loop variable.
    'function f() scope -> integer { for c in 1..2 { c = 5 }; 0 }\nconst c = 1\nf()\n4',
    // A `let` of an enclosing function.
    'function o() scope -> integer { let c = 0; let g = () => do { c = 2; 0 }; g(); c }\n' +
      'const c = 1\no()\n4',
  ])('no report when another binding takes the write: %j', (source) => {
    expect(CHECK(source)).toEqual([]);
    expect(RUN(source)).toEqual({ value: '4', diagnostics: [] });
  });

  test('a write before a `let` of the function body', () => {
    // The write is a use of the local of the body before its declaration:
    // a static error of the body, not a write of the constant.
    const source =
      'function f() scope -> integer { c = 2; let c = 0; 0 }\nconst c = 1\nf()\n4';
    const expected = [['static-type-error', 'read-before-declaration', 1, 'c']];
    expect(CHECK(source)).toEqual(expected);
    expect(RUN(source).diagnostics).toEqual(expected);
  });
});

describe('A COMPOUND ASSIGNMENT (`+=`) TO A CONSTANT', () => {
  test('at the top level: reported before the run, once', () => {
    const source = 'const c = 1\nc += 1\nc';
    expect(check(source)).toEqual([
      {
        message: [
          'static-type-error',
          DESCRIPTION('c'),
          'c += 1',
          'constant-assignment',
        ],
        at: 'c += 1',
        notes: [
          { message: '`c` is declared constant here', at: 'const c = 1' },
        ],
      },
    ]);
    const r = run(source);
    expect(r.value.toString()).toBe('1');
    expect(r.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'constant-assignment'],
    ]);
  });

  test('an element of a constant that holds a list', () => {
    const source = 'const c = [1, 2]\nc[1] += 1\nc';
    expect(check(source).map((d) => [d.message[3], d.at])).toEqual([
      ['constant-assignment', 'c[1] += 1'],
    ]);
    expect(
      run(source).diagnostics.map((d) => [d.message[0], d.message[3]])
    ).toEqual([['static-type-error', 'constant-assignment']]);
  });

  test('a cell of a constant that holds an array is a store', () => {
    const source = 'const a = arrayFrom([1, 2])\na[1] += 1\na[1]';
    expect(check(source)).toEqual([]);
    const r = run(source);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('2');
  });

  test('in a block, a function body, and a local const', () => {
    expect(
      check('const c = 1\nif true { c += 1 }\nc').map((d) => d.at)
    ).toEqual(['c += 1']);
    expect(
      check('const c = 1\nfunction f() scope -> integer { c += 1; c }\nf()')
        .filter((d) => d.message[3] === 'constant-assignment')
        .map((d) => d.at)
    ).toEqual(['c += 1']);
    expect(
      check('function g() { const c = 1; c += 2; c }\ng()').map((d) => d.at)
    ).toEqual(['c += 2']);
  });

  test('an element of a local constant that holds a list', () => {
    expect(
      check('function g() { const c = [1, 2]; c[1] += 1; c }\ng()').map((d) => [
        d.message[3],
        d.at,
      ])
    ).toEqual([['constant-assignment', 'c[1] += 1']]);
    expect(
      check('function g() { const (c, d) = ([1, 2], 3); c[1] += 1; c }\ng()')
        .filter((d) => d.message[3] === 'constant-assignment')
        .map((d) => d.at)
    ).toEqual(['c[1] += 1']);
  });

  test('a cell of a local constant that holds an array is a store', () => {
    const source =
      'function g() { const a = arrayFrom([1, 2]); a[1] += 1; a[1] }\ng()';
    expect(check(source)).toEqual([]);
    expect(run(source).value.toString()).toBe('2');
  });

  test('a `let` of the same name shadows the constant', () => {
    const source = 'const c = 1\nfunction f() { let c = 2; c += 1; c }\nf()';
    expect(check(source)).toEqual([]);
    expect(run(source).value.toString()).toBe('3');
  });

  test('a call of a user function or a parameter named `AddTo` reads', () => {
    const defined = 'function AddTo(x, y) { x + y }\nconst c = 1\nAddTo(c, 2)';
    expect(check(defined)).toEqual([]);
    expect(run(defined).value.toString()).toBe('3');
    const parameter =
      'const c = 1\nlet g = (AddTo) => AddTo(c, 1)\ng((a, b) => a + b)';
    expect(check(parameter)).toEqual([]);
    expect(run(parameter).value.toString()).toBe('2');
  });

  test('a call of the library `AddTo` is a write', () => {
    expect(check('const c = 1\nAddTo(c, 2)\nc').map((d) => d.at)).toEqual([
      'AddTo(c, 2)',
    ]);
  });

  // The call keeps the nested target `At(At(m, 1), 2)`, where `m[1][2] += 1`
  // is `At(m, 1, 2)`: both are read with 2 positions.
  test('a call of `AddTo` on a cell of an array in a constant list', () => {
    for (const write of ['m[1][2] += 1', 'AddTo(m[1][2], 1)']) {
      const source = `const m = [arrayFrom([1, 2])]\n${write}\nm[1][2]`;
      expect(check(source)).toEqual([]);
      const r = run(source);
      expect(r.diagnostics).toEqual([]);
      expect(r.value.toString()).toBe('3');
    }
  });

  test('a call of `AddTo` on an element of a nested constant list', () => {
    expect(
      check('const c = [[1, 2]]\nAddTo(c[1][2], 1)\nc').map((d) => [
        d.message[3],
        d.at,
      ])
    ).toEqual([['constant-assignment', 'AddTo(c[1][2], 1)']]);
  });
});

describe('ENGINE: THE ERROR CARRIES THE SITE OF THE ASSIGNMENT', () => {
  test('an `Assign` with source offsets', () => {
    const ce = new ComputeEngine();
    ce.declare('c', { value: 5, isConstant: true });
    let thrown: unknown;
    try {
      ce.box({ fn: ['Assign', 'c', 6], sourceOffsets: [10, 15] }).evaluate();
    } catch (e) {
      thrown = e;
    }
    expect((thrown as { sourceOffsets?: unknown }).sourceOffsets).toEqual([
      10, 15,
    ]);
  });

  test('an `AddTo` with source offsets', () => {
    const ce = new ComputeEngine();
    ce.declare('c', { value: 5, isConstant: true });
    let thrown: unknown;
    try {
      ce.box({ fn: ['AddTo', 'c', 6], sourceOffsets: [10, 16] }).evaluate();
    } catch (e) {
      thrown = e;
    }
    expect((thrown as { sourceOffsets?: unknown }).sourceOffsets).toEqual([
      10, 16,
    ]);
  });

  test('ce.assign has no site', () => {
    const ce = new ComputeEngine();
    ce.declare('c', { value: 5, isConstant: true });
    let thrown: unknown;
    try {
      ce.assign('c', 6);
    } catch (e) {
      thrown = e;
    }
    expect((thrown as Error).name).toBe('ConstantAssignmentError');
    expect((thrown as { sourceOffsets?: unknown }).sourceOffsets).toBe(
      undefined
    );
  });
});

describe('PERFORMANCE: MANY CONSTANTS', () => {
  // The search for the assignments to a constant is made once for each
  // constant, and its cost is in proportion to the bindings of the same
  // name. A program of N constants is checked in about the time of the
  // same program with `let`: the earlier search was made again for each
  // pair of a statement and a constant, and took 70 times as long at
  // N = 800. The comparison with `let` does not depend much on the load of
  // the machine, because both programs are timed in the same run, each
  // three times; the limit of 20 times leaves room for a burst of load
  // during one of the measurements. The limit on the time itself is
  // asserted only in a `CE_PERF=1` run.
  const program = (n: number, keyword: string) => {
    const lines: string[] = [];
    for (let i = 0; i < n; i++)
      lines.push(`${keyword} c${i} = ${i}`, `let v${i} = c${i} + 1`);
    return lines.join('\n');
  };
  const time = (source: string) => {
    const start = performance.now();
    expect(checkSource(source).diagnostics).toEqual([]);
    return performance.now() - start;
  };

  test('800 constants take about the time of 800 `let`', () => {
    const constants = program(800, 'const');
    const variables = program(800, 'let');
    let constantTime = Infinity;
    let variableTime = Infinity;
    for (let run = 0; run < 3; run++) {
      constantTime = Math.min(constantTime, time(constants));
      variableTime = Math.min(variableTime, time(variables));
    }
    expect(constantTime).toBeLessThan(20 * variableTime);
    if (process.env.CE_PERF === '1') expect(constantTime).toBeLessThan(2000);
  }, 120_000);
});
