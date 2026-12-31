import { ComputeEngine } from '../../../../src/compute-engine.js';
import { hasAsyncOnlyApplication } from '../../../../src/compute-engine/boxed-expression/async-only-descendants.js';
import { hasDeferredEffect } from '../../../../src/compute-engine/boxed-expression/effects-inference.js';

describe('quotation construction', () => {
  test('formula preparation projects requests, bounds, points and orders', () => {
    const ce = new ComputeEngine();
    const draw = ['Random'];
    const request = ['Evaluate', draw];
    const formula = ['Multiply', request, 'x'];
    for (const body of [
      ['Solve', formula, 'x'],
      ['NSolve', 'x', ['List', 'x', request]],
      ['Solve', 'x', ['Element', request, 'Integers']],
      ['JacobianMatrix', ['List', formula], 'x'],
      ['JacobianMatrix', 'x', ['List', 'x', request]],
      ['JacobianMatrix', 'x', ['List', ['Spread', draw]]],
      ['D', formula, 'x'],
      ['D', 'x', ['Set', request, 2]],
      ['D', 'x', ['Set', 'x', draw]],
      ['D', 'x', ['List', 'x', draw]],
      ['Integrate', formula, ['Limits', 'x', 0, 1]],
      ['Integrate', 'x', ['Limits', request, 0, 1]],
      ['Integrate', 'x', ['Limits', 'x', 0, draw]],
      ['Integrate', 'x', 'x', 0, draw],
      ['Limit', formula, 'x', 0],
      ['Limit', 'x', request, 0],
      ['Limit', 'x', ['To', request, 0]],
      ['Limit', 'x', ['To', 'x', draw]],
      ['Limit', 'x', 'x', draw],
      ['Limit', 'x', 'x', 0, draw],
      ['Limit', ['Function', 'x', 'x'], draw, 1],
      ['Series', formula, 'x'],
      ['Series', 'x', request],
      ['Series', 'x', 'x', draw],
      ['Series', 'x', 'x', 0, draw],
      // The formula is evaluated, so its effects are those of the operator.
      ['D', ['Multiply', draw, 'x'], 'x'],
      ['Integrate', ['Multiply', draw, 'x'], ['Limits', 'x', 0, 1]],
      ['Limit', ['Multiply', draw, 'x'], 'x', 0],
    ]) {
      expect(ce.box(body, { form: 'raw' }).effects).toEqual(['random']);
      expect(ce.box(body).effects).toEqual(['random']);
      expect(ce.box(['Function', body, 'v']).type.effects).toEqual(['random']);
    }
    const symbolic = ce.box(['D', 'x', ['Set', 'x', 'n']]);
    expect(symbolic.isPure).toBe(true);
    expect(symbolic.references).toEqual(['n', 'x']);
  });

  test('a limit binds its variable in the formula only', () => {
    const ce = new ComputeEngine();
    const literal = ['Multiply', 'a', 'x'];
    const caller = ['Multiply', 'a', 'x', ['Evaluate', 'x']];
    for (const form of ['canonical', 'raw'] as const) {
      const limit = (...ops: unknown[]) =>
        ce.box(['Limit', ...ops] as never, { form });
      expect(limit(literal, 'x', 'z').freeVariables).toEqual(['a', 'z']);
      expect(limit(caller, 'x', 'z').references).toEqual(['a', 'z']);
      const pending = ['Multiply', 'x', ['Evaluate', 'y']];
      expect(limit(pending, 'x', 0).freeVariables).toEqual(['y']);
      expect(limit(literal, ['To', 'x', 'x']).freeVariables).toEqual([
        'a',
        'x',
      ]);
      expect(limit(literal, 'x', 0, 'x').references).toEqual(['a', 'x']);
      const series = ce.box(['Series', literal, 'x', 'a', 'n'], { form });
      expect(series.freeVariables).toEqual(['a', 'n', 'x']);
    }
  });

  test('a qualified limit uses the library binder under a shadow', () => {
    const ce = new ComputeEngine();
    ce.declare('Limit', {
      signature: '(any, any) -> any',
      evaluate: ([x]) => x,
    });
    const body = ['Multiply', 'x', ['Evaluate', ['Random']]];
    const call = ['Apply', ['Module', 'Limit'], body, 'x', 'a'];
    for (const form of ['canonical', 'raw'] as const) {
      const limit = ce.box(call, { form });
      expect(limit.references).toEqual(['a']);
      expect(limit.effects).toEqual(['random']);
    }
  });

  test('an `Evaluate` in the formula reads the variable', () => {
    const ce = new ComputeEngine();
    const limit = ['Limits', 'x', 0, 'z'];
    const formula = ['Multiply', 'a', 'x', ['Evaluate', 'x']];
    const body = ['Integrate', formula, limit];
    for (const form of ['canonical', 'raw'] as const) {
      const e = ce.box(body, { form });
      expect(e.freeVariables).toEqual(['a', 'z']);
      expect(e.references).toEqual(['a', 'z']);
      const literal = ce.box(['Integrate', ['Multiply', 'a', 'x'], limit], {
        form,
      });
      expect(literal.freeVariables).toEqual(['a', 'z']);
    }
    expect(ce.box(['Function', body, 'x']).freeVariables).toEqual(['a', 'z']);
    // An assignment is a statement: as an operand it is an error, and it does not run.
    const write = ['Evaluate', ['Assign', 'w', 2]];
    const integral = ['Integrate', ['Multiply', write, 'x'], limit];
    expect(ce.box(integral).evaluate().toString()).toBe(
      'Error(ErrorCode("assignment-in-operand", "w"))'
    );
    expect(ce.box('w').value).toBeUndefined();
  });

  test('a raw qualified integral uses the library binder under a shadow', () => {
    const ce = new ComputeEngine();
    ce.declare('Integrate', {
      signature: '(any, any) -> any',
      evaluate: ([x]) => x,
    });
    const integral = (body: string[]) =>
      ce.box(['Apply', ['Module', 'Integrate'], body, ['Limits', 'x', 0, 1]], {
        form: 'raw',
      });
    expect(integral(['Multiply', 'a', 'x']).freeVariables).toEqual(['a']);
    expect(integral(['Evaluate', 'x']).references).toEqual([]);
    const inner = ['Integrate', 'y', ['Limits', 'y', 0, 1]];
    const nested = [
      'Apply',
      ['Module', 'Integrate'],
      inner,
      ['Limits', 'x', 0, 1],
    ];
    const unbound = [
      'Apply',
      ['Module', 'Integrate'],
      ['Multiply', 2, 'x'],
      ['Limits', 0, 1],
    ];
    for (const form of ['canonical', 'raw'] as const) {
      expect(ce.box(nested, { form }).references).toEqual(['Integrate', 'y']);
      expect(ce.box(unbound, { form }).freeVariables).toEqual(['x']);
    }
  });

  test('the formula and the value operands demand async work', () => {
    const ce = new ComputeEngine();
    ce.declare('Slow', {
      signature: '() -> number',
      evaluateAsync: async () => ce.number(1),
    });
    const slow = ['Slow'];
    for (const head of ['D', 'Integrate', 'Limit', 'Series']) {
      const args =
        head === 'Integrate'
          ? [['Limits', 'x', 0, 1]]
          : head === 'Limit'
            ? ['x', 0]
            : ['x'];
      expect(hasAsyncOnlyApplication(ce.box([head, slow, ...args]))).toBe(true);
      const read = ce.box([head, ['Evaluate', slow], ...args]);
      expect(hasAsyncOnlyApplication(read)).toBe(true);
    }
    expect(hasAsyncOnlyApplication(ce.box(['Limit', 'x', 'x', slow]))).toBe(
      true
    );
    expect(hasAsyncOnlyApplication(ce.box(['Series', 'x', 'x', 0, slow]))).toBe(
      true
    );
    const bound = ce.box(['Integrate', 'x', ['Limits', 'x', 0, slow]]);
    expect(hasAsyncOnlyApplication(bound)).toBe(true);
  });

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
      'cutoff',
      'offset',
      'read',
      'target',
    ]);
    expect(ce.box(['Function', call, 'offset', 'read']).freeVariables).toEqual([
      'cutoff',
      'target',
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
      expect(ce.box(['Function', release, 'w']).type.effects).toEqual([
        'random',
      ]);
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
