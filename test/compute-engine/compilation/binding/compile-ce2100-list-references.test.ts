/**
 * CE-2100: a list of real numbers, or of tuples of real numbers, is a
 * reference of the option `references` on the target `javascript`. A
 * pixel function that reads a list of moving points, made at each tick,
 * compiles its loop once: the code reads the list at each run, from
 * `readReferences(functionValue)` for a local, and from the definition for
 * a variable of the engine. A record of compiled code holds such a list.
 *
 * `hostFill(f)` compiles a row loop that calls the function value that it
 * received, as a host that fills a raster does, once for each function
 * literal (`functionLiteralKey()`), and runs it for each row.
 */

import { compile } from '../../../../src/compile';
import {
  ComputeEngine,
  StaleReferenceError,
  functionLiteralKey,
} from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

const N = 4;

type Fill = {
  ce: ComputeEngine;
  /** The compilations of the row loop. */
  compiles: any[];
  /** For each call of the host: the sum of the compiled rows and the
   *  interpreter's sum. */
  sums: [number, number][];
  /** The references that `readReferences()` refused. */
  stale: string[];
};

function engine(): Fill {
  const ce = new ComputeEngine();
  const fill: Fill = { ce, compiles: [], sums: [], stale: [] };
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
          fill.compiles.push(row);
          if (row.success) rows.set(key, row);
        }
        let values: Record<string, unknown>;
        try {
          values = row.readReferences(f);
        } catch (e) {
          if (!(e instanceof StaleReferenceError)) throw e;
          fill.stale.push(e.reference);
          return ce.number(0);
        }
        let compiled = 0;
        let interpreted = 0;
        for (let y = 0; y < N; y++) {
          compiled += row.run(y, values);
          interpreted += ce.function('Apply', [loop, ce.number(y)]).N().re;
        }
        fill.sums.push([compiled, interpreted]);
        return ce.number(compiled);
      } finally {
        ce.popScope();
      }
    },
  });
  return fill;
}

/** Run the tick function `source` for each of `ticks`, compiled or
 *  interpreted. */
function ticks(source: string, list: number[], compiled: boolean): Fill {
  const fill = engine();
  const frame = executeEpsil(fill.ce, source).value;
  if (compiled) {
    const r = compile(frame, { fallback: false });
    expect(r.success).toBe(true);
    for (const t of list) (r.run as (t: number) => unknown)(t);
  } else
    for (const t of list)
      fill.ce.function('Apply', [frame, fill.ce.number(t)]).evaluate();
  return fill;
}

const POINTS =
  '(t: real) => do { let sites = [(1 + cos(t), 2 + sin(t)), (3 - t / 10, 1)]; hostFill((x, y) => min((x - sites[1][1])^2 + (y - sites[1][2])^2, (x - sites[2][1])^2 + (y - sites[2][2])^2)) }';

const REALS =
  '(t: real) => do { let xs = [t, t / 2, 3]; hostFill((x, y) => x * xs[1] + y * xs[2] - xs[3]) }';

/** A list whose length changes with `t`. */
const LENGTHS =
  '(t: integer) => do { let xs = if t > 1 { [t, 1, 2] } else { [t, 5] }; hostFill((x, y) => x + y * xs[2] + length(xs)) }';

describe('CE-2100: A LIST AS A REFERENCE', () => {
  let warn: jest.SpyInstance;
  beforeAll(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterAll(() => warn.mockRestore());

  test.each([
    ['a list of points', POINTS, 'sites', 'list<tuple<real, real>>'],
    ['a list of reals', REALS, 'xs', 'list<real>'],
  ])(
    '%s, local of an interpreted function: one compilation',
    (_, source, name, type) => {
      const fill = ticks(source, [1, 2, 3], false);
      expect(fill.compiles).toHaveLength(1);
      expect(fill.compiles[0].success).toBe(true);
      expect(
        fill.compiles[0].references.map((r: any) => [
          r.name,
          r.kind,
          r.type,
          r.lowered,
        ])
      ).toEqual([[name, 'local', type, 'array']]);
      expect(fill.sums).toHaveLength(3);
      for (const [compiled, interpreted] of fill.sums)
        expect(compiled).toBeCloseTo(interpreted, 10);
      // The values change from tick to tick.
      expect(fill.sums[0][0]).not.toBe(fill.sums[1][0]);
    }
  );

  test.each([
    ['a list of points', POINTS],
    ['a list of reals', REALS],
  ])(
    '%s, local of a compiled function (a record of compiled code)',
    (_, source) => {
      const fill = ticks(source, [1, 2, 3], true);
      expect(fill.compiles).toHaveLength(1);
      expect(fill.compiles[0].success).toBe(true);
      for (const [compiled, interpreted] of fill.sums)
        expect(compiled).toBeCloseTo(interpreted, 10);
      expect(fill.sums[0][0]).not.toBe(fill.sums[1][0]);
    }
  );

  test('a list whose length changes: the code reads the length at each run', () => {
    const fill = ticks(LENGTHS, [1, 2, 3], false);
    expect(fill.compiles).toHaveLength(1);
    expect(fill.sums.map(([c]) => c)).toEqual([176, 96, 96]);
    for (const [compiled, interpreted] of fill.sums)
      expect(compiled).toBe(interpreted);
  });

  test('a variable of the engine that holds a list of points', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'let sites = [(0, 0), (1, 1)]\nlet kernel = (x: real, y: real) => (x - sites[2][1])^2 + y * sites[1][2]'
    );
    const loop = executeEpsil(
      ce,
      '(ky: integer) => do { let acc = 0; for kx in 0..3 { acc = acc + kernel(kx, ky) }; acc }'
    ).value;
    const deps = new Set<string>();
    const r: any = compile(loop, { references: true, symbolDeps: deps });
    expect(r.success).toBe(true);
    expect(r.references.map((x: any) => [x.name, x.kind, x.type])).toEqual([
      ['sites', 'variable', 'list<tuple<real, real>>'],
    ]);
    expect([...deps]).toEqual(['kernel']);
    const interpreted = () => ce.function('Apply', [loop, ce.number(2)]).N().re;
    expect(r.run(2)).toBe(interpreted());
    executeEpsil(ce, 'sites = [(0, 3), (2, 0), (5, 5)]');
    expect(r.run(2)).toBe(30);
    expect(r.run(2)).toBe(interpreted());
  });

  test('a list of tuples of another length is not of the type of the reference', () => {
    const fill = ticks(
      '(t: real) => do { let L = if t > 1 { [(t, 1)] } else { [(t, 1, 2)] }; hostFill((x, y) => x + y + L[1][1]) }',
      [1, 2],
      false
    );
    expect(fill.compiles).toHaveLength(1);
    expect(fill.compiles[0].success).toBe(true);
    expect(fill.sums).toHaveLength(1);
    expect(fill.stale).toEqual(['L']);
  });

  test('a list of lists in place of a list of points is not of the type of the reference', () => {
    const fill = ticks(
      '(t: real) => do { let L = if t > 1 { [[t, 1]] } else { [(t, 1)] }; hostFill((x, y) => x + y + L[1][1]) }',
      [1, 2],
      false
    );
    expect(fill.compiles).toHaveLength(1);
    expect(fill.compiles[0].success).toBe(true);
    expect(fill.sums).toHaveLength(1);
    expect(fill.stale).toEqual(['L']);
  });

  test('a list of points with coordinates of two numeric types', () => {
    const fill = ticks(
      '(t: real) => do { let L: list<tuple<number, integer>> = [(t / 10, 0), (t / 2, 1)]; hostFill((x, y) => x * L[1][1] + y * L[2][2]) }',
      [1, 2],
      false
    );
    expect(fill.compiles).toHaveLength(1);
    expect(fill.compiles[0].success).toBe(true);
    expect(fill.compiles[0].references[0].type).toBe('list<tuple<real, real>>');
    expect(fill.sums).toHaveLength(2);
    for (const [compiled, interpreted] of fill.sums)
      expect(compiled).toBeCloseTo(interpreted, 10);
  });

  test('a list that becomes empty is read', () => {
    const fill = ticks(
      '(t: real) => do { let xs = if t > 1 { [] } else { [t, 2] }; hostFill((x, y) => x + y + length(xs)) }',
      [1, 2],
      false
    );
    expect(fill.compiles).toHaveLength(1);
    expect(fill.stale).toEqual([]);
    expect(fill.sums).toHaveLength(2);
    for (const [compiled, interpreted] of fill.sums)
      expect(compiled).toBe(interpreted);
  });

  test('a list of lists, a list of strings and an empty list are not references', () => {
    for (const local of [
      'let L = [[t], [t, t]]',
      'let L = ["a", "b"]',
      'let L: list<real> = []',
    ]) {
      const fill = ticks(
        `(t: real) => do { ${local}; hostFill((x, y) => x + y + length(L)) }`,
        [1],
        false
      );
      expect(fill.compiles[0].success).toBe(false);
      expect(fill.compiles[0].error).toMatch(/reads the local `L` of type/);
    }
  });

  test('on glsl a list local declines and a list variable stays in the code', () => {
    const ce = new ComputeEngine();
    const results: any[] = [];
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
          results.push(compile(call, { to: 'glsl', references: true }));
        } finally {
          ce.popScope();
        }
        return ce.number(0);
      },
    });
    const frame = executeEpsil(
      ce,
      '(t: real) => do { let xs = [t, 2]; hostShade((x: real, y: real) => x + y * xs[1]) }'
    ).value;
    ce.function('Apply', [frame, ce.number(3)]).evaluate();
    expect(results[0].success).toBe(false);
    expect(results[0].error).toMatch(
      /`xs`, a list, as a reference on the target glsl/
    );

    executeEpsil(ce, 'let table = [1, 2, 3]\nlet shadeX: real = 0');
    const deps = new Set<string>();
    const r: any = compile(ce.box(['Multiply', 'shadeX', ['At', 'table', 2]]), {
      to: 'glsl',
      references: true,
      symbolDeps: deps,
    });
    expect(r.success).toBe(true);
    expect(r.references.map((x: any) => x.name)).toEqual(['shadeX']);
    expect([...deps]).toEqual(['table']);
  });
});
