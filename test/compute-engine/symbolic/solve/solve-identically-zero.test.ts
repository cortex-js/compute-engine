import { ComputeEngine } from '../../../../src/compute-engine';

// An equation that the assigned values make true for every x has no finite set
// of roots: `solve()` returns null, not [].

jest.setTimeout(60_000);

type Values = Record<string, number>;

/** The roots as sorted strings, or null. Values are assigned before parsing. */
function solve(
  latex: string,
  values: Values = {},
  { variable = 'x', xType = '' } = {}
): string[] | null {
  const ce = new ComputeEngine();
  if (xType) ce.declare('x', xType);
  for (const [name, value] of Object.entries(values)) ce.assign(name, value);
  const roots = ce.parse(latex).solve(variable) as ReadonlyArray<any> | null;
  return roots === null ? null : roots.map((r) => r.toString()).sort();
}

const zero = { a: 0, b: 0 };

describe('SOLVE: an equation that is zero for every x', () => {
  test.each([
    'a(x-1)^2=0',
    'a\\sin(x)(x-1)=0',
    'a(x-1)=0',
    'a(x-1)(x-2)=0',
    'ax^2=0',
    'a\\sin(x)=0',
    'ax^2+bx=0',
    'a e^x=0',
    'a|x-1|=0',
    '0=a(x-1)^2',
    'a(x-1)^2',
    '-a(x-1)^2=0',
    '2a(x-1)^2=0',
    '(a(x-1))^2=0',
    '(x-1)\\cdot\\frac{a}{2}=0',
    'a(x-1)^2=b',
    'a(x-1)^2=a',
    '\\frac{a}{x}=0',
    'a(x-1)^2=b=0',
  ])('%s', (latex) => {
    expect(solve(latex, zero)).toBeNull();
  });

  test.each(['real', 'integer'])('x declared %s', (xType) => {
    expect(solve('a(x-1)^2=0', { a: 0 }, { xType })).toBeNull();
  });

  test('an assigned value of x is not read', () => {
    expect(solve('a(x-1)=0', { a: 0, x: 5 })).toBeNull();
  });

  test('another variable name', () => {
    expect(solve('a(t-1)^2=0', { a: 0 }, { variable: 't' })).toBeNull();
  });
});

describe('SOLVE: equations that are not zero for every x keep their result', () => {
  test.each<[string, Values, string[] | null]>([
    ['a(x-1)^2=1', { a: 0 }, []],
    ['ax+1=0', { a: 0 }, []],
    ['(a+1)(x-1)^2=0', { a: 0 }, ['1']],
    ['(x-1)^2=a', { a: 0 }, ['1']],
    ['x-1+a=0', { a: 0 }, ['1']],
    ['ax=x-1', { a: 0 }, ['1']],
    ['\\frac{(x-1)^2}{a+1}=0', { a: 0 }, ['1']],
    ['\\frac{(x-1)^2}{a}=0', { a: 0 }, ['1']],
    ['a(x-1)^2=0', { a: 5 }, ['1']],
    ['a\\sin(x)(x-1)=0', { a: 5 }, ['0', '1', 'pi']],
    ['(x-1)^2=0', { x: 1 }, ['1']],
    ['ax^2-bx^2=0', { a: 2, b: 2 }, null],

    // Recorded from the code before the change, with a := 0 and b := 0
    ['ax^2+bx+1=0', zero, []],
    ['ax=1', zero, []],
    ['a+x=0', zero, ['0']],
    ['ax+x^2-1=0', zero, ['-1', '1']],
    ['x^2-4=0', zero, ['-2', '2']],
    ['(x-1)^2(x+2)=0', zero, ['-2', '1']],
    ['\\sin(x)=0', zero, ['0', 'pi']],
    ['e^x-1=0', zero, ['0']],
    ['|x-1|=2', zero, ['-1', '3']],
    ['\\frac{x-1}{x+1}=0', zero, ['1']],
    ['\\frac{x^2-1}{x-1}=0', zero, ['-1']],
    ['\\frac{a+x}{x}=0', zero, []],
    ['\\sqrt{x}=2', zero, ['4']],
    ['x^2+1=0', zero, ['-i', 'i']],
    ['ax^3+x^2-1=0', zero, ['-1', '1']],
    ['(a+b+1)x=2', zero, ['2']],
    ['\\sin^2 x+\\cos^2 x-1=0', zero, null],
    ['x=x+1', zero, []],
    ['1=0', zero, []],
    ['a=0', zero, null],
    ['\\ln x=a', zero, ['1']],
    ['x=x=1', zero, ['1']],
  ])('%s with %j', (latex, values, expected) => {
    expect(solve(latex, values)).toEqual(expected);
  });

  test('x declared real', () => {
    expect(solve('(x-1)^2=0', {}, { xType: 'real' })).toEqual(['1']);
  });

  test.each(['x=x', '(x+1)^2=x^2+2x+1', '0=0', 'x-x=0', 'x^2=x\\cdot x'])(
    '%s has one arbitrary root',
    (latex) => {
      expect(solve(latex)).toEqual([expect.stringMatching(/^Arbitrary/)]);
    }
  );
});

describe('SOLVE: a factor `a` in front of a product (seeded)', () => {
  test('null when a := 0, the roots of the product when a is not 0', () => {
    let seed = 20261229;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const k = () => random(7) - 3;
    const factors = [
      () => `(x-(${k()}))^{${1 + random(4)}}`,
      () => '\\sin(x)',
      () => 'e^x',
      () => `|x-(${k()})|`,
    ];

    const failures: string[] = [];
    for (let i = 0; i < 40; i++) {
      let product = '';
      for (let n = 1 + random(3); n > 0; n--)
        product += factors[random(factors.length)]();
      const a = [-3, -1, 2, 7][random(4)];

      if (solve(`a${product}=0`, { a: 0 }) !== null)
        failures.push(`${product} with a := 0`);
      const expected = JSON.stringify(solve(`${product}=0`));
      if (JSON.stringify(solve(`a${product}=0`, { a })) !== expected)
        failures.push(`${product} with a := ${a}`);
    }
    expect(failures).toEqual([]);
  }, 200_000);
});

describe('SOLVE: a small nonzero residual is not zero', () => {
  test.each<[string, Values]>([
    ['ax=10^{-12}', { a: 0 }],
    ['ax+10^{-20}=0', { a: 0 }],
    ['ax=-10^{-30}', { a: 0 }],
    ['a(x-1)^2=10^{-15}', { a: 0 }],
    ['ax=\\frac{1}{10^{25}}', { a: 0 }],
    ['ax+10^{-12}', { a: 0 }],
    // Constants that are not number literals
    ['ax=\\frac{\\pi}{10^{40}}', { a: 0 }],
    ['ax=-\\frac{\\pi}{10^{40}}', { a: 0 }],
    ['ax=e^{-100}', { a: 0 }],
    ['ax=\\sqrt{2}\\cdot 10^{-30}', { a: 0 }],
    ['ax=b', { a: 0, b: 1e-12 }],
  ])('%s with %j', (latex, values) => {
    expect(solve(latex, values)).toEqual([]);
  });

  test('a product equal to a small constant (seeded)', () => {
    // Degree 1 or 2 only: a higher degree, `|x-k|` and `sin x` already gave null
    // before the change.
    let seed = 12;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const k = () => random(7) - 3;
    const factors = [() => 'x', () => `(x-(${k()}))^{${1 + random(2)}}`];

    const failures: string[] = [];
    for (let i = 0; i < 30; i++) {
      const c = ['', '-', '7\\cdot ', '\\pi\\cdot ', '\\sqrt{3}\\cdot '][
        random(5)
      ];
      const latex = `a${factors[random(factors.length)]()}=${c}10^{-${11 + random(30)}}`;
      const roots = solve(latex, { a: 0 });
      if (roots === null || roots.length !== 0)
        failures.push(`${latex} -> ${JSON.stringify(roots)}`);
    }
    expect(failures).toEqual([]);
  }, 200_000);
});

describe('SOLVE: a leading coefficient whose value is 0', () => {
  test.each<[string, string[]]>([
    ['ax^2+x-2=0', ['2']],
    ['ax^3+x^2-4=0', ['-2', '2']],
    ['ax^2+x-2=x', []],
    ['ax^2+bx+x-3=0', ['3']],
    ['ax+1=0', []],
  ])('%s', (latex, expected) => {
    expect(solve(latex, zero)).toEqual(expected);
  });
});

describe('THE TEST FOR AN EQUATION THAT IS ZERO FOR EVERY x', () => {
  test('does not call an operator that has an effect', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Ping', {
      signature: '(number) -> number',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.One;
      },
    });
    ce.assign('a', 0);
    ce.box(['Equal', ['Add', ['Ping', 'x'], 'a'], 1]).solve('x');
    expect(calls).toBe(0);
  });
});
