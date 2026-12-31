import { ComputeEngine } from '../../../../src/compute-engine';
import { loadIdentities, FUNGRIM_CORE } from '../../../../src/identities';

// e^(b ln a) and c^(b log_c a) are principal-branch powers. For a negative a
// and a rational b with an odd denominator, rewriting them to a^b changes the
// value, since the engine reads a^b as the real root.

const ce = new ComputeEngine();
const fungrim = new ComputeEngine();
loadIdentities(fungrim, FUNGRIM_CORE);

function value(x: ReturnType<ComputeEngine['parse']>): [number, number] {
  const v = x.N();
  return [v.re, v.im];
}

function expectSameValue(
  before: ReturnType<ComputeEngine['parse']>,
  after: ReturnType<ComputeEngine['parse']>,
  label: string
) {
  const [re, im] = value(before);
  const [re2, im2] = value(after);
  expect([label, Number.isFinite(re), Number.isFinite(im)]).toEqual([
    label,
    true,
    true,
  ]);
  const tolerance = 1e-9 * Math.max(1, Math.hypot(re, im));
  const error = Math.hypot(re - re2, im - im2);
  expect([label, after.toString(), error <= tolerance]).toEqual([
    label,
    after.toString(),
    true,
  ]);
}

function check(engine: ComputeEngine, latex: string) {
  const input = engine.parse(latex);
  expectSameValue(input, input.simplify(), latex);
}

const WITNESSES = [
  String.raw`e^{\ln(-8)/3}`,
  String.raw`\exp(\ln(-8)/3)`,
  String.raw`e^{\frac13\ln(-8)}`,
  String.raw`e^{\frac23\ln(-8)}`,
  String.raw`e^{-\ln(-8)/3}`,
  String.raw`e^{\ln(-32)/5}`,
  String.raw`2^{\log_2(-8)/3}`,
  String.raw`2^{\frac23\log_2(-8)}`,
  String.raw`10^{\log(-8)/3}`,
  String.raw`e^{\ln(1-\pi)/3}`,
];

describe('a negative base keeps its value under simplify()', () => {
  test.each(WITNESSES)('%s', (latex) => check(ce, latex));

  test.each(WITNESSES.slice(0, 4))('with identities loaded: %s', (latex) =>
    check(fungrim, latex)
  );

  test.each([
    String.raw`\ln(e^{\ln(-8)/3})`,
    String.raw`\ln(e^{\frac23\ln(-8)})`,
  ])('%s', (latex) => check(ce, latex));

  test.each([
    String.raw`e^{\ln(t)/3}`,
    String.raw`e^{\frac23\ln(t)}`,
    String.raw`2^{\log_2(t)/3}`,
    String.raw`2^{\frac23\log_2(t)}`,
  ])('symbol assumed negative: %s', (latex) => {
    const engine = new ComputeEngine();
    engine.assume(engine.parse('t < 0'));
    const input = engine.parse(latex);
    const at = { t: -8 };
    expectSameValue(input.subs(at), input.simplify().subs(at), latex);
  });

  test('random negative bases and odd-denominator exponents', () => {
    // Seeded, so that a failure reproduces
    let seed = 1234;
    const int = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    for (let i = 0; i < 60; i++) {
      const q = [3, 5, 7][int(3)];
      let p = 1 + int(9);
      if (p % q === 0) p += 1;
      const sign = int(2) ? '-' : '';
      const a = int(2)
        ? `-${2 + int(40)}`
        : String.raw`-\frac{${1 + int(9)}}{${2 + int(9)}}`;
      const e = String.raw`${sign}\frac{${p}}{${q}}`;
      const c = [2, 3, 10][int(3)];
      const latex = [
        String.raw`e^{${e}\ln(${a})}`,
        String.raw`${c}^{${e}\log_{${c}}(${a})}`,
      ][int(2)];
      check(ce, latex);
    }
  });
});

// The strings that simplify() gave before the change. Positive bases, bases of
// unknown sign, integer exponents and even denominators must not change.
const UNCHANGED: [string, string][] = [
  [String.raw`e^{\ln(8)\times \frac13}`, '2'],
  [String.raw`2^{\log_2(8)\times \frac13}`, '2'],
  [String.raw`10^{\log(8)\times \frac13}`, '2'],
  [String.raw`e^{\ln(8)\times \frac23}`, '4'],
  [String.raw`2^{\log_2(8)\times \frac23}`, '4'],
  [String.raw`10^{\log(8)\times \frac23}`, '4'],
  [String.raw`e^{\ln(8)\times -\frac13}`, 'e^(-ln(2))'],
  [String.raw`2^{\log_2(8)\times -\frac13}`, '1/2'],
  [String.raw`10^{\log(8)\times -\frac13}`, '10^(-log(2, 10))'],
  [String.raw`e^{\ln(8)\times \frac12}`, '2sqrt(2)'],
  [String.raw`2^{\log_2(8)\times \frac12}`, '2sqrt(2)'],
  [String.raw`10^{\log(8)\times \frac12}`, '2sqrt(2)'],
  [String.raw`e^{\ln(8)\times 2}`, '64'],
  [String.raw`2^{\log_2(8)\times 2}`, '64'],
  [String.raw`10^{\log(8)\times 2}`, '64'],
  [String.raw`e^{\ln(8)\times n}`, '2^(3n)'],
  [String.raw`2^{\log_2(8)\times n}`, '2^(3n)'],
  [String.raw`10^{\log(8)\times n}`, '2^(3n)'],
  [String.raw`e^{\ln(\frac12)\times \frac13}`, 'e^(-1/3 * ln(2))'],
  [String.raw`2^{\log_2(\frac12)\times \frac13}`, '2^(-1/3)'],
  [String.raw`10^{\log(\frac12)\times \frac13}`, 'root(3)(1/2)'],
  [String.raw`e^{\ln(\frac12)\times \frac23}`, '2^(-2/3)'],
  [String.raw`2^{\log_2(\frac12)\times \frac23}`, '2^(-2/3)'],
  [String.raw`10^{\log(\frac12)\times \frac23}`, '(1/2)^(2/3)'],
  [String.raw`e^{\ln(\frac12)\times -\frac13}`, 'root(3)(2)'],
  [String.raw`2^{\log_2(\frac12)\times -\frac13}`, '2^(1/3)'],
  [String.raw`10^{\log(\frac12)\times -\frac13}`, '1 / root(3)(1/2)'],
  [String.raw`e^{\ln(\frac12)\times \frac12}`, 'sqrt(2)/2'],
  [String.raw`2^{\log_2(\frac12)\times \frac12}`, 'sqrt(2)/2'],
  [String.raw`10^{\log(\frac12)\times \frac12}`, 'sqrt(2)/2'],
  [String.raw`e^{\ln(\frac12)\times 2}`, '1/4'],
  [String.raw`2^{\log_2(\frac12)\times 2}`, '1/4'],
  [String.raw`10^{\log(\frac12)\times 2}`, '1/4'],
  [String.raw`e^{\ln(\frac12)\times n}`, 'e^(-(n * ln(2)))'],
  [String.raw`2^{\log_2(\frac12)\times n}`, '2^(-n)'],
  [String.raw`10^{\log(\frac12)\times n}`, '(1/2)^n'],
  [String.raw`e^{\ln(\pi)\times \frac13}`, 'root(3)(pi)'],
  [String.raw`2^{\log_2(\pi)\times \frac13}`, 'root(3)(pi)'],
  [String.raw`10^{\log(\pi)\times \frac13}`, '10^(1/3 * log(pi))'],
  [String.raw`e^{\ln(\pi)\times \frac23}`, 'pi^(2/3)'],
  [String.raw`2^{\log_2(\pi)\times \frac23}`, 'pi^(2/3)'],
  [String.raw`10^{\log(\pi)\times \frac23}`, '10^(2/3 * log(pi))'],
  [String.raw`e^{\ln(\pi)\times -\frac13}`, 'e^(-1/3 * ln(pi))'],
  [String.raw`2^{\log_2(\pi)\times -\frac13}`, '2^(-1/3 * log(pi, 2))'],
  [String.raw`10^{\log(\pi)\times -\frac13}`, '10^(-1/3 * log(pi))'],
  [String.raw`e^{\ln(\pi)\times \frac12}`, 'sqrt(pi)'],
  [String.raw`2^{\log_2(\pi)\times \frac12}`, 'sqrt(pi)'],
  [String.raw`10^{\log(\pi)\times \frac12}`, '10^(1/2 * log(pi))'],
  [String.raw`e^{\ln(\pi)\times 2}`, 'pi^2'],
  [String.raw`2^{\log_2(\pi)\times 2}`, 'pi^2'],
  [String.raw`10^{\log(\pi)\times 2}`, '10^(2log(pi))'],
  [String.raw`e^{\ln(\pi)\times n}`, 'pi^n'],
  [String.raw`2^{\log_2(\pi)\times n}`, 'pi^n'],
  [String.raw`10^{\log(\pi)\times n}`, '10^(n * log(pi))'],
  [String.raw`e^{\ln(x)\times \frac13}`, 'root(3)(x)'],
  [String.raw`2^{\log_2(x)\times \frac13}`, 'root(3)(x)'],
  [String.raw`10^{\log(x)\times \frac13}`, '10^(1/3 * log(x))'],
  [String.raw`e^{\ln(x)\times \frac23}`, 'x^(2/3)'],
  [String.raw`2^{\log_2(x)\times \frac23}`, 'x^(2/3)'],
  [String.raw`10^{\log(x)\times \frac23}`, '10^(2/3 * log(x))'],
  [String.raw`e^{\ln(x)\times -\frac13}`, 'e^(-1/3 * ln(x))'],
  [String.raw`2^{\log_2(x)\times -\frac13}`, '2^(-1/3 * log(x, 2))'],
  [String.raw`10^{\log(x)\times -\frac13}`, '10^(-1/3 * log(x))'],
  [String.raw`e^{\ln(x)\times \frac12}`, 'sqrt(x)'],
  [String.raw`2^{\log_2(x)\times \frac12}`, 'sqrt(x)'],
  [String.raw`10^{\log(x)\times \frac12}`, '10^(1/2 * log(x))'],
  [String.raw`e^{\ln(x)\times 2}`, 'x^2'],
  [String.raw`2^{\log_2(x)\times 2}`, 'x^2'],
  [String.raw`10^{\log(x)\times 2}`, '10^(2log(x))'],
  [String.raw`e^{\ln(x)\times n}`, 'x^n'],
  [String.raw`2^{\log_2(x)\times n}`, 'x^n'],
  [String.raw`10^{\log(x)\times n}`, '10^(n * log(x))'],
  [String.raw`e^{\ln(-3)\times 2}`, '9'],
  [String.raw`2^{\log_2(-3)\times 2}`, '9'],
  [String.raw`10^{\log(-3)\times 2}`, '9'],
  [String.raw`e^{\ln(-3)\times -3}`, '-1/27'],
  [String.raw`2^{\log_2(-3)\times -3}`, '-1/27'],
  [String.raw`10^{\log(-3)\times -3}`, '-1/27'],
  [String.raw`e^{\ln(-3)\times \frac12}`, 'sqrt(-3)'],
  [String.raw`2^{\log_2(-3)\times \frac12}`, 'sqrt(-3)'],
  [String.raw`10^{\log(-3)\times \frac12}`, 'sqrt(-3)'],
  [String.raw`e^{\ln(-3)\times \frac14}`, 'root(4)(-3)'],
  [String.raw`2^{\log_2(-3)\times \frac14}`, 'root(4)(-3)'],
  [String.raw`10^{\log(-3)\times \frac14}`, 'root(4)(-3)'],
  [String.raw`e^{\ln(-3)\times \frac34}`, '(-3)^(3/4)'],
  [String.raw`2^{\log_2(-3)\times \frac34}`, '(-3)^(3/4)'],
  [String.raw`10^{\log(-3)\times \frac34}`, '(-3)^(3/4)'],
  [String.raw`e^{\ln(-4)\times 2}`, '16'],
  [String.raw`2^{\log_2(-4)\times 2}`, '16'],
  [String.raw`10^{\log(-4)\times 2}`, '16'],
  [String.raw`e^{\ln(-4)\times -3}`, '-1/64'],
  [String.raw`2^{\log_2(-4)\times -3}`, '-1/64'],
  [String.raw`10^{\log(-4)\times -3}`, '-1/64'],
  [String.raw`e^{\ln(-4)\times \frac12}`, '2i'],
  [String.raw`2^{\log_2(-4)\times \frac12}`, '2i'],
  [String.raw`10^{\log(-4)\times \frac12}`, '2i'],
  [String.raw`e^{\ln(-4)\times \frac14}`, '(1 + i)'],
  [String.raw`2^{\log_2(-4)\times \frac14}`, '(1 + i)'],
  [String.raw`10^{\log(-4)\times \frac14}`, '(1 + i)'],
  [String.raw`e^{\ln(-4)\times \frac34}`, '(-4)^(3/4)'],
  [String.raw`2^{\log_2(-4)\times \frac34}`, '(-4)^(3/4)'],
  [String.raw`10^{\log(-4)\times \frac34}`, '(-4)^(3/4)'],
  [String.raw`e^{\ln(-8)\times 2}`, '64'],
  [String.raw`2^{\log_2(-8)\times 2}`, '64'],
  [String.raw`10^{\log(-8)\times 2}`, '64'],
  [String.raw`e^{\ln(-8)\times -3}`, '-1/512'],
  [String.raw`2^{\log_2(-8)\times -3}`, '-1/512'],
  [String.raw`10^{\log(-8)\times -3}`, '-1/512'],
  [String.raw`e^{\ln(-8)\times \frac12}`, 'sqrt(-8)'],
  [String.raw`2^{\log_2(-8)\times \frac12}`, 'sqrt(-8)'],
  [String.raw`10^{\log(-8)\times \frac12}`, 'sqrt(-8)'],
  [String.raw`e^{\ln(-8)\times \frac14}`, 'root(4)(-8)'],
  [String.raw`2^{\log_2(-8)\times \frac14}`, 'root(4)(-8)'],
  [String.raw`10^{\log(-8)\times \frac14}`, 'root(4)(-8)'],
  [String.raw`e^{\ln(-8)\times \frac34}`, '(-8)^(3/4)'],
  [String.raw`2^{\log_2(-8)\times \frac34}`, '(-8)^(3/4)'],
  [String.raw`10^{\log(-8)\times \frac34}`, '(-8)^(3/4)'],
  [String.raw`e^{\ln(8)/3}`, '2'],
  [String.raw`e^{2\ln(-3)}`, '9'],
  [String.raw`e^{\ln(-4)/2}`, '2i'],
  [String.raw`e^{\ln(-8)/4}`, 'root(4)(-8)'],
  [String.raw`e^{\ln(x)/3}`, 'root(3)(x)'],
  [String.raw`2^{\log_2(x)/3}`, 'root(3)(x)'],
  [String.raw`(-8)^{\frac13}`, '-2'],
  [String.raw`\exp(\ln(8)/3)`, '2'],
];

describe('other powers of a logarithm simplify as before', () => {
  test.each(UNCHANGED)('%s', (latex, expected) => {
    expect(ce.parse(latex).simplify().toString()).toBe(expected);
  });

  test.each([
    [String.raw`e^{\ln(8)/3}`, '2'],
    [String.raw`2^{\log_2(x)/3}`, 'root(3)(x)'],
    [String.raw`e^{\ln(x)/3}`, 'root(3)(x)'],
    [String.raw`e^{2\ln(-3)}`, '9'],
    [String.raw`e^{\ln(-4)/2}`, '2i'],
  ])('with identities loaded: %s', (latex, expected) => {
    expect(fungrim.parse(latex).simplify().toString()).toBe(expected);
  });
});
