import { ComputeEngine } from '../../src/compute-engine.js';
import { valueBoundary } from '../../src/epsil/machine-value-boundary.js';
import type { MathJsonExpression as Node } from '../../src/math-json/types.js';

const ce = new ComputeEngine({ precision: 'machine' });
ce.declare('x', 'real');
ce.declare('y', 'real');
const inputs = new Map([[ce.symbol('x').valueDefinition!, 'x']]);
ce.declare('Flags', {
  signature: '(list<boolean>) -> boolean',
  evaluate: () => ce.True,
});
ce.declare('Sample', {
  signature: '(list<real>) -> real',
  evaluate: () => ce.One,
});

function inspect(raw: Node, normalized: Node = raw) {
  const call = ce.box(normalized);
  return valueBoundary(raw, call, call.operatorDefinition!, inputs);
}

test('pair list cells by position and keep live inputs for the entry check', () => {
  const raw: Node = ['Sample', ['List', 'x', 2]];
  const evidence = inspect(raw);
  expect(evidence).toEqual({
    arm: 0, slots: ['x'], args: ['list<real>'], result: 'real',
  });
  expect(Object.isFrozen(evidence)).toBe(true);
  expect(Object.isFrozen(evidence?.args)).toBe(true);
  expect(Object.isFrozen(evidence?.slots)).toBe(true);
  expect(inspect(raw, ['Sample', ['List', 2, 'x']])).toBeUndefined();
  expect(inspect(raw, ['Sample', ['List', 'y', 2]])).toBeUndefined();
  expect(inspect(['Sample', ['List', ['Add', 1, 1]]])).toBeUndefined();
  expect(inspect(['Sample', ['List', ['Multiply', 'x', 'x']]])).toBeUndefined();
});

test('a checked boolean must be the same literal at the same position', () => {
  const flags: Node = ['Flags', ['List', 'True', 'False']];
  expect(inspect(flags)?.args).toEqual(['list<boolean>']);
  expect(inspect(flags, ['Flags', ['List', 'False', 'True']])).toBeUndefined();
});

test('narrow text parameters only when erasure preserves the checked text', () => {
  expect(inspect(['StringJoin', ['List']])?.args).toEqual(['list<string>']);
  expect(inspect(['StringJoin', ['List', "'é'"], "'-'"])?.args)
    .toEqual(['list<string>', 'string']);
  expect(inspect(['ToUpperCase', "'é'"])?.args).toEqual(['string']);
  expect(inspect(['ToUpperCase', "'e\u0301'"])).toBeUndefined();
  expect(inspect(['ToUpperCase', ['List', "'é'"]])).toBeUndefined();
  expect(inspect(['ToUpperCase', ['At', "'ab'", 1]])).toBeUndefined();
});

test('only an independently proven nested call may supply text', () => {
  const inner: Node = ['ToLowerCase', "'ABC'"];
  const raw: Node = ['StringJoin', ['List', inner]];
  const call = ce.box(raw);
  expect(inspect(raw)).toBeUndefined();
  const evidence = valueBoundary(raw, call, call.operatorDefinition!, inputs,
    (node, checked) => {
      expect(node).toBe(inner);
      return valueBoundary(node, checked, checked.operatorDefinition!, inputs)?.result;
    }
  );
  expect(evidence?.args).toEqual(['list<string>']);
});

test('operator identity is required even when the signature matches', () => {
  const raw: Node = ['ToUpperCase', "'abc'"];
  const original = ce.box(raw).operatorDefinition!;
  ce.pushScope();
  try {
    ce.declare('ToUpperCase', {
      signature: '(string) -> string',
      evaluate: ([x]) => x,
    });
    const shadow = ce.box(raw);
    expect(shadow.operatorDefinition).not.toBe(original);
    expect(valueBoundary(raw, shadow, original, inputs)).toBeUndefined();
  } finally {
    ce.popScope();
  }
});
