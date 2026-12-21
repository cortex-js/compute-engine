import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { checkSource } from '../../src/cli/check';

// A constant result is legitimate. Only an explicit request reads the name.
describe('mathematical variables (CE-3188)', () => {
  test.each([
    ['let v = x; D(x^3, v)', '0'],
    ['let n = 0; function pick() scope { n = n+1; x }; let r = D(x^3, Evaluate(pick())); (n,r)', '(1, 3x^2)'],
    ['let v = x; D(x^3, Evaluate(v))', '3x^2'],
    ['function g(f, v) { D(Evaluate(f), Evaluate(v)) }; g(x^3, x)', '3x^2'],
    ['function g(f, v) { D(Evaluate(f), Evaluate(v)) }; g(v^3, v)', '3v^2'],
    ['function g(f, v) { D(f, v) }; g(v^3, v)', '3v^2'],
    ['let v = x; D(x^3, [Evaluate(v), 2])', '6x'],
    ['let v = x; integrate(x^2, (Evaluate(v), 0, 3))', '9'],
    ['let v = x; limit(x^2, Evaluate(v), 2)', '4'],
    ['let a = 2; limit(x^2, x, Evaluate(a), 1)', '4'],
    ['let v = x; polynomial([1,2], Evaluate(v))', 'x + 2'],
    ['let v = x; cancel((x^2-1)/(x-1), Evaluate(v))', 'x + 1'],
    ['let v = x; factor(x^2-1, Evaluate(v))', '(x - 1) * (x + 1)'],
    ['let v = x; series(x^3, Evaluate(v), 0, 3)', 'x^3'],
    ['[polynomialDegree(x^3*y, v) for v in [x,y]]', '[0,0]'],
    ['[polynomialDegree(x^3*y, Evaluate(v)) for v in [x,y]]', '[3,1]'],
  ])('%s', (source, expected) => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.value.toString()).toBe(expected);
    for (const diagnostics of [result.diagnostics, checkSource(source).diagnostics])
      expect(diagnostics.some(d => d.message[0] === 'variable-not-in-expression')).toBe(false);
  });

  test('neither a quotation nor a skipped branch demands a name', () => {
    const setup = 'let n = 0; function pick() scope { n = n+1; x }; ';
    const d = 'D(x^3, Evaluate(pick()))';
    for (const expr of ['Hold(' + d + ')', d + ' if false else 42']) {
      const result = executeEpsil(new ComputeEngine(), setup + 'let r = ' + expr + '; n');
      expect(result.value.json).toBe(0);
    }
  });

  test('a parsed request reads its symbol at evaluation time', async () => {
    const ce = new ComputeEngine();
    const d = ce.parse('\\operatorname{D}(x^3,\\operatorname{Evaluate}(v))');
    const degree = ce.parse('\\operatorname{PolynomialDegree}(x^3,\\operatorname{Evaluate}(v))');
    ce.assign('v', 'x');
    expect((await d.evaluateAsync()).toString()).toBe('3x^2');
    expect(degree.evaluate().json).toBe(3);
  });

  test('a computed number cannot bind a variable', () => {
    for (const op of ['D', 'PolynomialDegree']) {
      const ce = new ComputeEngine();
      const expr = ce.box([op, ['Power', 'x', 3], ['Evaluate', 'v']]);
      ce.assign('v', 3);
      expect(expr.evaluate().operator).toBe('Error');
    }
  });
});
