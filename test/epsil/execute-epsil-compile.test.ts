import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';
import type { Expression } from '../../src/compute-engine';
import type { ExecuteEpsilResult } from '../../src/epsil';
import { CancellationError } from '../../src/common/interruptible';

// The `compile` and `compile-only` modes of `executeEpsil()` and
// `executeEpsilAsync()`: work item W2 of
// `docs/plans/2026-12-01-ce1255-3-program-runner.md`, with the decline codes
// of section 4.4 and the tests of W5.

/** The route of each statement, with the code of its decline. */
/** An engine whose `print(...)` writes to `lines`, not to the test output. */
function printingEngine(lines: string[]): ComputeEngine {
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  return ce;
}

const routesOf = (r: ExecuteEpsilResult) =>
  r.statements.map((s) =>
    s.declined === undefined ? s.route : `${s.route}:${s.declined.code}`
  );

/** The numbers of a value, in order, as floats. */
function numbersOf(value: Expression): number[] {
  const out: number[] = [];
  const walk = (x: unknown): void => {
    if (typeof x === 'number') out.push(x);
    else if (Array.isArray(x)) x.slice(1).forEach(walk);
    else if (typeof x === 'object' && x !== null && 'num' in x)
      out.push(parseFloat((x as { num: string }).num));
  };
  walk(value.N().json);
  return out;
}

/** Whether two lists of floats agree within `1e-12` relative. */
const agree = (a: number[], b: number[]) =>
  a.length === b.length &&
  a.every((x, k) => Math.abs(x - b[k]) <= 1e-12 * Math.max(1, Math.abs(x)));

describe('EXECUTE EPSIL COMPILE — statements', () => {
  const source = [
    'let a = 2',
    'const t = 1/3',
    'let (p, q) = (3, 4)',
    'function f(x, k = 2) { x^k + t }',
    'let xs: list<real> = [1, 2, 3]',
    'xs[2] = 7',
    'let s = 0',
    'for i in 1..10 { s += f(i) }',
    'a += 1',
    'let flags = [a > 2, p > q]',
    'let ys = map((u) => u * t, xs)',
    's + a',
  ].join('\n');

  test('each kind of statement in the compile mode', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(ce, source, { mode: 'compile' });
    expect(r.diagnostics).toEqual([]);
    // The function runs first (the order of the `Program` operator).
    expect(routesOf(r)).toEqual([
      'compiled',
      'compiled',
      'compiled',
      'declaration',
      'compiled',
      'compiled',
      'compiled',
      'compiled',
      'compiled',
      'compiled',
      'compiled',
      'compiled',
    ]);
    expect(r.value.toString()).toBe('391.3333333333333');
    const values = Object.fromEntries(
      r.values.map((v) => [v.name, [v.route, v.expression.toString(), v.js]])
    );
    expect(values).toEqual({
      a: ['compiled', '3', 3],
      t: ['compiled', '0.3333333333333333', 0.3333333333333333],
      p: ['compiled', '3', 3],
      q: ['compiled', '4', 4],
      xs: ['compiled', '[1,7,3]', [1, 7, 3]],
      s: ['compiled', '388.3333333333333', 388.3333333333333],
      flags: ['compiled', '["True","False"]', [true, false]],
      ys: [
        'compiled',
        '[0.3333333333333333,2.333333333333333,1]',
        [0.3333333333333333, 2.333333333333333, 1],
      ],
    });
    // Under decision D2, the constant is a float, with a type of floats.
    expect(r.values.find((v) => v.name === 't')!.type.toString()).toBe('real');
    // A compiled statement reports the time of its compilation.
    const report = r.statements[0];
    expect(report.time.compile).toBeGreaterThan(0);
    expect(report.time.convert).toBeGreaterThanOrEqual(0);
  });

  test('the same statements in the interpret mode', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(ce, source);
    expect(r.diagnostics).toEqual([]);
    expect(new Set(routesOf(r))).toEqual(
      new Set(['interpreted', 'declaration'])
    );
    expect(r.statements.every((s) => s.declined === undefined)).toBe(true);
    expect(r.statements[0].time.compile).toBeUndefined();
    expect(r.value.toString()).toBe('1174/3');
    expect(r.values.every((v) => v.js === undefined)).toBe(true);
    const compiled = executeEpsil(new ComputeEngine(), source, {
      mode: 'compile',
    });
    for (const v of r.values) {
      const c = compiled.values.find((w) => w.name === v.name)!;
      expect(agree(numbersOf(v.expression), numbersOf(c.expression))).toBe(
        true
      );
    }
  });

  test('every top-level name is bound in the scope after the run', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      'let s = 0\nfor i in 1..4 { s += i / 2 }\nconst c = s * 2\nlet xs = [s, c]',
      { mode: 'compile' }
    );
    expect(routesOf(r)).toEqual([
      'compiled',
      'compiled',
      'compiled',
      'compiled',
    ]);
    expect(ce.box('s').evaluate().toString()).toBe('5');
    expect(ce.box('c').evaluate().toString()).toBe('10');
    expect(ce.box('xs').evaluate().toString()).toBe('[5,10]');
    // The binding holds the expression of `values`: it is boxed once.
    const xs = r.values.find((v) => v.name === 'xs')!;
    expect(ce.box('xs').evaluate()).toBe(xs.expression);
    // A later program on the engine reads them, as a cell of a notebook
    // reads the cells before it.
    const next = executeEpsil(ce, 'let total = s + c + xs[2]\ntotal', {
      mode: 'compile',
    });
    expect(routesOf(next)).toEqual(['compiled', 'compiled']);
    expect(next.value.toString()).toBe('25');
    // The names of the scope around the program are not listed.
    expect(next.values.map((v) => v.name)).toEqual(['total']);
  });
});

describe('EXECUTE EPSIL COMPILE — the fallback to the interpreter', () => {
  test('a decline in the middle of a program; the run continues compiled', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let a = 2\nlet h = (u) => u^2\nlet d = h(a)\nlet e = d + 1\ne',
      { mode: 'compile' }
    );
    expect(r.diagnostics).toEqual([]);
    expect(routesOf(r)).toEqual([
      'compiled',
      'interpreted:outside-profile',
      'compiled',
      'compiled',
      'compiled',
    ]);
    expect(r.statements[1].declined!.message).toMatch(/function value/);
    expect(r.value.toString()).toBe('5');
  });

  test('a statement that reads a free name: symbolic-input', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let a = 1\nlet b = a + free\nlet c = a * 2\nc',
      { mode: 'compile' }
    );
    expect(routesOf(r)).toEqual([
      'compiled',
      'interpreted:symbolic-input',
      'compiled',
      'compiled',
    ]);
    expect(r.statements[1].declined!.input).toBe('free');
    // The interpreter keeps the free name in the value.
    const b = r.values.find((v) => v.name === 'b')!;
    expect(b.route).toBe('interpreted');
    expect(b.expression.symbols).toContain('free');
    expect(r.value.toString()).toBe('2');
  });

  test('a statement that assigns a name a function it calls reads: stale-read', () => {
    const source =
      'let s = 0\nfunction f(k) { k + s }\nfor j in 1..3 { s = s + f(1) }\ns';
    const r = executeEpsil(new ComputeEngine(), source, { mode: 'compile' });
    expect(routesOf(r)).toEqual([
      'compiled',
      'declaration',
      'interpreted:stale-read',
      'compiled',
    ]);
    expect(r.statements[2].declined!.input).toBe('s');
    // `f` reads the value of `s` of each pass, as in the interpret mode.
    expect(r.value.toString()).toBe(
      executeEpsil(new ComputeEngine(), source).value.toString()
    );
    expect(r.value.toString()).toBe('7');
  });

  test('stale-read through a function value or a function of an earlier program', () => {
    // The body of `h` is in the code that the compiler folds: it reads the
    // binding of `s`, which the statement assigns.
    const source =
      'let s = 0\nlet h = (u) => u + s\nfor j in 1..3 { s = s + h(1) }\ns';
    const r = executeEpsil(new ComputeEngine(), source, { mode: 'compile' });
    expect(routesOf(r)[2]).toBe('interpreted:stale-read');
    expect(r.value.toString()).toBe('7');
    // A function and a function value of an earlier program on the engine.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let t = 1\nlet h = () => t\nfunction g() { t * 2 }');
    const cell = executeEpsil(ce, 'for j in 1..3 { t = t + h() + g() }\nt', {
      mode: 'compile',
    });
    expect(routesOf(cell)).toEqual(['interpreted:stale-read', 'compiled']);
    expect(cell.value.toString()).toBe('64');
    // A name that a compiled statement wrote is bound before a function
    // value reads it.
    const later = executeEpsil(
      new ComputeEngine(),
      'let a = 1\nlet k = (u) => u + a\na = 5\nlet r = k(1)\nr',
      { mode: 'compile' }
    );
    expect(later.value.toString()).toBe('6');
  });

  test('a name whose type is not settled: unknown-input-type', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'number | string');
    ce.assign('u', 3);
    const r = executeEpsil(ce, 'let y = u * 2\nlet z = y + 1\nz', {
      mode: 'compile',
    });
    expect(routesOf(r)).toEqual([
      'interpreted:unknown-input-type',
      'compiled',
      'compiled',
    ]);
    expect(r.statements[0].declined!.input).toBe('u');
    expect(r.value.toString()).toBe('7');
  });

  test('a value outside its type runs in the interpreter', () => {
    // Compiled code gives `NaN` for the square root of `-1`; the engine
    // gives `i`.
    const r = executeEpsil(new ComputeEngine(), 'let z = sqrt(-1)\nz', {
      mode: 'compile',
    });
    expect(routesOf(r)).toEqual([
      'interpreted:result-mismatch',
      'interpreted:unsupported-type',
    ]);
    expect(r.value.toString()).toBe('i');
  });

  test('a type that compiled code does not carry: unsupported-type', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let s = "ab"\nlet n = 2\nn + 1',
      { mode: 'compile' }
    );
    expect(routesOf(r)).toEqual([
      'interpreted:unsupported-type',
      'compiled',
      'compiled',
    ]);
    expect(r.statements[0].declined!.input).toBe('s');
    expect(r.value.toString()).toBe('3');
  });

  test('an interpreted statement gives floats (decision D2)', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let s = 1/3\nfunction g(k) { k + s }\nfor j in 1..2 { s = s + g(1) / 3 }\ns',
      { mode: 'compile' }
    );
    expect(routesOf(r)[2]).toBe('interpreted:stale-read');
    const s = r.values.find((v) => v.name === 's')!;
    expect(s.route).toBe('interpreted');
    expect(s.js).toBeUndefined();
    // The value is a float, not the exact `37/27` of the interpret mode.
    expect(s.expression.isExact).toBe(false);
    expect(Math.abs(s.expression.re - 37 / 27)).toBeLessThan(1e-12);
  });

  test('an exact symbolic number of an interpreted statement is a float (D2)', () => {
    // `s` is `pi + pi * (1 + pi)` after the interpreted loop: the statement
    // after it reads a float, and compiles.
    const r = executeEpsil(
      new ComputeEngine(),
      'let s = 0\nfunction f(k) { k + s }\nfor j in 1..2 { s = s + f(1) * pi }\nlet t = s\nt',
      { mode: 'compile' }
    );
    expect(routesOf(r)).toEqual([
      'compiled',
      'declaration',
      'interpreted:stale-read',
      'compiled',
      'compiled',
    ]);
    const t = r.values.find((v) => v.name === 't')!;
    expect(t.expression.isExact).toBe(false);
    const pi = Math.PI;
    expect(Math.abs(t.expression.re - (pi + pi * (1 + pi)))).toBeLessThan(
      1e-12
    );
    // A complex value is approximated too: the statement that reads it does
    // not decline as `symbolic-input`.
    const z = executeEpsil(
      new ComputeEngine(),
      'let z = sqrt(-3)\nlet w = z*2\nw',
      { mode: 'compile' }
    );
    expect(routesOf(z)[1]).toBe('interpreted:unsupported-type');
    expect(z.value.isExact).toBe(false);
    expect(Math.abs(z.value.im - 2 * Math.sqrt(3))).toBeLessThan(1e-12);
    // The value of an interpreted statement.
    const printed: string[] = [];
    const l = executeEpsil(printingEngine(printed), 'do { print(1); ln(2) }', {
      mode: 'compile',
    });
    expect(printed).toEqual(['1']);
    expect(l.value.isExact).toBe(false);
    expect(Math.abs(l.value.re - Math.log(2))).toBeLessThan(1e-12);
  });

  test('each number of a tuple that holds other values is a float (D2)', () => {
    const r = executeEpsil(new ComputeEngine(), 'let t = (1/3, "tag")\nt', {
      mode: 'compile',
    });
    const t = r.values.find((v) => v.name === 't')!.expression;
    expect(t.operator).toBe('Tuple');
    expect(t.op1.isExact).toBe(false);
    expect(Math.abs(t.op1.re - 1 / 3)).toBeLessThan(1e-12);
    expect(t.op2.toString()).toBe('"tag"');
    expect(r.value.op1.isExact).toBe(false);
  });

  test('an assignment of a constant runs in the interpreter', () => {
    const source = 'const c = 1\nc += 1\nc';
    const exact = executeEpsil(new ComputeEngine(), source);
    const r = executeEpsil(new ComputeEngine(), source, { mode: 'compile' });
    expect(routesOf(r)[1]).toBe('interpreted:constant-assignment');
    expect(r.value.toString()).toBe('1');
    expect(r.value.toString()).toBe(exact.value.toString());
    expect(r.diagnostics).toEqual(exact.diagnostics);
    expect(r.diagnostics.map((d) => d.message[3])).toEqual([
      'constant-assignment',
    ]);
  });

  test('a statement with no result and no value compiles', () => {
    const loop = executeEpsil(
      new ComputeEngine(),
      'let a = 2\nfor i in 1..3 { a + i }\na',
      { mode: 'compile' }
    );
    expect(routesOf(loop)).toEqual(['compiled', 'compiled', 'compiled']);
    expect(loop.value.toString()).toBe('2');
    const call = executeEpsil(
      new ComputeEngine(),
      'function f(x) { x^2 }\nf(3)\n1',
      { mode: 'compile' }
    );
    expect(routesOf(call)).toEqual(['declaration', 'compiled', 'compiled']);
  });

  test('each compiled statement gives onStatement its value', () => {
    const source =
      'let a = 2\nlet (p, q) = (3, 4)\na += 1\nlet xs = [1, 2]\nxs[1] = 5\nxs[2] += 1\nconst t = 1/3\na * 2\nfor i in 1..2 { a + i }\n1';
    const valuesOf = (mode: 'interpret' | 'compile') => {
      const values: number[][] = [];
      const r = executeEpsil(new ComputeEngine(), source, {
        mode,
        onStatement: (s) => values.push(numbersOf(s.value)),
      });
      return { r, values };
    };
    const exact = valuesOf('interpret');
    const compiled = valuesOf('compile');
    expect(compiled.r.statements.every((s) => s.route === 'compiled')).toBe(
      true
    );
    expect(compiled.values.length).toBe(exact.values.length);
    exact.values.forEach((v, k) =>
      expect(agree(v, compiled.values[k])).toBe(true)
    );
    expect(compiled.values[0]).toEqual([2]);
    expect(compiled.values[1]).toEqual([3, 4]);
    expect(compiled.values[2]).toEqual([3]);
  });

  test.each([
    'a += 1',
    'a -= 1',
    'a = a + 5',
    'xs[1] += 1',
    'xs[2] = 9',
    'let z = 4',
    'a * 3',
    'f(a)',
    '(a, b) := (b, a)',
    'for i in 1..2 { a + i }',
  ])('the value of the program ending with `%s`', (last) => {
    const source = `let a = 2\nlet b = 7\nlet xs = [1, 2]\nfunction f(x) { x^2 }\n${last}`;
    const expected = executeEpsil(new ComputeEngine(), source).value.toString();
    for (const onStatement of [undefined, () => {}]) {
      const r = executeEpsil(new ComputeEngine(), source, {
        mode: 'compile',
        onStatement,
      });
      expect(r.statements.at(-1)!.route).toBe('compiled');
      expect(r.value.toString()).toBe(expected);
    }
  });

  test('a statement whose compiled run does not fit runs once as compiled code', () => {
    // `sqrt(-u)` is `NaN` in compiled code and `i√3` in the interpreter:
    // the run declines after it ran, and is not run again without the value
    // that `onStatement` keeps.
    const runs = (onStatement?: () => void) => {
      const ce = new ComputeEngine();
      const compile = ce._compile.bind(ce);
      let count = 0;
      jest.spyOn(ce, '_compile').mockImplementation((expr, options) => {
        const result = compile(expr, options);
        const run = result.run as unknown as (inputs: unknown) => unknown;
        return {
          ...result,
          run: ((inputs: unknown) => {
            count += 1;
            return run(inputs);
          }) as typeof result.run,
        };
      });
      const r = executeEpsil(ce, 'let u = 3\nlet z = sqrt(-u)\n1', {
        mode: 'compile',
        onStatement,
      });
      expect(routesOf(r)[1]).toBe('interpreted:result-mismatch');
      return count;
    };
    expect(runs()).toBe(3);
    expect(runs(() => {})).toBe(3);
  });

  test('the value of a swap and of a pattern with a computed initializer', () => {
    for (const source of [
      'let a = 1\nlet b = 2\n(a, b) := (b, a)\na + b',
      'function f() { (1, 2) }\nlet (p, q) = f()\np + q',
    ]) {
      const valuesOf = (mode: 'interpret' | 'compile') => {
        const values: string[] = [];
        executeEpsil(new ComputeEngine(), source, {
          mode,
          onStatement: (s) => values.push(s.value.toString()),
        });
        return values;
      };
      expect(valuesOf('compile')).toEqual(valuesOf('interpret'));
    }
  });

  test('the value of a declaration keeps the structure of its initializer', () => {
    const source = 'let ((a, b), _, c) = ((1, 2), 99, 5)\na + c';
    const valuesOf = (mode: 'interpret' | 'compile') => {
      const values: string[] = [];
      const r = executeEpsil(new ComputeEngine(), source, {
        mode,
        onStatement: (s) => values.push(s.value.toString()),
      });
      return { r, values };
    };
    const compiled = valuesOf('compile');
    expect(routesOf(compiled.r)).toEqual(['compiled', 'compiled']);
    expect(compiled.values).toEqual(valuesOf('interpret').values);
    expect(compiled.values[0]).toBe('((1, 2), 99, 5)');
  });

  test('with no onStatement, a statement that is not the last boxes no value', () => {
    // A list that a compiled statement made is boxed once, when it is
    // bound at the end of the run, and not for the value of its statement.
    const source = 'let xs = [1, 2, 3]\nxs[1] = 5\nlet ys = [4, 5]\n1';
    const boxings = (onStatement?: () => void) => {
      const ce = new ComputeEngine();
      const spy = jest.spyOn(ce, '_list');
      const r = executeEpsil(ce, source, { mode: 'compile', onStatement });
      expect(routesOf(r)).toEqual([
        'compiled',
        'compiled',
        'compiled',
        'compiled',
      ]);
      return spy.mock.calls.length;
    };
    expect(boxings()).toBe(2);
    expect(boxings(() => {})).toBe(5);
  });

  test('a recursive type alias has no carrier', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      [
        'type alias tree = number | type branch',
        'type alias branch = list<tree>',
        'let t: tree = [1, [2, [3]]]',
        'const k: tree = [1, [2]]',
        'let u = t',
        'u',
      ].join('\n'),
      { mode: 'compile' }
    );
    expect(routesOf(r).slice(0, 2)).toEqual(['declaration', 'declaration']);
    expect(r.statements[2].route).toBe('interpreted');
    expect(r.value.toString()).toBe('[1,[2,[3]]]');
    expect(r.values.find((v) => v.name === 'k')!.type.toString()).toBe('tree');
  });

  test('effects run in the interpreter', () => {
    const printed: string[] = [];
    const r = executeEpsil(printingEngine(printed), 'let a = 1\nprint(a)\na', {
      mode: 'compile',
    });
    expect(printed).toEqual(['1']);
    expect(routesOf(r)[1]).toMatch(/^interpreted:/);
    expect(r.value.toString()).toBe('1');
  });
});

describe('EXECUTE EPSIL COMPILE — the compile-only mode', () => {
  test('a decline is an error, and its dependents depend on it', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let a = 1\nlet b = a + free\nlet c = b + 1\nlet d = a + 1\nd',
      { mode: 'compile-only' }
    );
    expect(routesOf(r)).toEqual([
      'compiled',
      'interpreted:symbolic-input',
      'interpreted:symbolic-input',
      'compiled',
      'compiled',
    ]);
    expect(r.diagnostics.map((d) => d.message[0])).toEqual([
      'runtime-error',
      'depends-on-failed',
    ]);
    expect(r.diagnostics[0].message[3]).toBe('compile-declined');
    expect(r.value.toString()).toBe('2');
  });

  test('a decline on a name whose writer did not fail is its own error', () => {
    // `c` declines on `u`, which has no value; `b`, which it reads too,
    // failed, but `c` does not depend on that failure.
    const ce = new ComputeEngine();
    ce.declare('u', 'real');
    const r = executeEpsil(ce, 'let b = 1 + free\nlet c = u + b\nc', {
      mode: 'compile-only',
    });
    expect(r.statements[1].declined!.input).toBe('u');
    expect(r.diagnostics.map((d) => d.message[0])).toEqual([
      'runtime-error',
      'runtime-error',
    ]);
  });
});

describe('EXECUTE EPSIL COMPILE — limits', () => {
  test('an exceeded iteration budget is an error that ends the run', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let k = 0\nfor i in 1..1000 { k += i }\nlet after = 1\nafter',
      { mode: 'compile', iterationBudget: 10 }
    );
    expect(r.value.operator).toBe('Error');
    expect(r.value.op2.toString()).toBe('"iteration-limit-exceeded"');
    expect(r.diagnostics.map((d) => d.message[0])).toEqual([
      'evaluation-canceled',
    ]);
    expect(r.statements.map((s) => s.route)).toEqual(['compiled', 'compiled']);
    // The budget is for each statement: a statement under it runs.
    const ok = executeEpsil(
      new ComputeEngine(),
      'let k = 0\nfor i in 1..1000 { k += i }\nfor i in 1..1000 { k += i }\nk',
      { mode: 'compile', iterationBudget: 1000 }
    );
    expect(ok.value.toString()).toBe('1001000');
  });

  test('elementLimit stops the run at a statement whose value is over it', () => {
    const source = 'let L = [1, 2, 3, 4, 5, 6]\nL = [1]\nL';
    for (const mode of ['interpret', 'compile'] as const) {
      const ce = new ComputeEngine();
      const r = executeEpsil(ce, source, { mode, elementLimit: 5 });
      expect(r.value.operator).toBe('Error');
      expect(r.value.op2.toString()).toBe('"element-limit"');
      expect(r.statements.map((s) => s.names)).toEqual([['L']]);
      // The name keeps the value that the statement wrote.
      expect(r.values.map((v) => v.expression.nops)).toEqual([6]);
    }
    // A value at the limit is not over it.
    const ok = executeEpsil(new ComputeEngine(), source, {
      mode: 'compile',
      elementLimit: 6,
    });
    expect(ok.value.toString()).toBe('[1]');
    expect(ok.diagnostics).toEqual([]);
  });

  test('elementLimit counts the elements of nested lists and tuples', () => {
    const source = 'let T = [(1, 2), (3, 4)]\nlet n = 1\nn';
    const over = executeEpsil(new ComputeEngine(), source, {
      mode: 'compile',
      elementLimit: 5,
    });
    expect(routesOf(over)).toEqual(['compiled']);
    expect(over.value.op1.toString()).toBe(
      '"`T` has more than 5 elements, the element limit of the run"'
    );
    const at = executeEpsil(new ComputeEngine(), source, {
      mode: 'compile',
      elementLimit: 6,
    });
    expect(at.value.toString()).toBe('1');
  });

  test('elementLimit checks the value of a statement that writes no name', () => {
    const r = executeEpsil(new ComputeEngine(), '[1, 2, 3]\n1..10', {
      elementLimit: 5,
    });
    expect(r.statements).toHaveLength(2);
    expect(r.value.op1.toString()).toBe(
      '"The value of the statement has more than 5 elements, the element limit of the run"'
    );
    // Not the last statement: a diagnostic, and the run ends there.
    const early = executeEpsil(new ComputeEngine(), '[1, 2, 3, 4, 5, 6]\n2', {
      elementLimit: 5,
    });
    expect(early.statements).toHaveLength(1);
    expect(early.diagnostics.map((d) => d.message[0])).toEqual([
      'runtime-error',
    ]);
    expect(early.diagnostics[0].message[1]).toBe(
      'The value of the statement has more than 5 elements, the element limit of the run'
    );
  });

  test('elementLimit checks a name that a function body assigns when it changes', () => {
    // The function writes `L` when it is called.
    const called = executeEpsil(
      new ComputeEngine(),
      'let L = [1]\nfunction grow() scope { L = [1, 2, 3, 4, 5, 6] }\ngrow()\nL = [1]\nL',
      { elementLimit: 5 }
    );
    expect(called.value.op2.toString()).toBe('"element-limit"');
    expect(called.statements).toHaveLength(3);
    // A value from before the run does not stop a statement that did not
    // change it.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let X = [1, 2, 3, 4, 5, 6]');
    const outer = executeEpsil(
      ce,
      'function reset() scope { X = [] }\nlet n = 1\nn',
      { elementLimit: 5 }
    );
    expect(outer.value.toString()).toBe('1');
  });

  test('elementLimit on executeEpsilAsync()', async () => {
    const r = await executeEpsilAsync(
      new ComputeEngine(),
      'let L = [1, 2, 3, 4, 5, 6]\nL = [1]\nL',
      { mode: 'compile', elementLimit: 5 }
    );
    expect(r.value.op2.toString()).toBe('"element-limit"');
    expect(r.statements).toHaveLength(1);
  });

  test('an invalid elementLimit throws', () => {
    for (const elementLimit of [-1, 1.5, Number.NaN])
      expect(() =>
        executeEpsil(new ComputeEngine(), '1', { elementLimit })
      ).toThrow('`elementLimit` must be an integer of at least 0');
    expect(
      executeEpsil(new ComputeEngine(), '[1, 2]', { elementLimit: Infinity })
        .value.nops
    ).toBe(2);
  });

  test('timeLimitMs bounds a compiled loop', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let n = 0\nwhile true { n += 1 }\nlet after = 1\nafter',
      { mode: 'compile', timeLimitMs: 50 }
    );
    expect(r.value.operator).toBe('Error');
    expect(r.value.op2.toString()).toBe('"timeout"');
    expect(r.statements.map((s) => s.names)).toEqual([['n'], ['n']]);
  });

  test('parallel loops run with runAsync() under executeEpsilAsync()', async () => {
    const ce = new ComputeEngine();
    const r = await executeEpsilAsync(
      ce,
      'let s = 0\nparallel for k in 1..100000 { s += k }\ns',
      { mode: 'compile', parallel: true }
    );
    expect(routesOf(r)).toEqual(['compiled', 'compiled', 'compiled']);
    expect(r.value.toString()).toBe('5000050000');
    // The engine of the test has no worker pool: the loop runs on the
    // calling thread, and its report says why.
    expect(r.statements[1].loops).toEqual([
      { passes: 100000, route: 'calling-thread', reason: 'no-pool' },
    ]);
    expect(ce.box('s').evaluate().toString()).toBe('5000050000');
  });

  test('an abort binds the values of the compiled statements that ran', async () => {
    const ce = new ComputeEngine();
    const controller = new AbortController();
    await expect(
      executeEpsilAsync(ce, 'let a = 2\nlet b = a + 1\nb', {
        mode: 'compile',
        signal: controller.signal,
        onStatement: (s) => {
          if (s.index === 0) controller.abort();
        },
      })
    ).rejects.toThrow();
    expect(ce.box('a').evaluate().toString()).toBe('2');
    expect(ce._epsilStatementResultHook).toBeUndefined();
    expect(ce._epsilStatementRunner).toBeUndefined();
    expect(ce._epsilStatementCheck).toBeUndefined();
  });

  test('a cancellation during the compilation is the failure of the statement', () => {
    const ce = new ComputeEngine();
    jest.spyOn(ce, '_compile').mockImplementation(() => {
      throw new CancellationError({ cause: 'timeout' });
    });
    const r = executeEpsil(ce, 'let a = 2\nlet b = 3\nb', { mode: 'compile' });
    expect(r.value.operator).toBe('Error');
    expect(r.value.op2.toString()).toBe('"timeout"');
    expect(r.statements[0].declined).toBeUndefined();
  });

  test('the debug hooks run the interpret mode', async () => {
    const r = await executeEpsilAsync(new ComputeEngine(), 'let a = 1/3\na', {
      mode: 'compile',
      debug: {},
    });
    expect(routesOf(r)).toEqual(['interpreted', 'interpreted']);
    expect(r.value.toString()).toBe('1/3');
  });
});

describe('EXECUTE EPSIL COMPILE — values against the interpreter', () => {
  const programs = [
    'let s = 0\nfor i in 1..100 { s += 1/i }\ns',
    'const t = 1/3\nlet u = t * 3\nu',
    'let xs = [1, 2, 3, 4]\nlet ys = map((x) => x^2 / 3, xs)\nys',
    'function f(x, k = 2) { x^k + 1 }\nlet a = f(3)\nlet b = f(2, 3)\na + b',
    'let p = 1\nlet n = 0\nwhile p < 1000 { p = p * 3; n += 1 }\n[p, n]',
    'let xs = [0.5, 1.5, 2.5]\nlet total = 0\nfor x in xs { total += sin(x) }\ntotal',
    'let a = sqrt(2)\nlet b = a * a\nb',
    'let v = [1, 2, 3]\nv[2] = 7\nv',
    'let x = 0.1\nlet y = exp(x) + ln(2)\ny',
    'const c = 5\nfunction g(k) { k * c }\nlet r = g(2) + g(3)\nr',
    'let fib = [1, 1]\nfor i in 3..20 { fib = [...fib, fib[i - 1] + fib[i - 2]] }\nfib[20]',
    'let m = 0\nfor i in 1..10 { if i % 2 == 0 { m += i } }\nm',
    'let q = 7 / 2\nlet r = floor(q)\nr + q',
    'let (p, q) = (3, 4)\nlet h = sqrt(p^2 + q^2)\nh',
    'let pts = [(1, 2), (3, 4)]\nlet sx = 0\nfor pt in pts { sx += pt[1] * pt[2] }\nsx',
    'let flag = 3 > 2\nlet z = if flag { 1/7 } else { 2 }\nz',
    'let acc = 1\nfor k in 1..15 { acc = acc * k }\nacc',
    'let xs = [1, 2, 3]\nlet s = sum(xs) / 4\ns',
    'function h(n) { if n <= 1 { 1 } else { n * h(n - 1) } }\nlet v = h(10) / 7\nv',
    'let L = [1, 2, 3]\nfor i in 1..3 { L[i] += 0.5 }\nL',
  ];

  test.each(programs)('%s', async (source) => {
    const exact = executeEpsil(new ComputeEngine(), source);
    const compiled = executeEpsil(new ComputeEngine(), source, {
      mode: 'compile',
    });
    const asynchronous = await executeEpsilAsync(new ComputeEngine(), source, {
      mode: 'compile',
    });
    expect(compiled.diagnostics).toEqual([]);
    // Every value statement of these programs compiles.
    expect(compiled.statements.every((s) => s.route !== 'interpreted')).toBe(
      true
    );
    const expected = numbersOf(exact.value);
    expect(expected.length).toBeGreaterThan(0);
    expect(agree(expected, numbersOf(compiled.value))).toBe(true);
    expect(agree(expected, numbersOf(asynchronous.value))).toBe(true);
  });
});
