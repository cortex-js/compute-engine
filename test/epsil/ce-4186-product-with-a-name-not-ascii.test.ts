import { epsilValueText } from '../../src/cli/format.js';
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';
import { serializeEpsil } from '../../src/epsil/serialize-epsil.js';

// CE-4186: the product of a number and a name is written without a sign
// (`2x`, `2θ`) whatever the script of the name, unless the text would read as
// another expression.

const run = (source: string) => executeEpsil(new ComputeEngine(), source).value;

describe('CE-4186: a product of a number and a name', () => {
  test.each([
    ['2θ + 3', '2θ + 3'],
    ['2x + 3', '2x + 3'],
    ['expand((θ + 1)^3)', 'θ^3 + 3θ^2 + 3θ + 1'],
    ['expand((x + 1)^3)', 'x^3 + 3x^2 + 3x + 1'],
    ['-2θ', '-2θ'],
    ['2 * θ * κ', '2θ * κ'],
    ['2 * ψ(θ)', '2ψ(θ)'],
    ['2 * é', '2é'],
    ['2 * 日', '2日'],
  ])('%s is written %s', (source, expected) => {
    const value = run(source);
    expect(value.toString()).toBe(expected);
    expect(epsilValueText(value)).toBe(expected);
    expect(run(expected).json).toEqual(value.json);
  });

  // `2e3` and `2p3` are numbers, and `2ⁿ` is a power.
  test.each([
    ['2 * e3', '2 * e3'],
    ['2 * p3', '2 * p3'],
    ['2 * ex', '2ex'],
    ['2 * θ₁', '2θ_1'],
    ['2 * été', '2été'],
    ['θ₁ + 1', 'θ_1 + 1'],
    ['2 * 🚀', '2 * 🚀'],
  ])('the text of a value reads back: %s', (source, expected) => {
    const value = run(source);
    expect(epsilValueText(value)).toBe(expected);
    expect(run(expected).json).toEqual(value.json);
  });

  // Without the backticks, `θⁿ` is a power and `θₙ` is the symbol `θ_n`.
  test.each(['2 * `θⁿ`', '`θₙ` + 1', '2 * `ⁿ`'])(
    'a name that holds a superscript or a subscript reads back: %s',
    (source) => {
      const value = run(source);
      expect(epsilValueText(value)).toBe(source);
      expect(run(epsilValueText(value)).json).toEqual(value.json);
    }
  );

  test('a modifier letter keeps the sign', () => {
    const ce = new ComputeEngine();
    const product = ce.function('Multiply', [2, ce.symbol('ⁿ')]);
    expect(product.toString()).toBe('2 * ⁿ');
  });

  test('a base prefix keeps the sign', () => {
    const ce = new ComputeEngine();
    const product = ce.function('Multiply', [0, ce.symbol('x')], {
      form: 'raw',
    });
    expect(product.toString()).toBe('0 * x');
  });

  test.each([
    ['θ', '2θ'],
    ['θ_1', '2θ_1'],
    ['p', '2p'],
    ['p3', '2 * p3'],
    ['e3', '2 * e3'],
    ['ⁿ', '2 * `ⁿ`'],
    ['🚀', '2 * 🚀'],
  ])('serializeEpsil: 2 and %s is %s', (name, expected) => {
    expect(serializeEpsil(['Multiply', 2, { sym: name }])).toBe(expected);
  });
});
