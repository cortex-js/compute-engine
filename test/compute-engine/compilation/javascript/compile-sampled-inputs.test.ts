/**
 * The option `sampled` of `compile()` and `prepare()` (CE-4662): a part that
 * depends on no sampled input is computed once for each `prepare()`, and the
 * value of a call is that of `run()`. The rule is in
 * `docs/COMPILATION-MODEL.md`, "Sampled inputs".
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { createJavaScriptRuntime } from '../../../../src/runtime';
import { createIntervalRuntime } from '../../../../src/compute-engine/compilation/interval-runtime';

type Vars = Record<string, any>;

function engine() {
  const ce = new ComputeEngine();
  for (const n of ['x', 'y', 'a']) ce.declare(n, 'real');
  ce.declare('N', 'integer');
  ce.declare('L', 'list<real>');
  ce.assign(
    'f',
    ce.box([
      'Function',
      ['Multiply', 'u', ['Sum', ['Sin', 'k'], ['Tuple', 'k', 1, 'm']]],
      'u',
      'm',
    ] as any)
  );
  return ce;
}

const SUM = ['Sum', ['Sin', ['Multiply', 'k', 'a']], ['Tuple', 'k', 1, 'N']];

const compiled = (expr: any, options: any = {}, ce = engine()): any =>
  compile(ce.box(expr), {
    fallback: false,
    sampled: ['x', 'y'],
    ...options,
  });

/** A list whose reads of the first element are counted. */
function countedList(xs: number[]) {
  const list = [...xs];
  const reads = { count: 0 };
  Object.defineProperty(list, 0, {
    enumerable: true,
    get: () => ((reads.count += 1), xs[0]),
  });
  return { list, reads };
}

/** The plain data of a result, as a host stores it. */
const stored = (r: any) =>
  JSON.parse(
    JSON.stringify({
      code: r.code,
      preambleOnce: r.preambleOnce,
      preamblePerCall: r.preamblePerCall,
      calling: r.calling,
      entryPlan: r.entryPlan,
      reconstructionDigits: r.reconstructionDigits,
      runtimeVersion: r.runtimeVersion,
      sampled: r.sampled,
    })
  );

const PROGRAMS: [string, any][] = [
  ['a sum', ['Subtract', 'y', SUM]],
  [
    'a sum inside a loop over a sampled input',
    ['Sum', ['Multiply', 'y', 'j', SUM], ['Tuple', 'j', 1, 5]],
  ],
  ['an arm', ['If', ['Less', 'x', 0], SUM, 'y']],
  ['a user function', ['Add', ['f', 'x', 'N'], ['f', 'y', 'N']]],
  [
    'a user function with two values of one argument',
    ['Add', ['f', 'x', 'N'], ['f', 'y', 3]],
  ],
  ['the mean of a list', ['Subtract', 'x', ['Mean', 'L']]],
  ['two sums', ['Add', ['Multiply', 'x', SUM], ['f', 'y', 'N'], SUM]],
  ['a condition', ['And', ['Greater', 'x', 0], ['Greater', SUM, 0]]],
  ['no sampled input', SUM],
  ['only sampled inputs', ['Add', ['Sin', 'x'], 'y']],
];
const FIXED: Vars[] = [
  { N: 7, a: 1.3, L: [3, 1, 4, 1.5] },
  { N: 12, a: -0.7, L: [9, -2, 6] },
];
const SAMPLES: Vars[] = [
  { x: 2.5, y: -3 },
  { x: -1, y: 2 },
  { x: 2.5, y: -3 },
];

describe('prepare() gives the value of run()', () => {
  for (const mode of ['strict', 'complex'])
    test.each(PROGRAMS)(`${mode}: %s`, (_, expr) => {
      const r = compiled(expr, { mode });
      const load = createJavaScriptRuntime().loadPrepared(stored(r));
      // Two functions in use at once keep their own values.
      const calls = FIXED.map((f) => [f, r.prepare(f), load(f)] as const);
      for (const s of SAMPLES)
        for (const [f, call, loaded] of calls) {
          const value = r.run({ ...f, ...s });
          expect(call(s)).toEqual(value);
          expect(loaded(s)).toEqual(value);
        }
    });

  const box = (o: Vars): Vars =>
    Object.fromEntries(
      Object.entries(o).map(([k, v]) => [
        k,
        Array.isArray(v)
          ? v.map((z) => ({ lo: z, hi: z }))
          : { lo: v, hi: v + (k === 'x' ? 0.5 : 0) },
      ])
    );
  test.each(PROGRAMS)('interval-js: %s', (_, expr) => {
    const r = compiled(expr, { to: 'interval-js' });
    const load = createIntervalRuntime().loadPrepared(stored(r));
    const calls = FIXED.map(
      (f) => [f, r.prepare(box(f)), load(box(f))] as const
    );
    for (const s of SAMPLES)
      for (const [f, call, loaded] of calls) {
        const value = r.run(box({ ...f, ...s }));
        expect(call(box(s))).toEqual(value);
        expect(loaded(box(s))).toEqual(value);
      }
  });

  test('the bigint mode', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    ce.declare('N', 'integer');
    const r = compiled(
      ['Add', 'n', ['Sum', ['Square', 'k'], ['Tuple', 'k', 1, 'N']]],
      { mode: 'bigint', sampled: ['n'] },
      ce
    );
    expect(r.sampled.code).toBeDefined();
    expect(r.prepare({ N: 10n })({ n: 3n })).toBe(388n);
  });
});

describe('what is computed once', () => {
  const MEAN = ['Mean', 'L'];

  test('a part that depends on no sampled input', () => {
    const r = compiled(['Subtract', 'x', MEAN]);
    const { list, reads } = countedList([1, 2, 6]);
    const at = r.prepare({ L: list });
    expect(at({ x: 3 })).toBe(0);
    const once = reads.count;
    expect(at({ x: 4 })).toBe(1);
    expect(reads.count).toBe(once);
    // The control: `run()` reads the list at each call.
    r.run({ x: 4, L: list });
    expect(reads.count).toBeGreaterThan(once);
  });

  test('a part under a condition, only when the condition needs it', () => {
    const r = compiled(['If', ['Less', 'x', 0], MEAN, 'x']);
    const { list, reads } = countedList([1, 2, 6]);
    const at = r.prepare({ L: list });
    const before = reads.count;
    expect(at({ x: 5 })).toBe(5);
    expect(reads.count).toBe(before);
    expect(at({ x: -1 })).toBe(3);
    const once = reads.count;
    expect(once).toBeGreaterThan(before);
    expect(at({ x: -2 })).toBe(3);
    expect(reads.count).toBe(once);
  });

  test('not a random draw', () => {
    const r = compiled(['Add', 'x', ['Multiply', 'a', ['Random']], SUM]);
    const at = r.prepare({ a: 1, N: 3 });
    expect(at({ x: 0 })).not.toBe(at({ x: 0 }));
  });

  test('not a call of a function of the host', () => {
    const ce = engine();
    let calls = 0;
    ce.declare('hostTick', {
      signature: '(real) -> real',
      evaluate: ([v]) => ((calls += 1), v),
    } as any);
    const r = compiled(['Add', 'x', ['hostTick', 'a']], {}, ce);
    const at = r.prepare({ a: 1 });
    at({ x: 0 });
    at({ x: 0 });
    expect(calls).toBe(2);
  });

  test('a part that throws throws at each call', () => {
    const r = compiled(['Subtract', 'x', ['Mean', 'L']]);
    expect(() => r.prepare({ L: 'abc' })({ x: 1 })).toThrow(TypeError);
  });
});

describe('the inputs of prepare()', () => {
  const N3 = { N: 3, a: 1 };

  test('an input that is not sampled is read from the first object', () => {
    const r = compiled(['Add', 'x', SUM]);
    const at = r.prepare(N3);
    expect(at({ x: 1, N: 50 })).toBe(r.run({ x: 1, ...N3 }));
  });

  test('the values are read at prepare()', () => {
    const r = compiled(['Add', ['Multiply', 'x', 'a'], SUM]);
    const inputs = { ...N3 };
    const at = r.prepare(inputs);
    inputs.a = 100;
    expect(at({ x: 2 })).toBe(r.run({ x: 2, ...N3 }));
  });

  test('a name of `vars` is read at each call', () => {
    const r = compiled(['Add', 'x', SUM], { vars: { x: '_.u' } });
    const at = r.prepare(N3);
    expect(at({ u: 5 }) - at({ u: 1 })).toBeCloseTo(4, 12);
  });

  test('after a decline, prepare() runs the interpreter', () => {
    const ce = engine();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const r = compile(ce.box(['Add', 'x', ['Foo', 'a']]), {
      sampled: ['x'],
    }) as any;
    warn.mockRestore();
    expect(r.success).toBe(false);
    expect(r.prepare({ a: 1 })({ x: 2 })).toEqual(r.run({ a: 1, x: 2 }));
  });

  test('a function literal and GLSL have no prepare()', () => {
    const f = compiled(['Function', ['Add', 't', 1], 't'], { sampled: ['t'] });
    expect(f.prepare).toBeUndefined();
    expect(f.run(1)).toBe(2);
    expect(compiled(['Add', 'x', 'a'], { to: 'glsl' }).prepare).toBeUndefined();
  });

  test('a value that is not an array of names throws', () => {
    expect(() => compiled('x', { sampled: 'x' })).toThrow('`sampled`');
  });

  test('stored code of a compilation without the option is refused', () => {
    const r = compiled('x', { sampled: undefined });
    expect(r.prepare).toBeUndefined();
    expect(() => createJavaScriptRuntime().loadPrepared(stored(r))).toThrow(
      '`sampled`'
    );
  });
});

describe('what is not kept', () => {
  test('an element that run() does not read is not computed', () => {
    const ce = new ComputeEngine();
    ce.declare('xs', 'list<integer>');
    ce.declare('k', 'integer');
    const r = compiled(
      ['At', ['Map', ['Function', ['Divide', 6, 'a'], 'a'], 'xs'], 'k'],
      { mode: 'bigint', sampled: ['k'] },
      ce
    );
    // 6/4 is not an integer, and `run()` reads 6/3 only.
    const xs = [4n, 3n, 5n];
    expect(r.run({ xs, k: 2n })).toBe(2n);
    expect(r.prepare({ xs })({ k: 2n })).toBe(2n);
  });

  test('a list read at one index is not built', () => {
    const r = compiled(
      [
        'At',
        ['Map', ['Function', ['Multiply', 'k', 'a'], 'k'], ['Range', 1, 'N']],
        'M',
      ],
      { sampled: ['M'], inputs: { M: 'integer' } }
    );
    // The list would not fit in memory.
    expect(r.prepare({ N: 2 ** 31, a: 2 })({ M: 3 })).toBe(6);
  });

  test('a list that a loop reads whole is kept', () => {
    const r = compiled([
      'Sum',
      [
        'Abs',
        [
          'Subtract',
          'x',
          [
            'At',
            [
              'Map',
              ['Function', ['Exp', ['Multiply', 'k', 'a']], 'k'],
              ['Range', 1, 'N'],
            ],
            'j',
          ],
        ],
      ],
      ['Tuple', 'j', 1, 'N'],
    ]);
    const f = { N: 4, a: 0.5 };
    expect(r.prepare(f)({ x: 3 })).toBe(r.run({ ...f, x: 3 }));
  });

  test.each(['javascript', 'interval-js'])(
    'on %s, code that counts its Loop passes throws at each call',
    (to) => {
      const ce = engine();
      const loop = (n: string, term: any) => [
        'Loop',
        ['Assign', 's', ['Add', 's', term]],
        ['Element', 'k', ['Range', 1, n]],
      ];
      const r = compiled(
        [
          'Block',
          ['Declare', 's', "'real'", 0],
          loop('N', ['Sin', 'k']),
          loop('M', 'x'),
          's',
        ],
        { to, sampled: ['x'], iterationBudget: 100, inputs: { M: 'integer' } },
        ce
      );
      const at = r.prepare({ N: 60, M: 60 });
      expect(() => at({ x: 1 })).toThrow();
      expect(() => at({ x: 1 })).toThrow();
    }
  );

  test('in the bigint mode, the first failure decides the value', () => {
    const ce = new ComputeEngine();
    for (const n of ['j', 'm', 'n']) ce.declare(n, 'integer');
    const r = compiled(
      [
        'Sum',
        ['Add', ['Mod', 'k', 'm'], ['Factorial', 'n']],
        ['Tuple', 'k', 1, 'j'],
      ],
      { mode: 'bigint', sampled: ['j'] },
      ce
    );
    const f = { m: 0n, n: -1n };
    expect(r.prepare(f)({ j: 2n })).toEqual(r.run({ ...f, j: 2n }));
  });

  test('a key that a `vars` text reads', () => {
    const r = compiled(['Add', 'x', ['Multiply', 'a', SUM]], {
      vars: { x: '_.a' },
      sampled: ['x'],
    });
    const at = r.prepare({ N: 3 });
    for (const a of [2, 3]) expect(at({ a })).toBe(r.run({ N: 3, a }));
  });

  test('a sampled input named `__proto__` is read', () => {
    const ce = engine();
    ce.declare('__proto__', 'real');
    const r = compiled(
      ['Add', { sym: '__proto__' }, SUM],
      { sampled: ['__proto__'] },
      ce
    );
    const given = Object.fromEntries([['__proto__', 2]]);
    const f = { N: 3, a: 1 };
    expect(r.prepare(f)(given)).toBe(
      r.run(Object.fromEntries([...Object.entries(f), ['__proto__', 2]]))
    );
  });

  test('interval-js code with an enclosure compiles', () => {
    const e = ['Add', 'x', ['Sin', 'c'], ['Sin', 'a']];
    const ce = engine();
    ce.assign('c', ce.box(['Enclosure', 0, 1]));
    const r = compiled(e, { to: 'interval-js', sampled: ['x'] }, ce);
    const one = { lo: 1, hi: 1 };
    expect(r.prepare({ a: one })({ x: one })).toEqual(
      r.run({ a: one, x: one })
    );
  });
});

describe('a batch', () => {
  const expr = ['Add', ['Multiply', 'x', ['Mean', 'L']], SUM];
  const x = Float64Array.of(1, 2, 3, 4);

  test('computes the part once, with the values of run()', async () => {
    const r = compiled(expr);
    const plain = compiled(expr, { sampled: undefined });
    const inputs = { x, N: 5, a: 2, L: [1, 2, 6] };
    const options = { shared: ['L'] };
    const expected = plain.broadcast(inputs, options);
    expect(r.broadcast(inputs, options)).toEqual(expected);
    // Other values of the inputs in the next batch.
    const other = { ...inputs, N: 9 };
    expect(r.broadcast(other, options)).toEqual(
      plain.broadcast(other, options)
    );
    expect(
      createJavaScriptRuntime().loadBroadcast(stored(r))(inputs, options)
    ).toEqual(expected);
  });

  test('with a column that is not sampled', () => {
    const r = compiled(expr);
    const plain = compiled(expr, { sampled: undefined });
    const inputs = { x: 1, N: Float64Array.of(1, 2, 3), a: 2, L: [1, 2, 6] };
    const options = { shared: ['L'] };
    expect(r.broadcast(inputs, options)).toEqual(
      plain.broadcast(inputs, options)
    );
  });

  test('interval-js', () => {
    const e = ['Add', 'x', SUM];
    const inputs = { x: Float64Array.of(1, 2, 3, 4), N: 5, a: 2 };
    expect(compiled(e, { to: 'interval-js' }).broadcast(inputs)).toEqual(
      compiled(e, { to: 'interval-js', sampled: undefined }).broadcast(inputs)
    );
  });
});
