/**
 * The witness of CE-1988, both compilations together
 * (`docs/plans/2026-11-29-ce1988-function-value-bindings.md`, section 8):
 * a timer callback that computes a local and gives a pixel function that
 * reads it to a function of the host, which compiles a loop over the pixel
 * function once and runs it at each tick.
 *
 * The callback is compiled (stage B: `hostFill` is declared `keeps: false`),
 * so the pixel function that the host receives keeps a record of compiled
 * code. The host compiles with the option `references` (stage A), keys the
 * code with `functionLiteralKey()`, and reads the references of each call
 * with `readReferences()`.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine, functionLiteralKey } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

const LOOP =
  '(kernelY: integer) => do { let acc = 0; for kernelX in 0..3 { acc = acc + kernelFn(kernelX, kernelY) }; acc }';

type Host = {
  ce: ComputeEngine;
  /** The number of compilations of the host. */
  compiles: number;
  /** The function values that the host received. */
  received: Expression[];
  /** For each call of the host: the value of the compiled row, and the
   *  value that the interpreter gives for the same row. */
  rows: { compiled: number; interpreted: number }[];
  declines: string[];
};

/** An engine with `hostFill(f)`, which computes the row 2 of the pixel
 *  function `f` with code that it compiles once for each literal, and
 *  `hostRoot(f)`, which compiles `f` itself (the root form). */
function engine(): Host {
  const ce = new ComputeEngine();
  const host: Host = { ce, compiles: 0, received: [], rows: [], declines: [] };
  const cache = new WeakMap<object, any>();
  const compiled = (f: Expression, make: () => any): any => {
    const key = functionLiteralKey(f)!;
    let code = cache.get(key);
    if (code === undefined) {
      host.compiles += 1;
      code = make();
      if (!code.success) host.declines.push(code.diagnostic?.message ?? '');
      cache.set(key, code);
    }
    return code;
  };
  ce.declare('hostFill', {
    signature: '(any) -> real',
    keeps: false,
    evaluate: ([f]) => {
      host.received.push(f);
      ce.pushScope();
      try {
        ce.declare('kernelFn', { value: f });
        const loop = executeEpsil(ce, LOOP).value;
        const row = compiled(f, () =>
          compile(loop, { references: true, fallback: false })
        );
        const value = row.run(2, row.readReferences(f)) as number;
        host.rows.push({
          compiled: value,
          interpreted: ce.function('Apply', [loop, ce.number(2)]).N().re,
        });
        return ce.number(value);
      } finally {
        ce.popScope();
      }
    },
  });
  ce.declare('hostRoot', {
    signature: '(any) -> real',
    keeps: false,
    evaluate: ([f]) => {
      host.received.push(f);
      const code = compiled(f, () =>
        compile(f, { references: true, fallback: false })
      );
      const value = code.run(3, 4, code.readReferences(f)) as number;
      host.rows.push({
        compiled: value,
        interpreted: ce
          .function('Apply', [f, ce.number(3), ce.number(4)])
          .N().re,
      });
      return ce.number(value);
    },
  });
  return host;
}

/** The values of the timer callback `program` at each of `ticks`, compiled,
 *  and on the interpreter of another engine. */
function ticksOf(program: string, ticks: number[]) {
  const a = engine();
  const frame = executeEpsil(a.ce, program).value;
  const r = compile(frame, { to: 'javascript', fallback: false });
  expect(r.success).toBe(true);
  const compiled = ticks.map((t) => (r.run as (t: number) => unknown)(t));
  const b = engine();
  const interpretedFrame = executeEpsil(b.ce, program).value;
  const interpreted = ticks.map(
    (t) => b.ce.function('Apply', [interpretedFrame, b.ce.number(t)]).N().re
  );
  return { a, b, compiled, interpreted, code: r.code };
}

const TICKS = [5, 15, 25, 35, 45, 55, 65, 75];

describe('CE-1988: THE WITNESS, COMPILED CALLBACK AND COMPILED HOST LOOP', () => {
  let warn: jest.SpyInstance;
  beforeAll(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterAll(() => warn.mockRestore());

  test('the host loop compiles once over 8 ticks and gives the interpreter`s values', () => {
    const { a, b, compiled, interpreted } = ticksOf(
      '(t: real) => do { let turn = t / 10; hostFill((x, y) => x + y + turn) }',
      TICKS
    );
    expect(a.declines).toEqual([]);
    expect(compiled).toEqual(interpreted);
    expect(compiled).toEqual([16, 20, 24, 28, 32, 36, 40, 44]);
    // One compilation of the host for the 8 ticks, on both engines: the
    // function value of compiled code is one object, and the function
    // values of the interpreter are of one literal.
    expect(a.compiles).toBe(1);
    expect(b.compiles).toBe(1);
    expect(new Set(a.received).size).toBe(1);
    expect(new Set(b.received).size).toBe(8);
    // At each tick the compiled row is the row of the interpreter.
    for (const row of [...a.rows, ...b.rows])
      expect(row.compiled).toBe(row.interpreted);
  });

  test('the root form: the host compiles the pixel function itself', () => {
    const { a, compiled, interpreted } = ticksOf(
      '(t: real) => do { let turn = t / 10; hostRoot((x: real, y: real) => x * y + turn) }',
      TICKS
    );
    expect(a.declines).toEqual([]);
    expect(compiled).toEqual(interpreted);
    expect(a.compiles).toBe(1);
    for (const row of a.rows) expect(row.compiled).toBe(row.interpreted);
  });

  // A sub-expression that reads only references (`i * t`, `sin(turn)`) has
  // a value while the host compiles during an interpreted call: it must not
  // be put in the code.
  test('a parameter of the callback, a loop variable, a colour, and expressions of references only', () => {
    for (const program of [
      '(t: real) => hostFill((x, y) => x + y + t)',
      '(t: real) => do { let turn = t / 10; hostFill((x, y) => x + y + sin(turn) + turn * turn) }',
      '(t: real) => do { let on = t > 15; hostFill((x, y) => if on { x + y } else { x - y }) }',
      '(t: real) => do { let acc = 0; for i in 1..3 { acc = acc + hostFill((x, y) => x + y + i * t) }; acc }',
      '(t: real) => do { let c = rgb(t / 100, 0, 0); hostFill((x, y) => x + y + c.r) }',
    ]) {
      const { a, b, compiled, interpreted } = ticksOf(program, [10, 20, 30]);
      expect(a.declines).toEqual([]);
      expect(b.declines).toEqual([]);
      expect(compiled).toEqual(interpreted);
      // The value changes from tick to tick.
      expect(new Set(compiled).size).toBeGreaterThan(1);
      expect(a.compiles).toBe(1);
      expect(b.compiles).toBe(1);
      for (const row of [...a.rows, ...b.rows])
        expect(row.compiled).toBeCloseTo(row.interpreted, 12);
    }
  });

  test('without the option, the host`s compilation declines and names it', () => {
    const { ce } = engine();
    let message = '';
    ce.declare('hostPlain', {
      signature: '(any) -> real',
      keeps: false,
      evaluate: ([f]) => {
        const r = compile(f, { to: 'javascript' });
        message = r.success ? r.code : (r.diagnostic?.message ?? '');
        return ce.function('Apply', [f, ce.number(1)]).evaluate();
      },
    });
    const frame = executeEpsil(
      ce,
      '(t: real) => do { let turn = t / 10; hostPlain((x: real) => x + turn) }'
    ).value;
    const r = compile(frame, { to: 'javascript', fallback: false });
    expect(r.success).toBe(true);
    expect((r.run as (t: number) => unknown)(10)).toBe(2);
    expect(message).toMatch(/turn.*option references/);
  });
});
