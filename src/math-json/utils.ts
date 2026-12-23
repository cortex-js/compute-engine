import type {
  MathJsonExpression,
  ExpressionObject,
  MathJsonAttributes,
  MathJsonFunctionObject,
  MathJsonSymbolObject,
  MathJsonNumberObject,
  MathJsonStringObject,
  MathJsonSymbol,
  MathJsonDictionaryObject,
  DictionaryValue,
} from './types.js';
import { numberListData } from './number-list.js';

export const MISSING: MathJsonExpression = ['Error', "'missing'"];

export function isNumberExpression(
  expr: MathJsonExpression | null
): expr is number | string | MathJsonNumberObject {
  if (typeof expr === 'number' || isNumberObject(expr)) return true;
  if (typeof expr === 'string' && matchesNumber(expr)) return true;
  return false;
}

export function isNumberObject(
  expr: MathJsonExpression | null
): expr is MathJsonNumberObject {
  return expr !== null && typeof expr === 'object' && 'num' in expr;
}

export function isSymbolObject(
  expr: MathJsonExpression | null
): expr is MathJsonSymbolObject {
  return expr !== null && typeof expr === 'object' && 'sym' in expr;
}

export function isStringObject(
  expr: MathJsonExpression | null
): expr is MathJsonStringObject {
  return expr !== null && typeof expr === 'object' && 'str' in expr;
}

export function isDictionaryObject(
  expr: MathJsonExpression | null
): expr is MathJsonDictionaryObject {
  return (
    expr !== null &&
    typeof expr === 'object' &&
    'dict' in expr &&
    typeof expr.dict === 'object' &&
    !Array.isArray(expr.dict) &&
    expr.dict !== null
  );
}

export function isFunctionObject(
  expr: MathJsonExpression | null
): expr is MathJsonFunctionObject {
  return (
    expr !== null &&
    typeof expr === 'object' &&
    'fn' in expr &&
    Array.isArray(expr.fn) &&
    expr.fn.length > 0 &&
    typeof expr.fn[0] === 'string'
  );
}

export function isExpressionObject(
  expr: MathJsonExpression | null
): expr is ExpressionObject {
  return (
    expr !== null &&
    typeof expr === 'object' &&
    ('fn' in expr || 'num' in expr || 'sym' in expr || 'str' in expr)
  );
}

/**
 * Returns true if `expr` has at least one recognized metadata property
 * with a non-undefined value.
 */
export function hasMetaData(
  expr: MathJsonExpression | null
): expr is ExpressionObject & Partial<MathJsonAttributes> {
  return (
    isExpressionObject(expr) &&
    ((expr as MathJsonAttributes).latex !== undefined ||
      (expr as MathJsonAttributes).wikidata !== undefined ||
      (expr as MathJsonAttributes).sourceOffsets !== undefined)
  );
}

/**  If expr is a string literal, return it.
 *
 * A string literal is a JSON string that begins and ends with
 * **U+0027 APOSTROPHE** : **`'`** or an object literal with a `str` key.
 */
export function stringValue(
  expr: MathJsonExpression | null | undefined
): string | null {
  if (expr === null || expr === undefined) return null;
  if (typeof expr === 'object' && 'str' in expr) return expr.str;
  if (typeof expr !== 'string') return null;
  if (expr.length >= 2 && expr.at(0) === "'" && expr.at(-1) === "'")
    return expr.substring(1, expr.length - 1);
  if (matchesNumber(expr) || matchesSymbol(expr)) return null;
  return expr;
}

/**
 * The operator of a function is symbol.
 *
 * Return an empty string if the expression is not a function.
 *
 * Examples:
 * * `["Negate", 5]`  -> `"Negate"`
 */
export function operator(
  expr: MathJsonExpression | null | undefined
): MathJsonSymbol {
  if (Array.isArray(expr)) return expr[0];

  if (expr === null || expr === undefined) return '';

  // Without building the elements of a long list of numbers.
  if (numberListData(expr) !== undefined) return 'List';
  if (isFunctionObject(expr)) return expr.fn[0];

  return '';
}

/**
 * Return the arguments of a function, or an empty array if not a function
 * or no arguments.
 */
export function operands(
  expr: MathJsonExpression | null | undefined
): ReadonlyArray<MathJsonExpression> {
  if (Array.isArray(expr)) return expr.slice(1) as MathJsonExpression[];
  if (expr !== undefined && isFunctionObject(expr)) return expr.fn.slice(1);

  return [];
}

/** Return the nth operand of a function expression */
export function operand(
  expr: MathJsonExpression | null,
  n: 1 | 2 | 3
): MathJsonExpression | null {
  if (Array.isArray(expr)) return expr[n] ?? null;

  if (expr === null || !isFunctionObject(expr)) return null;

  return expr.fn[n] ?? null;
}

export function nops(expr: MathJsonExpression | null | undefined): number {
  if (expr === null || expr === undefined) return 0;
  if (Array.isArray(expr)) return Math.max(0, expr.length - 1);
  const numbers = numberListData(expr);
  if (numbers !== undefined) return numbers.values.length;
  if (isFunctionObject(expr)) return Math.max(0, expr.fn.length - 1);
  return 0;
}

export function unhold(
  expr: MathJsonExpression | null
): MathJsonExpression | null {
  if (expr === null || expr === undefined) return null;
  if (operator(expr) === 'Hold') return operand(expr, 1);
  return expr;
}

export function symbol(
  expr: MathJsonExpression | null | undefined
): string | null {
  // Is it a symbol shorthand?
  if (typeof expr === 'string' && matchesSymbol(expr)) {
    if (expr.length >= 2 && expr.at(0) === '`' && expr.at(-1) === '`')
      return expr.slice(1, -1);
    return expr;
  }

  if (expr === null || expr === undefined) return null;

  if (isSymbolObject(expr)) return expr.sym;
  return null;
}

/**
 * True when `expr` is a temperature reading on a scale with an offset,
 * `["Quantity", 5, "degC"]` or `["Quantity", 41, "degF"]`. Its negation is
 * not the reading below zero (`-5 degC`), so a serializer writes the
 * negation with parentheses, `-(5 degC)`, which parses back to it.
 */
export function isOffsetReadingJson(
  expr: MathJsonExpression | null | undefined
): boolean {
  if (expr === undefined || operator(expr) !== 'Quantity') return false;
  const unit = symbol(operand(expr, 2));
  return unit === 'degC' || unit === 'degF';
}

function keyValuePair(
  expr: MathJsonExpression | null | undefined
): null | [key: string, value: MathJsonExpression] {
  const h = operator(expr);
  if (h === 'KeyValuePair' || h === 'Tuple' || h === 'Pair') {
    const [k, v] = operands(expr);
    const key = stringValue(k);
    if (!key) return null;
    return [key, v ?? 'Nothing'];
  }

  return null;
}

// Parse the expression either as:
// - a `Dictionary` expression
// - a `KeyValuePair` or `Tuple` expression
export function dictionaryFromExpression(
  expr: MathJsonExpression | null
): null | MathJsonDictionaryObject {
  if (expr === null) return null;

  if (isDictionaryObject(expr)) return expr as MathJsonDictionaryObject;

  // Is it a KeyValuePair or Tuple expression?
  const kv = keyValuePair(expr);
  if (kv)
    return {
      dict: { [kv[0]]: expressionToDictionaryValue(kv[1]) ?? 'Nothing' },
    } as unknown as MathJsonDictionaryObject;

  // Is it a Dictionary expression?
  if (operator(expr) === 'Dictionary') {
    const entries: [string, DictionaryValue][] = [];
    // `operands()` is already 0-based and head-stripped — iterate from the
    // first operand (the loop used to start at 1, silently dropping the first
    // dictionary entry).
    for (const op of operands(expr)) {
      const kv = keyValuePair(op);
      if (kv)
        entries.push([kv[0], expressionToDictionaryValue(kv[1]) ?? 'Nothing']);
    }

    // `Object.fromEntries()` defines data properties, including
    // `__proto__`; assignment to a plain object would invoke its inherited
    // setter and silently change the returned object's prototype instead.
    return {
      dict: Object.fromEntries(entries),
    } as unknown as MathJsonDictionaryObject;
  }

  return null;
}

export function dictionaryFromEntries(
  dict: Record<string, MathJsonExpression>
): MathJsonExpression {
  const entries: Record<string, unknown> = Object.fromEntries(
    Object.entries(dict).map(([k, v]) => [
      k,
      asDictionaryValue(jsValueToExpression(v)),
    ])
  );
  return { dict: entries } as MathJsonDictionaryObject;
}

/**
 * The value of a `{dict: …}` object for the MathJSON expression `expr`. In a
 * dictionary object a bare array is a LIST of values and a bare string is a
 * string, so a function expression is wrapped as `{fn: …}` and an absent
 * value is the symbol `Nothing` as `{sym: "Nothing"}`.
 */
function asDictionaryValue(
  expr: MathJsonExpression | null
): MathJsonExpression {
  if (expr === null) return { sym: 'Nothing' };
  if (Array.isArray(expr))
    return { fn: expr as [string, ...MathJsonExpression[]] };
  return expr;
}

function machineValueOfString(s: string): number {
  s = s
    .toLowerCase()
    .replace(/[nd]$/, '')
    .replace(/[\u0009-\u000d\u0020\u00a0]/g, '');

  if (s === 'nan') return NaN;
  if (/^(infinity|\+infinity|oo|\+oo)$/i.test(s)) return Infinity;
  if (/^(-infinity|-oo)$/.test(s)) return -Infinity;

  // Are there some repeating decimals?
  if (/\([0-9]+\)/.test(s)) {
    const [_, body, repeat, trail] = s.match(/(.+)\(([0-9]+)\)(.*)$/) ?? [];
    s = body + repeat.repeat(Math.ceil(16 / repeat.length)) + (trail ?? '');
  }
  // CAUTION: By using parseFloat, numbers with a precision greater than
  // machine range will be truncated. Numbers with an exponent outside of the
  // machine range will be returned as `Infinity` or `-Infinity`
  return parseFloat(s);
}

/**
 *  CAUTION: `machineValue()` will return a truncated value if the number
 *  has a precision outside of the machine range.
 */
export function machineValue(
  expr: MathJsonExpression | null | undefined
): number | null {
  if (typeof expr === 'number') return expr;

  if (typeof expr === 'string' && matchesNumber(expr))
    return machineValueOfString(expr);

  // Strictly, expr.num should be a string, but we allow it to be a number
  if (expr !== undefined && isNumberObject(expr)) return machineValue(expr.num);

  return null;
}

/**
 * Return a rational (numer over denom) representation of the expression,
 * if possible, `null` otherwise.
 *
 * The expression can be:
 * - Some symbols: "Infinity", "Half"...
 * - ["Power", d, -1]
 * - ["Power", n, 1]
 * - ["Divide", n, d]
 *
 * The denominator is always > 0.
 */
export function rationalValue(
  expr: MathJsonExpression | undefined | null
): [number, number] | null {
  if (expr === undefined || expr === null) return null;

  if (symbol(expr) === 'Half') return [1, 2];

  const h = operator(expr);
  if (!h) return null;

  let numer: number | null = null;
  let denom: number | null = null;

  if (h === 'Negate') {
    const r = rationalValue(operands(expr)[0]);
    if (r) return [-r[0], r[1]];
  }

  if (h === 'Rational' || h === 'Divide') {
    const [n, d] = operands(expr);
    numer = machineValue(n) ?? NaN;
    denom = machineValue(d) ?? NaN;
  }

  if (h === 'Power') {
    const [base, exp] = operands(expr);
    const exponent = machineValue(exp);
    if (exponent === 1) {
      numer = machineValue(base);
      denom = 1;
    } else if (exponent === -1) {
      numer = 1;
      denom = machineValue(base);
    }
  }

  if (h === 'Multiply') {
    const [op1, op2] = operands(expr);

    if (operator(op2) === 'Power') {
      const [op21, op22] = operands(op2);
      if (machineValue(op22) === -1) {
        numer = machineValue(op1);
        denom = machineValue(op21);
      }
    }
  }

  if (numer === null || denom === null) return null;

  if (Number.isInteger(numer) && Number.isInteger(denom)) return [numer, denom];

  return null;
}

/**
 * Apply a substitution to an expression.
 */
export function subs(
  expr: MathJsonExpression,
  s: { [symbol: string]: MathJsonExpression }
): MathJsonExpression {
  const sym = symbol(expr);
  if (sym && s[sym]) return s[sym];

  const h = operator(expr);
  if (h)
    return [
      subs(h, s) as MathJsonSymbol,
      ...operands(expr).map((x) => subs(x, s)),
    ];

  return expr;
}

/**
 * Apply a function to the arguments of a function and return an array of T
 */
export function mapArgs<T>(
  expr: MathJsonExpression,
  fn: (x: MathJsonExpression) => T
): T[] {
  let args: MathJsonExpression[] | null = null;
  if (Array.isArray(expr)) args = expr;
  if (isFunctionObject(expr)) args = expr.fn;
  if (args === null) return [];
  let i = 1;
  const result: T[] = [];
  while (i < args.length) {
    result.push(fn(args[i]));
    i += 1;
  }

  return result;
}

/**
 * Assuming that op is an associative operator, fold lhs or rhs
 * if either are the same operator.
 */
export function foldAssociativeOperator(
  op: string,
  lhs: MathJsonExpression,
  rhs: MathJsonExpression
): MathJsonExpression {
  const lhsName = operator(lhs);
  const rhsName = operator(rhs);

  if (lhsName === op && rhsName === op)
    return [op, ...operands(lhs), ...operands(rhs)];

  if (lhsName === op) return [op, ...operands(lhs), rhs];
  if (rhsName === op) return [op, lhs, ...operands(rhs)];
  return [op, lhs, rhs];
}

/** Return the elements of a sequence, or null if the expression is not a sequence. The sequence can be optionally enclosed by a`["Delimiter"]` expression  */
export function getSequence(
  expr: MathJsonExpression | null | undefined
): ReadonlyArray<MathJsonExpression> | null {
  if (expr === null || expr === undefined) return null;

  let h = operator(expr);
  if (h === 'Delimiter') {
    expr = operand(expr, 1);
    if (expr === null) return [];
    h = operator(expr);
    if (h !== 'Sequence') return [expr!];
  }

  if (h !== 'Sequence') return null;

  return operands(expr);
}

/** `Nothing` or the empty sequence (`["Sequence"]`) */
export function isEmptySequence(
  expr: MathJsonExpression | null | undefined
): expr is null | undefined {
  if (expr === null || expr === undefined) return true;
  if (expr === 'Nothing') return true;
  return operator(expr) === 'Sequence' && nops(expr) === 0;
}

export function missingIfEmpty(
  expr: MathJsonExpression | null | undefined
): MathJsonExpression {
  return isEmptySequence(expr) ? MISSING : expr;
}

function countFunctionLeaves(xs: MathJsonExpression[]): number {
  if (xs[0] === 'Square') {
    // Square is synonym with Power(..., 2)
    return countFunctionLeaves(xs.slice(1)) + 2;
  }
  return xs.reduce<number>((acc, x) => acc + countLeaves(x), 0);
}

/** The number of leaves (atomic expressions) in the expression */
export function countLeaves(expr: MathJsonExpression | null): number {
  if (expr === null) return 0;
  if (typeof expr === 'number' || typeof expr === 'string') return 1;
  if (isNumberExpression(expr) || isSymbolObject(expr) || isStringObject(expr))
    return 1;

  if (Array.isArray(expr)) return countFunctionLeaves(expr);
  if ('fn' in expr) return countFunctionLeaves(expr.fn);

  const dict = dictionaryFromExpression(expr);
  if (dict) {
    const dictRecord = dict as unknown as Record<
      string,
      MathJsonExpression | null
    >;
    const keys = Object.keys(dictRecord);
    return (
      1 +
      keys.length +
      keys.reduce<number>((acc, x) => acc + countLeaves(dictRecord[x]), 0)
    );
  }

  return 0;
}

/** True if the string matches the expected pattern for a number */
export function matchesNumber(s: string): boolean {
  return (
    /^(nan|oo|\+oo|-oo|infinity|\+infinity|-infinity)$/i.test(s) ||
    // Optional fraction part where, after the decimal point, at least one of
    // {fractional digits, repeating-decimal group} is present. This accepts the
    // digit-less repetend form `0.(3)` (per the MathJSON spec's `1.(3)` example)
    // while still rejecting a bare trailing `.` (e.g. `5.`).
    /^[+-]?(0|[1-9][0-9]*)(\.([0-9]+(\([0-9]+\))?|\([0-9]+\)))?([eE][+-]?[0-9]+)?$/.test(
      s
    )
  );
}

/** True if the string matches the expected pattern for a symbol */
export function matchesSymbol(s: string): boolean {
  return (
    /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(s) ||
    (s.length >= 2 && s[0] === '`' && s[s.length - 1] === '`')
  );
}

export function matchesString(s: string): boolean {
  if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") {
    return true;
  }

  return !matchesNumber(s) && !matchesSymbol(s);
}

function jsValueToExpression(v: any): MathJsonExpression | null {
  if (typeof v === 'string') {
    return { str: v };
  } else if (typeof v === 'number') {
    return { num: v.toString() };
  } else if (typeof v === 'boolean') {
    return v ? 'True' : 'False';
  } else if (Array.isArray(v)) {
    return ['List', ...v.map((x) => jsValueToExpression(x) ?? 'Nothing')];
  } else if (v === null) {
    return null;
  }
  // A MathJSON expression object (`{num: "1.5"}`, `{sym: "x"}`,
  // `{fn: ["Add", 1, 2]}`, `{str: "a"}`, `{dict: {…}}`) is kept as it is.
  // It is tested before the general object below, which reads any other
  // object as a dictionary: `{num: "1.5"}` would otherwise become a
  // dictionary with the key "num".
  if (
    isFunctionObject(v) ||
    (isSymbolObject(v) && typeof v.sym === 'string') ||
    (isNumberObject(v) && typeof v.num === 'string') ||
    (isStringObject(v) && typeof v.str === 'string') ||
    isDictionaryObject(v)
  ) {
    return v as MathJsonExpression;
  }
  if (typeof v === 'object') {
    // Read own enumerable entries only: inherited properties are not part of
    // a JavaScript record. Defining the result from entries also preserves an
    // own `__proto__` key without invoking Object.prototype's setter.
    return {
      dict: Object.fromEntries(
        Object.entries(v).map(([key, value]) => [
          key,
          asDictionaryValue(jsValueToExpression(value)),
        ])
      ),
    };
  }
  return null;
}

function expressionToDictionaryValue(
  expr: MathJsonExpression | null | undefined
): DictionaryValue | null {
  if (expr === null || expr === undefined) return null;
  if (isStringObject(expr)) return expr.str;
  if (isNumberObject(expr)) return parseFloat(expr.num);
  if (isSymbolObject(expr)) return expr.sym;

  if (typeof expr === 'string' || typeof expr === 'number') return expr;

  if (Array.isArray(expr)) return { fn: expr } as MathJsonFunctionObject;

  return expr;
}
