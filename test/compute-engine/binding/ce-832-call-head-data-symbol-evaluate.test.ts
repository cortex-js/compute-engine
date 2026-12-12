import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';

// CE-832: a call `g(x)` that is boxed while `g` has no definition, then
// evaluated after `g` is declared as a data symbol, gives the
// `expected-function` error, as the same expression boxed after the
// declaration does. It evaluated to itself.

type Json = Parameters<ComputeEngine['box']>[0];

const EXPECTED_FUNCTION = ['ErrorCode', "'expected-function'", "'g'", "'real'"];

function errorCode(e: Expression): unknown {
  const json = e.json as unknown[];
  expect(json[0]).toBe('Error');
  return json[1];
}

const WITNESSES: [string, Json][] = [
  ['a term of a sum', ['Add', ['g', 'x'], 1]],
  ['the summand of a Sum', ['Sum', ['g', 'k'], ['Limits', 'k', 1, 3]]],
  ['the operand of NLimit', ['NLimit', ['Function', ['g', 'x'], 'x'], 0]],
];

describe('CE-832: a call head declared as a data symbol after boxing', () => {
  for (const [label, json] of WITNESSES) {
    test(`${label} evaluates to expected-function`, () => {
      const ce = new ComputeEngine();
      const e = ce.box(json);
      ce.declare('g', 'real');
      expect(errorCode(e.evaluate())).toEqual(EXPECTED_FUNCTION);
      expect(errorCode(e.N())).toEqual(EXPECTED_FUNCTION);
    });

    test(`${label} gives the error code of the expression boxed after the declaration`, () => {
      const before = new ComputeEngine();
      const e = before.box(json);
      before.declare('g', 'real');

      const after = new ComputeEngine();
      after.declare('g', 'real');
      const reference = after.box(json);

      expect(errorCode(e.evaluate())).toEqual(errorCode(reference.evaluate()));
    });
  }

  test('the call is typed error, and stays valid', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['g', 'x']);
    ce.declare('g', 'real');
    expect(e.isValid).toBe(true);
    expect(e.type.toString()).toBe('error');
  });

  test('a head declared and assigned a number gives the error', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Add', ['g', 'x'], 1]);
    ce.declare('g', 'real');
    ce.assign('g', 5);
    expect(errorCode(e.evaluate())).toEqual(EXPECTED_FUNCTION);
  });

  test('a parsed call gives the error', () => {
    const ce = new ComputeEngine();
    const e = ce.parse('g(x)+1');
    ce.declare('g', 'real');
    expect(errorCode(e.evaluate())).toEqual(EXPECTED_FUNCTION);
  });

  // These heads give no error when the call is boxed after the declaration,
  // so the call boxed before the declaration stays as it is.
  test('a head with an inferred type, a function type or a collection type stays a call', () => {
    const inferred = new ComputeEngine();
    const a = inferred.box(['Add', ['g', 'x'], 1]);
    inferred.assign('g', 5);
    expect(a.evaluate().json).toEqual(['Add', ['g', 'x'], 1]);

    const fn = new ComputeEngine();
    const b = fn.box(['Add', ['g', 'x'], 1]);
    fn.declare('g', 'function');
    expect(b.evaluate().json).toEqual(['Add', ['g', 'x'], 1]);

    const set = new ComputeEngine();
    const c = set.box(['S', 'B']);
    set.declare('S', 'set<number>');
    expect(c.evaluate().json).toEqual(['S', 'B']);
  });

  test('a non-strict engine keeps the call, as when it is boxed after the declaration', () => {
    const ce = new ComputeEngine();
    ce.strict = false;
    const e = ce.box(['Add', ['g', 'x'], 1]);
    ce.declare('g', 'real');
    expect(e.evaluate().json).toEqual(['Add', ['g', 'x'], 1]);
  });

  test('the answer follows a change of strict mode', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Add', ['g', 'x'], 1]);
    ce.declare('g', 'real');
    ce.strict = false;
    expect(e.evaluate().json).toEqual(['Add', ['g', 'x'], 1]);
    ce.strict = true;
    expect(errorCode(e.evaluate())).toEqual(EXPECTED_FUNCTION);
    ce.strict = false;
    expect(e.evaluate().json).toEqual(['Add', ['g', 'x'], 1]);
  });
});
