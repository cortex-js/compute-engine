import { ComputeEngine } from '../../../../src/compute-engine';

/** The roots of `latex` for `x` as numbers, or `null`. */
function solve(
  latex: string,
  values: Record<string, number> = {},
  type?: string
): (number | string)[] | null {
  const ce = new ComputeEngine();
  if (type) ce.declare('x', type);
  for (const name in values) ce.assign(name, values[name]);
  const roots = ce.parse(latex).solve('x') as any[] | null;
  if (roots === null) return null;
  return roots
    .map((r) => {
      const v = r.N();
      return v.im === 0 ? Math.round(v.re * 1e9) / 1e9 : v.toString();
    })
    .sort((a, b) => (typeof a === 'number' ? a - (b as number) : 0));
}

describe('A LEADING COEFFICIENT WHOSE VALUE IS 0', () => {
  test.each([
    ['(a-1)x^2+x-2=0', { a: 1 }, [2]],
    ['(a-b)x^2+x-2=0', { a: 2, b: 2 }, [2]],
    ['(a^2-4)x^3+x^2-4=0', { a: 2 }, [-2, 2]],
    ['(a-1)x^3+(b-1)x^2+x-2=0', { a: 1, b: 1 }, [2]],
    ['ax^2+x-2=0', { a: 0 }, [2]],
  ])('%s with %j', (latex, values, expected) => {
    expect(solve(latex, values)).toEqual(expected);
  });

  test('a leading coefficient whose value is not 0 keeps its two roots', () => {
    expect(solve('(a-1)x^2+x-2=0', { a: 2 })).toEqual([-2, 1]);
  });

  test('a leading coefficient with no value keeps its name', () => {
    const ce = new ComputeEngine();
    const roots = ce.parse('(a-1)x^2+x-2=0').solve('x') as any[];
    expect(roots).toHaveLength(2);
    expect(roots.every((r) => r.has('a'))).toBe(true);
  });
});

describe('A POLYNOMIAL WITH NO REAL ROOT, FOR A REAL UNKNOWN', () => {
  test.each([
    'x^4+3x^2+2=0',
    '2x^4+6x^2+4=0',
    'x^6+3x^4+3x^2+2=0',
    'x^4+1=0',
    'x^2+1=0',
  ])('%s has none', (latex) => {
    expect(solve(latex, {}, 'real')).toEqual([]);
  });

  test('a polynomial that has real roots keeps them', () => {
    expect(solve('x^4-3x^2+2=0', {}, 'real')).toEqual([
      -1.414213562, -1, 1, 1.414213562,
    ]);
    expect(solve('x^4+x^2-2=0', {}, 'real')).toEqual([-1, 1]);
  });

  test('an unknown with no type keeps the complex roots', () => {
    expect(solve('x^4+3x^2+2=0')).toHaveLength(4);
  });

  test('a coefficient with no value is not decided', () => {
    expect(solve('x^4+ax^2+1=0', {}, 'real')).not.toEqual([]);
  });
});

describe('A PRODUCT WITH A SQUARE ROOT IN ONE FACTOR', () => {
  test.each([
    ['(\\sqrt{x}-2)x(x^{1/3}+2)=0', [-8, 0, 4]],
    ['x(\\sqrt{x}-2)(x^{1/3}+1)=0', [-1, 0, 4]],
    ['(\\sqrt{x}-2)(x-1)=0', [1, 4]],
  ])('%s', (latex, expected) => {
    expect(solve(latex)).toEqual(expected);
  });

  test('the roots are in ascending order', () => {
    const roots = new ComputeEngine().parse('\\sqrt{x}(x-1)=0').solve('x');
    expect((roots as any[]).map(String)).toEqual(['0', '1']);
  });

  test('a factor with complex roots only gives them', () => {
    const roots = new ComputeEngine()
      .parse('(\\sqrt{x}+1)(x^2+1)=0')
      .solve('x');
    expect((roots as any[]).map(String)).toEqual(['i', '-i']);
  });
});
