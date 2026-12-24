import { ComputeEngine } from '../../../../src/compute-engine';
import type { ContourInput } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import { exactSign } from '../../../../src/compute-engine/symbolic/contour';

const ce = new ComputeEngine();
const circle = (radius: string, center = '0'): ContourInput => ({
  kind: 'circle',
  radius: ce.parse(radius),
  center: ce.parse(center),
});
const integrate = (f: string, contour: ContourInput) =>
  ce.contourIntegrate(ce.parse(f), 'z', contour);

describe('Resolver-backed contour geometry', () => {
  test.each([
    ['1', 'success', 'inside'],
    ['1/2', 'success', 'outside'],
    ['\\pi/4', 'pole-on-contour', 'boundary'],
  ])('the pole pi/4 relative to radius %s', (r, status, location) => {
    const report = integrate('1/(z-\\pi/4)', circle(r));
    expect(report.status).toBe(status);
    expect(report.poleScope).toBe('global');
    expect(report.poles[0].location).toBe(location);
    expect(report.poles[0].point.isSame(ce.Pi.div(4))).toBe(true);
    if (location === 'boundary') expect(report.value).toBeUndefined();
  });

  test('symbolic complex coordinates retain exact real and imaginary parts', () => {
    const report = integrate('1/(z-\\pi/4-i\\pi/4)', circle('2'));
    expect(report.status).toBe('success');
    expect(report.poles[0].location).toBe('inside');
    expect(report.value?.N().im).toBeCloseTo(2 * Math.PI, 11);
  });

  test.each(['-', '+'])(
    'distances below ordinary tolerance remain distinct: %s',
    (op) => {
      const report = integrate('1/(z-\\pi)', circle(`\\pi${op}10^{-30}`));
      expect(report.status).toBe('success');
      expect(report.poles[0].location).toBe(op === '+' ? 'inside' : 'outside');
    }
  );

  test('overlapping bounds at the precision limit never imply a boundary', () => {
    const distance = ce.parse('\\sqrt{\\pi^2+10^{-150}}-\\pi');
    expect(exactSign(distance)).toBeUndefined();
    expect(
      integrate('1/z', { kind: 'circle', center: 0, radius: distance }).status
    ).toBe('unsupported');
    const report = integrate('1/(z-\\sqrt{\\pi^2+10^{-150}})', circle('\\pi'));
    // Squaring may prove the tiny positive difference exactly. Either an
    // exact exclusion or an undecided result is safe; a boundary is not.
    expect(['outside', 'undetermined']).toContain(report.poles[0].location);
    expect(report.status).not.toBe('pole-on-contour');
  });

  test('a rectangle classifies a transcendental boundary pole exactly', () => {
    const report = integrate('1/(z-\\pi)', {
      kind: 'rectangle',
      lowerLeft: ce.parse('-i'),
      upperRight: ce.parse('\\pi+i'),
    });
    expect(report.status).toBe('pole-on-contour');
    expect(report.poles[0].location).toBe('boundary');
  });

  test('inexact coordinates are not upgraded to symbolic evidence', () => {
    // A float coordinate is read as the exact value that it holds. A pole far
    // from the contour is classified, and the value is a float.
    const far = integrate('1/z', {
      kind: 'circle',
      center: 0,
      radius: Math.PI,
    });
    expect(far.status).toBe('success');
    expect(far.value?.isNumberLiteral && far.value.isExact).toBe(false);
    expect(far.value?.im).toBeCloseTo(2 * Math.PI, 12);
    // The double Math.PI is about 1.2e-16 less than π. The float can stand
    // for π, which puts the pole π on the contour: the pole is neither
    // inside nor outside, and it is not proved to be on the contour.
    const near = integrate('1/(z-\\pi)', {
      kind: 'circle',
      center: 0,
      radius: Math.PI,
    });
    expect(near.status).not.toBe('success');
    expect(near.status).not.toBe('pole-on-contour');
    expect(near.poles[0].location).toBe('undetermined');
    expect(near.value).toBeUndefined();
  });
});

describe('Exact trigonometric pole families', () => {
  test('products merge coincident zeros without losing the pole order', () => {
    const report = integrate('1/(\\sin(z)\\sin(2z))', circle('2'));
    expect(report.status).toBe('success');
    const origin = report.poles.filter((p) => p.point.isSame(0));
    expect(origin).toHaveLength(1);
    expect(origin[0].order).toBe(2);
    expect(origin[0].residue?.isSame(0)).toBe(true);
    expect(report.poles.filter((p) => p.location === 'inside')).toHaveLength(3);
    expect(report.value?.isSame(0)).toBe(true);
  });

  test('a third-order pole at a remote symbolic point has a nonzero residue', () => {
    const report = integrate('1/\\sin^3(z-10\\pi)', circle('1', '10\\pi'));
    expect(report.status).toBe('success');
    const inside = report.poles.filter((p) => p.location === 'inside');
    expect(inside).toHaveLength(1);
    expect(inside[0].order).toBe(3);
    expect(inside[0].residue?.isSame(ce.Half)).toBe(true);
    expect(report.value?.N().im).toBeCloseTo(Math.PI, 11);
  });

  test('all relevant sine poles are enumerated, including excluded neighbours', () => {
    const report = integrate('1/\\sin(z)', circle('4'));
    expect(report.status).toBe('success');
    expect(report.poleScope).toBe('contour');
    expect(report.polesComplete).toBe(true);
    const inside = report.poles.filter((p) => p.location === 'inside');
    expect(inside).toHaveLength(3);
    expect(inside.map((p) => p.residue?.N().re)).toEqual([-1, 1, -1]);
    expect(report.poles.some((p) => p.location === 'outside')).toBe(true);
    expect(report.value?.N().im).toBeCloseTo(-2 * Math.PI, 11);
  });

  test('a remote translated family is enumerated around the contour, not zero', () => {
    const report = integrate('1/\\sin(z-10\\pi)', circle('1', '10\\pi'));
    expect(report.status).toBe('success');
    const inside = report.poles.filter((p) => p.location === 'inside');
    expect(inside).toHaveLength(1);
    expect(inside[0].point.isSame(ce.Pi.mul(10))).toBe(true);
    expect(report.value?.N().im).toBeCloseTo(2 * Math.PI, 11);
  });

  test('negative slopes and phase offsets preserve cosine residues', () => {
    const report = integrate('1/\\cos(-2z+\\pi/2)', circle('1'));
    expect(report.status).toBe('success');
    expect(report.poles.filter((p) => p.location === 'inside')).toHaveLength(1);
    expect(report.value?.N().im).toBeCloseTo(Math.PI, 11);
  });

  test('a circle off the real axis has no enclosed trig poles', () => {
    const report = integrate('1/\\sin(z)', circle('1', '2i'));
    expect(report.status).toBe('success');
    expect(report.value?.isSame(0)).toBe(true);
    expect(report.poles.every((p) => p.location === 'outside')).toBe(true);
  });

  test('clockwise polygon orientation negates the enclosed residue sum', () => {
    const report = integrate('1/\\sin(z)', {
      kind: 'polygon',
      vertices: [
        ce.parse('-4-i'),
        ce.parse('-4+i'),
        ce.parse('4+i'),
        ce.parse('4-i'),
      ],
    });
    expect(report.status).toBe('success');
    expect(report.value?.N().im).toBeCloseTo(2 * Math.PI, 11);
  });

  test('repeated trig poles with zero residues still obstruct the contour', () => {
    const report = integrate('1/\\sin^2(z)', circle('\\pi'));
    expect(report.status).toBe('pole-on-contour');
    const boundary = report.poles.filter((p) => p.location === 'boundary');
    expect(boundary).toHaveLength(2);
    expect(
      boundary.every(
        (p) => p.kind === 'pole' && p.order === 2 && p.residue?.isSame(0)
      )
    ).toBe(true);
    expect(report.value).toBeUndefined();
  });

  test('a cancelled boundary zero is removable', () => {
    const report = integrate('\\sin(z)/(z-\\pi)', circle('\\pi'));
    expect(report.status).toBe('success');
    expect(report.poles[0].kind).toBe('removable');
    expect(report.value?.isSame(0)).toBe(true);
  });

  test.each(['1/\\sin(z^2)', '1/(1+\\sin(z))', '1/\\sin(z+i)'])(
    'unsupported zero families never imply completeness: %s',
    (f) => {
      const report = integrate(f, circle('2'));
      expect(report.status).toBe('unsupported');
      expect(report.polesComplete).toBe(false);
      expect(report.value).toBeUndefined();
    }
  );

  test('exceeding the enumeration budget yields no partial integral', () => {
    const report = integrate('1/\\sin(z)', circle('1000'));
    expect(report.status).toBe('unsupported');
    expect(report.polesComplete).toBe(false);
    expect(report.residueSum).toBeUndefined();
    expect(report.value).toBeUndefined();
  });

  test('degree mode does not use radian pole lattices', () => {
    const engine = new ComputeEngine();
    engine.angularUnit = 'deg';
    const report = engine.contourIntegrate(['Divide', 1, ['Sin', 'z']], 'z', {
      kind: 'circle',
      center: 0,
      radius: 1,
    });
    expect(report.status).toBe('unsupported');
  });
});

describe('Tangent, cotangent, secant and cosecant (CE-3774)', () => {
  test('the integral of cot agrees with the residue at its pole', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `[contourIntegrate(cot(z), z, circleContour(0, 1)),
 residue(π * cot(π * z) / z^2, z, 0),
 contourIntegrate(1 / sin(z), z, circleContour(0, 1))]`
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value?.toString()).toBe('[2i * pi,-1/3 * pi^2,2i * pi]');
  });

  // Each value is the residue sum times 2πi, checked by quadrature.
  test.each([
    ['\\tan(z)', '2', '-4i\\pi'],
    ['\\sec(z)', '2', '0'],
    ['\\csc(z)', '4', '-2i\\pi'],
    ['\\cot(z)', '4', '6i\\pi'],
    ['\\cot(2z+1)', '1', 'i\\pi'],
    ['\\cot(z)^3', '1', '-2i\\pi'],
    ['\\cot(z)-1/z', '1', '0'],
    ['\\frac{1}{\\cot(z)}', '2', '-4i\\pi'],
    ['\\frac{1}{z\\tan(z)^2}', '2', '-\\frac{4}{3}i\\pi'],
    ['\\frac{\\csc(\\pi z)}{z^4}', '1/2', '\\frac{7}{180}i\\pi^4'],
    ['\\frac{\\cot(1)}{z}', '1', '2i\\pi\\cot(1)'],
  ])('%s on the circle of radius %s', (f, radius, expected) => {
    const report = integrate(f, circle(radius));
    expect(report.status).toBe('success');
    const actual = report.value!.N();
    const value = ce.parse(expected).N();
    expect(actual.re).toBeCloseTo(value.re, 10);
    expect(actual.im).toBeCloseTo(value.im, 10);
  });

  test('a pole of cot on the contour is reported', () => {
    expect(integrate('\\cot(z)', circle('\\pi')).status).toBe(
      'pole-on-contour'
    );
  });

  test.each(['\\cot(1/z)', '\\frac{1}{1+\\cot(z)}', '\\coth(z)'])(
    'an unsupported pole family gives no value: %s',
    (f) => {
      const report = integrate(f, circle('1'));
      expect(report.status).toBe('unsupported');
      expect(report.value).toBeUndefined();
    }
  );

  test('degree mode does not use the radian poles of cot', () => {
    const engine = new ComputeEngine();
    engine.angularUnit = 'deg';
    const report = engine.contourIntegrate(['Cot', 'z'], 'z', {
      kind: 'circle',
      center: 0,
      radius: 1,
    });
    expect(report.status).toBe('unsupported');
  });

  test('a user function named Cot is not the cotangent', () => {
    const engine = new ComputeEngine();
    engine.declare('Cot', {
      signature: '(number) -> number',
      evaluate: (ops) => ops[0],
    });
    const report = engine.contourIntegrate(['Cot', 'z'], 'z', {
      kind: 'circle',
      center: 0,
      radius: 1,
    });
    expect(report.status).toBe('unsupported');
  });
});

// The poles and the residues are computed with operators found by name. They
// are the library operators, also after the host defines one of them again.
describe('An operator that the host defines again (CE-4118)', () => {
  const circle = { kind: 'circle', center: 0, radius: 1 } as const;

  test('1/sin(z), made before a definition of Power', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Divide', 1, ['Sin', 'z']]);
    ce.declare('Power', {
      signature: '(number, number) -> number',
      evaluate: ([x]) => x.add(1),
    });
    const { value } = ce.contourIntegrate(f, 'z', circle);
    expect(value?.toString()).toBe('2i * pi');
  });

  test.each([
    ...['Add', 'Subtract', 'Negate', 'Multiply', 'Divide', 'Power', 'Sqrt'],
    ...['Exp', 'Sin', 'Cos', 'ExpandAll'],
  ])('integrals made before a definition of %s', (name) => {
    const ce = new ComputeEngine();
    const cot = ce.expr(['Cot', 'z']);
    const constant = ce.expr(['Cot', 1]);
    const cube = ce.expr(['Power', ['Cot', 'z'], 3]);
    const exponential = ce.expr(['Divide', ['Exp', 'z'], ['Power', 'z', 3]]);
    const quartic = ce.expr(['Divide', 1, ['Add', ['Power', 'z', 4], 1]]);
    const contour = ['CircleContour', 0, 1];
    const operators = [
      ce.expr(['ContourIntegrate', cot, 'z', contour]),
      ce.expr(['CircularIntegrate', cot, ['Limits', 'z', contour, 'Nothing']]),
    ];
    ce.declare(name, {
      signature: '(number+) -> number',
      evaluate: () => ce.number(7),
    });
    const values = [cot, cube, constant, exponential].map((f) =>
      ce.contourIntegrate(f, 'z', circle).value?.toString()
    );
    expect(values).toEqual(['2i * pi', '-2i * pi', '0', 'i * pi']);
    const line = ce.contourIntegrate(quartic, 'z', { kind: 'real-line' });
    expect(line.value?.toString()).toBe('sqrt(2)/2 * pi');
    for (const e of operators) {
      expect(e.evaluate().toString()).toBe('2i * pi');
      expect(e.N().im).toBeCloseTo(2 * Math.PI, 12);
    }
  });

  test('an integrand or a contour that calls the function of the host has no value', () => {
    const ce = new ComputeEngine();
    const inverse = ce.box(['Divide', 1, ['Sin', 'z']]);
    ce.declare('Power', {
      signature: '(number, number) -> number',
      evaluate: ([x]) => x.add(1),
    });
    const two = ce.box(['Power', 1, 2]);
    const integrand = ce.contourIntegrate(two.mul(inverse), 'z', circle);
    expect(integrand.status).toBe('unsupported');
    expect(integrand.value).toBeUndefined();
    const contour = ce.contourIntegrate(inverse, 'z', {
      ...circle,
      radius: two,
    });
    expect(contour.status).toBe('unsupported');
    expect(contour.value).toBeUndefined();
  });

  test('a call of a function literal of the host is replaced by its body', () => {
    const ce = new ComputeEngine();
    ce.assign('Add', ce.box(['Function', ['Multiply', 'a', 'b'], 'a', 'b']));
    const f = ['Divide', ['Add', 3, 2], 'z'];
    const contour = ['CircleContour', 0, 1];
    expect(
      ce.box(['ContourIntegrate', f, 'z', contour]).evaluate().toString()
    ).toBe('12i * pi');
  });

  test('a variable with the name of an operator is not a definition of it', () => {
    const ce = new ComputeEngine();
    ce.assign('Gamma', 3);
    const { value } = ce.contourIntegrate(
      ['Divide', 'Gamma', 'z'],
      'z',
      circle
    );
    expect(value?.toString()).toBe('6i * pi');
  });

  // A call skips the variable and reads the function of the outer scope.
  test('a variable does not hide a definition of an operator from a call', () => {
    const integral = (redefine: boolean) => {
      const ce = new ComputeEngine();
      const f = ce.box(['Divide', 1, ['Sin', 'z']]);
      if (redefine)
        ce.declare('Power', {
          signature: '(number, number) -> number',
          evaluate: ([x]) => x.add(1),
        });
      ce.pushScope();
      ce.declare('Power', { type: 'number', value: 1 });
      const radius = ce.symbol('Power');
      return ce.contourIntegrate(f, 'z', { ...circle, radius });
    };
    expect(integral(true).status).toBe('unsupported');
    expect(integral(true).value).toBeUndefined();
    expect(integral(false).value?.toString()).toBe('2i * pi');
  });

  // The function is 1/(z(z - 1/2)), whose integral is 0.
  test.each(['Exp', 'Sin', 'Cos', 'Sinh', 'Cosh'])(
    'a call of a function of the host named %s is not read as the library function',
    (name) => {
      const ce = new ComputeEngine();
      ce.declare(name, {
        signature: '(number) -> number',
        evaluate: ([x]) => ce.One.div(x),
      });
      const f = ['Divide', [name, 'z'], ['Subtract', 'z', ['Rational', 1, 2]]];
      const { status, value } = ce.contourIntegrate(f as any, 'z', circle);
      expect(status).toBe('unsupported');
      expect(value).toBeUndefined();
    }
  );

  test('a definition of a special function that the integrand does not hold has no effect', () => {
    const ce = new ComputeEngine();
    ce.declare('k', {
      signature: '(number) -> number',
      evaluate: ([x]) => x.add(1),
    });
    ce.declare('Zeta', {
      signature: '(number) -> number',
      evaluate: ([x]) => x,
    });
    const body = ['Divide', ['k', 2], ['Add', ['Power', 'x', 4], 1]];
    const limits = ['Limits', 'x', 'NegativeInfinity', 'PositiveInfinity'];
    const integral = ce.box([
      'Integrate',
      ['Function', body, 'x'],
      limits,
    ] as any);
    expect(integral.evaluate().toString()).toBe('3sqrt(2)/2 * pi');
  });

  test('the orientation of a contour can be an inherited property', () => {
    class Clockwise {
      kind = 'circle' as const;
      center = 0;
      radius = 1;
      get orientation() {
        return 'clockwise' as const;
      }
    }
    const ce = new ComputeEngine();
    const { value } = ce.contourIntegrate(
      ['Divide', 1, 'z'],
      'z',
      new Clockwise()
    );
    expect(value?.toString()).toBe('-2i * pi');
  });
});
