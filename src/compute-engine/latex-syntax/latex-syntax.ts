/**
 * Standalone LaTeX <-> MathJSON parsing and serialization.
 *
 * This module provides a `LatexSyntax` class and free-standing `parse()` /
 * `serialize()` functions that operate purely on MathJSON expressions --
 * no `ComputeEngine` instance is required.
 *
 * @module latex-syntax
 */

import type { MathJsonExpression } from '../../math-json/types.js';
import type { DisplayDigits } from '../types-kernel-serialization.js';
import { validateDisplayDigits } from '../numerics/strings.js';
import type {
  LatexDictionaryEntry,
  LatexString,
  ParseLatexOptions,
  SerializeLatexOptions,
} from './types.js';
import { LATEX_DICTIONARY } from './dictionary/default-dictionary.js';
import { indexLatexDictionary } from './dictionary/definitions.js';
import type { IndexedLatexDictionary } from './dictionary/indexed-types.js';
import { parse as parseImpl, startDefinitionRow } from './parse.js';
import { serializeLatex as serializeImpl } from './serializer.js';
import {
  getApplyFunctionStyle,
  getFractionStyle,
  getGroupStyle,
  getIndexStyle,
  getLogicStyle,
  getNumericSetStyle,
  getPowerStyle,
  getRootStyle,
} from './serializer-style.js';

// ---------------------------------------------------------------------------
//  Public option types
// ---------------------------------------------------------------------------

/**
 * Options accepted by the {@link LatexSyntax} constructor.
 *
 * Every field is optional; sensible defaults (matching the ComputeEngine
 * defaults) are used for any field that is not provided.
 */
export interface LatexSyntaxOptions {
  /**
   * Custom LaTeX dictionary entries.  When provided, replaces the default
   * dictionary entirely.  Use {@link LATEX_DICTIONARY} as a starting point
   * if you want to extend rather than replace.
   */
  dictionary?: ReadonlyArray<Partial<LatexDictionaryEntry>>;

  // --- Number formatting (shared by parse and serialize) ---

  /** @default `"."` */
  decimalSeparator?: '.' | '{,}';

  /** @default `"\\,"` */
  digitGroupSeparator?: LatexString | [LatexString, LatexString];

  /** @default `3` */
  digitGroup?: 'lakh' | number | [number | 'lakh', number];

  // --- Parse-specific ---

  /** @default `true` */
  parseStrict?: boolean;

  /** @default `true` */
  skipSpace?: boolean;

  /** @default `"auto"` */
  parseNumbers?: 'auto' | 'rational' | 'decimal' | 'never';

  /** @default `false` */
  preserveLatex?: boolean;

  /** @default `"tight"` */
  quantifierScope?: 'tight' | 'loose';

  /** @default `"t"` */
  timeDerivativeVariable?: string;

  /** For the parse and the serialization. @default `10` */
  bareLogBase?: 10 | 'e';

  // --- Serialize-specific ---

  /**
   * How many digits a float is written with: `{ fractional: n }` (`n` digits
   * after the decimal point) or `{ significant: n }` (`n` significant
   * digits). The number is rounded, not cut. An exact number (an integer, or
   * a repeating decimal such as `"0.(3)"`) is written in full.
   *
   * `"auto"`, `"max"` and no value write every digit of the MathJSON
   * number: a standalone serializer has no engine precision to round to.
   * (A `Measurement` is the exception: with no value, or with `"auto"`, its
   * error is rounded to 2 significant digits and its value to the same
   * decimal place.)
   *
   * @default no rounding
   */
  digits?: DisplayDigits;

  /** @default `"auto"` */
  notation?: 'auto' | 'engineering' | 'scientific' | 'adaptiveScientific';

  /** @default `[-7, 20]` */
  avoidExponentsInRange?:
    undefined | null | [negativeExponent: number, positiveExponent: number];

  /** @default `true` */
  prettify?: boolean;
}

// ---------------------------------------------------------------------------
//  Default option builders (mirrors engine defaults but without the engine)
// ---------------------------------------------------------------------------

function defaultParseOptions(opts: LatexSyntaxOptions): ParseLatexOptions {
  return {
    // NumberFormat fields
    imaginaryUnit: '\\imaginaryI',
    positiveInfinity: '\\infty',
    negativeInfinity: '-\\infty',
    notANumber: '\\operatorname{NaN}',

    decimalSeparator: opts.decimalSeparator ?? '.',
    digitGroupSeparator: opts.digitGroupSeparator ?? '\\,',
    digitGroup: opts.digitGroup ?? 3,

    exponentProduct: '\\cdot',
    beginExponentMarker: '10^{',
    endExponentMarker: '}',

    truncationMarker: '\\ldots',
    repeatingDecimal: 'auto',

    // Parse-specific fields
    strict: opts.parseStrict ?? true,
    skipSpace: opts.skipSpace ?? true,
    parseNumbers: opts.parseNumbers ?? 'auto',
    preserveLatex: opts.preserveLatex ?? false,
    quantifierScope: opts.quantifierScope ?? 'tight',
    timeDerivativeVariable: opts.timeDerivativeVariable ?? 't',
    bareLogBase: opts.bareLogBase ?? 10,

    // Standalone mode has no engine; use the same default as ComputeEngine
    tolerance: 1e-7,

    // Callbacks -- standalone mode has no engine: no symbol oracle (every
    // symbol is undeclared unless a per-call `resolveSymbol` is supplied)
    parseUnexpectedToken: (_lhs, _parser) => null,
  };
}

function defaultSerializeOptions(
  opts: LatexSyntaxOptions
): SerializeLatexOptions {
  return {
    // NumberFormat fields
    imaginaryUnit: '\\imaginaryI',
    positiveInfinity: '\\infty',
    negativeInfinity: '-\\infty',
    notANumber: '\\operatorname{NaN}',

    decimalSeparator: opts.decimalSeparator ?? '.',
    digitGroupSeparator: opts.digitGroupSeparator ?? '\\,',
    digitGroup: opts.digitGroup ?? 3,

    exponentProduct: '\\cdot',
    beginExponentMarker: '10^{',
    endExponentMarker: '}',

    truncationMarker: '\\ldots',
    repeatingDecimal: 'auto',

    // NumberSerializationFormat fields. `digits` stays `undefined` when not
    // given: a number is then written with every digit, and a `Measurement`
    // keeps its own default rounding (`roundMeasurementForDisplay()`, which
    // treats `undefined` as `'auto'`).
    digits: opts.digits,
    notation: opts.notation ?? 'auto',
    avoidExponentsInRange: opts.avoidExponentsInRange ?? [-7, 20],

    // SerializeLatexOptions fields
    prettify: opts.prettify ?? true,
    materialization: false,

    invisibleMultiply: '',
    invisiblePlus: '',
    multiply: '\\times',
    missingSymbol: '\\blacksquare',
    keywordStyle: 'text' as const,

    dotNotation: false,
    dmsFormat: false,
    angleNormalization: 'none' as const,
    tupleStyle: 'auto' as const,
    bareLogBase: opts.bareLogBase ?? 10,

    // Style callbacks -- use same defaults as the engine
    applyFunctionStyle: getApplyFunctionStyle,
    groupStyle: getGroupStyle,
    rootStyle: getRootStyle,
    fractionStyle: getFractionStyle,
    logicStyle: getLogicStyle,
    powerStyle: getPowerStyle,
    numericSetStyle: getNumericSetStyle,
    indexStyle: getIndexStyle,
    absoluteValueStyle: () => 'left-right' as const,
    differentialSpaceStyle: () => 'thin-space' as const,
    openIntervalStyle: () => 'parentheses' as const,
    intervalSeparatorStyle: () => 'comma' as const,
    inequalityStyle: () => 'le' as const,
    emptySetStyle: () => 'emptyset' as const,
    impliesStyle: () => 'implies' as const,
  };
}

// ---------------------------------------------------------------------------
//  LatexSyntax class
// ---------------------------------------------------------------------------

/**
 * A lightweight LaTeX parser/serializer that operates on raw MathJSON
 * expressions without requiring a `ComputeEngine` instance.
 *
 * ```ts
 * import { LatexSyntax } from '@cortex-js/compute-engine/latex-syntax';
 *
 * const syntax = new LatexSyntax();
 * const expr = syntax.parse('x^2 + 1');
 * const latex = syntax.serialize(['Add', ['Power', 'x', 2], 1]);
 * ```
 */
export class LatexSyntax {
  private _options: LatexSyntaxOptions;
  private _indexed: IndexedLatexDictionary | undefined;
  private _namedTriggers:
    ReadonlyArray<{ name: string; triggers: string[] }> | undefined;

  constructor(options?: LatexSyntaxOptions) {
    // An invalid `digits` throws here, with a message that names the
    // accepted values, rather than later (see `serialize()`).
    validateDisplayDigits(options?.digits);
    this._options = options ?? {};
  }

  /**
   * The dictionary entries of this instance: the `dictionary` option given
   * to the constructor (or the default dictionary), followed by the entries
   * added with `addEntries()`.
   *
   * `addEntries()` puts a new array in the place of the current one and does
   * not change the current one. So a caller can keep the array and compare
   * it with a later value to know if the dictionary changed.
   */
  get dictionary(): ReadonlyArray<Partial<LatexDictionaryEntry>> {
    return this._options.dictionary ?? LATEX_DICTIONARY;
  }

  /** Lazily built indexed dictionary. */
  private get indexed(): IndexedLatexDictionary {
    if (!this._indexed) {
      const dict = this._options.dictionary ?? LATEX_DICTIONARY;
      this._indexed = indexLatexDictionary(
        dict as LatexDictionaryEntry[],
        (signal) => {
          // In standalone mode, surface dictionary warnings on the console
          console.error('LatexSyntax dictionary warning:', signal);
        }
      );
    }
    return this._indexed;
  }

  /**
   * Add LaTeX dictionary entries to this instance. The next parse or
   * serialization uses them.
   *
   * The entries go after the current dictionary (the `dictionary` option
   * given to the constructor, or the default dictionary), so an entry added
   * here wins over an earlier entry with the same name or trigger. The
   * dictionary index and the trigger list are built again on next use, and
   * the entries are checked then, by the same code that checks the
   * constructor's dictionary: a malformed entry is reported on the console
   * and skipped.
   *
   * This changes THIS instance only. The default dictionary
   * (`LATEX_DICTIONARY`) and the array given as the `dictionary` option are
   * not modified. If the same `LatexSyntax` instance was given to several
   * `ComputeEngine` instances, the entries apply to all of them.
   *
   * ```ts
   * // `operand` is exported by `@cortex-js/compute-engine/math-json`
   * const ce = new ComputeEngine();
   * ce.declare('IntegerModRing', { signature: '(integer) -> any' });
   * ce.latexSyntax?.addEntries?.([
   *   {
   *     name: 'IntegerModRing',
   *     latexTrigger: '\\mathbb{Z}/',
   *     parse: (parser) => {
   *       const n = parser.parseNumber();
   *       if (n === null) return null;
   *       if (!parser.matchAll(['\\mathbb', '<{>', 'Z', '<}>'])) return null;
   *       return ['IntegerModRing', n];
   *     },
   *     serialize: (s, expr) =>
   *       `\\mathbb{Z}/${s.serialize(operand(expr, 1))}\\mathbb{Z}`,
   *   },
   * ]);
   * ce.box(['IntegerModRing', 5]).latex;      // \mathbb{Z}/5\mathbb{Z}
   * ce.parse('\\mathbb{Z}/5\\mathbb{Z}').json; // ["IntegerModRing", 5]
   * ```
   *
   * @throws If `entries` is not an array of objects.
   */
  addEntries(entries: ReadonlyArray<Partial<LatexDictionaryEntry>>): void {
    if (!Array.isArray(entries))
      throw new TypeError(
        'LatexSyntax.addEntries(): expected an array of LaTeX dictionary entries'
      );
    for (const entry of entries)
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry))
        throw new TypeError(
          'LatexSyntax.addEntries(): each LaTeX dictionary entry must be an object'
        );
    if (entries.length === 0) return;

    // Build a new array: the current one can be `LATEX_DICTIONARY` or an
    // array the caller owns, and neither may change.
    const current = this._options.dictionary ?? LATEX_DICTIONARY;
    this._options = {
      ...this._options,
      dictionary: [...current, ...entries],
    };
    this._indexed = undefined;
    this._namedTriggers = undefined;
  }

  /**
   * Parse a LaTeX string into a MathJSON expression.
   *
   * @param latex  The LaTeX source string
   * @param options  Per-call overrides for parse options
   * @returns The resulting MathJSON expression, or `null` if the input is
   *   empty / invalid.
   */
  parse(
    latex: string,
    options?: Partial<ParseLatexOptions>
  ): MathJsonExpression | null {
    const defaults = defaultParseOptions(this._options);
    return parseImpl(latex, this.indexed, { ...defaults, ...options });
  }

  _startDefinitionRow(
    tokens: Parameters<typeof startDefinitionRow>[2],
    options: Partial<ParseLatexOptions>
  ) {
    return startDefinitionRow(
      this.indexed,
      { ...defaultParseOptions(this._options), ...options },
      tokens
    );
  }

  /**
   * Serialize a MathJSON expression into a LaTeX string.
   *
   * @param expr  The MathJSON expression to serialize
   * @param options  Per-call overrides for serialize options
   * @returns The resulting LaTeX string
   */
  serialize(
    expr: MathJsonExpression,
    options?: Partial<SerializeLatexOptions>
  ): string {
    const defaults = defaultSerializeOptions(this._options);
    // The serializer catches the errors of a sub-expression and writes an
    // empty string for it, so an invalid `digits` must be rejected before
    // serializing: otherwise each number would silently disappear.
    validateDisplayDigits(options?.digits);
    const format = { ...defaults, ...options };
    // Juxtaposition uses invisibleMultiply. At an explicit product the
    // factors would merge or parse as a call without an operator.
    if (!format.multiply) format.multiply = '\\times';
    if (format.imaginaryUnit === 'j') format.imaginaryUnit = '\\imaginaryJ';
    return serializeImpl(expr, this.indexed, format);
  }

  /**
   * Named dictionary entries with their LaTeX trigger strings, for reverse
   * library search (`ce.searchDefinitions()`).
   *
   * Multiple dictionary entries can share a name; their triggers are merged.
   * The flattened array is cached until `addEntries()` changes the
   * dictionary.
   */
  getNamedTriggers(): ReadonlyArray<{ name: string; triggers: string[] }> {
    if (this._namedTriggers) return this._namedTriggers;

    const byName = new Map<string, Set<string>>();
    const add = (name: string, trigger: string | undefined) => {
      if (!trigger) return;
      let set = byName.get(name);
      if (!set) {
        set = new Set<string>();
        byName.set(name, set);
      }
      set.add(trigger);
    };

    const asString = (
      trigger: string | ReadonlyArray<string> | undefined
    ): string | undefined => {
      if (trigger === undefined) return undefined;
      if (typeof trigger === 'string') return trigger;
      return trigger.join('');
    };

    for (const entry of this.indexed.defs) {
      const name = entry.name;
      if (!name) continue;
      add(name, entry.latexTrigger);
      add(name, entry.symbolTrigger);
      if (entry.kind === 'matchfix') {
        add(name, asString(entry.openTrigger));
        add(name, asString(entry.closeTrigger));
      }
    }

    this._namedTriggers = Array.from(byName, ([name, triggers]) => ({
      name,
      triggers: Array.from(triggers),
    }));
    return this._namedTriggers;
  }
}

// ---------------------------------------------------------------------------
//  Lazy singleton free functions
// ---------------------------------------------------------------------------

let _defaultSyntax: LatexSyntax | null = null;

function getDefaultSyntax(): LatexSyntax {
  _defaultSyntax ??= new LatexSyntax();
  return _defaultSyntax;
}

/**
 * Parse a LaTeX string into a MathJSON expression using the default
 * dictionary and options.
 *
 * This is a convenience wrapper around `new LatexSyntax().parse()`.
 *
 * ```ts
 * import { parse } from '@cortex-js/compute-engine/latex-syntax';
 * const expr = parse('\\frac{x}{2}');
 * // => ['Divide', 'x', 2]
 * ```
 */
export function parse(latex: string): MathJsonExpression | null {
  return getDefaultSyntax().parse(latex);
}

/**
 * Serialize a MathJSON expression to LaTeX using the default dictionary
 * and options.
 *
 * This is a convenience wrapper around `new LatexSyntax().serialize()`.
 *
 * ```ts
 * import { serialize } from '@cortex-js/compute-engine/latex-syntax';
 * const latex = serialize(['Add', 'x', 1]);
 * // => 'x + 1'
 * ```
 */
export function serialize(expr: MathJsonExpression): string {
  return getDefaultSyntax().serialize(expr);
}
