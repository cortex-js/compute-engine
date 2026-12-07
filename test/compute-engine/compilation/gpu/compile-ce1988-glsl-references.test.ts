/**
 * The option `references` on the target `glsl` (CE-1988, stage C;
 * `docs/plans/2026-11-29-ce1988-function-value-bindings.md`, section 6): a
 * local that a function value keeps is an input of the shader, which the
 * host declares as a uniform of the type `lowered`, and `readReferences()`
 * gives the value of each uniform.
 *
 * `hostShade(f)` compiles the call `kernelFn(kernelX, kernelY)` of the
 * function value that it received, as a host that draws a pixel function on
 * the GPU does. The shaders are not run here: the tests check the text, the
 * list and the values.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

type Shade = {
  ce: ComputeEngine;
  /** For each call of the host: the result on `glsl` with the option, the
   *  values of its references, the result without the option, and the
   *  result on JavaScript with the option. */
  calls: { glsl: any; values: Record<string, unknown>; plain: any; js: any }[];
};

function engine(): Shade {
  const ce = new ComputeEngine();
  const shade: Shade = { ce, calls: [] };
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
        shade.calls.push({
          glsl,
          values: glsl.success ? glsl.readReferences(f) : {},
          plain: compile(call, { to: 'glsl' }),
          js: compile(call, { references: true }),
        });
      } finally {
        ce.popScope();
      }
      return ce.number(0);
    },
  });
  return shade;
}

const TICK =
  '(t: real) => do { let turn = t / 10; let c = hsv(120, 1, t / 100); let on = t > 5; hostShade((x: real, y: real) => if on { x + y + turn + c.g } else { 0 }) }';

/** The calls of the host for the ticks 10 and 20 of `TICK`, compiled or
 *  interpreted. */
function ticks(compiled: boolean): Shade['calls'] {
  const shade = engine();
  const frame = executeEpsil(shade.ce, TICK).value;
  if (compiled) {
    const r = compile(frame, { fallback: false });
    expect(r.success).toBe(true);
    for (const t of [10, 20]) (r.run as (t: number) => unknown)(t);
  } else
    for (const t of [10, 20])
      shade.ce.function('Apply', [frame, shade.ce.number(t)]).evaluate();
  expect(shade.calls).toHaveLength(2);
  return shade.calls;
}

describe('CE-1988: REFERENCES ON GLSL', () => {
  let warn: jest.SpyInstance;
  beforeAll(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterAll(() => warn.mockRestore());

  test.each([
    ['a compiled callback', true],
    ['an interpreted callback', false],
  ])('%s: each reference is an input of the shader', (_, compiled) => {
    const calls = ticks(compiled);
    for (const { glsl } of calls) {
      expect(glsl.success).toBe(true);
      // The uniforms: a real is a float, a boolean a bool, a colour a vec4.
      expect(
        Object.fromEntries(
          glsl.references.map((r: any) => [r.name, [r.kind, r.type, r.lowered]])
        )
      ).toEqual({
        turn: ['local', 'real', 'float'],
        on: ['local', 'boolean', 'bool'],
        c: ['local', 'color', 'vec4'],
      });
      // The shader reads each reference by its name, and no value of the
      // call is in its text.
      expect(glsl.code).toMatch(/_fn_ir_u0_kernelFn\(kernelX, kernelY, /);
      for (const name of ['turn', 'on', 'c'])
        expect(glsl.code).toMatch(new RegExp(`\\b${name}\\b`));
      // A reference is not a free symbol: the host does not supply it by
      // another way.
      expect([...glsl.freeSymbols].sort()).toEqual(['kernelX', 'kernelY']);
      expect(glsl.run).toBeUndefined();
    }
    // The same text at each tick: one shader for the two ticks.
    expect(calls[1].glsl.code).toBe(calls[0].glsl.code);
    expect(calls[1].glsl.preamble).toBe(calls[0].glsl.preamble);
    // The values of the uniforms at each tick. A colour is its sRGB
    // channels and its alpha: `hsv(120, 1, v)` is the green `(0, v, 0)`.
    expect(calls[0].values).toEqual({ turn: 1, on: true, c: [0, 0.1, 0, 1] });
    expect(calls[1].values).toEqual({ turn: 2, on: true, c: [0, 0.2, 0, 1] });
  });

  test('the list of JavaScript has the same names', () => {
    for (const { glsl, js } of ticks(true)) {
      expect(js.success).toBe(true);
      expect(js.references.map((r: any) => r.name).sort()).toEqual(
        glsl.references.map((r: any) => r.name).sort()
      );
    }
  });

  test('without the option: a decline from compiled code, the value in the shader from the interpreter', () => {
    for (const { plain } of ticks(true)) {
      expect(plain.success).toBe(false);
      expect(plain.diagnostic.message).toMatch(/option references/);
    }
    // From the interpreter, as before: the values of the call are in the
    // text, so the two ticks give two shaders.
    const [a, b] = ticks(false);
    expect(a.plain.success).toBe(true);
    expect(a.plain.references).toBeUndefined();
    expect(b.plain.preamble).not.toBe(a.plain.preamble);
  });

  test('another target declines', () => {
    const shade = engine();
    let message = '';
    shade.ce.declare('hostInterval', {
      signature: '(any) -> real',
      keeps: false,
      evaluate: ([f]: readonly Expression[]) => {
        shade.ce.pushScope();
        try {
          shade.ce.declare('kernelFn', { value: f });
          shade.ce.declare('kernelX', 'real');
          const r = compile(
            shade.ce.function('kernelFn', [shade.ce.symbol('kernelX')]),
            { to: 'interval-js', references: true, fallback: false as never }
          );
          message = r.success ? 'compiled' : (r.diagnostic?.message ?? '');
        } catch (e) {
          message = (e as Error).message;
        } finally {
          shade.ce.popScope();
        }
        return shade.ce.number(0);
      },
    });
    const frame = executeEpsil(
      shade.ce,
      '(t: real) => do { let turn = t / 10; hostInterval((x: real) => x + turn) }'
    ).value;
    shade.ce.function('Apply', [frame, shade.ce.number(10)]).evaluate();
    expect(message).toMatch(/references.*on the target interval-js/);
  });
});
