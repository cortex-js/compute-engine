import { ComputeEngine, compile } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import { executeEpsil } from '../../../src/epsil';
import { loadIntegrationRules } from '../../../src/integration-rules';

// In LaTeX, the variable of a derivative, an integral or a limit is the
// parameter of a function (`docs/SCOPING-MODEL.md`, "The variable of a LaTeX
// derivative, integral or limit"). A formula that a name holds is a constant of
// that function. The expected values were written from the rule.

const tex = String.raw;

/** The value of `latex` after the statements `program`. */
function value(latex: string, ...program: string[]): string {
  const ce = new ComputeEngine();
  for (const statement of program) ce.parse(statement).evaluate();
  return ce.parse(latex).evaluate().toString();
}

/** Whether the compilation of `expr` declines. */
const declines = (expr: Expression) =>
  !compile(expr, { fallback: true }).success;

/** What compiled code gives at `vars`, or `declines`. */
function compiled(
  latex: string,
  vars: Record<string, number>,
  ...program: string[]
): number | string {
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  ce.declare('y', 'real');
  for (const statement of program) ce.parse(statement).evaluate();
  const expr = ce.parse(latex);
  if (declines(expr)) return 'declines';
  return compile(expr).run!(vars) as number;
}

describe('the parsed form', () => {
  const ce = new ComputeEngine();
  const cube = ['Function', ['Power', 'x', 3], 'x'];
  test.each([
    [tex`\frac{d}{dx}x^3`, ['Apply', ['D', cube], 'x']],
    [tex`\frac{d^2}{dx^2}x^3`, ['Apply', ['D', ['D', cube]], 'x']],
    [
      tex`\frac{\partial^2}{\partial x\partial y}x^3`,
      ['Apply', ['D', ['Function', ['Apply', ['D', cube], 'x'], 'y']], 'y'],
    ],
    [tex`\int x^3\,dx`, ['Apply', ['Integrate', cube], 'x']],
    [tex`\int_0^1 x^3\,dx`, ['Integrate', cube, ['Tuple', 'x', 0, 1]]],
    [tex`\lim_{x\to 3}x^3`, ['Limit', cube, 3]],
    [tex`\partial_x^{200}x^3`, ['Apply', ['Derivative', cube, 200], 'x']],
  ])('%s', (latex, json) =>
    expect(ce.parse(latex, { form: 'raw' }).json).toEqual(json)
  );
});

describe('the value', () => {
  test('the variable is the parameter of a function that contains it', () => {
    expect(value('f(2)', tex`f(x) := \frac{d}{dx}x^3`)).toBe('12');
    expect(value('f(3)', tex`f(x) := \int x^2\,dx`)).toBe('9');
  });

  test('a variable that has a value gives the point', () => {
    expect(value(tex`\frac{d}{dx}x^3`, 'x := 5')).toBe('75');
    expect(value(tex`\frac{d}{dx}x^3`)).toBe('3x^2');
  });

  test('a stored formula is a constant', () => {
    const p = 'p := x^2';
    expect(value(tex`\frac{d}{dx}p`, p)).toBe('0');
    expect(value(tex`\int_0^1 p\,dx`, p)).toBe('x^2');
    expect(value(tex`\int p\,dx`, p)).toBe('x^3');
    expect(value(tex`\lim_{x\to 3}p`, p)).toBe('x^2');
  });

  test('a function of the variable is not a constant', () => {
    const p = 'p(x) := x^2';
    expect(value(tex`\frac{d}{dx}p(x)`, p)).toBe('2x');
    expect(value(tex`\frac{dp}{dx}`, p)).toBe('2x');
    expect(value(tex`\int_0^1 p(x)\,dx`, p)).toBe('1/3');
    expect(value(tex`\lim_{x\to 3}p(x)`, p)).toBe('9');
  });

  test('a function that reads the variable as a global is a constant', () => {
    expect(value(tex`\frac{d}{dx}g(2)`, 'g(k) := kx')).toBe('0');
    expect(value(tex`\frac{d}{dx}(xg(2))`, 'g(k) := kx')).toBe('2x');
  });

  test('a parameter that holds a formula', () => {
    // `AGENTS.md`, "What a call does with its arguments", rules 2 and 3
    const g = tex`g(a) := \frac{d}{dx}(ax^2)`;
    expect(value('g(x)', g)).toBe('3x^2');
    expect(value('g(y)', g)).toBe('2x * y');
  });

  test('nested operators', () => {
    expect(value(tex`\frac{d}{dx}\int e^{x^3}\,dx`)).toBe('e^(x^3)');
    expect(value(tex`\int\int xy\,dx\,dy`)).toBe('1/4 * x^2 * y^2');
    expect(value(tex`\frac{\partial^2}{\partial x\partial y}(x^3y^2)`)).toBe(
      '6y * x^2'
    );
    const ce = new ComputeEngine();
    const area = ce.parse(tex`\int_0^1\int_0^{1-x}\sqrt{x+y^3}\,dy\,dx`);
    expect(area.N().re).toBeCloseTo(0.3157, 4);
  });

  test('the names of the bounds are read outside the function', () => {
    const ce = new ComputeEngine();
    const raw = ce.parse(tex`\int_a^b x\,dx`, { form: 'raw' });
    expect(raw.unknowns).toEqual(['a', 'b']);
    expect(raw.latex).toBe(tex`\int_{a}^{b}\!x\, \differentialD x`);
    // The first `k` is the global
    expect(value(tex`\int_k^4 k\,dk`, 'k := 2')).toBe('6');
  });

  test('the derivative of a call whose body is a derivative', () => {
    const d = tex`d(a) := \frac{d}{dx}(ax^3)`;
    expect(value(tex`\frac{d}{dx}d(2)`, d)).toBe('0');
    // `d(x)` is `4x^3`. A substitution of `x` for `a` gives `3x^3`, and the
    // derivative `9x^2`: the call stays unevaluated.
    const ce = new ComputeEngine();
    ce.parse(d).evaluate();
    const second = ce.box(['D', ['d', 'x'], 'x']);
    expect(second.evaluate().isSame(second)).toBe(true);
  });

  test('an operator on formulas reads the value', () => {
    expect(value(tex`\mathrm{Expand}(\int 2x(x+1)\,dx)`)).toBe(
      '2/3 * x^3 + x^2'
    );
  });

  test('a function that is written keeps its parameter', () => {
    expect(value(tex`\frac{d}{dx}(x\mapsto x^2)`)).toBe('2x');
    expect(value(tex`\frac{d}{dx}\sin`)).toBe('cos(x)');
  });

  test('a part with no closed form is split, with no other name in it', () => {
    const ce = new ComputeEngine();
    ce.declare('h', 'function');
    const result = ce.parse(tex`\int (x+h(x))\,dx`).evaluate();
    expect(result.operator).toBe('Add');
    expect(result.freeVariables).toEqual(['x']);
    expect(result.toString()).not.toMatch(/tmp/);
  });

  test('a product in the variable is not a call of it', () => {
    expect(value(tex`\int_0^1 x(2)\,dx`)).toBe('1');
  });

  test('a differential equation', () => {
    const ce = new ComputeEngine();
    const equation = ce.parse(tex`\frac{d}{dx}y(x)=y(x)`);
    expect(ce.box(['DSolve', equation, 'y', 'x']).evaluate().toString()).toBe(
      '[y(x) == ArbitraryConstant(1) * e^x]'
    );
  });
});

describe('a variable that is computed', () => {
  // A parameter must be a name. `x_i` with `i` the index of a sum is computed
  // in each term, so the derivative is the ordinary call `D(e, x_i)`.
  test('the index of a sum or a product', () => {
    expect(
      value(tex`\sum_{i=1}^{2}\frac{\partial}{\partial x_i}(x_1x_2)`)
    ).toBe('"x_1" + "x_2"');
    expect(
      value(tex`\prod_{i=1}^{2}\frac{\partial}{\partial x_i}(x_1x_2)`)
    ).toBe('"x_1" * "x_2"');
  });

  test('a name with a subscript', () => {
    const ce = new ComputeEngine();
    expect(ce.parse(tex`\frac{\partial}{\partial x_i}x_i^2`).operator).toBe(
      'Apply'
    );
    expect(value(tex`\frac{\partial}{\partial x_1}(x_1x_2)`)).toBe('"x_2"');
  });
});

describe('LaTeX that is written is read back', () => {
  const ce = new ComputeEngine();
  ce.declare('u', 'function');
  test.each([
    tex`\frac{d}{dx}x^3`,
    tex`\frac{d^2}{dx^2}x^3`,
    tex`\frac{d^3}{dx^3}\sin(x)`,
    tex`\frac{d}{dx}\frac{d}{dx}\sin(x)`,
    tex`\frac{\partial^2}{\partial x\partial y}(x^3y^2)`,
    tex`\frac{\partial^3}{\partial x^2\partial y}(x^3y^2)`,
    tex`\frac{\partial^3}{\partial x\partial y\partial x}(x^3y^2)`,
    tex`\frac{du}{dx}`,
    tex`\frac{d}{dx}(x\mapsto x^2)`,
    tex`\int x^3\,dx`,
    tex`\int\int xy\,dx\,dy`,
    tex`\int_0^1 x^3\,dx`,
    tex`\frac{d}{dx}\int_0^x t^2\,dt`,
    tex`\lim_{x\to 3}x^2`,
  ])('%s', (latex) => {
    const expr = ce.parse(latex);
    expect(ce.parse(expr.latex).json).toEqual(expr.json);
  });
});

describe('compiled code', () => {
  test('an input with no declared type', () => {
    // The variable of a derivative or an antiderivative is a number
    const ce = new ComputeEngine();
    for (const latex of [
      tex`\frac{d}{dx}x^3`,
      tex`(\frac{d}{dx}x^3)^2+\frac{d}{dy}y`,
      tex`\frac{\partial^2}{\partial x\partial y}(x^3y^2)`,
      tex`\int x^2\,dx`,
    ])
      expect(declines(ce.parse(latex))).toBe(false);
  });

  test('gives the value of the interpreter', () => {
    expect(compiled(tex`\frac{d}{dx}x^3`, { x: 2 })).toBeCloseTo(12, 10);
    expect(compiled(tex`\int x^2\,dx`, { x: 3 })).toBeCloseTo(9, 10);
    expect(
      compiled(tex`\frac{\partial^2}{\partial x\partial y}(x^3y^2)`, {
        x: 2,
        y: 3,
      })
    ).toBeCloseTo(72, 10);
    expect(compiled(tex`\frac{d}{dx}p`, { x: 2 }, 'p := x^2')).toBe(0);
  });

  test('an argument that reads the variable of the operator declines', () => {
    const g = tex`g(a) := \frac{d}{dx}(ax^2)`;
    expect(compiled('g(x)', { x: 2 }, g)).toBe('declines');
    expect(compiled('g(x+1)', { x: 2 }, g)).toBe('declines');
    expect(compiled('g(y)', { x: 2, y: 5 }, g)).toBeCloseTo(20, 10);
    expect(compiled('g(3)', { x: 2 }, g)).toBeCloseTo(12, 10);
    const w = tex`w(x,y,f) := (\frac{d}{dx}f)^2`;
    expect(compiled('w(x,y,x^2)', { x: 2, y: 1 }, w)).toBe('declines');
  });

  test('the written form with a variable declines in the same way', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('y', 'real');
    const body = ['D', ['Multiply', 'a', ['Power', 'x', 2]], 'x'];
    ce.assign('g', ce.box(['Function', body, 'a'] as any));
    expect(ce.box(['g', 'x']).evaluate().toString()).toBe('3x^2');
    expect(declines(ce.box(['g', 'x']))).toBe(true);
    expect(declines(ce.box(['g', 'y']))).toBe(false);
  });
});

describe('explain', () => {
  const ce = new ComputeEngine();
  loadIntegrationRules(ce);
  const ids = (expr: any, topic: 'D' | 'Integrate') =>
    expr.explain(topic).steps.map((s: any) => s.id);
  test('the steps are those of the operator with its variable', () => {
    const product = ce.parse(tex`x\sin(x)`).json;
    const d = ids(ce.parse(tex`\frac{d}{dx}(x\sin(x))`), 'D');
    expect(d.length).toBeGreaterThan(1);
    expect(d).toEqual(ids(ce.box(['D', product, 'x']), 'D'));
    const integral = ids(ce.parse(tex`\int x\sin(x)\,dx`), 'Integrate');
    expect(integral.length).toBeGreaterThan(1);
    expect(integral).toEqual(
      ids(ce.box(['Integrate', product, 'x']), 'Integrate')
    );
  });
});

describe('a LaTeX island in Epsil', () => {
  test.each([
    [tex`f(x) = $\frac{d}{dx}x^3$` + '\nf(2)', '12'],
    [tex`let p = x^2` + '\n' + tex`$\frac{d}{dx}p$`, '0'],
    [tex`let p = x^2` + '\n' + tex`$\int_0^1 p\,dx$`, 'x^2'],
    [tex`p(x) = x^2` + '\n' + tex`$\frac{d}{dx}p(x)$`, '2x'],
    [tex`let x = 5` + '\n' + tex`$\frac{d}{dx}x^3$`, '75'],
    // The Epsil spelling with a variable reads the stored formula
    [tex`let p = x^2` + '\nD(p, x)', '2x'],
  ])('%s', (source, expected) => {
    const result = executeEpsil(new ComputeEngine() as any, source);
    expect(result.value.toString()).toBe(expected);
  });
});
