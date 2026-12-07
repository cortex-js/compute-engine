import { ComputeEngine } from '../../../src/compute-engine';
import { isSubtype } from '../../../src/common/type/subtype';
import { intervalOfType } from '../../../src/compute-engine/numerics/interval-arithmetic';
import { isNumber } from '../../../src/compute-engine/boxed-expression/type-guards';

/**
 * Type-soundness grid (deterministic reduced core of the ~1,600-check operator
 * × argument harness from the SYMBOLIC review, SYM P0-11…P0-16).
 *
 * Contract: the type of the *exact* `evaluate()` result must be a subtype of
 * the statically-inferred `.type`. We check the `evaluate()` path (which stays
 * exact/symbolic) rather than `.N()`: `.N()` numericizes an exact rational to a
 * float (typed `real`, never `rational`) and can overflow a large
 * finite value to ±∞, both of which are float-*representation* artifacts, not
 * type-handler unsoundness (documented as P2-24).
 *
 * The full grid additionally covers Factorial/Gamma/Floor/Ceil/Round of complex
 * and non-integer arguments (SYM P1-14 / not-enumerated), which are out of the
 * scope of this fix and intentionally excluded here.
 */

const ce = new ComputeEngine();

const N = (s: string, v: any): [string, any] => [s, v];
const INPUTS: [string, any][] = [
  N('-2', -2),
  N('-1', -1),
  N('0', 0),
  N('1', 1),
  N('2', 2),
  N('1/2', ['Rational', 1, 2]),
  N('-1/2', ['Rational', -1, 2]),
  N('0.5', 0.5),
  N('-0.5', -0.5),
  N('3.7', 3.7),
  N('i', 'ImaginaryUnit'),
  N('pi', 'Pi'),
  N('+oo', 'PositiveInfinity'),
  N('-oo', 'NegativeInfinity'),
];

const UNARY = [
  'Sqrt',
  'Ln',
  'Log',
  'Sin',
  'Cos',
  'Tan',
  'Sec',
  'Csc',
  'Cot',
  'Sinh',
  'Cosh',
  'Arcsin',
  'Arccos',
  'Arcsec',
  'Arccsc',
  'Arctan',
  'Arccot',
];

const BINARY = ['Add', 'Subtract', 'Multiply', 'Divide', 'Power', 'Root', 'Mod'];

function soundness(expr: any): string | null {
  if (!expr.isValid) return null;
  const staticT = expr.type;
  let v: any;
  try {
    v = expr.evaluate();
  } catch (e) {
    return `THROW-EVAL ${String(e)}`;
  }
  if (!v.isValid) return null;
  // A number literal's PUBLIC type is its bare tier (`1/4` is
  // `rational`), which cannot witness a ranged static claim such as
  // `rational<0..>` even when the value plainly satisfies it. The
  // literal's value-carrying handler type (`_literalType` — `0.25`,
  // `rational<0.25..0.25>`) is the precise type of the value, so it
  // is what soundness must be judged against; a symbolic result keeps the
  // public-type comparison.
  const evalT = v._literalType ?? v.type.type;
  if (isSubtype(evalT, staticT.type)) return null;
  // Two ENCLOSURES of one value are not subtypes of each other in either
  // direction unless one is nested in the other: a computed quotient
  // interval keeps 4 significant digits (`real<0.5405..0.5406>`), while
  // the evaluated literal's own enclosure keeps 2 (`real<0.54..0.55>`), so
  // the type comparison fails although the VALUE sits inside both. For a
  // number result the sound question is whether the value lies within the
  // static claim's bounds; judge that directly (bounds off the static
  // type, value off the literal), and keep the type comparison only for a
  // symbolic result.
  if (isNumber(v)) {
    const b = intervalOfType(staticT.type);
    if (b !== undefined && v.im === 0 && Number.isFinite(v.re)) {
      const re = v.re;
      const inside =
        (re > b.lo || (re === b.lo && b.loOpen !== true)) &&
        (re < b.hi || (re === b.hi && b.hiOpen !== true));
      // `re` is a rounding of the exact value; a bound within one ulp of
      // it is inconclusive either way, so admit that margin.
      const nearLo = Math.abs(re - b.lo) <= Math.abs(re) * 2 * Number.EPSILON;
      const nearHi = Math.abs(re - b.hi) <= Math.abs(re) * 2 * Number.EPSILON;
      if (inside || nearLo || nearHi) return null;
    }
  }
  return `static=${staticT} evaluated="${v.toString()}" evalType=${v.type}`;
}

describe('TYPE SOUNDNESS GRID — evaluate().type ⊑ static .type', () => {
  it('unary elementary/trig/log functions are type-sound', () => {
    const violations: string[] = [];
    for (const op of UNARY)
      for (const [label, input] of INPUTS) {
        const msg = soundness(ce.expr([op, input]));
        if (msg) violations.push(`${op}(${label}): ${msg}`);
      }
    expect(violations).toEqual([]);
  });

  it('binary arithmetic functions are type-sound', () => {
    const small: [string, any][] = INPUTS.filter(([l]) =>
      ['-2', '0', '2', '1/2', '0.5', '-0.5', 'i', '+oo', '3.7'].includes(l)
    );
    const violations: string[] = [];
    for (const op of BINARY)
      for (const [la, a] of small)
        for (const [lb, b] of small) {
          const msg = soundness(ce.expr([op, a, b]));
          if (msg) violations.push(`${op}(${la},${lb}): ${msg}`);
        }
    expect(violations).toEqual([]);
  });
});
