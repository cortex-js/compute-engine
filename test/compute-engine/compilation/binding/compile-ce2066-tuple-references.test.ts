/**
 * CE-2066: a tuple of real numbers (a point) is a reference of the option
 * `references`, and a record of compiled code holds it. A timer callback
 * that computes a point and gives the host a pixel function that reads the
 * point compiles, and the host compiles the pixel function once: the code
 * reads the point at each run, from `readReferences(functionValue)`.
 *
 * `hostFill(f)` compiles a row loop that calls the function value that it
 * received, as a host that fills a raster does, once for each function
 * literal (`functionLiteralKey()`), and runs it for each row. `hostShade(f)`
 * compiles the call of the function value on `glsl`, as a host that draws
 * a pixel function on the GPU does.
 */

import { compile } from '../../../../src/compile';
import {
  ComputeEngine,
  StaleReferenceError,
  functionLiteralKey,
} from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';
import { tupleReference } from '../../../../src/compute-engine/compilation/references';
import { parseType } from '../../../../src/common/type/parse';
import { typeToString } from '../../../../src/common/type/serialize';

const N = 4;

type Host = {
  ce: ComputeEngine;
  /** The compilations of the row loop. */
  compiles: any[];
  /** For each call of `hostFill`: the sum of the compiled rows and the
   *  interpreter's sum. */
  sums: [number, number][];
  /** The references that `readReferences()` refused. */
  stale: string[];
  /** For each call of `hostShade`: the result on `glsl` with the option
   *  and the values of its references. */
  shades: { glsl: any; values: Record<string, unknown> }[];
};

function engine(): Host {
  const ce = new ComputeEngine();
  const host: Host = { ce, compiles: [], sums: [], stale: [], shades: [] };
  const rows = new Map<object, any>();
  ce.declare('hostFill', {
    signature: '(any) -> real',
    keeps: false,
    evaluate: ([f]: readonly Expression[]) => {
      ce.pushScope();
      try {
        ce.declare('pixelFn', { value: f });
        const loop = executeEpsil(
          ce,
          `(py: integer) => do { let acc = 0; for px in 0..${N - 1} { acc = acc + pixelFn(px, py) }; acc }`
        ).value;
        const key = functionLiteralKey(f)!;
        let row = rows.get(key);
        if (row === undefined) {
          row = compile(loop, { references: true });
          host.compiles.push(row);
          if (row.success) rows.set(key, row);
        }
        if (!row.success) return ce.number(0);
        let values: Record<string, unknown>;
        try {
          values = row.readReferences(f);
        } catch (e) {
          if (!(e instanceof StaleReferenceError)) throw e;
          host.stale.push(e.reference);
          return ce.number(0);
        }
        let compiled = 0;
        let interpreted = 0;
        for (let y = 0; y < N; y++) {
          compiled += row.run(y, values);
          interpreted += ce.function('Apply', [loop, ce.number(y)]).N().re;
        }
        host.sums.push([compiled, interpreted]);
        return ce.number(compiled);
      } finally {
        ce.popScope();
      }
    },
  });
  ce.declare('hostShade', {
    signature: '(any) -> real',
    keeps: false,
    evaluate: ([f]: readonly Expression[]) => {
      ce.pushScope();
      try {
        ce.declare('kernelFn', { value: f });
        ce.declare('kernelX', 'integer');
        ce.declare('kernelY', 'integer');
        const call = ce.function('kernelFn', [
          ce.symbol('kernelX'),
          ce.symbol('kernelY'),
        ]);
        const glsl: any = compile(call, { to: 'glsl', references: true });
        host.shades.push({
          glsl,
          values: glsl.success ? glsl.readReferences(f) : {},
        });
      } finally {
        ce.popScope();
      }
      return ce.number(0);
    },
  });
  return host;
}

/** Run the tick function `source` for each of `ticks`, compiled or
 *  interpreted. */
function ticks(source: string, list: number[], compiled: boolean): Host {
  const host = engine();
  const frame = executeEpsil(host.ce, source).value;
  if (compiled) {
    const r = compile(frame, { fallback: false });
    expect(r.success).toBe(true);
    for (const t of list) (r.run as (t: number) => unknown)(t);
  } else
    for (const t of list)
      host.ce.function('Apply', [frame, host.ce.number(t)]).evaluate();
  return host;
}

const POINT =
  '(t: real) => do { let p = (cos(t), sin(t)); hostFill((x, y) => (x - p[1])^2 + (y - p[2])^2) }';

describe('CE-2066: A POINT AS A REFERENCE', () => {
  let warn: jest.SpyInstance;
  beforeAll(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterAll(() => warn.mockRestore());

  test('the witness: the callback compiles and gives the interpreter value', () => {
    const ce = new ComputeEngine();
    ce.declare('hostApply', {
      signature: '(any) -> real',
      keeps: false,
      evaluate: ([f]: readonly Expression[]) =>
        ce.function('Apply', [f, ce.number(1)]).evaluate(),
    });
    const f = executeEpsil(
      ce,
      '(t: real) => do { let p = (cos(t), sin(t)); hostApply((x: real) => x + p[1] + p[2]) }'
    ).value;
    const r: any = compile(f, { fallback: false });
    expect(r.success).toBe(true);
    for (const t of [0, 0.5, 2])
      expect(r.run(t)).toBeCloseTo(
        ce.function('Apply', [f, ce.number(t)]).N().re,
        12
      );
  });

  test.each([
    ['an interpreted callback', false],
    ['a compiled callback (a record of compiled code)', true],
  ])('%s: one compilation of the pixel loop', (_, compiled) => {
    const host = ticks(POINT, [1, 2, 3], compiled);
    expect(host.compiles).toHaveLength(1);
    expect(host.compiles[0].success).toBe(true);
    expect(
      host.compiles[0].references.map((r: any) => [r.name, r.kind, r.type])
    ).toEqual([['p', 'local', 'tuple<real, real>']]);
    expect(host.stale).toEqual([]);
    expect(host.sums).toHaveLength(3);
    for (const [c, i] of host.sums) expect(c).toBeCloseTo(i, 10);
    // The values change from tick to tick.
    expect(host.sums[0][0]).not.toBe(host.sums[1][0]);
  });

  test('a point of integers', () => {
    const host = ticks(
      '(t: integer) => do { let p: tuple<integer, integer> = (t, 2 * t); hostFill((x, y) => x * p[1] + y * p[2]) }',
      [1, 2],
      false
    );
    expect(host.compiles).toHaveLength(1);
    expect(host.compiles[0].references[0].type).toBe('tuple<integer, integer>');
    // The sum of x t + 2 y t over x, y in 0..3 is 72 t.
    expect(host.sums.map(([c]) => c)).toEqual([72, 144]);
    for (const [c, i] of host.sums) expect(c).toBe(i);
  });

  test('a point of another length is not of the type of the reference', () => {
    const host = ticks(
      '(t: real) => do { let p = if t > 1 { (t, 1, 2) } else { (t, 1) }; hostFill((x, y) => x + y + p[1]) }',
      [1, 2],
      false
    );
    expect(host.compiles).toHaveLength(1);
    expect(host.compiles[0].success).toBe(true);
    expect(host.sums).toHaveLength(1);
    expect(host.stale).toEqual(['p']);
  });

  test('a tuple that holds a string or a list is not a reference', () => {
    for (const local of ['let p = (t, "a")', 'let p = (t, [1, 2])']) {
      const host = ticks(
        `(t: real) => do { ${local}; hostFill((x, y) => x + y + p[1]) }`,
        [1],
        false
      );
      expect(host.compiles[0].success).toBe(false);
      expect(host.compiles[0].error).toMatch(/reads the local `p` of type/);
    }
  });

  test('a tuple type with named elements is not the type of a reference', () => {
    const ce = new ComputeEngine();
    const point = ce.function('Tuple', [ce.number(1), ce.number(2.5)]);
    const of = (t: string) => {
      const r = tupleReference(parseType(t), point);
      return r === undefined ? undefined : typeToString(r);
    };
    expect(of('tuple<number, number>')).toBe('tuple<real, real>');
    expect(of('tuple<x: real, y: real>')).toBeUndefined();
    expect(of('tuple<x: real, y: real> | tuple<real, real>')).toBeUndefined();
  });

  test('on glsl a tuple of more than 4 elements declines', () => {
    const host = ticks(
      '(t: real) => do { let p = (t, 1, 2, 3, 4); hostShade((x: real, y: real) => x * p[1] + y * p[5]) }',
      [1],
      true
    );
    expect(host.shades[0].glsl.success).toBe(false);
    expect(host.shades[0].glsl.error).toMatch(
      /`p`, a tuple of more than 4 elements, as a reference on the target glsl/
    );
  });

  test('on glsl a point is a vec2 uniform', () => {
    const host = ticks(
      '(t: real) => do { let p = (t / 10, 2 * t); hostShade((x: real, y: real) => x * p[1] + y * p[2]) }',
      [1, 2],
      true
    );
    expect(host.shades).toHaveLength(2);
    for (const { glsl } of host.shades) {
      expect(glsl.success).toBe(true);
      expect(
        glsl.references.map((r: any) => [r.name, r.kind, r.type, r.lowered])
      ).toEqual([['p', 'local', 'tuple<real, real>', 'vec2']]);
    }
    expect(host.shades[1].glsl.code).toBe(host.shades[0].glsl.code);
    expect(host.shades[0].values).toEqual({ p: [0.1, 2] });
    expect(host.shades[1].values).toEqual({ p: [0.2, 4] });
  });
});
