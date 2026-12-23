import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards';
import { expectTypeBetween } from '../../utils';

//
// `RuntimeError(code)` — the runtime counterpart of a written `Error(…)`
// (`library/core.ts`). A written `Error` node is a static diagnostic that
// invalidates every tree above it; `RuntimeError("neg")` is a VALID
// application whose evaluation produces the `Error("neg")` value. Its result
// type is `never`: a signature describes the successes (docs/ERROR-MODEL.md
// §4), and this operator has none. User ruling 2026-09-03: the code only —
// no `where` operand, which names the offending sub-expression of a static
// diagnostic and has no runtime meaning.
//

let ce: ComputeEngine;
beforeEach(() => {
  ce = new ComputeEngine();
});

describe('RuntimeError — the boxed application', () => {
  test('is a valid application typed `never`', () => {
    const e = ce.box(['RuntimeError', "'neg'"]);
    expect(e.operator).toBe('RuntimeError');
    expect(e.isValid).toBe(true);
    expect(e.type.toString()).toBe('never');
  });

  test('evaluates to the `Error(code)` value, for a string or an ErrorCode', () => {
    const v = ce.box(['RuntimeError', "'neg'"]).evaluate();
    expect(v.toString()).toBe('Error("neg")');
    expect(v.type.toString()).toBe('error');
    expect(v.isValid).toBe(false);
    expect(
      ce
        .box(['RuntimeError', ['ErrorCode', "'bad-arg'", 3]])
        .evaluate()
        .toString()
    ).toBe('Error(ErrorCode("bad-arg", 3))');
    // `.N()` is the same value: there is nothing numeric to approximate.
    expect(ce.box(['RuntimeError', "'neg'"]).N().toString()).toBe(
      'Error("neg")'
    );
  });

  test('a symbolic code stays inert', () => {
    const v = ce.box(['RuntimeError', 'c']).evaluate();
    expect(v.operator).toBe('RuntimeError');
  });

  test('the code of an ErrorCode is evaluated each time (CE-3910)', () => {
    const e = ce.box(['RuntimeError', ['ErrorCode', 'code', 1]]);
    // A code with no value stays a name.
    expect(e.evaluate().json).toEqual(['Error', ['ErrorCode', 'code', 1]]);
    ce.assign('code', ce.string('first'));
    expect(e.evaluate().json).toEqual(['Error', ['ErrorCode', "'first'", 1]]);
    ce.assign('code', ce.string('second'));
    expect(e.evaluate().json).toEqual(['Error', ['ErrorCode', "'second'", 1]]);
    // The operands of a written `Error` stay as written.
    const written = ['Error', ['ErrorCode', 'code', 1]];
    expect(ce.box(written).evaluate().json).toEqual(written);
  });

  test('the details of an ErrorCode are evaluated each time (CE-3720)', async () => {
    const e = ce.box([
      'RuntimeError',
      ['ErrorCode', "'c'", ['Add', 'u', 1], ['String', "'v'", 'u']],
    ]);
    ce.assign('u', 5);
    const first = ['Error', ['ErrorCode', "'c'", 6, "'v5'"]];
    expect(e.evaluate().json).toEqual(first);
    expect((await e.evaluateAsync()).json).toEqual(first);
    expect(e.N().json).toEqual(first);
    ce.assign('u', 7);
    expect(e.evaluate().json).toEqual([
      'Error',
      ['ErrorCode', "'c'", 8, "'v7'"],
    ]);
    // The details of a written `Error` stay as written.
    const written = ['Error', ['ErrorCode', "'c'", ['Add', 'u', 1]]];
    expect(ce.box(written).evaluate().json).toEqual(written);
  });

  test('an `incompatible-type` ErrorCode with one detail evaluates', () => {
    ce.assign('u', 5);
    expect(
      ce.box(['ErrorCode', "'incompatible-type'", 'u']).evaluate().json
    ).toEqual(['ErrorCode', "'incompatible-type'", 5]);
  });

  test('an error that holds a list with a failed cell is typed `error`', () => {
    const list = ['List', 1, ['Error', "'a'"]];
    for (const json of [
      ['ErrorCode', "'q'", list],
      ['Error', ['ErrorCode', "'q'", list]],
      ['Error', "'q'", list],
    ])
      expect(ce.box(json as any).type.toString()).toBe('error');
  });

  test('a failing arm does not reach the result type of a literal', () => {
    const g = ce.box([
      'Function',
      ['If', ['Greater', 'x', 0], 'x', ['RuntimeError', "'neg'"]],
      'x',
    ]);
    expect(g.isValid).toBe(true);
    // The result is the type of the other arm, `x`, whose type is `unknown`:
    // the same type as with an arm that does not fail (`If(x > 0, x, 3)`).
    expect(g.type.toString()).toBe('(x: unknown) -> unknown');
  });

  // CE-3154: a failing operand of a selecting operator does not make the
  // application `never`: another operand can still give the value.
  test('a failing arm does not make the selection `never`', () => {
    ce.declare('a', 'integer');
    ce.declare('b', 'boolean');
    const fail = ['RuntimeError', "'x'"];
    const typed = (json: unknown, atMost: string) =>
      expectTypeBetween(ce.box(json as any), { atMost });
    typed(['If', ['Greater', 'a', 1], fail, 2], 'integer');
    typed(['If', ['Greater', 'a', 1], 2, fail], 'integer');
    typed(['Which', ['Greater', 'a', 1], fail, 'True', 2], 'integer');
    typed(['And', 'b', fail], 'boolean');
    typed(['Add', ['If', ['Greater', 'a', 1], fail, 2], 1], 'integer');
    // A later operand decides: `And(RuntimeError("x"), False)` is `False`.
    typed(['And', fail, 'b'], 'boolean');
    expect(ce.box(['And', fail, 'False']).evaluate().isSame(ce.False)).toBe(
      true
    );
    expect(ce.box(['Or', fail, 'True']).evaluate().isSame(ce.True)).toBe(true);
  });

  test('an arithmetic over a selection with a failing arm evaluates', () => {
    ce.declare('a', 'integer');
    const e = ce.box([
      'Add',
      ['If', ['Greater', 'a', 1], ['RuntimeError', "'x'"], 2],
      1,
    ]);
    expect(e.isValid).toBe(true);
    expect(e.subs({ a: 0 }).evaluate().toString()).toBe('3');
    expect(e.subs({ a: 5 }).evaluate().toString()).toBe('Error("x")');
  });

  test('a user function returns the error value on the failing branch', () => {
    ce.declare('g', {
      value: ce.box([
        'Function',
        ['If', ['Greater', 'x', 0], 'x', ['RuntimeError', "'neg'"]],
        'x',
      ]),
    });
    expect(ce.box(['g', 1]).evaluate().toString()).toBe('1');
    const bad = ce.box(['g', -1]).evaluate();
    expect(isFunction(bad, 'Error')).toBe(true);
    expect(bad.toString()).toBe('Error("neg")');
    // A selecting operator that never demands the failing arm is unaffected.
    expect(
      ce
        .box(['If', 'True', 5, ['RuntimeError', "'x'"]])
        .evaluate()
        .toString()
    ).toBe('5');
  });

  test('arity and operand kind are checked statically, like any operator', () => {
    // These are STATIC diagnostics on the application itself, not runtime
    // error values: the boxed tree is invalid.
    expect(ce.box(['RuntimeError']).isValid).toBe(false);
    expect(ce.box(['RuntimeError', 5]).isValid).toBe(false);
    expect(ce.box(['RuntimeError', "'a'", 'x']).toString()).toContain(
      'unexpected-argument'
    );
  });

  test('as a non-final statement it short-circuits the block', () => {
    expect(
      ce
        .box(['Block', ['RuntimeError', "'stop'"], 42])
        .evaluate()
        .toString()
    ).toBe('Error("stop")');
  });

  test('LaTeX round-trips through the generic function spelling', () => {
    const e = ce.box(['RuntimeError', "'neg'"]);
    expect(e.latex).toBe('\\operatorname{RuntimeError}(\\text{neg})');
    expect(ce.parse(e.latex).json).toEqual(['RuntimeError', "'neg'"]);
  });

  test('the javascript target throws for it as the final result, and fails closed on it elsewhere, naming the operator', () => {
    ce.declare('g', {
      value: ce.box([
        'Function',
        ['If', ['Greater', 'x', 0], 'x', ['RuntimeError', "'neg'"]],
        'x',
      ]),
    });
    ce.declare('y', 'real');
    const final = compile(ce.box(['g', 'y']), {
      constantFold: false,
      fallback: false,
    });
    expect(final.run!({ y: 2 })).toBe(2);
    expect(() => final.run!({ y: -1 })).toThrow('neg');

    // The sum could read the error as a value.
    const r = compile(ce.box(['Add', ['g', 'y'], 1]), { constantFold: false });
    expect(r?.success).toBe(false);
    expect(r?.error).toMatch(/RuntimeError/);
    expect(r?.error).toMatch(/Could not compile/);
  });

  test('JavaScript needs a typed input and throws only on a selected error', () => {
    ce.declare('g', {
      value: ce.box([
        'Function',
        ['If', ['Greater', 'x', 0], 'x', ['RuntimeError', "'neg'"]],
        'x',
      ]),
    });
    const r = compile(ce.box(['g', 'y']), { constantFold: false });
    expect(r?.success).toBe(false);
    expect(r?.error).toMatch(/input `y` has no type/);
    expect(r?.error).toMatch(/Could not compile/);

    ce.declare('y', 'real');
    const f = compile(ce.box(['g', 'y']), { constantFold: false });
    expect(f?.success).toBe(true);
    expect(f?.run!({ y: 2 })).toBe(2);
    expect(() => f?.run!({ y: -1 })).toThrow('neg');
  });

  test('JavaScript still declines a standalone error, naming the operator', () => {
    const r = compile(ce.box(['RuntimeError', "'neg'"]), {
      constantFold: false,
    });
    expect(r?.success).toBe(false);
    expect(r?.error).toMatch(/RuntimeError/);
  });
});
