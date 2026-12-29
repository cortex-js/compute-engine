import { Expression } from '../../../src/math-json/types.ts';
import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import { engine } from '../../utils';

const ce = engine;

function check(s: string | Expression): string {
  if (typeof s === 'string') return ce.parse(s).toString();
  return ce.expr(s).toString();
}

// Check serialization of ASCII math using toString()
describe('NUMBERS', () => {
  it('should serialize non-finite numbers', () => {
    expect(check('\\infty')).toMatch(`oo`);
    expect(check('-\\infty')).toMatch(`-oo`);
    expect(check('\\mathrm{NaN}')).toMatch(`NaN`);
  });

  it('should serialize integers', () => {
    expect(check('1')).toMatch(`1`);
    expect(check('0')).toMatch(`0`);
    expect(check('-1')).toMatch(`-1`);
    expect(check('2345')).toMatch(`2345`);
    expect(check('2345e99')).toMatchInlineSnapshot(`2345e+99`);
    expect(check('-2345e-99')).toMatchInlineSnapshot(`-2.345e-96`);

    expect(check('-123456789012345678901234567890')).toMatch(
      '-123456789012345678901234567890'
    );
  });

  it('should serialize floats', () => {
    expect(check('1.1')).toMatch(`1.1`);
    expect(check('-1.1')).toMatch(`-1.1`);
    expect(check('2345.5')).toMatch(`2345.5`);
    expect(check('2345.123e99')).toMatchInlineSnapshot(`2.345123e+102`);
    expect(check('-2345.123e-99')).toMatchInlineSnapshot(`-2.345123e-96`);
  });

  it('should serialize complex numbers', () => {
    expect(check('i')).toMatch(`i`);
    expect(check('-i')).toMatch(`-i`);
    expect(check('2i')).toMatch(`2i`);
    expect(check('-2i')).toMatchInlineSnapshot(`-2i`);
    expect(check('2.123i')).toMatch(`2.123i`);
    expect(check('-2.123i')).toMatch(`-2.123i`);
    expect(check('1+i')).toMatchInlineSnapshot(`(1 + i)`);
    expect(check('1-i')).toMatchInlineSnapshot(`(1 - i)`);
    expect(check('-1-i')).toMatchInlineSnapshot(`(-1 - i)`);
    expect(check('1 + 2i')).toMatchInlineSnapshot(`(1 + 2i)`);
    expect(check('1 - 2i')).toMatchInlineSnapshot(`(1 - 2i)`);
    expect(check('1 + 2.5i')).toMatchInlineSnapshot(`(1 + 2.5i)`);
    expect(check('1 - 2.5i')).toMatchInlineSnapshot(`(1 - 2.5i)`);
    expect(check('1.5 + 2i')).toMatchInlineSnapshot(`(1.5 + 2i)`);
    expect(check('1.5 - 2i')).toMatchInlineSnapshot(`(1.5 - 2i)`);
    expect(check('1.5 + 2.5i')).toMatchInlineSnapshot(`(1.5 + 2.5i)`);
    expect(check('1.5 - 2.5i')).toMatchInlineSnapshot(`(1.5 - 2.5i)`);
    expect(check('-1.5 - 2.5i')).toMatchInlineSnapshot(`(-1.5 - 2.5i)`);
  });

  it('should serialize rational numbers', () => {
    expect(check(['Rational', 1, 2])).toMatchInlineSnapshot(`1/2`);
    expect(check(['Rational', -1, 2])).toMatchInlineSnapshot(`-1/2`);
    expect(
      check(['Rational', '-123456789123456789', '23456789234567892345'])
    ).toMatchInlineSnapshot(`-41152263041152263/7818929744855964115`);

    expect(check(['Rational', 1e221, 1e133])).toMatchInlineSnapshot(
      `19827670604028510480833599057223352477352135579004560396739851262728444777434136120546326212737060831232/1982767060402851`
    );

    // Large prime numbers greater than Number.MAX_SAFE_INTEGER
    expect(
      check([
        'Rational',
        { num: '9007199254740997' },
        { num: '9007199254741033' },
      ])
    ).toMatchInlineSnapshot(`9007199254740997/9007199254741033`);

    expect(check('2345/2')).toMatch(`2345/2`);
    // `2.46e+100` is a float literal, so the quotient is a float quotient
    expect(check('469/2.46e+100')).toMatchInlineSnapshot(`469 / 2.46e+100`);
    expect(check('-469/2.46e+100')).toMatchInlineSnapshot(`-469 / 2.46e+100`);

    expect(check('-1.123456789123456789')).toMatchInlineSnapshot(
      `-1.123456789123456789`
    );
    expect(
      check('-123456789012345678901234567890.123456789123456789')
    ).toMatchInlineSnapshot(
      `-1.23456789012345678901234567890123456789123456789e+29`
    );
  });

  it('should serialize numbers with exact radicals', () => {
    expect(check('\\sqrt{2}')).toMatchInlineSnapshot(`sqrt(2)`);
    expect(check('-\\sqrt{2}')).toMatchInlineSnapshot(`-sqrt(2)`);
    expect(check('2\\sqrt{2}')).toMatchInlineSnapshot(`2sqrt(2)`);
    expect(check('\\frac34 \\sqrt{3}')).toMatchInlineSnapshot(`3sqrt(3)/4`);
    expect(check('\\frac34 \\sqrt{3} + i')).toMatchInlineSnapshot(
      `3sqrt(3)/4 + i`
    );
    // This should be an exact NumericValue
    expect(check('\\frac34 \\sqrt{3} - 2i')).toMatchInlineSnapshot(
      `3sqrt(3)/4 - 2i`
    );
    // This is not an exact NumericValue (non-gaussian imaginary part)
    expect(check('\\frac34 \\sqrt{3} - 2.12i')).toMatchInlineSnapshot(
      `3sqrt(3)/4 - 2.12i`
    );
  });
});

describe('POWERS/ROOTS', () => {
  it('should serialize square', () => {
    expect(check('x^2')).toMatchInlineSnapshot(`x^2`);
    expect(check('2^2')).toMatchInlineSnapshot(`4`);
    expect(check('(x+1)^2')).toMatchInlineSnapshot(`(x + 1)^2`);
    expect(check('(-1)^2')).toMatchInlineSnapshot(`1`);
    expect(check('(-2)^2')).toMatchInlineSnapshot(`4`);
    expect(check('x+(-1)^2')).toMatchInlineSnapshot(`x + 1`);
  });
  it('should serialize other powers', () => {
    expect(check('x^{0}')).toMatchInlineSnapshot(`x^0`);
    expect(check('x^{1}')).toMatchInlineSnapshot(`x`);
    expect(check('x^{-1}')).toMatchInlineSnapshot(`1 / x`);
    expect(check('x^{1.1}')).toMatchInlineSnapshot(`x^(1.1)`);
    expect(check('x^{\\pi}')).toMatchInlineSnapshot(`x^(pi)`);
    expect(check('x^{a+1}')).toMatchInlineSnapshot(`x^(a + 1)`);
    expect(check('x^{a^b}')).toMatchInlineSnapshot(`x^(a^b)`);
    expect(check('x^{-2}')).toMatchInlineSnapshot(`x^(-2)`);
    expect(check('2^{1.1}')).toMatchInlineSnapshot(`2^(1.1)`);
    expect(check('(x+1)^{1.1}')).toMatchInlineSnapshot(`(x + 1)^(1.1)`);
    expect(check('(-1)^{1.1}')).toMatchInlineSnapshot(`(-1)^(1.1)`);
    expect(check('x+(-1)^{1.1}')).toMatchInlineSnapshot(`x + (-1)^(1.1)`);
  });

  it('should serialize roots', () => {
    expect(check('x^{\\frac12}')).toMatchInlineSnapshot(`sqrt(x)`);
    expect(check('2^{\\frac12}')).toMatchInlineSnapshot(`sqrt(2)`);
    expect(check('(x+1)^{\\frac12}')).toMatchInlineSnapshot(`sqrt(x + 1)`);
    // √(-1) canonicalizes to the imaginary unit
    expect(check('(-1)^{\\frac12}')).toMatchInlineSnapshot(`i`);
    expect(check('x+(-1)^{\\frac12}')).toMatchInlineSnapshot(`x + i`);

    expect(check('x^{\\frac34}')).toMatchInlineSnapshot(`x^(3/4)`);
    expect(check('2^{\\frac34}')).toMatchInlineSnapshot(`2^(3/4)`);
    expect(check('(x+1)^{\\frac34}')).toMatchInlineSnapshot(`(x + 1)^(3/4)`);
    expect(check('(-1)^{\\frac34}')).toMatchInlineSnapshot(`(-1)^(3/4)`);
    expect(check('x+(-1)^{\\frac34}')).toMatchInlineSnapshot(`x + (-1)^(3/4)`);

    expect(check('x^{\\frac32}')).toMatchInlineSnapshot(`x^(3/2)`);
    expect(check('2^{\\frac32}')).toMatchInlineSnapshot(`2^(3/2)`);
    expect(check('(x+1)^{\\frac32}')).toMatchInlineSnapshot(`(x + 1)^(3/2)`);
    expect(check('(-1)^{\\frac32}')).toMatchInlineSnapshot(`(-1)^(3/2)`);
    expect(check('x+(-1)^{\\frac32}')).toMatchInlineSnapshot(`x + (-1)^(3/2)`);

    expect(check('x^{\\frac17}')).toMatchInlineSnapshot(`root(7)(x)`);
    expect(check('2^{\\frac17}')).toMatchInlineSnapshot(`root(7)(2)`);
    expect(check('(x+1)^{\\frac17}')).toMatchInlineSnapshot(`root(7)(x + 1)`);
    expect(check('(-1)^{\\frac17}')).toMatchInlineSnapshot(`root(7)(-1)`);
    expect(check('x+(-1)^{\\frac17}')).toMatchInlineSnapshot(`x + root(7)(-1)`);
  });
});

describe('ARITHMETIC OPERATORS', () => {
  it('should serialize Add', () => {
    expect(check('1+2')).toMatchInlineSnapshot(`3`);
    expect(check('1-2')).toMatchInlineSnapshot(`-1`);
    expect(check('-1-2')).toMatchInlineSnapshot(`-3`);
    expect(check('-1-2-3')).toMatchInlineSnapshot(`-6`);
    expect(check('-1.23 - 2.3454 - 3.455')).toMatchInlineSnapshot(
      `-3.455 - 2.3454 - 1.23`
    );
    expect(check('-1.23e30 - 2.3454e32 - 3.455e35')).toMatchInlineSnapshot(
      `-3.455e+35 - 2.3454e+32 - 1.23e+30`
    );
    // Exact Gaussian literals fold at canonicalization since D12-A
    expect(check('1 + (2+3i)')).toMatchInlineSnapshot(`(3 + 3i)`);
    expect(check('1 + (-2-3i)')).toMatchInlineSnapshot(`(-1 - 3i)`);
    expect(check('\\pi + (-2-3i)')).toMatchInlineSnapshot(`(-2 - 3i) + pi`);
    expect(check('x + (-2-3i)')).toMatchInlineSnapshot(`x + (-2 - 3i)`);
    expect(check('1+(-x)')).toMatchInlineSnapshot(`1 - x`);
    expect(check('(-x)-1')).toMatchInlineSnapshot(`-x - 1`);
    expect(check('(-y)+(-x)-1')).toMatchInlineSnapshot(`-x - y - 1`);
  });

  it('keeps the order of `-x` and a negative constant', () => {
    // Only a positive constant moves in front of a negated term
    // (`-x + 1` prints as `1 - x`). A negative constant keeps its place.
    expect(check('-x-1')).toBe('-x - 1');
    expect(check('-x-\\frac12')).toBe('-x - 1/2');
    expect(check('-x-1.5')).toBe('-x - 1.5');
    expect(check('\\frac{-x-1}{y}')).toBe('(-x - 1) / y');
    expect(check('-x^2+1')).toBe('1 - x^2');
  });

  it('should serialize Negate', () => {
    expect(check('(-x)')).toMatchInlineSnapshot(`-x`);
    expect(check('-(x+y)')).toMatchInlineSnapshot(`-(x + y)`);
    expect(check('-(2^3)')).toMatchInlineSnapshot(`-8`);
    expect(check('-(2^2)')).toMatchInlineSnapshot(`-4`);
  });

  it('should serialize Multiply', () => {
    expect(check('2 \\times 3')).toMatchInlineSnapshot(`6`);
    expect(check('1 \\times 3')).toMatchInlineSnapshot(`3`);
    expect(check('-1 \\times 3')).toMatchInlineSnapshot(`-3`);
    expect(check('2 \\times 1')).toMatchInlineSnapshot(`2`);
    expect(check('2 \\times -1')).toMatchInlineSnapshot(`-2`);
    expect(check('2 \\times -3')).toMatchInlineSnapshot(`-6`);
    expect(check('-2 \\times -3')).toMatchInlineSnapshot(`6`);
    expect(check('-2 \\times -3 \\times -4')).toMatchInlineSnapshot(`-24`);
    expect(check('-x \\times -3 \\times -4 \\times -5')).toMatchInlineSnapshot(
      `60x`
    );
    expect(check('2 \\times 3 \\times -4 \\times 5')).toMatchInlineSnapshot(
      `-120`
    );
    expect(
      check('2.123 \\times 3.456 \\times -4.465 \\times 5.564')
    ).toMatchInlineSnapshot(`-2.123 * 3.456 * 4.465 * 5.564`);
    expect(
      check('2.123e32 \\times 3.456e33 \\times -4.465 \\times 5')
    ).toMatchInlineSnapshot(`-2.123e+32 * 5 * 3.456e+33 * 4.465`);

    expect(check('\\pi \\times 4')).toMatchInlineSnapshot(`4pi`);
    expect(check('4 \\times \\pi')).toMatchInlineSnapshot(`4pi`);
    expect(check('4 \\times \\pi \\times 3')).toMatchInlineSnapshot(`12pi`);

    // Exact Gaussian literals fold at canonicalization since D12-A
    expect(check('4 \\times (2+3i)')).toMatchInlineSnapshot(`(8 + 12i)`);
    expect(check('(2+3i) \\times 4')).toMatchInlineSnapshot(`(8 + 12i)`);
    expect(check('-4 \\times (-2-3i)')).toMatchInlineSnapshot(`(8 + 12i)`);
    expect(check('(-2-3i) \\times -4')).toMatchInlineSnapshot(`(8 + 12i)`);
    expect(check('\\pi \\times i')).toMatchInlineSnapshot(`i * pi`);
    expect(check('\\pi \\times -i')).toMatchInlineSnapshot(`-i * pi`);

    expect(check('x \\times y')).toMatchInlineSnapshot(`x * y`);
    expect(check('2 \\times y')).toMatchInlineSnapshot(`2y`);
    expect(check('-2 \\times -3')).toMatchInlineSnapshot(`6`);
    expect(check('-2 \\times x')).toMatchInlineSnapshot(`-2x`);
    expect(check('-2 \\times -x')).toMatchInlineSnapshot(`2x`);

    expect(check('-23456.262 \\times x')).toMatchInlineSnapshot(
      `-23456.262 * x`
    );

    expect(check('1 \\times x')).toMatchInlineSnapshot(`x`);

    expect(check('-1 \\times x')).toMatchInlineSnapshot(`-x`);

    expect(check('(2-3i) \\times x')).toMatchInlineSnapshot(`(2 - 3i) * x`);

    expect(check('(3/4) \\pi')).toMatchInlineSnapshot(`3/4 * pi`);

    expect(check('(3/4) x^2')).toMatchInlineSnapshot(`3/4 * x^2`);
    expect(check('(3/4) x^3')).toMatchInlineSnapshot(`3/4 * x^3`);
    expect(check('(3/4) \\cos(x)')).toMatchInlineSnapshot(`3/4 * cos(x)`);
  });
});

describe('PRECEDENCE', () => {
  it('should correctly put parentheses where needed', () => {
    expect(check('1+2*3')).toMatchInlineSnapshot(`7`);
    expect(check('(1+2)*3')).toMatchInlineSnapshot(`9`);
    expect(check('1*2+3')).toMatchInlineSnapshot(`5`);
    expect(check('1*(2+3)')).toMatchInlineSnapshot(`5`);
    expect(check('1+2^3')).toMatchInlineSnapshot(`9`);
    expect(check('(1+2)^3')).toMatchInlineSnapshot(`27`);
    expect(check('1^2+3')).toMatchInlineSnapshot(`4`);
    expect(check('1^{2+3}')).toMatchInlineSnapshot(`1`);
    expect(check('1+2/3')).toMatchInlineSnapshot(`5/3`);
    expect(check('(1+2)/3')).toMatchInlineSnapshot(`1`);
    expect(check('1/2+3')).toMatchInlineSnapshot(`7/2`);
    expect(check('1/(2+3)')).toMatchInlineSnapshot(`1/5`);
    expect(check('1+(2/3)+4')).toMatchInlineSnapshot(`17/3`);
    expect(check('1+2/(3+4)')).toMatchInlineSnapshot(`9/7`);
    expect(check('(1+2)/3+4')).toMatchInlineSnapshot(`5`);
    expect(check('1+(2/3)*4')).toMatchInlineSnapshot(`11/3`);
  });

  it('should correctly put parentheses with relational operators', () => {
    expect(check('(a < b) <= c')).toMatchInlineSnapshot(`(a < b) <= c`);
    expect(check('a < (b <= c)')).toMatchInlineSnapshot(`a < (b <= c)`);

    expect(check('(a < b) <= (c > d)')).toMatchInlineSnapshot(
      `(a < b) <= (d < c)`
    );
    expect(check('a < (b <= c) > d')).toMatchInlineSnapshot(
      `a < (b <= c) && d < (b <= c)`
    );
  });

  it('should parenthesize a comparison operand of an equality', () => {
    // Without the parentheses, the output reads as a chain of comparisons.
    expect(
      check(['Equal', ['Less', 'x', 'y'], ['Less', 'y', 'x']])
    ).toMatchInlineSnapshot(`(x < y) == (y < x)`);
    expect(
      check(['NotEqual', ['LessEqual', 'a', 0], 'b'])
    ).toMatchInlineSnapshot(`(a <= 0) != b`);
    expect(check(['Less', 'a', 'b', 'c'])).toMatchInlineSnapshot(`a < b < c`);
  });

  it('should parenthesize a negated sum inside a sum', () => {
    // Without the parentheses, `1 - (1 - t)` prints `1 - 1 - t`, which
    // reads as `-t`.
    expect(
      ce
        .parse('1-t')
        .subs({ t: ce.parse('1-t') })
        .toString()
    ).toBe('1 - (1 - t)');
    expect(check(['Add', 1, ['Negate', ['Add', 1, ['Negate', 't']]]])).toBe(
      '1 - (1 - t)'
    );
    // The canonical order puts the negated sum first.
    expect(check(['Add', 'c', ['Negate', ['Add', 'a', 'b']]])).toBe(
      '-(a + b) + c'
    );
    // A negated product needs no parentheses.
    expect(check(['Add', 1, ['Negate', ['Multiply', 'b', 'c']]])).toBe(
      '1 - b * c'
    );
  });
});

describe('FUNCTIONS', () => {
  it('should correctly serialize lists', () => {
    expect(check(['List'])).toMatchInlineSnapshot(`[]`);
    expect(check(['List', 1])).toMatchInlineSnapshot(`[1]`);
    expect(check(['List', 1, 2, 3])).toMatchInlineSnapshot(`[1,2,3]`);

    expect(
      check(['List', ['List', 1, 2], ['List', 3, 4]])
    ).toMatchInlineSnapshot(`[[1,2],[3,4]]`);
  });

  it('should correctly serialize tuples', () => {
    expect(check(['Tuple'])).toMatchInlineSnapshot(`()`);
    expect(check(['Tuple', 1])).toMatchInlineSnapshot(`(1)`);
    expect(check(['Tuple', 1, 2, 3])).toMatchInlineSnapshot(`(1, 2, 3)`);

    expect(
      check(['Tuple', ['Tuple', 1, 2], ['Tuple', 3, 4]])
    ).toMatchInlineSnapshot(`((1, 2), (3, 4))`);
  });

  it('should correctly serialize function expressions', () => {
    // A literal with no body is missing its required operand.
    expect(check(['Function'])).toMatchInlineSnapshot(`() => Error("missing")`);
    expect(check(['Function', 1])).toMatchInlineSnapshot(`() => 1`);
    // A body that uses anonymous parameters makes them the parameter list, so
    // `["Function", "_"]` is the identity, not a nullary returning a free `_`.
    expect(check(['Function', '_'])).toMatchInlineSnapshot(`(_) => _`);

    expect(check(['Function', 'x', 'x'])).toMatchInlineSnapshot(`(x) => x`);

    expect(check(['Function', ['Add', 'x', 1], 'x'])).toMatchInlineSnapshot(
      `(x) => x + 1`
    );

    expect(
      check(['Function', ['Add', 'x', 'y'], 'x', 'y'])
    ).toMatchInlineSnapshot(`(x, y) => x + y`);
  });
});

describe('BIG OPERATORS', () => {
  it('should serialize Sum with symbol body', () => {
    expect(check('\\sum_{n=1}^{10}(n)')).toMatchInlineSnapshot(
      `sum_(n=1)^(10)(n)`
    );
  });

  it('should serialize Sum with expression body', () => {
    expect(check('\\sum_{n=1}^{10}(n \\cdot x)')).toMatchInlineSnapshot(
      `sum_(n=1)^(10)(n * x)`
    );
  });

  it('should serialize Sum with free variable only', () => {
    expect(check('\\sum_{n=1}^{10}(x)')).toMatchInlineSnapshot(
      `sum_(n=1)^(10)(x)`
    );
  });

  it('should serialize Product with symbol body', () => {
    expect(check('\\prod_{n=1}^{5}(n)')).toMatchInlineSnapshot(
      `prod_(n=1)^(5)(n)`
    );
  });

  it('should serialize Product with expression body', () => {
    expect(check('\\prod_{n=1}^{5}(n \\cdot x)')).toMatchInlineSnapshot(
      `prod_(n=1)^(5)(n * x)`
    );
  });

  it('should serialize Integrate with expression body', () => {
    expect(check('\\int x^2 \\, dx')).toMatchInlineSnapshot(
      `Apply(int(x^2 dx), x)`
    );
  });
});

// `wrap()` skipped parenthesizing a string that merely started with `(` and
// ended with `)`. `(x + 1) * (x^2 - 1)` matches that shape without being a
// single group, so the parentheses a lower-precedence context needed were
// dropped: `Divide(1, (x+1)(x^2-1))` printed as `1 / (x + 1) * (x^2 - 1)`,
// which reads back as `(1/(x+1))·(x^2-1)`.
describe('grouping: operand that is two parenthesized groups', () => {
  it('parenthesizes a product-of-sums denominator', () => {
    const e = ce.function('Divide', [
      ce.parse('1'),
      ce.function('Multiply', [ce.parse('x+1'), ce.parse('x^2-1')]),
    ]);
    expect(e.toString()).toBe('1 / ((x + 1) * (x^2 - 1))');
  });

  it('round-trips through the parser to the same value', () => {
    const e = ce.function('Divide', [
      ce.parse('1'),
      ce.function('Multiply', [ce.parse('x+1'), ce.parse('x^2-1')]),
    ]);
    const at = (x: any) => x.subs({ x: ce.box(3) }).N().re;
    expect(at(ce.parse(e.toString()))).toBeCloseTo(at(e), 12);
  });

  it('does not add redundant parentheses to a single group', () => {
    expect(
      ce
        .function('Divide', [
          ce.parse('1'),
          ce.function('Multiply', [ce.parse('a'), ce.parse('b')]),
        ])
        .toString()
    ).toBe('1 / (a * b)');
  });
});

describe('FACTORIAL', () => {
  // The postfix `!` binds tighter than every infix operator: an operand that
  // is not a symbol or a non-negative integer is wrapped in parentheses.
  it('wraps an operand that would otherwise be misread', () => {
    expect(check(['Factorial', ['Rational', 5, 2]])).toBe('(5/2)!');
    expect(check(['Factorial', ['Rational', -1, 2]])).toBe('(-1/2)!');
    expect(check(['Factorial', ['Divide', 'x', 2]])).toBe('(1/2 * x)!'); // canonical: Multiply(1/2, x)
    expect(check(['Factorial', ['Add', 'n', 1]])).toBe('(n + 1)!');
    expect(check(['Factorial', -3])).toBe('(-3)!');
    expect(check(['Factorial', ['Factorial', 'n']])).toBe('(n!)!');
  });
  it('keeps a name, an unsigned decimal number or one call bare', () => {
    expect(check(['Factorial', 5])).toBe('5!');
    expect(check(['Factorial', 'n'])).toBe('n!');
    expect(check(['Factorial', 2.5])).toBe('2.5!');
    expect(check(['Factorial', ['Sin', 'x']])).toBe('sin(x)!');
  });
  it('wraps an exponent notation and a power', () => {
    expect(check(['Factorial', 1e30])).toBe('(1e+30)!');
    expect(check(['Factorial', ['Power', 'x', 2]])).toBe('(x^2)!');
  });
  it('distinguishes the factorial of a negation from a negated factorial', () => {
    expect(check(['Negate', ['Factorial', 'n']])).toBe('-n!');
    expect(check(['Factorial', ['Negate', 'n']])).toBe('(-n)!');
  });
  it('wraps a factorial used as the base of a power', () => {
    // `n!^2` would lex `!^` as one operator.
    expect(check(['Power', ['Factorial', 'n'], 2])).toBe('(n!)^2');
  });
});

describe('POWER BASE', () => {
  // `^` is right-associative: `a^b^c` reads as `a^(b^c)`. A base that is not
  // one unit is wrapped, so that the exponent applies to the whole base.
  it('wraps a base that is a power', () => {
    expect(check(['Power', ['Power', 't', 2], ['Rational', -3, 10]])).toBe(
      '(t^2)^(-3/10)'
    );
    expect(check(['Power', ['Power', 'x', 'y'], 'z'])).toBe('(x^y)^z');
    expect(
      ce
        .box(['Power', ['Power', 'ExponentialE', 'x'], 'y'], { form: 'raw' })
        .toString()
    ).toBe('(e^x)^y');
    expect(
      ce.box(['Square', ['Power', 'x', 3]], { form: 'raw' }).toString()
    ).toBe('(x^3)^2');
  });
  it('keeps a power in the exponent wrapped', () => {
    expect(check(['Power', 'x', ['Power', 'y', 'z']])).toBe('x^(y^z)');
  });
  it('wraps a number that is not an unsigned integer or decimal', () => {
    expect(check(['Power', ['Rational', 3, 4], 'x'])).toBe('(3/4)^x');
    expect(check(['Power', -2, 'x'])).toBe('(-2)^x');
    expect(check(['Power', ['Complex', 0, 2], 'x'])).toBe('(2i)^x');
    expect(check(['Power', 1e30, 'x'])).toBe('(1e+30)^x');
    expect(check(['Power', 1.5, 'x'])).toBe('1.5^x');
    expect(check(['Power', ['Sqrt', 2], 'x'])).toBe('sqrt(2)^x');
  });
  it('wraps the output of a function handler that is not one unit', () => {
    expect(check(['Power', ['Quantity', 5, 'm'], 2])).toBe('(5 m)^2');
    expect(check(['Power', ['Sum', 'n', ['Limits', 'n', 1, 10]], 2])).toBe(
      '(sum_(n=1)^(10)(n))^2'
    );
    expect(check(['Power', ['If', ['Greater', 'x', 0], 'x'], 2])).toBe(
      'If(0 < x, x)^2'
    );
    expect(ce.box(['Power', ['Not', 'p'], 2], { form: 'raw' }).toString()).toBe(
      '(!p)^2'
    );
  });
  it('writes a quantity whose magnitude ends with a divisor as a call', () => {
    expect(check(['Quantity', ['Rational', 1, 2], 'm'])).toBe(
      'quantity(1/2, m)'
    );
    expect(
      ce.box(['Quantity', ['Divide', 5, -2], 'm'], { form: 'raw' }).toString()
    ).toBe('quantity(5 / -2, m)');
    expect(check(['Quantity', 3, ['Divide', 'm', 's']])).toBe('3 m/s');
  });
  it('keeps a name, a call and a bracketed group bare', () => {
    expect(check(['Power', ['Negate', 'x'], 3])).toBe('(-x)^3');
    expect(check(['Power', ['Sqrt', 'x'], 'y'])).toBe('sqrt(x)^y');
    expect(check(['Power', ['Root', 'x', 3], 'y'])).toBe('root(3)(x)^y');
    expect(check(['Power', ['Abs', 'x'], 2])).toBe('|x|^2');
    expect(check(['Power', ['List', 1, 2], 2])).toBe('[1,2]^2');
  });
  it('keeps the parentheses of a base whose exponent is 1', () => {
    expect(
      ce
        .box(['Multiply', ['Power', ['Add', 'a', 'b'], 1], 'c'], {
          form: 'structural',
        })
        .toString()
    ).toBe('(a + b) * c');
  });
});

// CE-3645: a boolean has no quotes, so that it does not read as the string
// `"True"`.
describe('BOOLEANS', () => {
  test('a boolean in a tuple, a list or a set has no quotes', () => {
    expect(ce.box(['Tuple', 'False', 1]).toString()).toBe('(False, 1)');
    expect(ce.box(['List', 'False', 1]).toString()).toBe('[False,1]');
    expect(ce.box(['Tuple', 'True', 'x']).toString()).toBe('(True, x)');
    expect(ce.box(['Set', 'True', 1]).toString()).toBe('Set(1, True)');
  });

  test('a boolean alone has no quotes', () => {
    expect(ce.box('True').toString()).toBe('True');
    expect(ce.box('False').toString()).toBe('False');
  });

  test('a boolean field of an Epsil record has no quotes', () => {
    const engine = new ComputeEngine();
    executeEpsil(
      engine,
      'function f() { let r = {ok: false, x: 0.5}\n (r.ok, r.x) }'
    );
    expect(executeEpsil(engine, 'f()').value.toString()).toBe('(False, 0.5)');
    expect(executeEpsil(engine, '{ok: false, x: 0.5}').value.toString()).toBe(
      '{"ok" -> False, "x" -> 0.5}'
    );
  });

  test('a string and another long symbol keep their quotes', () => {
    expect(ce.box("'True'").toString()).toBe('"True"');
    expect(ce.box(['List', 'zz', 'Nothing']).toString()).toBe(
      '["zz","Nothing"]'
    );
  });
});

// CE-4527. An implicit product binds tighter than `/`, so `1/10i` reads as
// `1/(10i)` and `3/2sqrt(2)` as `3/(2sqrt(2))`.
describe('A number with a fraction reads back as the same value', () => {
  const ce = new ComputeEngine();

  test.each([
    // The witnesses of the issue
    ['i/10', 'i/10'],
    ['sqrt(-1/2)', 'sqrt(2)/2 * i'],
    ['sqrt(-3)/2', 'sqrt(3)/2 * i'],
    ['quantity(sqrt(27815)/10 * i, sqrt(K))', undefined],

    ['-3i/10', '-3i/10'],
    ['1/3 - 2i/5', '(1/3 - 2i/5)'],
    ['3/sqrt(2)', '3sqrt(2)/2'],
    ['-3/sqrt(2)', '-3sqrt(2)/2'],
    ['3/sqrt(2) * i', '3sqrt(2)/2 * i'],
    ['1 + sqrt(-2)', '1 + sqrt(2) * i'],
    ['2sqrt(-2)', '2sqrt(2) * i'],
    ['sqrt(2) * (1 - i/3)', '(sqrt(2) - sqrt(2)/3 * i)'],
    ['10^25 * i / 7', '1e+25i/7'],
    ['x * i / 2', 'i/2 * x'],
    ['x - i / 2', 'x - i/2'],
    ['x^(i / 2)', 'x^(i/2)'],
    ['(i / 2)^x', '(i/2)^x'],
    ['quantity(2i, m)', 'quantity(2i, m)'],
    ['quantity(1 + i/2, m)', undefined],
    ['quantity(1 + sqrt(-2), m)', undefined],
    ['quantity(i * pi, m)', 'quantity(i * pi, m)'],
  ])('%s', (source, expected) => {
    const value = executeEpsil(ce, source).value;
    const text = value.toString();
    if (expected !== undefined) expect(text).toBe(expected);
    const again = executeEpsil(ce, text);
    expect(again.diagnostics).toEqual([]);
    expect(again.value.json).toEqual(value.json);
  });

  test('it is in parentheses as an operand of a quotient', () => {
    const quotient = (n: Expression) =>
      ce
        .function('Divide', ['x', ce.box(n).evaluate()], { form: 'raw' })
        .toString();
    expect(quotient(['Rational', 1, 2])).toBe('x / (1/2)');
    expect(quotient(['Complex', 0, ['Rational', 3, 2]])).toBe('x / (3i/2)');
    expect(quotient(['Complex', 0, ['Sqrt', 2]])).toBe('x / (sqrt(2) * i)');
    expect(quotient(['Divide', 3, ['Sqrt', 2]])).toBe('x / (3sqrt(2)/2)');
    expect(quotient(['Complex', 0, 2])).toBe('x / 2i');
  });

  test('the imaginary unit `j`', () => {
    const ce = new ComputeEngine({ latexOptions: { imaginaryUnit: 'j' } });
    const text = (n: Expression) => ce.box(n).evaluate().toString();
    expect(text(['Complex', 0, 2])).toBe('2j');
    expect(text(['Complex', 0, ['Rational', 3, 10]])).toBe('3j/10');
    expect(text(['Complex', 1, ['Rational', -1, 2]])).toBe('(1 - j/2)');
    expect(text(['Divide', ['Sqrt', -3], 2])).toBe('sqrt(3)/2 * j');
  });
});

describe('SEQUENCES', () => {
  test('An empty Sequence prints by its name; a list splices it out', () => {
    expect(check(['Sequence'])).toBe('Sequence()');
    expect(check(['List', 1, ['Sequence'], 2])).toBe('[1,2]');
  });
});
