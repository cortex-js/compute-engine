import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const ce = new ComputeEngine();
ce.jit = 'off';
const source = readFileSync(
  'test/epsil/applications/text-and-data.epsil',
  'utf8'
);
const start = source.indexOf('function fixed2(');
const end = source.indexOf('\n}', start) + 2;
const setup = executeEpsil(ce, source.slice(start, end));
const fixed = (x: number) => ce.expr(['fixed2', x]);

test.each([false, true])('format scaled parts, fold=%s', (constantFold) => {
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const options = { fallback: false, constantFold };
  const examples = [
    [38.25, '38.25'],
    [-0.5, '-0.50'],
    [12, '12.00'],
    [0, '0.00'],
    [3.04, '3.04'],
  ] as const;
  for (const [x, text] of examples) {
    const call = fixed(x);
    expect(call.evaluate().string).toBe(text);
    const f = compile(call, options);
    expect(f.freeSymbols).toEqual([]);
    expect(f.run!()).toBe(text);
  }
  const calls = ce.function('List', [fixed(38.25), fixed(-0.5)]);
  expect(compile(calls, options).run!()).toEqual(['38.25', '-0.50']);

  // The interpreter rounds 100.5 away from zero. The double product
  // lies below the tie. Neither order may reuse a proof for 38.25.
  expect(fixed(1.005).evaluate().string).toBe('1.01');
  for (const x of [1.005, 0.29, 2 ** 50]) {
    const a = fixed(38.25);
    const b = fixed(x);
    expect(() => compile(b, options)).toThrow(/String of an operand/);
    for (const pair of [[a, b], [b, a]])
      expect(() => compile(ce.function('List', pair), options)).toThrow(
        /String of an operand|exact scaled integer/
      );
  }
});

test('a later input and an unproven function parameter still decline', () => {
  ce.declare('amount', 'real');
  const input = ce.expr(['fixed2', 'amount']);
  const pair = ce.function('List', [fixed(38.25), input]);
  const options = { fallback: false };
  expect(() => compile(pair, options)).toThrow(/exact scaled integer/);
  expect(() => compile(input, options)).toThrow(/String of an operand/);
});
