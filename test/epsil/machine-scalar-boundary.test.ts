import { ComputeEngine, isFunction, isNumber } from '../../src/compute-engine.js';
import {
  boxMachineReal,
  inputSlots,
  readMachineScalar,
  scalarBoundary,
} from '../../src/epsil/machine-scalar-boundary.js';

const ce = new ComputeEngine({ precision: 'machine' });
ce.declare('x', 'real');
ce.declare('y', 'real');
const inputs = new Map([[ce.symbol('x').valueDefinition!, 'x']]);

function fixture(name: string, signature: string) {
  ce.declare(name, { signature, evaluate: () => ce.True });
  const call = ce.expr([name, 'x']);
  expect(call.isValid).toBe(true);
  return call;
}

test('dispatch remains open even with identical result types', () => {
  const call = fixture('AtZero', '((0) -> boolean) & ((real) -> boolean)');
  expect(call.type.matches('boolean')).toBe(true);
  expect(scalarBoundary(call, call.operatorDefinition!, inputs)).toBeUndefined();
});

test('a stored value cannot settle an overload for future runs', () => {
  const engine = new ComputeEngine({ precision: 'machine' });
  engine.declare('x', 'real');
  engine.assign('x', 2);
  engine.declare('ByValue', {
    signature: '((0) -> boolean) & ((real) -> boolean)',
    evaluate: () => engine.True,
  });
  const call = engine.expr(['ByValue', 'x']);
  expect(call.isValid).toBe(true);
  const slots = new Map([[engine.symbol('x').valueDefinition!, 'x']]);
  expect(scalarBoundary(call, call.operatorDefinition!, slots)).toBeUndefined();
});

test('a fixed ground arm and its live slots survive erasure', () => {
  const call = fixture('ByKind', '((boolean) -> boolean) & ((real) -> boolean)');
  const evidence = scalarBoundary(call, call.operatorDefinition!, inputs);
  expect(evidence).toEqual({
    arm: 1,
    finite: true,
    slots: ['x'],
    result: 'boolean',
  });
  expect(Object.isFrozen(evidence?.slots)).toBe(true);
});

test('only a direct input supplies finite evidence', () => {
  const call = fixture('Threshold', '(real) -> boolean');
  const def = call.operatorDefinition!;
  expect(scalarBoundary(call, def, inputs)?.slots).toEqual(['x']);
  for (const op of ['y', ['Multiply', 'x', 'x']] as const) {
    const other = ce.expr(['Threshold', op]);
    expect(other.isValid).toBe(true);
    expect(scalarBoundary(other, def, inputs)).toBeUndefined();
  }
});

test.each(['Sin', 'Length'])(
  'a replacement of %s cannot reuse its identity',
  (name) => {
    const original = ce.lookupDefinition(name)!;
    if (!('operator' in original)) throw new Error(name);
    ce.pushScope();
    try {
      ce.declare(name, { signature: '(real) -> real', evaluate: () => ce.One });
      const call = ce.expr([name, 'x']);
      expect(scalarBoundary(call, call.operatorDefinition!, inputs)).toBeDefined();
      expect(scalarBoundary(call, original.operator, inputs)).toBeUndefined();
      const nested = ce.expr(['Add', [name, 'x'], 1]);
      if (!isFunction(nested)) throw new Error(name);
      expect(nested.isValid).toBe(true);
      const inner = nested.ops.find((op) => op.operator === name);
      if (!inner) throw new Error(name);
      expect(scalarBoundary(inner, original.operator, inputs)).toBeUndefined();
    } finally {
      ce.popScope();
    }
  }
);

test.each([-0, 0, 2, 2.5, Number.MIN_VALUE, Number.MAX_VALUE])(
  'the Core float codec preserves %p',
  (x) => {
    const value = boxMachineReal(ce, x);
    expect(isNumber(value) && !value.isExact).toBe(true);
    expect(readMachineScalar(value, 'real')).toBe(x);
  }
);

test.each([2, 2.5])('plain Ln sees a float at %p', (x) => {
  const result = ce.expr(['Ln', boxMachineReal(ce, x)]).evaluate();
  expect(readMachineScalar(result, 'real')).toBeCloseTo(Math.log(x), 14);
});

test('overflow can be returned but cannot enter a finite slot', () => {
  const max = boxMachineReal(ce, Number.MAX_VALUE);
  const result = ce.expr(['Multiply', max, max]).N();
  expect(readMachineScalar(result, 'real')).toBe(Infinity);
  expect(() => boxMachineReal(ce, Infinity)).toThrow(/finite/);
});

test('result decoding preserves machine exceptions and rejects wrong shapes', () => {
  for (const x of [NaN, Infinity, -Infinity])
    expect(readMachineScalar(ce.number(x), 'real')).toBe(x);
  expect(readMachineScalar(ce.True, 'boolean')).toBe(true);
  expect(readMachineScalar(ce.False, 'boolean')).toBe(false);
  for (const x of [ce.True, ce.I, ce.symbol('x'), ce.expr(['List', 2])])
    expect(() => readMachineScalar(x, 'real')).toThrow();
  expect(() => readMachineScalar(ce.One, 'boolean')).toThrow();
});

test('validate only required slots on the single pre-entry snapshot', () => {
  let reads = 0;
  const values = {
    get x() {
      return ++reads;
    },
    y: NaN,
  };
  const required = new Set(['x']);
  expect(inputSlots(['x', 'y'], values, required)).toEqual({ x: 1, y: NaN });
  expect(reads).toBe(1);
  expect(() => inputSlots(['x'], {}, required)).toThrow(/Missing/);
  for (const x of [NaN, Infinity, -Infinity]) {
    expect(() => inputSlots(['x'], { x }, required)).toThrow(/finite/);
    expect(inputSlots(['x'], { x }).x).toBe(x);
  }
});
