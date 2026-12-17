import { ComputeEngine } from '../../../../src/compute-engine.js';
import { hasAsyncOnlyApplication } from '../../../../src/compute-engine/boxed-expression/async-only-descendants.js';
import { hasDeferredEffect } from '../../../../src/compute-engine/boxed-expression/effects-inference.js';

describe('quotation construction', () => {
  test('rule construction runs pattern requests and defers the body and guard', () => {
    const ce = new ComputeEngine();
    const draw = ['Random'];
    const request = ['Evaluate', draw];
    for (const body of [
      ['Rule', ['Add', 'x', request], 1],
      ['ReplaceAll', ['Function', request, 'x'], ['Rule', 'x', 1]],
      ['ReplaceAll', 3, ['List', ['Rule', ['Sin', request], 1]]],
      ['ReplaceAll', draw, ['Rule', 3, 1]],
      ['ReplaceAll', 3, ['Rule', 3, draw]],
      ['ReplaceAll', 3, ['Rule', 3, 1, ['Function', draw]]],
    ]) {
      expect(ce.box(body).effects).toEqual(['random']);
      expect(ce.box(['Function', body, 'v']).type.effects).toEqual(['random']);
    }
    for (const body of [
      ['Rule', draw, draw],
      ['Rule', 'x', 1, ['Function', draw]],
      ['Rule', ['Hold', request], 1],
      ['ReplaceAll', ['Hold', draw], ['Rule', draw, 1]],
    ]) {
      expect(ce.box(body).isPure).toBe(true);
      expect(ce.box(['Function', body, 'v']).type.effects).toBeUndefined();
    }
    expect(ce.box(['ReplaceAll', 'x', 'rules']).effects).toBe('any');
  });

  test('wildcards bind the replacement while the guard and RHS retain their closures', () => {
    const ce = new ComputeEngine();
    const pattern = ['Add', 'literal', '_u', ['Evaluate', 'read']];
    const rhs = ['Add', '_u', 'offset'];
    const predicate = ['Function', ['Greater', 'u', 'cutoff'], 'u'];
    const rule = ['Rule', pattern, rhs, predicate];
    expect(ce.box(rule).freeVariables).toEqual(['cutoff', 'offset', 'read']);
    const call = ['ReplaceAll', 'target', rule];
    expect(ce.box(call).freeVariables).toEqual([
      'cutoff', 'offset', 'read', 'target',
    ]);
    expect(ce.box(['Function', call, 'offset', 'read']).freeVariables).toEqual([
      'cutoff', 'target',
    ]);
  });

  test('only active pattern escapes and applied replacements require async work', async () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Tick', {
      signature: '() -> number',
      evaluateAsync: async () => ce.number(++calls),
    });
    const tick = ['Tick'];
    expect(hasAsyncOnlyApplication(ce.box(['Rule', tick, tick]))).toBe(false);
    const pattern = ['If', 'False', ['Evaluate', tick], 0];
    const rule = ce.box(['Rule', pattern, tick]);
    expect(hasAsyncOnlyApplication(rule)).toBe(true);
    const stored = await rule.evaluateAsync();
    expect(calls).toBe(1);
    expect(hasAsyncOnlyApplication(stored)).toBe(false);
    const applied = ce.box(['ReplaceAll', 0, ['Rule', 0, tick]]);
    expect(hasAsyncOnlyApplication(applied)).toBe(true);
    expect((await applied.evaluateAsync()).json).toBe(2);
    expect(calls).toBe(2);
  });

  test('inline release constructs the quote before the body takes control', () => {
    const ce = new ComputeEngine();
    const draw = ['Evaluate', ['Random']];
    for (const body of [
      ['Function', draw, 'x'],
      ['If', 'False', draw, 0],
    ]) {
      const release = ['ReleaseHold', ['Hold', body]];
      expect(ce.box(release).effects).toEqual(['random']);
      expect(ce.box(['Function', release, 'w']).type.effects).toEqual(['random']);
    }
    const literal = ['Function', ['Evaluate', 'x'], 'x'];
    const outer = ce.box(['ReleaseHold', ['Hold', literal]]);
    expect(outer.freeVariables).toEqual(['x']);
  });

  test('an async escape runs even when the released branch is skipped', async () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Tick', {
      signature: '() -> number',
      evaluateAsync: async () => ce.number(++calls),
    });
    const branch = ['If', 'False', ['Evaluate', ['Tick']], 0];
    const release = ce.box(['ReleaseHold', ['Hold', branch]]);
    expect(hasAsyncOnlyApplication(release)).toBe(true);
    expect(calls).toBe(0);
    expect((await release.evaluateAsync()).json).toBe(0);
    expect(calls).toBe(1);
  });

  test('construction and release charge a draw to the frame that runs it', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.box(['Hold', ['Random']]).evaluate());
    for (const body of [['Random'], ['ReleaseHold', 'h']]) {
      const quoted = ce.box(['Hold', body]);
      expect(quoted.isPure).toBe(true);
      expect(quoted.effects).toBeUndefined();
      expect(ce.box(['ReleaseHold', quoted.evaluate()]).effects).toEqual([
        'random',
      ]);

      const computed = ce.box(['Hold', ['Evaluate', body]]);
      expect(computed.isPure).toBe(false);
      expect(computed.effects).toEqual(['random']);
      expect(ce.box(['ReleaseHold', computed.evaluate()]).isPure).toBe(true);
    }
  });

  test('runtime and function effects agree on the active requests', () => {
    const ce = new ComputeEngine();
    const request = ['Evaluate', ['Random']];
    for (const body of [
      ['Hold', ['If', 'False', request, 0]],
      ['IsSame', 1, ['Add', 0, request]],
      ['CanonicalForm', ['Hold', ['Multiply', 0, request]]],
    ]) {
      expect(ce.box(body).effects).toEqual(['random']);
      expect(ce.box(['Function', body, 'v']).type.effects).toEqual(['random']);
    }
    for (const body of [
      ['Hold', ['Hold', request]],
      ['Hold', ['D', request, 'x']],
      ['IsSame', ['Random'], ['Random']],
      ['CanonicalForm', ['Hold', ['Random']]],
    ]) {
      expect(ce.box(body).effects).toBeUndefined();
      expect(ce.box(['Function', body, 'v']).type.effects).toBeUndefined();
    }
  });

  test('a splice can write while obtaining its argument', () => {
    const ce = new ComputeEngine();
    const write = ['Assign', 'counter', 1];
    const active = ce.box(['Hold', ['ReleaseHold', write]]);
    expect(active.effects).toEqual(['scope']);
    expect(hasDeferredEffect(active)).toBe(true);
    expect(hasDeferredEffect(ce.box(['Hold', write]))).toBe(false);
  });

  test('quoted symbols remain visible as syntax and only reads are free', () => {
    const ce = new ComputeEngine();
    const sum = ['Add', 'x', ['Evaluate', 'y'], ['ReleaseHold', 'z']];
    for (const body of [
      ['Hold', sum],
      ['IsSame', sum, 'x'],
      ['CanonicalForm', ['Hold', sum]],
    ]) {
      const expr = ce.box(body);
      expect(expr.symbols).toEqual(['x', 'y', 'z']);
      expect(expr.freeVariables).toEqual(['y', 'z']);
      expect(ce.box(['Function', body, 'y']).freeVariables).toEqual(['z']);
    }
    expect(ce.box(['ReleaseHold', ['Hold', 'x']]).freeVariables).toEqual(['x']);
  });

  test('a qualified quotation bypasses a shadowing eager function', () => {
    const ce = new ComputeEngine();
    ce.declare('Hold', { signature: '(any) -> any', evaluate: ([x]) => x });
    const library = ['Module', 'Hold'];
    expect(ce.box(['Hold', ['Random']]).effects).toEqual(['random']);
    expect(ce.box(['Apply', library, ['Random']]).isPure).toBe(true);
    const request = ['Apply', ['Module', 'Evaluate'], ['Random']];
    expect(ce.box(['Apply', library, request]).effects).toEqual(['random']);
  });
});
