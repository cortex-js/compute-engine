import {
  normalizeAngle,
  degreesToDMS,
} from '../../../src/compute-engine/latex-syntax/serialize-dms';
import { ComputeEngine } from '../../../src/compute-engine';

describe('Degrees Function Serialization', () => {
  const ce = new ComputeEngine();

  test('serialize Degrees with normalization', () => {
    // Use ce._fn() to bypass canonicalization which converts Degrees to radians
    const expr = ce._fn('Degrees', [ce.number(370)]);
    const latex = expr.toLatex({ angleNormalization: '0...360' });
    expect(latex).toBe('10°');
  });

  test('serialize Degrees with DMS format', () => {
    const expr = ce._fn('Degrees', [ce.number(9.5)]);
    const latex = expr.toLatex({ dmsFormat: true });
    expect(latex).toBe("9°30'");
  });

  test('serialize negative Degrees with DMS', () => {
    const expr = ce._fn('Degrees', [ce.number(-45.5)]);
    const latex = expr.toLatex({ dmsFormat: true });
    expect(latex).toBe("-45°30'");
  });

  test('serialize negative Degrees smaller than one degree with DMS', () => {
    expect(
      ce._fn('Degrees', [ce.number(-0.5)]).toLatex({ dmsFormat: true })
    ).toBe("-0°30'");
    expect(
      ce._fn('Degrees', [ce.number(-0.0125)]).toLatex({ dmsFormat: true })
    ).toBe('-0°0\'45"');
    expect(
      ce.expr(['Quantity', -0.25, 'deg']).toLatex({ dmsFormat: true })
    ).toBe("-0°15'");
  });

  test('serialize Degrees whose seconds round to 60 with DMS', () => {
    expect(
      ce._fn('Degrees', [ce.number(9.999999)]).toLatex({ dmsFormat: true })
    ).toBe('10°0\'0"');
    expect(
      ce.expr(['Quantity', 0.0166655, 'deg']).toLatex({ dmsFormat: true })
    ).toBe("0°1'");
  });

  test('an angle that rounds to 360° is 0° when normalized to 0...360', () => {
    const options = { dmsFormat: true, angleNormalization: '0...360' } as const;
    expect(ce._fn('Degrees', [ce.number(-1e-7)]).toLatex(options)).toBe(
      '0°0\'0"'
    );
    expect(ce.expr(['Quantity', 359.9999999, 'deg']).toLatex(options)).toBe(
      '0°0\'0"'
    );
    expect(
      ce._fn('Degrees', [ce.number(359.9999999)]).toLatex({ dmsFormat: true })
    ).toBe('360°0\'0"');
  });

  test('serialize rational Degrees with DMS format', () => {
    // The parser produces exact rational degrees: 9°30' → Degrees(19/2)
    const expr = ce._fn('Degrees', [ce.number([19, 2])]);
    const latex = expr.toLatex({ dmsFormat: true });
    expect(latex).toBe("9°30'");
  });

  test('parse/serialize DMS round-trip', () => {
    const expr = ce.parse('9°30\'15"', { form: 'raw' });
    expect(expr.toLatex({ dmsFormat: true })).toBe('9°30\'15"');
  });

  test('serialize rational Degrees with normalization', () => {
    const expr = ce._fn('Degrees', [ce.number([741, 2])]); // 370.5°
    const latex = expr.toLatex({ angleNormalization: '0...360' });
    expect(latex).toBe('10.5°');
  });
});

describe('DMS Serialization Integration', () => {
  const ce = new ComputeEngine();

  test('serialize Quantity with dmsFormat', () => {
    const expr = ce.expr(['Quantity', 9.5, 'deg']);
    const latex = expr.toLatex({ dmsFormat: true });
    expect(latex).toBe("9°30'");
  });

  test('serialize full DMS', () => {
    const expr = ce.expr(['Quantity', 9.504166666666666, 'deg']);
    const latex = expr.toLatex({ dmsFormat: true });
    expect(latex).toBe('9°30\'15"');
  });

  test('serialize without dmsFormat uses decimal', () => {
    const expr = ce.expr(['Quantity', 9.5, 'deg']);
    const latex = expr.toLatex({ dmsFormat: false });
    // Without dmsFormat, uses default unit serialization
    expect(latex).toBe('9.5\\,\\mathrm{deg}');
  });

  test('serialize with angle normalization', () => {
    const expr = ce.expr(['Quantity', 370, 'deg']);
    const latex = expr.toLatex({ angleNormalization: '0...360' });
    expect(latex).toBe('10°');
  });

  test('combine DMS format with normalization', () => {
    const expr = ce.expr(['Quantity', 370, 'deg']);
    const latex = expr.toLatex({
      dmsFormat: true,
      angleNormalization: '0...360',
    });
    expect(latex).toBe("10°0'0\"");
  });
});

describe('Angle Normalization', () => {
  test('none: no normalization', () => {
    expect(normalizeAngle(370, 'none')).toBe(370);
    expect(normalizeAngle(-45, 'none')).toBe(-45);
  });

  test('0...360: normalize to [0, 360)', () => {
    expect(normalizeAngle(370, '0...360')).toBeCloseTo(10, 10);
    expect(normalizeAngle(-45, '0...360')).toBeCloseTo(315, 10);
    expect(normalizeAngle(720, '0...360')).toBeCloseTo(0, 10);
  });

  test('-180...180: normalize to [-180, 180]', () => {
    expect(normalizeAngle(190, '-180...180')).toBeCloseTo(-170, 10);
    expect(normalizeAngle(-190, '-180...180')).toBeCloseTo(170, 10);
    expect(normalizeAngle(370, '-180...180')).toBeCloseTo(10, 10);
  });

  test('avoids negative zero', () => {
    expect(Object.is(normalizeAngle(-360, '0...360'), -0)).toBe(false);
    expect(normalizeAngle(-360, '0...360')).toBe(0);
    expect(Object.is(normalizeAngle(0, '-180...180'), -0)).toBe(false);
    expect(normalizeAngle(0, '-180...180')).toBe(0);
    expect(Object.is(normalizeAngle(-360, '-180...180'), -0)).toBe(false);
    expect(normalizeAngle(-360, '-180...180')).toBe(0);
  });
});

describe('DMS Formatting', () => {
  test('whole degrees only', () => {
    expect(degreesToDMS(9)).toEqual({ deg: 9, min: 0, sec: 0 });
  });

  test('degrees and minutes', () => {
    expect(degreesToDMS(9.5)).toEqual({ deg: 9, min: 30, sec: 0 });
  });

  test('full DMS', () => {
    const result = degreesToDMS(9.504166666666666);
    expect(result.deg).toBe(9);
    expect(result.min).toBe(30);
    expect(result.sec).toBeCloseTo(15, 1);
  });

  test('negative degrees', () => {
    const result = degreesToDMS(-9.5);
    expect(result.deg).toBe(-9);
    expect(result.min).toBe(-30);
    expect(result.sec).toBe(0);
  });

  test('rounds seconds to avoid floating point noise', () => {
    const result = degreesToDMS(9.504166666666);
    expect(result.sec).toBeCloseTo(15, 2);
  });

  test('carries seconds that round to 60 when written', () => {
    expect(degreesToDMS(9.999999)).toEqual({ deg: 10, min: 0, sec: 0 });
    expect(degreesToDMS(0.0166655)).toEqual({ deg: 0, min: 1, sec: 0 });
  });

  test('avoids negative zero in components', () => {
    // -1.0 degrees: deg=-1, min=0, sec=0 (not -0)
    const result = degreesToDMS(-1.0);
    expect(Object.is(result.min, -0)).toBe(false);
    expect(result.min).toBe(0);
  });
});

describe('Round-Trip Parsing and Serialization', () => {
  const ce = new ComputeEngine();

  test('parse and serialize DMS maintains value', () => {
    const input = "9°30'15\"";
    const expr = ce.parse(input);

    // Evaluate to get a numeric value, then serialize with DMS format
    const evaluated = expr.N();
    const serialized = evaluated.toLatex({ dmsFormat: true });

    // Reparse and re-evaluate
    const reparsed = ce.parse(serialized);
    const reparsedEvaluated = reparsed.N();

    // Compare the numeric values (should be approximately equal)
    expect(evaluated.re).toBeCloseTo(reparsedEvaluated.re!, 10);
  });

  test('parse decimal degrees, serialize as DMS', () => {
    const expr = ce.expr(['Quantity', 9.5, 'deg']);
    const latex = expr.toLatex({ dmsFormat: true });
    expect(latex).toBe("9°30'");
  });

  test('parse DMS, serialize as decimal', () => {
    // Use Quantity to preserve the degree unit for decimal serialization
    const expr = ce.expr(['Quantity', 9.5, 'deg']);
    const latex = expr.toLatex({ dmsFormat: false });

    // Without dmsFormat, uses default unit serialization
    expect(latex).toBe('9.5\\,\\mathrm{deg}');
  });

  test('normalization preserves mathematical value modulo period', () => {
    const expr = ce.expr(['Quantity', 370, 'deg']);
    const normalized = expr.toLatex({ angleNormalization: '0...360' });
    expect(normalized).toBe('10°');

    // 370° and 10° differ by exactly 360°
    const diff = 370 - 10;
    expect(diff).toBe(360);
  });

  test('negative DMS round-trip', () => {
    const input = "-9°30'";
    const expr = ce.parse(input);

    // Should be approximately -9.5° in radians
    expect(expr.N().re).toBeCloseTo(-9.5 * Math.PI / 180, 10);
  });
});
