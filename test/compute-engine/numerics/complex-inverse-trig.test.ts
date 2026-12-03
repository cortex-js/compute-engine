import { Complex } from 'complex.js';
import {
  complexAcos,
  complexAcosh,
  complexAcot,
  complexAcoth,
  complexAcsc,
  complexAcsch,
  complexAsec,
  complexAsech,
  complexAsin,
  complexAsinh,
  complexAtan,
  complexAtanh,
} from '../../../src/compute-engine/numerics/numeric-complex';
import { expectComplexClose, imaginaryAxisCuts } from '../fixtures/inverse-trig';

const kernels = {
  Arcsin: complexAsin,
  Arccos: complexAcos,
  Arctan: complexAtan,
  Arccot: complexAcot,
  Arcsec: complexAsec,
  Arccsc: complexAcsc,
  Arsinh: complexAsinh,
  Arcosh: complexAcosh,
  Artanh: complexAtanh,
  Arcoth: complexAcoth,
  Arsech: complexAsech,
  Arcsch: complexAcsch,
};

function value(head: keyof typeof kernels, re: number, im: number): Complex {
  return kernels[head](new Complex(re, im));
}

describe('double inverse trig at extreme magnitudes', () => {
  // [operator, re, im, expected re, expected im]
  const CASES: [keyof typeof kernels, number, number, number, number][] = [
    // Cancellation in the logarithm for a large negative argument
    ['Arcsin', -1e6, 0, -1.5707963267948966, 14.508657738523969],
    ['Arcsin', 1e6, 0, 1.5707963267948966, -14.508657738523969],
    ['Arcsin', -10, 0, -1.5707963267948966, 2.9932228461263809],
    ['Arccos', -1e15, 0, 3.1415926535897932, -35.231923575470631],
    ['Arcosh', -1e6, 0, 14.508657738523969, 3.1415926535897932],
    ['Arcosh', -1e15, 0, 35.231923575470631, 3.1415926535897932],
    // Overflow of z²
    ['Arcsin', 1e300, 0, 1.5707963267948966, -691.46867507877365],
    ['Arcsin', -1e300, 0, -1.5707963267948966, 691.46867507877365],
    ['Arccos', 1e300, 0, 0, 691.46867507877365],
    ['Arcosh', -1e300, 0, 691.46867507877365, 3.1415926535897932],
    ['Artanh', 1e300, 0, 1e-300, -1.5707963267948966],
    ['Artanh', -1e300, 0, -1e-300, 1.5707963267948966],
    ['Arsinh', 0, 1e300, 691.46867507877365, 1.5707963267948966],
    ['Arsinh', 1e300, 1e300, 691.81524866905362, 0.78539816339744831],
    ['Arctan', 1e300, 1e300, 1.5707963267948966, 5e-301],
    // General complex arguments
    ['Arcsin', 1e6, 1e6, 0.78539816339732331, 14.855231328804192],
    ['Arcsin', 1e-8, 2, 4.4721359549995795e-9, 1.4436354751788104],
    ['Arccos', 3, -1e-10, 3.5355339059327378e-11, 1.7627471740390861],
    ['Artanh', -1, 1e-8, -9.5569139622561554, 0.78539816589744831],
    ['Arctan', 1e-8, 1, 0.78539816589744831, 9.5569139622561554],
    // A tiny argument is kept
    ['Arcsin', 0, 1e-300, 0, 1e-300],
    ['Arcosh', 0.3, -1e-300, 1.0482848367219183e-300, -1.2661036727794991],
    // The reciprocal functions use the same kernels
    ['Arccsc', -1e-6, 0, -1.5707963267948966, 14.508657738523969],
    // Arcsch, Arsech, Arcoth: cancellation, overflow and lost small parts.
    ['Arcsch', -1e-100, 0, -230.95165647996451, 0],
    ['Arcsch', 1e100, 0, 1e-100, 0],
    ['Arcsch', -1e6, 0, -9.9999999999983333e-7, 0],
    ['Arcsch', 1e6, 1e6, 5.0000000000004167e-7, -4.9999999999995833e-7],
    ['Arcsch', 0, 1e-300, -691.46867507877365, -1.5707963267948966],
    ['Arsech', -1e-8, 0, 19.113827924512311, 3.1415926535897932],
    ['Arsech', 3, -1e-10, 1.1785113019775793e-11, 1.2309594173407747],
    ['Arsech', 1e-300, 1e-300, 691.12210148849368, -0.78539816339744831],
    ['Arsech', 1e300, 1e300, 4.9999999999999997e-301, -1.5707963267948966],
    ['Arcoth', 1e100, 0, 1e-100, 0],
    ['Arcoth', 1e15, 0, 1e-15, 0],
    ['Arcoth', 1e-8, 2, 2e-9, -0.46364760900080611],
    // Arccsc, Arcsec, Arccot: a subnormal argument, where 1/z overflows,
    // and arguments near a branch point.
    ['Arccot', 1e-320, 1e-320, 1.5707963267948966, -1e-320],
    ['Arcsec', 0.999999, 1e-12, 7.0710766506071913e-10, 0.0014142141516496362],
    ['Arccot', 1e-12, 0.999999, 1.5707958267946466, -7.2543286192474194],
    // At ±1 and ±i (branch points)
    ['Arsinh', 0, 1, 0, 1.5707963267948966],
    ['Arcosh', -1, 0, 0, 3.1415926535897932],
    ['Artanh', 0, -1, 0, -0.78539816339744831],
    ['Arccsc', 0, 1, 0, -0.88137358701954305],
    ['Arcsec', 0, -1, 1.5707963267948966, -0.88137358701954305],
    ['Arcsch', 0, 1, 0, -1.5707963267948966],
    ['Arcsch', 0, -1, 0, 1.5707963267948966],
    ['Arsech', -1, 0, 0, 3.1415926535897932],
    ['Arsech', 0, 1, 0.88137358701954305, -1.5707963267948966],
    ['Arcoth', 0, 1, 0, -0.78539816339744831],
    // |z| near the largest double: the product of two square roots would
    // overflow.
    ['Arcsin', 1.7e308, 1.7e308, 0.78539816339744831, 710.76655766406816],
    ['Arccos', 1.7e308, -1.7e308, 0.78539816339744831, 710.76655766406816],
    ['Arcosh', 1.7e308, 1.7e308, 710.76655766406816, 0.78539816339744831],
    ['Arsinh', -1.7e308, 1.7e308, -710.76655766406816, 0.78539816339744831],
    ['Artanh', 1.7e308, 1.7e308, 2.9411764705882354e-309, 1.5707963267948966],
  ];

  test.each(CASES)('%s(%p + %pi)', (name, re, im, expRe, expIm) =>
    expectComplexClose(value(name, re, im), [expRe, expIm])
  );

});

describe('INVERSE TRIG: the side of each branch cut does not change', () => {
  // Values the engine gave before the fix, at moderate arguments where the
  // old kernels were accurate.
  const CASES: [keyof typeof kernels, number, number, number, number][] = [
    ['Arcsin', 2, 0, 1.5707963267948966, -1.3169578969248166],
    ['Arcsin', -2, 0, -1.5707963267948966, 1.3169578969248166],
    ['Arccos', 2, 0, 0, 1.3169578969248166],
    ['Arccos', -2, 0, 3.141592653589793, -1.3169578969248166],
    ['Arcosh', -2, 0, 1.3169578969248166, 3.141592653589793],
    ['Artanh', 2, 0, 0.5493061443340549, -1.5707963267948966],
    ['Artanh', -2, 0, -0.5493061443340549, 1.5707963267948966],
    ['Arsinh', 0, 2, 1.3169578969248166, 1.5707963267948966],
    ['Arsinh', 0, -2, -1.3169578969248166, -1.5707963267948966],
    ['Arctan', 0, 2, 1.5707963267948966, 0.5493061443340549],
  ];

  test.each(CASES)('%s(%p + %pi)', (name, re, im, expRe, expIm) =>
    expectComplexClose(value(name, re, im), [expRe, expIm])
  );
});

describe('INVERSE TRIG: the branch cuts of arctan and arccot', () => {
  // The cut of `arctan` is the imaginary axis outside [−i, i]. Each half of
  // the cut takes the side it is continuous with (the values of mpmath and
  // Mathematica), so `arctan(−z) = −arctan(z)` there. Before, both halves
  // took the side right of the axis: `arctan(−2i)` was `π/2 − 0.549i`.
  // `arccot z` is `π/2 − arctan z` (CE-1334): it is continuous on the
  // imaginary axis between −i and i, its cut is the cut of `arctan`, and
  // `arccot(−z) = π − arccot(z)` everywhere. Values of
  // `mpmath.atan(mpc(0, y))`; the `Arccot` values are π/2 minus them.
  test.each(imaginaryAxisCuts)('%s(%pi)', (name, y, expRe, expIm) =>
    expectComplexClose(value(name, 0, y), [expRe, expIm])
  );

  test('the value on the cut is the limit from its own side', () => {
    // `arctan(−2i)` is the limit from the left of the imaginary axis, and so
    // is `arccot(−2i)`. `arccot` is continuous across the axis between −i
    // and i. Values of `mpmath.atan` at ±10⁻⁹ + iy, and for `Arccot` π/2
    // minus them.
    expectComplexClose(
      value('Arctan', -1e-9, -2),
      [-1.5707963264615633, -0.54930614433405485]
    );
    expectComplexClose(
      value('Arctan', 1e-9, -2),
      [1.5707963264615633, -0.54930614433405485]
    );
    expectComplexClose(
      value('Arccot', -1e-9, -2),
      [3.1415926532564598, 0.54930614433405485]
    );
    expectComplexClose(
      value('Arccot', 1e-9, -2),
      [3.3333333333333335e-10, 0.54930614433405485]
    );
    expectComplexClose(
      value('Arccot', -1e-9, 0.5),
      [1.5707963281282298, -0.54930614433405484]
    );
    expectComplexClose(
      value('Arccot', 1e-9, 0.5),
      [1.5707963254615633, -0.54930614433405484]
    );
    const onCut = (name: keyof typeof kernels, y: number) => value(name, 0, y);
    expect(onCut('Arctan', -2).re).toBeCloseTo(
      value('Arctan', -1e-9, -2).re,
      8
    );
    expect(onCut('Arccot', -2).re).toBeCloseTo(
      value('Arccot', -1e-9, -2).re,
      8
    );
  });

  test('arccot is continuous across the real line (CE-1334)', () => {
    // The real kernel gives `arccot(−3) = π − arccot(3)` in (0, π); the
    // complex values next to it are the same, on both sides.
    const real = Math.atan2(1, -3);
    expect(real).toBeCloseTo(2.819842099193151, 15);
    for (const y of [1e-12, -1e-12]) {
      const v = value('Arccot', -3, y);
      expect(v.re).toBeCloseTo(real, 12);
      expect(v.im).toBeCloseTo(-y / 10, 20);
    }
    // arccot(−z) = π − arccot(z) off the axes.
    const a = value('Arccot', -3, 2);
    const b = value('Arccot', 3, -2);
    expectComplexClose(a, [Math.PI - b.re, -b.im]);
  });
});
