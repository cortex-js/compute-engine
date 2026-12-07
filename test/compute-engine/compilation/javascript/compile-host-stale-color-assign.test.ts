/**
 * Compiled JavaScript and the state of the engine around a call of a
 * function of the host: the fetch of a stale array (CE-1986) and the
 * assignment of a colour variable (CE-1987).
 */
import { compile } from '../../../../src/compile';
import { ComputeEngine, isMutableArray } from '../../../../src/compute-engine';
import type { ArrayInterface, Expression } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

type Arr = Expression & ArrayInterface;
type Run = (...args: unknown[]) => unknown;

let ce: ComputeEngine;

beforeEach(() => {
  ce = new ComputeEngine();
});

/** The value of the Epsil program `source`, with no error. */
function epsil(source: string): Expression {
  const { value, diagnostics } = executeEpsil(ce, source);
  const errors = diagnostics.filter((d) => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map((d) => d.message).join());
  return value!;
}

/** The compiled function of the Epsil function literal `source`. */
function compiled(source: string): Run {
  const result = compile(epsil(source), {
    to: 'javascript',
    fallback: false,
  });
  expect(result.success).toBe(true);
  return result.run as Run;
}

describe('CE-1986: A HOST CALL WITH A STALE ARRAY', () => {
  /** A board of 2 cells of `cell` in a named tuple, and a host function
   *  `touch(board)` that marks the cells stale with the bytes `device`. The
   *  fetch counts its calls. */
  function setup(cell: 'Pixel' | 'color' | 'Byte', device: number[]) {
    epsil(`type alias Byte = integer<0..255>
type Pixel = tuple<r: Byte, g: Byte, b: Byte, a: Byte>`);
    const size = cell === 'Byte' ? 2 : 8;
    const cells = ce.array(new Uint8Array(size), cell) as Arr;
    const fetch = jest.fn((a: ArrayInterface) => {
      (a.cells as Uint8Array).set(device);
    });
    ce.declare('touch', {
      signature: '(any) -> integer',
      evaluate: (_ops, { engine }) => {
        cells.markStale(fetch);
        return engine.number(0);
      },
    });
    ce.assign('cells', cells as never);
    epsil(`type Board = tuple<width: integer, pixels: array<${cell}>>
let board = Board(2, cells)`);
    return { cells, fetch };
  }

  test.each(['Pixel', 'color', 'Byte'] as const)(
    'code that reads no cell runs no fetch (array<%s>)',
    (cell) => {
      const { cells, fetch } = setup(
        cell,
        cell === 'Byte' ? [7, 8] : [1, 2, 3, 4, 5, 6, 7, 8]
      );
      const tick = compiled(
        '(t: real) => do { touch(board); touch(board); 0 }'
      );
      expect(tick(0)).toBe(0);
      expect(tick(1)).toBe(0);
      expect(fetch).toHaveBeenCalledTimes(0);
      expect(cells.stale).toBe(true);
      // The next access of the cells, in the interpreter, runs the fetch.
      expect(ce.box(['At', 'cells', 2]).evaluate().valueOf()).toEqual(
        cell === 'Byte' ? 8 : expect.anything()
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(cells.stale).toBe(false);
    }
  );

  test('a cell read after the host call runs the fetch once', () => {
    const { fetch } = setup('Byte', [30, 40]);
    const run = compiled(
      '(i: integer) => do { touch(board); board.pixels[i] }'
    );
    expect(run(2)).toBe(40);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('a cell read in a loop that calls the host sees each fetch', () => {
    const { fetch } = setup('Byte', [30, 40]);
    const run = compiled(
      '(n: integer) => do { let s = 0; for k in 1..n { s = s + board.pixels[1]; touch(board) }; s + board.pixels[2] }'
    );
    // The first read sees 0, the next ones the device byte 30.
    expect(run(3)).toBe(0 + 30 + 30 + 40);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  test('a cell read in a later run() of another function sees the fetch', () => {
    const { fetch } = setup('Byte', [30, 40]);
    const tick = compiled('(t: real) => do { touch(board); 0 }');
    const read = compiled('(i: integer) => board.pixels[i]');
    expect(tick(0)).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(0);
    expect(read(1)).toBe(30);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('a store after the host call runs the fetch first', () => {
    const { cells, fetch } = setup('Byte', [30, 40]);
    const run = compiled(
      '(v: integer) => do { touch(board); board.pixels[1] = v; 0 }'
    );
    expect(run(9)).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(Array.from(cells.cells as Uint8Array)).toEqual([9, 40]);
  });

  test('an array of the engine given to the host stays stale', () => {
    const { cells, fetch } = setup('Byte', [30, 40]);
    const tick = compiled('(t: real) => do { touch(board); touch(board); t }');
    expect(tick(2)).toBe(2);
    expect(fetch).toHaveBeenCalledTimes(0);
    expect(isMutableArray(cells)).toBe(true);
    expect(Array.from(cells.cells as Uint8Array)).toEqual([30, 40]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('a name whose value is the array, given to the host, runs no fetch', () => {
    // `cells` is a name of the program that the code reads again after each
    // call of the host (`Assigned.read`).
    const { cells, fetch } = setup('Byte', [30, 40]);
    const tick = compiled('(t: real) => do { touch(cells); touch(cells); 0 }');
    expect(tick(0)).toBe(0);
    expect(tick(1)).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(0);
    expect(cells.stale).toBe(true);
  });

  test('a name whose value is the array, read after the host call, fetches', () => {
    const { fetch } = setup('Byte', [30, 40]);
    const run = compiled(
      '(i: integer) => do { touch(cells); touch(cells); cells[i] }'
    );
    expect(run(2)).toBe(40);
    expect(fetch).toHaveBeenCalled();
    const calls = fetch.mock.calls.length;
    expect(run(1)).toBe(30);
    expect(fetch.mock.calls.length).toBeGreaterThan(calls);
  });
});

describe('CE-1987: AN ASSIGNMENT OF A COLOUR VARIABLE', () => {
  /** The value of `tint` after a call of the function `(t: real) => do {
   *  body }` with the argument `t`, interpreted and compiled, from the
   *  value `init`, with the value of the call: each a fresh engine. */
  function both(init: string, body: string, t: number, setup?: () => void) {
    const results: { value: unknown; tint: unknown }[] = [];
    for (const mode of ['interpreted', 'compiled'] as const) {
      ce = new ComputeEngine();
      setup?.();
      epsil(`let tint = ${init}`);
      const fn = epsil(`(t: real) => do { ${body} }`);
      const value =
        mode === 'interpreted'
          ? ce.function('Apply', [fn, ce.number(t)]).N().re
          : (() => {
              const result = compile(fn, { to: 'javascript', fallback: false });
              expect(result.success).toBe(true);
              return (result.run as Run)(t);
            })();
      results.push({ value, tint: ce.box('tint').evaluate().N().json });
    }
    return results;
  }

  /** `a` and `b` are the same MathJSON within 1e-12 for each number. */
  function close(a: unknown, b: unknown): void {
    if (typeof a === 'number') {
      expect(typeof b).toBe('number');
      expect(Math.abs(a - (b as number))).toBeLessThan(1e-12);
      return;
    }
    if (Array.isArray(a)) {
      expect(Array.isArray(b)).toBe(true);
      expect((b as unknown[]).length).toBe(a.length);
      a.forEach((x, k) => close(x, (b as unknown[])[k]));
      return;
    }
    if (typeof a === 'object' && a !== null && 'num' in a) {
      close(Number((a as { num: string }).num), b);
      return;
    }
    expect(b).toEqual(a);
  }

  test.each([
    ['rgb(0, 0, 0)', 'tint = rgb255(t / 16, 10, 20); 0'],
    ['rgb(0, 0, 0)', 'tint = hsl(t, 0.5, 0.5); 0'],
    ['rgb(0, 0, 0)', 'tint = rgb(0.1, 0.2, 0.3, 0.5); 0'],
    ['hsl(120, 0.5, 0.5)', 'tint = rgb255(t, 10, 20); tint.r'],
    ['rgb(0.5, 0.5, 0.5)', 'tint = rgb(tint.r / 2, 0, 0); 0'],
    ['oklch(0.5, 0.1, 30)', 'tint = oklch(0.6, 0.1, t); tint.l'],
  ])('let tint = %s; %s', (init, body) => {
    const [interpreted, compiledResult] = both(init, body, 40);
    close(interpreted.value, compiledResult.value);
    close(interpreted.tint, compiledResult.tint);
  });

  test('a host function reads the colour that the code assigned', () => {
    const setup = () =>
      ce.declare('peek', {
        signature: '() -> real',
        evaluate: (_ops, { engine }) =>
          engine.box(['Field', 'tint', "'r'"]).evaluate(),
      });
    const [interpreted, compiledResult] = both(
      'rgb(0, 0, 0)',
      'tint = rgb(t / 100, 0, 0); peek()',
      40,
      setup
    );
    expect(compiledResult.value).toBeCloseTo(0.4, 12);
    close(interpreted.value, compiledResult.value);
    close(interpreted.tint, compiledResult.tint);
  });

  test('the code reads the colour that a host function assigned', () => {
    const setup = () =>
      ce.declare('paint', {
        signature: '() -> real',
        evaluate: (_ops, { engine }) => {
          engine.assign('tint', engine.box(['Hsl', 0, 1, 0.5]));
          return engine.number(0);
        },
      });
    const [interpreted, compiledResult] = both(
      'rgb(0, 0, 0)',
      'tint = rgb(0.1, 0, 0); paint(); tint = rgb(tint.r / 2, 0, 0); tint.r',
      1,
      setup
    );
    expect(compiledResult.value).toBeCloseTo(0.5, 12);
    close(interpreted.value, compiledResult.value);
    close(interpreted.tint, compiledResult.tint);
  });

  test('the code reads a colour that a host function assigned unevaluated', () => {
    const setup = () =>
      ce.declare('paint', {
        signature: '() -> real',
        evaluate: (_ops, { engine }) => {
          engine.assign('tint', engine.box(['Rgb255', 255, 0, 0]));
          return engine.number(0);
        },
      });
    const [interpreted, compiledResult] = both(
      'rgb(0, 0, 0)',
      'tint = rgb(0.1, 0, 0); paint(); tint = rgb(tint.r / 2, 0, 0); tint.r',
      1,
      setup
    );
    expect(compiledResult.value).toBeCloseTo(0.5, 12);
    close(interpreted.value, compiledResult.value);
    close(interpreted.tint, compiledResult.tint);
  });

  test('a write of the value that the code read declines', () => {
    epsil('let tint = hsl(120, 0.5, 0.5)');
    // The interpreter keeps `Hsl` where the branch is not taken; the code
    // reads the colour in sRGB.
    const fn = epsil(
      '(t: real) => do { if (t > 1) { tint = rgb255(t, 10, 20) }; 0 }'
    );
    expect(() => compile(fn, { to: 'javascript', fallback: false })).toThrow(
      /an assignment of `tint`, of type `color`/
    );
  });
});
