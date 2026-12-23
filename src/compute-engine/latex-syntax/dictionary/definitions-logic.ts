import type {
  InfixEntry,
  LatexDictionary,
  Parser,
  Serializer,
  Terminator,
} from '../types.js';
import { numberListHandler } from '../number-list-handlers.js';
import { COMPARISON_PRECEDENCE, POSTFIX_PRECEDENCE } from '../types.js';
import {
  getSequence,
  operator,
  missingIfEmpty,
  nops,
  operand,
  operands,
  stringValue,
  symbol,
} from '../../../math-json/utils.js';
import type { MathJsonExpression } from '../../../math-json.js';
import { DEFINITIONS_INEQUALITIES } from './definitions-relational-operators.js';
import { isRelationalOperator } from '../utils.js';
import { chainComparison } from '../comparison-chain.js';
import { joinLatex } from '../tokenizer.js';

// See https://en.wikipedia.org/wiki/List_of_logic_symbols
//
// ## Operator Precedence (higher number = binds tighter)
//
// The precedence hierarchy ensures expressions parse naturally:
//
// | Precedence | Operators                          | Example                           |
// |------------|------------------------------------|------------------------------------|
// | 880        | Not (¬, \lnot, \neg)               | ¬p binds only to p                |
// | 270        | To (→ for function mapping)        | f: A → B                          |
// | 245        | Comparisons (=, <, >, ≤, ≥, ≠)     | x = 1                             |
// | 240        | Set relations (⊂, ⊆, ∈, etc.)      | x ∈ S                             |
// | 235        | And (∧, \land, \wedge)             | p ∧ q                             |
// | 232        | Xor, Nand, Nor                     | p ⊕ q                             |
// | 230        | Or (∨, \lor, \vee)                 | p ∨ q                             |
// | 220        | Implies (→, ⇒, \implies)           | p → q                             |
// | 219        | Equivalent (↔, ⇔, \iff)            | p ↔ q                             |
// | 200        | Quantifiers (∀, ∃)                 | ∀x, P(x)                          |
//
// This means:
// - `x = 1 ∨ y = 2` parses as `(x = 1) ∨ (y = 2)` (comparisons bind tighter than Or)
// - `p ∧ q ∨ r` parses as `(p ∧ q) ∨ r` (And binds tighter than Or)
// - `p ∨ q → r` parses as `(p ∨ q) → r` (Or binds tighter than Implies)
// - `¬p ∧ q` parses as `(¬p) ∧ q` (Not only applies to immediately following atom)
//
// To negate a compound expression, use parentheses: `¬(p ∧ q)`
//

/**
 * Return `true` if the parser is positioned at a *parenthesized* modulus
 * annotation — `(\bmod …)`, `(\pmod …)`, `(\mod …)`, or `(mod …)` — possibly
 * behind visual spacing (`\quad`, `\;`, …). Non-destructive: the parser index
 * is restored before returning.
 *
 * Used as a terminator `condition` for the right-hand side of a congruence so
 * juxtaposition (invisible multiplication) does not swallow the `(mod n)`
 * annotation as a factor (e.g. `n ≡ 1 (mod 3)` must not parse `1·(m·o·d·3)`).
 */
function atParenthesizedModulus(p: Parser): boolean {
  const start = p.index;
  p.skipVisualSpace();
  let result = false;
  if (p.match('(')) {
    p.skipVisualSpace();
    result =
      p.peek === '\\bmod' ||
      p.peek === '\\pmod' ||
      p.peek === '\\mod' ||
      p.matchAll(['m', 'o', 'd']);
  }
  p.index = start;
  return result;
}

/**
 * After a congruence relation (`a \equiv b`), try to parse an optional modulus
 * annotation and return the modulus expression, or `null` if none is present.
 *
 * Recognized spellings (all optionally preceded by spacing such as `\quad`):
 *   - `\pmod{n}` / `\pmod n`  (parses to `Mod(n)`)
 *   - `\bmod n`               (parses to `Mod(…, n)` — the last operand is used)
 *   - `(\bmod n)` / `(\pmod n)` / `(\mod n)`
 *   - `(mod n)`               (ASCII `mod` keyword, e.g. `n ≡ 1 (mod 3)`)
 *
 * On no-match the parser index is restored to where it was on entry.
 */
function parseModulusAnnotation(
  parser: Parser,
  terminator: Readonly<Terminator>
): MathJsonExpression | null {
  const start = parser.index;
  parser.skipVisualSpace();

  // Parenthesized form: `(\bmod n)`, `(\pmod n)`, `(\mod n)`, `(mod n)`.
  if (parser.match('(')) {
    parser.skipVisualSpace();
    const hasMod =
      parser.match('\\bmod') ||
      parser.match('\\pmod') ||
      parser.match('\\mod') ||
      parser.matchAll(['m', 'o', 'd']);
    if (hasMod) {
      parser.skipVisualSpace();
      const n =
        parser.parseExpression({ ...terminator, minPrec: 0 }) ??
        parser.parseGroup();
      parser.skipVisualSpace();
      if (n !== null && parser.match(')')) return n;
    }
    parser.index = start;
    return null;
  }

  // Unparenthesized form: `\pmod{n}` (prefix → `Mod(n)`) or `\bmod n`
  // (infix → `Mod(lhs, n)`); in both cases the modulus is the last operand.
  //
  // Parse the modulus at a very high `minPrec` so a trailing operator does not
  // get folded into it. The modulus is a self-contained atom (the `\pmod`
  // prefix reads a group/token), so nothing after it belongs to the modulus.
  // Notably, when a chained relation follows without spacing — e.g.
  // `a \equiv b \pmod 7\implies …` — a low `minPrec` would let `\implies`
  // (prec 220) attach to `Mod(7)`, yielding an `Implies(...)` whose operator is
  // no longer `Mod`; the check below then fails and the whole annotation (plus
  // the rest of the chain) is rolled back, derailing the congruence parse.
  const modExpr = parser.parseExpression({
    ...terminator,
    minPrec: POSTFIX_PRECEDENCE,
  });
  if (modExpr !== null && operator(modExpr) === 'Mod') {
    // `\pmod{n}` → `Mod(n)` (1 operand); `\bmod n` → `Mod(lhs, n)` (2 operands).
    const n = nops(modExpr) >= 2 ? operand(modExpr, 2) : operand(modExpr, 1);
    if (n !== null) return n;
  }

  parser.index = start;
  return null;
}

/**
 * Shared parse handler for the congruence/identity infix operators
 * (`\equiv` and the Unicode `≡`). Produces `Congruent(a, b, n)` when a modulus
 * annotation follows, otherwise `IdenticallyEqual(a, b)` — the prover tier of
 * the equality ladder (`Same` / `Equal` / `IdenticallyEqual`). The logical
 * biconditional keeps `\iff` / `\Leftrightarrow` (`Equivalent`).
 */
function parseEquivalent(
  parser: Parser,
  lhs: MathJsonExpression,
  terminator: Readonly<Terminator>,
  negated = false
): MathJsonExpression {
  // Stop the rhs before a parenthesized `(mod n)` annotation so juxtaposition
  // does not absorb it as an invisible-multiplication factor. A congruence
  // whose rhs already ends in a real `(...)` group (`a ≡ (b+c)`) is unaffected
  // because the condition only fires when `mod`/`\bmod`/`\pmod` follows the `(`.
  const rhs = parser.parseExpression({
    ...terminator,
    // Congruence is a comparison-level relation (see the precedence note on the
    // `\equiv` entry). Parse the rhs at `COMPARISON_PRECEDENCE` (matching the
    // operator's own right-associative precedence) so a following implication
    // (`\implies`, prec 220) or another comparison is NOT folded into the rhs —
    // it stays for the outer parser, letting `a ≡ b ⟹ c ≡ d` group as
    // `Implies(Congruent(…), Congruent(…))`.
    minPrec: COMPARISON_PRECEDENCE,
    condition: (p) =>
      atParenthesizedModulus(p) || (terminator.condition?.(p) ?? false),
  });
  const modulus = parseModulusAnnotation(parser, terminator);
  if (modulus !== null) {
    // Chained congruence — `a ≡ b (mod m) ≡ c (mod m)` asserts each adjacent
    // step: fold to a conjunction, comparing against the previous rhs.
    const congruence: MathJsonExpression =
      operator(lhs) === 'Congruent'
        ? [
            'And',
            lhs,
            [
              'Congruent',
              missingIfEmpty(operand(lhs, 2)),
              missingIfEmpty(rhs),
              modulus,
            ],
          ]
        : ['Congruent', lhs, missingIfEmpty(rhs), modulus];
    // There is no `NotCongruent` head: a negated congruence is the `Not` of
    // the congruence.
    return negated ? ['Not', congruence] : congruence;
  }
  // `a \equiv b \equiv c` and `a = b \equiv c` are chains: see
  // `chainComparison()`. A negated relation negates only its own link:
  // `a < b \not\equiv c` is `a < b \land \lnot(b \equiv c)`.
  return chainComparison('IdenticallyEqual', lhs, missingIfEmpty(rhs), negated);
}

export const DEFINITIONS_LOGIC: LatexDictionary = [
  // Constants
  {
    name: 'True',
    standaloneSymbol: true,
    kind: 'symbol',
    latexTrigger: ['\\top'], // ⊤ U+22A4
  },
  {
    kind: 'symbol',
    latexTrigger: '\\mathrm{True}',
    parse: 'True',
  },
  {
    kind: 'symbol',
    latexTrigger: '\\operatorname{True}',
    parse: 'True',
  },
  {
    kind: 'symbol',
    latexTrigger: '\\mathsf{T}',
    parse: 'True',
  },

  {
    name: 'False',
    standaloneSymbol: true,
    kind: 'symbol',
    latexTrigger: ['\\bot'], // ⊥ U+22A5
  },
  {
    kind: 'symbol',
    latexTrigger: '\\operatorname{False}',
    parse: 'False',
  },
  {
    kind: 'symbol',
    latexTrigger: '\\mathsf{F}',
    parse: 'False',
  },

  // Operators
  // Logic operators have lower precedence than comparisons (245)
  // so that `x = 1 \lor x = 2` parses as `(x = 1) \lor (x = 2)`
  // See https://github.com/cortex-js/compute-engine/issues/243
  {
    name: 'And',
    kind: 'infix',
    latexTrigger: ['\\land'],
    precedence: 235,
    // serialize: '\\land',
  },
  { kind: 'infix', latexTrigger: ['\\wedge'], parse: 'And', precedence: 235 },
  { kind: 'infix', latexTrigger: '\\&', parse: 'And', precedence: 235 },
  {
    kind: 'infix',
    latexTrigger: '\\operatorname{and}',
    parse: 'And',
    precedence: 235,
  },

  {
    name: 'Or',
    kind: 'infix',
    latexTrigger: ['\\lor'],
    precedence: 230,
  },
  { kind: 'infix', latexTrigger: ['\\vee'], parse: 'Or', precedence: 230 },
  // Note: `\parallel` is NOT logical-Or here — it is the geometry `Parallel`
  // relation (`AB \parallel CD`), declared in `definitions-other.ts`. Use
  // `\lor` / `\vee` for disjunction.
  {
    kind: 'infix',
    latexTrigger: '\\operatorname{or}',
    parse: 'Or',
    precedence: 230,
  },

  {
    name: 'Xor',
    kind: 'infix',
    latexTrigger: ['\\veebar'],
    precedence: 232,
  },
  // Possible alt: \oplus ⊕ U+2295

  {
    name: 'Not',
    kind: 'prefix',
    latexTrigger: ['\\lnot'],
    precedence: 880,
  },
  {
    kind: 'prefix',
    latexTrigger: ['\\neg'],
    parse: 'Not',
    precedence: 880,
  },

  {
    name: 'Nand',
    kind: 'infix',
    latexTrigger: ['\\barwedge'],
    precedence: 232,
    // serialize: '\\mid',
  },
  {
    name: 'Nor',
    kind: 'infix',
    latexTrigger: ['\u22BD'], // bar vee
    precedence: 232,
    // serialize: '\\downarrow',
  },
  // Functions
  {
    kind: 'function',
    symbolTrigger: 'and',
    parse: 'And',
  },
  {
    kind: 'function',
    symbolTrigger: 'or',
    parse: 'Or',
  },
  {
    kind: 'function',
    symbolTrigger: 'not',
    parse: 'Not',
  },
  // Relations
  {
    name: 'Implies',
    kind: 'infix',
    precedence: 220,
    associativity: 'right',
    latexTrigger: ['\\implies'],
    serialize: '\\implies',
  },
  {
    latexTrigger: ['\\Rightarrow'],
    kind: 'infix',
    precedence: 220,
    associativity: 'right',
    parse: 'Implies',
  },
  // Note: `\rightarrow` used to parse to `Implies` (issue #156) but is now
  // the function/mapping arrow `To`, like `\to` (see definitions-algebra.ts):
  // `f: A \rightarrow B` is overwhelmingly more common in mathematical text
  // than `\rightarrow`-as-implication. Use `\Rightarrow`/`\implies` for
  // implication.
  {
    latexTrigger: ['\\Longrightarrow'],
    kind: 'infix',
    precedence: 220,
    associativity: 'right',
    parse: 'Implies',
  },
  {
    latexTrigger: ['\\longrightarrow'],
    kind: 'infix',
    precedence: 220,
    associativity: 'right',
    parse: 'Implies',
  },
  {
    // Non-strict mode: => for implies
    latexTrigger: ['=', '>'],
    kind: 'infix',
    precedence: 220,
    associativity: 'right',
    parse: (parser, lhs, until) => {
      if (parser.options.strict !== false) return null;
      const rhs = parser.parseExpression({ ...until, minPrec: 220 });
      if (rhs === null) return null;
      return ['Implies', lhs, rhs];
    },
  },

  {
    name: 'Equivalent', // MathML: identical to, Mathematica: Congruent
    latexTrigger: ['\\iff'],
    kind: 'infix',
    associativity: 'right',
    precedence: 219,
  },
  {
    latexTrigger: ['\\Leftrightarrow'],
    kind: 'infix',
    associativity: 'right',
    precedence: 219,
    parse: 'Equivalent',
  },
  {
    latexTrigger: ['\\leftrightarrow'],
    kind: 'infix',
    associativity: 'right',
    precedence: 219,
    parse: 'Equivalent',
  },
  {
    latexTrigger: ['\\Longleftrightarrow'],
    kind: 'infix',
    associativity: 'right',
    precedence: 219,
    parse: 'Equivalent',
  },
  {
    latexTrigger: ['\\longleftrightarrow'],
    kind: 'infix',
    associativity: 'right',
    precedence: 219,
    parse: 'Equivalent',
  },
  {
    // Non-strict mode: <=> for equivalence
    latexTrigger: ['<', '=', '>'],
    kind: 'infix',
    precedence: 219,
    associativity: 'right',
    parse: (parser, lhs, until) => {
      if (parser.options.strict !== false) return null;
      const rhs = parser.parseExpression({ ...until, minPrec: 219 });
      if (rhs === null) return null;
      return ['Equivalent', lhs, rhs];
    },
  },
  {
    // `\equiv` is overwhelmingly used as congruence / "identical to" (`a ≡ b
    // (mod n)`), a comparison-level relation, not as the logical biconditional
    // (that is `\iff` / `\Leftrightarrow`, which stay at 219). It therefore
    // binds at `COMPARISON_PRECEDENCE` (245), tighter than implication
    // (`\implies`, 220), so `a ≡ b ⟹ c ≡ d` groups as
    // `Implies(Congruent(…), Congruent(…))` rather than mis-associating the
    // implication into one of the congruences.
    name: 'IdenticallyEqual',
    latexTrigger: ['\\equiv'],
    kind: 'infix',
    associativity: 'right',
    precedence: COMPARISON_PRECEDENCE,
    parse: parseEquivalent,
  } as InfixEntry,
  {
    // Unicode ≡ (U+2261 IDENTICAL TO): copy/paste and keyboard input frequently
    // carry the literal glyph rather than `\equiv`. Same behavior in every mode.
    latexTrigger: ['≡'],
    kind: 'infix',
    associativity: 'right',
    precedence: COMPARISON_PRECEDENCE,
    parse: parseEquivalent,
  } as InfixEntry,
  {
    // A leading `\equiv b \pmod n` (elided lhs, common in worked-solution
    // fragments) recovers with a missing-lhs placeholder, mirroring the
    // standalone-`\pmod` convention (`Mod(missing, 7)`).
    latexTrigger: ['\\equiv'],
    kind: 'prefix',
    precedence: COMPARISON_PRECEDENCE,
    parse: (parser: Parser, terminator?: Readonly<Terminator>) =>
      parseEquivalent(
        parser,
        parser.error('missing', parser.index),
        terminator ?? { minPrec: 0 }
      ),
  },
  {
    // `\not\equiv` (and `\not≡`) negates the congruence/equivalence: it reuses
    // `parseEquivalent` (so a trailing `\pmod n` still folds into a
    // `Congruent(a, b, n)`) and wraps the congruence in `Not`. There is no
    // `NotCongruent` head, so the `Not`-wrap is the canonical form:
    // `2019^8 \not\equiv -1 \pmod{17}` → `Not(Congruent(2019^8, -1, 17))`.
    // Without a modulus, only the link is negated: `a < b \not\equiv c` is
    // `And(Less(a, b), Not(IdenticallyEqual(b, c)))`.
    latexTrigger: ['\\not', '\\equiv'],
    kind: 'infix',
    associativity: 'right',
    precedence: COMPARISON_PRECEDENCE,
    parse: (parser, lhs, terminator) =>
      parseEquivalent(parser, lhs, terminator, true),
  } as InfixEntry,
  {
    // Unicode ≢ (U+2262 NOT IDENTICAL TO): literal-glyph spelling of
    // `\not\equiv`.
    latexTrigger: ['≢'],
    kind: 'infix',
    associativity: 'right',
    precedence: COMPARISON_PRECEDENCE,
    parse: (parser, lhs, terminator) =>
      parseEquivalent(parser, lhs, terminator, true),
  } as InfixEntry,

  // Bare `\pmod` following an expression (no `\equiv`) is a residue
  // annotation: `x \pmod n` → `Mod(x, n)` (e.g. solution prose like
  // `-811 \pmod{24}` meaning "the residue of −811 mod 24"). Unlike `\bmod`
  // (which binds tightly, at `DIVISION_PRECEDENCE`), `\pmod` attaches to the
  // whole preceding expression at a low precedence, so `1 + 6n \pmod 7` is
  // `Mod(1 + 6n, 7)` and `0, 1 \pmod 4` is `Tuple(0, Mod(1, 4))`.
  //
  // The precedence is kept below the `\equiv` right-hand-side parse precedence
  // (`COMPARISON_PRECEDENCE`, see `parseEquivalent`) so this infix does NOT
  // fire inside the right-hand side of a congruence — there, `\pmod` is
  // consumed as a modulus annotation by `parseEquivalent`/
  // `parseModulusAnnotation` (via the `\pmod` *prefix* form), producing
  // `Congruent(a, b, n)`.
  {
    latexTrigger: ['\\pmod'],
    kind: 'infix',
    precedence: COMPARISON_PRECEDENCE - 1,
    parse: (parser, lhs) => {
      const rhs = parser.parseGroup() ?? parser.parseToken();
      return ['Mod', lhs, missingIfEmpty(rhs)] as MathJsonExpression;
    },
  } as InfixEntry,

  {
    name: 'Proves',
    kind: 'infix',
    latexTrigger: ['\\vdash'],
    precedence: 220,
    associativity: 'right',
    serialize: '\\vdash',
  },
  {
    name: 'Entails',
    kind: 'infix',
    latexTrigger: ['\\vDash'],
    precedence: 220,
    associativity: 'right',
    serialize: '\\vDash',
  },
  {
    name: 'Satisfies',
    kind: 'infix',
    latexTrigger: ['\\models'],
    precedence: 220,
    associativity: 'right',
    serialize: '\\models',
  },
  // Quantifiers: for all, exists
  {
    name: 'ForAll',
    kind: 'prefix',
    latexTrigger: ['\\forall'],
    precedence: 200, // Has to be lower than COMPARISON_PRECEDENCE
    serialize: serializeQuantifier('\\forall'),
    parse: parseQuantifier('ForAll'),
  },
  {
    name: 'Exists',
    kind: 'prefix',
    latexTrigger: ['\\exists'],
    precedence: 200, // Has to be lower than COMPARISON_PRECEDENCE,
    serialize: serializeQuantifier('\\exists'),
    parse: parseQuantifier('Exists'),
  },
  {
    name: 'ExistsUnique',
    kind: 'prefix',
    latexTrigger: ['\\exists', '!'],
    precedence: 200, // Has to be lower than COMPARISON_PRECEDENCE,
    serialize: serializeQuantifier('\\exists!'),
    parse: parseQuantifier('ExistsUnique'),
  },
  {
    name: 'NotForAll',
    kind: 'prefix',
    latexTrigger: ['\\lnot', '\\forall'],
    precedence: 200, // Has to be lower than COMPARISON_PRECEDENCE
    serialize: serializeQuantifier('\\lnot\\forall'),
    parse: parseQuantifier('NotForAll'),
  },
  {
    name: 'NotExists',
    kind: 'prefix',
    latexTrigger: ['\\lnot', '\\exists'],
    precedence: 200, // Has to be lower than COMPARISON_PRECEDENCE,
    serialize: serializeQuantifier('\\lnot\\exists'),
    parse: parseQuantifier('NotExists'),
  },

  // An expression entry, not a prefix operator: the parser then reads the
  // scripts and the primes after it, as after a symbol. `\delta_{ij}^2` is
  // `KroneckerDelta(i, j)^2`. As a prefix operator, the `^2` had no base and
  // was a syntax error.
  {
    name: 'KroneckerDelta',
    latexTrigger: ['\\delta', '_'],
    _yieldsTo: { word: 'delta', bare: 'indexed' },
    serialize: (serializer: Serializer, expr: MathJsonExpression) => {
      const args = operands(expr);
      if (args.length === 0) return '\\delta';

      // If only symbol arguments, just concatenate them
      // ['KroneckerDelta', 'n', 'm'] -> \delta_{nm}
      if (args.every((x) => symbol(x)))
        return `\\delta_{${args
          .map((arg) => serializer.serialize(arg))
          .join('')}}`;

      // Otherwise, use commas. One index of two or more digits is in a
      // second group: `\delta_{11}` is two indices (see the parser below),
      // so `KroneckerDelta(11)` is `\delta_{{11}}`.
      if (args.length === 1) {
        const index = serializer.serialize(args[0]);
        if (/^[0-9]{2,}$/.test(index)) return `\\delta_{{${index}}}`;
      }
      return `\\delta_{${args
        .map((arg) => serializer.serialize(arg))
        .join(', ')}}`;
    },
    parse: (parser: Parser): MathJsonExpression | null => {
      // \\delta_{11}, \\delta_{n0}: a group that holds only letters and
      // digits, with no separator, is one index for each letter or digit,
      // in both grammars. So `\delta_{11}` is `KroneckerDelta(1, 1)`,
      // `\delta_{01}` is `KroneckerDelta(0, 1)` and `\delta_{n0}` is
      // `KroneckerDelta(n, 0)`. Read as one number, `\delta_{11}` was
      // `KroneckerDelta(11)` and `\delta_{01}` was `KroneckerDelta(1)`. In
      // the non-strict grammar, `\delta_{n0}` was `KroneckerDelta(n_0)`:
      // the letter and the digits were an implicit subscript. A group with
      // a separator keeps its numbers: `\delta_{10, 2}`. A group in the
      // group is one index: `\delta_{{11}}` is `KroneckerDelta(11)`.
      // A command that is a symbol is one index too: `\delta_{\pi1}` is
      // `KroneckerDelta(Pi, 1)` in both grammars (in the non-strict
      // grammar it was `KroneckerDelta(Pi_1)`).
      // In the non-strict grammar, a spelled-out Greek name is one index,
      // as its command is: `\delta_{nalpha}` is `KroneckerDelta(n, alpha)`,
      // as `\delta_{n\alpha}` is, and `\delta_{pi1}` is
      // `KroneckerDelta(Pi, 1)`. A run of letters split around a name
      // reports `ambiguous-letter-run`, as other letter runs do. The strict
      // grammar has no spelled-out names: one index for each letter.
      // A spacing command between two indices (`\,`, `\;`, `\quad`,
      // `\hspace{1em}`) is white space, in both grammars: `\delta_{n\,m}`
      // is `KroneckerDelta(n, m)` and `\delta_{1\,2}` is
      // `KroneckerDelta(1, 2)`. The spacing command was a third index,
      // `KroneckerDelta(n, HorizontalSpacing(3), m)`, and `\delta_{1\,2}`
      // was the number 12, as `1\,000` is the number 1000.
      const start = parser.index;
      if (parser.match('<{>')) {
        const indexes: MathJsonExpression[] = [];
        parser.skipVisualSpace();
        while (
          /^[0-9a-zA-Z]$/.test(parser.peek) ||
          parser.peek.startsWith('\\')
        ) {
          if (/^[0-9]$/.test(parser.peek)) {
            indexes.push(parseInt(parser.nextToken(), 10));
          } else {
            const parts = /^[a-zA-Z]$/.test(parser.peek)
              ? parser._parseLetterRunParts()
              : null;
            if (parts !== null) indexes.push(...parts);
            else {
              // Read the letter or the command as a symbol, with its
              // diagnostics. Stop if it is not a symbol or if the symbol
              // parser reads more than the one token.
              const before = parser.index;
              const index = parser.parseToken();
              if (typeof index !== 'string' || parser.index !== before + 1)
                break;
              indexes.push(index);
            }
          }
          parser.skipVisualSpace();
        }
        if (indexes.length > 1 && parser.match('<}>'))
          return ['KroneckerDelta', ...indexes];
        parser.index = start;
      }

      // \\delta_{n+1\\,m}: a spacing command separates two indices also when
      // an index is an expression, so `\delta_{n+1\,m}` is
      // `KroneckerDelta(n + 1, m)` and not `KroneckerDelta(n + 1·m)`. See
      // `parseIndexesSplitAtSpacing()`.
      const splitIndexes = parseIndexesSplitAtSpacing(parser);
      if (splitIndexes !== null) return ['KroneckerDelta', ...splitIndexes];

      // \\delta_11: in non-strict mode, an unbraced run of digits is the
      // whole subscript, as `x_11` is `x_{11}`, and it is read as the
      // braced run: `\delta_11` is `KroneckerDelta(1, 1)` and `\delta_01`
      // is `KroneckerDelta(0, 1)`. The strict grammar reads one token, as
      // TeX does: `\delta_11` is `KroneckerDelta(1)·1`.
      if (parser.options.strict === false && /^[0-9]$/.test(parser.peek)) {
        const runStart = parser.index;
        const digits: number[] = [];
        while (/^[0-9]$/.test(parser.peek))
          digits.push(parseInt(parser.nextToken(), 10));
        if (digits.length > 1) return ['KroneckerDelta', ...digits];
        parser.index = runStart;
      }

      const parsed = parser.parseGroup();
      if (parsed === null) {
        const token = parser.parseToken();
        // The number 0 is a token: `\delta_0` is `KroneckerDelta(0)`, as
        // `\delta_1` is `KroneckerDelta(1)`. It was the symbol `delta_0`.
        if (token === null || token === undefined) return null;
        // \\delta_n
        return ['KroneckerDelta', token];
      }

      // A spacing command is white space, not an index: `\delta_{\,n}` is
      // `KroneckerDelta(n)`. A group that holds only spacing commands is
      // read as the empty group `\delta_{}`.
      const group = withoutSpacing(parsed) ?? 'Nothing';

      const seq = getSequence(group);

      // \\delta_{n, m}, \\delta_{n, m, k}. All the indices are arguments:
      // `\delta_{1, x, 2}` is `KroneckerDelta(1, x, 2)`, which is what the
      // serializer writes for this expression. With three or more indices,
      // the indices were one `Tuple` argument, and `\delta_{1,1,1}` was 0.
      if (seq)
        return [
          'KroneckerDelta',
          ...seq.map((index) => withoutSpacing(index) ?? 'Nothing'),
        ];

      // \\delta_{nm}
      if (operator(group) === 'InvisibleOperator')
        return ['KroneckerDelta', ...operands(group)];

      // \\delta_{n}
      if (group !== null) return ['KroneckerDelta', group];

      return null;
    },
  },

  // Iverson brackets. Also called the "indicator function"
  // Must have a single argument, a relational expression, i.e.
  // `[ a = b ]` or `[ x \leq 0 ]`
  // Otherwise, it gets rejected, it could be something else, like a list or
  // tuple.
  {
    name: 'Boole',
    kind: 'matchfix',
    openTrigger: '[',
    closeTrigger: ']',
    // The bracket is written only around a relation, the only operand that
    // `parse` below reads as `Boole`: `[P]` and `[\mathrm{IsPrime}(n)]` read
    // back as a `List`. Any other operand is written
    // `\operatorname{Boole}(P)`.
    serialize: (serializer: Serializer, expr: MathJsonExpression) => {
      const arg = operand(expr, 1);
      const h = arg === null ? null : operator(arg);
      if (
        nops(expr) === 1 &&
        h &&
        DEFINITIONS_INEQUALITIES.some((x) => x.name === h)
      )
        return joinLatex(['\\lbrack', serializer.serialize(arg), '\\rbrack']);
      return `\\operatorname{Boole}${serializer.wrapArguments(expr)}`;
    },
    parse: numberListHandler((_parser: Parser, body: MathJsonExpression) => {
      const h = operator(body);
      if (!h) return null;
      if (!DEFINITIONS_INEQUALITIES.some((x) => x.name === h)) return null;
      return ['Boole', body] as MathJsonExpression;
    }),
  },

  {
    kind: 'matchfix',
    openTrigger: '\\llbracket',
    closeTrigger: '\\rrbracket',
    parse: (_parser: Parser, body: MathJsonExpression) => {
      const h = operator(body);
      if (!h) return null;
      if (!DEFINITIONS_INEQUALITIES.some((x) => x.name === h)) return null;
      return ['Boole', body] as MathJsonExpression;
    },
  },

  // Predicate application in First-Order Logic.
  // ["Predicate", "P", "x", "y"] serializes to "P(x, y)"
  {
    name: 'Predicate',
    serialize: (serializer: Serializer, expr: MathJsonExpression): string => {
      const args = operands(expr);
      if (args.length === 0) return '';
      const pred = args[0];
      const predStr =
        typeof pred === 'string' ? pred : serializer.serialize(pred);
      if (args.length === 1) return predStr;
      const argStrs = args.slice(1).map((arg) => serializer.serialize(arg));
      return `${predStr}(${argStrs.join(', ')})`;
    },
  },
];

/**
 * Remove the spacing commands from an index of a Kronecker delta. A spacing
 * command (`\,`, `\;`, `\quad`, `\hspace{1em}`) parses to
 * `["HorizontalSpacing", n]`. It is white space, and not an index. Return
 * `null` if the expression is only spacing commands. An implicit product
 * that has one operand after the spacing commands are removed is replaced
 * by that operand: `\delta_{n\,}` is `KroneckerDelta(n)`.
 */
function withoutSpacing(expr: MathJsonExpression): MathJsonExpression | null {
  const isSpacing = (x: MathJsonExpression) =>
    operator(x) === 'HorizontalSpacing' && nops(x) === 1;
  if (isSpacing(expr)) return null;
  if (operator(expr) !== 'InvisibleOperator') return expr;
  const rest = operands(expr).filter((x) => !isSpacing(x));
  if (rest.length === 0) return null;
  if (rest.length === 1) return rest[0];
  return ['InvisibleOperator', ...rest];
}

/**
 * Return `true` if the parser is at a spacing command: a command that
 * `skipVisualSpace()` skips, such as `\,`, `\;`, `\:`, `\!`, `\quad`,
 * `\qquad` or `\hspace{1em}`. White space and the empty group `{}` alone are
 * not a spacing command. The parser index is restored before returning.
 *
 * The tokenizer changes `\ ` and `~` to the same white space token as a
 * plain space, so they are not spacing commands here.
 */
function atSpacingCommand(parser: Parser): boolean {
  const start = parser.index;
  parser.skipSpace();
  const afterSpace = parser.index;
  parser.skipVisualSpace();
  const result = parser.index > afterSpace;
  parser.index = start;
  return result;
}

/** The tokens that open or close a group or a delimiter, for the depth
 * count in `parseIndexesSplitAtSpacing()`. `\left(` opens two levels and
 * `\right)` closes two levels, so the count stays balanced. */
const OPENING_TOKENS = new Set(['<{>', '(', '[', '\\{', '\\left']);
const CLOSING_TOKENS = new Set(['<}>', ')', ']', '\\}', '\\right']);

/**
 * The items of a list that has a separator and no fence, or the expression
 * alone. `n+1, m` parses to `["Delimiter", ["Sequence", …], "','"]` and
 * `n+1; m` to the same with `"';'"`: the delimiter string is the separator
 * alone. A list in parentheses, such as `(1, 2)`, has the delimiter string
 * `"'(,)'"`: it is one item, and one index of a Kronecker delta.
 */
function separatedListItems(
  expr: MathJsonExpression
): ReadonlyArray<MathJsonExpression> {
  if (operator(expr) === 'Sequence') return operands(expr);
  if (
    operator(expr) === 'Delimiter' &&
    stringValue(operand(expr, 2))?.length === 1 &&
    operator(operand(expr, 1)) === 'Sequence'
  )
    return operands(operand(expr, 1));
  return [expr];
}

/**
 * Read the braced subscript of `\delta` as a list of indices, split at each
 * spacing command at the top level of the group. Each part between two
 * spacing commands is read as an expression, and a part with commas gives
 * one index for each item: `\delta_{n+1\,m}` is `KroneckerDelta(n + 1, m)`,
 * `\delta_{n+1\,m+2}` is `KroneckerDelta(n + 1, m + 2)`, and
 * `\delta_{n+1, m\,k}` is `KroneckerDelta(n + 1, m, k)`.
 *
 * This is different from all other subscripts on purpose. In other
 * subscripts, the expression parser reads a spacing command between two
 * operands as an implicit product: `x_{n+1\,m}` is `x_{n + 1·m}`. In the
 * subscript of a Kronecker delta, a thin space between two indices is the
 * usual way to separate them, and a product in an index is rare.
 *
 * A spacing command in a nested group or in a delimiter, such as
 * `\frac{a\,b}{2}` or `(a\,b)`, does not split the subscript. A spacing
 * command next to a comma or a semicolon is white space around that
 * separator: `\delta_{n\, ,\, m}` has two indices.
 *
 * A spacing command between two digits separates two indices too:
 * `\delta_{n+1\,2}` is `KroneckerDelta(n + 1, 2)` and `\delta_{1.5\,2}` is
 * `KroneckerDelta(1.5, 2)`. Elsewhere, the number parser reads `\,` between
 * two digits as a digit group separator (`1\,000` is 1000), and the number
 * parser is called from inside `parseExpression()`. So, while a part is read,
 * the token indices of the runs of spacing commands are in
 * `parser._visualSpaceStops`: then `skipVisualSpace()` does not skip a run
 * and the number parser does not read a run as a digit group separator. A
 * spacing command in a nested group is not a stop:
 * `\delta_{\frac{1\,000}{2}\,3}` has the indices `1000/2` and `3`.
 *
 * A part ends when the parser index is in a run, found by token position: a
 * run can start with white space, and the parser can stop before or after
 * that white space.
 *
 * Limitations:
 * - The tokenizer changes `\ ` and `~` to the same white space token as a
 *   plain space. So they are not spacing commands here, and they do not
 *   split the subscript: `\delta_{n+1~m}` is read as `\delta_{n+1 m}`, with
 *   the implicit product `1·m`.
 * - A spacing command directly after an operator, as in `\delta_{n+\,m}`,
 *   does not split the subscript. The part before the spacing command,
 *   `n+`, has no right operand, so the part does not end at the run. Then
 *   this function returns `null`, and the caller reads the subscript in the
 *   usual way, as one index with the spacing command in it.
 *
 * Return `null`, with the parser index not moved, if the parser is not at a
 * `{` group, if the group has no spacing command at its top level, or if the
 * group does not close after the indices. The caller then reads the group in
 * the usual way.
 */
function parseIndexesSplitAtSpacing(
  parser: Parser
): MathJsonExpression[] | null {
  const start = parser.index;
  if (!parser.match('<{>')) return null;

  // Find each run of spacing commands at the top level of the group, as the
  // token index where the run starts and the token index after the run. A
  // run in a nested group or in a delimiter (`{…}`, `(…)`, `[…]`, `\{…\}`,
  // `\left…\right`) is not at the top level.
  const runs: [number, number][] = [];
  // The token index of each token of the runs, for `_visualSpaceStops`.
  const stops = new Set<number>();
  let depth = 0;
  let previous = '';
  while (!parser.atEnd) {
    if (depth === 0 && atSpacingCommand(parser)) {
      const runStart = parser.index;
      parser.skipVisualSpace();
      // A spacing command next to a separator is white space around the
      // separator, and not one more separator: `\delta_{n\, ,\, m}` has two
      // indices.
      if (previous !== ',' && previous !== ';' && !/^[,;]$/.test(parser.peek)) {
        runs.push([runStart, parser.index]);
        for (let i = runStart; i < parser.index; i++) stops.add(i);
      }
      continue;
    }
    const token = parser.nextToken();
    if (token !== '<space>') previous = token;
    if (token === '<}>' && depth === 0) break;
    if (OPENING_TOKENS.has(token)) depth += 1;
    else if (CLOSING_TOKENS.has(token)) depth = Math.max(0, depth - 1);
  }
  if (runs.length === 0) {
    parser.index = start;
    return null;
  }
  parser.index = start + 1;

  // The end of the run that contains the current token index, or -1.
  const runEnd = (p: Parser): number =>
    runs.find(([s, e]) => p.index >= s && p.index <= e)?.[1] ?? -1;

  const checkpoint = parser._diagnosticsCheckpoint();
  parser.addBoundary(['<}>']);
  const indexes: MathJsonExpression[] = [];
  parser.skipVisualSpace();
  while (!parser.atBoundary) {
    // The part ends at a run of spacing commands. The run that ends where
    // this part starts is the run before the part: it does not end it.
    const partStart = parser.index;
    const savedStops = parser._visualSpaceStops;
    parser._visualSpaceStops = stops;
    let part: MathJsonExpression | null;
    try {
      part = parser.parseExpression({
        minPrec: 0,
        condition: (p) => p.index > partStart && runEnd(p) >= 0,
      });
    } finally {
      parser._visualSpaceStops = savedStops;
    }
    if (part === null) break;
    for (const index of separatedListItems(part))
      indexes.push(withoutSpacing(index) ?? 'Nothing');
    const end = runEnd(parser);
    if (end < 0) break;
    parser.index = end;
  }
  parser.skipSpace();
  if (indexes.length > 0 && parser.matchBoundary()) return indexes;

  parser.removeBoundary();
  parser._rollbackDiagnostics(checkpoint);
  parser.index = start;
  return null;
}

function serializeQuantifier(
  quantifierSymbol: string
): (serializer: Serializer, expr: MathJsonExpression) => string {
  return (serializer, expr) => {
    const args = operands(expr);
    if (args.length === 0) return quantifierSymbol;
    if (args.length === 1)
      return `${quantifierSymbol} ${serializer.serialize(args[0])}`;

    // args[0] is the bound variable/condition, args[1] is the body.
    //
    // The body is delimited when it binds looser than a comparison: the
    // quantifier body is parsed with tight binding (standard FOL scope — see
    // `tightBindingCondition`), so an undelimited `\forall x, a\land b`
    // reparses as `And(b, ForAll(x, a))`, with the connective reassociated
    // ABOVE the quantifier. `wrap` leaves comparisons (the usual body) alone.
    const boundVar = serializer.serialize(args[0]);
    const body = serializer.wrap(args[1], COMPARISON_PRECEDENCE);
    return `${quantifierSymbol} ${boundVar}, ${body}`;
  };
}

// Condition function for tight quantifier binding - stops at logical connectives
function tightBindingCondition(
  p: Parser,
  terminator?: Readonly<Terminator>
): boolean {
  return (
    p.peek === '\\to' ||
    p.peek === '\\rightarrow' ||
    p.peek === '\\implies' ||
    p.peek === '\\Rightarrow' ||
    p.peek === '\\iff' ||
    p.peek === '\\Leftrightarrow' ||
    p.peek === '\\land' ||
    p.peek === '\\wedge' ||
    p.peek === '\\lor' ||
    p.peek === '\\vee' ||
    (terminator?.condition?.(p) ?? false)
  );
}

// Operators that make an expression a proposition rather than a value. Used
// to tell a quantifier body apart from an implicit product: in
// `\forall x > 0 (x^2 > 0)` the group is the body, in `\forall x > 2(y+1)` it
// is a factor of the condition. Relations are recognized separately, with
// `isRelationalOperator()`.
//
// Recognition is deliberately POSITIVE: a head that is not listed (an
// arithmetic expression, but also a function application such as `\sin y`)
// is not a body, and the parser rewinds to the greedy parse — the safe
// fallback, since it is the behavior that predates this split.
const PROPOSITION_OPERATORS = new Set([
  // Logical connectives
  'And',
  'Or',
  'Not',
  'Xor',
  'Nand',
  'Nor',
  'Implies',
  'Equivalent',
  'IdenticallyEqual',
  // Quantifiers
  'ForAll',
  'Exists',
  'ExistsUnique',
  'NotForAll',
  'NotExists',
  // Membership and set relations
  'Element',
  'NotElement',
  'Subset',
  'SubsetEqual',
  'Superset',
  'SupersetEqual',
  'NotSubset',
  'NotSuperset',
  'NotSubsetNotEqual',
  'NotSupersetNotEqual',
  'SquareSubset',
  'SquareSubsetEqual',
  'SquareSuperset',
  'SquareSupersetEqual',
  'Divides',
  'NotDivides',
  // Predicate application
  'Predicate',
]);

function isQuantifierBodyShape(expr: MathJsonExpression | null): boolean {
  if (expr === null) return false;
  const h = operator(expr);
  // `parseEnclosure()` returns the group wrapped in a `Delimiter`
  if (h === 'Delimiter')
    return nops(expr) >= 1 && isQuantifierBodyShape(operand(expr, 1));
  // A symbol juxtaposed with a delimited group is a predicate application
  // (`(P(x))`), not a product.
  if (h === 'InvisibleOperator')
    return (
      nops(expr) === 2 &&
      typeof operand(expr, 1) === 'string' &&
      operator(operand(expr, 2)) === 'Delimiter'
    );
  // A bare symbol (`(P)`) or a boolean literal (`(\mathrm{True})`)
  if (h === '') return typeof expr === 'string';
  // A relation or comparison (`(x^2 > 0)`, `(x = y)`)
  if (isRelationalOperator(h)) return true;
  return PROPOSITION_OPERATORS.has(h);
}

/** Spacing commands that separate a quantified variable from the body. */
const QUANTIFIER_SPACE_SEPARATORS = new Set<string>([
  '\\,',
  '\\:',
  '\\;',
  '\\enskip',
  '\\enspace',
  '\\quad',
  '\\qquad',
]);

/** Operators that can follow a quantified variable in a condition
 * (`\forall x \in S`, `\forall x > 0`), and separators: a spacing command
 * before one of them does not end the variable. */
const QUANTIFIER_CONDITION_OPERATORS = new Set<string>([
  '\\in',
  '\\notin',
  '\\ni',
  '\\subset',
  '\\subseteq',
  '\\subsetneq',
  '\\supset',
  '\\supseteq',
  '\\supsetneq',
  '\\cup',
  '\\cap',
  '\\setminus',
  '\\backslash',
  '\\times',
  '\\cdot',
  '\\land',
  '\\lor',
  '\\wedge',
  '\\vee',
  '\\implies',
  '\\iff',
  '\\to',
  '\\Rightarrow',
  '\\Leftrightarrow',
  '=',
  '<',
  '>',
  '+',
  '-',
  '*',
  '/',
  '^',
  '_',
  '\\pm',
  '\\lt',
  '\\gt',
  '\\le',
  '\\ge',
  '\\leq',
  '\\geq',
  '\\leqslant',
  '\\geqslant',
  '\\ne',
  '\\neq',
  '\\approx',
  '\\equiv',
  '\\mid',
  '\\colon',
  ',',
  ':',
  '.',
  '\\not',
  // The Unicode spellings of the operators above
  '∈',
  '∉',
  '∋',
  '⊂',
  '⊆',
  '⊃',
  '⊇',
  '⊊',
  '⊋',
  '∪',
  '∩',
  '∖',
  '×',
  '·',
  '∧',
  '∨',
  '⇒',
  '⇔',
  '→',
  '≤',
  '≥',
  '≠',
  '≈',
  '≡',
  '±',
  '−',
  '∣',
]);

/**
 * If the parser is at a run of spacing commands after a quantified variable
 * that separates it from the body (`\forall x\; P(x)`), skip it and return
 * `true`. The run is not a separator when an operator of a condition follows
 * it (`\forall x\, \in S`), when a separator follows it (it is then spacing
 * before the separator), or when the quantifier ends after it.
 *
 * A spacing command after a condition (`\forall x \in S\; P(x)`) is read by
 * `parseQuantifierSplitAtSpace()`.
 */
function matchQuantifierSpace(
  parser: Parser,
  terminator: Readonly<Terminator> | undefined
): boolean {
  const start = parser.index;
  let spaced = false;
  while (QUANTIFIER_SPACE_SEPARATORS.has(parser.peek)) {
    parser.nextToken();
    parser.skipSpace();
    spaced = true;
  }
  if (
    spaced &&
    !parser.atEnd &&
    !parser.atTerminator(terminator) &&
    !QUANTIFIER_CONDITION_OPERATORS.has(parser.peek)
  )
    return true;
  parser.index = start;
  return false;
}

/** Tokens at the top level of a quantifier that end the search for a spacing
 * run that separates the condition from the body: an explicit separator, a
 * separator of an enclosing list or environment, the start of another
 * quantifier, whose spacing runs are its own, and a keyword (`\text{for
 * all}`, `\text{and}`), which starts a clause of its own. */
const QUANTIFIER_SPACE_SCAN_STOPS = new Set<string>([
  '\\text',
  '\\keyword',
  ',',
  ';',
  ':',
  '\\colon',
  '\\mid',
  '&',
  '\\\\',
  '\\cr',
  '\\end',
  '\\forall',
  '\\exists',
]);

/** True if the expression is a relation, a connective, a quantifier, a
 * membership or a predicate application: an expression that can be the
 * condition or the body of a quantifier, also in parentheses. A bare symbol
 * is not one here. */
function isCompoundProposition(expr: MathJsonExpression | null): boolean {
  if (expr === null) return false;
  const h = operator(expr);
  if (h === '') return false;
  if (h === 'Delimiter')
    return nops(expr) >= 1 && isCompoundProposition(operand(expr, 1));
  return isRelationalOperator(h) || PROPOSITION_OPERATORS.has(h);
}

/** The width in mu (1/18 em) of each spacing command of
 * `QUANTIFIER_SPACE_SEPARATORS`. */
const QUANTIFIER_SPACE_WIDTHS: Readonly<Record<string, number>> = {
  '\\,': 3,
  '\\:': 4,
  '\\;': 5,
  '\\enskip': 9,
  '\\enspace': 9,
  '\\quad': 18,
  '\\qquad': 36,
};

/** The explicit separators after the condition of a quantifier. */
const QUANTIFIER_EXPLICIT_SEPARATORS = new Set<string>([
  ',',
  ':',
  '\\colon',
  '\\mid',
]);

/** The commands that start a quantifier which can split at a space. */
const QUANTIFIERS = new Set<string>(['\\forall', '\\exists']);

/** The tokens that open or close a group or a delimiter, for the depth count
 * in `parseQuantifierSplitAtSpace()`: the tokens of `OPENING_TOKENS` and
 * `CLOSING_TOKENS`, and the spellings of a delimiter with distinct opening
 * and closing commands. */
const QUANTIFIER_SCAN_OPENING_TOKENS = new Set([
  ...OPENING_TOKENS,
  '\\[',
  '\\lbrace',
  '\\lparen',
  '\\langle',
  '\\lfloor',
  '\\lceil',
  '\\lvert',
  '\\lVert',
  '\\lbrack',
  '\\lgroup',
  '\\llbracket',
]);
const QUANTIFIER_SCAN_CLOSING_TOKENS = new Set([
  ...CLOSING_TOKENS,
  '\\]',
  '\\rbrace',
  '\\rparen',
  '\\rangle',
  '\\rfloor',
  '\\rceil',
  '\\rvert',
  '\\rVert',
  '\\rbrack',
  '\\rgroup',
  '\\rrbracket',
]);

function hasError(expr: MathJsonExpression | null): boolean {
  if (expr === null) return false;
  if (operator(expr) === 'Error') return true;
  return operands(expr).some(hasError);
}

/**
 * Read `<condition> <spacing> <body>`, a quantifier with a run of spacing
 * commands (`\,`, `\;`, `\quad`, …) instead of a comma after its condition:
 * `\forall x \in S\; P(x)`, `\forall \epsilon > 0\; \exists \delta > 0\;
 * |x| < \delta`. The parser is at the start of the condition. Return the
 * condition and the body, with the parser after the body, or `null` with the
 * parser index not moved.
 *
 * A condition can hold a spacing command of its own (`2\,\pi`, `A\,B`), and
 * the space after a condition is usually the wider one, so the runs at the
 * top level are tried from the widest to the narrowest, and from left to
 * right for runs of the same width: in `\forall x \ge 2\,\pi\; \sin x \le 1`,
 * the `\;` is tried first. A run is the separator only when:
 * - no other quantifier comes before it at the top level, and no explicit
 *   separator (`:`, `\colon`, `\mid`) comes after it at the top level:
 *   then the runs are spaces of the condition. Before a comma, only a run
 *   of `\;` or wider can be the separator: `\forall x > 2\,y > 0, P(x)`
 *   keeps its condition, and `f(\forall x > 0\; P(x), y)` has two
 *   arguments;
 * - no run of `\;` or wider comes before it, unless an operator follows
 *   that run (`\forall x\; \in S\quad P(x)`): that run is the separator;
 * - the condition before it and the body after it are each a relation, a
 *   membership, a connective, a quantifier or a predicate application,
 *   also in parentheses (not a bare symbol, so `\forall x \ge 2\,\pi` keeps
 *   the condition `x \ge 2\pi`);
 * - the body ends where a body after a comma ends: at the end of the
 *   quantifier, at a connective, at a `;`, or at the comma that ended the
 *   search;
 * - neither holds an error.
 *
 * While the condition is read, the tokens of the run are in
 * `parser._visualSpaceStops`: then `skipVisualSpace()` does not skip the run
 * and the number parser does not read it as a digit group separator, so
 * `x > 0\;` ends at the `0`.
 *
 * The search for runs stops at a keyword and at another quantifier, so the
 * condition read for a run holds no quantifier at its top level. Otherwise,
 * in a chain such as `\forall a > 0\; x_1 \text{ for all } y_1\; …`, each
 * run would read the quantifiers after it again, and the number of reads
 * would grow exponentially with the length of the chain. For the same
 * reason, a run after a quantifier in a group is not a separator
 * (`\forall x \in \{y \mid \forall z > 0, z > y\}\; P(x)` needs a comma),
 * and a body that read a quantifier in a group is kept without the checks
 * above (`\forall a > 0\; f(\forall b > 0\; P(b))`): otherwise each
 * rejected run and the parse without a split would read the group again, at
 * each level of nesting.
 *
 * While the condition is read, the stops of an enclosing parselet stay in
 * `parser._visualSpaceStops`, with the run added to them.
 */
function parseQuantifierSplitAtSpace(
  parser: Parser,
  condTerminator: Readonly<
    Partial<Terminator> & { condition: (p: Parser) => boolean }
  >,
  bodyTerminator: Readonly<Partial<Terminator>> | undefined,
  terminator: Readonly<Terminator> | undefined
): [MathJsonExpression, MathJsonExpression] | null {
  const start = parser.index;

  // Find each run of spacing commands at the top level: the token index
  // where the run starts, the token index after the run, its width, and
  // whether an operator of a condition follows it (`x\; \in S`).
  let runs: [number, number, number, boolean][] = [];
  let depth = 0;
  // The token index of the first quantifier in a group, if any.
  let nestedAt = Infinity;
  // True if the scan stopped at a comma at the top level.
  let atComma = false;
  while (!parser.atEnd) {
    const runStart = parser.index;
    parser.skipSpace();
    if (depth === 0 && QUANTIFIER_SPACE_SEPARATORS.has(parser.peek)) {
      let width = 0;
      while (QUANTIFIER_SPACE_SEPARATORS.has(parser.peek)) {
        width += QUANTIFIER_SPACE_WIDTHS[parser.nextToken()] ?? 0;
        parser.skipSpace();
      }
      runs.push([
        runStart,
        parser.index,
        width,
        QUANTIFIER_CONDITION_OPERATORS.has(parser.peek),
      ]);
      continue;
    }
    if (parser.atEnd) break;
    if (depth === 0 && QUANTIFIER_SPACE_SCAN_STOPS.has(parser.peek)) {
      // An explicit separator ends the condition: the spacing runs before
      // it are in the condition (`\forall x > 2\,y > 0, P(x)`). A comma can
      // also separate the items of an enclosing list
      // (`f(\forall x > 0\; P(x), y)`), so a run of `\;` or wider stays a
      // separator before a comma.
      if (parser.peek === ',') {
        atComma = true;
        runs = runs.filter(([, , w]) => w >= 5);
      } else if (QUANTIFIER_EXPLICIT_SEPARATORS.has(parser.peek)) runs = [];
      break;
    }
    if (depth > 0 && nestedAt === Infinity && QUANTIFIERS.has(parser.peek))
      nestedAt = parser.index;
    const token = parser.nextToken();
    if (QUANTIFIER_SCAN_OPENING_TOKENS.has(token)) depth += 1;
    else if (QUANTIFIER_SCAN_CLOSING_TOKENS.has(token)) {
      depth -= 1;
      if (depth < 0) break;
    }
  }
  parser.index = start;
  // A run at the start is white space before the condition. A run after a
  // quantifier in a group would read that group in each condition.
  runs = runs.filter(([s, e]) => s !== start && e <= nestedAt);
  // `sort()` is stable: runs of the same width stay from left to right.
  const byWidth = [...runs].sort((a, b) => b[2] - a[2]);

  const savedStops = parser._visualSpaceStops;
  for (const [runStart, runEnd] of byWidth) {
    // A run of `\;` or wider in the condition is a separator, not a space
    // of the condition: `\forall x \in S\; x > 0 \quad (x \in T)`. A run
    // before an operator (`\forall x\; \in S\quad P(x)`) is a space.
    if (runs.some(([s, , w, beforeOp]) => s < runStart && w >= 5 && !beforeOp))
      continue;
    parser.index = start;
    const stops = new Set<number>(savedStops);
    for (let i = runStart; i < runEnd; i++) stops.add(i);
    let condition: MathJsonExpression | null;
    parser._visualSpaceStops = stops;
    parser.enterQuantifierScope();
    try {
      condition = parser.parseExpression({
        ...condTerminator,
        condition: (p: Parser) =>
          (p.index >= runStart && p.index <= runEnd) ||
          condTerminator.condition(p),
      });
    } finally {
      parser.exitQuantifierScope();
      parser._visualSpaceStops = savedStops;
    }
    parser.skipSpace();
    if (parser.index < runStart || parser.index > runEnd) continue;
    if (!isCompoundProposition(condition) || hasError(condition)) continue;

    parser.index = runEnd;
    parser.enterQuantifierScope();
    const body = parser.parseExpression(bodyTerminator);
    parser.exitQuantifierScope();
    parser.skipSpace();
    if (body === null || hasError(body)) continue;
    // A body that read a quantifier in a group is kept: after a rejection,
    // the parse without a split would read the group again, and the reads
    // would double at each level of nesting.
    if (parser.index > nestedAt) return [condition!, body];
    if (
      isCompoundProposition(body) &&
      (parser.atTerminator(terminator) ||
        tightBindingCondition(parser, terminator) ||
        parser.peek === ';' ||
        (atComma && parser.peek === ','))
    )
      return [condition!, body];
  }
  parser.index = start;
  return null;
}

/**
 * The parse handler of a quantifier. With `splitAtSpace`, a run of spacing
 * commands can separate the condition from the body
 * (`parseQuantifierSplitAtSpace()`). The keyword forms (`\text{for all}`) go
 * without it: in a chain of keyword clauses, the body read for a run reaches
 * the next clause, and the parse after a rejected run reads it again, so the
 * reads would double at each clause.
 */
export function parseQuantifier(
  kind: 'NotForAll' | 'NotExists' | 'ForAll' | 'Exists' | 'ExistsUnique',
  { splitAtSpace = true }: { splitAtSpace?: boolean } = {}
): (
  parser: Parser,
  terminator?: Readonly<Terminator>
) => MathJsonExpression | null {
  return (parser, terminator) => {
    const index = parser.index;
    // Diagnostics: checkpoint before the quantified variable so its references
    // (the binder and the body) are not flagged as `undeclared-symbol`.
    const diagCp = parser._diagnosticsCheckpoint();
    const useTightBinding = parser.options.quantifierScope !== 'loose';

    // There are several acceptable forms:
    // - \forall x, x>0
    // - \forall x (x>0)
    // - \forall x \in S, x>0
    // - \forall x \in S (x>0)
    // - \forall x  \mid x>0
    // - \forall x.(P(x))
    // - \forall x: P(x)
    // - \forall \colon P(x)

    // As a BNF:
    // - <quantifier> ::= '\forall' | '\exists' | '\forall!' | '\exists!'
    // - <quantifier-expression> ::= <quantifier> <condition> [',' | '\mid' | '.'] <condition>
    // - <quantifier-expression> ::=  <quantifier> <condition> '(' <condition> ')'

    //
    // 1. First, we check for a standalone symbol, that is a symbol
    //    followed by a comma, a vertical bar or a parenthesis
    //

    const symbol = parser.parseSymbol(terminator);
    // The quantified variable is a bound name; drop `undeclared-symbol`
    // diagnostics for it (emitted here and in the body).
    const boundName = typeof symbol === 'string' ? symbol : null;
    if (symbol) {
      parser.skipSpace();
      // A spacing command after the variable (`\forall x\; P(x)`, `\forall
      // x \quad P(x)`) separates it from the body, as a comma does, unless
      // an operator follows it (`\forall x\, \in S, P(x)`).
      const spaced = matchQuantifierSpace(parser, terminator);
      if (
        spaced ||
        parser.match(',') ||
        parser.match('\\mid') ||
        parser.match('.') ||
        parser.match(':') ||
        parser.match('\\colon')
      ) {
        // Parse body with optional tight binding (stops at logical connectives)
        // Tight binding follows standard FOL convention where quantifier scope
        // extends only to the immediately following well-formed formula.
        const bodyTerminator = useTightBinding
          ? {
              ...terminator,
              condition: (p: Parser) => tightBindingCondition(p, terminator),
            }
          : terminator;
        // Enter quantifier scope so predicates are recognized
        parser.enterQuantifierScope();
        const body = parser.parseExpression(bodyTerminator);
        parser.exitQuantifierScope();
        if (boundName) parser._pruneUndeclared([boundName], diagCp);
        return [kind, symbol, missingIfEmpty(body)] as MathJsonExpression;
      }
      // Enter quantifier scope so predicates are recognized
      parser.enterQuantifierScope();
      const body = parser.parseEnclosure();
      parser.exitQuantifierScope();
      if (body) {
        // Only commit to "symbol + enclosure-as-body" when the enclosure ends
        // the quantified expression. If the input continues — e.g. the
        // relation in `\forall f(x) > 0, f(x) < 1` — then the symbol and the
        // group are a predicate application inside the CONDITION, not a bound
        // variable and its body. Rewind (below) and let the condition parse
        // run instead. `\forall x (x > 0)`, where nothing follows the group,
        // keeps its parse.
        parser.skipSpace();
        if (
          parser.atTerminator(terminator) ||
          tightBindingCondition(parser, terminator)
        ) {
          if (boundName) parser._pruneUndeclared([boundName], diagCp);
          return [kind, symbol, missingIfEmpty(body)];
        }
      }
    }

    //
    // 2. If we didn't find a standalone symbol, we look for a condition
    //
    // Backtracking out of the standalone-symbol attempt: the `parser.index =
    // index` rewind auto-prunes any diagnostics it speculatively emitted (see
    // the parser's `set index`); they are re-emitted, if still applicable,
    // while re-parsing as a condition below.
    parser.index = index;
    // Stop at colon separators so the quantifier can consume them
    const condTerminator = {
      ...terminator,
      condition: (p: Parser) =>
        p.peek === ':' ||
        p.peek === '\\colon' ||
        (terminator?.condition?.(p) ?? false),
    };
    // A quantified variable spelled as a subscript on an indexed collection
    // (`n_{0}` when `n` is a list, read as `At(n, 0)`) is the new name
    // `n_0`, in the condition (`\forall n_{0} \in S`) and in the body.
    const bindQuantified = (
      condition: MathJsonExpression,
      body: MathJsonExpression
    ): MathJsonExpression => {
      const names = new Set<string>();
      for (const e of [condition, operand(condition, 1)]) {
        const name = parser.binderSymbol(e);
        if (name) names.add(name);
      }
      return [
        kind,
        parser.rebindSubscripts(condition, names) ?? condition,
        parser.rebindSubscripts(body, names) ?? body,
      ] as MathJsonExpression;
    };
    // 2a. `<condition> <spacing> <body>`, e.g. `\forall x \in S\; P(x)`.
    // Read before the group split below, which would otherwise read
    // `x > 0\; P(x)` as the condition `x > 0 P` and the body `(x)`.
    const spaced = splitAtSpace
      ? parseQuantifierSplitAtSpace(
          parser,
          condTerminator,
          useTightBinding
            ? {
                ...terminator,
                condition: (p: Parser) => tightBindingCondition(p, terminator),
              }
            : terminator,
          terminator
        )
      : null;
    if (spaced) return bindQuantified(spaced[0], missingIfEmpty(spaced[1]));

    // 2b. `<condition> ( <body> )` with no separator, e.g.
    // `\forall x > 0 (x^2 > 0)`. Parsing the condition greedily would absorb
    // the group as an implicit product, so first try with the group as a
    // terminator. The split is only accepted when the condition is compound
    // (a relation, not an operand the group could multiply), the group is
    // shaped like a proposition and nothing but the quantifier's own scope
    // boundary follows it. Otherwise rewind and parse greedily, as before.
    //
    // The first `(` is not necessarily the body's: in
    // `\forall f(x) > 0 (f(x) < 1)` it opens a predicate application inside
    // the condition. So the candidate split points are tried left to right,
    // each attempt requiring the group to start past the previous one.
    //
    // `stoppedAtGroup` is true when the terminator of an attempt stopped at
    // a `(` where `condTerminator` does not stop. When it is false, the
    // terminator gave the same answer as `condTerminator` at each token, so
    // the attempt read the input as the greedy parse below reads it. Then a
    // next attempt would give the same condition, and the greedy parse would
    // give it too: the loop stops and the condition is kept. Each of these
    // parses reads the rest of the input, and a quantifier in the rest of
    // the input does the same again: in a chain of n `\text{there exists}`
    // clauses, three parses at each clause took time that grew as 3^n.
    //
    // `condTerminator` is tested first. A quantifier in the condition
    // inherits this terminator: in `\text{there exists} y_0 \text{there
    // exists} y_1 + (z > 0)`, the attempt of the first quantifier stops at
    // the `(`, and so does the condition of the second one. The `(` test of
    // the second quantifier then does not change where its condition stops,
    // and the second quantifier parses its condition once. Only the
    // quantifier whose own `(` test stopped the parse tries the next split.
    let unsplitCondition: MathJsonExpression | null | undefined = undefined;
    let splitFrom = index;
    while (true) {
      const from = splitFrom;
      let stoppedAtGroup = false;
      const groupTerminator = {
        ...condTerminator,
        condition: (p: Parser) => {
          if (condTerminator.condition(p)) return true;
          if ((p.peek === '(' || p.peek === '\\left') && p.index > from) {
            stoppedAtGroup = true;
            return true;
          }
          return false;
        },
      };
      parser.index = index;
      // The condition is parsed in quantifier scope, like the body: it is a
      // proposition ("for all x SUCH THAT P(x)"), so a predicate application
      // in it must read as `Predicate`, the same as it does in the body.
      parser.enterQuantifierScope();
      const groupCondition = parser.parseExpression(groupTerminator);
      parser.exitQuantifierScope();
      const groupAt = parser.index;
      // The index after the condition and the white space after it, where
      // the greedy parse below continues.
      let afterCondition = groupAt;
      if (groupCondition !== null && operator(groupCondition) !== '') {
        parser.skipSpace();
        afterCondition = parser.index;
        parser.enterQuantifierScope();
        const groupBody = parser.parseEnclosure();
        parser.exitQuantifierScope();
        parser.skipSpace();
        if (
          isQuantifierBodyShape(groupBody) &&
          (parser.atTerminator(terminator) ||
            tightBindingCondition(parser, terminator))
        )
          return bindQuantified(groupCondition, missingIfEmpty(groupBody));
      }
      if (!stoppedAtGroup) {
        // Rewind past the tokens that `parseEnclosure()` read. The rewind
        // removes the diagnostics of that read, as the rewind before the
        // greedy parse did.
        parser.index = afterCondition;
        unsplitCondition = groupCondition;
        break;
      }
      // No split here: retry past this candidate. Stop when the attempt made
      // no progress (no further `(` to try).
      if (groupCondition === null || groupAt <= splitFrom) break;
      splitFrom = groupAt;
    }

    // In quantifier scope for the same reason as the 2b split above: the
    // condition is a proposition, and `\forall P(x), P(x)` must read its two
    // occurrences of `P(x)` identically.
    let condition = unsplitCondition;
    if (condition === undefined) {
      parser.index = index;
      parser.enterQuantifierScope();
      condition = parser.parseExpression(condTerminator);
      parser.exitQuantifierScope();
    }
    if (condition === null) return null;

    // Either a separator or a parenthesis
    parser.skipSpace();
    if (parser.matchAny([',', '\\mid', ':', '\\colon'])) {
      // Parse body with optional tight binding
      const bodyTerminator = useTightBinding
        ? {
            ...terminator,
            condition: (p: Parser) => tightBindingCondition(p, terminator),
          }
        : terminator;
      // Enter quantifier scope so predicates are recognized
      parser.enterQuantifierScope();
      const body = parser.parseExpression(bodyTerminator);
      parser.exitQuantifierScope();
      return bindQuantified(condition, missingIfEmpty(body));
    }
    if (parser.match('(')) {
      // Parenthesized body - parse normally within the parens
      // Enter quantifier scope so predicates are recognized
      parser.enterQuantifierScope();
      const body = parser.parseExpression(terminator);
      parser.exitQuantifierScope();
      if (!parser.match(')')) return null;
      return bindQuantified(condition, missingIfEmpty(body));
    }

    // No body separator or parenthesis followed. A standalone quantified
    // *condition* — e.g. `\forall n \ge 1` ("for all n ≥ 1") — is transcribed
    // structurally with a `True` body: `ForAll(n ≥ 1, True)`. (The 2-argument
    // form is required — the canonical quantifier fills a missing body with an
    // Error otherwise.) This is gated to a compound condition (a relation): a
    // bare `\forall x`, with no condition and no body, remains incomplete and
    // still errors, as before. This path previously returned an Error, so no
    // valid parse changes meaning.
    if (operator(condition) !== '') return bindQuantified(condition, 'True');

    return null;
  };
}
