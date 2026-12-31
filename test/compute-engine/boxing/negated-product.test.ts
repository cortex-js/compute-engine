import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil.js';

// Equality surfaces in EPSIL-LANGUAGE-MODEL.md. Written identity and
// identity of the computed operands ask different questions.
describe('Negating a product removes a unit coefficient', () => {
  test.each(['-(-1.0x)', '-(1.5x - 2.5x)'])('%s', (expr) => {
    const ce = new ComputeEngine();
    const run = (s: string) => executeEpsil(ce, s).value.json;
    expect(run(`isSame(${expr}, x)`)).toBe('False');
    expect(run(`${expr} === x`)).toBe('True');
    expect(run(expr)).toBe('x');
  });

  test('a product keeps all remaining factors', () => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, '-(-1.0x*y)').value.json).toEqual(['Multiply', 'x', 'y']);
  });
});
