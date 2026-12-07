import type { MathJsonExpression } from '../../../math-json/types.js';
import { operator, symbol } from '../../../math-json/utils.js';
import { conjugateOrComplement } from './definitions-complex.js';
import type {
  LatexDictionary,
  Parser,
  Serializer,
  Terminator,
} from '../types.js';

// The distribution heads and `PDF`/`CDF`/`Quantile`/`GammaRegularized`/
// `BetaRegularized` round-trip via the default `\operatorname{…}(…)` path
// (the `Series` pattern). An explicit `kind: 'expression'` serialize entry is
// needed for each so an unevaluated expression serializes with `\operatorname`
// and re-parses to the same head.
const OPERATORNAME_HEADS = [
  'NormalDistribution',
  'BinomialDistribution',
  'PoissonDistribution',
  'UniformDistribution',
  'ExponentialDistribution',
  'StudentTDistribution',
  'ChiSquareDistribution',
  'FRatioDistribution',
  'GammaDistribution',
  'BetaDistribution',
  'GeometricDistribution',
  'NegativeBinomialDistribution',
  'HypergeometricDistribution',
  'PDF',
  'CDF',
  'Quantile',
  'GammaRegularized',
  'BetaRegularized',
  'Covariance',
  'PopulationCovariance',
  'Correlation',
  'LinearRegression',
  'PolynomialFit',
  'FindFit',
  'FindRoot',
];

export const DEFINITIONS_STATISTICS: LatexDictionary = [
  ...OPERATORNAME_HEADS.map(
    (name) =>
      ({
        kind: 'expression',
        name,
        serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
          `\\operatorname{${name}}` + serializer.wrapArguments(expr),
      }) as LatexDictionary[number]
  ),
  {
    name: 'Mean',
    kind: 'function',
    symbolTrigger: 'mean',
  },
  {
    name: 'Median',
    kind: 'function',
    symbolTrigger: 'median',
  },
  {
    name: 'StandardDeviation',
    kind: 'function',
    symbolTrigger: 'stddev',
  },
  // `\bar` over a list is its mean: `\bar{x}` and `\bar x` parse as
  // `Mean(x)` when `x` is declared with an indexed collection type other than
  // a string (a list, a vector, a tuple), and `\bar{[1, 2, 3]}` is the mean of
  // the list. Over anything else `\bar` reads as `\overline` does
  // (`conjugateOrComplement()`): the complement over a set, else the complex
  // conjugate, so `\bar{z}` for an undeclared `z`, `\bar{7}` and `\bar{x+1}`
  // parse as `Conjugate(…)`. `Conjugate` serializes as `\overline{…}`, and
  // `Mean` as `\mathrm{mean}(…)`. The type is the one known at parse time: a
  // list bound earlier in the same parse (`x \coloneq [1, 2, 3]; \bar{x}`)
  // has none yet and reads as `Conjugate`; declare it, or write
  // `\operatorname{mean}(x)`.
  {
    latexTrigger: ['\\bar'],
    kind: 'expression',
    parse: (parser: Parser, _until?: Readonly<Terminator>) => {
      const expr = parser.parseGroup() ?? parser.parseToken();
      if (!expr) return null;
      const sym = symbol(expr);
      const type = sym === null ? undefined : parser.resolveSymbol(sym)?.type;
      const isList =
        operator(expr) === 'List' ||
        (type !== undefined &&
          type.matches('indexed_collection') &&
          !type.matches('string'));
      if (isList) return ['Mean', expr] as MathJsonExpression;
      return conjugateOrComplement(parser, expr);
    },
  },
  // Function-style aliases: `\operatorname{var}(...)`, `\operatorname{cov}(...)`,
  // `\operatorname{corr}(...)`
  { latexTrigger: '\\operatorname{var}', kind: 'function', parse: 'Variance' },
  {
    latexTrigger: '\\operatorname{cov}',
    kind: 'function',
    parse: 'Covariance',
  },
  {
    latexTrigger: '\\operatorname{corr}',
    kind: 'function',
    parse: 'Correlation',
  },
  // `\Pr` (the probability operator of amsmath) is the function `Pr`, as
  // `\operatorname{Pr}` is. The library does not define `Pr`.
  {
    name: 'Pr',
    latexTrigger: '\\Pr',
    kind: 'function',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      '\\Pr' + serializer.wrapArguments(expr),
  },
  // `\mathbb{E}[X]`, the expectation, is an application of the function
  // symbol `E_doublestruck`, as `\mathbb{E}(X)` is; the library does not
  // define it. The entry declines when `E_doublestruck` is declared with a
  // known type that is not a function, so a declared list keeps the index
  // reading `At(E_doublestruck, X)`.
  {
    latexTrigger: '\\mathbb{E}',
    kind: 'function',
    parse: (parser: Parser): MathJsonExpression | null => {
      const type = parser.resolveSymbol('E_doublestruck')?.type;
      if (type !== undefined && !type.isUnknown && !type.matches('function'))
        return null;
      const start = parser.index;
      parser.skipSpace();
      const left = parser.match('\\left');
      if (!parser.match('[')) {
        parser.index = start;
        return null;
      }
      parser.addBoundary(left ? ['\\right', ']'] : [']']);
      const body = parser.parseExpression();
      if (body === null || !parser.matchBoundary()) {
        parser.removeBoundary();
        parser.index = start;
        return null;
      }
      return ['E_doublestruck', body] as MathJsonExpression;
    },
  },
  // Function-style aliases for the error functions, the lowercase spellings
  // Desmos writes. Parse-only: `Erf` and `Erfc` keep serializing as
  // `\mathrm{Erf}` and `\mathrm{Erfc}`.
  {
    symbolTrigger: 'erf',
    kind: 'function',
    parse: 'Erf',
  },
  {
    symbolTrigger: 'erfc',
    kind: 'function',
    parse: 'Erfc',
  },
];
