import { ComputeEngine, type Expression } from '../../src/compute-engine.js';
import { isNumber } from '../../src/compute-engine/boxed-expression/type-guards.js';
import { executeEpsil } from '../../src/epsil.js';
import { compileCell } from '../../src/epsil/compile-cell.js';
import { ProgramFrame } from '../../src/epsil/program-frame.js';

// A trial host for independent, trusted cells. The caller supplies the
// document setting on each evaluation. Only explicit numeric imports cross
// the boundary. A decline cannot turn a failed import into a free symbol.
function trial(
  source: string,
  precision: 'machine' | number,
  {
    exact = false,
    jit = 'auto',
    incoming,
    print,
    iterationBudget,
    prepare = compileCell,
  }: {
    exact?: boolean;
    jit?: 'auto' | 'off';
    incoming?: Expression;
    print: (line: string) => void;
    iterationBudget?: number;
    prepare?: typeof compileCell;
  }
) {
  const ce = new ComputeEngine({ precision });
  ce.jit = jit;
  ce.effects = { console: { log: print, readLine: () => undefined } };
  if (precision !== 'machine' || exact || ce.jit === 'off') {
    if (incoming || iterationBudget !== undefined)
      throw new Error('Unsupported interpreter requirement');
    return { route: 'interpret', ...executeEpsil(ce, source, { mode: 'interpret' }) };
  }

  const args: Record<string, number> = {};
  const inputs: Record<string, 'real'> = {};
  if (incoming) {
    if (!isNumber(incoming)) throw new Error('Expected a real number');
    const value = incoming.N();
    if (!isNumber(value) || value.im !== 0 || !Number.isFinite(value.re))
      throw new Error('Expected a finite real number');
    inputs.incoming = 'real';
    args.incoming = value.re;
  }
  if (iterationBudget === undefined) {
    const frame = new ProgramFrame();
    const cell = prepare(source, frame, { inputs, expose: [] });
    if (cell.kind === 'invalid') throw new Error(cell.message);
    if (cell.kind === 'compiled') {
      const linked = cell.program.link(frame, { print: (n) => print(String(n)) });
      return { route: 'whole', ...linked.run(args) };
    }
  }
  // No fallback after entry. The statement runner owns its own checkpoints.
  if (incoming) throw new Error('Unsupported import on decline');
  return {
    route: 'statements',
    ...executeEpsil(ce, source, { mode: 'compile', iterationBudget }),
  };
}

describe('Opt-in notebook trial', () => {
  test('approximate a third at entry and preserve the original binding', () => {
    const exact = new ComputeEngine({ precision: 50 });
    const incoming = executeEpsil(exact, 'let third = 1/3\nthird').value;
    const print = jest.fn();
    const result = trial('print(2)\nincoming', 'machine', { incoming, print });
    expect(result.route).toBe('whole');
    expect(result.value).toBe(1 / 3);
    expect(print.mock.calls).toEqual([['2']]);
    expect(executeEpsil(exact, 'third').value.json).toEqual(['Rational', 1, 3]);
    if (typeof result.value !== 'number') throw new Error('Expected a number');
    exact.assign('approx', exact.number(result.value));
    const read = executeEpsil(exact, 'approx', { mode: 'interpret' }).value;
    expect(read.json).toBe(1 / 3);
    expect(isNumber(read) && read.isExact).toBe(false);
  });

  test('reject incompatible imports before any output', () => {
    const ce = new ComputeEngine();
    const print = jest.fn();
    for (const incoming of [ce.symbol('unknown'), ce.I, ce.PositiveInfinity])
      expect(() => trial('print(2)\nincoming', 'machine', { incoming, print }))
        .toThrow(/real number/);
    expect(print).not.toHaveBeenCalled();
  });

  test('select interpretation before preparing exact, higher precision or JIT-off cells', () => {
    const prepare = jest.fn(compileCell);
    const options = { prepare, print: jest.fn() };
    for (const result of [
      trial('1/3', 'machine', { ...options, exact: true }),
      trial('1/3', 50, options),
      trial('1/3', 'machine', { ...options, jit: 'off' }),
    ]) {
      expect(result.route).toBe('interpret');
      expect(result.value).toMatchObject({ json: ['Rational', 1, 3] });
    }
    expect(prepare).not.toHaveBeenCalled();
    const machine = trial('print(1)\n1/3', 'machine', options);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(machine.route).toBe('statements');
    expect(machine.value).toMatchObject({ json: 1 / 3 });
    expect(options.print.mock.calls).toEqual([['1']]);
  });

  test('a host failure after entry never repeats a print', () => {
    const print = jest.fn(() => { throw new Error('Disconnected'); });
    expect(() => trial('print(1)\n2', 'machine', { print })).toThrow('Disconnected');
    expect(print).toHaveBeenCalledTimes(1);
  });

  test('the statement budget resets and a breach skips the final print', () => {
    const prepare = jest.fn(compileCell);
    const print = jest.fn();
    const source = `let k = 0
for i in 1..10 { k += i }
for i in 1..10 { k += i }
print(k)
for i in 1..11 { k += i }
print(777)`;
    const result = trial(source, 'machine', { print, prepare, iterationBudget: 10 });
    expect(prepare).not.toHaveBeenCalled();
    expect(result.route).toBe('statements');
    expect(result.diagnostics).toMatchObject([
      { message: ['evaluation-canceled', 'iteration-limit-exceeded', expect.any(String)] },
    ]);
    expect(print.mock.calls).toEqual([['110']]);
  });
});
