/**
 * A function literal that reads a local of compiled code, given to a
 * function of the host declared `keeps: false` (CE-1988, stage B;
 * `docs/COMPILATION-MODEL.md`, "Function values";
 * `docs/plans/2026-11-29-ce1988-function-value-bindings.md`, section 3).
 *
 * `hostApply(f)` applies `f` to 1 before it returns (`keeps: false`), and
 * records the function value that it received; `hostKeep(f)` can keep it
 * (the default); `hostTwo(f, y)` applies `f` to `y` (`keeps: false`). Each
 * program runs compiled on one engine and interpreted
 * on another, and the values are compared.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';
import {
  ENGINE_ENTRIES,
  runtimeOf,
} from '../../../../src/compute-engine/compilation/ir/print-js';
import {
  engineRuntimeSource,
  makeSysHelpers,
} from '../../../../src/compute-engine/compilation/javascript-runtime';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PRELUDE = `
function paint(turn: real) -> real { hostApply((x: real) => x + turn) }
function pass(f: any) -> real { hostApply(f) }
function passKeep(f: any) -> real { hostKeep(f) }
type Bitmap = tuple<w: integer>
protocol Fill {
  function fill(self: Self, c: any) -> real
}
type Bitmap is Fill {
  function fill(self: Bitmap, c: any) -> real { hostApply(c) }
}
let picture = Bitmap(3)
let q: real
`;

type Host = {
  ce: ComputeEngine;
  received: Expression[];
  /** The run of the compiled code, which `hostNest` calls. */
  nested?: (t: number) => unknown;
  /** What `hostCompile` got when it compiled the function value. */
  compiled: string[];
};

function engine(program: string): Host {
  const ce = new ComputeEngine();
  const host: Host = { ce, received: [], compiled: [] };
  const apply = (f: Expression, x: number): number =>
    ce.function('Apply', [f, ce.number(x)]).evaluate().re;
  ce.declare('hostApply', {
    signature: '(any) -> real',
    keeps: false,
    evaluate: ([f]) => {
      host.received.push(f);
      return ce.number(apply(f, 1));
    },
  });
  ce.declare('hostTwo', {
    signature: '(any, real) -> real',
    keeps: false,
    evaluate: ([f, y]) => ce.number(apply(f, y.re)),
  });
  ce.declare('hostKeep', {
    signature: '(any) -> real',
    evaluate: ([f]) => {
      host.received.push(f);
      return ce.number(0);
    },
  });
  // Runs the code that called it (once), then applies its function.
  let depth = 0;
  ce.declare('hostNest', {
    signature: '(any) -> real',
    keeps: { 0: false },
    evaluate: ([f]) => {
      let inner = 0;
      if (depth === 0) {
        depth += 1;
        try {
          inner = Number(host.nested!(100));
        } finally {
          depth -= 1;
        }
      }
      return ce.number(apply(f, 1) + inner);
    },
  });
  // Compiles the function value, as the root and as a function that a
  // loop calls (the form of a pixel loop), then applies it.
  ce.declare('hostCompile', {
    signature: '(any) -> real',
    keeps: false,
    evaluate: ([f]) => {
      const root = compile(f, { to: 'javascript' });
      host.compiled.push(root.success ? root.code : root.diagnostic!.message);
      ce.pushScope();
      try {
        ce.declare('kernelFn', { value: f });
        ce.declare('kernelX', 'integer');
        const loop = compile(ce.function('kernelFn', [ce.symbol('kernelX')]), {
          to: 'javascript',
          inputs: { kernelX: 'integer' },
        });
        host.compiled.push(loop.success ? loop.code : loop.diagnostic!.message);
      } finally {
        ce.popScope();
      }
      return ce.number(apply(f, 1));
    },
  });
  const result = executeEpsil(ce, PRELUDE + program);
  const errors = result.diagnostics.filter((d) => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map((d) => d.message).join());
  return host;
}

/** The values of `frame` at each of `ticks`, compiled and interpreted, and
 *  the hosts. */
function both(program: string, ticks: number[] = [10]) {
  const a = engine(`let frame = ${program}`);
  const r = compile(a.ce.expr('frame').evaluate(), {
    to: 'javascript',
    fallback: false,
  });
  expect(r.success).toBe(true);
  const run = r.run as (t: number) => unknown;
  a.nested = run;
  const compiled = ticks.map((t) => run(t));
  const b = engine(`let frame = ${program}`);
  b.nested = (t) => b.ce.expr(['frame', t]).evaluate().re;
  const interpreted = ticks.map((t) => b.ce.expr(['frame', t]).evaluate().re);
  return { compiled, interpreted, code: r.code, a, b };
}

function declined(program: string, options: object = {}): string {
  const { ce } = engine(`let frame = ${program}`);
  const r = compile(ce.expr('frame').evaluate(), {
    to: 'javascript',
    ...options,
  });
  expect(r.success).toBe(false);
  return r.diagnostic?.message ?? '';
}

const WITNESS =
  '(t: real) => do { let turn = t / 10; hostApply((x: real) => x + turn) }';

describe('A FUNCTION LITERAL THAT READS A LOCAL, AT A POSITION THAT DOES NOT KEEP', () => {
  let warn: jest.SpyInstance;
  beforeAll(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterAll(() => warn.mockRestore());

  test('the witness gives the values of the interpreter over 8 ticks', () => {
    const ticks = [0, 1, 2, 3, 4, 5, 6, 7];
    const { compiled, interpreted, code, a } = both(WITNESS, ticks);
    expect(compiled).toEqual([1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7]);
    expect(compiled).toEqual(interpreted);
    expect(code).toMatchInlineSnapshot(`
      "(a0, _ = {}) => {
        const v3 = null;
        const v5 = _SYS.slots.store(0, (a0 / 10));
        const v6 = _SYS.hosts[0](v3);
        return v6;
      }"
    `);
    // One function value for the program: the same object at each tick,
    // applied to the same argument, gives the value of each tick (the
    // memo of the application reads the version of the local).
    expect(new Set(a.received).size).toBe(1);
  });

  test('the function value has the type of the interpreter`s', () => {
    const { a, b } = both(WITNESS);
    expect(a.received[0].type.toString()).toBe(b.received[0].type.toString());
    expect(a.received[0].json).toEqual(b.received[0].json);
  });

  test('a write in the function reaches the local (row 2)', () => {
    const { compiled, interpreted, code } = both(
      '(t: real) => do { let turn = t; hostApply((x: real) => do { turn = turn + x; turn }); turn }'
    );
    expect(compiled).toEqual([11]);
    expect(compiled).toEqual(interpreted);
    expect(code).toMatchInlineSnapshot(`
      "(a0, _ = {}) => {
        const v1 = null;
        const v3 = _SYS.slots.store(0, a0);
        const v4 = _SYS.hosts[0](v1);
        const v5 = _SYS.slots.read(0);
        return v5;
      }"
    `);
  });

  test.each([
    ['a parameter of the root', '(t: real) => hostApply((x: real) => x + t)'],
    [
      'a loop variable',
      '(t: real) => do { let acc = 0; for i in 1..3 { acc = acc + hostApply((x: real) => x + i * t) }; acc }',
    ],
    ['a parameter of a user function', '(t: real) => paint(t / 10)'],
    [
      'a write in a loop',
      '(t: real) => do { let n = 0; for i in 1..3 { hostApply((x: real) => do { n = n + x * i; n }) }; n }',
    ],
    [
      'a write in a branch',
      '(t: real) => do { let n = t; if t > 5 { hostApply((x: real) => do { n = n * 2; n }) }; n }',
    ],
    [
      'through a user function',
      '(t: real) => do { let k = t; pass((x: real) => x + k) }',
    ],
    [
      'through a protocol method',
      '(t: real) => do { let turn = t / 10; picture.fill((x: real) => x + turn) }',
    ],
    [
      'two literals',
      '(t: real) => do { let k = t; let a = hostApply((x: real) => do { k = k + 1; k }); a + hostApply((x: real) => x + k) }',
    ],
  ])('%s gives the values of the interpreter', (_, program) => {
    const { compiled, interpreted } = both(program, [2, 7]);
    expect(compiled).toEqual(interpreted);
  });

  test('a run that starts inside a call of the host gives the value of the interpreter', () => {
    const { compiled, interpreted } = both(
      '(t: real) => do { let turn = t; hostNest((x: real) => x + turn) }',
      [1]
    );
    // The inner run gives 101; the outer function still reads 1.
    expect(compiled).toEqual([103]);
    expect(compiled).toEqual(interpreted);
  });

  test('the host`s compile of the function value declines', () => {
    const { a, b, compiled, interpreted } = both(
      '(t: real) => do { let turn = t / 10; hostCompile((x: real) => x + turn) }'
    );
    expect(compiled).toEqual(interpreted);
    expect(a.compiled).toHaveLength(2);
    for (const m of a.compiled) expect(m).toMatch(/turn.*option references/);
    // From the interpreter, the value is put in the code, as before.
    expect(b.compiled[0]).toMatch(/1 \+ a0/);
  });

  test('a colour of one space is captured', () => {
    const { compiled, interpreted } = both(
      '(t: real) => do { let c = rgb(t / 10, 0, 0); hostApply((x: real) => x + c.r) }',
      [2, 7]
    );
    expect(compiled).toEqual(interpreted);
  });

  test('a program that captures no name gives the code of before', () => {
    const { code } = both('(t: real) => hostApply((x: real) => x + 1)');
    expect(code).toMatchInlineSnapshot(`
      "(a0, _ = {}) => {
        const v2 = _SYS.hosts[0](null);
        return v2;
      }"
    `);
  });
});

describe('WHAT DECLINES (SECTION 3.7)', () => {
  let warn: jest.SpyInstance;
  beforeAll(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterAll(() => warn.mockRestore());

  test('a position that can keep', () => {
    expect(
      declined(
        '(t: real) => do { let turn = t; hostKeep((x: real) => x + turn) }'
      )
    ).toMatch(/reads turn, a name of the compiled code.*keeps: false/);
    // Through a user function: the position that the value reaches.
    expect(
      declined('(t: real) => do { let k = t; passKeep((x: real) => x + k) }')
    ).toMatch(/reads k, a name of the compiled code.*keeps: false/);
  });

  test('a callback of Map or the body of a Sum', () => {
    expect(
      declined(
        '(t: real) => do { let k = t; sum(map((i) => hostApply((x: real) => x + k), [1, 2])) }'
      )
    ).toMatch(
      /reads `k`, a name of the compiled code, in a body that is evaluated several times/
    );
  });

  test('a function that writes a parameter of the compiled function (row 3)', () => {
    expect(
      declined(
        '(t: real) => do { hostApply((x: real) => do { t = t + x; t }); t }'
      )
    ).toMatch(/writes `t`, a parameter of the compiled function/);
  });

  test('a function that writes a local of another lane', () => {
    expect(
      declined(
        '(t: real) => do { let c = rgb(t, 0, 0); hostApply((x: real) => do { c = rgb(0, t, 0); x }) }'
      )
    ).toMatch(/writes `c`, a local of type `color.*real, integer or boolean/);
  });

  test.each([
    ['a string', 'let name = "ab"', 'string', 'x + 1 + 0 * stringLength(name)'],
    // A list of numbers (CE-2100) and a point (CE-2066,
    // `compile-ce2066-tuple-references.test.ts`) are held; a list of lists
    // is not.
    ['a list of lists', 'let L = [[1, 2], [3, 4]]', 'list', 'x + L[1][1]'],
  ])('a captured %s that the function reads', (_, local, type, body) => {
    const name = local.split(' ')[1];
    expect(
      declined(`(t: real) => do { ${local}; hostApply((x: real) => ${body}) }`)
    ).toMatch(
      new RegExp(
        `\`${name}\` is of type \`(${type}).*holds only a real, an integer, a boolean or a colour`
      )
    );
  });

  test('a function that writes a local, given to a user function', () => {
    expect(
      declined(
        '(t: real) => do { let k = t; pass((x: real) => do { k = k + x; k }) }'
      )
    ).toMatch(/writes `k`, and is given to a user function/);
  });

  test('an input of the compilation', () => {
    expect(
      declined('(t: real) => hostApply((x: real) => x + q)', {
        inputs: { q: 'real' },
      })
    ).toMatch(/reads q, a name of the compiled code or an input/);
  });

  test('another argument of the call writes the local', () => {
    const { ce } = engine('');
    const f = executeEpsil(
      ce,
      '(t: real) => do { let k = t; hostTwo((x: real) => x + k, do { k = 5; 1 }) }'
    ).value;
    const r = compile(f, { to: 'javascript' });
    expect(r.success).toBe(false);
    expect(r.diagnostic?.message).toMatch(/other argument writes k/);
  });

  // A name of the compiled code is captured only in the text of the
  // literal: the record has no activation for the body of a function that
  // the literal calls, and the code reads back only what the literal
  // writes. Each program gives the interpreter's value through the
  // fallback.
  test.each([
    [
      'a helper that writes the local',
      '(t: real) => do { let k = t; function bump(x: real) scope { k = k + x; k }; hostApply((x: real) => bump(x)); k }',
      [3, 4],
    ],
    [
      'a helper of an outer block that reads the local',
      '(t: real) => do { let k = t; function addK(x: real) { x + k }; do { let offset = 1; hostApply((x: real) => addK(x) + offset) } }',
      [4, 5],
    ],
  ])('%s', (_, program, values) => {
    // (Both decline first at the local `function` statement.)
    expect(declined(program)).toMatch(
      /a function definition that is not the binding of its calls|calls (addK|bump), which reads or writes k/
    );
    const a = engine(`let frame = ${program}`);
    const r = compile(a.ce.expr('frame').evaluate(), { to: 'javascript' });
    const run = r.run as (t: number) => unknown;
    const b = engine(`let frame = ${program}`);
    const interpreted = [2, 3].map(
      (t) => b.ce.expr(['frame', t]).evaluate().re
    );
    expect(interpreted).toEqual(values);
    expect([2, 3].map((t) => run(t))).toEqual(interpreted);
  });

  test('a function that the literal calls reads a name of the compiled code', () => {
    const program = `function addQ(x: real) -> real { x + q }
let frame = (t: real) => do { let q = t; hostApply((x: real) => addQ(x)) }`;
    const { ce } = engine(program);
    const r = compile(ce.expr('frame').evaluate(), { to: 'javascript' });
    expect(r.diagnostic?.message).toMatch(
      /calls `addQ`, which reads or writes `q`/
    );
  });

  // The literal of a function on a cycle of calls: a call between the
  // store and the application by the host could store the slot again.
  test.each([
    [
      'a recursive call in another argument of the host',
      `function rec(d: integer) -> real { let k = d; hostTwo((x: real) => x + k, if d > 0 { rec(d - 1) } else { 0 }) }
let frame = (t: integer) => rec(t)`,
      'rec',
      [3, 6],
    ],
    [
      'a recursive call in the user function that receives the literal',
      `function pass3(f: any, d: integer) -> real { let r = if d > 0 { rec2(d - 1) } else { 0 }; hostApply(f) + r }
function rec2(d: integer) -> real { let k = d; pass3((x: real) => x + k, d) }
let frame = (t: integer) => rec2(t)`,
      'rec2',
      [6, 10],
    ],
  ])('%s', (_, program, holder, values) => {
    const a = engine(program);
    const f = a.ce.expr('frame').evaluate();
    const r = compile(f, { to: 'javascript' });
    expect(r.success).toBe(false);
    expect(r.diagnostic?.message).toMatch(
      new RegExp(`in the function \`${holder}\`, which is on a cycle of calls`)
    );
    const run = r.run as (t: number) => unknown;
    const b = engine(program);
    const interpreted = [2, 3].map(
      (t) => b.ce.expr(['frame', t]).evaluate().re
    );
    expect(interpreted).toEqual(values);
    expect([2, 3].map((t) => run(t))).toEqual(interpreted);
  });

  test('a parallel for', () => {
    expect(
      declined(
        '(t: real) => do { let s = 0; parallel for i in 1..3 { s += i }; let k = t; hostApply((x: real) => x + k) + s }'
      )
    ).toMatch(
      /a parallel for in a program that gives the host a function literal that reads `k`/
    );
  });

  test.each([['glsl'], ['interval-js']])('the target %s', (to) => {
    expect(declined(WITNESS, { to })).toMatch(
      /`hostApply` of the host, on this target/
    );
  });
});

describe('THE POINTS OF STORE AND READ (SECTION 3.4)', () => {
  test('each entry of _SYS that reaches the engine is listed', () => {
    const ce = new ComputeEngine();
    const plain = new Set(
      Object.getOwnPropertyNames(makeSysHelpers(engineRuntimeSource(ce)))
    );
    // Every feature that binds an entry to the engine.
    const sys = runtimeOf(
      ce,
      [],
      { names: [], refs: [], makers: [], stores: false, cellAccess: false },
      [],
      undefined,
      undefined,
      { slots: [], literals: [] }
    );
    const bound = Object.getOwnPropertyNames(sys).filter((k) => !plain.has(k));
    expect(bound.sort()).toEqual(['arrays', 'hosts', 'slots', 'state']);
    for (const k of bound) expect(Object.keys(ENGINE_ENTRIES)).toContain(k);
  });

  test('the other entries import no module of the engine', () => {
    const source = readFileSync(
      join(
        __dirname,
        '../../../../src/compute-engine/compilation/javascript-runtime.ts'
      ),
      'utf8'
    );
    const imports = [
      ...source.matchAll(/^import (?!type)[^;]*? from '([^']+)'/gms),
    ].map((m) => m[1]);
    for (const m of imports)
      expect(m).not.toMatch(
        /boxed-expression|global-types|compute-engine\/index|\.\.\/index/
      );
  });
});
