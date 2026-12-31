import type { OneOf } from '../../common/one-of.js';
import type {
  MathJsonExpression,
  MathJsonSymbol,
} from '../../math-json/types.js';
import type { TypeString } from '../../common/type/types.js';
import type {
  DisplayDigits,
  ParseDiagnostic,
} from '../types-kernel-serialization.js';
import { BoxedType } from '../../common/type/boxed-type.js';

export type SymbolTable = {
  parent: SymbolTable | null;
  /** Keyed by symbol NAME, which is an arbitrary string — including one that
   * collides with an `Object.prototype` member. Created with
   * {@link newSymbolIds} so the table has NO prototype: an `id in table.ids`
   * test would otherwise answer `true` for `toString`, `constructor` or
   * `valueOf` in a table that declares none of them, and hand the inherited
   * FUNCTION back as if it were the symbol's type. */
  ids: { [id: MathJsonSymbol]: BoxedType };
};

/** A prototype-free {@link SymbolTable | SymbolTable.ids} map — see the note there. */
export function newSymbolIds(): { [id: MathJsonSymbol]: BoxedType } {
  return Object.create(null) as { [id: MathJsonSymbol]: BoxedType };
}

/**
 * A `LatexToken` is a token as returned by `Parser.peek`.
 *
 * It can be one of the indicated tokens, or a string that starts with a
 * `\` for LaTeX commands, or a LaTeX character which includes digits,
 * letters and punctuation.
 *
 * @category Latex Parsing and Serialization
 */
export type LatexToken = string | '<{>' | '<}>' | '<space>' | '<$>' | '<$$>';

/** A LatexString is a regular string of LaTeX, for example:
 * `\frac{\pi}{2}`
 *
 * @category Latex Parsing and Serialization
 */
export type LatexString = string;

/**
 * Open and close delimiters that can be used with {@linkcode MatchfixEntry}
 * record to define new LaTeX dictionary entries.
 *
 * @category Latex Parsing and Serialization
 */
export type Delimiter =
  | '.'
  | ')'
  | '('
  | ']'
  | '['
  | '{' /** \lbrace */
  | '}' /** \rbrace */
  | '<' /** \langle  */
  | '>' /** \rangle  */
  | '|'
  | '||'
  | '\\lceil'
  | '\\rceil'
  | '\\lfloor'
  | '\\rfloor'
  | '\\llbracket'
  | '\\rrbracket';

/** @category Latex Parsing and Serialization */
export type DelimiterScale = 'normal' | 'scaled' | 'big' | 'none';

/**
 * @category Latex Parsing and Serialization
 */
export type LibraryCategory =
  | 'arithmetic'
  | 'calculus'
  | 'collections'
  | 'colors'
  | 'control-structures'
  | 'combinatorics'
  | 'core'
  | 'linear-algebra'
  | 'logic'
  | 'number-theory'
  | 'other'
  | 'physics'
  | 'polynomials'
  | 'relop'
  | 'statistics'
  | 'trigonometry'
  | 'units';

/**
 *
 * :::info[THEORY OF OPERATIONS]
 *
 * The precedence of an operator is a number that indicates the order in which
 * operators are applied.
 *
 * For example, in `1 + 2 * 3`, the `*` operator has a **higher** precedence
 * than the `+` operator, so it is applied first.
 *
 * The precedence ranges from 0 to 1000. The larger the number, the higher the
 * precedence, the more "binding" the operator is.
 *
 * ## Operator Precedence Table
 *
 * | Precedence | Operators | Description |
 * |------------|-----------|-------------|
 * | **880** | `\lnot` `\neg` `++` `--` `+` `-` (prefix) | Prefix/postfix unary |
 * | **810** | `!` `'` `!!` `'''` | Factorial, prime (postfix) |
 * | **800** | `_` (subscript) | Subscript |
 * | **780** | `\degree` `\prime` | Degree, prime symbols |
 * | **740** | `\%` | Percent |
 * | **720** | `\/` (inline division) | Inline division |
 * | **700** | `^` `\overset` `\underset` | Exponentiation, over/underscript |
 * | **650** | (invisible multiply) `\cdot` | Implicit multiplication |
 * | **600** | `\div` `\frac` | Division |
 * | **390** | `\times` `*` `/` | Multiplication |
 * | **350** | `\cup` `\cap` | Set union/intersection |
 * | **275** | `+` `-` (infix) | Addition, subtraction |
 * | **270** | `\to` `\rightarrow` `\mapsto` | Arrows |
 * | **265** | `\setminus` `\smallsetminus` `:` (range) | Set difference, range |
 * | **260** | `:=` | Assignment |
 * | **255** | `\ne` | Not equal |
 * | **250** | `\not\approxeq` | Not approximately equal |
 * | **247** | `\approx` | Approximately |
 * | **245-246** | `=` `<` `>` `\lt` `\gt` `\nless` `\ngtr` | Equality, comparison |
 * | **241-244** | `\le` `\leq` `\ge` `\geq` `>=` | Less/greater or equal |
 * | **240** | `\in` `\notin` `\subset` `\supset` ... | Set membership/relations |
 * | **235** | `\land` `\wedge` `\&` | Logical AND |
 * | **232** | `\veebar` `\barwedge` (Xor, Nand, Nor) | Logical XOR, NAND, NOR |
 * | **230** | `\lor` `\vee` `\parallel` | Logical OR |
 * | **220** | `\implies` `\Rightarrow` `\vdash` `\models` | Implication, entailment |
 * | **219** | `\iff` `\Leftrightarrow` `\equiv` | Equivalence |
 * | **200** | `\forall` `\exists` `\exists!` | Quantifiers |
 * | **160** | `\mid` `\vert` (set builder) | Set builder notation |
 * | **19-20** | `,` `;` `\ldots` | Sequence separators |
 *
 * ## Key Relationships
 *
 * - **Comparisons bind tighter than logic**: `x = 1 \lor y = 2` parses as
 *   `(x = 1) \lor (y = 2)`, not `x = (1 \lor y) = 2`
 * - **AND binds tighter than OR**: `a \land b \lor c` parses as
 *   `(a \land b) \lor c`
 * - **Logic operators bind tighter than implication**: `a \lor b \implies c`
 *   parses as `(a \lor b) \implies c`
 *
 * Some constants are defined below for common precedence values.
 *
 * **Note**: MathML defines
 * [some operator precedence](https://www.w3.org/TR/2009/WD-MathML3-20090924/appendixc.html),
 * but it has some issues and inconsistencies. However,
 * whenever possible we adopted the MathML precedence.
 *
 * The JavaScript operator precedence is documented
 * [here](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Operators/Operator_precedence).
 *
 * :::
 *
 * @category Latex Parsing and Serialization
 */
export type Precedence = number;

// > < >= ≥ <= ≤ == === ≡ != ≠ !== ≢ ∈ ∉ ∋ ∌ ⊆ ⊈ ⊂ ⊄ ⊊ ∝ ∊ ∍ ∥ ∦ ∷ ∺ ∻ ∽ ∾ ≁ ≃ ≂ ≄ ≅ ≆ ≇ ≈ ≉ ≊ ≋ ≌ ≍ ≎ ≐ ≑ ≒ ≓ ≖ ≗ ≘ ≙ ≚ ≛ ≜ ≝ ≞ ≟ ≣ ≦ ≧ ≨ ≩ ≪ ≫ ≬ ≭ ≮ ≯ ≰ ≱ ≲ ≳ ≴ ≵ ≶ ≷ ≸ ≹ ≺ ≻ ≼ ≽ ≾ ≿ ⊀ ⊁ ⊃ ⊅ ⊇ ⊉ ⊋ ⊏ ⊐ ⊑ ⊒ ⊜ ⊩ ⊬ ⊮ ⊰ ⊱ ⊲ ⊳ ⊴ ⊵ ⊶ ⊷ ⋍ ⋐ ⋑ ⋕ ⋖ ⋗ ⋘ ⋙ ⋚ ⋛ ⋜ ⋝ ⋞ ⋟ ⋠ ⋡ ⋢ ⋣ ⋤ ⋥ ⋦ ⋧ ⋨ ⋩ ⋪ ⋫ ⋬ ⋭ ⋲ ⋳ ⋴ ⋵ ⋶ ⋷ ⋸ ⋹ ⋺ ⋻ ⋼ ⋽ ⋾ ⋿ ⟈ ⟉ ⟒ ⦷ ⧀ ⧁ ⧡ ⧣ ⧤ ⧥ ⩦ ⩧ ⩪ ⩫ ⩬ ⩭ ⩮ ⩯ ⩰ ⩱ ⩲ ⩳ ⩵ ⩶ ⩷ ⩸ ⩹ ⩺ ⩻ ⩼ ⩽ ⩾ ⩿ ⪀ ⪁ ⪂ ⪃ ⪄ ⪅ ⪆ ⪇ ⪈ ⪉ ⪊ ⪋ ⪌ ⪍ ⪎ ⪏ ⪐ ⪑ ⪒ ⪓ ⪔ ⪕ ⪖ ⪗ ⪘ ⪙ ⪚ ⪛ ⪜ ⪝ ⪞ ⪟ ⪠ ⪡ ⪢ ⪣ ⪤ ⪥ ⪦ ⪧ ⪨ ⪩ ⪪ ⪫ ⪬ ⪭ ⪮ ⪯ ⪰ ⪱ ⪲ ⪳ ⪴ ⪵ ⪶ ⪷ ⪸ ⪹ ⪺ ⪻ ⪼ ⪽ ⪾ ⪿ ⫀ ⫁ ⫂ ⫃ ⫄ ⫅ ⫆ ⫇ ⫈ ⫉ ⫊ ⫋ ⫌ ⫍ ⫎ ⫏ ⫐ ⫑ ⫒ ⫓ ⫔ ⫕ ⫖ ⫗ ⫘ ⫙ ⫷ ⫸ ⫹ ⫺ ⊢ ⊣ ⟂ ⫪ ⫫ <: >:
/** @hidden */
export const COMPARISON_PRECEDENCE: Precedence = 245;

// := $= = += -= −= *= /= //= |\\=| ^= ÷= %= <<= >>= >>>= |\|=| &= ⊻= ≔ ⩴ ≕
/** @hidden */
export const ASSIGNMENT_PRECEDENCE: Precedence = 260;

// Unicode U+2190 to U+2950:
// ← → ↔ ↚ ↛ ↞ ↠ ↢ ↣ ↦ ↤ ↮ ⇎ ⇍ ⇏ ⇐ ⇒ ⇔ ⇴ ⇶ ⇷ ⇸ ⇹ ⇺ ⇻ ⇼ ⇽ ⇾ ⇿ ⟵ ⟶ ⟷ ⟹ ⟺ ⟻ ⟼ ⟽ ⟾ ⟿ ⤀ ⤁ ⤂ ⤃ ⤄ ⤅ ⤆ ⤇ ⤌ ⤍ ⤎ ⤏ ⤐ ⤑ ⤔ ⤕ ⤖ ⤗ ⤘ ⤝ ⤞ ⤟ ⤠ ⥄ ⥅ ⥆ ⥇ ⥈ ⥊ ⥋ ⥎ ⥐ ⥒ ⥓ ⥖ ⥗ ⥚ ⥛ ⥞ ⥟ ⥢ ⥤ ⥦ ⥧ ⥨ ⥩ ⥪ ⥫ ⥬ ⥭ ⥰
// More:
// ⧴ ⬱ ⬰ ⬲ ⬳ ⬴ ⬵ ⬶ ⬷ ⬸ ⬹ ⬺ ⬻ ⬼ ⬽ ⬾ ⬿ ⭀ ⭁ ⭂ ⭃ ⥷ ⭄ ⥺ ⭇ ⭈ ⭉ ⭊ ⭋ ⭌ ￩ ￫ ⇜ ⇝ ↜ ↝ ↩ ↪ ↫ ↬ ↼ ↽ ⇀ ⇁ ⇄ ⇆ ⇇ ⇉ ⇋ ⇌ ⇚ ⇛ ⇠ ⇢ ↷ ↶ ↺ ↻ --> <-- <--> <==>
//
// See unicode.ts for equivalent LaTeX commands
/** @hidden */
export const ARROW_PRECEDENCE: Precedence = 270;

// + - − ¦ |\|| ⊕ ⊖ ⊞ ⊟ |++| ∪ ∨ ⊔ ± ∓ ∔ ∸ ≏ ⊎ ⊻ ⊽ ⋎ ⋓ ⟇ ⧺ ⧻ ⨈ ⨢ ⨣ ⨤ ⨥ ⨦ ⨧ ⨨ ⨩ ⨪ ⨫ ⨬ ⨭ ⨮ ⨹ ⨺ ⩁ ⩂ ⩅ ⩊ ⩌ ⩏ ⩐ ⩒ ⩔ ⩖ ⩗ ⩛ ⩝ ⩡ ⩢ ⩣)
/** @hidden */
export const ADDITION_PRECEDENCE: Precedence = 275;

// * / ⌿ ÷ % & · · ⋅ ∘ × |\\| ∩ ∧ ⊗ ⊘ ⊙ ⊚ ⊛ ⊠ ⊡ ⊓ ∗ ∙ ∤ ⅋ ≀ ⊼ ⋄ ⋆ ⋇ ⋉ ⋊ ⋋ ⋌ ⋏ ⋒ ⟑ ⦸ ⦼ ⦾ ⦿ ⧶ ⧷ ⨇ ⨰ ⨱ ⨲ ⨳ ⨴ ⨵ ⨶ ⨷ ⨸ ⨻ ⨼ ⨽ ⩀ ⩃ ⩄ ⩋ ⩍ ⩎ ⩑ ⩓ ⩕ ⩘ ⩚ ⩜ ⩞ ⩟ ⩠ ⫛ ⊍ ▷ ⨝ ⟕ ⟖ ⟗ ⨟
/** @hidden */
export const MULTIPLICATION_PRECEDENCE: Precedence = 390;

// Rational, Divide
/** @hidden */
export const DIVISION_PRECEDENCE: Precedence = 600;

// The invisible (multiplication) operator
/** @hidden */
export const INVISIBLE_OP_PRECEDENCE: Precedence = 650;

// Power, Square, Overscript
/** @hidden */
export const EXPONENTIATION_PRECEDENCE: Precedence = 700;

// Factorial, Prime
/** @hidden */
export const POSTFIX_PRECEDENCE: Precedence = 810;

/**
 * This indicates a condition under which parsing should stop:
 * - an operator of a precedence higher than specified has been encountered
 * - the last token has been reached
 * - or if a condition is provided, the condition returns true
 *
 * @category Latex Parsing and Serialization
 */
export type Terminator = {
  minPrec: Precedence;
  condition?: (parser: Parser) => boolean;
};

/**
 * **Custom parsing handler.**
 *
 * When this handler is invoked the parser points right after the LaTeX
 * fragment that triggered it.
 *
 * Tokens can be consumed with `parser.nextToken()` and other parser methods
 * such as `parser.parseGroup()`, `parser.parseOptionalGroup()`, etc...
 *
 * If it was in an infix or postfix context, `lhs` will represent the
 * left-hand side argument. In a prefix or matchfix context, `lhs` is `null`.
 *
 * In a superfix (`^`) or subfix (`_`) context (that is if the first token of
 * the trigger is `^` or `_`), `lhs` is `["Superscript", lhs, rhs]`
 * and `["Subscript", lhs, rhs]`, respectively.
 *
 * The handler should return `null` if the tokens could not be parsed
 * (didn't match the syntax that was expected), or the matching expression
 * otherwise.
 *
 * If the tokens were parsed but should be ignored, the handler should
 * return `Nothing`.
 *
 * @category Latex Parsing and Serialization
 */
export type ParseHandler =
  | ExpressionParseHandler
  | SymbolParseHandler
  | FunctionParseHandler
  | EnvironmentParseHandler
  | PostfixParseHandler
  | InfixParseHandler
  | MatchfixParseHandler;

/**
 * @category Latex Parsing and Serialization
 */
export type ExpressionParseHandler = (
  parser: Parser,
  until?: Readonly<Terminator>
) => MathJsonExpression | null;

/**
 * @category Latex Parsing and Serialization
 */
export type PrefixParseHandler = (
  parser: Parser,
  until?: Readonly<Terminator>
) => MathJsonExpression | null;

/**
 * @category Latex Parsing and Serialization
 */
export type SymbolParseHandler = (
  parser: Parser,
  until?: Readonly<Terminator>
) => MathJsonExpression | null;

/**
 * @category Latex Parsing and Serialization
 */
export type FunctionParseHandler = (
  parser: Parser,
  until?: Readonly<Terminator>
) => MathJsonExpression | null;

/**
 * @category Latex Parsing and Serialization
 */
export type EnvironmentParseHandler = (
  parser: Parser,
  until?: Readonly<Terminator>
) => MathJsonExpression | null;

/**
 * @category Latex Parsing and Serialization
 */
export type PostfixParseHandler = (
  parser: Parser,
  lhs: MathJsonExpression,
  until?: Readonly<Terminator>
) => MathJsonExpression | null;

/**
 * @category Latex Parsing and Serialization
 */
export type InfixParseHandler = (
  parser: Parser,
  lhs: MathJsonExpression,
  until: Readonly<Terminator>
) => MathJsonExpression | null;

/**
 * @category Latex Parsing and Serialization
 */
export type MatchfixParseHandler = (
  parser: Parser,
  body: MathJsonExpression
) => MathJsonExpression | null;

/**
 * @category Latex Parsing and Serialization
 */
export type LatexArgumentType =
  | '{expression}' /** A required math mode expression */
  | '[expression]' /** An optional math mode expression */
  | '{text}' /** A required expression in text mode */
  | '[text]' /** An optional expression in text mode */
  | '{unit}' /** A required unit expression, e.g. `3em` */
  | '[unit]' /** An optional unit expression, e.g. `3em` */
  | '{glue}' /** A required glue expression, e.g. `25 mu plus 3em ` */
  | '[glue]' /** An optional glue expression, e.g. `25 mu plus 3em ` */
  | '{string}' /** A required text string, terminated by a non-literal token */
  | '[string]' /** An optional text string, terminated by a non-literal token */
  | '{color}' /** A required color expression, e.g. `red` or `#00ff00` */
  | '[color]'; /** An optional color expression, e.g. `red` or `#00ff00` */

/**
 * A trigger is the set of tokens that will make an entry in the
 * LaTeX dictionary eligible to parse the stream and generate an expression.
 * If the trigger matches, the `parse` handler is called, if available.
 *
 * The trigger can be specified either as a LaTeX string (`latexTrigger`) or
 * as an symbol (`symbolTrigger`). A symbol match several
 * LaTeX expressions that are equivalent, for example `\operatorname{gcd}` or
 *  `\mathbin{gcd}`, match the `"gcd"` symbol
 *
 * `matchfix` operators use `openTrigger` and `closeTrigger` instead.
 *
 * @category Latex Parsing and Serialization
 */

export type Trigger = {
  latexTrigger?: LatexString | LatexToken[];
  symbolTrigger?: MathJsonSymbol;
};

/**
 * Maps a string of LaTeX tokens to a function or symbol and vice-versa.
 * @category Latex Parsing and Serialization
 */

export type BaseEntry = {
  /**
   * Map a MathJSON symbol to this entry.
   *
   * Each entry should have at least a `name` or a `parse` handler.
   *
   * An entry with no `name` cannot be serialized: the `name` is used to map
   * a MathJSON function or symbol name to the appropriate entry for
   * serializing.
   *
   * However, an entry with no `name` can be used to define a synonym (for
   * example for the symbol `\varnothing` which is a synonym for `\emptyset`).
   *
   * If no `parse` handler is provided, only the trigger is used to select this
   * entry. Otherwise, if the trigger of the entry matches the current
   * token, the `parse` handler is invoked.
   */
  name?: MathJsonSymbol;

  /**
   * Transform an expression into a LaTeX string.
   * If no `serialize` handler is provided, the trigger is used.
   */
  serialize?: LatexString | SerializeHandler;

  /**
   * Whether this entry's notation stands on its own, that is: the LaTeX this
   * entry serializes for the bare symbol — the name used as a value, with no
   * operands, as in `["Tuple", "A", "Sin"]` — parses back to that same
   * symbol.
   *
   * This is true of function commands (`\sin`, `\ln`) and of constant and set
   * notations (`\Z`, `\emptyset`, `\varphi`), and false of every notation
   * written in terms of its operands: with no operands, a matchfix, infix,
   * prefix, postfix or big-operator entry yields a fragment such as
   * `\vert\vert` (`Abs`), `!` (`Factorial`) or `\sum` (`Sum`), which does not
   * parse back.
   *
   * When this is not `true`, an unapplied symbol is serialized as
   * `\mathrm{Name}` instead of with this entry's notation. Leaving it unset is
   * therefore always safe — `\mathrm{Name}` parses back to the same symbol —
   * and only costs the nicer spelling.
   *
   * Note that the four number spellings configured on the serializer
   * (`positiveInfinity`, `negativeInfinity`, `notANumber`, `imaginaryUnit`)
   * are recognized on their own and need not be flagged.
   *
   * **Default**: `false`
   */
  standaloneSymbol?: boolean;

  /** @internal The declarations that take the command of `latexTrigger` from
   * this entry. See {@link CommandWord}. */
  _yieldsTo?: CommandWord;
};

/**
 * The declarations that take a LaTeX command from the dictionary entry that
 * reads it as another symbol: `\varphi` is `GoldenRatio`, but `varphi` when
 * `varphi` is declared. `word` is the word of the command.
 *
 * A declaration of the word with the subscript that follows the command
 * always takes the command: `\varphi_1` is `varphi_1` when that name is
 * declared. `bare` tells which declarations of the word alone take it:
 *
 * - `'any'`: every declaration;
 * - `'indexed'`: a declaration that gives a meaning to a subscript (a list, a
 *   function with a definition). `\delta_{ij}` is a Kronecker delta also when
 *   `delta` is a number;
 * - `'none'`: no declaration. A bare `\pi` is the constant, unless `pi` is a
 *   declared function, which the parser reads before it looks at the entry.
 *
 * Only an explicit declaration counts, as in `yieldToCommandWord()`.
 *
 * @internal
 */
export type CommandWord = {
  word: MathJsonSymbol;
  bare: 'any' | 'indexed' | 'none';
};

/**
 * @category Latex Parsing and Serialization
 */
export type DefaultEntry = BaseEntry &
  Trigger & {
    parse?: MathJsonExpression | ExpressionParseHandler;
  };

/**
 * @category Latex Parsing and Serialization
 */
export type ExpressionEntry = BaseEntry &
  Trigger & {
    kind: 'expression'; // Default entry is "expression"

    parse?: MathJsonExpression | ExpressionParseHandler;

    precedence?: Precedence;
  };

/**
 * @category Latex Parsing and Serialization
 */
export type MatchfixEntry = BaseEntry & {
  kind: 'matchfix';
  /**
   * If `kind` is `'matchfix'`: the `openTrigger` and `closeTrigger`
   * properties are required.
   */
  openTrigger: Delimiter | LatexToken[];
  closeTrigger: Delimiter | LatexToken[];

  /** When invoked, the parser is pointing after the close delimiter.
   * The argument of the handler is the body, i.e. the content between
   * the open delimiter and the close delimiter.
   */
  parse?: MatchfixParseHandler;
};

/**
 * @category Latex Parsing and Serialization
 */
export type InfixEntry = BaseEntry &
  Trigger & {
    /**
     * Infix position, with an operand before and an operand after: `a ⊛ b`.
     *
     * Example: `+`, `\times`.
     */
    kind: 'infix';

    /**
     * - **`none`**: a ? b ? c -> syntax error
     * - **`any`**: a + b + c -> +(a, b, c)
     * - **`left`**: a / b / c -> /(/(a, b), c)
     * - **`right`**: a = b = c -> =(a, =(b, c))
     *
     * - `any`-associative operators have an unlimited number of arguments
     * - `left`, `right` or `none` associative operators have two arguments
     *
     */
    associativity?: 'right' | 'left' | 'none' | 'any';

    precedence?: Precedence;

    parse?: string | InfixParseHandler;
  };

/**
 * @category Latex Parsing and Serialization
 */
export type PostfixEntry = BaseEntry &
  Trigger & {
    /**
     * Postfix position, with an operand before: `a ⊛`
     *
     * Example: `!`.
     */
    kind: 'postfix';

    precedence?: Precedence;

    parse?: string | PostfixParseHandler;
  };

/**
 * @category Latex Parsing and Serialization
 */
export type PrefixEntry = BaseEntry &
  Trigger & {
    /**
     * Prefix position, with an operand after: `⊛ a`
     *
     * Example: `-`, `\not`.
     */
    kind: 'prefix';
    precedence: Precedence;

    parse?: string | PrefixParseHandler;
  };

/**
 * A LaTeX dictionary entry for an environment, that is a LaTeX
 * construct using `\begin{...}...\end{...}`.
 * @category Latex Parsing and Serialization
 */
export type EnvironmentEntry = BaseEntry & {
  kind: 'environment';
  parse: EnvironmentParseHandler;
  symbolTrigger: MathJsonSymbol;
};

/**
 * @category Latex Parsing and Serialization
 */
export type SymbolEntry = BaseEntry &
  Trigger & {
    kind: 'symbol';

    /** Used for appropriate wrapping (i.e. when to surround it with parens) */
    precedence?: Precedence;

    parse: MathJsonExpression | SymbolParseHandler;
  };

/**
 * A function is a symbol followed by:
 * - some postfix operators such as `\prime`
 * - an optional list of arguments in an enclosure (parentheses)
 *
 * For more complex situations, for example implicit arguments or
 * inverse functions postfix (i.e. ^{-1}), use a custom parse handler with a
 * entry of kind `expression`.
 * @category Latex Parsing and Serialization
 */
export type FunctionEntry = BaseEntry &
  Trigger & {
    kind: 'function';
    parse?: MathJsonExpression | FunctionParseHandler;

    /**
     * How arguments are parsed:
     * - `'enclosure'` (default): arguments must be enclosed in parentheses,
     *   e.g. `\max(a, b)`.
     * - `'implicit'`: arguments can be provided with or without parentheses,
     *   e.g. `\det A` is parsed as `\det(A)`.
     *   Bare arguments are parsed at multiplication precedence, so
     *   `\det 2A + 1` is parsed as `\det(2A) + 1`.
     */
    arguments?: 'enclosure' | 'implicit';
  };

/**
 *
 * A dictionary entry is a record that maps a LaTeX token or string of tokens
 * ( a trigger) to a MathJSON expression or to a parsing handler.
 *
 * To define custom LaTeX parsing and serialization, pass a `LatexSyntax`
 * instance to the `ComputeEngine` constructor via the `latexSyntax` option.
 * The `LatexSyntax` `dictionary` option **replaces** the default dictionary, so
 * start from `LATEX_DICTIONARY` and append your entries:
 *
 * ```ts
 * import { ComputeEngine, LatexSyntax, LATEX_DICTIONARY } from '@cortex-js/compute-engine';
 *
 * const ce = new ComputeEngine({
 *   latexSyntax: new LatexSyntax({ dictionary: [...LATEX_DICTIONARY, myEntry] }),
 * });
 * ```
 *
 * @category Latex Parsing and Serialization
 *
 */
export type LatexDictionaryEntry = OneOf<
  [
    | ExpressionEntry
    | MatchfixEntry
    | InfixEntry
    | PostfixEntry
    | PrefixEntry
    | SymbolEntry
    | FunctionEntry
    | EnvironmentEntry
    | DefaultEntry,
  ]
>;

/** @internal */
export function isExpressionEntry(
  entry: LatexDictionaryEntry
): entry is ExpressionEntry {
  return !('kind' in entry) || entry.kind === 'expression';
}

/** @internal */
export function isSymbolEntry(
  entry: LatexDictionaryEntry
): entry is SymbolEntry {
  return 'kind' in entry && entry.kind === 'symbol';
}
/** @internal */
export function isFunctionEntry(
  entry: LatexDictionaryEntry
): entry is FunctionEntry {
  return 'kind' in entry && entry.kind === 'function';
}
/** @internal */
export function isMatchfixEntry(
  entry: LatexDictionaryEntry
): entry is MatchfixEntry {
  return 'kind' in entry && entry.kind === 'matchfix';
}
/** @internal */
export function isInfixEntry(entry: LatexDictionaryEntry): entry is InfixEntry {
  return 'kind' in entry && entry.kind === 'infix';
}
/** @internal */
export function isPrefixEntry(
  entry: LatexDictionaryEntry
): entry is PrefixEntry {
  return 'kind' in entry && entry.kind === 'prefix';
}
/** @internal */
export function isPostfixEntry(
  entry: LatexDictionaryEntry
): entry is PostfixEntry {
  return 'kind' in entry && entry.kind === 'postfix';
}
/** @internal */
export function isEnvironmentEntry(
  entry: LatexDictionaryEntry
): entry is EnvironmentEntry {
  return 'kind' in entry && entry.kind === 'environment';
}

/**
 * A LaTeX dictionary is a collection of LaTeX dictionary entries.
 *
 * Each entry in the dictionary indicates how to parse and serialize a
 * particular LaTeX token or string of tokens.
 *
 * @category Latex Parsing and Serialization
 * @internal
 */
export type LatexDictionary = ReadonlyArray<Partial<LatexDictionaryEntry>>;

/**
 * These options control how numbers are parsed and serialized.
 * @category Serialization
 */
export type NumberFormat = {
  positiveInfinity: LatexString;
  negativeInfinity: LatexString;
  notANumber: LatexString;
  imaginaryUnit: LatexString;
  // @todo: percent: LatexString;

  /**
   * A string representing the decimal separator, the string separating
   * the whole portion of a number from the fractional portion, i.e.
   * the "." in "3.1415".
   *
   * Some countries use a comma rather than a dot. In this case it is
   * recommended to use `"{,}"` as the separator: the surrounding brackets
   * ensure there is no additional gap after the comma.
   *
   * **Default**: `"."`
   */
  decimalSeparator: LatexString;

  /**
   * A string representing the separator between groups of digits,
   * to make numbers with many digits easier to read.
   *
   * If a single string is provided, it is used to group digits in the
   * whole and the fractional part of the number. If two strings are provided,
   * the first is used for the whole part and the second for the fractional
   * part.
   *
   * Caution: some values may lead to unexpected results.
   *
   * For example, if the `digitGroupSeparator` is `,` (comma) the expression
   * `\operatorname{Hypot}(1,2)` will parse as `["Hypot", 1.2]` rather than
   * `["Hypot", 1, 2]`. You can however use `{,}` which will avoid this issue
   * and display with correct spacing.
   *
   * **Default**: `"\\,"` (thin space, 3/18mu) (Resolution 7 of the 1948 CGPM)
   */
  digitGroupSeparator: LatexString | [LatexString, LatexString];

  /**
   * Maximum length of digits between digit group separators.
   *
   * If a single number is provided, it is used for the whole and the fractional
   * part of the number. If two numbers are provided, the first is used for the
   * whole part and the second for the fractional part.
   *
   * If '`"lakh"`' is provided, the number is grouped in groups of 2 digits,
   * except for the last group which has 3 digits. For example: `1,00,00,000`.
   *
   *
   * **Default**: `3`
   */
  digitGroup: 'lakh' | number | [number | 'lakh', number];

  exponentProduct: LatexString;
  beginExponentMarker: LatexString;
  endExponentMarker: LatexString;

  truncationMarker: LatexString;

  /**
   * The notation of a repeating decimal.
   *
   * When parsing, `"auto"` accepts all the notations.
   *
   * When serializing, `"auto"` writes an exact repeating decimal (the
   * MathJSON number string `"0.(3)"`) as `0.\overline{3}`, and writes a float
   * with its digits and no repetend mark (`0.333\,333\,333`). A repetend mark
   * parses as an exact rational: with a mark, a LaTeX round trip would change
   * a float into an exact number. The other values select a notation and
   * also apply it to a repeating pattern in the digits of a float. `"none"`
   * never writes a repetend mark.
   *
   * **Default**: `"auto"`
   */
  repeatingDecimal:
    'auto' | 'vinculum' | 'dots' | 'parentheses' | 'arc' | 'none';
};

/** @category Serialization */
export type NumberSerializationFormat = NumberFormat & {
  /**
   * Controls how many digits a number is displayed with. See
   * {@link DisplayDigits}.
   *
   * The LaTeX serializer rounds a float number literal with
   * `{ fractional: n }` and `{ significant: n }`, and writes an exact number
   * in full. `"auto"` needs the engine precision, so only `toLatex()` and the
   * `.latex` getter apply it, when they serialize the expression to MathJSON;
   * the LaTeX serializer writes every digit of the MathJSON number for
   * `"auto"` and `"max"`.
   */
  digits?: DisplayDigits;
  notation: 'auto' | 'engineering' | 'scientific' | 'adaptiveScientific'; // @todo: add | 'percent'
  avoidExponentsInRange:
    undefined | null | [negativeExponent: number, positiveExponent: number];
};

/**
 * What the ambient environment knows about a declared symbol, as reported by
 * the `ParseLatexOptions.resolveSymbol` handler.
 *
 * Declaration is signaled by the *presence* of this record (the handler
 * returns `undefined` for an undeclared symbol), so a declared symbol whose
 * type is not known is `{ type: 'unknown' }` — there is no way to report a
 * type for an undeclared symbol.
 *
 * @category Latex Parsing and Serialization
 */
export type SymbolResolution = {
  /** The type of the symbol, as a `BoxedType` or a type string. */
  type: BoxedType | TypeString;

  /**
   * If true, the symbol has a custom subscript-evaluation handler: subscripts
   * on it are kept as `Subscript` expressions (for the handler to interpret)
   * rather than absorbed into a compound symbol name or read as indexing.
   */
  subscriptEvaluate?: boolean;
};

/** A syntactically ambiguous symbol followed by parentheses.
 *
 * The arguments and ancestry describe the parsed structure, not LaTeX tokens.
 * Source offsets are half-open UTF-16 offsets in normalized LaTeX, as for parse
 * diagnostics. Ancestry runs from the outermost expression to the nearest
 * parent, with one-based operand indices; it includes written Delimiters.
 */
export type ApplicationContext = {
  readonly head: MathJsonSymbol;
  readonly arguments: ReadonlyArray<MathJsonExpression>;
  readonly sourceOffsets: readonly [number, number];
  readonly headSourceOffsets: readonly [number, number];
  readonly ancestors: ReadonlyArray<{
    readonly operator: MathJsonSymbol;
    readonly operandIndex: number;
  }>;
};

/**
 *
 * The LaTeX parsing options can be used with the `ce.parse()` method.
 *
 * @category Latex Parsing and Serialization
 */

export type ParseLatexOptions = NumberFormat & {
  /**
   * Controls the strictness of LaTeX parsing:
   *
   * - `true`: Strict LaTeX syntax required (e.g., `\sin{x}`, `x^{n+1}`)
   * - `false`: Accept relaxed Math-ASCII/Typst-like syntax in addition to
   *   LaTeX (e.g., `sin(x)`, `x^(n+1)`)
   *
   * **Default**: `true`
   */
  strict: boolean;

  /**
   * If true, ignore space characters in math mode.
   *
   * **Default**: `true`
   *
   */
  skipSpace: boolean;

  /**
   * When parsing a decimal number, e.g. `3.1415`:
   *
   * - `"auto"` or `"decimal"`: if a decimal number, parse it as an approximate
   *   decimal number with a whole part and a fractional part
   * - `"rational"`: if a decimal number, parse it as an exact rational number
   *   with a numerator  and a denominator. If not a decimal number, parse
   *   it as a regular number.
   * - `"never"`: do not parse numbers, instead return each token making up
   *  the number (minus sign, digits, decimal marker, etc...).
   *
   * Note: if the number includes repeating digits (e.g. `1.33(333)`),
   * it will be parsed as a decimal number even if this setting is `"rational"`.
   *
   * **Default**: `"auto"`
   *
   */
  parseNumbers: 'auto' | 'rational' | 'decimal' | 'never';

  /**
   * The symbol oracle: invoked when the parser needs to know what the
   * ambient environment knows about a symbol.
   *
   * Return `undefined` if the symbol is undeclared, or a {@link SymbolResolution}
   * record if it is declared. Declaration is the *presence* of the record —
   * a symbol declared with an `unknown` type is still declared (return
   * `{ type: 'unknown' }` for it), which is distinct from returning
   * `undefined`.
   *
   * Lexical bindings and explicit engine declarations take precedence. This
   * handler supplies facts for names without an authoritative declaration;
   * speculative types inferred from earlier uses do not suppress it.
   * Answers are cached by name for a single parse. Use `resolveApplication`
   * for notation choices that depend on an occurrence's syntax or position.
   *
   * Supplied facts belong to the resulting expression: they are retained for
   * deferred canonicalization, including per-call handlers, without declaring
   * symbols in the caller's scope. Changing a handler later does not change
   * the meaning of an already parsed expression.
   *
   * The `symbol` argument is a [valid symbol](/math-json/#symbols).
   */
  resolveSymbol?: (symbol: MathJsonSymbol) => SymbolResolution | undefined;

  /** Interpret an unresolved symbol followed by parentheses.
   *
   * Called after structural parsing for heads without an authoritative type.
   * Explicit declarations, external symbol facts and lexical parameters take
   * precedence. Return `undefined` to retain the usual notation heuristics.
   * Return `apply` or `multiply` to commit an occurrence's reading without
   * declaring its head. The decision is retained in raw MathJSON and survives
   * later canonicalization, including when this handler is supplied per-call.
   *
   * This is a pure syntax policy, not a definition recognizer: a host that uses
   * `=` for definitions should discover headers and declare them before parsing
   * bodies. The hook is not called for bare juxtaposition or square brackets.
   */
  resolveApplication?: (
    context: ApplicationContext
  ) => 'apply' | 'multiply' | undefined;

  /** This handler is invoked when the parser encounters an unexpected token.
   *
   * The `lhs` argument is the left-hand side of the token, if any.
   *
   * The handler can access the unexpected token with `parser.peek`. If
   * it is a token that should be recognized, the handler can consume it
   * by calling `parser.nextToken()`.
   *
   * The handler should return an expression or `null` if the token is not
   * recognized.
   */
  parseUnexpectedToken: (
    lhs: MathJsonExpression | null,
    parser: Parser
  ) => MathJsonExpression | null;

  /**
   * If true, the expression will be decorated with the LaTeX
   * fragments corresponding to each elements of the expression.
   *
   * The top-level expression, that is the one returned by `parse()`, will
   * include the verbatim LaTeX input that was parsed. The sub-expressions
   * may contain a slightly different LaTeX, for example with consecutive spaces
   * replaced by one, with comments removed and with some low-level LaTeX
   * commands replaced, for example `\egroup` and `\bgroup`.
   *
   * **Default:** `false`
   */
  preserveLatex: boolean;

  /**
   * If true, collect opt-in parse-time diagnostics (see {@link ParseDiagnostic})
   * flagging charitable parse decisions — undeclared symbols, application-like
   * juxtaposition read as multiply, discarded `%` comments, and trailing noise
   * dropped by recovery. In non-strict mode, also: letter runs read as a
   * product (`ambiguous-letter-run`), an implicit product read as the whole
   * denominator of a `/` (`ambiguous-denominator`), digits
   * separated by white space read as one number (`ambiguous-digit-groups`), a
   * symbol directly followed by `.digits` read as a product
   * (`ambiguous-letter-decimal`), and a prefix `±` or two signs in a row
   * (`ambiguous-sign`).
   *
   * This flag only takes effect through
   * {@link IComputeEngine.parse | ComputeEngine.parse}, which
   * wires up the collector and attaches the resulting array to the top-level
   * parsed expression's `parseDiagnostics` property. On the standalone
   * `LatexSyntax.parse()` entry point the flag is a silent no-op (that entry
   * returns plain MathJSON with nowhere to attach diagnostics).
   *
   * This is purely additive: enabling it never changes the parse output.
   *
   * **Default:** `false`
   */
  diagnostics?: boolean;

  /**
   * What the lenient grammar (`strict: false`) does with a reading that has
   * a second common reading, that is, with each diagnostic whose code starts
   * with `ambiguous-` (see {@link ParseDiagnostic}):
   *
   * - `"report"`: keep the reading. The diagnostic is reported when
   *   `diagnostics` is `true`.
   * - `"error"`: put an `Error` node in place of the smallest expression that
   *   holds the source span of the diagnostic. The error code is the
   *   diagnostic code, and the error holds the source text of the span:
   *   `["Error", "'ambiguous-sign'", ["LatexString", "'--'"]]`. This works
   *   without `diagnostics: true`, and for every code that starts with
   *   `ambiguous-`.
   *
   * The parser records the source span of the expressions it builds. When
   * no recorded expression holds the span of a diagnostic, for example
   * because a later step rebuilt that part of the result, the `Error` node
   * replaces the whole result. When two diagnostics select nested
   * expressions, the `Error` node of the outer expression is kept.
   *
   * In strict mode (`strict: true`) this option has no effect: the strict
   * grammar reports no `ambiguous-*` diagnostic.
   *
   * **Default:** `"report"`
   */
  onAmbiguity?: 'report' | 'error';

  /**
   * Internal sink invoked once per collected diagnostic when `diagnostics` is
   * enabled. `ce.parse()` wires this to a collector whose contents it attaches
   * to the returned expression. Not part of the public parsing surface.
   *
   * @internal
   */
  onDiagnostic?: (diagnostic: ParseDiagnostic) => void;

  /**
   * Internal hook invoked (when `diagnostics` is enabled) with each bound-
   * variable name a binder parselet deliberately processed via
   * `_pruneUndeclared()`, or whose diagnostics it kept because a domain reads
   * the name (`\{S \mid S \in S(t)\}`). `ce.parse()` uses this to exempt those
   * names from its bound-only post-check assertion: a surviving
   * `undeclared-symbol` for a processed name is a deliberately-kept *free*
   * occurrence (e.g. the lower bound in `\int_x^1 x\,dx`), not a wiring gap.
   * Not part of the public parsing surface.
   *
   * @internal
   */
  onBoundVariable?: (name: string) => void;

  /**
   * Internal hook that says whether a name is a function of a library of the
   * engine. `ce.parse()` wires it. A parser with no engine has no library, and
   * reads every assignment target as a definition. Not part of the public
   * parsing surface.
   *
   * @internal
   */
  isLibraryFunction?: (symbol: MathJsonSymbol) => boolean;

  /**
   * Controls how quantifier scope is determined when parsing expressions
   * like `\forall x. P(x) \rightarrow Q(x)`.
   *
   * - `"tight"`: The quantifier binds only to the immediately following
   *   well-formed formula, stopping at logical connectives (`\rightarrow`,
   *   `\implies`, `\land`, `\lor`, etc.). This follows standard First-Order
   *   Logic conventions. Use explicit parentheses for wider scope:
   *   `\forall x. (P(x) \rightarrow Q(x))`.
   *
   * - `"loose"`: The quantifier scope extends to the end of the expression
   *   or until a lower-precedence operator is encountered.
   *
   * **Default:** `"tight"`
   *
   * @example
   * // With "tight" (default):
   * // \forall x. P(x) \rightarrow Q(x)
   * // parses as: (∀x. P(x)) → Q(x)
   *
   * // With "loose":
   * // \forall x. P(x) \rightarrow Q(x)
   * // parses as: ∀x. (P(x) → Q(x))
   */
  quantifierScope: 'tight' | 'loose';

  /**
   * The variable used for time derivatives in Newton notation
   * (`\dot{x}`, `\ddot{x}`, etc.).
   *
   * When parsing `\dot{x}`, it will be interpreted as `["D", "x", timeDerivativeVariable]`.
   *
   * **Default:** `"t"`
   */
  timeDerivativeVariable: string;

  /**
   * The base of a `\log` with no base subscript.
   *
   * - `10`: `\log x` is `["Log", "x"]`, the common logarithm.
   * - `"e"`: `\log x` is `["Ln", "x"]`, the natural logarithm, as `\ln x` is.
   *
   * A subscript gives the base in both cases (`\log_2 x`). A host that
   * stores the written LaTeX and parses it again passes the same value to the
   * serialize option `bareLogBase`: with `"e"`, `["Log", "x"]` is then
   * written `\log_{10}(x)`, which reads back as `["Log", "x"]`.
   *
   * **Default:** `10`
   */
  bareLogBase?: 10 | 'e';

  /**
   * How `p \pm q` and `p \mp q` are read (also spelled `±`, `\plusmn`, `∓`,
   * and, in the lenient grammar, `+-` and `-+`).
   *
   * - `"measurement"`: `p \pm q` is `["Measurement", p, q]`, a value with an
   *   uncertainty (`3 \pm 0.1`), and `p \mp q` is `["MinusPlus", p, q]`.
   * - `"branches"`: `p \pm q` is `["PlusMinus", p, q]`, the two values
   *   `p - q` and `p + q`, as in the quadratic formula:
   *   `x=\frac{-b\pm\sqrt{b^2-4c}}{2}` is
   *   `["Equal", "x", ["Divide", ["PlusMinus", ["Negate", "b"], ["Sqrt", …]], 2]]`.
   *   `p \mp q` is `["Negate", ["PlusMinus", ["Negate", p], q]]`, the values
   *   `p + q` and `p - q`.
   *   The right operand ends where the right operand of `-` ends:
   *   `a \pm b + c` is `["Add", ["PlusMinus", "a", "b"], "c"]`, the values of
   *   `a ± b + c`, and `a + b \pm c` is
   *   `["PlusMinus", ["Add", "a", "b"], "c"]`.
   *   A sign with no left operand has a left operand of 0: `\pm 2` is
   *   `["PlusMinus", 0, 2]`, and the lenient grammar does not report it as
   *   `ambiguous-sign`.
   *
   * A `PlusMinus` evaluates to the list `[p - q, p + q]`, and the `∓` form
   * to `[p + q, p - q]`. An element-wise operation (arithmetic, a function
   * such as `\cos`) maps over the list, as over any list:
   * `2^{\pm 1}+3^{\mp 1}` is `[7/2, 7/3]`, `2 \cdot \pm 3 + 1` is `[-5, 7]`,
   * and `a \pm b + c` is `[a - b + c, a + b + c]`. Such an operation on two
   * of these lists pairs their elements, so the upper signs of `±` and `∓`
   * in one formula go together: `1 \pm 2 + (3 \pm 4)` is `[-2, 10]`, and
   * `\cos(a \pm b) - (\cos a \cos b \mp \sin a \sin b)` with `a = π` and
   * `b = π/3` is `[0, 0]`. Two signs in a row give the four values as a 2 by
   * 2 list: `a \pm b \pm c` is
   * `[[a - b - c, a + b - c], [a - b + c, a + b + c]]`.
   * An equation or a comparison maps only against a single value: with the
   * quadratic formula, `b = -6` and `c = 5`, the equation is the two
   * equations `[x = 1, x = 5]`, and `3 \pm 2 < 6` is `[True, True]`. Two
   * lists are compared whole: `3 \pm 2 = 4 \pm 1` is `False`. An aggregate
   * reads the two branches as one collection: `\max(3 \pm 2)` is `5`.
   * `First` and `At` read one branch.
   *
   * `PlusMinus` is written `p\pm q`, so a host that stores the written LaTeX
   * passes `"branches"` again when it parses that LaTeX.
   *
   * **Default:** `"measurement"`
   */
  plusMinus?: 'measurement' | 'branches';

  /**
   * The tolerance used when validating inferred range steps from sampled
   * elements (e.g. `[0, 0.1, 0.2, \ldots, 1]`). Two consecutive differences
   * are considered equal when they differ by less than this value.
   *
   * Populated automatically from `ce.tolerance` by `ce.parse()`.
   *
   * **Default:** `ce.tolerance` (typically `1e-7`)
   */
  tolerance: number;
};

/**
 *
 * The expected format of numbers in the LaTeX string can be specified with
 * the `ce.parse()` method.
 *
 * @category Latex Parsing and Serialization
 */

/**
 * An instance of `Parser` is provided to the `parse` handlers of custom
 * LaTeX dictionary entries.
 *
 * @category Latex Parsing and Serialization
 */

export interface Parser {
  readonly options: Readonly<ParseLatexOptions>;

  /** @internal A retained application-shaped juxtaposition, before policy resolution. */
  _isApplicationCandidate?(expr: MathJsonExpression): boolean;

  /** @internal In non-strict mode, read the signed exponent after `^-` or
   * `^+` (`e^-x` is `Power(e, Negate(x))`). Called by the postfix entries
   * triggered by these tokens, with the index after the sign. Returns `null`
   * when no operand follows the sign directly, or in strict mode. */
  _parseLenientSignedExponent?(
    lhs: MathJsonExpression,
    sign: '-' | '+'
  ): MathJsonExpression | null;

  /** @internal The tokens of the superscript that the entries triggered by
   * `^` are reading, from the token after the `^` to the end of the
   * superscript, braces included. `null` when the base has more than one
   * superscript, or when the superscript was read by another route (`**`,
   * `e^-x`). The `MatrixSpace` entry reads it: only a `\times` gives a
   * matrix space, and the parsed product does not keep its sign. */
  _superscriptTokens?(): readonly string[] | null;

  /** @internal In non-strict mode, with diagnostics on, report a
   * `ambiguous-letter-run` when the unbraced script that starts at token
   * `scriptStart` and was just read took only the first letter of a run of
   * letters (`(x)_ab` is `(x)_a·b`). Called by the postfix `_` entry. */
  _emitScriptLetterRunSplit?(
    scriptStart: number,
    script: MathJsonExpression
  ): void;

  /** @internal With diagnostics on, report the symbol `joined` that a
   * primed symbol `base` became when it took the subscripts from the token
   * `subscriptStart` to the index into its name (`x'_{01}` is the
   * derivative of `x_01`). The `undeclared-symbol` diagnostic of `base` is
   * replaced by one for `joined`. Called by the prime entries. */
  _reportJoinedSymbol?(
    base: string,
    joined: string,
    subscriptStart: number
  ): void;

  /** @internal Record that `absorbSubscripts()` did not take the subscript
   * from the `_` token at `underscore` to the token `end` into the name of
   * the symbol `base`, because `base` is an indexed collection and the
   * joined name `name` is not declared. The subscript is then read as an
   * index (`At`), and {@link binderSymbol} gives `name` for that `At`. */
  _recordDeclinedSubscriptJoin?(
    base: string,
    name: string,
    underscore: number,
    end: number
  ): void;

  /** @internal Record that `at` is the element access that the subscript
   * from the `_` token at `underscore` to the token `end` gives on the
   * indexed collection `base`. When {@link _recordDeclinedSubscriptJoin}
   * recorded the same subscript, {@link binderSymbol} gives the joined name
   * for `at`. */
  _recordSubscriptAt?(
    at: MathJsonExpression,
    base: string,
    underscore: number,
    end: number
  ): void;

  /** @internal After the symbol parser read the indexed collection `base`
   * and did not join the subscript at the index to its name (see
   * {@link _recordDeclinedSubscriptJoin}), read that subscript and return
   * the joined name, for a binder position. Otherwise, return `null` with
   * the index unchanged. */
  _takeDeclinedSubscriptJoin?(base: string): string | null;

  /**
   * The name of the innermost environment (`\begin{name} … \end{name}`)
   * whose body is being read, or `null` outside an environment. A row of a
   * `cases` environment records a second reading of an assignment to a
   * subscripted name (see `parseAssign()` in `definitions-core.ts`).
   */
  environmentName?(): string | null;

  /**
   * Record `local` as the second reading of the row expression `expr` of a
   * `cases` environment: the declaration of a block local, which the block
   * branch of `parseCasesEnvironment()` swaps in when the environment turns
   * out to be a block. */
  _recordBlockRowAlternative?(
    expr: MathJsonExpression,
    local: MathJsonExpression
  ): void;

  /** The recorded second reading of a row expression, or `null`. */
  blockRowAlternative?(expr: MathJsonExpression): MathJsonExpression | null;

  /**
   * The name that `expr` declares when it is read in a binder position: the
   * index of a sum or a product, the variable of a comprehension, a function
   * parameter, a local variable of a `where` clause. A symbol is its own
   * name. An element access that the symbol parser made from a subscript on
   * a symbol declared as an indexed collection (`n_{0}` when `n` is a list
   * is read as `At(n, 0)` everywhere else) is the joined name, `n_0`: a
   * binder is a new name, whatever its base is declared as. Any other
   * expression gives `null`.
   *
   * A custom dictionary entry that binds a name (a `with` clause, a loop
   * form) reads the binder with this method, not with `parseSymbol()`,
   * which cannot read `n_{0}` as a new name when `n` is a list. Pass the
   * expression that `parseExpression()` returned for the binding, or its
   * left-hand side, and then rewrite the body with
   * {@link rebindSubscripts}.
   */
  binderSymbol(expr: MathJsonExpression | null | undefined): string | null;

  /**
   * Replace, in `expr`, each element access that the symbol parser made from
   * a subscript on an indexed collection (`At(n, 0)` from `n_{0}`) whose
   * joined name is one of `names` with that name. A binder calls it on its
   * body, and on the bindings that follow the declaration, so that the
   * occurrences of the new name are the name and not an element of the base.
   * The other parts of `expr` are not changed. The parse of a body that
   * precedes the clause (`n_{0} + 1 \operatorname{with} n_{0} = 2`, an infix
   * entry) is rewritten the same way, so a custom clause can bind a name
   * after its body was read. A `Subscript` that the parser made from a
   * joined name in the body of an inner sum or product
   * (`\sum_{m_{n_0}=1}^{3}\sum_{n_0=1}^{2} m_{n_0}`, where the inner sum
   * reads `m_{n_0}` as `m` indexed by `n_0`) is replaced the same way: here
   * it is the name `m_n_0`, the index of the outer sum.
   */
  rebindSubscripts(
    expr: MathJsonExpression,
    names: ReadonlySet<string>
  ): MathJsonExpression;

  /** @internal Replace, in `expr`, each symbol whose name the symbol parser
   * joined from a base and a subscript that is one of the index names
   * `names` with `["Subscript", base, index]`: in the body of
   * `\sum_{k=1}^{3} a_k`, the `a_k` is the base `a` indexed by `k`, not one
   * name. These stay names: a symbol that is one of `names`, a name that an
   * inner binder binds, a name that the host declared or assigned, and a
   * name in the position of the head of a call (`f_k(x)`). The canonical
   * form of the
   * `Subscript` reads the index by value when the index is the variable of
   * an enclosing binder. */
  _subscriptBoundIndexes(
    expr: MathJsonExpression,
    names: ReadonlySet<string>
  ): MathJsonExpression;

  /** @internal Return `If(condition, subject)` for a restriction
   * `subject\{condition\}`, marked so that `_liftRestrictions()` moves its
   * condition to the root of the group that holds it. */
  _restriction(
    subject: MathJsonExpression,
    condition: MathJsonExpression
  ): MathJsonExpression;

  /** @internal Close a group (the whole statement, one comma item, one side
   * of `\to`, the body of `for`, `where` or a big operator, the content of a
   * delimiter or of a LaTeX argument): replace each marked restriction in
   * `expr` by its subject, and wrap `expr` in `If(c, expr)`, where `c` is
   * the `And` of the conditions in written order. The parser calls it at
   * the end of each `parseExpression()` that reads a whole group, and
   * before an infix operator that binds as loosely as `where` or more. A
   * parse function that reads a group with a higher `minPrec` (the body of
   * a big operator) calls it on that group. */
  _liftRestrictions(expr: MathJsonExpression): MathJsonExpression;

  /** @internal In non-strict mode, with diagnostics on, record a diagnostic
   * whose code starts with `ambiguous-` for the tokens
   * `[startToken, endToken)`: the text has a second common reading. A
   * diagnostic with the same code and span as a recorded one is not recorded
   * again. Does nothing in strict mode. */
  _emitAmbiguity?(
    code: string,
    startToken: number,
    endToken: number,
    detail?: Record<string, unknown>
  ): void;

  /**
   * The single symbol oracle: everything the parser knows about `id`.
   *
   * Merges (in priority order) parser-local bindings — sum indices, `Block`/
   * `Function` parameters, tracked in the parser's symbol table — over the
   * `ParseLatexOptions.resolveSymbol` handler (which `ce.parse()` wires
   * to consult explicit engine declarations before external handlers).
   *
   * Returns `undefined` if `id` is undeclared. A declared symbol always gets
   * a record — declaration *presence* is the `!== undefined` check, distinct
   * from type knowledge: a symbol declared with an `unknown` type still
   * resolves (with `type.isUnknown` true). `definedFunction` is true for a
   * function that has a definition (`f(x) := x^2`), not only a declared
   * type.
   */
  resolveSymbol(
    id: MathJsonSymbol,
    purpose?: 'indexed-base'
  ):
    | {
        type: BoxedType;
        subscriptEvaluate?: boolean;
        inferred?: boolean;
        definedFunction?: boolean;
      }
    | undefined;

  /**
   * Whether `id` is a function of a library of the engine, so that a LaTeX
   * assignment cannot define it. A parameter of a function that the parser is
   * reading, and the name of that function, are not the library function. A
   * parser with no engine gives `false`.
   */
  isLibraryFunction(id: MathJsonSymbol): boolean;

  /**
   * Whether `name` is claimed by a `kind: 'function'` dictionary entry's
   * `symbolTrigger` (`log`, `lcm`, `var`, …). Such a name owns its call
   * syntax — including any subscript, which its parser may bind as an
   * argument (`\operatorname{log}_2(x)` is `Log(x, 2)`) — so subscript
   * absorption must not fold `name_sub` into a plain symbol and preempt the
   * function reading.
   *
   * A declared name is not claimed by an entry that reads it as another
   * name: after `ce.declare('log', 'function')`, `\operatorname{log}` is the
   * declared `log`, and it takes a subscript as any other name does.
   */
  isFunctionTriggerName(name: string): boolean;

  /**
   * @internal
   * Whether a dictionary entry gives `name` a reading of its own when it is
   * written `\operatorname{name}`: a `symbolTrigger` of any kind (`sin`,
   * `mean`), or a `latexTrigger` `\operatorname{name}` or `\mathrm{name}`
   * (`\operatorname{var}` is `Variance`).
   */
  _hasDictionaryName?(name: string): boolean;

  /**
   * @internal
   * Whether a dictionary entry reads a call at the current index. Only a
   * name followed by an opening parenthesis, after an optional subscript,
   * can be a call: an entry that reads an implicit argument (`\mathrm{tr}`)
   * does not count without one. The first `kind: 'function'` entry that
   * accepts the name decides, else the first `kind: 'expression'` entry:
   * the reading is a call when it is an
   * expression with an operator (`\operatorname{Li}_{n}(z)` is
   * `PolyLog(n, z)`), or when a function entry gives a name and arguments
   * follow (`\operatorname{erf}(z)`). A name with no arguments
   * (`\mathrm{tr}`) and an entry that gives a symbol (`\mathrm{e}` is
   * `ExponentialE`) are not calls. Only an entry whose trigger matches more
   * than one token counts: a trigger of one token (`\mathrm`, which reads
   * units) and an entry with no trigger match any name. The entries are
   * tried speculatively: the index and the diagnostics are restored.
   */
  _atFunctionCall?(): boolean;

  pushSymbolTable(): void;

  popSymbolTable(): void;

  addSymbol(id: MathJsonSymbol, type: BoxedType | TypeString): void;

  /**
   * @internal
   * Diagnostics: a seq-based checkpoint (the next sequence id) for
   * {@link _rollbackDiagnostics}/{@link _pruneUndeclared}.
   */
  _diagnosticsCheckpoint(): number;

  /**
   * @internal
   * Diagnostics: discard every diagnostic collected since `checkpoint`.
   */
  _rollbackDiagnostics(checkpoint: number): void;

  /**
   * @internal
   * Diagnostics: copies of the diagnostics collected since `checkpoint` and
   * still present. With {@link _replayDiagnostics}, a parselet that uses
   * again a result it read before records the diagnostics of that reading
   * again. Empty when diagnostics are off.
   */
  _diagnosticsSince(checkpoint: number): readonly object[];

  /**
   * @internal
   * Diagnostics: record again diagnostics that {@link _diagnosticsSince}
   * returned, as new entries after every diagnostic collected so far.
   */
  _replayDiagnostics(entries: readonly object[]): void;

  /**
   * @internal
   * True when `body`, the body that the `parse` handler of a matchfix entry
   * receives, holds no expression: the enclosure is empty (`()`) or holds
   * only decoration (`(\displaystyle)`). The parser gives the symbol
   * `Nothing` for such a body. That symbol is also the value of an authored
   * `\mathrm{Nothing}`, as in `(\mathrm{Nothing})`, which is an operand: for
   * that body this function returns `false`. A handler that reads a `Nothing`
   * body as "no operand" calls this function instead of `isEmptySequence()`.
   */
  _isEmptyMatchfixBody(body: MathJsonExpression | null | undefined): boolean;

  /**
   * @internal
   * Diagnostics: retroactively remove `undeclared-symbol` diagnostics for the
   * bound-variable `names` collected at or after `checkpoint`. When
   * `bodyStartToken` is given, pruning is span-aware: only references within
   * the body (`>= bodyStartToken`) or an explicit declaration span
   * (`declSpanTokens`, token ranges) are removed, leaving same-named free
   * references in limit/bound sub-expressions flagged. A reference inside
   * one of the `keepSpanTokens` stays flagged (the domain `[0, x]` of
   * `\{x \mid x \in [0, x]\}`). Token indices.
   */
  _pruneUndeclared(
    names: Iterable<string>,
    checkpoint: number,
    bodyStartToken?: number,
    declSpanTokens?: readonly [number, number][],
    keepSpanTokens?: readonly [number, number][]
  ): void;

  /**
   * @internal
   * Diagnostics: record that the domain `S` of the membership `v \in S`,
   * the call `membership`, is the tokens `[startToken, endToken)`. No-op
   * unless diagnostics are enabled. A rebuilt copy of the call
   * (`rebindSubscripts()`) keeps the record.
   */
  _recordMembershipDomain(
    membership: MathJsonExpression,
    startToken: number,
    endToken: number
  ): void;

  /**
   * @internal
   * Diagnostics: the tokens of the domain of the membership `membership`,
   * recorded by {@link _recordMembershipDomain}, or `undefined` when none
   * was recorded.
   */
  _membershipDomainSpan(
    membership: MathJsonExpression
  ): [number, number] | undefined;

  /**
   * @internal
   * Diagnostics: retroactively remove `juxtaposition-as-multiply` diagnostics
   * whose `detail.name` is `name`, collected at or after `checkpoint`. Used by
   * parselets that reinterpret an application-shaped left operand (e.g.
   * `f(x) := …`, where `f(x)` is consumed as a function signature, not a
   * product) so the head no longer reports a spurious multiplication.
   */
  _pruneJuxtaposition(name: string, checkpoint: number): void;

  /**
   * @internal
   * In non-strict mode, read the run of letters at the index as its parts,
   * with the rule of the other letter runs: the longest spelled-out Greek
   * names, and single letters between them (`nalpha` is `n`, `alpha`; `pi`
   * is `Pi`). Each part is reported as a symbol reference, and a run read
   * as more than one part with a name in it reports `ambiguous-letter-run`.
   * Return `null`, with the index unchanged, in strict mode or when no
   * letter is at the index.
   */
  _parseLetterRunParts(): MathJsonExpression[] | null;

  /**
   * @internal
   * Diagnostics: record a diagnostic with `code` spanning the tokens
   * `[startToken, endToken)`. No-op unless diagnostics are enabled.
   */
  emitDiagnostic(
    code: string,
    startToken: number,
    endToken: number,
    detail?: Record<string, unknown>
  ): void;

  /**
   * @internal
   * Diagnostics: checkpoint captured before the left operand of the innermost
   * in-progress `parseExpression`. Used by infix binder parselets (`\mapsto`).
   */
  readonly operandDiagnosticCheckpoint: number;

  /**
   * @internal
   * Diagnostics: while the `parse` handler of a matchfix entry runs, the
   * checkpoint captured before the parser read the body of that enclosure.
   * Every diagnostic collected since this checkpoint is inside the
   * enclosure. A handler that reads the body as a binder (the set-builder
   * `\{x \mid x > 0\}`) gives it to {@link _pruneUndeclared}.
   */
  readonly matchfixBodyDiagnosticCheckpoint: number;

  /**
   * @internal
   * The token index at which the left operand of the innermost in-progress
   * `parseExpression` began. Lets an infix parselet inspect how its
   * already-parsed left operand was SPELLED (the set operators use it to tell
   * a bracket pair from an explicit `\operatorname{List}(…)`).
   */
  readonly operandStartIndex: number;

  /**
   * @internal
   * Fold `rhs` into an associative operator chain headed by `op` — the same
   * result as `foldAssociativeOperator(op, lhs, rhs)` — reusing `lhs`'s array
   * when it is this parser's owned chain (see `ownedChain`), so that a flat
   * chain `a+b+c+…` grows by appending instead of by copying at every
   * operator. The array returned becomes the owned chain.
   */
  _appendAssociativeOperand(
    op: string,
    lhs: MathJsonExpression,
    rhs: MathJsonExpression
  ): MathJsonExpression;

  /**
   * @internal
   * The chain array most recently returned by `_appendAssociativeOperand` at
   * the innermost in-progress `parseExpression` (or `null`). It was
   * allocated by this parser and, until the infix loop hands it on as an
   * operand of a larger expression, the loop's left operand is the only
   * reference to it — which is what licenses extending it in place. Handlers
   * that give an `Add` chain extra meaning (the ellipsis expansion) may rely
   * on the owned chain having been built through them: an owned `Add` chain
   * carries no `ContinuationPlaceholder`.
   */
  readonly ownedChain: MathJsonExpression | null;

  /** True if currently parsing inside a quantifier body (ForAll, Exists, etc.) */
  readonly inQuantifierScope: boolean;

  /** Enter a quantifier scope for parsing the body of ForAll, Exists, etc. */
  enterQuantifierScope(): void;

  /** Exit the current quantifier scope */
  exitQuantifierScope(): void;

  /** The index of the current token */
  index: number;

  /** @internal Run `read` with the current token at `index`, then put the
   * index back. Unlike an assignment to `index`, moving back to an earlier
   * token does not remove the diagnostics recorded for the tokens after it:
   * `read` looks at tokens that are already parsed (the start of the left
   * operand of an infix operator) and does not parse them again. */
  _readAt<T>(index: number, read: () => T): T;

  /** True if the last token has been reached.
   * Consider also `atTerminator()`.
   */
  readonly atEnd: boolean;

  /** Return true if the terminator condition is met or if the last token
   * has been reached.
   */
  atTerminator(t: Terminator | undefined): boolean;

  /** Return the next token, without advancing the index */
  readonly peek: LatexToken;

  /** Return the next token and advance the index */
  nextToken(): LatexToken;

  /** Return a string representation of the expression
   * between `start` and `end` (default: the whole expression)
   *
   *
   */
  latex(start: number, end?: number): string;

  /**
   * Return an error expression with the specified code and arguments.
   *
   * The returned `Error` expression includes `sourceOffsets` metadata with
   * zero-based, end-exclusive offsets into the serialized LaTeX. Missing-operand
   * errors use a collapsed (zero-width) range at the position where the operand
   * was expected.
   */
  error(
    code: string | [string, ...MathJsonExpression[]],
    fromToken: number
  ): MathJsonExpression;

  /**
   * Return source offsets for a token range, as zero-based, end-exclusive
   * character offsets into the serialized LaTeX (`tokensToString`). For input
   * that round-trips unchanged (e.g. editor-generated LaTeX), these match the
   * original input string.
   */
  sourceOffsets(
    startToken: number,
    endToken?: number
  ): [start: number, end: number];

  /** If there are any space, advance the index until a non-space is encountered */
  skipSpace(): boolean;

  /** Skip over "visual space" which
  includes space tokens, empty groups `{}`, and commands such as `\,` and `\!` */
  skipVisualSpace(): void;

  /**
   * @internal
   * Token indices where the parser does not read past a spacing command
   * (`\,`, `\quad`, `\hspace{…}`, …): `skipVisualSpace()` does not skip it
   * (it still skips white space and `{}`), and the number parser does not
   * read it as a digit group separator. `null` (the default) means that
   * there is no such index.
   *
   * A parselet sets this while it reads a part of its input, and restores the
   * previous value after. The subscript of `\delta` uses it: each spacing
   * command at the top level of the subscript separates two indices, so
   * `\delta_{n+1\,2}` has the indices `n + 1` and `2`, not `n + 12` (the
   * default digit group separator is `\,`, as in `1\,000`).
   */
  _visualSpaceStops: ReadonlySet<number> | null;

  /**
   * @internal
   * True if the token at `index` is a `<space>` token that is a `~` in the
   * input. The tokenizer gives the same token for `~` and for a space; the
   * unit argument of a siunitx command (`\qty{3}{m~s^{-1}}`) reads `~` as a
   * product of two units, and a space as nothing.
   */
  _isTilde(index: number): boolean;

  /** If the next token matches the target advance and return true. Otherwise
   * return false
   */
  match(token: LatexToken): boolean;

  /** Return true if the next tokens match the argument, an array of tokens, or null otherwise
   */
  matchAll(tokens: LatexToken[]): boolean;

  /** Return the next token if it matches any of the token in the argument or null otherwise
   */
  matchAny(tokens: LatexToken[]): LatexToken;

  /** If the next token is a character, return it and advance the index
   * This includes plain characters (e.g. 'a', '+'...), characters
   * defined in hex (^^ and ^^^^), the `\char` and `\unicode` command.
   */
  parseChar(): string | null;

  /**
   * Parse an expression in a LaTeX group enclosed in curly brackets `{}`.
   * These are often used as arguments to LaTeX commands, for example
   * `\frac{1}{2}`.
   *
   * Return `null` if none was found
   * Return `Nothing` if an empty group `{}` was found
   */
  parseGroup(): MathJsonExpression | null;

  /**
   * Some LaTeX commands (but not all) can accept arguments as single
   * tokens (i.e. without braces), for example `^2`, `\sqrt3` or `\frac12`
   *
   * This argument will usually be a single token, but can be a sequence of
   * tokens (e.g. `\sqrt\frac12` or `\sqrt\operatorname{speed}`).
   *
   * The following tokens are excluded from consideration in order to fail
   * early when encountering a likely syntax error, for example `x^(2)`
   * instead of `x^{2}`. With `(` in the list of excluded tokens, the
   * match will fail and the error can be recovered.
   *
   * The excluded tokens include `!"#$%&(),/;:?@[]`|~", `\left`, `\bigl`, etc...
   */
  parseToken(): MathJsonExpression | null;

  /**
   * Parse an expression enclosed in a LaTeX optional group enclosed in square brackets `[]`.
   *
   * Return `null` if none was found.
   */
  parseOptionalGroup(): MathJsonExpression | null;

  /** Parse an enclosure (open paren/close paren, etc..) and return the expression inside the enclosure */
  parseEnclosure(): MathJsonExpression | null;

  /**
   * Some LaTeX commands have arguments that are not interpreted as
   * expressions, but as strings. For example, `\begin{array}{ccc}` (both
   * `array` and `ccc` are strings), `\color{red}` or `\operatorname{lim sup}`.
   *
   * If the next token is the start of a group (`{`), return the content
   * of the group as a string. This may include white space, and it may need
   * to be trimmed at the start and end of the string.
   *
   * LaTeX commands are typically not allowed inside a string group (for example,
   * `\alpha` would result in an error), but we do not enforce this.
   *
   * If `optional` is true, this should be an optional group in square brackets
   * otherwise it is a regular group in braces.
   *
   * If `rawTokens` is provided, the raw (un-normalized) tokens of the group
   * content are appended to it — useful when the same content must be matched
   * verbatim later (the returned string normalizes commands such as `\alpha`
   * to unicode, which is lossy).
   */
  parseStringGroup(optional?: boolean, rawTokens?: LatexToken[]): string | null;

  /**
   * A symbol can be:
   * - a single-letter symbol: `x`
   * - a single LaTeX command: `\pi`
   * - a multi-letter symbol: `\operatorname{speed}`
   */
  parseSymbol(until?: Partial<Terminator>): MathJsonExpression | null;

  /**
   * Parse an expression in a tabular format, where rows are separated by `\\`
   * and columns by `&`.
   *
   * An empty cell is indicated with `Nothing`, also when it ends its row. The
   * columns after the last one that holds an expression in some row are left
   * out. A row with no `&` and no expression is an empty array.
   */
  parseTabular(): null | MathJsonExpression[][];

  /**
   * Parse an argument list, for example: `(12, x+1)` or `\left(x\right)`
   *
   * - 'enclosure' : will look for arguments inside an enclosure
   *    (an open/close fence) (**default**)
   * - 'implicit': either an expression inside a pair of `()`, or just a primary
   *    (i.e. we interpret `\cos x + 1` as `\cos(x) + 1`)
   *
   * Return an array of expressions, one for each argument, or `null` if no
   * argument was found.
   */
  parseArguments(
    kind?: 'implicit' | 'enclosure',
    until?: Terminator
  ): ReadonlyArray<MathJsonExpression> | null;

  /**
   * Parse one or more `{...}` groups as an argument list, exactly as if
   * they were a parenthesized argument list: `\gcd{a,b}` ≡ `\gcd(a,b)`,
   * and consecutive groups are successive arguments (`\mod{x}{2}` ≡
   * `\mod(x,2)`, the TeX multi-argument-macro habit). A group whose
   * content is a comma sequence contributes each element as an argument.
   *
   * An empty group is not an argument (`{}` is spacing/grouping
   * decoration), and no group at all returns `null`.
   *
   * Used as a fallback after `parseArguments('enclosure')` for
   * dictionary-registered function heads, where the writer's intent is
   * unambiguous even though the braces render invisibly.
   */
  parseBraceArguments(): ReadonlyArray<MathJsonExpression> | null;

  /**
   * Parse a postfix operator, such as `'` or `!`.
   *
   * Prefix, infix and matchfix operators are handled by `parseExpression()`
   *
   */

  parsePostfixOperator(
    lhs: MathJsonExpression | null,
    until?: Partial<Terminator>
  ): MathJsonExpression | null;

  /**
   * Parse an expression:
   *
   * ```
   * <expression> ::=
   *  | <primary> ( <infix-op> <expression> )?
   *  | <prefix-op> <expression>
   *
   * <primary> :=
   *   (<number> | <symbol> | <function-call> | <matchfix-expr>)
   *   (<subsup> | <postfix-operator>)*
   *
   * <matchfix-expr> :=
   *   <matchfix-op-open> <expression> <matchfix-op-close>
   *
   * <function-call> ::=
   *   | <function><matchfix-op-group-open><expression>[',' <expression>]<matchfix-op-group-close>
   * ```
   *
   * This is the top-level parsing entry point.
   *
   * Stop when an operator of precedence less than `until.minPrec`
   * or the sequence of tokens `until.tokens` is encountered
   *
   * `until` is `{ minPrec:0 }` by default.
   */
  parseExpression(until?: Partial<Terminator>): MathJsonExpression | null;

  /**
   * Parse a number.
   */
  parseNumber(): MathJsonExpression | null;

  /**
   * Boundaries are used to detect the end of an expression.
   *
   * They are used for unusual syntactic constructs, for example
   * `\int \sin x dx` where the `dx` is not an argument to the `\sin`
   * function, but a boundary of the integral.
   *
   * They are also useful when handling syntax errors and recovery.
   *
   * For example, `\begin{bmatrix} 1 & 2 { \end{bmatrix}` has an
   * extraneous `{`, but the parser will attempt to recover and continue
   * parsing when it encounters the `\end{bmatrix}` boundary.
   */
  addBoundary(boundary: LatexToken[]): void;
  removeBoundary(): void;
  get atBoundary(): boolean;
  matchBoundary(): boolean;
  boundaryError(
    msg: string | [string, ...MathJsonExpression[]]
  ): MathJsonExpression;
}

/** How to serialize a root, i.e. `\sqrt{x}`, `x^{1/2}` or `x^\frac12`.
 *
 * @category Latex Parsing and Serialization
 */
export type RootStyle = 'radical' | 'quotient' | 'solidus';

/** How to serialize a fraction.
 *
 * @category Latex Parsing and Serialization
 */
export type FractionStyle =
  | 'quotient'
  | 'block-quotient'
  | 'inline-quotient'
  | 'inline-solidus'
  | 'nice-solidus'
  | 'reciprocal'
  | 'factor';

/** How to serialize the logic operators.
 *
 * @category Latex Parsing and Serialization
 */
export type LogicStyle = 'word' | 'boolean' | 'uppercase-word' | 'punctuation';

/** How to serialize a fractional power.
 *
 * @category Latex Parsing and Serialization
 */
export type PowerStyle = 'root' | 'solidus' | 'quotient';

/** How to serialize a numeric set, i.e. `\R^*`, `\R \setminus \lbrace 0\rbrace`.
 *
 * @category Latex Parsing and Serialization
 */
export type NumericSetStyle =
  'compact' | 'regular' | 'interval' | 'set-builder';

/** How to serialize collection indexing (the `At` operator).
 *
 * @category Latex Parsing and Serialization
 */
export type IndexStyle = 'subscript' | 'bracket';

/** The bars of an absolute value: `\left|x\right|`, `\lvert x\rvert` or
 * `|x|`.
 *
 * @category Latex Parsing and Serialization
 */
export type AbsoluteValueStyle = 'left-right' | 'lvert' | 'bar';

/** Whether a thin space `\,` is written before the differential of an
 * integral: `\int f(x)\, \differentialD x` or `\int f(x) \differentialD x`.
 *
 * @category Latex Parsing and Serialization
 */
export type DifferentialSpaceStyle = 'thin-space' | 'none';

/** The delimiter at an open end of an interval: a parenthesis, `(a, b)` and
 * `[a, b)`, or a reversed bracket, `]a, b[` and `[a, b[`.
 *
 * @category Latex Parsing and Serialization
 */
export type OpenIntervalStyle = 'parentheses' | 'reversed-brackets';

/** The separator between the bounds of an interval: `[a, b]` or `[a; b]`.
 *
 * @category Latex Parsing and Serialization
 */
export type IntervalSeparatorStyle = 'comma' | 'semicolon';

/** The command of `LessEqual` and `GreaterEqual`: `\le`/`\ge` or
 * `\leqslant`/`\geqslant`.
 *
 * @category Latex Parsing and Serialization
 */
export type InequalityStyle = 'le' | 'leqslant';

/** The command of `EmptySet`: `\emptyset` or `\varnothing`.
 *
 * @category Latex Parsing and Serialization
 */
export type EmptySetStyle = 'emptyset' | 'varnothing';

/** The command of `Implies`: `\implies` or `\Rightarrow`.
 *
 * @category Latex Parsing and Serialization
 */
export type ImpliesStyle = 'implies' | 'Rightarrow';

/** A serialization style option: either a constant, or a function of the
 * expression and of its nesting level.
 *
 * @category Latex Parsing and Serialization
 */
export type StyleOption<T extends string> =
  T | ((expr: MathJsonExpression, level: number) => T);

/**
 *
 * The LaTeX serialization options can used with the `expr.toLatex()` method.
 *
 * @category Latex Parsing and Serialization
 */

export type SerializeLatexOptions = NumberSerializationFormat & {
  /**
   * If true, prettify the LaTeX output.
   *
   * For example, render `x\cdot y^{-1}` as `\frac{x}{y}`, and
   * `\frac{1}{a}\cdot\frac{1}{b}` as `\frac{1}{ab}`. A product whose only
   * denominators are those of quotients with a numerator other than 1 keeps
   * its factors, so that it reads back as the same expression:
   * `90\frac{x}{y}` stays `90\times\frac{x}{y}`.
   *
   */
  prettify: boolean;

  /**
   * Controls the materialization of the lazy collections.
   *
   * - If `true`, lazy collections are materialized, i.e. it is rendered as a
   *   LaTeX expression with all its elements.
   * - If `false`, the expression is not materialized, i.e. it is
   *   rendered as a LaTeX command with its arguments.
   * - If a number is provided, it is the maximum number of elements
   *   that will be materialized.
   * - If a pair of numbers is provided, it is the number of elements
   *   of the head and the tail that will be materialized, respectively.
   */
  materialization: boolean | number | [number, number];

  /**
   * LaTeX used to render the constant `ExponentialE`, the counterpart of
   * `imaginaryUnit`. Use `e` or `\mathrm{e}` to match the glyph used for
   * the imaginary unit.
   *
   * Serialization only: `\exponentialE`, `\mathrm{e}` and `\operatorname{e}`
   * are always read as the constant.
   *
   * @default `\exponentialE`
   */
  exponentialE?: LatexString;

  /**
   * The base of a `\log` with no base subscript in the LaTeX that is
   * written, the counterpart of the parse option `bareLogBase`. Pass the same
   * value to both when the written LaTeX is parsed again.
   *
   * - `10`: `["Log", "x"]` is written `\log(x)`.
   * - `"e"`: `["Log", "x"]` is written `\log_{10}(x)`, so that it is not
   *   read as the natural logarithm. `["Ln", "x"]` is written `\ln(x)` with
   *   either value.
   *
   * @default `10`
   */
  bareLogBase?: 10 | 'e';

  /**
   * LaTeX string used to render an invisible multiply, e.g. in '2x'.
   *
   * If empty, both operands are concatenated, i.e. `2x`.
   *
   * Use `\cdot` to insert a `\cdot` operator between them, i.e. `2 \cdot x`.
   *
   * Empty by default.
   */
  invisibleMultiply: LatexString;

  /**
   * LaTeX string used to render [mixed numbers](https://en.wikipedia.org/wiki/Fraction#Mixed_numbers) e.g. '1 3/4'.
   *
   * Leave it empty to join the main number and the fraction, i.e. render it
   * as `1\frac{3}{4}`.
   *
   * Use `+` to insert an explicit `+` operator between them,
   *  i.e. `1+\frac{3}{4}`
   *
   * Empty by default.
   */
  invisiblePlus: LatexString;

  /**
   * LaTeX string used to render an explicit multiply operator.
   *
   * For example, `\times`, `\cdot`, etc...
   *
   * Default: `\times`
   */
  multiply: LatexString;

  /**
   * Serialize the expression `["Error", "'missing'"]`,  with this LaTeX string
   *
   */
  missingSymbol: LatexString; // e.g. '\\placeholder{}'

  /**
   * How to serialize keyword constructs (`if`/`then`/`else`, `for`, `where`,
   * `and`, `or`, the quantifiers, …).
   *
   * - `'text'` (default): `\text{if }`, `\text{ then }`, … — the conventional
   *   spelling. Spacing is encoded manually inside the braces.
   * - `'keyword'`: `\keyword{if}`, `\keyword{then}`, … — a math-mode command
   *   whose renderer applies symmetric keyword spacing. Requires the rendering
   *   environment to define `\keyword`.
   * - `'operatorname'`: `\operatorname{if}`, … — operator-name spacing.
   *
   * All three spellings parse back to the same expression.
   *
   * @default 'text'
   */
  keywordStyle: 'text' | 'keyword' | 'operatorname';

  // Styles
  //
  // Each style option can be either a constant (e.g. `rootStyle: 'solidus'`)
  // or a function of the expression and its nesting level (e.g.
  // `rootStyle: (expr, level) => level > 2 ? 'solidus' : 'radical'`).
  applyFunctionStyle: StyleOption<DelimiterScale>;

  groupStyle: StyleOption<DelimiterScale>;

  rootStyle: StyleOption<RootStyle>;

  fractionStyle: StyleOption<FractionStyle>;

  logicStyle: StyleOption<LogicStyle>;

  powerStyle: StyleOption<PowerStyle>;

  numericSetStyle: StyleOption<NumericSetStyle>;

  /**
   * The bars of an absolute value (`Abs`, and `Count` of a set written
   * `|S|`).
   *
   * - `'left-right'` (default): `\left|x\right|`
   * - `'lvert'`: `\lvert x\rvert`
   * - `'bar'`: `|x|`. A body with a bar of its own (a nested absolute
   *   value) is written `\left|{…}\right|`, `\left|{|x|-1}\right|`, so that it
   *   reads back as written.
   *
   * The `groupStyle` option `'big'` writes `\Bigl\vert x\Bigr\vert`.
   */
  absoluteValueStyle: StyleOption<AbsoluteValueStyle>;

  /**
   * Whether a thin space is written before the differential of an
   * integral.
   *
   * - `'thin-space'` (default): `\int\!\sin(x)\, \differentialD x`
   * - `'none'`: `\int\!\sin(x) \differentialD x`
   */
  differentialSpaceStyle: StyleOption<DifferentialSpaceStyle>;

  /**
   * The delimiter at an open end of an interval.
   *
   * - `'parentheses'` (default): `x\in\lparen a, b\rparen`,
   *   `x\in\lbrack a, b\rparen`. An open interval in a position where nothing
   *   else marks it as a set is written `\rbrack a, b\lbrack`, since `(a, b)`
   *   reads back as a pair.
   * - `'reversed-brackets'`: `x\in\rbrack a, b\lbrack`,
   *   `x\in\lbrack a, b\lbrack` (the ISO 80000-2 notation).
   */
  openIntervalStyle: StyleOption<OpenIntervalStyle>;

  /**
   * The separator between the bounds of an interval.
   *
   * - `'comma'` (default): `x\in\lbrack a, b\rbrack`
   * - `'semicolon'`: `x\in\lbrack a; b\rbrack`, the usual notation where the
   *   decimal separator is a comma.
   *
   * The function form `\mathrm{Interval}(a, b)`, used for a closed interval in
   * a position where nothing else marks it as a set, keeps its comma.
   */
  intervalSeparatorStyle: StyleOption<IntervalSeparatorStyle>;

  /**
   * The command of `LessEqual` and `GreaterEqual`.
   *
   * - `'le'` (default): `x\le y`, `x\ge y`
   * - `'leqslant'`: `x\leqslant y`, `x\geqslant y`
   */
  inequalityStyle: StyleOption<InequalityStyle>;

  /**
   * The command of `EmptySet`.
   *
   * - `'emptyset'` (default): `\emptyset`
   * - `'varnothing'`: `\varnothing`
   */
  emptySetStyle: StyleOption<EmptySetStyle>;

  /**
   * The command of `Implies`.
   *
   * - `'implies'` (default): `p\implies q`
   * - `'Rightarrow'`: `p\Rightarrow q`
   */
  impliesStyle: StyleOption<ImpliesStyle>;

  /**
   * Notation used to serialize collection indexing (the `At` operator), e.g.
   * `["At", v, 1]`.
   *
   * - `'bracket'` (default): `v[1]`, `M[i,j]` — programming-style indexing,
   *   which always round-trips back to `At` even when the collection symbol
   *   is not declared.
   * - `'subscript'`: `v_1`, `M_{i,j}` — conventional mathematical notation,
   *   symmetric with how subscript indexing of an `indexed_collection`
   *   parses; only round-trips when the base is declared as a collection.
   */
  indexStyle: StyleOption<IndexStyle>;

  /**
   * When `true`, member-access heads serialize to dot notation:
   * - `PointX(p)` → `p.x`
   * - `PointY(p)` → `p.y`
   * - `PointZ(p)` → `p.z`
   * - `Real(z)` → `z.\operatorname{real}`
   * - `Imaginary(z)` → `z.\operatorname{imag}`
   * - `Length(L)` → `L.\operatorname{count}`
   * - `Sum(L)` → `L.\operatorname{total}`
   * - `Max(L)` → `L.\max`
   * - `Min(L)` → `L.\min`
   * - `Mean(L)` → `L.\operatorname{mean}`
   * - `Median(L)` → `L.\operatorname{median}`
   * - `StandardDeviation(L)` → `L.\operatorname{stdev}`
   * - `Sort(L)` → `L.\operatorname{sort}`
   * - `Unique(L)` → `L.\operatorname{unique}`
   *
   * When `false` (default), the standard function-call form is used.
   *
   * Only applies to arity-1 forms. Multi-operand forms (e.g. `Sum` with
   * an index tuple) keep their standard serialization even when this is `true`.
   *
   * **Serializer-only.** This flag has no effect on parsing. All input
   * forms continue to parse as before regardless of the flag (e.g. `|L|`,
   * `\operatorname{count}(L)`, and `L.\operatorname{count}` all parse to
   * `["Length", L]` whether `dotNotation` is on or off). The flag only
   * decides which form the serializer emits.
   *
   * Set engine-wide via `ce.latexOptions.dotNotation = true`, or per-call
   * via `expr.toLatex({ dotNotation: true })`.
   *
   * **Default**: `false`
   */
  dotNotation: boolean;

  /**
   * When true, serialize angle quantities in degrees-minutes-seconds format.
   * When false (default), use decimal degrees.
   *
   * @default false
   *
   * @example
   * ```typescript
   * const ce = new ComputeEngine();
   * const angle = ce.expr(['Quantity', 9.5, 'deg']);
   *
   * // DMS format
   * angle.latex({ dmsFormat: true });  // "9°30'"
   *
   * // Decimal format (default)
   * angle.latex({ dmsFormat: false }); // "9.5°"
   *
   * // Full DMS notation
   * ce.expr(['Quantity', 9.504166, 'deg'])
   *   .latex({ dmsFormat: true });     // "9°30'15\""
   * ```
   */
  dmsFormat?: boolean;

  /**
   * Normalize angles to a specific range during serialization.
   * Useful for geographic coordinates and rotations.
   *
   * @default 'none'
   *
   * @example
   * ```typescript
   * const ce = new ComputeEngine();
   *
   * // No normalization (show exact value)
   * ce.expr(['Degrees', 370])
   *   .latex({ angleNormalization: 'none' });  // "370°"
   *
   * // Normalize to [0, 360) - useful for bearings
   * ce.expr(['Degrees', 370])
   *   .latex({ angleNormalization: '0...360' }); // "10°"
   *
   * ce.expr(['Degrees', -45])
   *   .latex({ angleNormalization: '0...360' }); // "315°"
   *
   * // Normalize to [-180, 180] - useful for longitude
   * ce.expr(['Degrees', 190])
   *   .latex({ angleNormalization: '-180...180' }); // "-170°"
   *
   * // Combine with DMS format
   * ce.expr(['Degrees', 370])
   *   .latex({
   *     dmsFormat: true,
   *     angleNormalization: '0...360'
   *   }); // "10°0'0\""
   * ```
   */
  angleNormalization?: 'none' | '0...360' | '-180...180';

  /**
   * How to spell a `Tuple`.
   *
   * - `'auto'` (default): the parenthesized list `(a, b)`, except when that
   *   list would parse back as a list of points (`PointList`), that is when
   *   an operand is a list of numbers, or a symbol or a function parameter
   *   whose value can be one. Such a tuple is spelled
   *   `\operatorname{Tuple}(…)`, so that the LaTeX parses back as the same
   *   `Tuple`.
   * - `'parentheses'`: always the parenthesized list. Use it for a display
   *   that is not parsed back: the LaTeX of a tuple with a list operand can
   *   then parse back as a `PointList`, not as a `Tuple`.
   *
   * A tuple with one element that is spelled as a parenthesized list has a
   * trailing comma, `(x,)`.
   *
   * @default 'auto'
   *
   * @example
   * ```typescript
   * const ce = new ComputeEngine();
   * const t = ce.expr(['Tuple', ['List', 1, 2], ['List', 3, 4]]);
   * t.toLatex();
   * // "\operatorname{Tuple}(\bigl\lbrack1, 2\bigr\rbrack,\bigl\lbrack3, 4\bigr\rbrack)"
   * t.toLatex({ tupleStyle: 'parentheses' });
   * // "(\bigl\lbrack1, 2\bigr\rbrack,\bigl\lbrack3, 4\bigr\rbrack)"
   * ```
   */
  tupleStyle?: 'auto' | 'parentheses';

  /**
   * Whether a `Tuple` with these operands must be spelled
   * `\operatorname{Tuple}(…)`, because the parenthesized list `(a, b, …)`
   * could parse back as a list of points (`PointList`). The parser decides
   * this from the TYPES of the operands, so the compute engine supplies this
   * function when it serializes an expression. `\operatorname{Tuple}(…)`
   * always parses back as a `Tuple`. A result of `undefined` means "unknown":
   * the serializer then uses its test on the MathJSON alone.
   *
   * When it is not supplied, the serializer has no types, and it uses the
   * spelling `\operatorname{Tuple}(…)` when an operand is a list literal
   * (`List`, `Range`, `Linspace`).
   *
   * @internal
   */
  readsAsPointList?: (
    operands: ReadonlyArray<MathJsonExpression>
  ) => boolean | undefined;

  /**
   * Whether a `PointList` with these operands can be spelled as the
   * parenthesized list `(a, b, …)`, because that list parses back as the
   * same `PointList`: in a function body, when a coordinate reads a
   * parameter that may receive a list (`(t, t^2)` in the body of
   * `t \mapsto …`). The compute engine supplies this function when it
   * serializes an expression. Otherwise, and when it answers `false` or
   * `undefined`, a `PointList` is spelled `\operatorname{PointList}(…)`,
   * which always parses back as a `PointList`.
   *
   * @internal
   */
  readsBackAsPointList?: (
    operands: ReadonlyArray<MathJsonExpression>
  ) => boolean | undefined;

  /**
   * Whether `Count` of this operand can be spelled `|…|`. The parser reads
   * `|x|` as `Abs(x)`, and the compute engine writes `Abs` of an operand
   * whose TYPE is a set or a string as `Count`. For any other operand, `|x|`
   * is an absolute value, so `Count` of it must be spelled
   * `\mathrm{Count}(…)`. The compute engine supplies this function when it
   * serializes an expression. A result of `undefined` means "unknown": the
   * serializer then uses its test on the MathJSON alone.
   *
   * When it is not supplied, the serializer has no types, and it uses the
   * spelling `|…|` only for a `Set` literal, `EmptySet` and a string literal.
   *
   * @internal
   */
  readsAsCardinality?: (operand: MathJsonExpression) => boolean | undefined;

  /**
   * Whether `base` can be a matrix, although its type does not say so (the
   * call `g(x)` of a function that was not declared). A negative integer
   * power of such a base is the matrix inverse (or a power of it) when the
   * base is a matrix, so it is written `g(x)^{-1}`, not `\frac{1}{g(x)}`:
   * the fraction reads back as a quotient, which is element-wise. The
   * compute engine supplies this function when it serializes an expression.
   * A result of `undefined` means "unknown": the power is then written as a
   * fraction, as when the function is not supplied.
   *
   * @internal
   */
  readsAsMatrixPowerBase?: (base: MathJsonExpression) => boolean | undefined;

  /**
   * Whether the product of `a` and `b` can be a product with a matrix: the
   * type of one of them admits a matrix (a symbol declared `matrix`, `any` or
   * `number | matrix`), and the other is not a number. A quotient by a matrix
   * is element-wise, so the product `B \cdot \frac{1}{A}` is then not written
   * `\frac{B}{A}`. The compute engine supplies this function when it
   * serializes an expression. A result of `undefined` means "unknown": the
   * product is then written as one fraction, as when the function is not
   * supplied.
   *
   * @internal
   */
  readsAsMatrixProduct?: (
    a: MathJsonExpression,
    b: MathJsonExpression
  ) => boolean | undefined;

  /**
   * Whether the symbol `name` is a function symbol: a symbol with an
   * operator definition, or a symbol declared with a function type. The
   * derivative `D(x ↦ f, x)` of the constant function `x ↦ f` is then
   * written `\frac{\mathrm{d}\left(f\right)}{\mathrm{d}x}`: the spelling
   * `\frac{\mathrm{d}f}{\mathrm{d}x}` reads back as the derivative of
   * `f(x)`. The compute engine supplies this function when it serializes an
   * expression. A result of `undefined` means "unknown": the parenthesized
   * spelling is then used, as when the function is not supplied.
   *
   * @internal
   */
  readsAsFunctionSymbol?: (name: string) => boolean | undefined;

  /**
   * Whether the call or symbol `expr` denotes the operator that the
   * dictionary entry of its name writes. A call bound to another definition
   * of the name (a type of the program named `Square`, a user function
   * named `Sqrt`) answers `false`, and it is written as a call of its name,
   * `\operatorname{Square}(2)`, not with the notation of the library
   * operator, `2^2`. A symbol that answers `false` (a parameter `Sin`) is
   * spelled as its name, `\mathrm{Sin}`, not `\sin`. The compute engine
   * supplies this function when it
   * serializes an expression. A result of `undefined` means "unknown": the
   * dictionary entry is then used, as when the function is not supplied.
   *
   * @internal
   */
  readsAsLibraryCall?: (expr: MathJsonExpression) => boolean | undefined;

  /**
   * How `name` is declared where the LaTeX is read back: the answer that
   * `ParseLatexOptions.resolveSymbol` gives to the parser there. A command or
   * a word that the parser reads as a library name yields to a declaration:
   * `\varphi` is `GoldenRatio`, and `varphi` when `varphi` is declared. The
   * serializer then writes `\operatorname{GoldenRatio}`. The compute engine
   * supplies this function when it serializes an expression. When it is not
   * supplied, no name is declared.
   *
   * @internal
   */
  declarationOf?: (name: MathJsonSymbol) => SymbolResolution | undefined;
};

/** The serialization options as seen by the serializer: the style options
 * have been normalized from their constant form (e.g. `rootStyle: 'solidus'`)
 * to their function form.
 *
 * @category Latex Parsing and Serialization
 */
export type ResolvedSerializeLatexOptions = Omit<
  SerializeLatexOptions,
  | 'applyFunctionStyle'
  | 'groupStyle'
  | 'rootStyle'
  | 'fractionStyle'
  | 'logicStyle'
  | 'powerStyle'
  | 'numericSetStyle'
  | 'indexStyle'
  | 'absoluteValueStyle'
  | 'differentialSpaceStyle'
  | 'openIntervalStyle'
  | 'intervalSeparatorStyle'
  | 'inequalityStyle'
  | 'emptySetStyle'
  | 'impliesStyle'
  | 'readsAsPointList'
  | 'readsBackAsPointList'
  | 'readsAsCardinality'
  | 'readsAsMatrixPowerBase'
  | 'readsAsMatrixProduct'
  | 'readsAsFunctionSymbol'
  | 'readsAsLibraryCall'
  | 'declarationOf'
> & {
  readsAsPointList:
    | ((operands: ReadonlyArray<MathJsonExpression>) => boolean | undefined)
    | undefined;
  readsBackAsPointList:
    | ((operands: ReadonlyArray<MathJsonExpression>) => boolean | undefined)
    | undefined;
  readsAsCardinality:
    ((operand: MathJsonExpression) => boolean | undefined) | undefined;
  readsAsMatrixPowerBase:
    ((base: MathJsonExpression) => boolean | undefined) | undefined;
  readsAsMatrixProduct:
    | ((a: MathJsonExpression, b: MathJsonExpression) => boolean | undefined)
    | undefined;
  readsAsFunctionSymbol: ((name: string) => boolean | undefined) | undefined;
  readsAsLibraryCall:
    ((expr: MathJsonExpression) => boolean | undefined) | undefined;
  declarationOf:
    ((name: MathJsonSymbol) => SymbolResolution | undefined) | undefined;
  applyFunctionStyle: (
    expr: MathJsonExpression,
    level: number
  ) => DelimiterScale;
  groupStyle: (expr: MathJsonExpression, level: number) => DelimiterScale;
  rootStyle: (expr: MathJsonExpression, level: number) => RootStyle;
  fractionStyle: (expr: MathJsonExpression, level: number) => FractionStyle;
  logicStyle: (expr: MathJsonExpression, level: number) => LogicStyle;
  powerStyle: (expr: MathJsonExpression, level: number) => PowerStyle;
  numericSetStyle: (expr: MathJsonExpression, level: number) => NumericSetStyle;
  indexStyle: (expr: MathJsonExpression, level: number) => IndexStyle;
  absoluteValueStyle: (
    expr: MathJsonExpression,
    level: number
  ) => AbsoluteValueStyle;
  differentialSpaceStyle: (
    expr: MathJsonExpression,
    level: number
  ) => DifferentialSpaceStyle;
  openIntervalStyle: (
    expr: MathJsonExpression,
    level: number
  ) => OpenIntervalStyle;
  intervalSeparatorStyle: (
    expr: MathJsonExpression,
    level: number
  ) => IntervalSeparatorStyle;
  inequalityStyle: (expr: MathJsonExpression, level: number) => InequalityStyle;
  emptySetStyle: (expr: MathJsonExpression, level: number) => EmptySetStyle;
  impliesStyle: (expr: MathJsonExpression, level: number) => ImpliesStyle;
};

/** @internal */
export interface SerializerDictionaryEntry {
  name?: string;
}

/** @internal */
export interface SerializerDictionary {
  ids: ReadonlyMap<string, SerializerDictionaryEntry>;
  lookahead: number;
  defs: readonly SerializerDictionaryEntry[];
}

/**
 *
 * An instance of `Serializer` is provided to the `serialize` handlers of custom
 * LaTeX dictionary entries.
 *
 * @category Latex Parsing and Serialization
 *
 */
export interface Serializer {
  readonly options: Required<ResolvedSerializeLatexOptions>;
  readonly dictionary: SerializerDictionary;

  /** "depth" of the expression:
   * - 0 for the root
   * - 1 for a subexpression of the root
   * - 2 for subexpressions of the subexpressions of the root
   * - etc...
   *
   * This allows the serialized LaTeX to vary depending on the depth of the
   * expression.
   *
   * For example use `\Bigl(` for the top level, and `\bigl(` or `(` for others.
   */
  level: number;

  /**
   * How deeply the expression being written is nested: 0 for the expression
   * `serialize()` was called on, 1 for one of its operands, and so on. Unlike
   * `level`, no serializer adjusts it, so it tells whether the expression is
   * an operand of another one.
   */
  readonly depth: number;

  /**
   * Serialize `expr` as if it stood at nesting `depth` (0 for the root), for
   * a serializer that writes the same expression again in another form, or
   * for an operand whose parent already writes the parentheses it would add.
   */
  serializeAtDepth(
    expr: MathJsonExpression | null | undefined,
    depth: number
  ): LatexString;

  /** Output a LaTeX string representing the expression */
  serialize: (expr: MathJsonExpression | null | undefined) => string;

  serializeFunction(
    expr: MathJsonExpression,
    def?: SerializerDictionaryEntry
  ): LatexString;

  serializeSymbol(expr: MathJsonExpression): LatexString;

  /** Output `s` surrounded by delimiters.
   *
   * If `delimiters` is not specified, use `()`
   *
   */
  wrapString(
    s: LatexString,
    style: DelimiterScale,
    delimiters?: string
  ): LatexString;

  /** A string with the arguments of expr fenced appropriately and separated by
   * commas.
   */
  wrapArguments(expr: MathJsonExpression): LatexString;

  /** Add a group fence around the expression if it is
   * an operator of precedence less than or equal to `prec`.
   */
  wrap: (
    expr: MathJsonExpression | null | undefined,
    prec?: number
  ) => LatexString;

  /** Add a group fence around the expression if it is
   * short (not a function)
   */
  wrapShort(expr: MathJsonExpression | null | undefined): LatexString;

  /** Like `wrapShort`, but for a base directly under a `^` (the base of a
   * `Power`/`Square`, or of a `Root` written in exponent form: the solidus
   * or quotient root style), where a nested power or a
   * postfix `Factorial` also needs a fence.
   */
  wrapPowerBase(expr: MathJsonExpression | null | undefined): LatexString;

  /** Styles */
  applyFunctionStyle: (
    expr: MathJsonExpression,
    level: number
  ) => DelimiterScale;

  groupStyle: (expr: MathJsonExpression, level: number) => DelimiterScale;

  rootStyle: (
    expr: MathJsonExpression,
    level: number
  ) => 'radical' | 'quotient' | 'solidus';

  fractionStyle: (
    expr: MathJsonExpression,
    level: number
  ) =>
    | 'quotient'
    | 'block-quotient'
    | 'inline-quotient'
    | 'inline-solidus'
    | 'nice-solidus'
    | 'reciprocal'
    | 'factor';

  logicStyle: (
    expr: MathJsonExpression,
    level: number
  ) => 'word' | 'boolean' | 'uppercase-word' | 'punctuation';

  powerStyle: (
    expr: MathJsonExpression,
    level: number
  ) => 'root' | 'solidus' | 'quotient';

  numericSetStyle: (
    expr: MathJsonExpression,
    level: number
  ) => 'compact' | 'regular' | 'interval' | 'set-builder';

  indexStyle: (
    expr: MathJsonExpression,
    level: number
  ) => 'subscript' | 'bracket';
}

/** The `serialize` handler of a custom LaTeX dictionary entry can be
 * a function of this type.
 *
 * @category Latex Parsing and Serialization
 *
 */
export type SerializeHandler = (
  serializer: Serializer,
  expr: MathJsonExpression
) => string;
