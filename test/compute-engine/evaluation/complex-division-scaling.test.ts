import assert from 'node:assert/strict';
import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards';
import { expectComplex, HUGE, TINY, INV_HUGE, INV_TINY } from '../fixtures/complex-division';

const ce = new ComputeEngine();

/** The value of an evaluated number expression, as `{re, im}`. */
function reIm(x: Expression): { re: number; im: number } {
  return { re: x.re, im: x.im };
}

describe('SCALED COMPLEX DIVISION: box route', () => {
  for (const precision of ['auto', 'machine'] as const) {
    describe(`precision ${precision}`, () => {
      const engine = new ComputeEngine();
      engine.precision = precision;

      test('1 / (1e308 + 1e308i) does not overflow', () => {
        const x = engine.box(['Divide', 1, ['Complex', HUGE, HUGE]]);
        expectComplex(reIm(x.N()), INV_HUGE);
        expectComplex(reIm(x.evaluate()), INV_HUGE);
      });

      test('1 / (1e-200 + 1e-200i) does not underflow', () => {
        const x = engine.box(['Divide', 1, ['Complex', TINY, TINY]]);
        expectComplex(reIm(x.N()), INV_TINY);
        expectComplex(reIm(x.evaluate()), INV_TINY);
      });

      test('(1e308 + 1e308i) / (1 + i) is 1e308', () => {
        const x = engine.box([
          'Divide',
          ['Complex', HUGE, HUGE],
          ['Complex', 1, 1],
        ]);
        expectComplex(reIm(x.N()), { re: HUGE, im: 0 });
      });

      test('(1e-200 + 1e-200i)^-1 does not underflow', () => {
        const x = engine.box(['Power', ['Complex', TINY, TINY], -1]);
        expectComplex(reIm(x.N()), INV_TINY);
        expectComplex(reIm(x.evaluate()), INV_TINY);
      });

      test('(3 + 4i) / (1 + 2i) is 2.2 − 0.4i', () => {
        // (3 + 4i)(1 − 2i)/5 = (11 − 2i)/5
        const x = engine.box(['Divide', ['Complex', 3, 4], ['Complex', 1, 2]]);
        expectComplex(reIm(x.N()), { re: 11 / 5, im: -2 / 5 });
      });
    });
  }
});

describe('SCALED COMPLEX DIVISION: parse route', () => {
  test('\\frac{1}{10^{308}+10^{308}i}', () => {
    const x = ce.parse('\\frac{1}{10^{308}+10^{308}i}');
    expectComplex(reIm(x.N()), INV_HUGE);
  });

  test('(10^{-200}+10^{-200}i)^{-1}', () => {
    const x = ce.parse('(10^{-200}+10^{-200}i)^{-1}');
    expectComplex(reIm(x.N()), INV_TINY);
    expectComplex(reIm(x.evaluate()), INV_TINY);
  });
});

describe('SCALED COMPLEX DIVISION: Inverse', () => {
  test('Inverse of [[1e308 + 1e308i]]', () => {
    const m = ce.box(['Inverse', ['List', ['List', ['Complex', HUGE, HUGE]]]]);
    const r = m.N();
    assert(isFunction(r, 'List'));
    const row = r.ops[0];
    assert(isFunction(row, 'List'));
    expectComplex(reIm(row.ops[0]), INV_HUGE);
  });

  test('Inverse of [[1 + i, 1e308 + 1e308i], [0, 1]]', () => {
    const m = ce.box([
      'Inverse',
      [
        'List',
        ['List', ['Complex', 1, 1], ['Complex', HUGE, HUGE]],
        ['List', 0, 1],
      ],
    ]);
    const r = m.N();
    assert(isFunction(r, 'List'));
    const [first, second] = r.ops;
    assert(isFunction(first, 'List') && isFunction(second, 'List'));
    // [[1/a, −b/a], [0, 1]] with a = 1 + i, b = 1e308(1 + i): −b/a = −1e308
    expectComplex(reIm(first.ops[0]), { re: 0.5, im: -0.5 });
    expectComplex(reIm(first.ops[1]), { re: -HUGE, im: 0 });
    expectComplex(reIm(second.ops[0]), { re: 0, im: 0 });
    expectComplex(reIm(second.ops[1]), { re: 1, im: 0 });
  });
});

describe('SCALED COMPLEX DIVISION: zero, infinite and NaN operands keep their values', () => {
  // The fourth entry, when present, is the answer of evaluate() where it differs
  // from N(): the exact indeterminate form `0/0` is `NaN`.
  const cases: [string, any, string, string?][] = [
    ['(1 + i) / 0', ['Divide', ['Complex', 1, 1], 0], '~oo'],
    ['0 / 0', ['Divide', 0, 0], 'NaN', 'NaN'],
    ['(1 + i) / NaN', ['Divide', ['Complex', 1, 1], 'NaN'], 'NaN'],
    ['NaN / (1 + i)', ['Divide', 'NaN', ['Complex', 1, 1]], 'NaN'],
    ['(1 + i) / +oo', ['Divide', ['Complex', 1, 1], 'PositiveInfinity'], '0'],
    ['+oo / (1 + i)', ['Divide', 'PositiveInfinity', ['Complex', 1, 1]], '~oo'],
    ['~oo / (1 + i)', ['Divide', 'ComplexInfinity', ['Complex', 1, 1]], '~oo'],
    ['(1 + i) / ~oo', ['Divide', ['Complex', 1, 1], 'ComplexInfinity'], '0'],
  ];
  for (const [label, json, expected, exact] of cases) {
    test(label, () => {
      expect(ce.box(json).N().toString()).toBe(expected);
      expect(ce.box(json).evaluate().toString()).toBe(exact ?? expected);
    });
  }
});

describe('COMPLEX ROOTS OF A LARGE VALUE', () => {
  test('ComplexRoots(1e200 + 1e200i, 2) does not overflow the modulus', () => {
    // |z| = √2·1e200 and arg z = π/4, so the principal root is
    // 2^(1/4)·1e100·(cos(π/8) + i·sin(π/8)). The squared modulus 2e400 is
    // not a double.
    const r = ce.box(['ComplexRoots', ['Complex', 1e200, 1e200], 2]).N();
    const m = 2 ** 0.25 * 1e100;
    assert(isFunction(r, 'List'));
    expectComplex(reIm(r.ops[0]), {
      re: m * Math.cos(Math.PI / 8),
      im: m * Math.sin(Math.PI / 8),
    });
  });
});
