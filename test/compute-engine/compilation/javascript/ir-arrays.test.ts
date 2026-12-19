/**
 * The mutable arrays of the engine (`array<T>`, a `BoxedArray`) in compiled
 * JavaScript (`docs/plans/2026-11-25-mutable-arrays-spec.md`, section 10;
 * `src/compute-engine/compilation/ir/lower-arrays.ts`): the compiled halves
 * of the acceptance cases 3a, 4a, 5, 8, 9, 10 and 14. Each value is
 * compared with the interpreter's where both have one.
 */

import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import type { Expression } from '../../../../src/compute-engine.js';
import type { ArrayInterface } from '../../../../src/compute-engine/types-expression.js';
import { isFunction, isMutableArray } from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { peekNextSerial } from '../../../../src/compute-engine/boxed-expression/boxed-object.js';
import { implicitCompile } from '../../../../src/compute-engine/implicit-compile.js';
import { executeEpsil } from '../../../../src/epsil.js';
import { createJavaScriptRuntime } from '../../../../src/runtime.js';

type Run = (...args: unknown[]) => unknown;
type Arr = Expression & ArrayInterface;

const PRELUDE = `type alias Byte = integer<0..255>
type Pixel = tuple<r: Byte, g: Byte, b: Byte, a: Byte>
type Raster = tuple<width: integer, height: integer, pixels: array<Byte>>
`;

/** An engine with the host function `draw`, which records its argument,
 *  and the definitions of `source`. */
function engine(source: string) {
  const ce = new ComputeEngine();
  const drawn: Expression[] = [];
  ce.declare('draw', {
    signature: '(any) -> nothing',
    evaluate: (ops) => {
      drawn.push(ops[0]);
      return ce.symbol('Nothing');
    },
  });
  const program = executeEpsil(ce, PRELUDE + source);
  const errors = program.diagnostics.filter((d) => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map((d) => d.message).join());
  return { ce, drawn };
}

const fn = (ce: ComputeEngine, name: string) => ce.box(name).evaluate();

function compiled(ce: ComputeEngine, name: string) {
  const result = compile(fn(ce, name), { to: 'javascript', fallback: false });
  expect(result.success).toBe(true);
  return { result, run: result.run as Run };
}

function array(ce: ComputeEngine, name: string): Arr {
  const a = ce.box(name).evaluate();
  if (!isMutableArray(a)) throw new Error(`${name} is not an array`);
  return a;
}

const cells = (ce: ComputeEngine, name: string): number[] =>
  Array.from(array(ce, name).cells as ArrayLike<number>);

/** The number of the interpreter's value of `f(args)`. */
const interpreted = (ce: ComputeEngine, f: string, ...args: number[]) =>
  ce.box([f, ...args]).evaluate().re;

/** The message of the decline of the compilation of `name`. */
function declined(ce: ComputeEngine, name: string): string {
  const result = compile(fn(ce, name), { to: 'javascript' });
  expect(result.success).toBe(false);
  return result.diagnostic?.message ?? '';
}

describe('THE INDEX (acceptance 5)', () => {
  const source = `let a = arrayFrom([10, 20, 30], "Byte")
let x = arrayFrom([0.5, 1.5, 2.5], "real")
let s = arrayFrom([-5, 7, -9], "integer<-300..300>")
let rd = (i: real) => a[i]
let rn = (i: integer) => a[i]
let rx = (i: real) => x[i]
let rs = (i: integer) => s[i] * 2
let wr = (i: integer, v: integer) => do { a[i] = v; a[i] }
let wq = (i: real, v: integer) => do { a[i] = v; 0 }
`;

  test.each([1, 2, 3, -1, -3, 0, 4, -4, 1.5, -0.5, NaN])(
    'a[%p] is the cell or NaN, as in the interpreter',
    (i) => {
      const { ce } = engine(source);
      const run = compiled(ce, 'rd').run;
      expect(run(i)).toEqual(interpreted(ce, 'rd', i));
      expect(compiled(ce, 'rx').run(i)).toEqual(interpreted(ce, 'rx', i));
      if (Number.isInteger(i)) {
        expect(compiled(ce, 'rn').run(i)).toEqual(interpreted(ce, 'rn', i));
        expect(compiled(ce, 'rs').run(i)).toEqual(interpreted(ce, 'rs', i));
      }
    }
  );

  test('a[0], a[n + 1] and a[1.5] are NaN as the result of the function', () => {
    const { ce } = engine(source);
    const run = compiled(ce, 'rd').run;
    for (const i of [0, 4, 1.5]) {
      expect(run(i)).toBeNaN();
      expect(interpreted(ce, 'rd', i)).toBeNaN();
    }
  });

  test('a[-1] = v stores to the last cell, in both runs', () => {
    const { ce } = engine(source);
    expect(compiled(ce, 'wr').run(-1, 7)).toBe(7);
    expect(cells(ce, 'a')).toEqual([10, 20, 7]);
    const ref = engine(source).ce;
    expect(interpreted(ref, 'wr', -1, 7)).toBe(7);
    expect(cells(ref, 'a')).toEqual([10, 20, 7]);
  });

  test('a store at an index that names no cell stores nothing (decision C2)', () => {
    const { ce } = engine(source);
    const run = compiled(ce, 'wq').run;
    for (const i of [0, 4, -4, 1.5]) run(i, 99);
    expect(cells(ce, 'a')).toEqual([10, 20, 30]);
    // The interpreter's value there is the error `out-of-range`.
    expect(ce.box(['wq', 0, 99]).evaluate().toString()).toMatch(/out-of-range/);
  });

  test('a value outside the cell type is stored as JavaScript stores it', () => {
    const { ce } = engine(`${source}
let w3 = (v: integer) => do { a[1] = v; 0 }`);
    compiled(ce, 'w3').run(300);
    expect(cells(ce, 'a')[0]).toBe(300 % 256);
  });
});

describe('TUPLE CELLS (acceptance 3a)', () => {
  const source = `let px = arrayFrom(repeat(Pixel(0, 0, 0, 0), 3), "Pixel")
let st = (i: integer) => do { px[i] = Pixel(1, 2, 3, 4); px[i].g }
let eq = (i: integer) => px[i] == Pixel(1, 2, 3, 4)
let whole = (i: integer) => px[i]
let blue = (i: real) => px[i].b
let sum4 = (i: integer) => do { let p = px[i]; p.r + p.g + p.b + p.a }
`;

  test('a store writes the four bytes, and a field read is one byte', () => {
    const { ce } = engine(source);
    expect(compiled(ce, 'st').run(2)).toBe(2);
    expect(cells(ce, 'px')).toEqual([0, 0, 0, 0, 1, 2, 3, 4, 0, 0, 0, 0]);
    const ref = engine(source).ce;
    expect(interpreted(ref, 'st', 2)).toBe(2);
    expect(cells(ref, 'px')).toEqual(cells(ce, 'px'));
  });

  test('a cell equals a constant pixel, in both runs', () => {
    const { ce } = engine(source);
    compiled(ce, 'st').run(2);
    const run = compiled(ce, 'eq').run;
    expect([run(1), run(2), run(-2)]).toEqual([false, true, true]);
    const ref = engine(source).ce;
    ref.box(['st', 2]).evaluate();
    expect(
      ['eq', 1, 2, -2].slice(1).map((i) => ref.box(['eq', i]).evaluate().json)
    ).toEqual(['False', 'True', 'True']);
  });

  test('the read of a cell is the tuple, a tuple of NaN out of range', () => {
    const { ce } = engine(source);
    compiled(ce, 'st').run(1);
    const run = compiled(ce, 'whole').run;
    expect(run(1)).toEqual({ r: 1, g: 2, b: 3, a: 4 });
    expect(ce.box(['whole', 1]).evaluate().json).toEqual(['Pixel', 1, 2, 3, 4]);
    const out = run(0) as Record<string, number>;
    expect(Object.values(out).every(Number.isNaN)).toBe(true);
    expect(ce.box(['whole', 0]).evaluate().json).toEqual([
      'Tuple',
      'NaN',
      'NaN',
      'NaN',
      'NaN',
    ]);
  });

  test('an element of a cell at an index on the real lane', () => {
    const { ce } = engine(source);
    compiled(ce, 'st').run(3);
    const run = compiled(ce, 'blue').run;
    for (const i of [3, -1, 1, 0, 4, 2.5])
      expect(run(i)).toEqual(interpreted(ce, 'blue', i));
    expect(compiled(ce, 'sum4').run(3)).toBe(10);
    expect(interpreted(ce, 'sum4', 3)).toBe(10);
  });

  test('a read of one element reads one byte, and a store builds no tuple', () => {
    const { ce } = engine(source);
    const { result } = compiled(ce, 'st');
    expect(result.code.match(/_cells\[/g)).toHaveLength(5);
    expect(result.code).not.toMatch(/\[1, 2, 3, 4\]/);
  });
});

describe('A RANGE OR A LIST AS THE INDEX (acceptance 4a)', () => {
  const source = `let a = arrayFrom([10, 20, 30, 40, 50], "Byte")
let r1 = () => a[2..4]
let r2 = () => a[[1, 3, 5]]
let r3 = () => a[4..7]
let r4 = () => a[4..2]
let r5 = () => a[[true, false, true]]
let r6 = () => do { let s = a[2..4]; a[2] = 99; s }
let r7 = () => listFrom(a)
let r8 = () => sum(listFrom(a)) + length(a)
`;

  test.each(['r1', 'r2', 'r3', 'r4', 'r5', 'r7', 'r8'])(
    '%s gives the list of the interpreter',
    (name) => {
      const { ce } = engine(source);
      const got = compiled(ce, name).run();
      const want = ce.box([name]).evaluate();
      expect(JSON.stringify(got)).toEqual(
        JSON.stringify(
          want.operator === 'List' ? want.ops.map((x) => x.re) : want.re
        )
      );
    }
  );

  test('the values of the ranges', () => {
    const { ce } = engine(source);
    expect(compiled(ce, 'r1').run()).toEqual([20, 30, 40]);
    expect(compiled(ce, 'r2').run()).toEqual([10, 30, 50]);
    expect(compiled(ce, 'r3').run()).toEqual([40, 50, NaN, NaN]);
    expect(compiled(ce, 'r4').run()).toEqual([]);
    const backwards = compile(
      ce.box(['Function', ['At', 'a', ['Range', 4, 2]]]),
      {
        to: 'javascript',
        fallback: false,
      }
    );
    expect((backwards.run as Run)()).toEqual([40, 30, 20]);
  });

  test('a later store does not change a list read before it', () => {
    const { ce } = engine(source);
    expect(compiled(ce, 'r6').run()).toEqual([20, 30, 40]);
    expect(cells(ce, 'a')[1]).toBe(99);
  });

  test('a range as the index of tuple cells declines', () => {
    const { ce } =
      engine(`let px = arrayFrom(repeat(Pixel(0, 0, 0, 0), 3), "Pixel")
let f = () => px[1..2]`);
    expect(declined(ce, 'f')).toMatch(
      /a range or a list as the index of an array of tuple cells/
    );
  });
});

describe('ONE STORAGE (acceptance 9)', () => {
  const source = `let board = arrayFrom(repeat(0, 4), "Byte")
let other = arrayFrom(repeat(0, 4), "Byte")
let put = (i: integer, v: integer) => do { board[i] = v; 0 }
let putDraw = (i: integer, v: integer) => do { board[i] = v; draw(1) }
`;

  test('a compiled store is the cell of the engine, with no copy', () => {
    const { ce } = engine(source);
    const before = array(ce, 'board').cells;
    const { result, run } = compiled(ce, 'put');
    expect(result.arrays).toEqual(['board']);
    expect(result.symbolDeps ?? []).not.toContain('board');
    run(2, 7);
    expect(ce.box(['At', 'board', 2]).evaluate().re).toBe(7);
    expect(array(ce, 'board').cells).toBe(before);
    expect(Array.from(before)).toEqual([0, 7, 0, 0]);
  });

  test('an interpreted assignment of the name is seen by the next call', () => {
    const { ce } = engine(source);
    const run = compiled(ce, 'put').run;
    run(1, 5);
    ce.box(['Assign', 'board', 'other']).evaluate();
    run(1, 6);
    expect(cells(ce, 'other')).toEqual([6, 0, 0, 0]);
    expect(cells(ce, 'board')).toEqual([6, 0, 0, 0]);
    expect(array(ce, 'board')).toBe(array(ce, 'other'));
  });

  test('a name that holds no array of the cell type throws a TypeError', () => {
    // A name declared `any`, so that the interpreter assigns it an array of
    // another cell type.
    const { ce } = engine(`let board: any = arrayFrom(repeat(0, 4), "Byte")
let put = (i: integer, v: integer) => do { board[i] = v; 0 }
let wide = arrayFrom(repeat(0, 4), "real")`);
    const run = compiled(ce, 'put').run;
    ce.box(['Assign', 'board', 'wide']).evaluate();
    expect(() => run(1, 1)).toThrow(/board.*array<integer<0..255>>/);
  });

  test('the state event is registered before the host function runs, and at the return', () => {
    const { ce, drawn } = engine(source);
    const run = compiled(ce, 'putDraw').run;
    const epoch = ce._objectStoreEpoch;
    const events = jest.spyOn(ce, '_noteStateEvent');
    let seen = -1;
    // The epoch that the host function sees when it runs.
    const draw = ce.lookupDefinition('draw') as {
      operator: { evaluate: unknown };
    };
    const evaluate = draw.operator.evaluate as (...a: unknown[]) => unknown;
    draw.operator.evaluate = (...a: unknown[]) => {
      seen = ce._objectStoreEpoch;
      return evaluate(...a);
    };
    run(1, 3);
    expect(seen).toBe(epoch + 1);
    expect(drawn).toHaveLength(1);
    expect(ce._objectStoreEpoch).toBe(epoch + 2);
    const stores = events.mock.calls.filter(
      (c) => c[0].kind === 'object-store'
    );
    expect(stores).toHaveLength(2);
  });

  test('a unit that only reads registers no event', () => {
    const { ce } = engine(`${source}
let get = (i: integer) => board[i]`);
    const run = compiled(ce, 'get').run;
    const epoch = ce._objectStoreEpoch;
    run(1);
    expect(ce._objectStoreEpoch).toBe(epoch);
  });
});

describe('THE VERSION AND THE CACHES (acceptance 8)', () => {
  test('a memoized pure function gives the new cell after a compiled store', () => {
    const { ce } = engine(`let a = arrayFrom([1, 2, 3], "Byte")
function first(x) { x[1] }
let put = (v: integer) => do { a[1] = v; 0 }`);
    const a = array(ce, 'a');
    expect(ce.box(['first', 'a']).evaluate().re).toBe(1);
    expect(ce.box(['first', 'a']).evaluate().re).toBe(1);
    const version = a.version;
    compiled(ce, 'put').run(9);
    expect(a.version).toBeGreaterThan(version);
    expect(ce.box(['first', 'a']).evaluate().re).toBe(9);
  });
});

describe('THE HOST (acceptance 10)', () => {
  test('a compiled draw(image(r)) passes the array by reference', () => {
    const { ce, drawn } =
      engine(`let scr = Raster(2, 2, arrayFrom(repeat(0, 4), "Byte"))
function image(r) { Raster(r.width, r.height, r.pixels) }
let frame = (t: real) => draw(image(scr))`);
    const { result, run } = compiled(ce, 'frame');
    expect(result.symbolDeps ?? []).not.toContain('pixels');
    run(0);
    expect(drawn).toHaveLength(1);
    const figure = drawn[0];
    expect(figure.operator).toBe('Raster');
    const pixels = ce.box(['Field', 'scr', { str: 'pixels' }]).evaluate();
    expect(figure.ops[2]).toBe(pixels);
    // The interpreter passes the same array.
    ce.box(['frame', 0]).evaluate();
    expect(drawn[1].ops[2]).toBe(pixels);
  });

  test('an array argument of a host function is the engine array', () => {
    const { ce, drawn } = engine(`let a = arrayFrom([1, 2], "Byte")
let f = (t: real) => do { a[1] = 5; draw(a) }`);
    compiled(ce, 'f').run(0);
    expect(drawn[0]).toBe(array(ce, 'a'));
  });
});

describe('THE ENTRY AND THE RESULT', () => {
  test('a parameter declared array<T> takes the engine array, checked once per call', () => {
    const { ce } = engine(`let a = arrayFrom([1, 2, 3], "Byte")
let b = arrayFrom([1, 2, 3], "real")
let f = (x: array<Byte>, i: integer) => do { x[i] += 3; x[i] }`);
    const run = compiled(ce, 'f').run;
    expect(run(array(ce, 'a'), 2)).toBe(5);
    expect(cells(ce, 'a')).toEqual([1, 5, 3]);
    expect(() => run(array(ce, 'b'), 2)).toThrow(TypeError);
    expect(() => run([1, 2, 3], 2)).toThrow(
      /argument 1 was compiled as an `array<integer<0..255>>`/
    );
    const unchecked = compile(fn(ce, 'f'), {
      to: 'javascript',
      fallback: false,
      entryChecks: false,
    });
    expect((unchecked.run as Run)(array(ce, 'a'), 1)).toBe(4);
  });

  test('an input declared array<T> with no value', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'array<integer<0..255>>');
    ce.declare('i', 'integer');
    const result = compile(ce.box(['Add', ['At', 'A', 'i'], 1]), {
      to: 'javascript',
      fallback: false,
    });
    expect(result.freeSymbols).toEqual(['A', 'i']);
    expect(result.freeSymbolTypes?.A.lowered).toBe('mutable-array');
    const a = ce
      .box(['ArrayFrom', ['List', 4, 5], { str: 'integer<0..255>' }])
      .evaluate();
    expect((result.run as Run)({ A: a, i: 2 })).toBe(6);
    expect(() => (result.run as Run)({ A: [4, 5], i: 2 })).toThrow(TypeError);
  });

  test('the code is not shippable, load() refuses it, and the engine interprets it', () => {
    const { ce } = engine(`let a = arrayFrom([1, 2, 3], "Byte")
let f = (i: integer) => a[i]
let g = (x: array<Byte>, i: integer) => x[i]`);
    const runtime = createJavaScriptRuntime();
    for (const name of ['f', 'g']) {
      const { result } = compiled(ce, name);
      expect(result.shippable).toBe(false);
      expect(() => runtime.load(result as never)).toThrow();
      expect(implicitCompile(ce, fn(ce, name), 'map')).toBeUndefined();
    }
    expect(compiled(ce, 'g').result.arrays).toEqual([]);
  });

  test('ArrayFrom evaluates a random Repeat once per cell, including none for an empty array', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    const draws = ce.box([
      'WithRandomSeed',
      3,
      ['ListFrom', ['ArrayFrom', ['Repeat', ['Random'], 'n'], "'real'"]],
    ]);
    const run = compile(draws, { to: 'javascript', fallback: false }).run!;
    const expected = draws.subs({ n: 4 }).evaluate();
    expect(run({ n: 4 })).toEqual([...expected.each()].map((x) => x.re));
    const after = ce.box([
      'WithRandomSeed',
      3,
      [
        'Tuple',
        ['Length', ['ArrayFrom', ['Repeat', ['Random'], 'n'], "'real'"]],
        ['Random'],
      ],
    ]);
    const next = compile(after, { to: 'javascript', fallback: false }).run!;
    const first = ce.box(['WithRandomSeed', 3, ['Random']]).evaluate().re;
    expect(next({ n: 0 })).toEqual([0, first]);
  });

  test('an element of a gather constructs its source array once', () => {
    const ce = new ComputeEngine();
    ce.declare('i', 'integer');
    const expr = ce.box([
      'WithRandomSeed',
      3,
      [
        'At',
        [
          'At',
          ['ArrayFrom', ['List', ['Random'], 5], "'real'"],
          ['Range', 1, 2],
        ],
        'i',
      ],
    ]);
    const expected = expr.subs({ i: 1 }).evaluate().re;
    let created = 0;
    ce.arrayCreated = () => {
      created++;
    };
    const result = compile(expr, { to: 'javascript', fallback: false });
    expect(result.run!({ i: 1 })).toBe(expected);
    expect(created).toBe(1);
  });

  test('ArrayFrom of compiled code is the engine construction', () => {
    const { ce } =
      engine(`let f = (n: integer) => do { let z = arrayFrom(repeat(5, n), "Byte"); z[2] = 9; z[1] + z[2] + length(z) }
let g = (n: integer) => do { let z = arrayFrom([1, 2, n], "Byte"); let y = arrayFrom(z); y[1] = 7; z[1] + y[1] + y[3] }`);
    const created: Expression[] = [];
    const asked: number[][] = [];
    ce.arrayCreated = (a) => void created.push(a);
    ce.arrayAllocation = (count, bytes) => (asked.push([count, bytes]), true);
    expect(compiled(ce, 'f').run(3)).toBe(17);
    expect(interpreted(ce, 'f', 3)).toBe(17);
    expect(compiled(ce, 'g').run(4)).toBe(12);
    expect(interpreted(ce, 'g', 4)).toBe(12);
    expect(created.length).toBe(6);
    expect(asked[0]).toEqual([3, 1]);
    ce.arrayAllocation = () => false;
    expect(() => compiled(ce, 'f').run(3)).toThrow(/array-allocation-refused/);
  });

  // CE-3228: the source is a value, so the construction fills the storage
  // and makes no list of the cells, which took about 0.3 ms for 1,000 cells.
  test('ArrayFrom of a Repeat fills the storage with no list of the cells', () => {
    const ce = new ComputeEngine();
    const program = executeEpsil(
      ce,
      'function mk(n: integer) -> integer { let a = arrayFrom(repeat(0, n), "integer<0..32767>"); a[1] = 5; a[1] }'
    );
    expect(program.diagnostics.filter((d) => d.severity === 'error')).toEqual(
      []
    );
    const run = compile(ce.box(['mk', 'n']), {
      to: 'javascript',
      fallback: false,
    }).run as (vars: { n: number }) => unknown;
    const fn = jest.spyOn(ce, '_fn');
    expect(run({ n: 1000 })).toBe(5);
    const listed = fn.mock.calls.filter(
      ([name, ops]) => name === 'List' && ops.length > 1
    );
    fn.mockRestore();
    expect(listed).toEqual([]);
    expect(interpreted(ce, 'mk', 1000)).toBe(5);
  });

  describe('private real cell recurrences', () => {
    function scan(seed: string, body: string, range = '2..n') {
      const { ce } = engine(`let f = (n: integer) => do {
        let a = arrayFrom(repeat(0.0, n), "real")
        a[${seed}] = 3
        for k in ${range} { ${body} }
        listFrom(a)
      }`);
      return { ce, ...compiled(ce, 'f') };
    }

    test('forward and backward scans keep the stored cells across chunks', () => {
      const forward = scan('1', 'a[k] = a[k - 1] + 2');
      const reverse = scan('n', 'a[k] = a[k + 1] + 2', 'Range(n - 1, 1, -1)');
      for (const { result, run } of [forward, reverse]) {
        expect(result.code).toContain('_prev_boxed');
        expect(result.code).toMatch(/return v\d+\._cells;/);
        const first = run(3) as number[];
        expect(Array.isArray(first)).toBe(true);
        first[1] = 91;
        expect((run(3) as number[])[1]).toBe(5);
        expect(first[1]).toBe(91);
      }
      for (const n of [1, 2, 2051]) {
        const expected = Array.from({ length: n }, (_, k) => 3 + 2 * k);
        expect(forward.run(n)).toEqual(expected);
        expect(reverse.run(n)).toEqual(expected.reverse());
      }
      expect(() =>
        forward.ce.withStepBudget({ steps: 1 }, () => forward.run(4097))
      ).toThrow(/step/i);
    });

    test.each([
      ['1', '2..n', 'k - 1', [3, 5, 7], [10, 20, 22]],
      ['n', 'Range(n - 1, 1, -1)', 'k + 1', [7, 5, 3], [22, 20, 30]],
    ] as const)('a late hook can change the preceding cell in %s / %s', (
      seed, range, previous, plain, hooked
    ) => {
      const { ce } = engine('');
      let saved: Arr | undefined;
      ce.declare('touchCell', {
        signature: '(integer) -> nothing',
        evaluate: ([k]) => {
          saved?._store(k.re, ce.number(10 * k.re));
          return ce.symbol('Nothing');
        },
      });
      executeEpsil(ce, `let f = (n: integer) => do {
        let a = arrayFrom(repeat(0.0, n), "real")
        a[${seed}] = 3
        for k in ${range} { touchCell(${previous}); a[k] = a[${previous}] + 2 }
        listFrom(a)
      }`);
      const { result, run } = compiled(ce, 'f');
      expect(result.code).toContain('_prev_boxed');
      expect(run(3)).toEqual(plain);
      ce.arrayCreated = (a) => void (saved = a);
      const snapshot = run(3);
      expect(Array.isArray(snapshot)).toBe(true);
      saved!._store(1, ce.number(91));
      expect(snapshot).toEqual(hooked);
      ce.arrayCreated = undefined;
      expect(run(3)).toEqual(plain);
    });

    function repeated(seed: string, size = 'n') {
      const { ce } = engine(`function step(m: integer, x: real) -> real {
        let a = arrayFrom(repeat(0.0, m), "real")
        a[1] = ${seed}
        for k in 2..m { a[k] = a[k - 1] + 1 }
        a[m]
      }
      let f = (n: integer) => do {
        let sum = 0.0
        for j in 1..n { sum = sum + step(${size}, j) }
        sum
      }`);
      return { ce, ...compiled(ce, 'f') };
    }

    test('scratch for repeated scans respects length and late hooks', () => {
      const { ce, result, run } = repeated('x');
      expect(result.code).toContain('_scratch');
      const serial = peekNextSerial(ce);
      expect(run(3)).toBe(12);
      expect(peekNextSerial(ce)).toBe(serial + 3);
      expect(run(1)).toBe(1);
      const made: Arr[] = [];
      ce.arrayCreated = (a) => void made.push(a);
      expect(run(3)).toBe(12);
      expect(made.map((a) => a._read(3).re)).toEqual([3, 4, 5]);
      ce.arrayCreated = undefined;
      expect(run(3)).toBe(12);
      const growing = repeated('x', 'j');
      expect(growing.result.code).toContain('_scratch');
      expect(growing.run(3)).toBe(9);
      ce.arrayAllocation = () => false;
      expect(() => run(3)).toThrow(/array-allocation-refused/);
      ce.arrayAllocation = undefined;
      expect(run(3)).toBe(12);
    });

    test('a reentrant call has its own scratch', () => {
      const { ce } = engine('');
      let enter: (() => void) | undefined;
      ce.declare('visit', {
        signature: '(integer) -> nothing',
        evaluate: () => {
          enter?.();
          return ce.symbol('Nothing');
        },
      });
      executeEpsil(ce, `function step(m: integer, x: real) -> real {
        let a = arrayFrom(repeat(0.0, m), "real")
        a[1] = x
        for k in 2..m { a[k] = a[k - 1] + 1 }
        visit(m)
        a[m]
      }
      let f = (n: integer, offset: real) => do {
        let sum = 0.0
        for j in 1..n { sum = sum + step(n, offset + j) }
        sum
      }`);
      const { result, run } = compiled(ce, 'f');
      expect(result.code).toContain('_scratch');
      let nested: unknown;
      enter = () => {
        enter = undefined;
        nested = run(3, 10);
      };
      expect(run(3, 0)).toBe(12);
      expect(nested).toBe(42);
    });

    test('scratch must not supply an unwritten cell to the seed', () => {
      const { result, run } = repeated('a[m] + x');
      expect(result.code).toContain('_prev_boxed');
      expect(result.code).not.toContain('_scratch');
      expect(run(3)).toBe(12);
    });

    test('a seed that reads an unwritten cell needs the zero fill', () => {
      const { ce } = engine(`let f = (n: integer) => do {
        let a = arrayFrom(repeat(0.0, n), "real")
        a[1] = a[n] + 3
        for k in 2..n { a[k] = a[k - 1] + 2 }
        listFrom(a)
      }`);
      const { result, run } = compiled(ce, 'f');
      expect(result.code).toContain('_prev_boxed');
      expect(result.code).not.toMatch(/return v\d+\._cells;/);
      expect(run(3)).toEqual([3, 5, 7]);
    });

    test.each([
      ['2', 'a[k] = a[k - 1] + 2', [0, 2, 4]],
      ['1', 'a[k - 1] = 7; a[k] = a[k - 1] + 2', [7, 7, 9]],
      ['1', 'a[k] = a[k - 2] + 2', [3, NaN, 5]],
    ] as const)('keeps the reads for seed %s and body %s', (seed, body, expected) => {
      const { result, run } = scan(seed, body);
      expect(result.code).not.toContain('_prev_boxed');
      expect(result.code).not.toMatch(/return v\d+\._cells;/);
      expect(run(3)).toEqual(expected);
    });
  });

  test('private real zero fills have fresh storage and honor late hooks', () => {
    const { ce } = engine(`let f = (n: integer) => do {
      let a = arrayFrom(repeat(0.0, n), "real")
      a[1] = a[1] + 1
      listFrom(a)
    }`);
    const run = compiled(ce, 'f').run;
    const serial = peekNextSerial(ce);
    const make = jest.spyOn(ce, '_array');
    try {
      const first = run(3) as number[];
      first[1] = 9;
      expect(run(3)).toEqual([1, 0, 0]);
      expect(first).toEqual([1, 9, 0]);
      expect(make).not.toHaveBeenCalled();
      expect(peekNextSerial(ce)).toBe(serial + 2);
      ce.arrayCreated = (a) => void a._store(1, ce.number(7));
      expect(run(2)).toEqual([8, 0]);
      expect(make).toHaveBeenCalledTimes(1);
      ce.arrayCreated = undefined;
      ce.arrayAllocation = () => false;
      expect(() => run(2)).toThrow(/array-allocation-refused/);
      ce.arrayAllocation = undefined;
      expect(run(1)).toEqual([1]);
    } finally {
      make.mockRestore();
    }
  });

  test('real zero fills respect budgets, empty lengths and allocation limits', () => {
    const { ce } = engine(
      `let f = (n: integer) => length(arrayFrom(repeat(0.0, n), "real"))`
    );
    const run = compiled(ce, 'f').run;
    expect([run(0), run(-1), run(4)]).toEqual([0, 0, 4]);
    expect(() => run(2 ** 28 + 1)).toThrow(/array-allocation-refused/);
    ce._deadlineFrame = {
      at: Infinity,
      spans: [],
      allocation: { left: 1000, limit: 1000 },
    };
    try {
      expect(run(600)).toBe(600);
      expect(() => run(600)).toThrow(/allocation limit/i);
    } finally {
      ce._deadlineFrame = undefined;
    }
  });

  test('a real zero fill passed to a host remains an engine array', () => {
    const { ce, drawn } = engine(`let show = (n: integer) => do {
      let a = arrayFrom(repeat(0.0, n), "real")
      a[1] = 7
      draw(a)
    }`);
    compiled(ce, 'show').run(3);
    expect(isMutableArray(drawn[0])).toBe(true);
    expect((drawn[0] as Arr)._read(1).re).toBe(7);
  });

  test('ArrayFrom of a Repeat of no cells, compiled', () => {
    const { ce } = engine(
      `let f = (n: integer) => length(arrayFrom(repeat(7, n), "Byte"))`
    );
    const run = compiled(ce, 'f').run;
    expect([run(0), run(-2), run(3)]).toEqual([0, 0, 3]);
    expect([0, -2, 3].map((n) => interpreted(ce, 'f', n))).toEqual([0, 0, 3]);
  });
});

describe('HOW AN ARRAY REACHES THE CODE (spec section 10.2)', () => {
  const source = `let a = arrayFrom([1, 2, 3], "Byte")
let b = arrayFrom([7, 8], "Byte")
let scr = Raster(3, 1, arrayFrom([4, 5, 6], "Byte"))
let at = (x, k) => x[k]
let local = (k: integer) => do { let px = scr.pixels; px[k] = 9; px = a; px[k] + scr.pixels[k] }
let arms = (c: boolean, k: integer) => (if c { a } else { b })[k]
let helper = (k: integer) => at(a, k) + at(scr.pixels, k)
`;

  test('a block local, also one that the block assigns another array', () => {
    const { ce } = engine(source);
    expect(compiled(ce, 'local').run(2)).toBe(11);
    const ref = engine(source).ce;
    expect(interpreted(ref, 'local', 2)).toBe(11);
  });

  test('the two arms of an If', () => {
    const { ce } = engine(source);
    const run = compiled(ce, 'arms').run;
    expect([run(true, 1), run(false, 2), run(false, 3)]).toEqual([1, 8, NaN]);
    const want = [
      ['True', 1],
      ['False', 2],
      ['False', 3],
    ].map(([c, k]) => ce.box(['arms', c, k]).evaluate().re);
    expect(want).toEqual([1, 8, NaN]);
  });

  test('a user function of a lambda called by its name', () => {
    const { ce } = engine(source);
    expect(compiled(ce, 'helper').run(1)).toBe(interpreted(ce, 'helper', 1));
  });

  test('a name that holds an array is not a dependency; a value that holds one is', () => {
    const { ce } = engine(source);
    const deps = new Set<string>();
    compile(fn(ce, 'helper'), {
      to: 'javascript',
      fallback: false,
      symbolDeps: deps,
    });
    expect(deps.has('a')).toBe(false);
    expect(deps.has('scr')).toBe(true);
  });
});

describe('THE EMITTED CODE', () => {
  test('a read and a store', () => {
    const { ce } = engine(
      `let f = (a: array<Byte>, i: integer, v: integer) => do { a[i] = v; a[i] }`
    );
    expect(compiled(ce, 'f').result.code).toMatchInlineSnapshot(`
      "(a0, a1, a2, _ = {}) => {
        const v3 = (a0._version++, a0._cells[a1 > 0 ? a1 - 1 : a0._cells.length + a1] = a2);
        const v4 = (+a0._cells[a1 > 0 ? a1 - 1 : a0._cells.length + a1]);
        return v4;
      }"
    `);
  });
});

describe('THE DECLINES (acceptance 14)', () => {
  const source = `let a = arrayFrom(repeat(0, 10), "Byte")
let b = arrayFrom(repeat(0, 10), "Byte")
let e = arrayFrom([1, 2], "rational")
let d1 = (i: integer) => e[i]
let d2 = (x: array, i: integer) => 2
let d3 = (i: integer) => a
let d4 = (i: integer) => (a, i)
let d5 = (n: integer) => sum(map(k => a[k], 1..n))
let d6 = (i: integer) => [a, b][1][i]
let d7 = (n: integer) => do { let s = 0; parallel for k in 1..n { s += a[k] }; s }
let d8 = (i: integer) => do { a[i] = 0.5; 1 }
let d9 = (i: integer) => do { a[i] = true; 1 }
let d10 = (n: integer) => reduce(1..n, (s, k) => s + a[k], 0)
let d11 = (i: integer, v: integer) => do { a = b; 0 }
let ok = (i: integer) => a[i] + 1
`;

  test.each([
    ['d1', /an array of expression cells \(`array<rational>`\)/],
    ['d2', /a value of the bare type `array`/],
    ['d3', /an array as the result of the compiled code/],
    ['d4', /an array as the result of the compiled code/],
    ['d5', /in the body of a function literal that is an operand or a value/],
    ['d6', /a list or a tuple of arrays/],
    ['d7', /an array in a parallel for/],
    ['d8', /a store of a value of type `real` in an `array<integer<0..255>>`/],
    ['d9', /a store of a value of type `boolean`/],
    ['d10', /in the body of a function literal that is an operand or a value/],
  ])('%s declines: %p', (name, message) => {
    const { ce } = engine(source);
    expect(declined(ce, name)).toMatch(message);
  });

  test('the diagnostic of a store of another type has the two types and the MathJSON (CE-2538)', () => {
    const { ce } = engine(source);
    const d8 = compile(fn(ce, 'd8'), { to: 'javascript' });
    expect(d8.success).toBe(false);
    expect(d8.diagnostic).toMatchObject({
      code: 'lane-mismatch',
      operator: 'Assign',
      expected: 'integer<0..255>',
      actual: 'real',
      expression: ['Assign', ['At', 'a', 'i'], 0.5],
    });
    const colors = engine(`let b = arrayFrom(repeat(rgb(0, 0, 0), 4), "color")
let paint = (i: integer, x: real, y: real) => do { b[i] = if x > y { "red" } else { "blue" }; 0 }`);
    const paint = compile(fn(colors.ce, 'paint'), { to: 'javascript' });
    expect(paint.success).toBe(false);
    expect(paint.diagnostic).toMatchObject({
      code: 'lane-mismatch',
      expected: 'color',
      actual: 'string',
      expression: [
        'Assign',
        ['At', 'b', 'i'],
        ['If', ['Less', 'y', 'x'], ['Block', "'red'"], ['Block', "'blue'"]],
      ],
    });
  });

  test('the diagnostic of a write of another type to a local or a list element has the two types (CE-2538)', () => {
    const diagnostic = (body: string) => {
      const { ce } = engine(`let f = (x: real) => do { ${body}; 0 }`);
      return compile(fn(ce, 'f'), { to: 'javascript' }).diagnostic;
    };
    expect(diagnostic('let y = 1.5; y = x + 2i')).toMatchObject({
      code: 'lane-mismatch',
      expected: 'real',
      actual: 'complex',
    });
    expect(diagnostic('let l = [1, 2]; l[1] = "a"')).toMatchObject({
      code: 'lane-mismatch',
      expected: 'integer',
      actual: 'string',
    });
    expect(diagnostic('let y = [x, x]; y = [x, x, x] + 2i')).toMatchObject({
      code: 'outside-profile',
      expected: 'list<real>',
      actual: 'list<complex^3>',
    });
  });

  test('an assignment of a name that holds an array compiles (section 10.7)', () => {
    const { ce } = engine(source);
    const result = compile(fn(ce, 'd11'), {
      to: 'javascript',
      fallback: false,
    });
    expect(result.assigns).toEqual(['a']);
    expect((result.run as Run)(1, 2)).toBe(0);
    expect(array(ce, 'a')).toBe(array(ce, 'b'));
  });

  test('a declined function runs on the interpreter with fallback', () => {
    const { ce } = engine(source);
    const d5 = compile(fn(ce, 'd5'), { to: 'javascript' });
    ce.box(['Assign', ['At', 'a', 2], 4]).evaluate();
    expect((d5.run as Run)(3)).toEqual(interpreted(ce, 'd5', 3));
    expect((d5.run as Run)(3)).toBe(4);
    const d8 = compile(fn(ce, 'd8'), { to: 'javascript' });
    expect(d8.success).toBe(false);
  });

  test('a host function whose result is an array declines', () => {
    const { ce } = engine('let a = arrayFrom([1], "Byte")');
    ce.declare('load', {
      signature: '(real) -> array<integer<0..255>>',
      evaluate: () => array(ce, 'a'),
    });
    executeEpsil(ce, 'let f = (t: real) => load(t)[1]');
    expect(declined(ce, 'f')).toMatch(
      /of type `array<integer<0..255>>`, not real/
    );
  });

  // GLSL reads an array input only (`ir-arrays-glsl.test.ts`): a name
  // whose value is an array declines there.
  const mode =
    /an array \(`array<T>`\), which compiles on javascript and glsl in the default mode only/;
  test.each([
    [{ to: 'interval-js' }, mode],
    [{ to: 'javascript', mode: 'bigint' }, mode],
    [{ to: 'javascript', mode: 'complex' }, mode],
    [{ to: 'glsl' }, /the name `a`, which holds an array value .* on glsl/],
  ])('%p declines an array', (options, message) => {
    const { ce } = engine(source);
    const result = compile(fn(ce, 'ok'), { ...(options as object) } as never);
    expect(result.success).toBe(false);
    expect(result.diagnostic?.message).toMatch(message);
  });
});

describe('THE DISCHARGES OF A CELL', () => {
  const source = `let px = arrayFrom(repeat(Pixel(1, 2, 3, 4), 2), "Pixel")
let q = arrayFrom(repeat((1, 2, 3, 4), 2), "tuple<integer<0..255>, integer<0..255>, integer<0..255>, integer<0..255>>")
let a = arrayFrom([10, 20], "Byte")
let x = arrayFrom([0.5, 1.5], "real")
let pm = (i: integer) => isMissing(px[i])
let pc = (i: integer) => (px[i] ?? Pixel(9, 9, 9, 9)).r
let ps = (i: integer) => (px[i]?!).r
let qm = (i: integer) => isMissing(q[i])
let qc = (i: integer) => (q[i] ?? (9, 9, 9, 9))[1]
let am = (i: integer) => isMissing(a[i])
let ac = (i: integer) => a[i] ?? 7
let as = (i: integer) => a[i]?!
let xm = (i: real) => isMissing(x[i])
let xc = (i: real) => x[i] ?? 7
let xs = (i: real) => x[i]?!
function getPixel(i: integer) { px[i] }
let fm = (i: integer) => isMissing(getPixel(i))
let im = (i: integer) => isMissing(if i > 0 { px[i] } else { px[1] })
let lm = (i: integer) => isMissing(Pixel(1, 2, 3, 4))
function hm(p) { isMissing(p) }
function hc(p) { (p ?? Pixel(9, 9, 9, 9)).r }
function ha(p: any) { isMissing(p) }
let um = (i: integer) => hm(px[i])
let uc = (i: integer) => hc(px[i])
let ua = (i: integer) => ha(px[i])
`;

  // `fm` reads the cell through a user function and `im` through an arm of
  // an `If`: the record is then not known as the read of a cell, so every
  // record of a type that is a tuple cell declines, a literal too (`lm`).
  // `um`, `uc` and `ua` give the read to a function whose parameter has no
  // type, or the type `any`: the record of the code still names its type.
  test.each(['pm', 'pc', 'ps', 'fm', 'im', 'lm', 'um', 'uc', 'ua'])(
    '%s, a discharge of a value of a nominal type that is a tuple cell, declines',
    (name) => {
      const { ce } = engine(source);
      expect(declined(ce, name)).toMatch(
        /of a value of a nominal type that is a tuple cell \(`array<Pixel>`\)/
      );
    }
  );

  test('a cell read through a user function is absent out of range in the interpreter', () => {
    const { ce } = engine(source);
    expect(ce.box(['fm', 9]).evaluate().json).toBe('True');
    expect(ce.box(['fm', 1]).evaluate().json).toBe('False');
  });

  test('the interpreter reads the nominal tuple cell out of range as absent', () => {
    const { ce } = engine(source);
    expect(ce.box(['pm', 3]).evaluate().json).toBe('True');
    expect(ce.box(['pc', 3]).evaluate().re).toBe(9);
    expect(ce.box(['ps', 3]).evaluate().toString()).toMatch(/expected-present/);
  });

  test.each(['qm', 'qc', 'am', 'ac', 'as', 'xm', 'xc', 'xs'])(
    '%s gives the value of the interpreter in and out of range',
    (name) => {
      const { ce } = engine(source);
      const run = compiled(ce, name).run;
      const indexes = name.startsWith('x') ? [1, -1, 0, 3, 1.5] : [1, -1, 0, 3];
      for (const i of indexes) {
        const want = ce.box([name, i]).evaluate();
        if (want.operator === 'Error') {
          expect(want.toString()).toMatch(/expected-present/);
          expect(() => run(i)).toThrow(/expected-present/);
        } else
          expect(run(i)).toEqual(
            want.json === 'True'
              ? true
              : want.json === 'False'
                ? false
                : want.re
          );
      }
    }
  );
});

describe('THE STORED CODE (load)', () => {
  test('code whose only array is a parameter, with entryChecks false', () => {
    const { ce } = engine(
      'let f = (a: array<Byte>, i: integer) => do { a[i] = 1; 0 }'
    );
    const result = compile(fn(ce, 'f'), {
      to: 'javascript',
      fallback: false,
      entryChecks: false,
    });
    expect(result.success).toBe(true);
    expect(() => createJavaScriptRuntime().load(result as never)).toThrow(
      /reads or writes a mutable array of the engine \(`array<T>`\): it cannot be loaded/
    );
  });

  test('the message names the array, not a value kind', () => {
    const { ce } = engine(`let a = arrayFrom([1, 2, 3], "Byte")
let f = (i: integer) => a[i]
let g = (x: array<Byte>, i: integer) => x[i]`);
    for (const name of ['f', 'g'])
      expect(() =>
        createJavaScriptRuntime().load(compiled(ce, name).result as never)
      ).toThrow(
        /^The stored code reads or writes a mutable array of the engine/
      );
  });

  test('the batch loaders refuse an expression that reads an array input', () => {
    const ce = new ComputeEngine();
    ce.declare('A', 'array<integer<0..255>>');
    ce.declare('i', 'integer');
    const result = compile(ce.box(['Add', ['At', 'A', 'i'], 1]), {
      to: 'javascript',
      fallback: false,
      entryChecks: false,
    });
    expect(result.success).toBe(true);
    const runtime = createJavaScriptRuntime();
    expect(() => runtime.loadBroadcast(result as never)).toThrow(
      /mutable array of the engine/
    );
    expect(() => runtime.loadBroadcastSlice(result as never)).toThrow(
      /mutable array of the engine/
    );
  });
});

describe('A LOCAL HELPER IN A CALLBACK', () => {
  test('a block-local function literal does not compile, and the fallback gives the interpreter value', () => {
    const source = `let a = arrayFrom([1, 2, 3], "Byte")
let f = (n: integer) => do { let get = (k) => a[k]; let L = map(k => get(k), 1..n); a[1] = 9; L[1] }`;
    const { ce } = engine(source);
    expect(declined(ce, 'f')).toMatch(
      /a local function that reads `a`, a name of the program/
    );
    const ref = engine(source).ce;
    expect(interpreted(ref, 'f', 3)).toBe(1);
    const run = compile(fn(ce, 'f'), { to: 'javascript' }).run as Run;
    expect(run(3)).toBe(1);
  });
});

describe('A STORE OF A LIST IN A TUPLE CELL', () => {
  const source = `let q = arrayFrom(repeat((0, 0, 0, 0), 2), "tuple<integer<0..255>, integer<0..255>, integer<0..255>, integer<0..255>>")
let wl = (i: integer) => do { q[i] = [5, 6, 7, 8]; 0 }
let wt = (i: integer) => do { q[i] = (5, 6, 7, 8); 0 }
`;

  test('a list declines (the interpreter gives incompatible-type)', () => {
    const { ce } = engine(source);
    expect(declined(ce, 'wl')).toMatch(
      /a store of a value of type .* in an `array<tuple</
    );
    expect(ce.box(['wl', 1]).evaluate().toString()).toMatch(
      /incompatible-type/
    );
    expect(cells(ce, 'q')).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('a tuple is stored', () => {
    const { ce } = engine(source);
    compiled(ce, 'wt').run(2);
    expect(cells(ce, 'q')).toEqual([0, 0, 0, 0, 5, 6, 7, 8]);
  });
});

describe('AN INDEX ON THE REAL LANE THAT ROUNDS', () => {
  const source = `let a = arrayFrom([1, 2, 3, 4, 5, 6, 7, 8], "Byte")
let x = arrayFrom([1, 2, 3, 4, 5, 6, 7, 8], "real")
let ra = (i: real) => a[i]
let rx = (i: real) => x[i]
let wa = (i: real) => do { a[i] = 99; 0 }
let wx = (i: real) => do { x[i] = 99; 0 }
`;
  const i = -0.9999999999999999;

  test('8 + i is 7 in floating point', () => expect(8 + i).toBe(7));

  test('a read is NaN, as in the interpreter', () => {
    const { ce } = engine(source);
    for (const name of ['ra', 'rx']) {
      expect(compiled(ce, name).run(i)).toBeNaN();
      expect(interpreted(ce, name, i)).toBeNaN();
      expect(compiled(ce, name).run(-1)).toBe(8);
    }
  });

  test('a store writes nothing (the interpreter gives out-of-range)', () => {
    const { ce } = engine(source);
    for (const [name, arr] of [
      ['wa', 'a'],
      ['wx', 'x'],
    ]) {
      compiled(ce, name).run(i);
      expect(cells(ce, arr)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      expect(ce.box([name, i]).evaluate().toString()).toMatch(/out-of-range/);
      compiled(ce, name).run(-1);
      expect(cells(ce, arr)[7]).toBe(99);
    }
  });

  test('the emitted code tests the index for an integer', () => {
    const { ce } = engine(
      `let f = (a: array<Byte>, i: real, v: integer) => do { a[i] = v; a[i] }`
    );
    expect(compiled(ce, 'f').result.code).toMatchInlineSnapshot(`
      "(a0, a1, a2, _ = {}) => {
        const v3 = (a0._version++, a0._cells[Number.isInteger(a1) ? (a1 > 0 ? a1 - 1 : a0._cells.length + a1) : -1] = a2);
        const v4 = (+a0._cells[Number.isInteger(a1) ? (a1 > 0 ? a1 - 1 : a0._cells.length + a1) : -1]);
        return v4;
      }"
    `);
  });
});

describe('A BODY THAT ENDS IN A STORE OR A LOOP', () => {
  // The value of the root literal is `Nothing`, which the code gives as NaN
  // (`nothingPlace()`); the cells are those of the interpreter.
  const source = `let screen = arrayFrom(repeat(0, 4), "integer<0..255>")
let st = (k: integer, v: integer) => do { screen[1] = 1; screen[k] = v }
let lp = (t: integer) => do { for k in 1..4 { screen[k] = t } }
let wh = (t: integer) => do { let k = 1; while (k <= 4) { screen[k] = t; k = k + 1 } }
function z() { screen[2] = 1 }
let zc = (t: integer) => do { z(); screen[3] = t; 0 }
function fill(t: integer) { for k in 1..4 { screen[k] = t } }
let fc = (t: integer) => do { fill(t) }
let rd = (t: integer) => do { let x = do { for k in 1..4 { screen[k] = t } }; 1 }
let hd = (n: integer) => do { for k in 1..n { draw(k) } }
`;

  const same = (name: string, args: number[], want: number[]) => {
    const { ce } = engine(source);
    expect(ce.box([name, ...args]).evaluate().symbol).toBe('Nothing');
    expect(cells(ce, 'screen')).toEqual(want);
    const { ce: ce2 } = engine(source);
    expect(compiled(ce2, name).run(...args)).toBeNaN();
    expect(cells(ce2, 'screen')).toEqual(want);
  };

  test('a block that ends in a store', () => same('st', [3, 2], [1, 0, 2, 0]));

  test('a block that ends in a for loop of stores', () =>
    same('lp', [7], [7, 7, 7, 7]));

  test('a block that ends in a while loop', () =>
    same('wh', [5], [5, 5, 5, 5]));

  test('a root literal whose body is one loop', () => {
    const { ce } = engine(source);
    const g = ce
      .box([
        'Function',
        [
          'Loop',
          ['Block', ['Assign', ['At', 'screen', 'k'], 't']],
          ['Element', 'k', ['Range', 1, 4, 1]],
        ],
        ['Typed', 't', "'integer'"],
      ])
      .evaluate();
    const result = compile(g, { to: 'javascript', fallback: false });
    expect(result.success).toBe(true);
    expect((result.run as Run)(6)).toBeNaN();
    expect(cells(ce, 'screen')).toEqual([6, 6, 6, 6]);
  });

  test('a user function that ends in a store, called as a statement', () => {
    const { ce } = engine(source);
    expect(compiled(ce, 'zc').run(4)).toBe(0);
    expect(cells(ce, 'screen')).toEqual([0, 1, 4, 0]);
  });

  test('a user function that ends in a loop, called last', () =>
    same('fc', [9], [9, 9, 9, 9]));

  test('a loop whose value is read declines', () => {
    const { ce } = engine(source);
    expect(declined(ce, 'rd')).toMatch(/the value of a `Loop` \(Nothing\)/);
  });

  test('a loop of host calls with no array', () => {
    const { ce, drawn } = engine(source);
    expect(compiled(ce, 'hd').run(5)).toBeNaN();
    expect(drawn.map((x) => x.re)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe('A PARAMETER DECLARED AS AN ARRAY', () => {
  /** `f(…args)` compiled on one engine and interpreted on another: both
   *  values, and the cells of `a` and `b` in each engine after the call. */
  const both = (source: string, args: number[]) => {
    const c = engine(source);
    const i = engine(source);
    const code = compiled(c.ce, 'f').run(...args);
    const value = interpreted(i.ce, 'f', ...args);
    const names = ['a', 'b'];
    return {
      code: [code, ...names.map((n) => cells(c.ce, n))],
      interpreted: [value, ...names.map((n) => cells(i.ce, n))],
    };
  };
  const arrays = `let a = arrayFrom([5, 6, 7], "Byte")
let b = arrayFrom([1, 2], "Byte")
`;

  test.each([
    ['a function', 'function g(x: array<Byte>, i: integer) { x[i] }'],
    [
      'a function of a declared result',
      'function g(x: array<Byte>, i: integer) -> integer { x[i] }',
    ],
    ['a function literal', 'let g = (x: array<Byte>, i: integer) => x[i]'],
  ])('a read through %s', (_, g) => {
    const r = both(arrays + g + '\nlet f = (i: integer) => g(a, i)', [2]);
    expect(r.code[0]).toBe(6);
    expect(r.code).toEqual(r.interpreted);
  });

  test('a store goes to the cells of the argument', () => {
    const r = both(
      arrays +
        `function set(x: array<Byte>, i: integer, v: integer) { x[i] = v }
let f = (i: integer) => do { set(a, i, 9); a[i] }`,
      [2]
    );
    expect(r.code).toEqual([9, [5, 9, 7], [1, 2]]);
    expect(r.code).toEqual(r.interpreted);
  });

  test('a function called with two arrays', () => {
    const r = both(
      arrays +
        `function set(x: array<Byte>, i: integer, v: integer) { x[i] = v; length(x) }
let f = (i: integer) => do { let n = set(a, i, 9); let m = set(b, 1, 4); n * 10 + m + a[i] + b[1] }`,
      [3]
    );
    expect(r.code).toEqual([45, [5, 6, 9], [4, 2]]);
    expect(r.code).toEqual(r.interpreted);
  });

  test('an array given through a field of a record', () => {
    const r = both(
      arrays +
        `let r = Raster(3, 1, a)
function set(x: array<Byte>, i: integer, v: integer) { x[i] = v }
let f = (i: integer) => do { set(r.pixels, i, 8); a[i] + r.pixels[i] }`,
      [1]
    );
    expect(r.code).toEqual([16, [8, 6, 7], [1, 2]]);
    expect(r.code).toEqual(r.interpreted);
  });

  test('a function that calls the host', () => {
    const source =
      arrays +
      `let s = 0
function show(x: array<Byte>, i: integer) scope { s = s + x[i]; draw(x); s }
let f = (i: integer) => do { a[i] = 3; let p = show(a, i); let q = show(b, 1); p * 10 + q }`;
    const c = engine(source);
    const run = compiled(c.ce, 'f').run;
    const i = engine(source);
    expect(run(2)).toBe(interpreted(i.ce, 'f', 2));
    expect(c.ce.box('s').evaluate().re).toBe(i.ce.box('s').evaluate().re);
    expect(c.drawn).toHaveLength(2);
    expect(c.drawn[0] === array(c.ce, 'a')).toBe(true);
    expect(c.drawn[1] === array(c.ce, 'b')).toBe(true);
  });

  test('a function given by name to Map declines', () => {
    const { ce } = engine(
      arrays +
        `function g(x: array<Byte>) { length(x) }
let f = (i: integer) => sum(map(g, [a, b])) + i`
    );
    expect(declined(ce, 'f')).toMatch(/a list or a tuple of arrays/);
  });

  test('a parameter of expression cells or of the bare type array declines', () => {
    const { ce } = engine(`let e = arrayFrom([1, 2], "rational")
let a = arrayFrom([5, 6, 7], "Byte")
function g(x: array<rational>, i: integer) { 1 }
function h(x: array, i: integer) { 1 }
let f = (i: integer) => g(e, i)
let k = (i: integer) => h(a, i)`);
    expect(declined(ce, 'f')).toMatch(/an array of expression cells/);
    expect(declined(ce, 'k')).toMatch(/the bare type `array`/);
  });

  test('a captured integer array shares writes and swaps with its aliases', () => {
    const { ce } = engine(`let a = arrayFrom([1, 2], "integer")
let b = arrayFrom([3], "integer")
let f = (v: integer) => do {
  let alias = a
  alias[1] += v
  swap(a, b)
  (alias[1], b[1..2][1])
}`);
    const { run } = compiled(ce, 'f');
    expect(run(4294967296)).toEqual([3, 4294967297]);
    expect(array(ce, 'b')._read(1).re).toBe(4294967297);
  });

  test('a captured table keeps exact cells until compiled code writes them', () => {
    const { ce } = engine(`let a = arrayFrom([9007199254740993, 0], "integer")
let f = (i: integer) => do { a[2] = a[i]; a[2] }`);
    const source = array(ce, 'a');
    const exact = { num: '9007199254740993' };
    expect(source._read(1).json).toEqual(exact);
    const { run } = compiled(ce, 'f');
    expect(run(1)).toBe(2 ** 53);
    expect(source._read(1).json).toEqual(exact);
    expect(source._read(2).re).toBe(2 ** 53);
    expect(source._read(2).json).not.toEqual(exact);
  });

  test('a nested lookup checks the current cell of each captured table', () => {
    const { ce } = engine(`let a = arrayFrom([1, 2], "integer")
let b = arrayFrom([11, 13], "integer")
let c = arrayFrom([17, 19], "integer")
lookup(i: integer) = b[a[i]]
let f = (i: integer) => lookup(i) + 1`);
    ce.declare('unresolved', 'integer');
    array(ce, 'b')._store(2, ce.box('unresolved'));
    const { result, run } = compiled(ce, 'f');
    expect(result.arrays?.slice().sort()).toEqual(['a', 'b']);
    expect(run(1)).toBe(12);
    expect(() => run(2)).toThrow(/numeric integer cell/);
    ce.box(['Assign', 'b', 'c']).evaluate();
    expect(run(2)).toBe(20);
    array(ce, 'c')._store(2, ce.box('unresolved'));
    expect(() => run(2)).toThrow(/numeric integer cell/);
    for (const mode of ['complex', 'bigint'] as const)
      expect(compile(fn(ce, 'f'), { mode }).success).toBe(false);
    for (const to of ['glsl', 'interval-js'] as const)
      expect(compile(fn(ce, 'f'), { to }).success).toBe(false);
  });

  test('a host can rebind a captured integer table between reads', () => {
    const { ce } = engine(`let a = arrayFrom([2], "integer")
let b = arrayFrom([4], "integer")`);
    ce.declare('replaceTable', {
      signature: '(any) -> nothing',
      evaluate: () => {
        ce.box(['Assign', 'a', 'b']).evaluate();
        return ce.symbol('Nothing');
      },
    });
    executeEpsil(
      ce,
      `let f = (i: integer) => do {
  let before = a[i]
  replaceTable(i)
  (before, a[i])
}`
    );
    expect(compiled(ce, 'f').run(1)).toEqual([2, 4]);
  });

  test('a bounded integer array uses machine cells', () => {
    const { ce } = engine(`let s = arrayFrom(repeat(0, 10), "integer<-1..1>")
let g = (i: integer) => do { s[i] = -1; s[i] }`);
    expect(compiled(ce, 'g').run(2)).toBe(-1);
    expect(cells(ce, 's')).toEqual([0, -1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe('Local expression arrays', () => {
  function application(program: string, name: string) {
    const text = readFileSync(
      `test/epsil/applications/${program}.epsil`,
      'utf8'
    );
    const start = text.indexOf(`function ${name}(`);
    expect(start).toBeGreaterThanOrEqual(0);
    const { ce } = engine(text.slice(start, text.indexOf('\n}', start) + 2));
    ce.jit = 'off';
    return ce;
  }

  test('Bellman–Ford preserves unreachable vertices and detects a negative cycle', () => {
    const text = readFileSync('test/epsil/applications/graph-algorithms.epsil', 'utf8');
    const part = (start: string, end: string) =>
      text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)));
    const { ce } = engine([
      part('type Edge =', '/// An undirected'),
      part('function lcg(', '/// Out-neighbours'),
      part('type Relaxation =', '/// Floyd-Warshall'),
      part('let W =', 'let wAdj'),
      part('let NB =', '// NetworkX'),
      part('let NBc =', 'let cyc'),
    ].join('\n'));
    ce.jit = 'off';
    for (const name of ['W', 'NB', 'NBc']) {
      const call = ce.function('bellmanFord', [ce.box(name).evaluate(), ce.One]);
      const result = call.evaluate();
      const expected =
        name === 'NBc'
          ? { _tag: 'negativeCycle', at: 12 }
          : {
              _tag: 'distances',
              d: name === 'NB'
                ? [0, 1, Infinity, 2, 9, Infinity, 0, 6, 8, 3, 2, 3]
                : [0, 73, 23, 75, 66, 16, 43, 26, 112, 45, 39, 32, 5, 37,
                   64, 58, 95, 54, 52, 101, 38, 33, 101, 15, 48, 38, 41,
                   45, 47, 19, 53, 78, 45, 57, 54, Infinity, 27, 70, 67, 17],
            };
      if (!isFunction(result)) throw new Error(result.toString());
      expect(result.operator).toBe(expected._tag);
      if (expected.d)
        expect([...result.op1.each()].map((x) => x.re)).toEqual(expected.d);
      else expect(result.op1.re).toBe(expected.at);
      for (const constantFold of [true, false]) {
        const code = compile(call, { fallback: false, constantFold });
        expect(code.freeSymbols ?? []).toEqual([]);
        expect(code.run!({})).toEqual(expected);
      }
    }
  }, 30000);

  test('Floyd–Warshall keeps each row separate, including unreachable pairs', () => {
    const text = readFileSync('test/epsil/applications/graph-algorithms.epsil', 'utf8');
    const part = (start: string, end: string) =>
      text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)));
    const { ce } = engine([
      part('type Edge =', 'const karatePairs'),
      part('function floydWarshall(', '// W:'),
      part('let F =', 'let fw ='),
    ].join('\n'));
    ce.jit = 'off';
    const call = ce.function('floydWarshall', [ce.expr('F').evaluate()]);
    const expected = [...call.evaluate().each()].map((row) =>
      [...row.each()].map((v) => v.re)
    );
    const finite = expected.flat().filter(Number.isFinite);
    expect(finite).toHaveLength(198);
    expect(finite.reduce((a, b) => a + b, 0)).toBe(2046);
    expect(expected[0][14]).toBe(6);
    for (const constantFold of [false, true]) {
      const code = compile(call, { fallback: false, constantFold });
      expect(code.freeSymbols ?? []).toEqual([]);
      for (let i = 0; i < 2; i++) expect(code.run!({})).toEqual(expected);
    }
  });

  const rows = 'let m = [arrayFrom(repeat(i, 2), "number") for i in 1..n]';

  test('row aliases, nested writes and evaluated indexes share one allocation per row', () => {
    const { ce } = engine(`let f = (n: integer) => do {
      ${rows}
      let x = m[1]
      let k = 0
      m[do { k += 1; k }][do { k += 1; k }] += k
      m[-1][1] = x[2] + k
      x[1] = 10
      map(row => listFrom(row), m)
    }`);
    ce.jit = 'off';
    const created: Arr[] = [];
    ce.arrayCreated = (a) => void created.push(a);
    const expected = [...ce.expr(['f', 3]).evaluate().each()].map((row) =>
      [...row.each()].map((v) => v.re)
    );
    expect(expected).toEqual([[10, 3], [2, 2], [5, 3]]);
    expect(created).toHaveLength(3);
    const { run } = compiled(ce, 'f');
    for (let i = 0; i < 2; i++) expect(run(3)).toEqual(expected);
    expect(created).toHaveLength(9);
    expect(new Set(created).size).toBe(9);
  });

  test('assigned rows allocate in order before any use, even when unread', () => {
    const { ce } = engine(`let f = (n: integer) => do {
      ${rows}
      let other = arrayFrom([9], "number")
      other[1]
    }`);
    ce.jit = 'off';
    const log: number[] = [];
    ce.arrayCreated = (a) => void log.push(a._read(1).re);
    expect(interpreted(ce, 'f', 3)).toBe(9);
    expect(log).toEqual([1, 2, 3, 9]);
    const { run } = compiled(ce, 'f');
    log.length = 0;
    expect(run(3)).toBe(9);
    expect(log).toEqual([1, 2, 3, 9]);
  });

  test.each([
    'm',
    'm[1]',
    'isMissing(m[n + 1])',
    'let x = m[n + 1]; isMissing(x)',
    'let x = m[1]; x = m[2]; x[1]',
    'm[1] = arrayFrom([0], "number"); m[1][1]',
    'map(row => row[1], m)',
    'let saved = map(row => listFrom(row), m); m[1][1] = 9; saved',
  ])('declines an unsupported use of local array rows: %s', (use) => {
    const { ce } = engine(`let f = (n: integer) => do { ${rows}; ${use} }`);
    expect(declined(ce, 'f')).not.toBe('');
  });

  test('a held case in a row uses the index shadowing an outer string', () => {
    const { ce } = engine(`let f = (n: integer) => do {
      let i = "outer"
      let m = [arrayFrom(repeat(match n {
        1 => i
        _ => (if i is string { 42 } else { 73 })
      }, 2), "number") for i in 1..n]
      m[n][1]
    }`);
    ce.jit = 'off';
    expect(interpreted(ce, 'f', 2)).toBe(73);
    for (const constantFold of [true, false]) {
      const result = compile(fn(ce, 'f'), { fallback: false, constantFold });
      expect(result.run!(2)).toBe(73);
    }
  });

  test.each(['1..(do { k += 1; n })', '(do { k += 1; 1 })..n'])(
    'a range with a local write declines in a row initializer: %s',
    (range) => {
      const { ce } = engine(`let f = (n: integer) => do {
        let k = 0
        let m = [arrayFrom([k], "number") for i in ${range}]
        map(row => listFrom(row), m)
      }`);
      expect(declined(ce, 'f')).toMatch(/range bound/);
    }
  );

  test('an array row declaration alone gives Nothing', () => {
    const { ce } = engine(`let f = (n: integer) => do { ${rows} }`);
    ce.jit = 'off';
    expect(ce.expr(['f', 2]).evaluate().symbol).toBe('Nothing');
    expect(compiled(ce, 'f').run(2)).toBeNaN();
  });

  test('the only effect in the comprehension must be the fresh row', () => {
    const { ce } = engine(`let f = (n: integer) => do {
      let a = arrayFrom([1], "number")
      let m = [arrayFrom(repeat(a[1], 2), "number") for i in 1..n]
      m[1][1]
    }`);
    expect(declined(ce, 'f')).toMatch(/another effect/);
  });

  test('a later effect in a caller precludes taking a row snapshot', () => {
    const { ce } = engine(`function table(n: integer) {
      ${rows}
      map(row => listFrom(row), m)
    }
    let f = (n: integer) => do {
      let saved = table(n)
      let a = arrayFrom([2], "number")
      saved[1][1] + a[1]
    }`);
    expect(declined(ce, 'f')).toMatch(/after the snapshot/);
  });

  test('array rows are local to default JavaScript', () => {
    const { ce } = engine(`let f = (n: integer) => do { ${rows}; m[1][1] }`);
    expect(compiled(ce, 'f').run(3)).toBe(1);
    for (const mode of ['complex', 'bigint'] as const)
      expect(compile(fn(ce, 'f'), { mode }).success).toBe(false);
    for (const to of ['glsl', 'interval-js'] as const)
      expect(compile(fn(ce, 'f'), { to }).success).toBe(false);
  });

  test('maxFlow uses the residual rows in each search and the final cut', () => {
    const text = readFileSync('test/epsil/applications/graph-algorithms.epsil', 'utf8');
    const part = (start: string, end: string) =>
      text.slice(text.indexOf(start), text.indexOf(end, text.indexOf(start)));
    const { ce } = engine([
      part('type Edge =', 'const karatePairs'),
      part('type alias FlowResult', 'let fc ='),
      'let network = Graph(20, true, randomEdges(21, 20, 80, 15))',
    ].join('\n'));
    ce.jit = 'off';
    const check = (name: string, target: number, value: number, sourceSide: number[]) => {
      const call = ce.function('maxFlow', [
        ce.expr(name).evaluate(), ce.number(1), ce.number(target),
      ]);
      const expected = { value, sourceSide, cut: value };
      expect(call.evaluate().json).toEqual({ dict: expected });
      for (const constantFold of [false, true]) {
        const code = compile(call, { fallback: false, constantFold });
        expect(code.freeSymbols ?? []).toEqual([]);
        for (let i = 0; i < 2; i++) expect(code.run!({})).toEqual(expected);
      }
    };
    check('clrs', 6, 23, [1, 2, 3, 5]);
    check('network', 20, 5, Array.from({ length: 19 }, (_, i) => i + 1)
      .filter((v) => v !== 14));
  });

  test('the loop test sees the outer array and runs once more than the body', () => {
    const { ce } = engine(`function probe(n: integer) {
      let a = arrayFrom([0], "number")
      let k = 0
      function advance() { a[1] += 1; a[1] <= n }
      while advance() { let a = arrayFrom([10], "number"); k += a[1] }
      (k, a[1])
    }`);
    ce.jit = 'off';
    const fn = ce.expr(['Function', ['probe', 'idx'], ['Typed', 'idx', "'integer'"]]);
    const code = compile(fn, { fallback: false });
    for (const n of [0, 3]) {
      const result = [...ce.expr(['probe', n]).evaluate().each()].map((x) => x.re);
      expect(result).toEqual([10 * n, n + 1]);
      expect(code.run!(n)).toEqual(result);
    }
  });

  test.each([
    ['a[1] += 1; a[1] <= n', 'a = arrayFrom([1], "number")', 'k', /a store of an array/],
    ['k += 1; k <= n', 'a[1] += 1', 'k', /a write to a name that is not a local/],
    ['a[1] += 1; a[1] <= n', 'k += 1', 'advance()', /a store of an array/],
    ['a[1] += 1; a[1] <= n', 'k += 1', 'map(i => advance(), 1..n)', /a store of an array/],
  ])('declines changed captures and other uses of a loop test: %s %s %s',
    (test, body, result, message) => {
      const { ce } = engine(`function probe(n: integer) {
        let a = arrayFrom([0], "number")
        let k = 0
        function advance() { ${test} }
        while advance() { ${body} }
        ${result}
      }`);
      expect(compile(ce.expr(['probe', 3])).diagnostic?.message)
        .toMatch(message);
    }
  );

  test('number arrays keep boxed cells, snapshots and alias writes', () => {
    const { ce } = engine(`let f = (i: integer) => do {
  let a = arrayFrom([oo, 1 / 2], "number")
  let b = a
  let before = listFrom(a)
  b[i] = -1.5
  b[i] += 2
  (before, listFrom(a))
}`);
    const { run } = compiled(ce, 'f');
    const created: Arr[] = [];
    ce.arrayCreated = (a) => void created.push(a);
    expect(run(1)).toEqual([[Infinity, 0.5], [0.5, 0.5]]);
    expect(created).toHaveLength(1);
    expect(created[0].version).toBe(2);
    expect(created[0]._read(1).re).toBe(0.5);
    expect(() => run(3)).toThrow(/out-of-range/);
  });

  test('number reads check cells changed by the allocation hook', () => {
    const { ce } = engine(`let f = (k: integer) => do {
  let a = arrayFrom(repeat(oo, 2), "number")
  a[k]
}`);
    const { run } = compiled(ce, 'f');
    const tiny = ce.number({ re: 1, im: ce.bignum('1e-800') });
    expect(tiny.im).toBe(0);
    for (const x of [ce.box('Pi'), ce.box(['Complex', 2, 3]), tiny]) {
      ce.arrayCreated = (a) => void a._store(1, x);
      expect(run(2)).toBe(Infinity);
      expect(() => run(1)).toThrow(/real numeric cell/);
    }
  });

  test('a number fill with a write cannot be shared across cells', () => {
    const { ce } = engine(`let f = (n: integer) => do {
  let x = 0
  let a = arrayFrom(repeat(do { x = x + 1; x / 2 }, n), "number")
  (x, listFrom(a))
}
let cap = arrayFrom(repeat(oo, 2), "number")
let captured = (k: integer) => cap[k]`);
    ce.jit = 'off';
    expect(ce.expr(['f', 3]).evaluate().isSame(
      ce.expr(['Tuple', 3, ['List', 0.5, 1, 1.5]])
    )).toBe(true);
    expect(declined(ce, 'f')).toMatch(/write in a loop/);
    expect(declined(ce, 'captured')).toMatch(/expression cells/);
  });

  test('the application sieve agrees with trial division and the interpreter', () => {
    const ce = application('number-theory', 'sieve');
    const options = { fallback: false, constantFold: false };
    const typed = compile(
      ce.expr(['Function', ['sieve', 'arg_1'], ['Typed', 'arg_1', "'integer'"]]),
      options
    );
    for (const n of [0, 1, 2, 49, 10000, 9]) {
      const primes: number[] = [];
      for (let k = 2; k <= n; k++) {
        let d = 2;
        while (d * d <= k && k % d !== 0) d++;
        if (d * d > k) primes.push(k);
      }
      const call = ce.expr(['sieve', n]);
      expect([...call.evaluate().each()].map((x) => x.re)).toEqual(primes);
      expect(compile(call, options).run!({})).toEqual(primes);
      expect(typed.run!(n)).toEqual(primes);
    }
  }, 30000);

  test.each([
    ['repeat(x, do { x = 1; n })', 1],
    ['arrayFrom(repeat(x, do { x = 1; n }), "real")', 1],
    ['arrayFrom(repeat(x, do { x = 1; n }), "integer")', 1],
    ['arrayFrom(repeat(x, do { x = 1; n }), "number")', 1],
    ['arrayFrom(repeat(x == 1, do { x = 1; n }), "boolean")', true],
  ] as const)('the count runs first in %s', (source, expected) => {
    const { ce } = engine(`let f = (n: integer) => do {
  let x = 0
  let a = ${source}
  a[1]
}`);
    ce.jit = 'off';
    expect(ce.expr(['f', 2]).evaluate().isSame(expected === true ? ce.True : ce.One)).toBe(true);
    expect(compiled(ce, 'f').run(2)).toBe(expected);
  });

  test('an empty table does not evaluate the boolean fill', () => {
    const { ce } = engine(`let f = (n: integer) => do {
  let a = arrayFrom(repeat([true][n], n), "boolean")
  length(a)
}`);
    expect(interpreted(ce, 'f', 0)).toBe(0);
    expect(compiled(ce, 'f').run(0)).toBe(0);
  });

  test('boolean aliases share writes and snapshots keep their cells', () => {
    const { ce } = engine(`let f = (i: integer) => do {
  let a = arrayFrom(repeat(false, 3), "boolean")
  let b = a
  let before = listFrom(a)
  b[i] = true
  b[i] = true
  (before, listFrom(a))
}
let missing = (i: real) => do {
  let a = arrayFrom(repeat(true, 3), "boolean")
  isMissing(a[i])
}`);
    const { run } = compiled(ce, 'f');
    const created: Arr[] = [];
    ce.arrayCreated = (a) => void created.push(a);
    expect(run(-1)).toEqual([[false, false, false], [false, false, true]]);
    expect(created).toHaveLength(1);
    expect(created[0].version).toBe(1);
    expect(created[0]._read(3)).toBe(ce.True);
    const missing = compiled(ce, 'missing').run;
    expect(missing(-3)).toBe(false);
    for (const i of [0, -4, 4, 1.5]) expect(missing(i)).toBe(true);
    expect(() => run(4)).toThrow(/out-of-range/);
    ce.declare('unresolved', 'boolean');
    ce.arrayCreated = (a) => void a._store(1, ce.box('unresolved'));
    expect(() => run(1)).toThrow(/boolean cell/);
  });

  test.each([
    'let b = a; let xs = [k for k in 1..3 if not a[k]]; b[1] = true; xs',
    'let xs = [k for k in 1..3 if not a[k]]; draw(1); xs',
    '[a[k] for k in 1..3 if not a[k]]',
    'a[1] = 1; a[1]',
    'a[1] = [true]; a[1]',
    'a',
  ])('declines %s', (body) => {
    const { ce } = engine(`let f = (n: integer) => do {
  let a = arrayFrom(repeat(false, n), "boolean")
  ${body}
}`);
    expect(declined(ce, 'f')).not.toBe('');
  });

  test('a caller can run a host hook after the lazy guard', () => {
    const { ce } = engine(`function flags(n: integer) -> list<integer> {
  let a = arrayFrom(repeat(false, n), "boolean")
  [k for k in 1..n if not a[k]]
}
let f = (n: integer) => do {
  let xs = flags(n)
  let b = arrayFrom(repeat(true, n), "boolean")
  xs
}`);
    expect(compile(ce.expr(['flags', 2]), { fallback: false }).run!({})).toEqual([1, 2]);
    expect(declined(ce, 'f')).toMatch(/array may change/);
  });

  test('a boolean array parameter, invalid fill and other modes decline', () => {
    const { ce } = engine(`let f = (a: array<boolean>) => a[1]
let g = (v: integer) => do { let a = arrayFrom(repeat(true, v), "boolean"); a[1] }
let h = (v: integer) => do { let a = arrayFrom(repeat(v, 2), "boolean"); a[1] }`);
    expect(declined(ce, 'f')).toMatch(/expression cells/);
    expect(declined(ce, 'h')).not.toBe('');
    for (const mode of ['complex', 'bigint'] as const)
      expect(compile(fn(ce, 'g'), { mode }).success).toBe(false);
    for (const to of ['glsl', 'interval-js'] as const)
      expect(compile(fn(ce, 'g'), { to }).success).toBe(false);
  });

  test.each([
    ['coinWays', [1, 5, 10, 25, 50], 100, 292],
    ['fewestCoins', [1, 5, 10, 21, 25], 63, 3],
  ] as const)('%s', (name, coins, amount, expected) => {
    const ce = application('search-and-puzzles', name);
    const call = ce.box([name, ['List', ...coins], amount]);
    expect(call.evaluate().re).toBe(expected);
    expect(compile(call, { fallback: false }).run!({})).toBe(expected);
  });

  test('partitionTable keeps every entry through p(200) without narrowing', () => {
    const ce = application('number-theory', 'partitionTable');
    const call = ce.box(['partitionTable', 200]);
    const expected = [...call.evaluate().each()].map((x) => x.re);
    expect(expected[200]).toBe(3972999029388);
    expect(compile(call, { fallback: false }).run!({})).toEqual(expected);
  });

  test('indexing a gather constructs the integer array once', () => {
    const { ce } = engine(
      'let f = (i: integer) => arrayFrom([3, 5], "integer")[1..2][i]'
    );
    const { run } = compiled(ce, 'f');
    let count = 0;
    ce.arrayCreated = (a) => void a._store(1, ce.number(++count));
    expect(run(1)).toBe(1);
    expect(count).toBe(1);
  });

  test('an alias shares the boxed cells, a snapshot keeps its own values', () => {
    const { ce } = engine(`let f = (v: integer) => do {
  let a = arrayFrom([0, 1], "integer")
  let b = a
  let before = listFrom(a)
  b[-1] += v
  b[-1] = b[-1]
  (before, listFrom(a))
}`);
    const { run } = compiled(ce, 'f');
    const created: Arr[] = [];
    ce.arrayCreated = (a) => void created.push(a);
    const epoch = ce._objectStoreEpoch;
    expect(run(-4294967297)).toEqual([
      [0, 1],
      [0, -4294967296],
    ]);
    expect(created).toHaveLength(1);
    expect(created[0]._read(2).re).toBe(-4294967296);
    expect(created[0].version).toBe(1);
    expect(ce._objectStoreEpoch).toBe(epoch + 1);
  });

  test('reads the current storage after an exchange', () => {
    const { ce } = engine(`let f = (v: integer) => do {
  let a = arrayFrom([0, 1], "integer")
  let b = arrayFrom([v], "integer")
  swap(a, b)
  (listFrom(a), listFrom(b))
}`);
    expect(compiled(ce, 'f').run(3)).toEqual([[3], [0, 1]]);
  });

  test('the engine handles negative, absent and invalid indices', () => {
    const { ce } = engine(`let f = (i: real) => do {
  let a = arrayFrom([1, 2], "integer")
  a[i]
}
let g = (i: real) => do {
  let a = arrayFrom([1, 2], "integer")
  a[i] = 7
  a[1]
}`);
    const read = compiled(ce, 'f').run;
    const write = compiled(ce, 'g').run;
    expect(read(-1)).toBe(2);
    expect(write(-2)).toBe(7);
    for (const i of [0, -3, 3, 1.5]) {
      expect(read(i)).toBeNaN();
      expect(() => write(i)).toThrow(/out-of-range/);
    }
  });

  test('a host can change the cells but cannot feed a symbolic integer to arithmetic', () => {
    const { ce } = engine(
      'let f = (v: integer) => do { let a = arrayFrom([v], "integer"); a[1] + 1 }'
    );
    ce.declare('unresolved', 'integer');
    const { run } = compiled(ce, 'f');
    ce.arrayCreated = (a) => void a._store(1, ce.number(9));
    expect(run(2)).toBe(10);
    ce.arrayCreated = (a) => void a._store(1, ce.box('unresolved'));
    expect(() => run(2)).toThrow(/numeric integer cell/);
  });

  test.each([
    'let a = arrayFrom([v / 2], "integer"); a[1]',
    'let a = arrayFrom(repeat(v / 2, 2), "integer"); a[1]',
    'let a = arrayFrom([v], "integer"); a[1] = v / 2; a[1]',
    'let a = arrayFrom([v], "integer"); a',
    'let a = arrayFrom([v], "rational"); a[1]',
    'let a = arrayFrom([v], "number"); a[1] = sqrt(-1); a[1]',
    'let a = arrayFrom([v], "number"); a[1] = [1, 2]; a[1]',
    'let a = arrayFrom(repeat([v], 2), "number"); a[1]',
    'let a = arrayFrom(repeat(true, v), "number"); a[1]',
    'let a = arrayFrom([v], "number"); a',
  ])('declines %s', (body) => {
    const { ce } = engine(`let f = (v: integer) => do { ${body} }`);
    expect(declined(ce, 'f')).not.toBe('');
  });

  test.each(['integer', 'number'])('a boxed %s input and other modes decline', (cell) => {
    const { ce } = engine(`let f = (a: array<${cell}>) => a[1]
let g = (v: integer) => do { let a = arrayFrom([v], "${cell}"); a[1] }`);
    expect(declined(ce, 'f')).toMatch(/expression cells/);
    for (const mode of ['complex', 'bigint'] as const)
      expect(compile(fn(ce, 'g'), { mode }).success).toBe(false);
    for (const to of ['glsl', 'interval-js'] as const)
      expect(compile(fn(ce, 'g'), { to }).success).toBe(false);
  });
});

describe('THE INVERSE OF A PIXEL', () => {
  // `255 - p.r` for `p.r: Byte`, an alias of `integer<0..255>`, is
  // `integer<0..255>`, so it proves `Byte` and the pixel compiles.
  const source = `function invert(p: Pixel) -> Pixel { Pixel(255 - p.r, 255 - p.g, 255 - p.b, p.a) }
let px = arrayFrom([Pixel(1, 2, 3, 4)], "Pixel")
let f = (i: integer) => invert(px[i]).r
`;

  test('the inverse of a channel is a byte, in both runs', () => {
    const { ce } = engine(source);
    expect(compiled(ce, 'f').run(1)).toBe(254);
    expect(interpreted(engine(source).ce, 'f', 1)).toBe(254);
  });
});

test.each([true, false])(
  'array identity is checked across engines with entryChecks=%s',
  (entryChecks) => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `let put = (a: array<integer<0..255>>, x: integer) => do {
    a[1] = x
    a[1]
  }`
    );
    const run = compile(ce.box('put').evaluate(), {
      fallback: false,
      entryChecks,
    }).run as Run;
    const other = new ComputeEngine();
    const cells = new Uint8Array([9]);
    expect(() => run(other.array(cells), 5)).toThrow(/object-foreign-engine/);
    expect(cells[0]).toBe(9);
    const local = ce.array(new Uint8Array([9]));
    expect(run(local, 5)).toBe(5);
  }
);

// CE-3500. A typed array of integers stores 0 for NaN, so the NaN of a
// remainder whose dividend is past 2^53 became a finite number.
describe('A LOST REMAINDER STORED IN A CELL OF INTEGERS', () => {
  const lcg = `let lcg = (seed: integer, count: integer) => do {
  let x = seed
  let out = arrayFrom(repeat(0, count), "integer<0..32767>")
  for k in 1..count {
    x = (1103515245 * x + 12345) % 2147483648
    out[k] = floor(x / 65536)
  }
  listFrom(out)
}
`;
  const list = (x: unknown) => Array.from(x as ArrayLike<number>);

  test('the store throws, where it stored 0', () => {
    const { ce } = engine(lcg);
    const { run } = compiled(ce, 'lcg');
    // The first product stays below 2^53.
    expect(list(run(7, 1))).toEqual([19564]);
    expect(ce.box(['lcg', 7, 5]).evaluate().toString()).toBe(
      '[19564,9806,10868,22674,32531]'
    );
    expect(() => run(7, 5)).toThrow(/incompatible-type/);
  });

  test.each([
    [
      'through a function',
      `let step = (x: integer) => (1103515245 * x + 12345) % 2147483648
let f = (n: integer) => do { a[1] = floor(step(n) / 65536); a[1] }`,
    ],
    [
      'through a branch',
      `let f = (n: integer) => do {
  let x = (1103515245 * n + 12345) % 2147483648
  a[1] = if n > 0 { floor(x / 65536) } else { 0 }
  a[1]
}`,
    ],
    [
      'through a list',
      `let f = (n: integer) => do {
  let xs = [floor(((1103515245 * n + 12345) % 2147483648) / 65536), 1]
  a[1] = xs[1]
  a[1]
}`,
    ],
  ])('the remainder is followed %s', (_label, source) => {
    const { ce } = engine(
      `let a = arrayFrom([0, 0], "integer<0..32767>")\n${source}`
    );
    const { run } = compiled(ce, 'f');
    expect(run(7)).toBe(interpreted(ce, 'f', 7));
    expect(interpreted(ce, 'f', 900000001)).toBe(3579);
    expect(() => run(900000001)).toThrow(/incompatible-type/);
  });

  test('a byte of a tuple cell', () => {
    const { ce } = engine(
      `let px = arrayFrom(repeat(Pixel(0, 0, 0, 0), 2), "Pixel")
let f = (n: integer) => do {
  px[1] = Pixel(min(255, max(0, (1103515245 * n) % 256)), 0, 0, 255)
  px[1].r
}`
    );
    const { run } = compiled(ce, 'f');
    expect(run(3)).toBe(interpreted(ce, 'f', 3));
    expect(interpreted(ce, 'f', 900000001)).toBe(109);
    expect(() => run(900000001)).toThrow(/incompatible-type/);
  });

  test('a later byte of a tuple cell: the store that throws writes nothing', () => {
    const { ce } = engine(
      `let px = arrayFrom(repeat(Pixel(1, 2, 3, 4), 2), "Pixel")
let f = (n: integer) => do {
  px[1] = Pixel(7, 8, min(255, max(0, (1103515245 * n) % 256)), 255)
  px[1].r
}`
    );
    const { run } = compiled(ce, 'f');
    const version = array(ce, 'px').version;
    expect(() => run(900000001)).toThrow(/incompatible-type/);
    expect(cells(ce, 'px').slice(0, 4)).toEqual([1, 2, 3, 4]);
    expect(array(ce, 'px').version).toBe(version);
    expect(run(3)).toBe(7);
    expect(cells(ce, 'px').slice(0, 4)).toEqual([7, 8, 71, 255]);
  });

  test('a channel of a color cell', () => {
    const source = `let cs = arrayFrom(repeat(rgb(0, 0, 0), 2), "color")
let f = (n: integer) => do {
  cs[1] = rgb(((1103515245 * n) % 256) / 255, 0, 0)
  round(255 * cs[1].r)
}`;
    const { ce } = engine(source);
    const { run } = compiled(ce, 'f');
    expect(run(3)).toBe(interpreted(engine(source).ce, 'f', 3));
    expect(interpreted(engine(source).ce, 'f', 900000001)).toBe(109);
    expect(() => run(900000001)).toThrow(/incompatible-type/);
    expect(cells(ce, 'cs').slice(0, 4)).toEqual([71, 0, 0, 255]);
  });

  test('no test of a lost remainder where the program bounds the dividend, or has no remainder', () => {
    const { ce } = engine(
      `let a = arrayFrom([1, 2, 3], "Byte")
let bounded = (n: integer<0..1000>) => do { a[1] = (n * 7) % 5; a[1] }
let plain = (n: integer) => do { a[1] = n; a[1] }`
    );
    for (const name of ['bounded', 'plain']) {
      const { result, run } = compiled(ce, name);
      expect(result.code).not.toMatch(/_stored/);
      // The proof that a value is finite (`dropCellChecks()`) does not read
      // the range of the declared type of `n`, so `bounded` keeps `_icell`.
      if (name === 'plain') expect(result.code).not.toMatch(/_icell/);
      expect(run(9)).toBe(interpreted(ce, name, 9));
    }
  });
});
