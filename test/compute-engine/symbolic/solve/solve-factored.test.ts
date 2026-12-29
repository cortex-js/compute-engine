import { ComputeEngine } from '../../../../src/compute-engine';

// `solve()` of a product or a power whose factors have the roots, when the
// expanded polynomial is too large or too ill-conditioned to give them.

type Type = 'real' | 'complex' | 'integer' | undefined;

function solve(equation: string, type?: Type) {
  const ce = new ComputeEngine();
  if (type) ce.declare('x', type);
  return ce.parse(equation).solve('x') as ReadonlyArray<any> | null;
}

/** A root or an expected value `[re, im]` as a key, to compare sets */
function key(re: number, im: number): string {
  const f = (v: number) => (Math.abs(v) < 5e-9 ? 0 : v).toFixed(8);
  return `${f(re)} ${f(im)}`;
}

type Value = number | [number, number];

function expectRoots(equation: string, type: Type, expected: Value[]) {
  const roots = solve(equation, type);
  expect(roots).not.toBeNull();
  expect(
    roots!
      .map((r) => r.N())
      .map((v) => key(v.re, v.im))
      .sort()
  ).toEqual(
    expected
      .map((v) => (typeof v === 'number' ? key(v, 0) : key(v[0], v[1])))
      .sort()
  );
}

const ONE_TO_SEVEN = [1, 2, 3, 4, 5, 6, 7];
const product = (m: string) =>
  ONE_TO_SEVEN.map((r) => `(x-${r})${m}`).join('') + '=0';

describe('SOLVE A FACTORED POLYNOMIAL', () => {
  const CASES: [string, number[]][] = [
    [product(''), ONE_TO_SEVEN],
    [product('^3'), ONE_TO_SEVEN],
    ['7(x-36)^3(x-37)^6(x-35)^2(x+28)=0', [-28, 35, 36, 37]],
    ['7(x-36)(x-37)(x-35)(x+28)=0', [-28, 35, 36, 37]],
    ['7(x+36)(x+44)^4(x+29)=0', [-44, -36, -29]],
    ['7(x+36)(x+44)(x+29)=0', [-44, -36, -29]],
    ['(2x-30)^2(x-23)(x-22)(x-31)^3=0', [15, 22, 23, 31]],
    ['(2x-30)(x-23)(x-22)(x-31)=0', [15, 22, 23, 31]],
    // A constant factor that is not rational, or is a float
    ['\\pi(x-6)^5=0', [6]],
    ['\\sqrt{2}(x-1)^4(x-2)^4=0', [1, 2]],
    ['0.5(x-1)^3(x-2)^3(x-3)^3=0', [1, 2, 3]],
    // A power that is not a product
    ['(x+\\pi)^5=0', [-Math.PI]],
    ['(\\sqrt{2}x-1)^7=0', [Math.SQRT1_2]],
    ['(x^2-2)^{20}=0', [-Math.SQRT2, Math.SQRT2]],
    // The polynomial route gives some roots (`0`, a rational root), but not all
    ['7(x-11)^5x^4=0', [0, 11]],
    ['\\pi x^4(x-8)^3(x^2-9)=0', [-3, 0, 3, 8]],
    ['(x^2-x)^{20}=0', [0, 1]],
    ['(x-1)(x-\\pi)^5=0', [1, Math.PI]],
  ];

  for (const type of ['real', 'complex', undefined] as Type[]) {
    test.each(CASES)(`%s (x: ${type})`, (equation, roots) =>
      expectRoots(equation, type, roots)
    );

    test(`(x-a)^5=0 (x: ${type})`, () => {
      expect(solve('(x-a)^5=0', type)?.map(String)).toEqual(['a']);
    });
  }
});

describe('SOLVE A FACTORED POLYNOMIAL WITH NO REAL ROOT', () => {
  const q: Value[] = [
    [-0.5, Math.sqrt(19) / 2],
    [-0.5, -Math.sqrt(19) / 2],
  ];
  const s: Value[] = [
    [0, 1],
    [0, -1],
    [0, Math.SQRT2],
    [0, -Math.SQRT2],
  ];
  const i: Value[] = [
    [0, 1],
    [0, -1],
  ];
  const CASES: [string, Value[]][] = [
    ['(x^2+1)^2(x^2+2)=0', s],
    ['5(x^2+x+5)^2=0', q],
    ['5(x^2+x+5)^{40}=0', q],
    ['(x^2+x+5)^{40}=0', q],
    ['(x^2+1)^{40}(x^2+2)^{40}=0', s],
    ['(x^2+1)^{20}=0', i],
    ['(x^2+1)^2=0', i],
    ['e^x(x^2+1)=0', i],
  ];

  test.each(CASES)('%s has no real root', (equation) => {
    expect(solve(equation, 'real')).toEqual([]);
  });

  test.each(CASES)('%s has its complex roots', (equation, roots) => {
    expectRoots(equation, undefined, roots);
    expectRoots(equation, 'complex', roots);
  });

  test('a product of exponentials has no real root', () => {
    expect(solve('(e^x+1)(e^x+2)=0', 'real')).toEqual([]);
  });

  // For an integer unknown, an answer can be missing, but it is never a root
  test.each(CASES)('%s has no integer root', (equation) => {
    expect(solve(equation, 'integer') ?? []).toEqual([]);
  });
});

describe('SOLVE NEVER GIVES A PART OF THE ROOTS', () => {
  // `a` is not declared here: the factor `a` can be zero
  test.each([
    '(x^2+1)(x^3+ax+1)=0',
    '(x^2+1)(x+e^x)=0',
    '(x-1)(x^3+ax+1)=0',
    product('').replace('=0', '(x+e^x)=0'),
    product('').replace('=0', '(x^3+ax+1)=0'),
    '\\pi(x+e^x)=0',
    '(x-2)(x+e^x)=0',
    '(x^3+ax+1)^2=0',
    'a(x^2+1)=0',
    '5(x+\\cos x)=0',
  ])('%s is not decided', (equation) => {
    expect(solve(equation, 'real')).toBeNull();
    expect(solve(equation)).toBeNull();
  });

  // No factored form to fall back on, and the polynomial route finds only some
  // of the roots: the root `0`, or a rational root, but not the other roots
  test.each([
    `${product('').replace('=0', '')}=x-1`,
    `${product('').replace('=0', '')}=2x-4`,
    '(x-1)(x-2)(x-3)(x-4)(x-5)(x-6)(x-7)(x-8)=x-8',
    '(x-1)^5(x-2)^5(x-3)^5=(x-1)^5',
    '(x-1)^6(x+5)^6=(x-1)^6(x+2)',
    // Root `0` and symbolic coefficients
    'x^4+ax^2+x=0',
    'x^5+ax^3+x^2=0',
    // x^m (x^n + ax + 1), expanded
    ...[1, 2, 3].flatMap((m) =>
      [3, 4, 7].map((n) => `x^{${m + n}}+ax^{${m + 1}}+x^{${m}}=0`)
    ),
    // (x - r)(x^3 + ax + 1), expanded: the rational root `r`
    ...[1, 2, 3, 5].map((r) => `x^4-${r}x^3+ax^2+x-${r}ax-${r}=0`),
  ])('%s is not decided, without factors', (equation) => {
    for (const type of ['real', 'complex', undefined] as Type[])
      expect(solve(equation, type)).toBeNull();
  });

  // These have complex roots, thus an empty list is wrong when `x` is not real
  test.each([
    '(e^x+1)(e^x+2)=0',
    '2(e^x+1)^2=0',
    '5(e^{x^2}+1)^2=0',
    '3(4^x+2^x+1)^2=0',
    '3(e^x+x^2+1)^2=0',
    '\\pi(e^x+x^4+1)^2=0',
  ])('%s is not decided for a complex unknown', (equation) => {
    expect(solve(equation, 'complex')).toBeNull();
    expect(solve(equation)).toBeNull();
  });
});

// The answers that the fix must not change, with the order of the roots
describe('SOLVE ANSWERS THAT DO NOT CHANGE', () => {
  test.each<[string, Type, string[] | null]>([
    ['x^3-6x^2+11x-6=0', 'real', ['1', '2', '3']],
    ['x^3-6x^2+11x-6=0', undefined, ['1', '2', '3']],
    ['(x-1)(x-a)=0', 'real', ['1', 'a']],
    ['(x-1)(x-a)=0', undefined, ['1', 'a']],
    ['x^2+1=0', 'real', []],
    ['x^2+1=0', undefined, ['i', '-i']],
    ['\\sin(x)(x-1)=0', 'real', ['1', '0', 'pi']],
    ['\\sin(x)(x-1)=0', undefined, ['1', '0', 'pi']],
    ['2(e^{2x}-3e^x+2)^3=0', 'real', ['0', 'ln(2)']],
    ['2(e^{2x}-3e^x+2)^3=0', undefined, ['0', 'ln(2)']],
    ['(x^2+1)^2=0', undefined, ['i', '-i']],
    ['(x^2+x+5)^2=0', 'real', []],
    ['(x-1)(e^x+1)=0', 'real', ['1']],
    ['e^x(x-1)=0', 'real', ['1']],
    ['(x-1)^{-2}=0', 'real', []],
    ['\\pi(x-6)^{-2}=0', 'real', []],
    ['(x-2)^2=0', 'real', ['2']],
    ['\\sqrt{x-1}=0', 'real', ['1']],
    ['3(x^2-4)=0', 'real', ['2', '-2']],
    ['x(x-1)(x+1)=0', 'real', ['-1', '0', '1']],
    ['x^5-x-1=0', 'real', ['1.1673039782614187']],
    ['\\pi(x^5-x-1)=0', 'real', ['1.1673039782614187']],
    ['5(x+\\cos x)=0', 'real', null],
  ])('%s (x: %s)', (equation, type, expected) => {
    const roots = solve(equation, type);
    expect(roots === null ? null : roots.map(String)).toEqual(expected);
  });
});

describe('SOLVE RANDOM FACTORED POLYNOMIALS', () => {
  // mulberry32, so that a failure can be reproduced
  let seed = 8_404;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo: number, hi: number) =>
    lo + Math.floor(random() * (hi - lo + 1));

  const CASES = Array.from({ length: 40 }, () => {
    // Distinct roots, some of them halves
    const roots = new Set<number>();
    const n = int(1, 7);
    while (roots.size < n) roots.add(int(-40, 40) / (random() < 0.2 ? 2 : 1));
    let factors = '';
    for (const r of roots) {
      const [p, q] = Number.isInteger(r) ? [r, 1] : [2 * r, 2];
      const base = `(${q === 1 ? '' : q}x${p < 0 ? '+' : '-'}${Math.abs(p)})`;
      // A single factor needs a degree of 3 or more
      const m = int(n === 1 ? 3 : 1, 5);
      factors += `${base}^{${m}}`;
    }
    // A factor with no real root
    const k = random() < 0.3 ? int(1, 9) : 0;
    if (k) factors += `(x^2+${k})^{${int(1, 4)}}`;
    const c = ['', '7', '-3', '\\pi', '\\sqrt{2}', '0.5'][int(0, 5)];
    const complex: Value[] = k
      ? [
          [0, Math.sqrt(k)],
          [0, -Math.sqrt(k)],
        ]
      : [];
    return { equation: `${c}${factors}=0`, real: [...roots], complex };
  });

  test.each(CASES)('$equation', ({ equation, real, complex }) => {
    expectRoots(equation, 'real', real);
    expectRoots(equation, undefined, [...real, ...complex]);
    // With a factor that has no closed form, no list is given
    expect(solve(equation.replace('=0', '(x^3+ax+1)=0'), 'real')).toBeNull();
  });
});
