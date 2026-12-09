import { ComputeEngine } from '../../src/compute-engine';
import {
  executeEpsil,
  executeEpsilAsync,
  epsilDiagnosticMessage,
} from '../../src/epsil';
import type { ExecuteEpsilResult } from '../../src/epsil';

// The fields of the result of `executeEpsil()` that describe the run
// statement by statement (`values`, `functions`, `statements`), the options
// of the run (`mode`, `iterationBudget`, `parallel`, `timeLimitMs`) and the
// diagnostic `depends-on-failed`: work items W1, W3 and W4 of
// `docs/plans/2026-12-01-ce1255-3-program-runner.md`, in the `interpret`
// mode.

/** The values of a result, as a host reads them. */
const valuesOf = (r: ExecuteEpsilResult) =>
  r.values.map((v) => ({
    name: v.name,
    type: v.type.toString(),
    constant: v.constant,
    declaredType: v.declaredType,
    route: v.route,
    expression: v.expression.toString(),
    js: v.js,
  }));

describe('EXECUTE EPSIL RESULTS — values', () => {
  test('each name that the program declares or assigns, in order', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      [
        'let a = 1',
        'const t = 1/3',
        'const b: integer = 2',
        'let (p, q) = (3, 4)',
        'a += 1',
        'let xs: list<real> = [1, 2]',
        'xs[1] = 9',
        'let v: real',
        'function f(x) { x + 1 }',
        'let s = 0',
        'for i in 1..3 { s += i }',
        'let h = (u) => u^2',
        'f(a)',
      ].join('\n')
    );
    expect(r.diagnostics).toEqual([]);
    expect(valuesOf(r)).toEqual([
      {
        name: 'a',
        type: 'number',
        constant: false,
        declaredType: undefined,
        route: 'interpreted',
        expression: '2',
        js: undefined,
      },
      {
        name: 't',
        type: 'rational<0.33..0.34>',
        constant: true,
        declaredType: undefined,
        route: 'interpreted',
        expression: '1/3',
        js: undefined,
      },
      {
        name: 'b',
        type: 'integer',
        constant: true,
        declaredType: 'integer',
        route: 'interpreted',
        expression: '2',
        js: undefined,
      },
      {
        name: 'p',
        type: 'number',
        constant: false,
        declaredType: undefined,
        route: 'interpreted',
        expression: '3',
        js: undefined,
      },
      {
        name: 'q',
        type: 'number',
        constant: false,
        declaredType: undefined,
        route: 'interpreted',
        expression: '4',
        js: undefined,
      },
      {
        name: 'xs',
        type: 'list<real>',
        constant: false,
        declaredType: 'list<real>',
        route: 'interpreted',
        expression: '[9,2]',
        js: undefined,
      },
      {
        name: 'v',
        type: 'real',
        constant: false,
        declaredType: 'real',
        route: 'interpreted',
        expression: 'v',
        js: undefined,
      },
      {
        name: 's',
        type: 'number',
        constant: false,
        declaredType: undefined,
        route: 'interpreted',
        expression: '6',
        js: undefined,
      },
      {
        name: 'h',
        type: 'function',
        constant: false,
        declaredType: undefined,
        route: 'interpreted',
        expression: '(u) => u^2',
        js: undefined,
      },
    ]);
  });

  test('a name read from the scope around the program is not listed', () => {
    // A notebook: the second cell reads `x` and `y` of the first, and
    // assigns `x`.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 1\nlet y = 2');
    const r = executeEpsil(ce, 'x = x + y\nlet z = x * 10\nz');
    expect(r.diagnostics).toEqual([]);
    expect(r.values.map((v) => [v.name, v.expression.toString()])).toEqual([
      ['x', '3'],
      ['z', '30'],
    ]);
  });

  test('a program that does not run has no values and no statements', () => {
    const r = executeEpsil(new ComputeEngine(), 'let = 3');
    expect(r.diagnostics.length).toBeGreaterThan(0);
    expect(r.values).toEqual([]);
    expect(r.functions).toEqual([]);
    expect(r.statements).toEqual([]);
  });
});

describe('EXECUTE EPSIL RESULTS — the scope after the run', () => {
  test('each top-level name is bound in the scope the program ran in', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'let a = 2\nconst c = 1/3\nfunction f(x) { x + a }\nlet b = f(1)\nb'
    );
    expect(ce.box('a').evaluate().toString()).toBe('2');
    expect(ce.box('c').evaluate().toString()).toBe('1/3');
    expect(ce.box('b').evaluate().toString()).toBe('3');
    expect(ce.box(['f', 5]).evaluate().toString()).toBe('7');
  });

  test('the asynchronous run binds them too', async () => {
    const ce = new ComputeEngine();
    await executeEpsilAsync(ce, 'let a = 2\nlet b = a^2');
    expect(ce.box('b').evaluate().toString()).toBe('4');
  });
});

describe('EXECUTE EPSIL RESULTS — functions', () => {
  test('the clauses of each function, as canonical MathJSON', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      [
        'function f(x) { x + 1 }',
        'let y = 2',
        'function f(x, y) { x + y }',
        'hold function g(x: real, k = 2) -> real { x * k }',
        'f(y)',
      ].join('\n')
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.functions).toEqual([
      {
        name: 'f',
        clauses: [
          [
            'DefineFunction',
            'f',
            ['Function', ['Block', ['Add', 'x', 1]], 'x'],
          ],
          [
            'DefineFunction',
            'f',
            ['Function', ['Block', ['Add', 'x', 'y']], 'x', 'y'],
          ],
        ],
      },
      {
        name: 'g',
        clauses: [
          [
            'DefineFunction',
            'g',
            [
              'Function',
              ['Block', ['Typed', ['Multiply', 'k', 'x'], "'real'"]],
              ['Typed', 'x', "'real'"],
              ['Optional', 'k', 2],
            ],
            { dict: { hold: true } },
          ],
        ],
      },
    ]);
  });

  test('the clauses define the functions again on another engine', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'function f(x) { x + 1 }\nfunction f(x, y) { x * y }'
    );
    const other = new ComputeEngine();
    for (const { clauses } of r.functions)
      for (const clause of clauses) other.box(clause).evaluate();
    expect(other.box(['f', 4]).evaluate().toString()).toBe('5');
    expect(other.box(['f', 4, 3]).evaluate().toString()).toBe('12');
  });

  // CE-2298: a decimal with an integer value (`0.0`) in a `let` of the body
  // kept its decimal form in the clause, so the function defined again
  // computes with decimals, as the program's own function does.
  test('a decimal with an integer value stays a decimal in the clauses', () => {
    const source = [
      'function w(L: list<real>) {',
      '  let s = 0.0',
      '  for x in L { s = s + x }',
      '  s',
      '}',
    ].join('\n');
    for (const mode of ['interpret', 'compile'] as const) {
      const r = executeEpsil(new ComputeEngine(), source, { mode });
      expect(JSON.stringify(r.functions[0].clauses[0])).toContain(
        '["Declare","s",{"dict":{"value":{"num":"0.0"}}}]'
      );
      const other = new ComputeEngine();
      for (const clause of r.functions[0].clauses) other.box(clause).evaluate();
      const value = other.parse('w([1, 2, 3]) / 7').evaluate();
      expect(value.isExact).toBe(false);
      expect(value.re).toBeCloseTo(6 / 7, 12);
    }
  });
});

describe('EXECUTE EPSIL RESULTS — statements', () => {
  test('one report for each statement, in source order', () => {
    const source = [
      'let a = f(2)',
      'function f(x) { x^2 }',
      'type P = record{x: real}',
      'let s = 0',
      'for i in 1..3 { s += i }',
      'a + s',
    ].join('\n');
    const r = executeEpsil(new ComputeEngine(), source);
    expect(r.diagnostics).toEqual([]);
    expect(String(r.value)).toBe('10');
    expect(
      r.statements.map((s) => [
        source.slice(s.range[0], s.range[1]),
        s.route,
        s.names,
      ])
    ).toEqual([
      ['let a = f(2)', 'interpreted', ['a']],
      ['function f(x) { x^2 }', 'declaration', ['f']],
      ['type P = record{x: real}', 'declaration', ['P']],
      ['let s = 0', 'interpreted', ['s']],
      ['for i in 1..3 { s += i }', 'interpreted', ['s']],
      ['a + s', 'interpreted', []],
    ]);
    for (const s of r.statements) {
      expect(s.time.run).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(s.time.run)).toBe(true);
    }
  });

  test('an assignment in a function body is not a name of the statement', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let n = 0\nfunction bump() scope { n = n + 1 }\nbump()\nn'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.statements.map((s) => s.names)).toEqual([['n'], ['bump'], [], []]);
    expect(String(r.value)).toBe('1');
  });

  test('the asynchronous run gives the same reports', async () => {
    const source = 'function f(x) { x + 1 }\nlet a = f(1)\nlet b = a * 2\nb';
    const sync = executeEpsil(new ComputeEngine(), source);
    const async = await executeEpsilAsync(new ComputeEngine(), source);
    const shape = (r: ExecuteEpsilResult) => ({
      statements: r.statements.map((s) => [s.range, s.route, s.names]),
      values: valuesOf(r),
      functions: r.functions,
    });
    expect(shape(async)).toEqual(shape(sync));
  });
});

describe('EXECUTE EPSIL RESULTS — depends-on-failed', () => {
  const source = [
    'function g(x: integer) { x }',
    'let a = g("s")',
    'let b = a + 1',
    'function k() { a * 2 }',
    'let c = k()',
    'let d = 5',
    'd',
  ].join('\n');

  test('a statement that reads a failed name gives one diagnostic', () => {
    const r = executeEpsil(new ComputeEngine(), source);
    expect(String(r.value)).toBe('5');
    const codes = r.diagnostics.map((d) => [
      d.message[0],
      source.slice(d.range[0], d.range[1]),
    ]);
    // The failure of `let a = g("s")` is reported at that statement by the
    // static pass, and the run does not report it a second time; the
    // statements that read `a` give `depends-on-failed`, the second one
    // through `k`.
    expect(codes).toEqual([
      ['static-type-error', '"s"'],
      ['depends-on-failed', 'a'],
      ['depends-on-failed', 'k'],
    ]);
    const [, direct, through] = r.diagnostics;
    expect(direct.message.slice(0, 3)).toEqual(['depends-on-failed', 'a', '']);
    expect(through.message.slice(0, 3)).toEqual([
      'depends-on-failed',
      'a',
      'k',
    ]);
    expect(direct.notes).toEqual([
      {
        message: '`a` is set here, by a statement that failed',
        range: [29, 43],
      },
    ]);
    expect(source.slice(29, 43)).toBe('let a = g("s")');
    // The text names the name that is read and the function it is read
    // through.
    expect(epsilDiagnosticMessage(through)).toContain('`a` through `k`');
  });

  test('the dependency is transitive, and names the statement read', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let a = "x" + 1\nlet b = a + 1\nlet c = b * 2\n0'
    );
    // The static pass reports the failure of `let a`, and the run does not
    // report it a second time.
    expect(r.diagnostics.map((d) => d.message.slice(0, 2))).toEqual([
      ['static-type-error', expect.any(String)],
      ['depends-on-failed', 'a'],
      ['depends-on-failed', 'b'],
    ]);
  });

  test('the asynchronous run gives the same diagnostics', async () => {
    const sync = executeEpsil(new ComputeEngine(), source);
    const async = await executeEpsilAsync(new ComputeEngine(), source);
    expect(async.diagnostics).toEqual(sync.diagnostics);
  });

  test('a statement with an error of its own keeps its diagnostic', () => {
    // `b` reads the failed `a`, and has an error that `a` did not make: the
    // static pass reports the error of `ln("t")`, and `b` gives no
    // `depends-on-failed`. The run does not report either error a second
    // time.
    const source =
      'function g(x: integer) { x }\nlet a = g("s")\nlet b = a + ln("t")\n0';
    const r = executeEpsil(new ComputeEngine(), source);
    expect(
      r.diagnostics.map((d) => [
        d.message[0],
        source.slice(d.range[0], d.range[1]),
      ])
    ).toEqual([
      ['static-type-error', '"s"'],
      ['static-type-error', '"t"'],
    ]);
  });

  test('a statement that reads the name with no error gives none', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let a = [1, "x" + 1]\nlet n = a[1]\nn'
    );
    expect(String(r.value)).toBe('1');
    expect(r.diagnostics.map((d) => d.message[0])).not.toContain(
      'depends-on-failed'
    );
  });
});

describe('EXECUTE EPSIL RESULTS — options', () => {
  test('an unknown mode throws', async () => {
    const ce = new ComputeEngine();
    const fast = { mode: 'fast' } as unknown as { mode: 'interpret' };
    expect(() => executeEpsil(ce, '1', fast)).toThrow(/unknown mode/);
    await expect(executeEpsilAsync(ce, '1', fast)).rejects.toThrow(
      /unknown mode/
    );
    expect(String(executeEpsil(ce, '1 + 1', { mode: 'interpret' }).value)).toBe(
      '2'
    );
  });

  test('iterationBudget is checked, and excludes parallel', async () => {
    const ce = new ComputeEngine();
    expect(() => executeEpsil(ce, '1', { iterationBudget: 0 })).toThrow(
      /iterationBudget/
    );
    expect(() => executeEpsil(ce, '1', { iterationBudget: NaN })).toThrow(
      /iterationBudget/
    );
    await expect(
      executeEpsilAsync(ce, '1', { iterationBudget: 100, parallel: true })
    ).rejects.toThrow(/cannot be used together/);
    // The interpret mode compiles no statement: the budget does not apply.
    const r = executeEpsil(ce, 'let s = 0\nfor i in 1..1000 { s += i }\ns', {
      iterationBudget: 10,
    });
    expect(String(r.value)).toBe('500500');
    const p = await executeEpsilAsync(ce, '2 + 3', { parallel: true });
    expect(String(p.value)).toBe('5');
  });

  test('timeLimitMs bounds the whole run', async () => {
    const ce = new ComputeEngine();
    expect(() => executeEpsil(ce, '1', { timeLimitMs: -1 })).toThrow(
      /timeLimitMs/
    );
    const source = 'let n = 0\nwhile true { n += 1 }\nlet after = 1\nafter';
    for (const r of [
      executeEpsil(ce, source, { timeLimitMs: 50 }),
      await executeEpsilAsync(new ComputeEngine(), source, {
        timeLimitMs: 50,
      }),
    ]) {
      expect(r.value.operator).toBe('Error');
      expect(r.value.op2.toString()).toBe('"timeout"');
      // The loop is the last statement that ran.
      expect(r.statements.map((s) => s.names)).toEqual([['n'], ['n']]);
      expect(r.values.map((v) => v.name)).toEqual(['n']);
    }
    // No limit is left on the engine after the run.
    expect(String(executeEpsil(ce, '1 + 1').value)).toBe('2');
  });

  // CE-2490: a program that allocates without bound ends with an error value
  // before it exhausts the memory of the host.
  test('allocationLimit bounds the elements that the run makes', async () => {
    const ce = new ComputeEngine();
    for (const bad of [-1, NaN, 1.5])
      expect(() => executeEpsil(ce, '1', { allocationLimit: bad })).toThrow(
        /allocationLimit/
      );
    // Each pass makes a sorted list twice as long as the last one.
    const doubling =
      'let xs = [1, 2, 3, 4]\nfor i in 1..30 { xs = sort(join(xs, xs)) }\nlet after = 1\nafter';
    for (const r of [
      executeEpsil(ce, doubling, { allocationLimit: 100_000 }),
      await executeEpsilAsync(new ComputeEngine(), doubling, {
        allocationLimit: 100_000,
      }),
    ]) {
      expect(r.value.operator).toBe('Error');
      expect(r.value.op2.toString()).toBe('"allocation-limit"');
      // The loop is the last statement that ran.
      expect(r.statements.map((s) => s.names)).toEqual([['xs'], ['xs']]);
    }
    // A string that doubles is counted by its code units.
    const strings = 'let s = "abcd"\nfor i in 1..30 { s = join(s, s) }\ns';
    const r = executeEpsil(ce, strings, { allocationLimit: 100_000 });
    expect(r.value.op2.toString()).toBe('"allocation-limit"');
    // The count is the total of what the run makes: each `append` makes a
    // new list, so 1,000 passes make about 500,000 elements.
    const appends =
      'let xs = []\nfor i in 1..1000 { xs = append(xs, i) }\nlength(xs)';
    expect(
      executeEpsil(ce, appends, {
        allocationLimit: 100_000,
      }).value.op2.toString()
    ).toBe('"allocation-limit"');
    expect(
      String(executeEpsil(ce, appends, { allocationLimit: 10_000_000 }).value)
    ).toBe('1000');
    // `Infinity` sets no limit, and no limit is left on the engine after the
    // run.
    expect(
      String(executeEpsil(ce, appends, { allocationLimit: Infinity }).value)
    ).toBe('1000');
    expect(String(executeEpsil(ce, appends).value)).toBe('1000');
  });

  test('allocationLimit counts the elements of a lazy join', async () => {
    // Past `maxCollectionSize`, a join keeps its operands in a lazy view,
    // and the views share them: 22 passes stand for 4,194,304 elements with
    // a few hundred nodes. The view counts as a copy of its elements.
    for (const body of ['xs = join(xs, xs)', 'xs = [...xs, ...xs]']) {
      const doubling = `let xs = [1]\nfor i in 1..22 { ${body} }\nlength(xs)`;
      for (const r of [
        executeEpsil(new ComputeEngine(), doubling, {
          allocationLimit: 1_000_000,
        }),
        await executeEpsilAsync(new ComputeEngine(), doubling, {
          allocationLimit: 1_000_000,
        }),
      ])
        expect(r.value.op2.toString()).toBe('"allocation-limit"');
      // 15 passes make about 2¹⁶ = 65,536 elements.
      const short = doubling.replace('1..22', '1..15');
      expect(
        executeEpsil(new ComputeEngine(), short, {
          allocationLimit: 60_000,
        }).value.op2.toString()
      ).toBe('"allocation-limit"');
      expect(
        String(
          executeEpsil(new ComputeEngine(), short, { allocationLimit: 70_000 })
            .value
        )
      ).toBe('32768');
    }
    // A join that a reduction reads one element at a time makes no list:
    // the 16,000 elements of `join(xs, xs)` do not count. The 8,000
    // elements of `xs` count twice: `listFrom` gathers them, then makes the
    // list.
    const reduced = 'let xs = listFrom(1..8000)\nsum(join(xs, xs))';
    expect(
      String(
        executeEpsil(new ComputeEngine(), reduced, { allocationLimit: 17_000 })
          .value
      )
    ).toBe('64008000');
    // An infinite operand adds nothing to the count.
    expect(
      String(
        executeEpsil(
          new ComputeEngine(),
          'let ys = join(1..oo, [1])\ntake(ys, 3)',
          { allocationLimit: 1_000 }
        ).value
      )
    ).toBe('[1,2,3]');
  });

  test('allocationLimit requires the interpret mode', () => {
    const ce = new ComputeEngine();
    for (const mode of ['compile', 'compile-only'] as const)
      expect(() =>
        executeEpsil(ce, '1', { allocationLimit: 1_000, mode })
      ).toThrow(/`allocationLimit` requires the "interpret" mode/);
    expect(
      String(
        executeEpsil(ce, '1 + 1', {
          allocationLimit: Infinity,
          mode: 'compile',
        }).value
      )
    ).toBe('2');
  });

  test('allocationLimit stops a listing and a last statement', async () => {
    const ce = new ComputeEngine();
    // The walk of `listFrom` gathers the elements before it makes the list:
    // the walk is checked as it grows, so it stops long before 50,000,000.
    const listing = 'let xs = listFrom(repeat(0, 50000000))\nlength(xs)';
    expect(
      executeEpsil(ce, listing, {
        allocationLimit: 100_000,
      }).value.op2.toString()
    ).toBe('"allocation-limit"');
    // `stringRepeat` checks the length of the string before it makes it.
    const repeat = 'let n = 200000\nstringRepeat("x", n)';
    expect(
      executeEpsil(ce, repeat, {
        allocationLimit: 100_000,
      }).value.op2.toString()
    ).toBe('"allocation-limit"');
    // The string of `join` is made by the last act of the last statement: no
    // later check would see it, so the run checks after each statement, on
    // both routes. On the asynchronous route, the statement runs after an
    // `await`, when the frame on the engine is the frame outside the run.
    const last = 'let s = stringRepeat("x", 60000)\njoin(s, s)';
    expect(
      executeEpsil(ce, last, { allocationLimit: 100_000 }).value.op2.toString()
    ).toBe('"allocation-limit"');
    expect(
      (
        await executeEpsilAsync(ce, last, { allocationLimit: 100_000 })
      ).value.op2.toString()
    ).toBe('"allocation-limit"');
    // The asynchronous route counts what a statement after an `await` makes.
    const afterAwait =
      'let s = stringRepeat("x", 60000)\nlet t = join(s, s)\nlet u = 1\nu';
    const r = await executeEpsilAsync(ce, afterAwait, {
      allocationLimit: 100_000,
    });
    expect(r.value.op2.toString()).toBe('"allocation-limit"');
    expect(r.statements.map((s) => s.names)).toEqual([['s'], ['t']]);
    // The engine keeps no frame of the run after it.
    expect(ce._asyncAllocationFrames).toEqual([]);
    // The elements of `arrayFrom` are checked as they are gathered.
    expect(
      executeEpsil(ce, 'let a = arrayFrom(1..250000000, "real")\nlength(a)', {
        allocationLimit: 100_000,
      }).value.op2.toString()
    ).toBe('"allocation-limit"');
    // The storage of an array is checked before it is allocated: 250,000,000
    // cells would take 2 GB.
    const array =
      'let n = 250000000\nlet a = arrayFrom(repeat(0, n), "real")\nlength(a)';
    expect(
      executeEpsil(ce, array, { allocationLimit: 100_000 }).value.op2.toString()
    ).toBe('"allocation-limit"');
    expect(
      String(
        executeEpsil(ce, array.replace('250000000', '2000'), {
          allocationLimit: 100_000,
        }).value
      )
    ).toBe('2000');
    // Each object counts: 10,000 objects of one field pass a limit of 5,000.
    const objects =
      'type Node = object{v: integer}\nlet n = Node(v: 0)\nfor i in 1..10000 { n = Node(v: i) }\nn.v';
    expect(
      executeEpsil(ce, objects, { allocationLimit: 5_000 }).value.op2.toString()
    ).toBe('"allocation-limit"');
    expect(
      String(executeEpsil(ce, objects, { allocationLimit: 100_000 }).value)
    ).toBe('10000');
  });

  test('allocationLimit of a nested run does not raise the limit around it', () => {
    const ce = new ComputeEngine();
    const appends =
      'let xs = []\nfor i in 1..1000 { xs = append(xs, i) }\nlength(xs)';
    const value = ce._withBudget({ allocation: 100_000 }, () =>
      executeEpsil(ce, appends, { allocationLimit: 10_000_000 })
    ).value;
    expect(value.op2.toString()).toBe('"allocation-limit"');
  });
});
