import { ComputeEngine } from '../../../src/compute-engine';

// `.N()` promises a correct result (ARCHITECTURE.md, "What `.N()`
// promises"): a function whose result jumps at a point uses the exact value
// of an exact operand, so `Floor((25! − 1)/24!).N()` is 24 where the float
// of the operand is 25. A user function whose body applies such a function
// received its arguments approximated, on every route (a literal held as a
// value, a one-step definition, `Apply`), and `f((25! − 1)/24!).N()` for
// `f := x ↦ Floor(x)` was 25. The parameter is still bound to the
// approximation, and the activation records the written argument when it
// is pure and ground (`exact-argument-source.ts`, `exactArgumentSources` in
// `function-utils.ts`); the handler of the jump re-reads it exactly only
// when the float is near the jump (`exactRealValueOf`). Nothing is
// evaluated twice, and nothing is evaluated exactly far from a jump.

const Q = ['Divide', ['Subtract', ['Factorial', 25], 1], ['Factorial', 24]];

describe('a user function with a jump body under .N()', () => {
  test('a literal held as a value', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(['Function', ['Floor', 'x'], 'x']));
    expect(ce.box(['f', Q]).N().toString()).toBe('24');
    expect(ce.box(['f', Q]).evaluate().toString()).toBe('24');
    // A float argument stays a float.
    expect(ce.box(['f', 1.7]).N().toString()).toBe('1');
    // Through an exact global.
    ce.assign('y', ce.box(Q).evaluate());
    expect(ce.box(['f', 'y']).N().toString()).toBe('24');
  });

  test('a one-step definition and a declared function', () => {
    const ce = new ComputeEngine();
    ce.parse('k(x) := \\lfloor x \\rfloor').evaluate();
    expect(ce.box(['k', Q]).N().toString()).toBe('24');
    ce.declare('h', {
      type: '(real) -> real',
      value: ce.box(['Function', ['Floor', 'x'], 'x']),
    });
    expect(ce.box(['h', Q]).N().toString()).toBe('24');
  });

  test('a bare function as a value, and a call through another function', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.box('Floor'));
    expect(ce.box(['g', Q]).N().toString()).toBe('24');
    ce.assign('f', ce.box(['Function', ['Floor', 'x'], 'x']));
    ce.assign('f2', ce.box(['Function', ['Add', ['f', 'x'], 1], 'x']));
    expect(ce.box(['f2', Q]).N().toString()).toBe('25');
  });

  test('Apply of a literal and of a name', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(['Function', ['Floor', 'x'], 'x']));
    expect(ce.box(['Apply', 'f', Q]).N().toString()).toBe('24');
    expect(
      ce
        .box(['Apply', ['Function', ['Floor', 'x'], 'x'], Q])
        .N()
        .toString()
    ).toBe('24');
  });

  test('the asynchronous routes', async () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(['Function', ['Floor', 'x'], 'x']));
    ce.parse('k(x) := \\lfloor x \\rfloor').evaluate();
    const n = { numericApproximation: true } as const;
    expect((await ce.box(['f', Q]).evaluateAsync(n)).toString()).toBe('24');
    expect((await ce.box(['k', Q]).evaluateAsync(n)).toString()).toBe('24');
    expect((await ce.box(['Apply', 'f', Q]).evaluateAsync(n)).toString()).toBe(
      '24'
    );
  });

  // The exact value of the sum is a rational with thousands of digits:
  // evaluating it exactly takes about 30 s (measured 2026-10-20 on an M5),
  // while the numeric route takes about 0.1 s locally and up to 4 s on a
  // loaded continuous-integration runner. A limit of 15 s separates the two
  // routes on any of these machines; a limit of 2 s failed on the Node 26
  // runner. The jest timeout is set above the limit, so a regression fails on
  // the assertion and not on the default 5 s jest timeout. The time is checked
  // only in a `CE_PERF=1` run (CODING-STYLEGUIDE.md): in a full suite on the
  // shared machine this test once took 44 s (2026-10-30) and 155 ms when run
  // alone. The value check above does not depend on time.
  test('an argument far from a jump is not evaluated exactly', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(['Function', ['Floor', 'x'], 'x']));
    const sum = ['Sum', ['Divide', 1, 'k'], ['Tuple', 'k', 1, 10000]];
    const start = Date.now();
    const viaFunction = ce.box(['f', sum]).N().toString();
    const elapsed = Date.now() - start;
    expect(viaFunction).toBe(ce.box(['Floor', sum]).N().toString());
    if (process.env.CE_PERF === '1') expect(elapsed).toBeLessThan(15_000);
  }, 20_000);

  test('a body with no jump is unchanged', () => {
    const ce = new ComputeEngine();
    ce.assign('s', ce.box(['Function', ['Sin', 'x'], 'x']));
    expect(ce.box(['s', 2]).N().toString()).toBe(
      ce.box(['Sin', 2]).N().toString()
    );
  });

  test('a Map over a bare jump function auto-compiles with exact inputs served by the interpreter', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    ce.assign('g', ce.box('Floor'));
    const list = ['List', ...Array(70).fill(Q)];
    const values = new Set<string>();
    const mapped = ce.box(['Map', ['Function', ['g', 'x'], 'x'], list]).N();
    for (const x of (mapped as any).each()) values.add(x.toString());
    expect([...values]).toEqual(['24']);
  });
});

// CE-965. The numeric request applies to the value of the function, not to
// its last statement. Only the last statement takes the request, so a jump
// in another statement (an early `Return`, a local that holds the
// parameter) ran exactly on the float of the argument: the floor of the
// float of `(25! − 1)/24!` is 25. Under `.N()`, the parameters of a body
// that applies a jump function are bound to the exact value of a written
// argument that costs little (`exactBoundArguments` in `function-utils.ts`).
describe('a jump in a statement before the last one under .N()', () => {
  test('an early Return', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box([
        'Function',
        ['Block', ['If', ['Greater', 'x', 1], ['Return', ['Floor', 'x']]], 0],
        'x',
      ])
    );
    expect(ce.box(['f', Q]).N().toString()).toBe('24');
    expect(ce.box(['f', Q]).evaluate().toString()).toBe('24');
    expect(
      ce
        .box(['N', ['f', Q]])
        .evaluate()
        .toString()
    ).toBe('24');
    expect(ce.box(['Apply', 'f', Q]).N().toString()).toBe('24');
    // A float argument is bound as it is.
    expect(
      ce
        .box(['f', { num: '25.0' }])
        .N()
        .toString()
    ).toBe('25');
    expect(ce.box(['f', 0.5]).N().toString()).toBe('0');
  });

  test('a local that holds the parameter', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.box([
        'Function',
        ['Block', ['Declare', 'y', "'real'", 'x'], ['Floor', 'y']],
        'x',
      ])
    );
    expect(ce.box(['g', Q]).N().toString()).toBe('24');
  });

  test('a one-step definition', () => {
    const ce = new ComputeEngine();
    ce.declare('k', {
      type: '(real) -> real',
      value: ce.box([
        'Function',
        ['Block', ['If', ['Greater', 'x', 1], ['Return', ['Floor', 'x']]], 0],
        'x',
      ]),
    });
    expect(ce.box(['k', Q]).N().toString()).toBe('24');
  });

  // An exact rational that goes through a loop or a recursion can double
  // in size at each step: such a body keeps the float of the argument.
  // With the exact value bound, each of these took about a minute.
  test('a loop or a recursion keeps the approximated argument', () => {
    const ce = new ComputeEngine();
    const step = ['Multiply', 4, 'z', ['Subtract', 1, 'z']];
    ce.assign(
      'h',
      ce.box([
        'Function',
        [
          'Block',
          ['Declare', 'z', "'real'", 'y'],
          ['Loop', ['Assign', 'z', step], ['Element', 'k', ['Range', 1, 18]]],
          ['Floor', ['Multiply', 10, 'z']],
        ],
        'y',
      ])
    );
    ce.assign(
      'g',
      ce.box([
        'Function',
        [
          'Block',
          [
            'If',
            ['Equal', 'n', 0],
            ['Return', ['Floor', ['Multiply', 10, 'z']]],
          ],
          ['g', step, ['Subtract', 'n', 1]],
        ],
        'z',
        'n',
      ])
    );
    // A function held in a list, applied from the body.
    ce.assign('L', ce.box(['List', 'h']));
    ce.assign(
      'u',
      ce.box([
        'Function',
        [
          'Block',
          ['If', ['Less', 'y', 0], ['Return', 0]],
          ['Apply', ['At', 'L', 1], 'y'],
        ],
        'y',
      ])
    );
    const start = Date.now();
    const loop = ce.box(['h', ['Rational', 1, 3]]).N();
    const recursion = ce.box(['g', ['Rational', 1, 3], 18]).N();
    const throughList = ce.box(['u', ['Rational', 1, 3]]).N();
    const elapsed = Date.now() - start;
    expect(loop.isInteger).toBe(true);
    expect(recursion.isInteger).toBe(true);
    expect(throughList.isInteger).toBe(true);
    if (process.env.CE_PERF === '1') expect(elapsed).toBeLessThan(5_000);
  });

  test('the asynchronous route', async () => {
    const ce = new ComputeEngine();
    ce.assign(
      'f',
      ce.box([
        'Function',
        ['Block', ['If', ['Greater', 'x', 1], ['Return', ['Floor', 'x']]], 0],
        'x',
      ])
    );
    const n = { numericApproximation: true } as const;
    expect((await ce.box(['f', Q]).evaluateAsync(n)).toString()).toBe('24');
  });

  test('a body with no jump keeps the approximated argument', () => {
    const ce = new ComputeEngine();
    ce.assign(
      's',
      ce.box([
        'Function',
        ['Block', ['Declare', 'y', "'real'", 'x'], ['Sin', 'y']],
        'x',
      ])
    );
    expect(
      ce
        .box(['s', ['Rational', 1, 3]])
        .N()
        .toString()
    ).toBe(
      ce
        .box(['Sin', ['Rational', 1, 3]])
        .N()
        .toString()
    );
  });
});

// CE-1438. A body that can iterate (a recursion, a loop) keeps the float of
// its argument, and a statement before the last one, or every statement of
// a recursive body, runs exactly. A jump there whose operand is the
// parameter re-reads the written argument near the jump, as under the
// numeric request (`readsApproximatedParameter` in
// `boxed-expression/constraint-subject.ts`), and keeps the result form of
// an exact evaluation.
describe('a jump in a body that iterates under .N()', () => {
  // `name(x) = If(x < 30, Return(early)); name(x − 1)`
  const recursive = (name: string, early: unknown) => [
    'Function',
    [
      'Block',
      ['If', ['Less', 'x', 30], ['Return', early]],
      [name, ['Subtract', 'x', 1]],
    ],
    'x',
  ];

  test('an early Return of a rounding function in a recursive body', () => {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'r', recursive('r', ['Floor', 'x'])]).evaluate();
    expect(ce.box(['r', Q]).N().toString()).toBe('24');
    expect(ce.box(['r', Q]).evaluate().toString()).toBe('24');
    ce.box(['Assign', 't', recursive('t', ['Truncate', 'x'])]).evaluate();
    expect(ce.box(['t', Q]).N().toString()).toBe('24');
    ce.box(['Assign', 's', recursive('s', ['Floor', 'x', 1])]).evaluate();
    expect(ce.box(['s', Q]).N().toString()).toBe('24');
    // A float argument is read as it is.
    expect(
      ce
        .box(['r', { num: '25.0' }])
        .N()
        .toString()
    ).toBe('25');
  });

  test('a call with a float of the same value, before and after', () => {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'r', recursive('r', ['Floor', 'x'])]).evaluate();
    const float = { num: '25.0' };
    expect(ce.box(['r', float]).N().toString()).toBe('25');
    expect(ce.box(['r', Q]).N().toString()).toBe('24');
    expect(ce.box(['r', float]).N().toString()).toBe('25');
    expect(ce.box(['r', float]).evaluate().toString()).toBe('25');
  });

  test('a jump in a nested activation', () => {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'r', recursive('r', ['Floor', 'x'])]).evaluate();
    // `32 − 1/31!` returns at depth 3, from `30 − 1/31!`.
    const d = ['Divide', ['Subtract', ['Factorial', 32], 1], ['Factorial', 31]];
    expect(ce.box(['r', d]).N().toString()).toBe('29');
    // The condition `x < 30` of the `If` re-reads the argument too: at
    // `30 − 1/31!`, whose float is 30, the call returns at depth 1.
    const e = [
      'Divide',
      ['Subtract', ['Multiply', 30, ['Factorial', 31]], 1],
      ['Factorial', 31],
    ];
    expect(ce.box(['r', e]).N().toString()).toBe('29');
    ce.box(['Assign', 'c', recursive('c', 'x')]).evaluate();
    // The value is the float of the argument, not of `29 − 1/31!`.
    expect(ce.box(['c', e]).N().toString()).toBe('30');
  });

  // The recorded argument stands for the parameter only while the parameter
  // holds the value it was bound to (`exact-argument-source.ts`).
  test('a parameter that the body assigns', () => {
    const ce = new ComputeEngine();
    const lower = ['Assign', 'x', ['Subtract', 'x', 10]];
    ce.assign('q', ce.box(['Function', ['Block', lower, ['Floor', 'x']], 'x']));
    expect(ce.box(['q', Q]).N().toString()).toBe('14');
    ce.assign(
      'p',
      ce.box([
        'Function',
        [
          'Block',
          lower,
          ['If', ['Less', 'x', 30], ['Return', ['Floor', 'x']]],
          ['p', 'x'],
        ],
        'x',
      ])
    );
    // The assignment records `Q − 10` for the new value of `x` (CE-2385):
    // its float is 15, and the argument the caller wrote gives 24.
    expect(ce.box(['p', Q]).N().toString()).toBe('14');
    expect(ce.box(['p', Q]).evaluate().toString()).toBe('14');
  });

  // CE-2385. A value computed from a recorded argument records its own
  // exact source (`exactSourceOfComputed` in `function-utils.ts`).
  describe('a value computed from the parameter', () => {
    const half = ['Divide', Q, 2];

    test('the argument of a recursive call', () => {
      const ce = new ComputeEngine();
      ce.box([
        'Assign',
        'r',
        recursive('r', ['Floor', ['Multiply', 2, 'x']]),
      ]).evaluate();
      // `Q/2 + 18` returns at depth 2, from `Q/2 + 17`: twice it is
      // `Q + 34`, whose float is 59.
      const arg = ['Add', half, 18];
      expect(ce.box(['r', arg]).N().toString()).toBe('58');
      expect(ce.box(['r', arg]).evaluate().toString()).toBe('58');
      // A float argument of the same value is read as it is, also in the
      // same evaluation as a call whose `29.5` stands for `Q/2 + 17`.
      expect(
        ce
          .box(['Add', ['r', arg], ['r', { num: '30.5' }]])
          .N()
          .toString()
      ).toBe('117');
      expect(
        ce
          .box(['r', { num: '30.5' }])
          .N()
          .toString()
      ).toBe('59');
    });

    test('a local that holds the parameter', () => {
      const ce = new ComputeEngine();
      ce.assign(
        'g',
        ce.box([
          'Function',
          [
            'Block',
            ['Declare', 'y', "'real'", 'x'],
            ['If', ['Less', 'x', 30], ['Return', ['Floor', 'y']]],
            ['g', ['Subtract', 'x', 1]],
          ],
          'x',
        ])
      );
      expect(ce.box(['g', Q]).N().toString()).toBe('24');
      ce.assign(
        'h',
        ce.box([
          'Function',
          [
            'Block',
            ['Declare', 'y', "'real'", 0],
            ['Assign', 'y', ['Multiply', 2, 'x']],
            ['If', ['Less', 'x', 30], ['Return', ['Floor', 'y']]],
            ['h', ['Subtract', 'x', 1]],
          ],
          'x',
        ])
      );
      expect(ce.box(['h', half]).N().toString()).toBe('24');
    });

    // A source that reads a variable is read again inside the callee, where
    // the name can be a parameter of the callee: the source holds the
    // values of the variables, not their names.
    test('an argument that reads a parameter of the same name as the callee', () => {
      const ce = new ComputeEngine();
      ce.assign(
        'h',
        ce.box([
          'Function',
          ['Block', ['If', ['Greater', 'x', 1], ['Return', ['Floor', 'x']]], 0],
          'x',
        ])
      );
      ce.assign('k', ce.box(['Function', ['h', ['Add', 'x', 1]], 'x']));
      // `Q + 1` is 25 − 1/24!; read in `h`, `x + 1` was `Q + 2`, 26.
      expect(ce.box(['k', Q]).N().toString()).toBe('25');
      expect(ce.box(['k', Q]).evaluate().toString()).toBe('25');
    });

    // An argument that reads only global variables is recorded as it is,
    // also when its exact value is large or it applies a `Sum`.
    test('an argument that reads a global variable', () => {
      const ce = new ComputeEngine();
      ce.declare('n', 'integer');
      ce.assign('n', 100);
      ce.assign('f', ce.box(['Function', ['Floor', 'x'], 'x']));
      // `1 − 2⁻¹⁰⁰`, whose float is 1.
      const s = ['Sum', ['Power', 2, ['Negate', 'k']], ['Tuple', 'k', 1, 'n']];
      expect(ce.box(['f', s]).N().toString()).toBe('0');
      expect(ce.box(['Apply', 'f', s]).N().toString()).toBe('0');
      ce.assign('n', 500);
      const t = ['Subtract', 'n', ['Divide', 1, ['Factorial', 'n']]];
      expect(ce.box(['f', t]).N().toString()).toBe('499');
      expect(ce.box(['Apply', 'f', t]).N().toString()).toBe('499');
    });

    // The application memo keys on the recorded sources too: a tree
    // recursion over an argument with a source reads its repeated calls
    // from the memo. With no memo, `k = 24` took 11 s.
    test('a tree recursion over an argument with a source', () => {
      const ce = new ComputeEngine();
      ce.assign(
        'g',
        ce.box([
          'Function',
          [
            'If',
            ['Less', 'x', 1],
            ['Floor', ['Multiply', 10, 'x']],
            ['Add', ['g', ['Subtract', 'x', 1]], ['g', ['Subtract', 'x', 2]]],
          ],
          'x',
        ])
      );
      const arg = ['Add', 24, ['Rational', 1, 3]];
      const start = Date.now();
      const v = ce.box(['g', arg]).N().toString();
      const elapsed = Date.now() - start;
      expect(v).toBe(ce.box(['g', arg]).evaluate().toString());
      if (process.env.CE_PERF === '1') expect(elapsed).toBeLessThan(2_000);
    });

    // An exact rational that goes through a recursion can double in size at
    // each step: a source of more than 32 nodes is not recorded, and the
    // jump reads the float.
    test('a long chain of a step that reads the parameter twice', () => {
      const ce = new ComputeEngine();
      ce.assign(
        'g',
        ce.box([
          'Function',
          [
            'Block',
            [
              'If',
              ['Equal', 'n', 0],
              ['Return', ['Floor', ['Multiply', 10, 'z']]],
            ],
            [
              'g',
              ['Multiply', 4, 'z', ['Subtract', 1, 'z']],
              ['Subtract', 'n', 1],
            ],
          ],
          'z',
          'n',
        ])
      );
      const start = Date.now();
      const v = ce.box(['g', ['Rational', 1, 3], 40]).N();
      expect(v.isInteger).toBe(true);
      if (process.env.CE_PERF === '1')
        expect(Date.now() - start).toBeLessThan(5_000);
    });
  });

  test('Mod and Fract', () => {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'm', recursive('m', ['Mod', 'x', 1])]).evaluate();
    ce.box(['Assign', 'p', recursive('p', ['Fract', 'x'])]).evaluate();
    // The exact value is `1 − 1/24!`; the float of the argument gave 0.
    expect(ce.box(['m', Q]).N().toString()).toBe('1');
    expect(ce.box(['p', Q]).N().toString()).toBe('1');
  });

  test('a comparison and a chain', () => {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'c', recursive('c', ['Less', 'x', 25])]).evaluate();
    ce.box(['Assign', 'h', recursive('h', ['Less', 24, 'x', 25])]).evaluate();
    expect(ce.box(['c', Q]).N().toString()).toBe('"True"');
    expect(ce.box(['h', Q]).N().toString()).toBe('"True"');
  });

  test('a body with a loop', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.box([
        'Function',
        [
          'Block',
          ['Declare', 's', "'integer'", 0],
          [
            'Loop',
            ['Assign', 's', ['Add', 's', 1]],
            ['Element', 'k', ['Range', 1, 3]],
          ],
          ['If', ['Less', 'x', 30], ['Return', ['Floor', 'x']]],
          's',
        ],
        'x',
      ])
    );
    expect(ce.box(['g', Q]).N().toString()).toBe('24');
  });

  test('a local integer set from a jump in a recursive body', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'n',
      ce.box([
        'Function',
        [
          'Block',
          ['Declare', 'k', "'integer'", ['Floor', 'x']],
          ['If', ['Less', 'x', 0], ['Return', 0]],
          ['n', ['Subtract', 'x', 100]],
          'k',
        ],
        'x',
      ])
    );
    const v = ce.box(['n', Q]).N();
    expect(v.toString()).toBe('24');
  });

  // CE-2150. An operand computed from the parameter is evaluated again
  // near the jump with the recorded argument in place of the parameter
  // (`withRecordedArguments` in `boxed-expression/constraint-subject.ts`).
  describe('an operand computed from the parameter', () => {
    // `(25! − 1)/(2·24!)`: twice it is `Q`, whose float is 25.
    const half = ['Divide', Q, 2];
    const twice = ['Multiply', 2, 'x'];

    test('a rounding function, Mod and a comparison', () => {
      const ce = new ComputeEngine();
      ce.box(['Assign', 'r', recursive('r', ['Floor', twice])]).evaluate();
      ce.box(['Assign', 'm', recursive('m', ['Mod', twice, 1])]).evaluate();
      ce.box(['Assign', 'c', recursive('c', ['Less', twice, 25])]).evaluate();
      ce.box(['Assign', 'f', recursive('f', ['Fract', twice])]).evaluate();
      expect(ce.box(['r', half]).N().toString()).toBe('24');
      expect(ce.box(['r', half]).evaluate().toString()).toBe('24');
      expect(ce.box(['m', half]).N().toString()).toBe('1');
      expect(ce.box(['c', half]).N().toString()).toBe('"True"');
      expect(ce.box(['f', half]).N().toString()).toBe('1');
      // A float argument is read as it is.
      expect(
        ce
          .box(['r', { num: '12.5' }])
          .N()
          .toString()
      ).toBe('25');
    });

    test('an operand that also reads a local and a global', () => {
      const ce = new ComputeEngine();
      ce.declare('k', 'integer');
      ce.assign('k', 1);
      ce.assign(
        'g',
        ce.box([
          'Function',
          [
            'Block',
            ['Declare', 'j', "'integer'", 2],
            [
              'If',
              ['Less', 'x', 30],
              ['Return', ['Floor', ['Add', ['Multiply', 'j', 'x'], 'k']]],
            ],
            ['g', ['Subtract', 'x', 1]],
          ],
          'x',
        ])
      );
      expect(ce.box(['g', half]).N().toString()).toBe('25');
    });

    test('a parameter named as a property of Object.prototype', () => {
      const ce = new ComputeEngine();
      const p = 'constructor';
      ce.box([
        'Assign',
        'r',
        [
          'Function',
          [
            'Block',
            ['If', ['Less', p, 30], ['Return', ['Floor', ['Multiply', 2, p]]]],
            ['r', ['Subtract', p, 1]],
          ],
          p,
        ],
      ]).evaluate();
      expect(ce.box(['r', half]).N().toString()).toBe('24');
    });
  });

  test('the asynchronous route', async () => {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'r', recursive('r', ['Floor', 'x'])]).evaluate();
    ce.box(['Assign', 'c', recursive('c', ['Less', 'x', 25])]).evaluate();
    ce.box([
      'Assign',
      'q',
      recursive('q', ['Floor', ['Multiply', 2, 'x']]),
    ]).evaluate();
    expect(
      (
        await ce
          .box(['q', ['Divide', Q, 2]])
          .evaluateAsync({ numericApproximation: true })
      ).toString()
    ).toBe('24');
    const n = { numericApproximation: true } as const;
    expect((await ce.box(['r', Q]).evaluateAsync(n)).toString()).toBe('24');
    expect((await ce.box(['c', Q]).evaluateAsync(n)).toString()).toBe('"True"');
  });
});

// CE-1439. The caller records the written arguments after it evaluated all
// of them, and a recorded argument is evaluated again later. An argument
// that is not pure can assign a variable that another argument reads, so
// then only an argument whose symbols are constants is recorded
// (`exactArgumentSources` in `function-utils.ts`). The other arguments read
// their approximation, as an operand that is not pure does under `.N()`
// (ARCHITECTURE.md, "What `.N()` promises"): `Floor(3·(x/3))` with the float
// of `1/3` at the working precision is 0. With `x/3` read again after the
// second argument assigned 5 to `x`, the value was 5.
describe('an argument that assigns a variable that another argument reads', () => {
  const assigns = ['Block', ['Assign', 'x', 5], 1];
  const floor3 = ['Floor', ['Multiply', 3, 'y']];
  const third = ['Divide', 'x', 3];

  const engine = (): ComputeEngine => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(['Function', floor3, 'y', 'w']));
    ce.declare('k', {
      type: '(real, real) -> integer',
      value: ce.box(['Function', floor3, 'y', 'w']),
    });
    // A straight-line body with a jump binds the exact value of a cheap
    // argument (`exactBoundArguments`).
    ce.assign(
      'r',
      ce.box([
        'Function',
        ['Block', ['If', ['Greater', 'y', 0], ['Return', floor3]], 7],
        'y',
        'w',
      ])
    );
    ce.declare('x', 'integer');
    ce.assign('x', 1);
    return ce;
  };

  test.each([
    ['a literal held as a value', ['g', third, assigns]],
    ['a declared function', ['k', third, assigns]],
    ['Apply', ['Apply', 'g', third, assigns]],
    ['a body with an early Return', ['r', third, assigns]],
  ])('%s', (_, call) => {
    const ce = engine();
    expect(
      ce
        .box(call as any)
        .N()
        .toString()
    ).toBe('0');
    // The exact evaluation reads `x` before the assignment.
    ce.assign('x', 1);
    expect(
      ce
        .box(call as any)
        .evaluate()
        .toString()
    ).toBe('1');
  });

  // A symbol argument records the value of the symbol, read after every
  // argument was evaluated: 5 where the argument was 1/3.
  test.each([['g'], ['r']])('a symbol argument of %s', (f) => {
    const ce = engine();
    ce.declare('a', 'real');
    ce.assign('a', ce.box(['Rational', 1, 3]));
    const call = [f, 'a', ['Block', ['Assign', 'a', 5], 1]];
    expect(
      ce
        .box(call as any)
        .N()
        .toString()
    ).toBe('0');
  });

  // With every argument pure, an argument that reads a variable is still
  // recorded: no argument can have changed the variable. The body with an
  // early Return gave 0, the floor of the float.
  test('pure arguments that read a variable', () => {
    const ce = engine();
    expect(ce.box(['g', third, 1]).N().toString()).toBe('1');
    expect(ce.box(['k', third, 1]).N().toString()).toBe('1');
    expect(ce.box(['r', third, 1]).N().toString()).toBe('1');
  });
});
