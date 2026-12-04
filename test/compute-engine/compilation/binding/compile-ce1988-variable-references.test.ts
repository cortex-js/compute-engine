/**
 * The `variable` references of the option `references` (CE-1988, stage D;
 * `docs/plans/2026-11-29-ce1988-function-value-bindings.md`, sections 5.1
 * and 5.2): a variable of the engine whose value a compilation would put in
 * its code is read at each run from its definition, so a new value needs no
 * new compilation.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine, StaleReferenceError } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

const PROGRAM = `let speed: real = 2
let n = 3
let flag = true
let tint = rgb(1, 0, 0)
let table = [1, 2, 3]
let half = (x: real) => x * speed / 2
let kernel = (x: real, y: real) => if flag { half(x) + y + n + tint.r + table[1] } else { 0 }`;

const LOOP =
  '(ky: integer) => do { let acc = 0; for kx in 0..3 { acc = acc + kernel(kx, ky) }; acc }';

function setup(program = PROGRAM, loopSource = LOOP) {
  const ce = new ComputeEngine();
  executeEpsil(ce, program);
  const loop = executeEpsil(ce, loopSource).value;
  const interpreted = (y = 2): number =>
    ce.function('Apply', [loop, ce.number(y)]).N().re;
  return { ce, loop, interpreted };
}

describe('CE-1988: VARIABLE REFERENCES', () => {
  let warn: jest.SpyInstance;
  beforeAll(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterAll(() => warn.mockRestore());

  test('a variable of a reference lane is read at each run, also through a helper', () => {
    const { ce, loop, interpreted } = setup();
    const deps = new Set<string>();
    const r: any = compile(loop, { references: true, symbolDeps: deps });
    expect(r.success).toBe(true);
    // `n` has a numeric type that the value gives: it is a real.
    expect(
      Object.fromEntries(
        r.references.map((x: any) => [x.name, [x.kind, x.type, x.lowered]])
      )
    ).toEqual({
      speed: ['variable', 'real', 'number'],
      n: ['variable', 'real', 'number'],
      flag: ['variable', 'boolean', 'boolean'],
      tint: ['variable', 'color', 'color'],
      // A list of numbers (CE-2100).
      table: ['variable', 'list<real>', 'array'],
    });
    // A function keeps the rule of before: the value is in the code, and
    // the name tells the host to compile again.
    expect([...deps].sort()).toEqual(['half', 'kernel']);
    expect(r.freeSymbols).toEqual([]);
    expect(r.run(2)).toBe(34);
    expect(r.run(2)).toBe(interpreted());
    // New values, with no new compilation.
    executeEpsil(ce, 'speed = 4\nn = 3.5\ntint = hsv(0, 1, 0.5)');
    expect(r.run(2)).toBe(40);
    expect(r.run(2)).toBe(interpreted());
    // A list of another length (CE-2100).
    executeEpsil(ce, 'table = [11, 2, 3, 4]');
    expect(r.run(2)).toBe(80);
    expect(r.run(2)).toBe(interpreted());
    executeEpsil(ce, 'flag = false');
    expect(r.run(2)).toBe(0);
    expect(r.run(2)).toBe(interpreted());
  });

  test('readReferences() gives the values, and an input of run() wins', () => {
    const { ce, loop } = setup();
    const r: any = compile(loop, { references: true });
    expect(r.readReferences()).toEqual({
      speed: 2,
      n: 3,
      flag: true,
      tint: { space: 'rgb', c0: 1, c1: 0, c2: 0, alpha: undefined },
      table: [1, 2, 3],
    });
    // With `speed = 0`: half(x) is 0.
    expect(r.run(2, { speed: 0 })).toBe(28);
    executeEpsil(ce, 'speed = 4');
    expect(r.readReferences().speed).toBe(4);
  });

  test('without the option the result is the one of before', () => {
    const { loop } = setup();
    const deps = new Set<string>();
    const r: any = compile(loop, { symbolDeps: deps });
    expect(r.references).toBeUndefined();
    expect(r.readReferences).toBeUndefined();
    expect([...deps].sort()).toEqual([
      'flag',
      'half',
      'kernel',
      'n',
      'speed',
      'table',
      'tint',
    ]);
  });

  test('a stale reference throws: a variable declared again, a value of another type', () => {
    const { ce, loop } = setup();
    const r: any = compile(loop, { references: true });
    executeEpsil(ce, 'n = 2 + 3i');
    let error: unknown;
    try {
      r.run(2);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(StaleReferenceError);
    expect((error as StaleReferenceError).reference).toBe('n');
    executeEpsil(ce, 'n = 3');
    expect(r.run(2)).toBe(34);
    executeEpsil(ce, 'let speed: real = 10');
    expect(() => r.run(2)).toThrow(StaleReferenceError);
    expect(() => r.readReferences()).toThrow(StaleReferenceError);
  });

  test('a ranged type is checked at each run', () => {
    const { ce, loop } = setup(
      'let level: real<0..1> = 0.5\nlet kernel = (x: real, y: real) => x + y + level'
    );
    const r: any = compile(loop, { references: true });
    expect(r.references).toEqual([
      { name: 'level', kind: 'variable', type: 'real<0..1>', lowered: 'number' },
    ]);
    expect(r.run(2)).toBe(16);
    ce.symbol('level').value = 0.25;
    expect(r.run(2)).toBe(15);
  });

  test('a name of an option, a constant and a variable that the code assigns are not references', () => {
    const { ce, loop } = setup(
      'let speed: real = 2\nconst k = 5\nlet kernel = (x: real, y: real) => x + y + speed + k'
    );
    // A name that the caller gives as an input keeps that meaning.
    const given: any = compile(loop, {
      references: true,
      inputs: { speed: 'real' },
    });
    expect(given.references).toEqual([]);
    expect(given.freeSymbols).toEqual(['speed']);
    // A constant stays in the code.
    const r: any = compile(loop, { references: true });
    expect(r.references.map((x: any) => x.name)).toEqual(['speed']);
    // A variable that the code assigns is read and written by `assigns`.
    executeEpsil(ce, 'let total = 0');
    const writer = executeEpsil(
      ce,
      '(t: real) => do { total = total + t * speed; total }'
    ).value;
    const w: any = compile(writer, { references: true });
    expect(w.success).toBe(true);
    expect(w.assigns).toEqual(['total']);
    expect(w.references.map((x: any) => x.name)).toEqual(['speed']);
    expect(w.run(3)).toBe(6);
    ce.symbol('speed').value = 10;
    expect(w.run(1)).toBe(16);
  });

  test('with a local of a function value, and on glsl', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let gain: real = 3');
    const seen: any[] = [];
    ce.declare('hostFill', {
      signature: '(any) -> real',
      keeps: false,
      evaluate: ([f]) => {
        ce.pushScope();
        try {
          ce.declare('kernelFn', { value: f });
          ce.declare('kx', 'real');
          const call = ce.function('kernelFn', [ce.symbol('kx')]);
          const js: any = compile(call, { references: true });
          const glsl: any = compile(call, { to: 'glsl', references: true });
          seen.push({
            js: js.references,
            value: js.run({ ...js.readReferences(f), kx: 1 }),
            glsl: glsl.references,
            uniforms: glsl.readReferences(f),
            code: glsl.code,
          });
        } finally {
          ce.popScope();
        }
        return ce.number(0);
      },
    });
    const tick = compile(
      executeEpsil(
        ce,
        '(t: real) => do { let turn = t / 10; hostFill((x: real) => x * gain + turn) }'
      ).value,
      { fallback: false }
    );
    expect(tick.success).toBe(true);
    (tick.run as (t: number) => unknown)(10);
    ce.symbol('gain').value = 5;
    (tick.run as (t: number) => unknown)(20);
    const kinds = (list: any[]) =>
      Object.fromEntries(list.map((r) => [r.name, [r.kind, r.lowered]]));
    for (const call of seen) {
      expect(kinds(call.js)).toEqual({
        turn: ['local', 'number'],
        gain: ['variable', 'number'],
      });
      expect(kinds(call.glsl)).toEqual({
        turn: ['local', 'float'],
        gain: ['variable', 'float'],
      });
      expect(call.code).toMatch(/\bgain\b/);
    }
    // x * gain + turn at x = 1.
    expect(seen.map((c) => c.value)).toEqual([4, 7]);
    expect(seen.map((c) => c.uniforms)).toEqual([
      { turn: 1, gain: 3 },
      { turn: 2, gain: 5 },
    ]);
  });
});

describe('CE-1988: A VARIABLE THAT HOLDS A FORMULA IS NOT A REFERENCE', () => {
  test('a formula that reads an input of the caller keeps the rule of before', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.assign('x', 2);
    ce.declare('gain', 'real');
    ce.assign('gain', ce.box(['Multiply', 2, 'x'], { form: 'raw' } as never));
    const expr = ce.box(['Add', 'gain', 'x']);
    const options = { inputs: { x: 'real' } };
    const plain: any = compile(expr, options);
    const r: any = compile(expr, { ...options, references: true });
    expect(r.success).toBe(true);
    expect(r.references).toEqual([]);
    // gain is 2x for the x of the run.
    expect(r.run({ x: 3 })).toBe(plain.run({ x: 3 }));
    expect(r.run({ x: 3 })).toBe(9);
  });

  test('a boolean formula', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.assign('x', 2);
    ce.declare('enabled', 'boolean');
    ce.assign('enabled', ce.box(['Greater', 'x', 0], { form: 'raw' } as never));
    const r: any = compile(ce.box(['If', 'enabled', 1, 0]), {
      references: true,
    });
    expect(r.success).toBe(true);
    // The formula stays in the code; `x`, which it reads, is the reference.
    expect(r.references.map((v: any) => v.name)).toEqual(['x']);
    expect(r.run()).toBe(1);
    ce.assign('x', -1);
    expect(r.run()).toBe(0);
  });

  test('a reference that later holds a formula is stale', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.assign('x', 2);
    ce.declare('gain', 'real');
    ce.assign('gain', 5);
    const r: any = compile(ce.box(['Add', 'gain', 1]), { references: true });
    expect(r.references.map((v: any) => v.name)).toEqual(['gain']);
    expect(r.run()).toBe(6);
    ce.assign('gain', ce.box(['Multiply', 2, 'x'], { form: 'raw' } as never));
    expect(() => r.run()).toThrow(StaleReferenceError);
  });
});

describe('CE-1988: A VARIABLE OF A SCOPE THAT THE HOST PUSHED FOR ONE CALL', () => {
  test('the reference is stale at the next call, and a new compilation reads the new variable', () => {
    const ce = new ComputeEngine();
    let row: any;
    let compiles = 0;
    let stale = 0;
    const values: { compiled: number; interpreted: number }[] = [];
    ce.declare('hostFill', {
      signature: '(any, real) -> real',
      evaluate: ([f, s]) => {
        ce.pushScope();
        try {
          ce.declare('kernelFn', { value: f });
          ce.declare('scale', { type: 'real', value: s.re });
          ce.declare('kx', 'real');
          const call = ce.box(['Multiply', ['kernelFn', 'kx'], 'scale']);
          const fresh = () => {
            compiles += 1;
            return compile(call, { references: true });
          };
          row ??= fresh();
          let refs: Record<string, unknown>;
          try {
            refs = row.readReferences(f);
          } catch (e) {
            if (!(e instanceof StaleReferenceError)) throw e;
            stale += 1;
            row = fresh();
            refs = row.readReferences(f);
          }
          const compiled = row.run({ ...refs, kx: 1 }) as number;
          ce.assign('kx', 1);
          values.push({ compiled, interpreted: call.N().re });
          return ce.number(compiled);
        } finally {
          ce.popScope();
        }
      },
    });
    executeEpsil(
      ce,
      'let tick = (t: real) => do { let turn = t / 10; hostFill((x: real) => x + turn, 10 * t) }\n[tick(1), tick(2)]'
    );
    // (1 + turn) * scale: 1.1 * 10, then 1.2 * 20.
    expect(values.map((v) => v.compiled)).toEqual([11, 24]);
    for (const v of values) expect(v.compiled).toBeCloseTo(v.interpreted, 12);
    expect(row.references.map((r: any) => [r.name, r.kind])).toEqual([
      ['turn', 'local'],
      ['scale', 'variable'],
    ]);
    // The scope of the first call is gone at the second: one stale
    // reference, one new compilation.
    expect([compiles, stale]).toEqual([2, 1]);
  });
});

describe('CE-1988: A CALL WITH NUMBER OPERANDS IS A FORMULA', () => {
  test('a variable that holds f(2) is not a reference', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.assign('x', 2);
    executeEpsil(ce, 'let f = (t: real) => t * x');
    ce.declare('gain', 'real');
    ce.assign('gain', ce.box(['f', 2], { form: 'raw' } as never));
    const expr = ce.box(['Add', 'gain', 'x']);
    const options = { inputs: { x: 'real' } };
    const plain: any = compile(expr, options);
    const r: any = compile(expr, { ...options, references: true });
    expect(r.success).toBe(plain.success);
    expect((r.references ?? []).map((v: any) => v.name)).not.toContain('gain');
    // gain is f(2) = 2x for the x of the run: 2 * 3 + 3.
    if (r.success) expect(r.run({ x: 3 })).toBe(9);
  });

  test('a reference that later holds f(2) is stale', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.assign('x', 2);
    executeEpsil(ce, 'let f = (t: real) => t * x');
    ce.declare('gain', 'real');
    ce.assign('gain', 5);
    const r: any = compile(ce.box(['Add', 'gain', 1]), { references: true });
    expect(r.run()).toBe(6);
    ce.assign('gain', ce.box(['f', 2], { form: 'raw' } as never));
    expect(() => r.run()).toThrow(StaleReferenceError);
  });
});

describe('CE-1988: A VARIABLE OF A SCOPE THAT THE CALLER IS NOT IN', () => {
  test('it is not a reference, and the result runs from the scope of the caller', () => {
    const ce = new ComputeEngine() as any;
    const scope = ce.createScope({}, ce.context.lexicalScope);
    let expr: any;
    ce._inScope(scope, () => {
      ce.declare('g', 'real');
      ce.assign('g', 2);
      expr = ce.box(['Add', 'g', 1]);
    });
    const deps = new Set<string>();
    const r: any = compile(expr, { references: true, symbolDeps: deps });
    expect(r.success).toBe(true);
    // As without the option: the value is in the code, the name in
    // `symbolDeps`.
    expect(r.references).toEqual([]);
    expect([...deps]).toEqual(['g']);
    expect(r.run()).toBe(3);
    expect(r.run()).toBe(expr.evaluate().re);
    // Compiled from inside the scope, the variable is a reference there.
    const inside: any = ce._inScope(scope, () =>
      compile(expr, { references: true })
    );
    expect(inside.references.map((v: any) => v.name)).toEqual(['g']);
    ce._inScope(scope, () => ce.assign('g', 7));
    expect(ce._inScope(scope, () => inside.run())).toBe(8);
    expect(() => inside.run()).toThrow(StaleReferenceError);
  });
});
