import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

/**
 * #345: constants, sets and functions that were written with a command that
 * is not standard LaTeX (`\lcm`, `\Z`, `\degree`, or a `\mathrm{Log2}` that
 * no other tool reads as a logarithm). Each is now written with a standard
 * spelling, and every new spelling parses back to the same expression.
 */

const ce = new ComputeEngine();

const raw = (json: MathJsonExpression) => ce.box(json, { form: 'raw' }).latex;

const roundTrips = (json: MathJsonExpression, latex: string) =>
  ce.parse(latex).isSame(ce.box(json));

const cases: [string, MathJsonExpression, string][] = [
  ['LCM(a, b)', ['LCM', 'a', 'b'], '\\operatorname{lcm}(a, b)'],
  ['Log2(x)', ['Log2', 'x'], '\\log_{2}(x)'],
  ['Log10(x)', ['Log10', 'x'], '\\log_{10}(x)'],
  ['Degrees(30)', ['Degrees', 30], '30^{\\circ}'],
  ['Degrees(x^2)', ['Degrees', ['Power', 'x', 2]], '(x^2)^{\\circ}'],
  ['Degrees(x+1)', ['Degrees', ['Add', 'x', 1]], '(x+1)^{\\circ}'],
  ['Integers', 'Integers', '\\mathbb{Z}'],
  ['RationalNumbers', 'RationalNumbers', '\\mathbb{Q}'],
  ['RealNumbers', 'RealNumbers', '\\mathbb{R}'],
  ['ComplexNumbers', 'ComplexNumbers', '\\mathbb{C}'],
  ['NonNegativeIntegers', 'NonNegativeIntegers', '\\mathbb{N}'],
  ['PositiveIntegers', 'PositiveIntegers', '\\mathbb{N}^*'],
  ['NegativeIntegers', 'NegativeIntegers', '\\mathbb{Z}_{<0}'],
  ['NonPositiveIntegers', 'NonPositiveIntegers', '\\mathbb{Z}_{\\le0}'],
  ['PositiveNumbers', 'PositiveNumbers', '\\mathbb{R}_{>0}'],
  ['NegativeNumbers', 'NegativeNumbers', '\\mathbb{R}_{<0}'],
  ['NonNegativeNumbers', 'NonNegativeNumbers', '\\mathbb{R}_{\\geq0}'],
  ['NonPositiveNumbers', 'NonPositiveNumbers', '\\mathbb{R}_{\\le0}'],
];

describe('345 portable spellings', () => {
  for (const [name, json, latex] of cases) {
    test(`${name} writes ${latex} and reads it back`, () => {
      expect(raw(json)).toBe(latex);
      expect(roundTrips(json, latex)).toBe(true);
    });
  }
});

describe('345 the MathLive-only spellings still parse', () => {
  const legacy: [string, MathJsonExpression][] = [
    ['\\lcm(a, b)', ['LCM', 'a', 'b']],
    ['30\\degree', ['Degrees', 30]],
    ['\\Z', 'Integers'],
    ['\\Q', 'RationalNumbers'],
    ['\\R', 'RealNumbers'],
    ['\\C', 'ComplexNumbers'],
    ['\\N', 'NonNegativeIntegers'],
    ['\\N^*', 'PositiveIntegers'],
    ['\\Z_{<0}', 'NegativeIntegers'],
    ['\\R_{>0}', 'PositiveNumbers'],
  ];
  for (const [latex, json] of legacy)
    test(`${latex} parses`, () => {
      expect(roundTrips(json, latex)).toBe(true);
    });
});

describe('345 a wrong number of arguments is written as a function call', () => {
  test('Mod(a, n, 1)', () => {
    expect(raw(['Mod', 'a', 'n', 1])).toBe('\\operatorname{Mod}(a, n, 1)');
  });

  test('Mod(a)', () => {
    expect(raw(['Mod', 'a'])).toBe('\\operatorname{Mod}(a)');
  });

  test('Interval(List(0, 1)) has no trailing comma', () => {
    expect(raw(['Interval', ['List', 0, 1]])).toBe(
      '\\operatorname{Interval}(\\bigl\\lbrack0, 1\\bigr\\rbrack)'
    );
  });

  test('Interval(0, 1, 2)', () => {
    expect(raw(['Interval', 0, 1, 2])).toBe(
      '\\operatorname{Interval}(0, 1, 2)'
    );
  });

  test('Log2(x, y) and LCM() keep their arguments', () => {
    expect(raw(['Log2', 'x', 'y'])).toBe('\\operatorname{Log2}(x, y)');
    expect(raw(['LCM'])).toBe('\\operatorname{lcm}()');
  });
});

describe('345 the glyphs of i and e are serialization options', () => {
  test('defaults are \\imaginaryI and \\exponentialE', () => {
    expect(ce.box('ImaginaryUnit').toLatex()).toBe('\\imaginaryI');
    expect(ce.box('ExponentialE').toLatex()).toBe('\\exponentialE');
    expect(ce.box(['Complex', 1, 2]).toLatex()).toBe('1+2\\imaginaryI');
  });

  test('imaginaryUnit is honoured by the symbol and by complex numbers', () => {
    const opt = { imaginaryUnit: '\\mathrm{i}' };
    expect(ce.box('ImaginaryUnit').toLatex(opt)).toBe('\\mathrm{i}');
    expect(ce.box(['Complex', 1, 2]).toLatex(opt)).toBe('1+2\\mathrm{i}');
    expect(ce.box(['Complex', 1, -1]).toLatex(opt)).toBe('1-\\mathrm{i}');
    expect(
      ce
        .parse(ce.box(['Complex', 1, 2]).toLatex(opt))
        .isSame(ce.box(['Complex', 1, 2]))
    ).toBe(true);
  });

  test('\\imaginaryJ reads as the imaginary unit with every parse option', () => {
    const written = ce
      .box(['Complex', 3, 2])
      .toLatex({ imaginaryUnit: '\\imaginaryJ' });
    expect(written).toBe('3+2\\imaginaryJ');
    for (const opt of [{}, { imaginaryUnit: 'j' }]) {
      expect(ce.parse('\\imaginaryJ', opt).json).toEqual(['Complex', 0, 1]);
      expect(ce.parse(written, opt).json).toEqual(['Complex', 3, 2]);
    }
    expect(ce.parse('j', { imaginaryUnit: 'j' }).json).toEqual([
      'Complex',
      0,
      1,
    ]);
    // Without the option, `j` stays a symbol
    expect(ce.parse('j').json).toBe('j');
  });

  test('exponentialE is honoured', () => {
    const opt = { exponentialE: '\\mathrm{e}' };
    expect(ce.box('ExponentialE').toLatex(opt)).toBe('\\mathrm{e}');
    expect(ce.box(['Power', 'ExponentialE', 'x']).toLatex(opt)).toBe(
      '\\mathrm{e}^{x}'
    );
    expect(
      ce.box(['Power', 'ExponentialE', 'x']).toLatex({ exponentialE: 'e' })
    ).toBe('e^{x}');
    expect(ce.parse('\\mathrm{e}').isSame(ce.box('ExponentialE'))).toBe(true);
  });
});

test('CE-2772: the imaginary letter follows scope and can change on a live engine', () => {
  const option = { imaginaryUnit: 'j' };
  const configured = new ComputeEngine({ latexOptions: option });
  expect(configured.box('j').evaluate().json).toEqual(['Complex', 0, 1]);
  expect(configured.parse('j', { imaginaryUnit: 'i' }).evaluate().json).toBe('j');
  expect(configured.parse('j').evaluate().json).toEqual(['Complex', 0, 1]);
  const engine = new ComputeEngine();
  const raw = engine.parse('3+2j', { ...option, canonical: false });
  expect(raw.canonical.json).toEqual(['Complex', 3, 2]);
  expect(engine.parse('i', option).evaluate().json).toBe('i');
  expect(engine.parse('i+1', option).json).toEqual(['Add', 'i', 1]);
  expect(engine.parse('i').json).toEqual(['Complex', 0, 1]);
  engine.latexOptions = option;
  expect(engine.parse('j=3', { canonical: false }).json).toEqual(['Equal', 'j', 3]);
  expect(engine.libraryOf('j')).toBe('arithmetic');
  expect(engine.libraryOf('i')).toBeUndefined();
  const z = engine.parse('3+2j');
  expect(z.json).toEqual(['Complex', 3, 2]);
  expect(z.latex).toBe('3+2\\imaginaryJ');
  expect(z.toString()).toBe('(3 + 2j)');
  engine.declare('x', { type: 'list<number>', value: ['List', 10, 20, 30] });
  expect(engine.parse('\\sum_{j=1}^{3} x_j').evaluate().json).toBe(60);
  engine.pushScope();
  engine.declare('j', 'real');
  expect(engine.parse('j+1').json).toEqual(['Add', 'j', 1]);
  expect(engine.parse(z.latex).json).toEqual(z.json);
  engine.popScope();
  expect(engine.parse('j').json).toEqual(['Complex', 0, 1]);
  engine.latexOptions = {};
  expect(engine.parse('j').json).toBe('j');
  expect(engine.parse('i').json).toEqual(['Complex', 0, 1]);
});
