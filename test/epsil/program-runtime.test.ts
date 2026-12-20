import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil.js';
import { createProgramRuntime } from '../../src/epsil/program-runtime.js';

describe('Epsil symbolic program services', () => {
  test('simplification combines a machine coefficient with a free symbol', () => {
    const ce = new ComputeEngine();
    const runtime = createProgramRuntime(ce);
    const x = runtime.symbol('x');
    const sum = runtime.add(runtime.multiply(12, x), x);
    const result = runtime.unwrap(runtime.simplify(sum));
    expect(result.isEqual(ce.box(['Multiply', 13, 'x']))).toBe(true);
  });

  test('a binary64 coefficient keeps its value during simplification', () => {
    const runtime = createProgramRuntime(new ComputeEngine());
    const term = runtime.multiply(0.1 + 0.2, runtime.symbol('x'));
    expect(runtime.unwrap(runtime.simplify(term)).json).toEqual([
      'Multiply',
      0.30000000000000004,
      'x',
    ]);
  });

  test('expansion returns a handle for the expanded polynomial', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    executeEpsil(ce, 'function Expand(t) { 73 }');
    const runtime = createProgramRuntime(ce);
    const x = runtime.symbol('x');
    const product = runtime.multiply(x, runtime.add(x, 1));
    const expanded = runtime.expand(product);
    expect(runtime.unwrap(expanded).json).toEqual(['Add', ['Power', 'x', 2], 'x']);
  });

  test('handles belong to one runtime even when two share an engine', () => {
    const ce = new ComputeEngine();
    const first = createProgramRuntime(ce);
    const second = createProgramRuntime(ce);
    const x = first.symbol('x');
    expect(first.owns(x)).toBe(true);
    expect(first.owns(ce.symbol('x'))).toBe(false);
    expect(first.owns({ ...x })).toBe(false);
    expect(second.owns(x)).toBe(false);
    expect(() => second.add(x, 1)).toThrow('Unknown symbolic handle');
    expect(() => second.unwrap(x)).toThrow('Unknown symbolic handle');
  });

  test('a free symbol cannot silently acquire a value', () => {
    const ce = new ComputeEngine();
    const runtime = createProgramRuntime(ce);
    const term = runtime.multiply(2, runtime.symbol('x'));
    ce.assign('x', 5);
    expect(() => runtime.symbol('x')).toThrow('already defined');
    expect(() => runtime.expand(term)).toThrow('already defined');
    expect(() => runtime.symbol('Pi')).toThrow('already defined');
    expect(() => runtime.symbol('Infinity')).toThrow('free symbol');
  });
});
