/**
 * Each part within a relative error of 4e-16 (two units in the last place),
 * or within 1e-322 of a subnormal expected value (a subnormal double keeps
 * fewer digits).
 */
export function expectComplexClose(
  actual: { re: number; im: number },
  expected: readonly [number, number]
): void {
  const close = (a: number, b: number) =>
    a === b ||
    Math.abs(a - b) <= 4e-16 * Math.abs(b) ||
    Math.abs(a - b) <= 1e-322;
  if (!close(actual.re, expected[0]) || !close(actual.im, expected[1]))
    throw new Error(
      `expected ${expected[0]} + ${expected[1]}i, got ${actual.re} + ${actual.im}i`
    );
}

// Values of mpmath.atan on the imaginary axis, and π/2 minus them.
export const imaginaryAxisCuts: ['Arctan' | 'Arccot', number, number, number][] = [
  ['Arctan', 1.5, 1.5707963267948966, 0.80471895621705019],
  ['Arctan', -1.5, -1.5707963267948966, -0.80471895621705019],
  ['Arctan', 2, 1.5707963267948966, 0.54930614433405485],
  ['Arctan', -2, -1.5707963267948966, -0.54930614433405485],
  ['Arctan', 10, 1.5707963267948966, 0.10033534773107558],
  ['Arctan', -10, -1.5707963267948966, -0.10033534773107558],
  ['Arctan', 1e10, 1.5707963267948966, 1e-10],
  ['Arctan', -1e10, -1.5707963267948966, -1e-10],
  // Next to the branch points ±i.
  ['Arctan', 1.0000001, 1.5707963267948966, 8.4056214404671984],
  ['Arctan', -1.0000001, -1.5707963267948966, -8.4056214404671984],
  ['Arccot', 0.5, 1.5707963267948966, -0.54930614433405485],
  ['Arccot', -0.5, 1.5707963267948966, 0.54930614433405485],
  ['Arccot', 0.2, 1.5707963267948966, -0.2027325540540822],
  ['Arccot', -0.2, 1.5707963267948966, 0.2027325540540822],
  ['Arccot', 2, 0, -0.54930614433405485],
  ['Arccot', -2, Math.PI, 0.54930614433405485],
  ['Arccot', 10, 0, -0.10033534773107558],
  ['Arccot', -10, Math.PI, 0.10033534773107558],
];
