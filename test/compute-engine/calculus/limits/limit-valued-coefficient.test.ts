import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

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

describe('CE-5055 a product of 0 and a coefficient that has a value', () => {
  const run = (source: string): string => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics).toEqual([]);
    return value!.toString();
  };

  test.each([
    // The witness, as written, and the same limit with no value.
    ['let w = 3\nlimit(w*t, t, 0)', '0'],
    ['limit(w*t, t, 0)', '0'],
    ['let w = 0\nlimit(w*t, t, 0)', '0'],
    ['let w = pi\nlimit(w*t, t, 0)', '0'],
    ['let w = a + 1\nlimit(w*t, t, 0)', '0'],
    ['let w = 3\nlimit(2.5*w*t, t, 0)', '0'],
    ['let w = 3\nlimit(ln(w)*t, t, 0)', '0'],
    ['let w = 3\nlimit(limit(w*t*s, t, 0), s, 1)', '0'],
    // A product in a part of the closed form.
    ['let w = 3\nlimit(cos(w*t), t, 0)', '1'],
    ['let w = 3\nlimit([w*t, t + 1], t, 0)', '[0,1]'],
    ['let w = 3\nlimit(w*t, t, [0, 1])', '[0,w]'],
    // Next to an integral with no closed form.
    [
      'let w = 3\nlimit(cos(w*t) + integrate(sin(sin(x)), x, 0, 1), t, 0)',
      'int_(0)^(1)(sin(sin(x)) dx) + 1',
    ],
    [
      'let w = 3\nlimit(cos(w*t)*integrate(sin(sin(x)), x, 0, 1), t, 0)',
      'int_(0)^(1)(sin(sin(x)) dx)',
    ],
    // The other coefficients stay symbols.
    ['let w = 3\nlimit(exp(w*t)*ln(w), t, 0)', 'ln(w)'],
  ])('the product is 0 when its value is finite: %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test.each([
    ['let k = 0\nlimit(t*ln(k), t, 0)', '0ln(k)'],
    ['let k = pi/2\nlimit(t*tan(k), t, 0)', '0tan(k)'],
    ['let w = oo\nlimit(w*t, t, 0)', '0w'],
    ['let w = NaN\nlimit(w*t, t, 0)', '0w'],
    ['let w = [1, 2]\nlimit(w*t, t, 0)', '0w'],
    // Each product is decided by its own value.
    ['let k = 0\nlet w = 3\nlimit([t*ln(k), cos(t*w)], t, 0)', '[0ln(k),1]'],
  ])(
    'the product stays when its value is not finite: %s',
    (source, expected) => {
      expect(run(source)).toBe(expected);
    }
  );

  test('a quotation and a call in an undecided branch are not evaluated', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 3);
    const hold = ['Hold', ['Cos', ['Multiply', 'w', 't']]];
    const limit = ce.box(['Limit', ['Function', hold, 't'], 0] as any);
    expect(limit.evaluate().operator).toBe('Hold');
    expect(limit.evaluate().has('Cos')).toBe(true);
    let calls = 0;
    ce.declare('hh', {
      signature: '(number) -> number',
      evaluate: ([x]) => {
        calls += 1;
        return x;
      },
    });
    ce.box([
      'Limit',
      [
        'Function',
        ['If', ['Less', 'q', 0], ['hh', ['Cos', ['Multiply', 'w', 't']]], 2],
        't',
      ],
      0,
    ]).evaluate();
    expect(calls).toBe(0);
  });

  test('a small factor that is not 0 keeps the coefficient', () => {
    expect(run('let w = 3\nlimit(w*t/10^12, t, 1)')).toMatch(/w/);
  });

  test('a limit that does not exist at the value of the coefficient', () => {
    expect(run('let k = 0\nlimit(t*ln(k)*sin(1/t), t, 0)')).toMatch(/^lim/);
  });

  test('a product that reads an index of a sum stays', () => {
    const sum = 'limit(sum(t*ln(j), j in 0..n), t, 0)';
    expect(run(sum)).not.toBe('sum(0)');
    expect(run(`let w = 3\n${sum}`)).toBe(run(sum));
  });
});
