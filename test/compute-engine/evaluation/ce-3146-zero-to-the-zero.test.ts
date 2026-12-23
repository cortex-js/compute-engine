/**
 * CE-3146: `0^0` is 1.
 *
 * A finite base to the power 0 is 1, the base 0 included, on every route:
 * the canonical form, `evaluate()`, `.N()`, a list, `Mod`, and every compile
 * target. `Limit` does not use the value: in a limit, `0^0` is an
 * indeterminate form (`docs/ERROR-MODEL.md`, "Zero to the power zero").
 * The interval kernels are in
 * `test/compute-engine/compilation/interval-js/interval-zero-to-the-zero.test.ts`.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { bpow } from '../../../src/compute-engine/compilation/bigint-runtime';
import { SYS_HELPERS } from '../../../src/compute-engine/compilation/javascript-runtime';

const ce = new ComputeEngine();

describe('CE-3146: 0^0 IS 1', () => {
  test('a power series written from the term of degree 0 has its value at 0', () => {
    const series = ce.parse('\\sum_{k=0}^{3} \\frac{x^k}{k!}');
    expect(series.subs({ x: 0 }).evaluate().json).toBe(1);
    expect(series.subs({ x: 0 }).N().re).toBe(1);
    // The infinite series
    expect(ce.parse('\\sum_{k=0}^{\\infty} 0^k').evaluate().json).toBe(1);
    expect(ce.parse('\\sum_{k=0}^{\\infty} \\binom{3}{k} 0^k').N().re).toBe(1);
    // The product `0^0·0^1·0^2·0^3`
    expect(ce.parse('\\prod_{k=0}^{3} 0^k').evaluate().json).toBe(0);
  });

  test('the binomial theorem with a = 0', () => {
    const binomial = ce.parse('\\sum_{k=0}^{3} \\binom{3}{k} a^k b^{3-k}');
    expect(binomial.subs({ a: 0, b: 2 }).evaluate().json).toBe(8);
    expect(binomial.subs({ a: 2, b: 0 }).evaluate().json).toBe(8);
  });

  test('the derivative of x^y at x = 0, y = 1 is 1 on every target', () => {
    const d = ce.parse('\\frac{d}{dx} x^y').evaluate();
    expect(d.subs({ x: 0, y: 1 }).evaluate().json).toBe(1);
    const js = compile(d, { to: 'javascript' });
    expect(js.run!({ x: 0, y: 1 })).toBe(1);
    const iv = compile(d, { to: 'interval-js' });
    expect(
      iv.run!({ x: { lo: 0, hi: 0 }, y: { lo: 1, hi: 1 } } as never)
    ).toEqual({ kind: 'interval', value: { lo: 1, hi: 1 } });
    // GLSL: the helper gives 1 for every exponent 0 and NaN only for an
    // infinite or NaN base (the values in WebGL2 are in
    // `test/compute-engine/compilation/gpu/ir-glsl-pow.test.ts`)
    const glsl = compile(d, { to: 'glsl', profile: 'ir' } as never);
    expect(glsl.preamble).toContain('r = mix(r, 1.0, b == 0.0);');
    expect(glsl.preamble).toContain('(b == 0.0 && isinf(a))');
  });

  test('the compiled runtimes', () => {
    for (const [base, exp] of [
      [0, 0],
      [-0, 0],
      [0, -0],
    ]) {
      const f = compile(ce.box(['Power', 'x', 'y']), { to: 'javascript' });
      expect(f.run!({ x: base, y: exp })).toBe(1);
    }
    // A non-finite base to the power 0 stays NaN
    const f = compile(ce.box(['Power', 'x', 'y']), { to: 'javascript' });
    expect(f.run!({ x: Infinity, y: 0 })).toBeNaN();
    expect(f.run!({ x: NaN, y: 0 })).toBeNaN();
    // The complex kernel: `0^0` is 1, a base with an infinite or NaN part to
    // the power 0 is NaN
    expect(SYS_HELPERS.cpow({ re: 0, im: 0 }, { re: 0, im: 0 })).toEqual({
      re: 1,
      im: 0,
    });
    for (const z of [
      { re: Infinity, im: 0 },
      { re: 0, im: -Infinity },
      { re: NaN, im: NaN },
    ]) {
      const r = SYS_HELPERS.cpow(z, 0);
      expect(r.re).toBeNaN();
      expect(r.im).toBeNaN();
    }
    expect(bpow(0n, 0n)).toBe(1n);
    expect(bpow(5n, 0n)).toBe(1n);
  });

  test('a list and Mod', () => {
    expect(
      ce.box(['Power', ['List', 0, 1, 2], 0]).evaluate().json
    ).toEqual(['List', 1, 1, 1]);
    expect(ce.box(['Mod', ['Power', 0, 0], 3]).evaluate().json).toBe(1);
  });

  test('the forms that stay NaN or ~oo', () => {
    for (const json of [
      ['Power', 'PositiveInfinity', 0],
      ['Power', 'NegativeInfinity', 0],
      ['Power', 'ComplexInfinity', 0],
      ['Power', 'NaN', 0],
      ['Power', 1, 'PositiveInfinity'],
      ['Root', 0, 'PositiveInfinity'],
    ]) {
      expect(ce.box(json as never).evaluate().isNaN).toBe(true);
      expect(ce.box(json as never).N().isNaN).toBe(true);
    }
    expect(ce.box(['Power', 0, -1]).evaluate().json).toBe('ComplexInfinity');
  });

  test('the power 0 of `Root(0, ±∞)`, which is NaN, is NaN', () => {
    for (const n of ['PositiveInfinity', 'NegativeInfinity'])
      expect(ce.box(['Power', ['Root', 0, n], 0]).evaluate().isNaN).toBe(true);
    expect(ce.box(['Power', ['Root', 0, 3], 0]).evaluate().json).toBe(1);
  });

  test('a finite complex base too large for a double, to the power 0, is 1', () => {
    const ce = new ComputeEngine();
    ce.assign('z', ce.parse('10^{400}(1+i)').N());
    ce.assign('w', ce.parse('10^{400}+i').N());
    ce.assign('k', 0);
    for (const base of ['z', 'w']) {
      expect(ce.box(['Power', base, 'k']).N().re).toBe(1);
      expect(ce.box(['Power', base, 'k']).evaluate().re).toBe(1);
    }
  });

  test('a symbol whose value is infinite, to the power 0, is NaN', () => {
    const ce = new ComputeEngine();
    ce.assign('m', ce.ComplexInfinity);
    ce.assign('p', ce.PositiveInfinity);
    ce.declare('n', 'integer');
    ce.assign('n', -1);
    for (const json of [
      ['Power', 'm', 0],
      ['Power', ['Negate', 'm'], 0],
      ['Power', ['Negate', 'p'], 0],
      ['Power', ['Multiply', 2, 'p'], 0],
      // `0^{-1}` is `~oo`
      ['Power', ['Power', 0, 'n'], 0],
      ['Power', ['Multiply', 2, ['Power', 0, 'n']], 0],
    ]) {
      expect(ce.box(json as never).evaluate().isNaN).toBe(true);
      expect(ce.box(json as never).N().isNaN).toBe(true);
    }
  });
});

describe('CE-3146: LIMIT DOES NOT USE 0^0 = 1', () => {
  test.each([
    ['\\lim_{x\\to0^+} x^x', 1],
    ['\\lim_{x\\to0^+} (\\sin x)^x', 1],
    ['\\lim_{x\\to0^+} 0^x', 0],
    ['\\lim_{x\\to0} 0^{x^2}', 0],
    ['\\lim_{x\\to0} x^0', 1],
    ['\\lim_{x\\to 0} \\sum_{k=0}^{3} x^k', 1],
  ])('%s is %d', (latex, expected) => {
    expect(ce.parse(latex).N().re).toBe(expected);
  });

  test('the exact limits', () => {
    expect(ce.parse('\\lim_{x\\to0^+} (e^{-1/x})^x').evaluate().json).toEqual([
      'Divide',
      1,
      'ExponentialE',
    ]);
    expect(ce.parse('\\lim_{x\\to0} x^0').evaluate().json).toBe(1);
    // The value `0^0 = 1` by substitution is not the limit of `0^x` at 0:
    // the limit is 0 where the exponent is positive near the point, and it
    // stays unevaluated where the exponent is negative on one side
    expect(ce.parse('\\lim_{x\\to0^+} 0^x').evaluate().json).toBe(0);
    expect(ce.parse('\\lim_{x\\to0} 0^{x^2}').evaluate().json).toBe(0);
    expect(ce.parse('\\lim_{x\\to0} 0^x').evaluate().operator).toBe('Limit');
  });
});
