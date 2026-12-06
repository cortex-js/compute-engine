import type { MathJsonExpression } from '../../../math-json.js';
import {
  stringValue,
  operands,
  operand,
  operator,
  nops,
} from '../../../math-json/utils.js';
import {
  LatexDictionary,
  MULTIPLICATION_PRECEDENCE,
  Parser,
  Serializer,
} from '../types.js';
import { joinLatex } from '../tokenizer.js';
import { DELIMITERS_SHORTHAND, KNOWN_SET_SYMBOLS } from './definitions-core.js';

/** Positive-signed-set modifier for a base set (`\Z^+` → positive integers),
 * mirroring the braced `\Z^{+}` triggers in `definitions-sets.ts`. Sets not
 * listed here fall through to the general `Superplus` modifier. */
const POSITIVE_SET_MODIFIER: Record<string, string> = {
  Integers: 'PositiveIntegers',
  NonNegativeIntegers: 'PositiveIntegers', // \N^+
  RealNumbers: 'PositiveNumbers',
  ComplexNumbers: 'UpperHalfPlane', // \C^+ (open upper half-plane)
};

export const DEFINITIONS_LINEAR_ALGEBRA: LatexDictionary = [
  // The first argument is the matrix data.
  // The second, optional, argument are the delimiters.
  // The third, optional, argument is the column specification.
  {
    name: 'Matrix',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const rows = operands(operand(expr, 1));

      return serializeTabular(
        serializer,
        rows,
        stringValue(operand(expr, 2)),
        stringValue(operand(expr, 3))
      );
    },
  },

  // Vector is a specialized collection to represent a column vector.
  {
    name: 'Vector',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const columns = operands(expr);

      // Flip the columns into rows
      return serializeTabular(
        serializer,
        columns.map((column) => ['List', column]),
        stringValue(operand(expr, 2)),
        stringValue(operand(expr, 3))
      );
    },
  },

  {
    kind: 'environment',
    symbolTrigger: 'pmatrix',
    parse: (parser: Parser) => {
      const columns = parseColumnFormat(parser);
      const [operator, cells] = parseCells(parser);

      if (columns)
        return [
          operator,
          cells,
          { str: '()' },
          { str: columns },
        ] as MathJsonExpression;

      // `pmatrix` is the default environment, so no need to specify the
      // delimiters
      return [operator, cells] as MathJsonExpression;
    },
  },

  {
    kind: 'environment',
    symbolTrigger: 'bmatrix',
    parse: (parser: Parser) => {
      const columns = parseColumnFormat(parser);
      const [operator, cells] = parseCells(parser);

      if (columns)
        return [
          operator,
          cells,
          { str: '[]' },
          { str: columns },
        ] as MathJsonExpression;

      return [operator, cells, { str: '[]' }] as MathJsonExpression;
    },
  },

  {
    kind: 'environment',
    symbolTrigger: 'Bmatrix',
    parse: (parser: Parser) => {
      const columns = parseColumnFormat(parser);
      const [operator, cells] = parseCells(parser);

      if (columns)
        return [
          operator,
          cells,
          { str: '{}' },
          { str: columns },
        ] as MathJsonExpression;

      return [operator, cells, { str: '{}' }] as MathJsonExpression;
    },
  },

  {
    kind: 'environment',
    symbolTrigger: 'vmatrix',
    parse: (parser: Parser) => {
      const columns = parseColumnFormat(parser);
      const [op, cells] = parseCells(parser);

      if (columns)
        return [
          'Determinant',
          [op, cells, { str: columns }],
        ] as MathJsonExpression;

      return ['Determinant', [op, cells]] as MathJsonExpression;
    },
  },

  {
    kind: 'environment',
    symbolTrigger: 'Vmatrix',
    parse: (parser: Parser) => {
      const columns = parseColumnFormat(parser);
      const [op, cells] = parseCells(parser);

      if (columns)
        return ['Norm', [op, cells, { str: columns }]] as MathJsonExpression;

      return ['Norm', [op, cells]] as MathJsonExpression;
    },
  },

  {
    kind: 'environment',
    symbolTrigger: 'smallmatrix',
    parse: (parser: Parser) => {
      const columns = parseColumnFormat(parser);
      const [operator, cells] = parseCells(parser);

      if (columns)
        return [
          operator,
          cells,
          { str: '()' },
          { str: columns },
        ] as MathJsonExpression;

      return [operator, cells] as MathJsonExpression;
    },
  },

  {
    kind: 'environment',
    symbolTrigger: 'array',
    parse: (parser: Parser) => {
      const columns = parseColumnFormat(parser, false);
      const [operator, cells] = parseCells(parser);

      if (columns)
        return [
          operator,
          cells,
          { str: '..' },
          { str: columns },
        ] as MathJsonExpression;

      return [operator, cells, { str: '..' }] as MathJsonExpression;
    },
  },

  {
    kind: 'environment',
    symbolTrigger: 'matrix',
    parse: (parser: Parser) => {
      const columns = parseColumnFormat(parser);
      const [operator, cells] = parseCells(parser);

      if (columns)
        return [
          operator,
          cells,
          { str: '..' },
          { str: columns },
        ] as MathJsonExpression;

      return [operator, cells, { str: '..' }] as MathJsonExpression;
    },
  },
  {
    kind: 'environment',
    symbolTrigger: 'matrix*',
    parse: (parser: Parser) => {
      const columns = parseColumnFormat(parser);
      const [operator, cells] = parseCells(parser);

      if (columns)
        return [
          operator,
          cells,
          { str: '..' },
          { str: columns },
        ] as MathJsonExpression;

      return [operator, cells, { str: '..' }] as MathJsonExpression;
    },
  },

  {
    name: 'ConjugateTranspose',
    kind: 'postfix',
    latexTrigger: ['^', '\\star'],
  },

  {
    kind: 'postfix',
    latexTrigger: ['^', '\\H'],
    parse: 'ConjugateTranspose',
  },

  {
    kind: 'postfix',
    latexTrigger: ['^', '\\dagger'],
    parse: (_parser: Parser, lhs: MathJsonExpression): MathJsonExpression => {
      return ['ConjugateTranspose', lhs];
    },
  },

  {
    kind: 'postfix',
    latexTrigger: ['^', '\\ast'],
    parse: (_parser: Parser, lhs: MathJsonExpression): MathJsonExpression => {
      return ['ConjugateTranspose', lhs];
    },
  },

  {
    kind: 'postfix',
    latexTrigger: ['^', '\\top'],
    parse: (parser: Parser, lhs: MathJsonExpression): MathJsonExpression => {
      return ['Transpose', lhs];
    },
  },

  {
    kind: 'postfix',
    latexTrigger: ['^', '\\intercal'],
    parse: (parser: Parser, lhs: MathJsonExpression): MathJsonExpression => {
      return ['Transpose', lhs];
    },
  },

  // An upright T is the transpose too. Without these entries, `\mathsf{T}`
  // reads as `True` and `\mathrm{T}` as the unit tesla.
  ...['\\mathsf{T}', '\\mathrm{T}'].flatMap((t) =>
    [`^${t}`, `^{${t}}`].map((latexTrigger): LatexDictionary[number] => ({
      kind: 'postfix',
      latexTrigger,
      parse: (_parser: Parser, lhs: MathJsonExpression): MathJsonExpression => [
        'Transpose',
        lhs,
      ],
    }))
  ),

  {
    name: 'Transpose',
    kind: 'postfix',
    latexTrigger: ['^', 'T'],
    // `^T` reads back as the one-argument form only; the axes form is a call.
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      nops(expr) === 1
        ? joinLatex([serializer.wrap(operand(expr, 1), 10000), '^T'])
        : '\\operatorname{Transpose}' + serializer.wrapArguments(expr),
  },

  {
    name: 'PseudoInverse',
    kind: 'postfix',
    latexTrigger: ['^', '+'],
    // A `+` superscript on a *set* symbol is the positive-signed-set modifier
    // (`\Z^+` = positive integers), exactly as the braced `\Z^{+}` form — not a
    // matrix pseudo-inverse. `PseudoInverse` applies only to non-set (e.g.
    // matrix-typed) bases. Sets without a dedicated positive set fall through to
    // the general `Superplus` postfix (a signed-set modifier).
    parse: (
      parser: Parser,
      lhs: MathJsonExpression
    ): MathJsonExpression | null => {
      // In non-strict mode, `e^+x` is `e^{+x}`: the `+` starts the exponent
      // when an operand follows it directly.
      const power = parser._parseLenientSignedExponent?.(lhs, '+') ?? null;
      if (power !== null) return power;
      if (typeof lhs === 'string') {
        if (Object.hasOwn(POSITIVE_SET_MODIFIER, lhs))
          return POSITIVE_SET_MODIFIER[lhs] as MathJsonExpression;
        if (KNOWN_SET_SYMBOLS.has(lhs)) return null;
      }
      return ['PseudoInverse', lhs] as MathJsonExpression;
    },
  },

  {
    name: 'Inverse',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      serializer.serialize(operand(expr, 1)) + '^{-1}',
  },

  {
    name: 'Trace',
    kind: 'function',
    latexTrigger: '\\tr',
    arguments: 'implicit',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      serializeImplicitOperator(serializer, expr, '\\tr'),
  },

  // Also support plain text: tr(A)
  {
    symbolTrigger: 'tr',
    kind: 'function',
    parse: 'Trace',
    arguments: 'implicit',
  },

  {
    name: 'Kernel',
    kind: 'function',
    latexTrigger: '\\ker',
    arguments: 'implicit',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      serializeImplicitOperator(serializer, expr, '\\ker'),
  },
  {
    symbolTrigger: 'ker',
    kind: 'function',
    parse: 'Kernel',
    arguments: 'implicit',
  },

  {
    name: 'Dimension',
    kind: 'function',
    latexTrigger: '\\dim',
    arguments: 'implicit',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      serializeImplicitOperator(serializer, expr, '\\dim'),
  },
  {
    symbolTrigger: 'dim',
    kind: 'function',
    parse: 'Dimension',
    arguments: 'implicit',
  },

  {
    name: 'Degree',
    kind: 'function',
    latexTrigger: '\\deg',
    arguments: 'implicit',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      serializeImplicitOperator(serializer, expr, '\\deg'),
  },
  {
    symbolTrigger: 'deg',
    kind: 'function',
    parse: 'Degree',
    arguments: 'implicit',
  },

  {
    name: 'Hom',
    kind: 'function',
    latexTrigger: '\\hom',
    arguments: 'implicit',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      serializeImplicitOperator(serializer, expr, '\\hom'),
  },
  {
    symbolTrigger: 'hom',
    kind: 'function',
    parse: 'Hom',
    arguments: 'implicit',
  },

  {
    name: 'Determinant',
    kind: 'function',
    latexTrigger: '\\det',
    arguments: 'implicit',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const arg = operand(expr, 1);
      if (operator(arg) === 'Matrix') {
        // Serialize as vmatrix environment
        const rows = operands(operand(arg, 1));
        return serializeTabular(
          serializer,
          rows,
          '||',
          stringValue(operand(arg, 2))
        );
      }
      return serializeImplicitOperator(serializer, expr, '\\det');
    },
  },

  // Also support plain text: det(A)
  {
    symbolTrigger: 'det',
    kind: 'function',
    parse: 'Determinant',
    arguments: 'implicit',
  },

  // `\operatorname{rank}(A)` has no dedicated macro (unlike `\det`/`\ker`), so
  // only the `\operatorname{}` spelling is claimed, the same as `lcm` below.
  // `MatrixRank(A)` also serializes with this spelling.
  {
    name: 'MatrixRank',
    symbolTrigger: 'rank',
    kind: 'function',
    arguments: 'implicit',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string =>
      '\\operatorname{rank}' + serializer.wrapArguments(expr),
  },

  // MatrixMultiply serializes as multiplication with \cdot
  {
    name: 'MatrixMultiply',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const lhs = serializer.serialize(operand(expr, 1));
      const rhs = serializer.serialize(operand(expr, 2));
      return `${lhs} \\cdot ${rhs}`;
    },
  },

  // `\odot` is the Hadamard (element-wise) product. Unlike `*`/`\cdot`/`\times`
  // (which form the matrix product for tensor operands), `\odot` multiplies two
  // same-shape tensors entry by entry. Binds like multiplication and serializes
  // back to `\odot`.
  {
    name: 'HadamardProduct',
    latexTrigger: ['\\odot'],
    kind: 'infix',
    associativity: 'any',
    precedence: MULTIPLICATION_PRECEDENCE,
  },

  // `\mathbb{R}^{m\times n}` is the set of the m×n real matrices,
  // `MatrixSpace(RealNumbers, m, n)`, on any number set. Only one `\times`
  // between the two dimensions gives it: the product of the exponent does
  // not keep its sign, so the entry reads the tokens of the superscript.
  // Any other superscript of a set keeps its reading (`\mathbb{R}^n` and
  // `\mathbb{R}^{m\cdot n}` are `Power`). This entry comes after the `Power`
  // entry of `definitions-arithmetic.ts`, so it is tried first.
  {
    latexTrigger: ['^'],
    kind: 'infix',
    parse: (parser: Parser, arg: MathJsonExpression) => {
      if (operator(arg) !== 'Superscript') return null;
      const base = operand(arg, 1);
      const sup = operand(arg, 2);
      if (typeof base !== 'string' || operator(sup) !== 'Multiply') return null;
      if (nops(sup) !== 2) return null;
      // Without a symbol resolver (a standalone `LatexSyntax`), the number
      // sets that the serializer writes with a superscript are accepted.
      const info = parser.resolveSymbol(base);
      if (info !== undefined) {
        if (!info.type.matches('set<number>')) return null;
      } else if (
        parser.options.resolveSymbol !== undefined ||
        !isWrittenMatrixSpaceBase(base)
      )
        return null;
      const tokens = parser._superscriptTokens?.() ?? null;
      if (tokens === null || !isOneTopLevelTimes(tokens)) return null;
      return [
        'MatrixSpace',
        base,
        operand(sup, 1)!,
        operand(sup, 2)!,
      ] as MathJsonExpression;
    },
  },
  {
    name: 'MatrixSpace',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const base = operand(expr, 1);
      if (
        nops(expr) !== 3 ||
        typeof base !== 'string' ||
        !isWrittenMatrixSpaceBase(base)
      )
        return '\\operatorname{MatrixSpace}' + serializer.wrapArguments(expr);
      // A product is fenced: `k(k+1)` can be written with a `\times`, and
      // a second `\times` in the superscript would read as a power.
      const dimension = (d: MathJsonExpression | null) =>
        operator(d) === 'Multiply'
          ? serializer.wrapString(serializer.serialize(d), 'normal')
          : serializer.wrap(d, MULTIPLICATION_PRECEDENCE);
      const m = dimension(operand(expr, 2));
      const n = dimension(operand(expr, 3));
      return joinLatex([serializer.serialize(base), `^{${m}\\times ${n}}`]);
    },
  },
];

/**
 * Whether `MatrixSpace` on the set `base` is written with a superscript. The
 * written form reads back only on a number set whose LaTeX is a symbol:
 * `AlgebraicNumbers` and `TranscendentalNumbers` are written as a call.
 */
function isWrittenMatrixSpaceBase(base: string): boolean {
  return (
    KNOWN_SET_SYMBOLS.has(base) &&
    base !== 'AlgebraicNumbers' &&
    base !== 'TranscendentalNumbers'
  );
}

/**
 * Whether the tokens of a superscript (braces included) hold exactly one
 * `\times` outside of a group or a delimiter, and no other sign of a
 * product there: `{m\times n}`, but not `{m\cdot n}`, `{(m\times n)}` or
 * `{2\times 2\times 3}`.
 */
function isOneTopLevelTimes(tokens: readonly string[]): boolean {
  let start = 0;
  let end = tokens.length;
  if (tokens[0] === '<{>' && tokens[end - 1] === '<}>') {
    start = 1;
    end -= 1;
  }
  let depth = 0;
  let times = 0;
  for (let i = start; i < end; i++) {
    const t = tokens[i];
    if (t === '<{>' || t === '(' || t === '[' || t === '\\left') depth++;
    else if (t === '<}>' || t === ')' || t === ']' || t === '\\right') depth--;
    else if (depth === 0) {
      if (t === '\\times') times++;
      else if (t === '\\cdot' || t === '*' || t === '\\ast') return false;
    }
  }
  return times === 1;
}

function parseCells(
  parser: Parser
): [operator: string, cells: MathJsonExpression | null] {
  const tabular: MathJsonExpression[][] | null = parser.parseTabular();
  // @todo tensor: check if it's a vector, Victor.
  if (!tabular) return ['', null];
  return [
    'Matrix',
    [
      'List',
      ...tabular.map((row) => ['List', ...row] as MathJsonExpression),
    ] as MathJsonExpression,
  ];
}

function parseColumnFormat(parser: Parser, optional = true): string {
  const colFormat = parser.parseStringGroup(optional)?.trim();
  if (!colFormat) return '';
  let result = '';
  for (const c of colFormat) {
    if (c === 'c') result += '=';
    if (c === 'l') result += '<';
    if (c === 'r') result += '>';
    if (c === '|') result += '|';
    if (c === ':') result += ':';
  }

  return result;
}

function serializeImplicitOperator(
  serializer: Serializer,
  expr: MathJsonExpression,
  command: string
): string {
  const args = operands(expr);
  if (args.length !== 1) return `${command}${serializer.wrapArguments(expr)}`;
  const arg = operand(expr, 1);
  const argLatex = serializer.serialize(arg);
  // Use \foo A for simple args, \foo\left(...\right) for complex ones
  if (typeof arg === 'string' || typeof arg === 'number')
    return `${command} ${argLatex}`;
  return `${command}\\left(${argLatex}\\right)`;
}

function serializeTabular(
  serializer: Serializer,
  rows: ReadonlyArray<MathJsonExpression>,
  delims: string | undefined | null,
  colSpec: string | undefined | null
): string {
  delims ??= '()';
  let [open, close] = ['', ''];
  if (typeof delims === 'string' && delims.length === 2) [open, close] = delims;

  let columns = '';
  if (colSpec) {
    for (const c of colSpec) {
      if (c === '<') columns += 'l';
      else if (c === '>') columns += 'r';
      else if (c === '=') columns += 'c';
      else if (c === '|') columns += '|';
      else if (c === ':') columns += ':';
    }
  }

  const serializedRows: string[] = [];
  for (const row of rows ?? []) {
    const cells: string[] = [];
    for (const cell of operands(row)) cells.push(serializer.serialize(cell));
    serializedRows.push(cells.join(' & '));
  }

  const tabular = serializedRows.join('\\\\\n');

  const optColumns = columns.length > 0 ? `[${columns}]` : '';

  if (open === '(' && close === ')')
    return joinLatex([
      '\\begin{pmatrix}',
      optColumns,
      tabular,
      '\\end{pmatrix}',
    ]);

  if (open === '[' && close === ']')
    return joinLatex([
      '\\begin{bmatrix}',
      optColumns,
      tabular,
      '\\end{bmatrix}',
    ]);

  if (open === '{' && close === '}')
    return joinLatex([
      '\\begin{Bmatrix}',
      optColumns,
      tabular,
      '\\end{Bmatrix}',
    ]);

  if (open === '|' && close === '|')
    return joinLatex([
      '\\begin{vmatrix}',
      optColumns,
      tabular,
      '\\end{vmatrix}',
    ]);

  if (open === '‖' && close === '‖')
    return joinLatex([
      '\\begin{Vmatrix}',
      optColumns,
      tabular,
      '\\end{Vmatrix}',
    ]);

  if (open === '{' && close === '.')
    return joinLatex(['\\begin{dcases}', optColumns, tabular, '\\end{dcases}']);

  if (open === '.' && close === '}')
    return joinLatex(['\\begin{rcases}', optColumns, tabular, '\\end{rcases}']);

  if (columns || open !== '.' || close !== '.') {
    return joinLatex([
      '\\left',
      DELIMITERS_SHORTHAND[open as keyof typeof DELIMITERS_SHORTHAND] ?? open,
      '\\begin{array}',
      `{${columns}}`,
      tabular,
      '\\end{array}',
      '\\right',
      DELIMITERS_SHORTHAND[close as keyof typeof DELIMITERS_SHORTHAND] ?? close,
    ]);
  }

  return joinLatex(['\\begin{matrix}', tabular, '\\end{matrix}']);
}
