import { closedValue } from './ambient-chain.js';
import { denotesFunction, isFunctionForm } from './function-form.js';
import { writtenName } from '../../common/program-names.js';
import { isTagConstructor } from './definition-guards.js';
import { isSlot, isWaitingCall } from './named-variable.js';
import type {
  Expression,
  FunctionInterface,
  DisplayDigits,
} from '../global-types.js';
import type { BigDecimal } from '../../big-decimal/index.js';

import { isOffsetReadingJson, machineValue } from '../../math-json/utils.js';
import { startsNameAfterNumber } from '../../math-json/symbols.js';
import { isRational } from '../numerics/rationals.js';
import { displayDigits } from '../numeric-value/big-numeric-value.js';
import { ExactNumericValue } from '../numeric-value/exact-numeric-value.js';
import type { NumericValue } from '../numeric-value/types.js';
import { CHAINABLE_COMPARISONS } from '../latex-syntax/comparison-chain.js';
import {
  roundToSignificant,
  roundToDecimalPlace,
  roundMeasurementForDisplay,
  validateDisplayDigits,
} from '../numerics/strings.js';
import {
  isFunction,
  isSymbol,
  isString,
  isCharacter,
  isNumber,
  isMutableArray,
  isObject,
  isDictionary,
} from './type-guards.js';
import {
  CYCLE_DETECTED,
  CycleQuery,
  enterCycleQuery,
  exitCycleQuery,
} from './cycle-guard.js';
import {
  broadcastContextMessage,
  broadcastFrames,
  errorOpsWithoutTrace,
} from './error-value.js';
import { MAX_DISPLAYED_ARRAY_CELLS } from './object-walk.js';
import {
  callsProgramDefinitionOfLibraryName,
  namesProgramDefinitionOfLibraryName,
} from '../library-shadowing.js';

/** Helper type for expressions known to be function expressions (in operator/function callbacks) */
type FnExpr = Expression & FunctionInterface;

const SERIES_NAMED_CONSTANTS = new Set([
  'Pi',
  'ExponentialE',
  'ImaginaryUnit',
  'GoldenRatio',
  'EulerGamma',
  'CatalanConstant',
  'MachineEpsilon',
]);

function expressionHasSymbol(expr: Expression, variable: string): boolean {
  if (isSymbol(expr)) return expr.symbol === variable;
  return (
    isFunction(expr) && expr.ops.some((x) => expressionHasSymbol(x, variable))
  );
}

function asciiSeriesVariable(expr: Expression): string | undefined {
  if (isSymbol(expr))
    return SERIES_NAMED_CONSTANTS.has(expr.symbol) ? undefined : expr.symbol;
  if (!isFunction(expr)) return undefined;
  for (const op of expr.ops) {
    const result = asciiSeriesVariable(op);
    if (result) return result;
  }
  return undefined;
}

function asciiSeriesDegree(
  expr: Expression,
  variable: string
): number | undefined {
  if (isNumber(expr)) return 0;
  if (isSymbol(expr)) return expr.symbol === variable ? 1 : 0;
  if (!isFunction(expr)) return 0;
  if (expr.operator === 'Negate') return asciiSeriesDegree(expr.op1, variable);
  if (expr.operator === 'Multiply') {
    let total = 0;
    for (const factor of expr.ops) {
      const degree = asciiSeriesDegree(factor, variable);
      if (degree === undefined) return undefined;
      total += degree;
    }
    return total;
  }
  if (expr.operator === 'Divide') {
    const numerator = asciiSeriesDegree(expr.op1, variable);
    const denominator = asciiSeriesDegree(expr.op2, variable);
    return numerator === undefined || denominator === undefined
      ? undefined
      : numerator - denominator;
  }
  if (expr.operator === 'Power') {
    const baseDegree = asciiSeriesDegree(expr.op1, variable);
    if (baseDegree === undefined) return undefined;
    if (baseDegree === 0)
      return expressionHasSymbol(expr.op2, variable) ? undefined : 0;
    const exponent = expr.op2.re;
    return Number.isInteger(exponent) ? baseDegree * exponent : undefined;
  }
  if (expr.operator === 'Add' || expr.operator === 'Subtract') {
    let maximum: number | undefined;
    for (const term of expr.ops) {
      const degree = asciiSeriesDegree(term, variable);
      if (degree !== undefined && (maximum === undefined || degree > maximum))
        maximum = degree;
    }
    return maximum;
  }
  return expressionHasSymbol(expr, variable) ? undefined : 0;
}

function asciiBigOArgument(expr: Expression): Expression | undefined {
  if (isFunction(expr, 'Negate')) expr = expr.op1;
  return isFunction(expr, 'BigO') ? expr.op1 : undefined;
}

function reorderAsciiSeriesTerms(
  ops: ReadonlyArray<Expression>
): ReadonlyArray<Expression> {
  const bigOArgs = ops.map(asciiBigOArgument);
  const firstBigOArg = bigOArgs.find((x) => x !== undefined);
  if (!firstBigOArg) return ops;
  const variable = asciiSeriesVariable(firstBigOArg);
  if (!variable) return ops;
  const ascending = (asciiSeriesDegree(firstBigOArg, variable) ?? 0) >= 0;
  const terms = ops.filter((_, i) => bigOArgs[i] === undefined);
  const bigOTerms = ops.filter((_, i) => bigOArgs[i] !== undefined);
  const degree = (term: Expression) => asciiSeriesDegree(term, variable) ?? 0;
  terms.sort((a, b) =>
    ascending ? degree(a) - degree(b) : degree(b) - degree(a)
  );
  return [...terms, ...bigOTerms];
}

/** The value of an exponent that is an integer or a real float; `undefined`
 * for another exponent (`3/2`, `n + 1`, `oo`, `i`). */
function unitExponent(exponent: Expression): number | undefined {
  if (!isNumber(exponent) || exponent.im !== 0) return undefined;
  const value = exponent.re;
  if (!Number.isFinite(value)) return undefined;
  return Number.isInteger(value) || !exponent.isExact ? value : undefined;
}

/** The reciprocal of `m` or `m^2` as `m^-1` or `m^-2`; `undefined` when the
 * factor is not a unit symbol with an integer or float exponent. */
function reciprocalUnitFactor(factor: Expression): string | undefined {
  if (isSymbol(factor)) return `${factor.symbol}^-1`;
  if (!isFunction(factor, 'Power') || !isSymbol(factor.op1)) return undefined;
  const exponent = unitExponent(factor.op2);
  return exponent === undefined
    ? undefined
    : `${factor.op1.symbol}^${-exponent}`;
}

/** `true` when the text of the unit can follow a number in Epsil: a product
 * of unit symbols with integer powers, or a quotient of two of them. The unit
 * `m^(3/2)` cannot: the quantity is written `quantity(2, m^(3/2))`. */
function canFollowNumber(unit: Expression): boolean {
  if (!isFunction(unit)) return true;
  const isFactor = (x: Expression) =>
    isSymbol(x) ||
    (isFunction(x, 'Power') &&
      isSymbol(x.op1) &&
      Number.isInteger(unitExponent(x.op2)));
  const isProduct = (x: Expression) =>
    isFunction(x, 'Multiply') ? x.ops.every(isFactor) : isFactor(x);
  if (!isFunction(unit, 'Divide')) return isProduct(unit);
  return (
    (isProduct(unit.op1) || (isNumber(unit.op1) && unit.op1.isSame(1))) &&
    isProduct(unit.op2)
  );
}

/** A quantity as an Epsil call. The unit `in` is written `inch`, because `in`
 * is an operator of Epsil. */
function quantityCall(
  magnitude: string,
  unit: string,
  options?: Partial<AsciiMathOptions>
): string {
  const name = unit.replace(/[\p{L}\p{N}_]+/gu, (word) =>
    word === 'in' ? 'inch' : word
  );
  return `${callName('Quantity', 'quantity', options)}(${magnitude}, ${name})`;
}

/** Serialize a unit expression to a human-readable string like "m/s^2". */
export function unitToString(
  expr: Expression,
  serialize: AsciiMathSerializer,
  options?: Partial<AsciiMathOptions>
): string {
  if (isSymbol(expr)) return expr.symbol;
  if (isNumber(expr)) return String(expr.re);
  if (!isFunction(expr)) return '';
  // A product or a quotient in a denominator or in the base of a power is
  // put in parentheses: `m/(kg⋅s)` and `(mi/h)^2`, not `m/kg⋅s` and
  // `mi/h^2`.
  const group = (x: Expression): string => {
    const s = unitToString(x, serialize, options);
    return isFunction(x, 'Multiply') || isFunction(x, 'Divide') ? `(${s})` : s;
  };
  const op = expr.operator;
  if (op === 'Divide') {
    // The canonical form of a reciprocal unit is `Divide(1, s)` or
    // `Divide(1, Multiply(m, s))`. When each factor has an integer or float
    // exponent, it is written with negative exponents, `s^-1` and
    // `m^-1⋅s^-2`: after a magnitude, `1/3 1/s` reads as a product of two
    // fractions, and a unit literal of Epsil starts with a name.
    if (isNumber(expr.op1) && expr.op1.isSame(1)) {
      const den = expr.op2;
      const factors = (isFunction(den, 'Multiply') ? den.ops : [den]).map(
        reciprocalUnitFactor
      );
      if (!factors.includes(undefined)) return factors.join('\u22C5');
    }
    return `${unitToString(expr.op1, serialize, options)}/${group(expr.op2)}`;
  }
  if (op === 'Multiply')
    return expr.ops
      .map((x) => unitToString(x, serialize, options))
      .join('\u22C5');
  if (op === 'Power') {
    const base = group(expr.op1);
    // An integer exponent or a float exponent is written as its value. Any
    // other exponent (`3/2`, `n + 1`, `oo`) is written with the serializer:
    // the `.re` of `n + 1` is `NaN`, and `m^NaN` loses the exponent.
    const exponent = unitExponent(expr.op2);
    if (exponent !== undefined) return `${base}^${exponent}`;
    const exp = serialize(expr.op2);
    return isSymbol(expr.op2) ? `${base}^${exp}` : `${base}^(${exp})`;
  }
  // A root of a unit is written from its parts, so that the unit symbol is
  // not quoted as a multi-letter symbol is by the serializer: `sqrt(Hz)`,
  // not `sqrt("Hz")`.
  if (op === 'Sqrt')
    return `${callName('Sqrt', 'sqrt', options)}(${unitToString(expr.op1, serialize, options)})`;
  if (op === 'Root')
    return `${callName('Root', 'root', options)}(${unitToString(expr.op1, serialize, options)}, ${serialize(expr.op2)})`;
  // Another unit operator is written with the serializer, not dropped.
  return serialize(expr);
}

/** The words for the constants that the textual form writes with their
 * MathJSON names (`True`, `"Nothing"`), as Epsil spells them: the `symbols`
 * option of `toAsciiMath` for the text of `Print` and of the CLI's values. A
 * null prototype, so that a symbol named `constructor` is not found. */
export const LITERAL_CONSTANT_WORDS: Readonly<Record<string, string>> = {
  __proto__: null as never,
  True: 'true',
  False: 'false',
  Nothing: 'nothing',
  Missing: 'missing',
};

export type AsciiMathSerializer = (
  expr: Expression,
  precedence?: number
) => string;

export type AsciiMathOptions = {
  /** Print dictionary and string literals for the Epsil reader. */
  epsilLiterals?: boolean;
  /** Write a symbol that has no spelling in `symbols` or in the default
   * tables as its name, without the quotes that the textual form puts
   * around a name of more than one character (`zz`, not `"zz"`). For a
   * text that is shown with the content of its strings, where the quotes
   * would make the name read as a string. */
  bareSymbols?: boolean;
  /** Write a complex number as a call of this name, `complex(0, 2)`, not with
   * the imaginary unit, `2i`. For a text that is read where the name `i` is
   * not the imaginary unit. */
  complexFunction?: string;
  /** The name to write for a call of the library function `name`, which has
   * the default name `text` (`sqrt` for `Sqrt`). It applies to each call that
   * the text has, also in a number (`2sqrt(2)`), a power with the exponent 1/2
   * and a unit. For a text that is read where a program gives `text` another
   * meaning. */
  callName?: (name: string, text: string) => string;
  symbols: Record<string, string>;
  operators: Record<string, [string | ((expr: Expression) => string), number]>;
  functions: Record<
    string,
    | string
    | ((
        expr: Expression,
        serialize: AsciiMathSerializer,
        options?: Partial<AsciiMathOptions>
      ) => string)
  >;
  /** Controls how many digits numbers are displayed with. See `DisplayDigits`. */
  digits?: DisplayDigits;
};

/** The name to write for a call of the library function `name`, which has the
 * default name `text`. */
function callName(
  name: string,
  text: string,
  options: Partial<AsciiMathOptions> | undefined
): string {
  return options?.callName?.(name, text) ?? text;
}

/** The text of a number, `2sqrt(2)`, with the name that `options` gives to the
 * square root. */
function nameRoots(text: string, options: Partial<AsciiMathOptions>): string {
  return text.includes('sqrt(')
    ? text.replaceAll('sqrt(', `${callName('Sqrt', 'sqrt', options)}(`)
    : text;
}

/** The text of the real and of the imaginary part of a complex number, with
 * the digits that the text of the whole number shows. */
function complexPartsText(
  ce: Expression['engine'],
  value: NumericValue
): [re: string, im: string] {
  if (value instanceof ExactNumericValue)
    return [
      ce
        ._numericValue({ rational: value.rational, radical: value.radical })
        .toString(),
      ce
        ._numericValue({ rational: value.imRational, radical: value.imRadical })
        .toString(),
    ];
  const digits = Math.max(ce.precision, displayDigits(value) ?? 0);
  const part = (x: number | BigDecimal) =>
    ce._inexactNumericValue(x).toString(digits);
  return [part(value.bignumRe ?? value.re), part(value.bignumIm ?? value.im)];
}

/**
 * Apply the `digits` display control to a real number value for AsciiMath
 * output and return the numeric string. An invalid `digits` value (a bare
 * number, for example) throws, as in the MathJSON and LaTeX serializers
 * (`validateDisplayDigits()`).
 */
function serializeAsciiNumber(
  value: number | BigDecimal,
  isExact: boolean,
  digitsOption: DisplayDigits | undefined
): string {
  const digits = validateDisplayDigits(digitsOption);
  if (digits === undefined || digits === 'auto' || digits === 'max')
    return value.toString();
  if ('significant' in digits) {
    // No-op on exact values (integers, rationals, radicals).
    if (isExact) return value.toString();
    return roundToSignificant(value, digits.significant).toString();
  }
  return roundToDecimalPlace(value, digits.fractional);
}

// Null-prototype: these tables are indexed by a SYMBOL NAME, which is
// arbitrary user text. A plain object literal inherits `Object.prototype`, so
// a name such as `toString`, `constructor` or `valueOf` reads the inherited
// member instead of missing — and since that value is a truthy function, the
// serializer returned it as the symbol's rendering
// (`ce.box('toString').toString()` printed `function toString() { [native
// code] }`).
const SYMBOLS: Record<string, string> = {
  __proto__: null as never,
  PositiveInfinity: '+oo',
  NegativeInfinity: '-oo',
  ComplexInfinity: '~oo',
  NaN: 'NaN',
  Indeterminate: 'NaN',
  Pi: 'pi',
  ExponentialE: 'e',
  ImaginaryUnit: 'i',
  ContinuationPlaceholder: '...',
  // The booleans are written without the quotes of a multi-letter symbol,
  // which would make them read as the strings `"True"` and `"False"`.
  True: 'True',
  False: 'False',

  // Greek letters are valid symbols (i.e. don't need to be quoted)
  alpha: 'alpha',
  beta: 'beta',
  gamma: 'gamma',
  delta: 'delta',
  epsilon: 'epsilon',
  epsilonSymbol: 'varepsilon',
  zeta: 'zeta',
  eta: 'eta',
  theta: 'theta',
  thetaSymbol: 'vartheta',
  iota: 'iota',
  kappa: 'kappa',
  lambda: 'lambda',
  mu: 'mu',
  nu: 'nu',
  xi: 'xi',
  omicron: 'omicron',
  pi: 'pi',
  rho: 'rho',
  sigma: 'sigma',
  tau: 'tau',
  upsilon: 'upsilon',
  phi: 'phi',
  phiSymbol: 'varphi',
  chi: 'chi',
  psi: 'psi',
  omega: 'omega',
  Gamma: 'Gamma',
  Delta: 'Delta',
  Theta: 'Theta',
  Lambda: 'Lambda',
  Xi: 'Xi',
  Sigma: 'Sigma',
  Upsilon: 'Upsilon',
  Phi: 'Phi',
  Psi: 'Psi',
  Omega: 'Omega',
};

// Null-prototype, for the same reason as `SYMBOLS` below: this table is
// indexed by `expr.operator`, an arbitrary function head. An inherited
// `Object.prototype` member answered as a truthy entry and was then
// array-destructured, which throws `function is not iterable` — the
// caller's try/catch turned that into the RENDERED STRING, so
// `ce.function('toString', [1]).toString()` printed a JavaScript error
// message.
const OPERATORS: Record<
  string,
  [
    (
      | string
      | ((
          x: Expression,
          serialize: AsciiMathSerializer,
          options?: Partial<AsciiMathOptions>
        ) => string)
    ),
    precedence: number,
  ]
> = {
  __proto__: null as never,
  Add: [
    (expr_, serialize) => {
      const expr = expr_ as FnExpr;
      let ops = [...reorderAsciiSeriesTerms(expr.ops)];

      // For binary sums like "-x^2 + 1", swap to display as "1 - x^2"
      // Only applies when: exactly 2 terms, first is negative, second is a positive constant
      if (
        ops.length === 2 &&
        ops[0].operator === 'Negate' &&
        ops[1].operator !== 'Negate' &&
        isNumber(ops[1]) &&
        !ops[1].isNegative
      ) {
        ops = [ops[1], ops[0]];
      }

      // Use a reduce, so that if the second argument starts with a + or -
      // we don't include a '+' in the result
      return (
        ops.reduce((acc: string, x) => {
          if (isFunction(x, 'Negate')) {
            // The negated operand is serialized above the precedence of a
            // sum (11), so a negated sum or difference keeps its
            // parentheses: `1 - (1 - t)`, not `1 - 1 - t`, which reads as
            // `-t`. A product (12) is not wrapped: `a - b * c`.
            const rhs = serialize(x.op1, 12);
            // The negation of a temperature reading on a scale with an
            // offset is not the reading below zero: `-(5 degC)`, and
            // `20 degC - (-5 degC)`
            if (isOffsetReadingJson(x.op1.json)) {
              if (acc === '') return `-(${rhs})`;
              if (rhs.startsWith('-')) return `${acc} - (${rhs})`;
            }
            if (acc === '') return `-${rhs}`;
            if (rhs.startsWith('+')) return `${acc} - ${rhs.substring(1)}`;
            if (rhs.startsWith('-')) return `${acc} + ${rhs.substring(1)}`;
            return `${acc} - ${rhs}`;
          }
          // A reading below zero after the first term keeps its sign:
          // `20 degC + (-5 degC)`, as `20 degC - 5 degC` is a difference
          const term = serialize(x, 10);
          if (acc !== '' && term.startsWith('-') && isOffsetReadingJson(x.json))
            return `${acc} + (${term})`;
          return joinAdd(acc, term);
        }, '') ?? ''
      );
    },
    11,
  ],
  Negate: [
    (expr_, serialize) => {
      const expr = expr_ as FnExpr;
      const base = serialize(expr.op1, 14);
      // Always wrap the base in parentheses if power to avoid ambiguity,
      // i.e. -3^2 -> -(3^2)
      const op = expr.op1?.operator;
      if (op === 'Power' || op === 'Square') return `-(${base})`;
      // The negation of a temperature reading on a scale with an offset is
      // not the reading below zero `-5 degC`: `-(5 degC)`.
      if (op === 'Quantity' && isOffsetReadingJson(expr.op1.json))
        return `-(${base})`;
      return `-${base}`;
    },
    14,
  ],
  Subtract: [
    (expr_, serialize) => {
      const expr = expr_ as FnExpr;
      return (
        expr.ops.reduce((acc, x) => {
          const rhs = serialize(x, 10);
          if (acc === '') return rhs;
          if (rhs.startsWith('-')) return `${acc} - (${rhs})`;
          return `${acc} - ${rhs}`;
        }, '') ?? ''
      );
    },
    11,
  ],
  Multiply: [
    (expr_, serialize) => {
      const expr = expr_ as FnExpr;
      if (expr.nops === 2) {
        const op1 = expr.op1;
        if (isNumber(op1)) {
          const lhs = op1.numericValue;
          if (typeof lhs !== 'number' && lhs.isComplex) {
            joinMul(
              serialize(expr.op2, 12),
              joinAdd(lhs.re.toString(), `${lhs.im}i`)
            );
          }

          const rhs = expr.op2;
          if (
            isSymbol(rhs) ||
            rhs.operator === 'Power' ||
            rhs.operator === 'Square' ||
            typeof FUNCTIONS[rhs.operator] === 'string'
          ) {
            if (isRational(lhs) && lhs[0] === 1) {
              const den = lhs[1];
              return `${serialize(rhs, 12)}/${den}`;
            }
          }

          return joinMul(serialize(expr.op1, 12), serialize(expr.op2, 12));
        }
      }
      // A nested right product may change the axes of the result.
      return expr.ops.reduce(
        (acc, x, i) =>
          joinMul(acc, serialize(x, i && x.operator === 'Multiply' ? 13 : 12)),
        ''
      );
    },
    12,
  ],
  Divide: ['/', 13],
  Power: [
    (expr_, serialize, options) => {
      const expr = expr_ as FnExpr;
      const exponent = serialize(expr.op2, 14);
      // `x^1` prints as its base. The base is serialized at the precedence
      // of `Power`, so that a base with a lower precedence keeps its
      // parentheses in a product: `(a + b) * c`, not `a + b * c`.
      if (exponent === '1') return serialize(expr.op1, 15);
      // An EXACT half: `Power(2, 0.5)` is a float power, printed as one
      // (the LaTeX and the JSON keep it too), and its value is a float.
      if (exponent === '(1/2)' || exponent === '1/2')
        return `${callName('Sqrt', 'sqrt', options)}(${serialize(expr.op1)})`;
      if (exponent === '-1/2' || exponent === '(-1/2)')
        return `1 / ${callName('Sqrt', 'sqrt', options)}(${serialize(expr.op1)})`;
      const base = serializePowerBase(expr.op1, serialize);
      // Wrap the exponent in parentheses if longer than 1 character
      if (exponent.length === 1) return `${base}^${exponent}`;
      return `${base}^${wrap(exponent)}`;
    },
    15,
  ],
  // Comparison spellings follow Epsil's equality ladder: `==` is arithmetic
  // equality (`Equal`), `===` is structural sameness (`Same`), and the
  // identity prover (`IdenticallyEqual`) has NO operator spelling — it
  // renders in call form, like Epsil, because the equivalence glyphs' bar
  // counts cross the `=`-run lengths and invite wrong-tier transliteration
  // (see the ruling note in `src/epsil/operators.ts`). Until 2026-08-13
  // `Equal` printed as `===` and `NotEqual` as `!==` (a JS-flavored choice
  // that predates Epsil), which collided with Epsil, where `===` parses as
  // `Same`.
  Equal: ['==', 8],
  NotEqual: ['!=', 8],
  ApproxEqual: ['~=', 8],
  NotApproxEqual: ['!~=', 8],
  Same: ['===', 8],
  LessEqual: ['<=', 9],
  GreaterEqual: ['>=', 9],
  Less: ['<', 9],
  Greater: ['>', 9],
  And: ['&&', 4],
  Or: ['||', 3],
  Not: ['!', 14], // Unary operator
};

// Null-prototype: these tables are indexed by a SYMBOL NAME, which is
// arbitrary user text. A plain object literal inherits `Object.prototype`, so
// a name such as `toString`, `constructor` or `valueOf` reads the inherited
// member instead of missing — and since that value is a truthy function, the
// serializer returned it as the symbol's rendering
// (`ce.box('toString').toString()` printed `function toString() { [native
// code] }`).
const FUNCTIONS: Record<
  string,
  | string
  | ((
      expr: Expression,
      serialize: AsciiMathSerializer,
      options?: Partial<AsciiMathOptions>
    ) => string)
> = {
  __proto__: null as never,
  Abs: (expr: Expression, serialize) => `|${serialize((expr as FnExpr).op1)}|`,
  Norm: (expr: Expression, serialize) =>
    `||${serialize((expr as FnExpr).op1)}||`,

  // The dense-output table of an `InterpolatingFunction` (see
  // `NDSolveFunction`) is elided: only the covered interval and the applied
  // argument are displayed. (The LaTeX serializer elides identically; the
  // full table is carried by MathJSON.)
  InterpolatingFunction: (expr: Expression, serialize) => {
    const fn = expr as FnExpr;
    const data = fn.op1 as FnExpr;
    let domain = '';
    if (data.operator === 'List' && data.nops > 0) {
      const first = data.ops[0] as FnExpr;
      const last = data.ops[data.nops - 1] as FnExpr;
      const x0 = first.ops?.[0]?.re;
      const xl = last.ops?.[0]?.re;
      const hl = last.ops?.[1]?.re;
      if (
        Number.isFinite(x0) &&
        xl !== undefined &&
        hl !== undefined &&
        Number.isFinite(xl + hl)
      )
        domain = `[${Math.round(x0 * 1e6) / 1e6}, ${Math.round((xl + hl) * 1e6) / 1e6}]`;
    }
    const arg = fn.nops > 1 ? `(${serialize(fn.ops[1])})` : '';
    return `InterpolatingFunction_${domain}${arg}`;
  },

  // Trigonometric functions
  Sin: 'sin',
  Cos: 'cos',
  Tan: 'tan',
  Sec: 'sec',
  Csc: 'csc',
  Cot: 'cot',

  // Inverse trigonometric functions
  Arcsin: 'arcsin',
  Arccos: 'arccos',
  Arctan: 'arctan',
  Arcsec: 'arcsec',
  Arccsc: 'arccsc',
  Arccot: 'arccot',

  // Hyperbolic functions
  Sinh: 'sinh',
  Cosh: 'cosh',
  Tanh: 'tanh',
  Sech: 'sech',
  Csch: 'csch',
  Coth: 'coth',

  // Inverse hyperbolic functions (ISO 80000-2 standard names)
  Arsinh: 'arsinh',
  Arcosh: 'arcosh',
  Artanh: 'artanh',
  Arsech: 'arsech',
  Arcsch: 'arcsch',
  Arcoth: 'arcoth',

  Ceil: 'ceil', // also: (expr, serialize) => `|~${serialize(expr.op1)}~|`,
  Exp: 'exp',
  // The postfix `!` binds tighter than every infix operator, so an operand
  // that is not printed as a single unit is wrapped: `(5/2)!`, `(x/2)!` and
  // `(-3)!`, not `5/2!` (read as 5/(2!)) or `1/2 * x!`. A single unit is a
  // name (`n`, `i`), an unsigned decimal number (`5`, `2.5`; `1e+30` is
  // wrapped, since its `+` reads as an addition) or one call (`sin(x)`).
  Factorial: (expr, serialize) => {
    const s = serialize((expr as FnExpr).op1, 12);
    const atomic =
      /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ||
      /^\d+(\.\d+)?$/.test(s) ||
      isSingleCall(s);
    return atomic ? `${s}!` : `${wrap(s)}!`;
  },
  Floor: 'floor', // also: (expr, serialize) => `|__${serialize(expr.op1)}__|`,
  Log: 'log',
  Ln: 'ln',
  Log10: 'log10',
  Sqrt: 'sqrt',
  Root: (expr_, serialize, options) => {
    const expr = expr_ as FnExpr;
    const x = expr.op1;
    const n = expr.op2;
    // An EXACT 2: `Root(2, 2.0)` (the parse of `\sqrt[2.0]{2}`) is a float
    // root, printed as one.
    if (isNumber(n) && n.isExact && n.isSame(2))
      return `${callName('Sqrt', 'sqrt', options)}${wrap(serialize(x))}`;
    return `root${wrap(serialize(n))}${wrap(serialize(x))}`;
  },
  Square: (expr, serialize) =>
    `${serializePowerBase((expr as FnExpr).op1, serialize)}^2`,

  Det: 'det',
  Dim: 'dim',
  Mod: 'mod',

  Quantity: (expr_, serialize, options) => {
    const expr = expr_ as FnExpr;
    const unit = unitToString(expr.op2, serialize, options);
    const magnitude = serialize(expr.op1);
    // A unit that Epsil cannot read after a number is written in a call.
    if (!canFollowNumber(expr.op2))
      return quantityCall(magnitude, unit, options);
    // A Measurement is parenthesised so that the unit applies to the whole
    // measurement: `(5.1 ± 0.2) cm`.
    if (isFunction(expr.op1, 'Measurement')) return `(${magnitude}) ${unit}`;
    // Epsil reads a unit only after a decimal number, and the unit applies to
    // that number alone: `pi m` is an error, and `205/9 degC` is 205 divided
    // by `9 degC`. Any other magnitude is written in a call.
    if (!/^-?\d+(\.\d+)?(e[+-]?\d+)?$/.test(magnitude))
      return quantityCall(magnitude, unit, options);
    return `${magnitude} ${unit}`;
  },

  GCD: 'gcd',
  LCM: 'lcm',
  Lub: 'lub',
  Glb: 'glb',
  Max: 'max',
  Min: 'min',

  // Indexed sequence `\{a_n\}_{n=1}^{\infty}` → `{a_n : n = 1..oo}`. The term
  // is held in call form (`["a_", "n"]`); render that back as `a_n` for
  // readability, and drop the upper bound when absent.
  IndexedSequence: (expr_, serialize) => {
    const expr = expr_ as FnExpr;
    const t = expr.op1;
    const term =
      isFunction(t) &&
      t.operator.length > 1 &&
      t.operator.endsWith('_') &&
      t.nops === 1
        ? `${t.operator.slice(0, -1)}_${serialize(t.op1)}`
        : serialize(t);
    const index = serialize(expr.op2);
    const lower = serialize(expr.op3);
    const upper = expr.ops[3] ? serialize(expr.ops[3]) : '';
    return `{${term} : ${index} = ${lower}..${upper}}`;
  },

  Measurement: (expr_, serialize, options) => {
    const [lhs, rhs] = (expr_ as FnExpr).ops;
    if (!rhs) return serialize(lhs);
    // Physics significant-figures display when both operands are plain numbers;
    // exact/symbolic operands fall through to lossless serialization (mirrors
    // the LaTeX `Measurement` serializer).
    const v = machineValue(lhs.json);
    const e = machineValue(rhs.json);
    if (
      v !== null &&
      e !== null &&
      Number.isFinite(v) &&
      Number.isFinite(e) &&
      e > 0
    ) {
      const { value, error } = roundMeasurementForDisplay(
        v,
        e,
        options?.digits
      );
      return `${value} ± ${error}`;
    }
    return `${serialize(lhs)} ± ${serialize(rhs)}`;
  },

  Sum: (expr: Expression, serialize) => bigOp(expr, 'sum', serialize),
  Product: (expr: Expression, serialize) => bigOp(expr, 'prod', serialize),
  Integrate: (expr: Expression, serialize, options) =>
    expr.isCanonical &&
    isFunction(expr) &&
    isFunctionForm('Integrate', expr.ops) &&
    // `Integrate(z, x, y)` is the double integral of `z`.
    (denotesFunction(expr.engine, expr.op1) ||
      !expr.ops.every((x) => isSymbol(x)))
      ? `${callName('Integrate', 'Integrate', options)}(${expr.ops.map((op) => serialize(op)).join(', ')})`
      : bigOp(expr, 'int', serialize),
  Limit: (expr_: Expression, serialize, options) => {
    const expr = expr_ as FnExpr;
    if (!expr.isCanonical || isSlot(expr.op1) || isWaitingCall(expr_))
      return `${callName('Limit', 'Limit', options)}(${expr.ops.map((op) => serialize(op)).join(', ')})`;
    const [fn, val] = expr.ops;

    if (isFunction(fn, 'Function')) {
      // The operands of a `Function` are the body, then the parameters, so
      // the parameters start at index 1 (CE-161: index 2 dropped the
      // variable, which printed `lim_(a)` instead of `lim_(x -> a)`).
      const args = fn.ops.slice(1);
      const body = fn.op1 ?? fn;
      let arg: Expression | null = null;
      if (args.length === 1) arg = args[0];
      return arg
        ? `lim_(${serialize(arg)} -> ${serialize(val)}) ${serialize(body)}`
        : `lim_(${serialize(val)}) ${serialize(body)}`;
    } else if (isSymbol(fn)) {
      return `lim_(x -> ${serialize(val)}) ${serialize(fn)}(x)`;
    }

    return `${callName('Limit', 'Limit', options)}(${expr.ops.map((op) => serialize(op)).join(', ')})`;
  },

  // Note: use ops[0], not op1 because op1 is "Nothing" when empty, and
  // we need to correctly handle `["Delimiter"]`
  Delimiter: (expr_: Expression, serialize) => {
    const expr = expr_ as FnExpr;
    const delimStr = isString(expr.ops[1]) ? expr.ops[1].string : undefined;
    return delimiter(expr.ops[0], delimStr, serialize);
  },
  Sequence: (expr_: Expression, serialize) => {
    const expr = expr_ as FnExpr;
    // An empty `Sequence` is spelled by its name: an empty string would
    // not show it. A canonical list or call splices it out first, so
    // `[1, Sequence(), 2]` prints `[1,2]`.
    if (expr.nops === 0) return 'Sequence()';
    return expr.ops.map((x) => serialize(x)).join(' ');
  },

  List: (expr_: Expression, serialize) => {
    const expr = expr_ as FnExpr;
    return `[${expr.ops.map((x) => serialize(x))}]`;
  },
  // A dictionary prints as its literal form — `{"key" -> value, …}`, and
  // `{->}` when empty (the spelling that parses back as an empty dictionary
  // rather than an empty block) — instead of falling through to the raw
  // MathJSON fallback at the bottom of `toAsciiMath`. Two shapes reach this
  // handler: a boxed dictionary (kind `dictionary`, with `entries`), and a
  // raw `["Dictionary", ["KeyValuePair", …], …]` function expression that
  // was never re-boxed (non-canonical input).
  Dictionary: (expr, serialize, options) => {
    const separator = options?.epsilLiterals ? ': ' : ' -> ';
    // A string or symbol key gets exactly ONE layer of quoting, applied
    // here; every other key shape prints via `serialize()` UNWRAPPED —
    // routing it through `serialize()` and then quoting the result would
    // double-quote a multi-character symbol (`serializeSymbol` already
    // quotes those) and would mislabel a numeric key as a string key.
    const quoteKey = (k: string) =>
      `"${escapeStringLiteral(k, options?.epsilLiterals)}"`;
    const entries: string[] = [];
    if (isDictionary(expr)) {
      for (const [k, v] of expr.entries)
        entries.push(`${quoteKey(k)}${separator}${serialize(v)}`);
    } else if (isFunction(expr)) {
      for (const kv of expr.ops) {
        // A raw dictionary may still contain merge entries
        // (`{...defaults, "k" -> v}`): `Spread` is lowered away at
        // canonicalization, so it only appears here, on the raw route.
        if (isFunction(kv) && kv.operator === 'Spread' && kv.nops === 1) {
          entries.push(`...${serialize(kv.op1)}`);
        } else if (isFunction(kv) && kv.nops === 2) {
          const k = isString(kv.op1)
            ? quoteKey(kv.op1.string)
            : isSymbol(kv.op1)
              ? quoteKey(kv.op1.symbol)
              : serialize(kv.op1);
          entries.push(`${k}${separator}${serialize(kv.op2)}`);
        } else {
          // Not a well-formed entry: print it honestly rather than
          // casting it into a pair shape it does not have.
          entries.push(serialize(kv));
        }
      }
    }
    if (entries.length === 0 && !options?.epsilLiterals) return '{->}';
    return `{${entries.join(', ')}}`;
  },
  Single: (expr_: Expression, serialize) => {
    const expr = expr_ as FnExpr;
    return `(${expr.ops.map((x) => serialize(x)).join(', ')})`;
  },
  Pair: (expr_: Expression, serialize) => {
    const expr = expr_ as FnExpr;
    return `(${expr.ops.map((x) => serialize(x)).join(', ')})`;
  },
  Triple: (expr_: Expression, serialize) => {
    const expr = expr_ as FnExpr;
    return `(${expr.ops.map((x) => serialize(x)).join(', ')})`;
  },
  Tuple: (expr_: Expression, serialize) => {
    const expr = expr_ as FnExpr;
    return `(${expr.ops.map((x) => serialize(x)).join(', ')})`;
  },

  Block: (expr_: Expression, serialize) => {
    const expr = expr_ as FnExpr;
    if (expr.nops === 0) return '{}';
    if (expr.nops === 1) return `{${serialize(expr.op1)}}`;
    return `{    ${expr.ops.map((x) => serialize(x)).join(';\n     ')}\n    }`;
  },

  EvaluateAt: (expr_: Expression, serialize) => {
    const expr = expr_ as FnExpr;
    // Output f|_(...)
    const f = expr.op1;
    const args = expr.ops.slice(1);
    if (args.length === 0) return serialize(f);
    if (args.length === 1) return `(${serialize(f)})|_(${serialize(args[0])})`;
    if (args.length === 2)
      return `(${serialize(f)})|_(${serialize(args[0])})^(${serialize(
        args[1]
      )})`;
    return `(${serialize(f)})|_(${args.map((x) => serialize(x)).join(', ')})`;
  },

  Function: (expr_: Expression, serialize, options) => {
    const expr = expr_ as FnExpr;
    const args = expr.ops.slice(1);

    // Drop type annotations (`["Typed", x, type]` -> `x`) from parameters and
    // the return-type marker on body statements (design §8).
    const unwrap = (x: Expression): Expression =>
      isFunction(x, 'Typed') ? x.op1 : x;

    // A parameter with a default value (`["Optional", k, 2]`) is written
    // `k = 2`, as in Epsil.
    const serializedArgs = () =>
      args
        .map((x) =>
          isFunction(x, 'Optional')
            ? `${serialize(unwrap(x.op1))} = ${serialize(x.op2)}`
            : serialize(unwrap(x))
        )
        .join(', ');

    if (isFunction(expr.op1, 'Block')) {
      if (expr.op1.nops === 0) return `(${serializedArgs()}) => {}`;
      if (expr.op1.nops === 1) {
        // If there is a single argument and it's _1, we can use _ instead,
        // unless the body already mentions `_`: an enclosing literal's
        // parameter, which the rename would make indistinguishable from this
        // one (`(_) => Apply((_) => _ + _, 2)` for an inner `_1 + _`).
        // The rename is a spelling of the printer (`options.symbols`), not a
        // substitution: `subs({ _1: '_' })` boxed the symbol `_` in the
        // current scope, so printing the literal declared `_` in the caller's
        // scope (ROADMAP CE-416).
        if (
          args.length === 1 &&
          isSymbol(args[0], '_1') &&
          !expr.op1.symbols.includes('_')
        ) {
          return `(_) => ${toAsciiMath(unwrap(expr.op1.op1), {
            ...options,
            symbols: { ...options?.symbols, _1: '_' },
          })}`;
        }
        return `(${serializedArgs()}) => ${serialize(unwrap(expr.op1.op1))}`;
      }
      return `(${serializedArgs()}) => {\n    ${expr.op1.ops
        .map((x) => serialize(unwrap(x)))
        .join(';\n     ')}\n}`;
    }
    return `(${serializedArgs()}) => ${serialize(unwrap(expr.op1))}`;
  },

  Domain: (expr: Expression) => JSON.stringify(expr.json),
  Error: (expr_: Expression, serialize) => {
    const expr = expr_ as FnExpr;
    // The `ErrorTrace` breadcrumb (design §2a) is provenance DATA, reachable
    // via `.ops`/`errorFrames()`; it is deliberately not rendered — an error
    // reads the same whether or not it bubbled.
    const ops = errorOpsWithoutTrace(expr);
    // …with ONE exception: an element-wise (broadcast) entry is not provenance
    // but the reason the error exists at all — a function mapped over a
    // collection argument is otherwise invisible, and the failure it produces
    // is unreadable without it. Rendered in the `where` position.
    // Built as a list of already-serialized arguments rather than a pre-comma'd
    // suffix, so an empty operand list cannot produce a leading `Error(, …)`.
    const parts: string[] =
      ops.length === 2 && isString(ops[0])
        ? [`"${ops[0].string}"`, serialize(ops[1])]
        : ops.map((x) => serialize(x));
    parts.push(
      ...broadcastFrames(expr).map(
        (f) => `"${broadcastContextMessage(f.operator, f.length, f.index)}"`
      )
    );
    return `Error(${parts.join(', ')})`;
  },
  LatexString: (expr_: Expression) => {
    const expr = expr_ as FnExpr;
    return `"${isString(expr.op1) ? expr.op1.string : ''}"`;
  },
};

function bigOp(
  expr: Expression,
  op: string,
  serialize: AsciiMathSerializer
): string {
  if (!isFunction(expr)) return `${op}()`;
  const [fn, ...limits] = expr.ops;

  const indexes: Expression[] = [];
  let body: string;

  let args: ReadonlyArray<Expression> = [];

  if (isFunction(fn, 'Function')) {
    args = fn.ops.slice(1);
    const b = fn.op1 ?? fn;
    // A block of several statements is printed whole: its value is not the
    // value of its first statement.
    if (isFunction(b, 'Block') && b.nops === 1) body = serialize(b.op1);
    else body = serialize(b);
  } else if (fn) {
    // Handle symbols and general expressions (e.g., Multiply, Add)
    args = [];
    body = serialize(fn);
  } else {
    return `${op}()`;
  }

  let result = op;

  for (const limit of limits) {
    if (
      !['Range', 'Tuple', 'Pair', 'Single', 'Limits'].includes(limit.operator)
    )
      continue;
    if (!isFunction(limit)) continue;
    if (limit.nops === 0) continue;
    if (limit.nops === 2) {
      if (isSymbol(limit.op1) && limit.op1.symbol) {
        // ["Integrate", ["Tuple", "x", 1]]
        if (limit.op1.symbol !== 'Nothing') indexes.push(limit.op1);
        if (!isSymbol(limit.op2, 'Nothing')) {
          if (op === 'int') result += `_${wrap(serialize(limit.op2))}`;
          else
            result += '_' + wrap(`${limit.op1.symbol}=${serialize(limit.op2)}`);
        }
      } else {
        // ["Integrate", ["Tuple", 1, 2]]
        if (!isSymbol(limit.op1, 'Nothing'))
          result += `_${wrap(serialize(limit.op1))}`;
        if (!isSymbol(limit.op2, 'Nothing'))
          result += `^${wrap(serialize(limit.op2))}`;
      }
    } else if (limit.nops === 3) {
      let index = '';
      if (!isSymbol(limit.op1, 'Nothing')) {
        indexes.push(limit.op1);
        index = isSymbol(limit.op1) ? limit.op1.symbol : '';
      }
      const start = !isSymbol(limit.op2, 'Nothing') ? limit.op2 : null;
      const end = !isSymbol(limit.op3, 'Nothing') ? limit.op3 : null;

      if (start) {
        if (op === 'int' || !index) result += `_${wrap(serialize(start))}`;
        else result += '_' + wrap(`${index}=${serialize(start)}`);
      } else if (op !== 'int' && index) {
        // No lower bound: the subscript is the index alone. With no index
        // either (`\sum^{10} f`), there is no subscript.
        result += `_${wrap(serialize(limit.op1))}`;
      }
      if (end) result += `^${wrap(serialize(end))}`;
    }
  }

  if (op === 'int') {
    // The first limit is the outermost integral, and the differentials are
    // written innermost first, as in LaTeX: `Integrate(f, y, x)` is
    // `int(f dx dy)`. The variable of a differential is the variable of its
    // limit, because the parameters of an integrand `Function` can be in
    // another order than the limits (the evaluation matches them by name).
    // A limit can also be a bare variable, in a non-canonical integral
    // (`Integrate(f, y, x)`). A limit without a variable
    // (`Limits(Nothing, 0, 1)`, `Tuple(0, 1)`) uses the parameter at its
    // position, as the LaTeX serializer does. An integral with no limit (the
    // canonical form drops a limit that it does not recognize, such as the
    // four elements of `Tuple(x, 0, 1, 5)`) gets one differential for each
    // parameter of its integrand, so `int(x^2 dx)` still names its
    // variable. An integrand that is not a `Function` gets no differentials.
    const variables =
      args.length === 0
        ? []
        : limits.length === 0
          ? [...args]
          : limits.map((limit, i) => {
              if (isSymbol(limit) && limit.symbol !== 'Nothing') return limit;
              if (
                isFunction(limit) &&
                limit.nops >= 2 &&
                isSymbol(limit.op1) &&
                limit.op1.symbol !== 'Nothing'
              )
                return limit.op1;
              return args[i];
            });
    result += wrap(
      body +
        variables
          .filter((x) => x !== undefined)
          .reverse()
          .map((x) => ` d${serialize(x)}`)
          .join(' ')
    );
  } else {
    result += wrap(body);
  }

  return result;
}

function delimiter(
  expr: Expression | undefined,
  delimiter: string | undefined,
  serialize: AsciiMathSerializer
) {
  if (!delimiter) delimiter = '(,)';
  let separator = '';
  let open = '';
  let close = '';
  if (delimiter.length === 1) separator = delimiter;
  if (delimiter.length === 2) {
    open = delimiter[0];
    close = delimiter[1];
  }
  if (delimiter.length === 3) {
    open = delimiter[0];
    separator = delimiter[1];
    close = delimiter[2];
  }

  if (!expr) return `${open}${close}`;

  let items: ReadonlyArray<Expression> = [expr];
  if (isFunction(expr, 'Sequence')) items = expr.ops;

  return `${open}${items.map((x) => serialize(x)).join(separator)}${close}`;
}

/**
 * Whether `s` is a single parenthesized group, i.e. its leading `(` is closed
 * by its trailing `)`.
 *
 * A `/^\(.+\)$/` test is not enough: `(x + 1) * (x^2 - 1)` starts with `(` and
 * ends with `)` yet is two groups joined by an operator. Treating it as already
 * wrapped dropped the parentheses a lower-precedence context needed, so
 * `Divide(1, (x+1)(x^2-1))` printed as `1 / (x + 1) * (x^2 - 1)` — which reads
 * back as `(1/(x+1))·(x^2-1)`.
 */
function isParenthesizedGroup(s: string): boolean {
  if (s.length < 2 || !s.startsWith('(') || !s.endsWith(')')) return false;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth += 1;
    else if (s[i] === ')') {
      depth -= 1;
      // The opening parenthesis closed before the end: not a single group.
      if (depth === 0 && i < s.length - 1) return false;
    }
  }
  return depth === 0;
}

/**
 * The precedence of `a..b`. Epsil's `..` binds tighter than a comparison and
 * more loosely than a sum, so `1..n - 1` is `Range(1, n - 1, 1)`. A sum and a
 * comparison both serialize their operands at the precedence 10, and a range
 * operand of a sum must be wrapped (`1 + (1..3)`, not `(1 + 1)..3`), so a
 * range takes the precedence of `<` (9): it is also wrapped as an operand of
 * a comparison, `(1..3) < 2`, which Epsil reads the same.
 */
const RANGE_PRECEDENCE = 9;

/**
 * A `Range` with the exact integer step 1 as Epsil writes it, `a..b`, or
 * `undefined` for any other `Range`, which prints as a call.
 *
 * Epsil reads `a..b` as `Range(a, b, 1)`, so the text reads back as the same
 * range. `Range(a, b)` with no step counts toward `b` in either direction,
 * and a range with another step has no infix spelling: Epsil writes both as
 * calls (`src/epsil/serialize-epsil.ts`, `isAscendingRange`).
 */
function serializeAscendingRange(
  expr: FnExpr,
  serialize: AsciiMathSerializer
): string | undefined {
  if (expr.nops !== 3) return undefined;
  const step = expr.ops[2];
  if (!isNumber(step) || !step.isExact || step.numericValue !== 1)
    return undefined;
  const bound = (x: Expression) => serialize(x, RANGE_PRECEDENCE + 1);
  // Epsil lexes `..` together with an operator character next to it as one
  // unknown operator (`!..`, `..-`, `..~`). So a start that does not end in
  // a word character or a closing bracket, and an end that does not start
  // with a word character or an opening bracket, are wrapped: `(n!)..50`,
  // `-2..(-n)`. A leading `+` of the end, which does not change the value,
  // is dropped first: `1..oo`, not `1..(+oo)`.
  let start = bound(expr.ops[0]);
  if (!/[\p{L}\p{N}_)\]}"]$/u.test(start)) start = `(${start})`;
  let end = bound(expr.ops[1]);
  if (end.startsWith('+')) end = end.slice(1);
  if (!/^[\p{L}\p{N}_([{"]/u.test(end)) end = `(${end})`;
  return `${start}..${end}`;
}

/**
 * Whether `s` is one function call, `name(...)`, whose opening parenthesis is
 * closed by its trailing `)`: `sin(x)` is, `f(a) + g(b)` is not.
 */
function isSingleCall(s: string): boolean {
  const m = /^[A-Za-z_][A-Za-z0-9_]*\(/.exec(s);
  return m !== null && isParenthesizedGroup(s.slice(m[0].length - 1));
}

/**
 * Serialize the base of a power (`Power` or `Square`) so that the exponent
 * applies to the whole base.
 *
 * The base is serialized at a precedence above the precedence of `Power`
 * (15), so the result of any operator is wrapped. This matters for a base
 * that is itself a power: `^` is right-associative, so `t^2^(-3/10)` reads as
 * `t^(2^(-3/10))` and the base must print as `(t^2)^(-3/10)`.
 *
 * Other bases also need parentheses:
 * - a base that starts with a sign: `(-3)^2`, not `-3^2`;
 * - a factorial: `(n!)^2`, because `n!^2` lexes `!^` as one operator;
 * - a number literal that is not an unsigned integer or decimal, or one call
 *   such as `sqrt(2)`: its string has an operator in it (`3/4`, `2sqrt(3)`,
 *   `2i`, `1e+30`), so `3/4^x` would read as `3/(4^x)`;
 * - the output of a function handler that is not one unit, i.e. that has a
 *   space, `^`, `_`, `/`, `*` or `+` outside of brackets and quotes:
 *   `(5 m)^2`, `(x {0 < x})^2`, `(sum_(n=1)^(10)(n))^2`, `(x^3)^2` for a
 *   `Square` base.
 */
function serializePowerBase(
  base: Expression,
  serialize: AsciiMathSerializer
): string {
  const result = serialize(base, 16);
  if (isParenthesizedGroup(result)) return result;
  // A name, including a wildcard name such as `_x`
  if (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(result)) return result;
  if (isNumber(base)) {
    if (/^(\d+(\.\d+)?|NaN)$/.test(result) || isSingleCall(result))
      return result;
    return `(${result})`;
  }
  if (
    result.startsWith('-') ||
    result.startsWith('+') ||
    result.endsWith('!') ||
    hasTopLevelInfix(result)
  )
    return `(${result})`;
  return result;
}

/**
 * Whether `s` has a space or one of the characters `^ _ / * +` outside of
 * brackets (`()`, `[]`, `{}`) and double-quoted strings. A string with such a
 * character is not one unit: `5 m`, `x {0 < x}`, `sum_(n=1)^(10)(n)`.
 */
function hasTopLevelInfix(s: string): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      if (c === '\\') i += 1;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') depth -= 1;
    else if (depth === 0 && ' ^_/*+'.includes(c)) return true;
  }
  return false;
}

function wrap(s: string, precedence = 0, target = -1): string {
  if (precedence > target && !isParenthesizedGroup(s)) return `(${s})`;
  return s;
}

/** Escape the content of a double-quoted string literal so the output parses
 * back to the same string. The escape set mirrors the sequences the Epsil
 * lexer decodes (`ESCAPED_CHARS`, `src/epsil/characters.ts`): backslash
 * first — escaping it last would corrupt the escapes already emitted — then
 * the double quote and the control characters that have a short spelling.
 */
export function escapeStringLiteral(s: string, epsil = false): string {
  const escaped = s
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\0/g, '\\0')
    .replace(/[\b]/g, '\\b')
    .replace(/\t/g, '\\t')
    .replace(/\n/g, '\\n')
    .replace(/\f/g, '\\f')
    .replace(/\r/g, '\\r');
  return epsil ? escaped.replace(/[{}]/g, '\\$&') : escaped;
}

export function serializeSymbol(
  symbol: string,
  options: Partial<AsciiMathOptions> = {}
): string {
  // Is there a custom definition for this symbol?
  // `Object.hasOwn` because this table comes from the CALLER: we cannot give
  // it a null prototype the way the built-in tables below have one, so a
  // caller's plain object would otherwise answer for every inherited
  // `Object.prototype` member name.
  if (options.symbols && Object.hasOwn(options.symbols, symbol))
    return options.symbols[symbol];

  // Is there a default definition for this symbol?
  if (SYMBOLS[symbol]) return SYMBOLS[symbol];

  // Don't quote wildcards
  if (symbol.startsWith('_')) return symbol;

  if (FUNCTIONS[symbol] && typeof FUNCTIONS[symbol] === 'string')
    return FUNCTIONS[symbol];

  // Otherwise, quote the symbol if it's not a single character
  return symbol.length === 1 || options.bareSymbols ? symbol : `"${symbol}"`;
}

export function toAsciiMath(
  expr: Expression,
  options: Partial<AsciiMathOptions> = {},
  precedence = 0,
  printItem?: (x: Expression) => string
): string {
  if (expr === undefined) return '[undefined]';
  if (expr === null) return '[null]';

  //
  // A symbol?
  //
  if (isSymbol(expr)) {
    const closed = closedValue(expr);
    if (closed) return toAsciiMath(closed, options, precedence, printItem);
    // A symbol bound to a definition that a program made for a library name
    // (a parameter `Sin`) is written as its name, as a call of it is below,
    // not with the spelling of the library operator (`sin`). A spelling
    // that the caller gives for the name is used.
    if (options.symbols && Object.hasOwn(options.symbols, expr.symbol))
      return options.symbols[expr.symbol];
    if (namesProgramDefinitionOfLibraryName(expr))
      return options.bareSymbols ? expr.symbol : `"${expr.symbol}"`;
    const written = writtenName(expr.symbol);
    if (written !== expr.symbol)
      return options.bareSymbols ? written : `"${written}"`;
    return serializeSymbol(expr.symbol, options);
  }

  // Only walk values. A range in a held formula is part of its syntax.
  const container = printItem && holdsPrintedValues(expr);
  const serialize: AsciiMathSerializer = (x, p = 0) => {
    if (printItem) {
      if (container) return printItem(x);
      // The context of an error is syntax. Only its code holds values.
      if (
        isFunction(expr, 'Error') &&
        x === expr.op1 &&
        isFunction(x, 'ErrorCode')
      )
        return printItem(x);
    }
    return toAsciiMath(x, options, p);
  };

  //
  // A string ?
  //
  // A character prints exactly like the one-character string it denotes: the
  // two are the same value, and AsciiMath has no character literal to
  // distinguish them with.
  if (isString(expr) || isCharacter(expr)) {
    return `"${escapeStringLiteral(expr.string, options.epsilLiterals)}"`;
  }

  //
  // An object?
  //
  // Displays show contents (they were never round-trippable, so they need no
  // conversion option), in declared field order: `Person(name: "Alan", age:
  // 42)`. User data can now be cyclic, so the traversal takes the shared
  // value-walk cycle guard, keyed on the instance: re-entering an object that
  // is already being printed elides its contents as `Person(...)` instead of
  // recursing forever. Nothing here is memoized — the value is mutable.
  //
  if (isObject(expr)) {
    const guard = enterCycleQuery(expr, CycleQuery.ObjectSlots);
    if (guard === CYCLE_DETECTED) return `${expr.typeName}(...)`;
    try {
      const fields = [...expr._slots].map(
        ([key, value]) => `${key}: ${serialize(value)}`
      );
      return `${expr.typeName}(${fields.join(', ')})`;
    } finally {
      exitCycleQuery(expr, guard);
    }
  }

  //
  // A mutable array?
  //
  // An array of 16 cells or fewer prints as its constructor,
  // `arrayFrom([1, 2, 3], "integer<0..255>")`; a longer one as its type and
  // count, `array<integer<0..255>> of 64000`, and no cell of it is read
  // (spec section 8). An array that holds itself prints the type-and-count
  // form where it is reached again.
  //
  if (isMutableArray(expr)) {
    const count = expr.count;
    const summary = `${expr.type.toString()} of ${count}`;
    if (count > MAX_DISPLAYED_ARRAY_CELLS) return summary;
    const guard = enterCycleQuery(expr, CycleQuery.ObjectSlots);
    if (guard === CYCLE_DETECTED) return summary;
    try {
      const cells: string[] = [];
      for (let i = 0; i < count; i++) cells.push(serialize(expr._peek(i)));
      return `${callName('ArrayFrom', 'arrayFrom', options)}([${cells.join(', ')}], "${escapeStringLiteral(expr.cellType.toString(), options.epsilLiterals)}")`;
    } finally {
      exitCycleQuery(expr, guard);
    }
  }

  //
  // A number ?
  //
  if (isNumber(expr)) {
    const num = expr.numericValue;
    if (expr.isNaN) return serializeSymbol('NaN', options);
    if (expr.isFinite === false) {
      if (expr.isNegative !== true && expr.isPositive !== true)
        return serializeSymbol('ComplexInfinity', options);
      return serializeSymbol(
        expr.isNegative ? 'NegativeInfinity' : 'PositiveInfinity',
        options
      );
    }

    // It's either a plain number or a NumericValue...
    if (options.digits !== undefined) {
      if (typeof num === 'number')
        return serializeAsciiNumber(num, expr.isExact, options.digits);
      // Round real values only; leave complex values to their default form.
      if (!num.isComplex)
        return serializeAsciiNumber(
          num.bignumReAt(expr.engine.precision) ?? num.re,
          expr.isExact,
          options.digits
        );
    }
    if (typeof num === 'number') return num.toString();
    if (num.isComplex && options.complexFunction !== undefined)
      return nameRoots(
        `${options.complexFunction}(${complexPartsText(expr.engine, num).join(', ')})`,
        options
      );
    let text = nameRoots(num.toString(expr.engine.precision), options);
    // The `i` of `2i`, `3i/2` and `sqrt(2)/2 * i`
    if (num.isComplex && expr.engine.latexOptions.imaginaryUnit === 'j')
      text = text.replace(/i(?=(\/[\de+]+)?\)?$)/, 'j');
    // A literal with an operator in its text (`3/4`, `3i/2`, `sqrt(2) * i`) is
    // a product: `x / (3i/2)`.
    return /[/*]/.test(text) ? wrap(text, precedence, 12) : text;
  }

  //
  // A function expression (or tensor with operator)?
  //
  // Check operator (available on all expression types) for dispatch,
  // then use isFunction for narrowing to access .ops, .op1 etc.
  // A tensor value is a plain `List` `BoxedFunction` (_kind = 'function').
  //
  const fnExpr = isFunction(expr) ? expr : null;
  // A call bound to a definition that a program made for a library name (a
  // type of the program named `Square`, an Epsil function named `Sqrt`) is a
  // call of its name: the notation of the library operator (`2^2`) would
  // show another operator. A spelling that the caller gives for the name is
  // used.
  if (
    fnExpr &&
    !(options.operators && Object.hasOwn(options.operators, expr.operator)) &&
    !(options.functions && Object.hasOwn(options.functions, expr.operator)) &&
    callsProgramDefinitionOfLibraryName(fnExpr)
  )
    return `${expr.operator}(${fnExpr.ops.map((x) => serialize(x)).join(', ')})`;
  if (
    fnExpr &&
    expr.operator === 'Range' &&
    !(options.operators && Object.hasOwn(options.operators, 'Range')) &&
    !(options.functions && Object.hasOwn(options.functions, 'Range'))
  ) {
    const range = serializeAscendingRange(fnExpr, serialize);
    if (range !== undefined) return wrap(range, precedence, RANGE_PRECEDENCE);
  }
  // `Object.assign` onto a null-prototype target, not a spread into a fresh
  // object literal: a spread would rebuild an ordinary object and hand back
  // `Object.prototype`'s members for any head named after one, undoing the
  // guard the built-in table carries.
  const operators = options.operators
    ? Object.assign(Object.create(null), OPERATORS, options.operators)
    : OPERATORS;
  const [operator, precedence_] = operators[expr.operator] ?? [];
  if (operator && fnExpr) {
    // Go over each operands and convert them to ascii math
    let result = '';
    if (typeof operator === 'function') {
      result = operator(fnExpr, serialize, options);
    } else {
      // A prefix operator binds less tightly than a higher-precedence
      // context, so wrap it like any other operator result: the base of a
      // power `Not(p)` prints `(!p)^2`, not `!p^2`.
      if (fnExpr.nops === 1)
        return wrap(
          `${operator}${serialize(fnExpr.op1, precedence_ + 1)}`,
          precedence,
          precedence_
        );

      // A comparison operand of a comparison is parenthesized: without the
      // parentheses, `(x < y) == (y < x)` prints `x < y == y < x`, which
      // reads as the chain `x < y && y == y && y < x`, not as a comparison
      // of two truth values. The LaTeX and Epsil serializers use the same
      // rule.
      const chaining = CHAINABLE_COMPARISONS.has(expr.operator);
      result =
        fnExpr.ops
          .map((x) =>
            chaining && CHAINABLE_COMPARISONS.has(x.operator)
              ? `(${serialize(x)})`
              : serialize(x, precedence_ + 1)
          )
          .join(` ${operator} `) ?? '';
    }
    return wrap(result, precedence, precedence_);
  }
  // Same null-prototype merge as the operator table above.
  const functions = options.functions
    ? Object.assign(Object.create(null), FUNCTIONS, options.functions)
    : FUNCTIONS;
  const func = functions[expr.operator];
  if (typeof func === 'function') return func(expr, serialize, options);
  // For non-function expression types with operators (e.g., tensors like List),
  // fall through to JSON serialization if no matching function/operator handler
  if (fnExpr) {
    if (typeof func === 'string')
      return `${callName(expr.operator, func, options)}(${fnExpr.ops.map((x) => serialize(x)).join(', ') ?? ''})`;
    return `${callName(expr.operator, writtenName(expr.operator), options)}(${
      fnExpr.ops.map((x) => serialize(x)).join(', ') ?? ''
    })`;
  }

  return JSON.stringify(expr.json);
}

/** The children of these containers are values, even when they are lazy. */
function holdsPrintedValues(expr: Expression): boolean {
  if (isObject(expr) || isMutableArray(expr) || isDictionary(expr)) return true;
  if (!isFunction(expr)) return false;
  switch (expr.operator) {
    case 'List':
    case 'Tuple':
    case 'Pair':
    case 'Triple':
    case 'Single':
    case 'Set':
    case 'ErrorCode':
      return true;
  }
  if (isTagConstructor(expr.operatorDefinition)) return true;
  // A record declaration has a type but does not mint an operator.
  const body = expr.engine._typeRegistry[expr.operator]?.def;
  return (
    !expr.operatorDefinition &&
    typeof body === 'object' &&
    body.kind === 'record'
  );
}

function joinMul(lhs: string, rhs: string) {
  if (!lhs) return rhs;
  if (!rhs) return lhs;

  if (rhs.startsWith('-') || rhs.startsWith('+')) rhs = `(${rhs})`;

  // Is it a sequence of digits (integer) followed by a name or a group?
  // e.g. 2x, 3θ, 4(x + 1), etc.
  if (
    /^[-+]?\d+$/.test(lhs) &&
    (rhs.startsWith('(') || startsNameAfterNumber(lhs, rhs))
  )
    return lhs + rhs;
  return `${lhs} * ${rhs}`;
}

function joinAdd(lhs: string, rhs: string) {
  if (!lhs) return rhs;
  if (!rhs) return lhs;
  if (rhs.startsWith('-')) return `${lhs} - ${rhs.substring(1)}`;
  if (rhs.startsWith('+')) return `${lhs} + ${rhs.substring(1)}`;
  return `${lhs} + ${rhs}`;
}
