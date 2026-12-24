/** The text of a quantity, as the interpreter writes it. */
import { ComputeEngine } from '../compute-engine.js';
import type { UnitExpression } from '../compute-engine/numerics/unit-data.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';

// The canonical form of a unit gives the order of its factors and the
// spelling of its roots: `J/(kg*K)` is written `J/(K⋅kg)`. The engine is made
// at the first text of a quantity, because most programs write none.
let engine: ComputeEngine | undefined;
const texts = new Map<string, string>();

/** The machine target computes the exponent of a unit as a float. The
 * interpreter keeps the fraction, and writes `sqrt(m)` for `m^(1/2)`. A larger
 * denominator would read more decimal exponents as fractions. */
function exponent(e: number): Node {
  for (let d = 1; d <= 12; d++) {
    const n = Math.round(e * d);
    if (Math.abs(e * d - n) < 1e-12) return d === 1 ? n : ['Rational', n, d];
  }
  return e;
}

function node(unit: UnitExpression): Node {
  if (typeof unit === 'string') return { sym: unit };
  const [head, ...args] = unit;
  return [
    head,
    ...args.map((x) => (typeof x === 'number' ? exponent(x) : node(x))),
  ];
}

/** The text of the quantity of 1 in the unit `unit`: `1 m`, or
 * `quantity(1, sqrt(m))` for a unit that cannot follow a number. */
function oneUnitText(unit: UnitExpression): string {
  const key = JSON.stringify(unit);
  let text = texts.get(key);
  if (text === undefined) {
    engine ??= new ComputeEngine({ precision: 'machine' });
    // A string is a unit as the program writes it: `"m/s^2"`.
    const operand = typeof unit === 'string' ? { str: unit } : node(unit);
    text = engine.expr(['Quantity', 1, operand]).toString();
    // A program can compute any number of units.
    if (texts.size >= 256) texts.clear();
    texts.set(key, text);
  }
  return text;
}

/** The text of a quantity whose magnitude has the text `magnitude`. No unit can
 * follow a magnitude that is not real: `quantity((1 + i), m)`. */
export function quantityText(
  magnitude: string,
  unit: UnitExpression,
  isReal: boolean
): string {
  const text = oneUnitText(unit);
  if (!isReal && text.startsWith('1 '))
    return `quantity(${magnitude}, ${text.slice(2)})`;
  return text.replace(/^(quantity\()?1/, (_, call = '') => call + magnitude);
}
