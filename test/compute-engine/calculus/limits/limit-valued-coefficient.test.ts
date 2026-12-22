import { ComputeEngine } from '../../../../src/compute-engine.js';

describe('CE-3497 a limit with a coefficient that has a value', () => {
  test('the issue as written', () => {
    const ce = new ComputeEngine();
    ce.parse(String.raw`G(x):=\lim_{t\to\infty}\frac{t}{t+x}`).evaluate();
    expect(ce.parse('G(2)').evaluate().toString()).toBe('1');
    expect(ce.parse('G(2)').N().re).toBe(1);
  });

  test('the limit of sin(x t)/t at 0 in a function', () => {
    const ce = new ComputeEngine();
    ce.parse(String.raw`G(x):=\lim_{t\to0}\frac{\sin(xt)}{t}`).evaluate();
    expect(ce.parse('G(2)').evaluate().toString()).toBe('2');
    expect(ce.parse('G(2)').N().re).toBe(2);
  });

  test('a coefficient with an assigned value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 2);
    const limit = ce.parse(String.raw`\lim_{t\to\infty}\frac{t}{t+x}`);
    expect(limit.evaluate().toString()).toBe('1');
    expect(limit.N().re).toBe(1);
    const exp = ce.parse(
      String.raw`\lim_{t\to\infty}\left(1+\frac{x}{t}\right)^t`
    );
    expect(exp.evaluate().toString()).toBe('e^2');
    expect(exp.N().re).toBeCloseTo(Math.exp(2), 12);
  });

  test('the variable of the limit keeps no value', () => {
    const ce = new ComputeEngine();
    ce.assign('t', 5);
    ce.assign('x', 2);
    const limit = ce.parse(String.raw`\lim_{t\to\infty}\frac{t}{t+x}`);
    expect(limit.evaluate().toString()).toBe('1');
  });

  test('a closed form in the coefficient keeps the coefficient', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 2);
    const limit = ce.parse(String.raw`\lim_{t\to1}\frac{\sin(xt)}{t}`);
    expect(limit.evaluate().toString()).toBe('sin(x)');
  });

  test('a coefficient with no value or a value that is not a number', () => {
    const ce = new ComputeEngine();
    // The limit depends on the sign of `x − 1`, so it has no closed form.
    const free = ce.parse(String.raw`\lim_{t\to\infty}\frac{t^x}{t+1}`);
    expect(free.evaluate().operator).toBe('Limit');
    expect(free.N().isNaN).toBe(true);
    ce.assign('w', ce.parse('y+1'));
    const symbolic = ce.parse(String.raw`\lim_{t\to\infty}\frac{t}{t+w}`);
    expect(symbolic.evaluate().operator).toBe('Limit');
  });
});
