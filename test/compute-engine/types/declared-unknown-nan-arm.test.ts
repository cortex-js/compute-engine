/**
 * CE-2453: a symbol declared `unknown` can hold `NaN`. Its occurrence in an
 * operand slot reads the meet of `unknown` and the parameter type (`real`
 * for `Mod`), which has no `nan` arm, so the type of an application whose
 * slot propagates `NaN` must add the arm itself.
 */
import { ComputeEngine } from '../../../src/compute-engine/index.js';

function engineWithUnknown(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('v', 'unknown');
  return ce;
}

describe('A SYMBOL DECLARED UNKNOWN MAY HOLD NaN', () => {
  test.each([
    [['Mod', 'v', 3], 'nan | real'],
    [['Floor', 'v'], 'infinity | integer | nan'],
    [['Heaviside', 'v'], 'nan | rational<0..1>'],
  ])('%j has a nan arm', (json, expected) => {
    const ce = engineWithUnknown();
    expect(ce.box(json as any).type.toString()).toBe(expected);
  });

  test('a broadcast lift has a nan arm in its cells', () => {
    const ce = engineWithUnknown();
    expect(ce.box(['Mod', 'v', ['List', 1, 2]]).type.toString()).toBe(
      'list<nan | real^2>'
    );
  });

  test('a declaration made after the boxing is read', () => {
    const ce = new ComputeEngine();
    const expr = ce.box(['Mod', 'v', 3]);
    ce.declare('v', 'unknown');
    expect(expr.type.toString()).toBe('nan | real');
  });

  test('a declaration that hides the definition on its home chain is read', () => {
    const hiddenByUnknown = new ComputeEngine();
    hiddenByUnknown.declare('v', 'real');
    hiddenByUnknown.pushScope();
    const a = hiddenByUnknown.box(['Mod', 'v', 3]);
    hiddenByUnknown.declare('v', 'unknown');
    expect(a.type.toString()).toBe('nan | real');

    const hiddenByReal = engineWithUnknown();
    hiddenByReal.pushScope();
    const b = hiddenByReal.box(['Mod', 'v', 3]);
    hiddenByReal.declare('v', 'real');
    expect(b.type.toString()).toBe('real');
  });

  test('the value matches the type when the symbol holds NaN', () => {
    const ce = engineWithUnknown();
    const expr = ce.box(['Mod', 'v', 3]);
    const typeBefore = expr.type;
    ce.assign('v', NaN);
    const value = expr.evaluate();
    expect(value.isNaN).toBe(true);
    expect(value.type.matches(typeBefore)).toBe(true);
  });

  test('a symbol declared real gets no nan arm', () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'real');
    expect(ce.box(['Mod', 'r', 3]).type.toString()).toBe('real');
    expect(ce.box(['Heaviside', 'r']).type.toString()).toBe('rational<0..1>');
  });

  test('the controls keep their types', () => {
    const ce = engineWithUnknown();
    expect(ce.box(['Add', 'v', 3]).type.toString()).toBe('number');
    expect(ce.box(['Sign', 'v']).type.toString()).toBe('complex | nan');
  });
});
