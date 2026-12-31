/**
 * e^(b ln a) is the principal power of a. Simplification may rewrite it
 * to a^b only where a^b is read as that same value: for a negative a, a
 * rational b with an odd denominator is read as the real root.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';
import { loadIdentities } from '../../../../src/identities';

const ce = new ComputeEngine();
const withRules = new ComputeEngine();
loadIdentities(withRules);

type Sub = Record<string, number | [string, number, number]>;

function value(e: Expression, sub: Sub): [number, number] {
  const r = (Object.keys(sub).length ? e.subs(sub).canonical : e).N();
  return [r.re, r.im];
}

function close(actual: [number, number], expected: [number, number]) {
  const scale = Math.max(1, Math.hypot(...expected));
  expect(Math.abs(actual[0] - expected[0]) / scale).toBeLessThan(1e-9);
  expect(Math.abs(actual[1] - expected[1]) / scale).toBeLessThan(1e-9);
}

/** simplify() then substitute equals substitute then N() */
function sameValue(engine: ComputeEngine, latex: string, sub: Sub = {}) {
  const input = engine.parse(latex);
  const expected = value(input, sub);
  expect(Number.isNaN(expected[0])).toBe(false);
  close(value(input.simplify(), sub), expected);
}

const xs: [string, number | [string, number, number]][] = [
  ['1', 1],
  ['2', 2],
  ['3', 3],
  ['-1', -1],
  ['0.5', 0.5],
  ['1/3', ['Rational', 1, 3]],
  ['2/3', ['Rational', 2, 3]],
];

describe('C1: negative literal base, variable exponent', () => {
  for (const latex of [
    'e^{x\\ln(-8)/3}',
    '\\exp(x\\ln(-8)/3)',
    '(e^{\\ln(-8)/3})^x',
    'e^{x\\ln(-8)}',
    'e^{\\ln(-8)x/2}',
    'e^{\\ln(-8)/x}',
    '2^{x\\log_2(-8)/3}',
    '10^{x\\log_{10}(-8)/3}',
  ])
    test.each(xs)(`${latex} at x = %s`, (_, x) => sameValue(ce, latex, { x }));
});

describe('C2: base that is not positive and not a literal', () => {
  for (const type of ['real<..0>', 'real<..<0>']) {
    const engine = new ComputeEngine();
    engine.declare('t', type);
    test.each(['1', '1/3'])(`e^{x ln t}, t: ${type}, x = %s`, (x) =>
      sameValue(engine, 'e^{x\\ln t}', {
        t: -8,
        x: x === '1' ? 1 : ['Rational', 1, 3],
      })
    );
    test.each([
      'e^{\\ln(t)/3}',
      'e^{\\ln(t)/3.0}',
      'e^{0.3333333333333333\\ln t}',
    ])(`%s, t: ${type}`, (latex) => sameValue(engine, latex, { t: -8 }));
  }

  test('e^{x ln(-r^2)/3}, r real', () => {
    const engine = new ComputeEngine();
    engine.declare('r', 'real');
    sameValue(engine, 'e^{x\\ln(-r^2)/3}', { r: 1, x: 1 });
  });
});

const literalExponents = [
  'e^{\\ln(-8)/3}',
  '\\exp(\\ln(-8)/3)',
  'e^{2\\ln(-8)/3}',
  'e^{-\\ln(-8)/3}',
  '2^{\\log_2(-8)/3}',
  'e^{\\ln(-8)/3.0}',
];

describe('C3: literal exponent', () => {
  test.each(literalExponents)('%s', (latex) => sameValue(ce, latex));
});

describe('C4: with the Fungrim identities loaded', () => {
  test.each(xs)('e^{x ln(-8)/3} at x = %s', (_, x) =>
    sameValue(withRules, 'e^{x\\ln(-8)/3}', { x })
  );
  test('e^{ln(-8)/3}', () => sameValue(withRules, 'e^{\\ln(-8)/3}'));
  test.each(['1', '1/3'])('e^{x ln t}, t: real<..<0>, x = %s', (x) => {
    const engine = new ComputeEngine();
    loadIdentities(engine);
    engine.declare('t', 'real<..<0>');
    sameValue(engine, 'e^{x\\ln t}', {
      t: -8,
      x: x === '1' ? 1 : ['Rational', 1, 3],
    });
  });
});

// Seeded (mulberry32), so that a failure reproduces
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('property: negative integer base, exponent p/q', () => {
  const next = random(3);
  const int = (lo: number, hi: number) =>
    lo + Math.floor(next() * (hi - lo + 1));
  const engine = new ComputeEngine();
  engine.declare('t', 'real<..<0>');

  const cases: [string, number, number | null][] = [];
  for (let i = 0; i < 60; i++) {
    const p = int(1, 7) * (next() < 0.5 ? -1 : 1);
    const q = int(1, 7);
    const a = -int(2, 30);
    const symbolic = next() < 0.5;
    const ln = symbolic ? '\\ln t' : `\\ln(${a})`;
    const form = int(0, 2);
    const exponent =
      form === 0
        ? `\\frac{${p}}{${q}}${ln}`
        : form === 1
          ? `${p / q}${ln}`
          : `\\frac{${p}x}{${q}}${ln}`;
    cases.push([`e^{${exponent}}`, a, form === 2 ? int(1, 4) : null]);
  }

  test.each(cases)('%s, base %d, x = %s', (latex, a, x) => {
    const sub: Sub = {};
    if (latex.includes('\\ln t')) sub.t = a;
    if (x !== null) sub.x = x;
    sameValue(engine, latex, sub);
  });
});

// Outputs recorded from the code before the fix
describe('C5: unchanged rewrites', () => {
  const engine = new ComputeEngine();
  engine.declare('n', 'integer');
  test.each([
    ['e^{x\\ln(8)/3}', '2^x'],
    ['e^{x\\ln y}', 'y^x'],
    ['e^{x\\ln(y)/3}', 'y^(1/3 * x)'],
    ['e^{\\ln(y)/3}', 'root(3)(y)'],
    ['e^{x\\ln i}', 'i^x'],
    ['e^{n\\ln(-8)}', '(-8)^n'],
    ['e^{\\ln(-8)}', '-8'],
    ['e^{\\ln(-8)/4}', 'root(4)(-8)'],
    ['e^{\\ln(-8)/2}', 'sqrt(-8)'],
    ['(-8)^{1/3}', '-2'],
    ['e^{\\ln(8)/3}', '2'],
    ['e^{2\\ln(8)/3}', '4'],
    ['e^{x\\ln 5}', '5^x'],
    ['e^{\\ln(5)x/2}', '5^(1/2 * x)'],
    ['e^{\\ln(8)/x}', 'e^((3ln(2)) / x)'],
    ['2^{x\\log_2(8)/3}', '2^x'],
    ['10^{x\\log_{10}(8)/3}', '2^x'],
    ['2^{\\log_2 y}', 'y'],
    ['e^{-\\ln(y)/3}', 'e^(-1/3 * ln(y))'],
    ['e^{x\\ln(\\pi)}', 'pi^x'],
    ['e^{\\pi\\ln 2}', '2^(pi)'],
  ])('%s -> %s', (latex, expected) =>
    expect(engine.parse(latex).simplify().toString()).toBe(expected)
  );
});
