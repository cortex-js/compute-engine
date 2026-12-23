import { programName, writtenName } from '../common/program-names.js';
import { strideSlot } from './selector-syntax.js';
import type { ComputeEngine } from '../compute-engine.js';
import { lookupRecord } from '../compute-engine/scoped-registry.js';
import { protocolEdges } from '../compute-engine/conformance-store.js';
import type { MathJsonExpression } from '../math-json/types.js';
import {
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import type {
  EffectSet,
  FunctionSignature,
  Type,
} from '../common/type/types.js';
import type { ImportResolver, Scope } from '../compute-engine/global-types.js';
import { isOptionalField } from '../common/type/types.js';
import { isEffectSubset } from '../common/type/effects.js';
import {
  hasFreeTypeVariables,
  substituteTypeVariables,
} from '../common/type/instantiate.js';
import { conditionalTargetInstance } from '../common/type/conditional-conformance.js';
import { parseType, type ParseTypeOptions } from '../common/type/parse.js';
import { PRIMITIVE_TYPES } from '../common/type/primitive.js';
import { typesOverlap } from '../common/type/reduce.js';
import { typeToString } from '../common/type/serialize.js';
import { narrow, resolveTypeReference } from '../common/type/subtype.js';
import {
  collectionElementType,
  descendIntoConstructor,
  resolveTypeAlias,
  signatureArms,
  unfoldAliasOnDescent,
  type AliasDescent,
} from '../common/type/utils.js';
import { widenValueTypes } from '../common/type/widen-value.js';
import { widenLocalType } from '../compute-engine/boxed-expression/boxed-value-definition.js';
import { isOperatorDef } from '../compute-engine/boxed-expression/definition-guards.js';
import {
  COLOR_MEMBERS,
  colorFunctionMemberSignature,
} from '../compute-engine/library/colors.js';
import {
  isProtocolDispatcher,
  libraryTwinOf,
  protocolFunctionMemberOwners,
  protocolPropertyTypeOfReceiver,
  receiverTypeReachesTwin,
} from '../compute-engine/engine-protocols.js';
import type { ProtocolMember } from '../compute-engine/types-engine.js';

import {
  isBreak,
  isIdentifierContinueProhibited,
  isSubscript,
  isSuperscript,
} from './characters.js';
import { callAt, dictionaryAt, isFunctionHeader } from './call-at.js';
import { definitionSitesByOffset } from './definition-sites.js';
import {
  definitionSourceExamples,
  definitionTypeText,
  describeName,
  importAllRequests,
  importedDefinition,
  importedRecordNames,
} from './describe-name.js';
import { epsilExamples } from './example-spelling.js';
import { LIBRARY_NAME_COUNTS } from './library-name-counts.js';
import { literalParameters } from './utils.js';
import {
  definitionDocs,
  mergeParameterDocs,
  paragraphsOf,
  splitDocComment,
  type KeyDoc,
  type ParameterDoc,
} from './doc-tags.js';
import { UNIT_ALIASES } from '../compute-engine/numerics/unit-aliases.js';
import { unitRegistrySymbols } from '../compute-engine/numerics/unit-data.js';
import { isUnitProduct, isUnitToken, unitName } from './unit-literal.js';
import { tokenize } from './lexer.js';
import {
  definedOutsideProgram,
  exportedNames,
} from './resolve-library-names.js';
import {
  canonicalLibraryName,
  epsilLibraryNames,
  GRAMMAR_CONSTRUCTS,
} from './library-names.js';
import {
  bindingsVisibleAt,
  documentBindings,
  isNameVisibleAt,
  type BindingGroup,
} from './occurrences.js';
import { parseEpsil } from './parse-epsil.js';
import { isWholeSourceItem } from './program-interface.js';
import { islandParser } from './latex-islands.js';
import { SPECIFIER_WORDS } from './parser.js';
import {
  escapeProtocolName,
  escapeSymbol,
  serializeEpsil,
} from './serialize-epsil.js';
import type { Token } from './tokens.js';

//
// Completion at an offset of an Epsil source.
//
// The context comes from a HOLE: the word being typed is replaced by a
// placeholder name that does not occur in the source, the result is parsed,
// and the placeholder is found in the raw tree by its `sourceOffsets`. The
// parser's recovery keeps an unclosed `[1, ▮` or `Sin(▮` as a `List` or a
// call, so the parent of the placeholder tells what is expected there. A
// statement that does not parse (`if ▮`, `let a: ▮`) is dropped by the
// parser: a type position is then detected from the tokens before the
// offset. The tokens also tell the positions that take a new name, one
// keyword or no word at all (`slotAt`), where the parse does not: every item
// offered is valid where it is offered. Any other dropped position gets the
// names and the keywords.
//
// Design: `docs/plans/2026-11-19-ce1521-epsil-completion.md`.
//

/** One completion item. */
export type EpsilCompletionItem = {
  label: string;
  kind:
    | 'fixit'
    | 'variable'
    | 'function'
    | 'type'
    | 'library-function'
    | 'library-constant'
    | 'keyword'
    | 'value'
    | 'latex-command';
  /** The text inserted over the `range` of the completions, when it differs
   * from `label`. A fix-it has `edits` instead. */
  insertText?: string;
  /** The call that a function item inserts, as a snippet in the syntax of
   * LSP and of CodeMirror's `snippet()`: one numbered field per required
   * parameter, whose default text is the name of the parameter (its type
   * when it has none), then the final caret (`take(${1:xs}, ${2:count})${0}`).
   * Only for a function with a required parameter, and not before a `(`;
   * after `|>` the first argument is left out. One line, with no `{`, `}`,
   * `$`, `#` or `\` outside the fields. An editor that does not take snippets
   * inserts `insertText` (or `label`). */
  snippet?: string;
  /** The edits of a fix-it, as `[start, end, text]`: offsets into the whole
   * source given to `epsilCompletions`, `end` excluded, as for `range`.
   * The edits do not overlap and all refer to that source: a host applies
   * them as one change. */
  edits?: [start: number, end: number, text: string][];
  /** A signature (`(real, integer) -> real`) or a type. */
  detail?: string;
  /** The first line of the description, for a library name or a name that
   * the engine defines (the `///` comment of an Epsil definition). */
  documentation?: string;
  /** The paragraphs of the description, for a library name or a name that
   * the engine defines: what the hover of the name shows. */
  description?: string[];
  /** For a named argument (`count: `), the sample value of its parameter:
   * one line of Epsil source that an editor may show as faint text in the
   * empty argument (`EpsilSignatureParameter.sample`). */
  sample?: string;
  /** The examples of a library name or of a name that the engine defines,
   * each one line of Epsil source in the Epsil spelling
   * (`join([1, 2], [3, 4])`): the `examples` of its definition and the
   * `@example` tags of its `///` comment. */
  examples?: string[];
  /** Smaller first: 0 fix-its and the parameter names of a call
   * (`count: `), 1 likely values, 2 names of the source (or of the engine,
   * above the standard library) whose
   * type matches the expected type (`fit` is `'match'`), 3 library names
   * whose type matches, 4 other names of the source or of the engine, 5
   * other library names,
   * 6 keywords. In rank 4 and 5, the names that may fit come before those
   * that cannot (`fit`). */
  rank: number;
  /** How the item fits the expected type, for a name item and a value item
   * (a likely value, `true`, `false`) when `expectedType` is set: `'match'`
   * when its value is always of the type that the position admits, apart
   * from the non-finite values (NaN, the infinities) where a number is
   * expected (a `number` matches `complex`), `'never'` when it can never
   * be, `'maybe'` otherwise (a broader type such as `value`, a union with an
   * arm that fits, a generic result, a name whose type is not known). A
   * value is judged by the type of its literal (`true` is `boolean`). The
   * other keywords (`if`, `let`) have no fit. A function name is judged by
   * the result of a call, or, where the position expects a function
   * (`filter(xs, ▮`, `x |> ▮`), by its signature. A position
   * that maps a function over a list (a parameter declared
   * `broadcastable<T>`) admits a list of the expected type too. A host may hide
   * the names that are `'never'`. */
  fit?: 'match' | 'maybe' | 'never';
  /** The characters of `label` that the typed word matched, for a hump
   * match: offsets into `label`, end excluded, sorted, not
   * overlapping, adjacent characters in one range (`idM` matches
   * `identityMatrix` at `[[0, 2], [8, 9]]`). Absent for a prefix match:
   * the first `range[1] - range[0]` characters of `label` matched. */
  matchRanges?: readonly [start: number, end: number][];
  /** For a library or engine name found by what it does (`adj` gives
   * `conjugateTranspose`, whose description says "adjoint"): the keyword
   * of its definition, or the word of the first paragraph of its
   * description, that starts with the typed word. An editor that filters
   * the items by their label itself filters this item by `matchedTerm`
   * instead. */
  matchedTerm?: string;
};

/** The completions at an offset of an Epsil source. */
export type EpsilCompletions = {
  /** The text that an item replaces: the word being typed before the offset
   * (`[offset, offset]` when there is none). */
  range: [start: number, end: number];
  /** The end of the word under the offset, at or after `range[1]`: an editor
   * that replaces the whole word (`l▮e` accepting `let` gives `let`, not
   * `lete`) replaces `[range[0], replaceEnd]`. */
  replaceEnd: number;
  /** The type expected at the offset, when the context gives one. */
  expectedType?: string;
  /** The items whose label matches the word being typed, ignoring case:
   * first those whose label starts with the word, then, for a name and a
   * word of two characters or more, those whose humps the word matches
   * (`idM` gives `identityMatrix`, `invH` gives `inverseHaversine`: each
   * character continues a hump or starts a later one). A label that holds
   * the characters of the word in order, with a run that starts inside a
   * hump, does not match (`fte` does not give `filter`). Then, for a word
   * of three characters or more, library and engine names found by what they do
   * (`matchedTerm`): first those with a keyword that starts with the word
   * (`antid` gives `integrate`), then those with a word of the first
   * paragraph of the description that does (`adjoint` gives
   * `conjugateTranspose` and `adjugateMatrix`). A word of the description
   * that is in more than 20 descriptions (`return`,
   * `matrix`) is not a search term, and a typed word that starts such a
   * word (`ret`, `the`) searches the keywords only. Within each group, the items are sorted by
   * `rank`, then the names that may fit before those that cannot (`fit`),
   * then locals before globals, then the library names that Tycho's
   * notebooks use most (`print`, `map`, `length`) before the others, then
   * label. */
  items: EpsilCompletionItem[];
};

/** An item while the items are collected: `tier` sorts the items of one
 * rank (locals before globals); `terms` are the search terms of a library
 * or engine name (`LibraryEntry.terms`) and `uses` the count of the name in Tycho's
 * notebooks (`LIBRARY_NAME_COUNTS`). */
type Candidate = EpsilCompletionItem & {
  tier: number;
  terms?: SearchTerms;
  uses?: number;
};

/** Statement heads, offered at the start of a statement. */
const STATEMENT_KEYWORDS = [
  'break',
  'const',
  'continue',
  'do',
  'for',
  'function',
  'if',
  'let',
  'match',
  'parallel',
  'protocol',
  'type',
  'while',
];

/** Keywords that start an expression. */
const EXPRESSION_KEYWORDS = ['false', 'if', 'match', 'not', 'true'];

/** The keywords that are values. */
const LITERAL_KEYWORDS: ReadonlySet<string> = new Set(['false', 'true']);

/** Expected types that do not narrow the items. */
const UNINFORMATIVE_TYPES: ReadonlySet<string> = new Set([
  'any',
  'unknown',
  'expression',
  'value',
]);

/** The heads whose `Element` operands are `for … in` clauses. */
const LOOP_HEADS: ReadonlySet<string> = new Set([
  'Loop',
  'ParallelLoop',
  'Comprehension',
  'ParallelComprehension',
]);

/** Whether a code point continues a name, by the lexer's rule (`scanSymbol`):
 * a combining mark or an emoji does. A superscript is an exponent and a
 * subscript is respelled (`xₙ` is `x_n`), so both end the word. */
const isWordChar = (c: number): boolean =>
  !isBreak(c) &&
  !isIdentifierContinueProhibited(c) &&
  !isSuperscript(c) &&
  !isSubscript(c);

/** A type declared by the source, with what `likelyValues` needs. */
export type SourceType =
  | {
      kind: 'sum';
      /** `payload` is `undefined` for a variant known only from the
       * `sumVariants` option, whose payload is unknown. */
      variants: { name: string; payload: string[] | undefined }[];
    }
  | { kind: 'alias' | 'nominal'; body: string; description?: string };

/** What the declaring node of a name says about its type. */
export type Declaration =
  | { kind: 'value'; type: string }
  | {
      kind: 'function';
      params: (string | undefined)[];
      /** The name of each parameter, for a named argument. */
      names: (string | undefined)[];
      /** Whether each parameter has a default value. */
      optional: boolean[];
      /** Whether the last parameter is a rest parameter (`...xs`). */
      rest: boolean;
      /** The ascription of the body: the return type, or the full signature
       * when the definition declares effects or type parameters. */
      result?: string;
      /** The offset of the ascription in the source: a return type follows
       * the `->` of the header, a full signature starts at the effects or at
       * the type parameters. */
      resultStart?: number;
    }
  | { kind: 'type'; detail: string }
  | { kind: 'protocol' }
  /** A `let` or a `const` with no type and a literal value (`let a = 5`):
   * its type is the type of the value, widened as the engine widens it
   * (`declarationDetail`). */
  | { kind: 'literal'; value: MathJsonExpression; constant: boolean }
  /** A `let` or a `const` with no type whose value is a call (`let c =
   * Circle(1)`): the name of the callee. The value of a call of the
   * constructor of a nominal type of the source has that type
   * (`receiverTypeOf`). `scalarArguments` is set when every argument is a
   * number or a string literal: a function that maps over a list then has
   * the result of its signature. */
  | { kind: 'call'; callee: string; scalarArguments: boolean };

/** The declarations of a source (`collectDeclarations()`), keyed by the
 * offset of the declared name, or by the name for one that `import all`
 * brings, which the source does not write in a declaration. */
export type Declarations = ReadonlyMap<number | string, Declaration>;

/** How a candidate name fits the expected type (`EpsilCompletionItem.fit`). */
type Fit = 'match' | 'maybe' | 'never';

/** A function as a candidate where a function is expected: its positional
 * parameters (the required ones first; the last one is the element of the
 * rest parameter when `rest` is set), the number of required parameters,
 * its result and the effects of a call (`[]` when pure, `null` when not
 * known). `undefined` is a type that is not known. */
type Callable = {
  params: (Type | undefined)[];
  required: number;
  rest: boolean;
  result: Type | undefined;
  effects: EffectSet | null;
};

/** A library or engine name as a completion item. */
type LibraryEntry = {
  label: string;
  kind: 'library-function' | 'library-constant' | 'function' | 'variable';
  detail?: string;
  documentation?: string;
  description?: string[];
  examples?: string[];
  /** The examples of a library name as its definition writes them, spelled
   * when an item is made (`epsilExamples()`): the entries are cached per
   * engine, and a binding of the engine made later can shadow a spelling. */
  sourceExamples?: readonly string[];
  /** The type of a constant. */
  type?: Type;
  /** The signatures of a function: one, or the arms of an overload set. */
  arms?: readonly FunctionSignature[];
  /** Whether `arms` are the arms of a union: the function is one of them. */
  union?: boolean;
  /** Whether the function maps over a list argument. */
  broadcastable?: boolean;
  /** The search terms of the name (`searchTerms()`). */
  terms?: SearchTerms;
};

/** The distinct lowercase words of the keywords and first paragraph. */
type SearchTerms = {
  keywords: readonly string[];
  description: readonly string[];
};

/** A word of a description is a search term only when at most this many
 * library and engine descriptions have it: a word in more (`return`, `value`,
 * `matrix`) names no function. Measured 2026-12-09: 49 of the 1,621 words
 * of the 631 first paragraphs are in more than 20. */
const MAX_TERM_DESCRIPTIONS = 20;

/** The shortest word that searches the terms. */
const MIN_TERM_PREFIX = 3;

/** The words of a text, lowercase, of `MIN_TERM_PREFIX` characters or more. */
function wordsOf(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter(
    (w) => w.length >= MIN_TERM_PREFIX
  );
}

function searchTerms(
  spelling: string,
  entry: { description?: readonly string[]; keywords?: readonly string[] }
): SearchTerms | undefined {
  const label = spelling.toLowerCase();
  const description = new Set(wordsOf(entry.description?.[0] ?? ''));
  const keywords = new Set((entry.keywords ?? []).flatMap(wordsOf));
  description.delete(label);
  keywords.delete(label);
  if (description.size === 0 && keywords.size === 0) return undefined;
  return { keywords: [...keywords], description: [...description] };
}

type LibraryIndex = {
  entries: LibraryEntry[];
  counts: Map<string, number>;
  common: string[];
};

const RULE_STAGE_TYPE = parseType(
  'expression<Rule> | collection<expression<Rule>>'
);
const LIBRARY_ENTRIES = new WeakMap<ComputeEngine, LibraryIndex>();

/**
 * Whether the word `prefix` searches the descriptions: it
 * has `MIN_TERM_PREFIX` characters or more and starts no word that is in
 * more than `MAX_TERM_DESCRIPTIONS` descriptions. A word that starts a
 * common word (`ret` of `return`, `the`) would find a function by
 * `returned` or `their`, which says nothing of what it does.
 */
function searchesDescriptions(
  library: LibraryIndex,
  engine: LibraryEntry[],
  prefix: string
): boolean {
  if (prefix.length < MIN_TERM_PREFIX) return false;
  const word = prefix.toLowerCase();
  if (library.common.some((w) => w.startsWith(word))) return false;

  // Host definitions change between requests. Only words starting with
  // this prefix can cross the threshold for this search.
  const counts = new Map<string, number>();
  for (const entry of engine) {
    for (const w of entry.terms?.description ?? []) {
      if (!w.startsWith(word)) continue;
      const n = (counts.get(w) ?? library.counts.get(w) ?? 0) + 1;
      if (n > MAX_TERM_DESCRIPTIONS) return false;
      counts.set(w, n);
    }
  }
  return true;
}

/**
 * The completion items at `offset` of `source`.
 *
 * The items are the likely values of the type expected at the offset (`0`
 * for `let a: integer = ▮`), the names of the source that are visible at
 * the offset, the names that the engine defines above the standard library
 * (a prelude that the host ran, unless the source shadows them), the
 * standard-library names (by their Epsil spelling, with their signature;
 * unless the source or the engine defines the spelling) and the keywords
 * valid at the position. After `:` in a
 * declaration or a parameter, after `->` of a function header, after
 * `type name =` and after `is` of a type test, the items are the type names
 * instead. Where the grammar takes a new name or no word, there are no items;
 * where it takes one keyword (`for i ▮`), that keyword. At the start of an
 * argument of a call whose callee declares parameter names, the names not
 * supplied yet come first (`count: `), and only them after a named argument
 * (`namedArgumentsAt`).
 *
 * As in `parseEpsil()`, the options specify the type, protocol and sum
 * variant names that the source may use without declaring them, and the
 * parser of the `$…$` LaTeX islands, which is by default the LaTeX syntax
 * of the engine, as in `executeEpsil()`. With `resolveImport`, as in
 * `executeEpsil()`, the local name of an `import` has the type of the
 * definition that it resolves to; without it, its type is not known.
 */
export function epsilCompletions(
  ce: ComputeEngine,
  source: string,
  offset: number,
  options?: {
    typeNames?: readonly string[];
    protocolNames?: readonly string[];
    sumVariants?: Readonly<Record<string, string>>;
    parseLatex?: (latex: string) => MathJsonExpression;
    /** Replace the commands offered in `$…$` islands. Each label includes
     * the backslash (e.g. `\frac`). An empty list disables command suggestions.
     * This option is independent of `parseLatex`. */
    latexCommands?: readonly LatexCommand[];
    /** The resolver of the `import` statements (`ce.importResolver`): an
     * imported name has the type of the definition that it resolves to.
     * Nothing is bound on the engine. */
    resolveImport?: ImportResolver;
  }
): EpsilCompletions {
  options = { ...options, parseLatex: islandParser(ce, options?.parseLatex) };
  offset = Math.max(0, Math.min(offset, source.length));
  let [start, end] = wordAt(source, offset);
  const tokens = tokenize(source);
  // A word typed after an opening backtick (`` `wh▮ ``) is a verbatim name:
  // the range covers the backtick, and the items match the text after it.
  // An unclosed verbatim name ends with the linebreak that ends its token; a
  // closed one (`` `wh▮` ``) contains the offset before its closing backtick,
  // and the word to replace runs to that backtick.
  const verbatimToken = tokens.find((t) => {
    if (t.type !== 'VERBATIM_SYMBOL' || t.start >= offset) return false;
    if (/[\n\r\u2028\u2029]/.test(source.slice(t.start, offset))) return false;
    const unclosed = t.diagnostics?.some(
      (d) => (typeof d === 'string' ? d : d[0]) === 'unbalanced-verbatim-symbol'
    );
    return unclosed ? offset <= t.end : offset < t.end;
  });
  const verbatim = verbatimToken !== undefined;
  if (verbatim) {
    start = verbatimToken.start;
    if (source[verbatimToken.end - 1] === '`' && offset < verbatimToken.end)
      end = verbatimToken.end;
  }
  const prefix = source.slice(verbatim ? start + 1 : start, offset);
  const range: [number, number] = [start, offset];
  const replaceEnd = end;

  // A digit starts a number literal, not a name.
  if (!verbatim && /^\p{N}/u.test(prefix))
    return { range, replaceEnd, items: [] };

  if (insideLiteralOrComment(source, tokens, start))
    return (
      latexCommandsAt(ce, source, tokens, offset, options.latexCommands) ?? {
        range,
        replaceEnd,
        items: [],
      }
    );
  const before = tokens.filter((t) => t.type !== 'EOF' && t.end <= start);

  const i = before.length;
  const prev = before[i - 1];
  if ('by'.startsWith(prefix) && prev?.end < start && strideSlot(before, i))
    return {
      range,
      replaceEnd,
      items: finish(
        [
          {
            label: 'by',
            kind: 'keyword',
            detail: 'Span step (nonzero integer)',
            rank: 1,
            tier: 0,
          },
        ],
        prefix
      ),
    };
  const inUnit =
    tokens[i]?.type === 'SYMBOL' &&
    tokens[i].start === start &&
    isUnitToken(source, tokens, i);
  const afterUnitOperator =
    start === end &&
    prev?.end === start &&
    (prev.text === '/' || isUnitProduct(prev.text)) &&
    before[i - 2]?.end === prev.start &&
    isUnitToken(source, before, i - 2);
  if (inUnit || afterUnitOperator) {
    const items: Candidate[] = [];
    const spelling = prefix.normalize('NFC');
    const names = new Set([
      ...unitRegistrySymbols(),
      ...Object.keys(UNIT_ALIASES),
    ]);
    for (const label of names)
      if (label.startsWith(spelling) && unitName(label))
        items.push({ label, kind: 'value', detail: 'unit', rank: 1, tier: 0 });
    // A partial unit can still become a word operator (`2 i` → `2 in`).
    if (prev?.type === 'NUMBER') {
      const slot = slotAt(source, before, start);
      if (slot.kind === 'words')
        for (const label of slot.keywords)
          items.push({ label, kind: 'keyword', rank: 6, tier: 0 });
    }
    return { range, replaceEnd, items: finish(items, spelling) };
  }

  let { text, placeholder, ast } = parseWithHole(
    ce,
    source,
    start,
    end,
    options
  );
  // `if ▮`, `while ▮` and `for x in ▮` do not parse before their block is
  // typed: parse again with an empty block after the hole.
  if (
    findHole(ast, placeholder, start) === undefined &&
    beforeMissingBlock(source, start, end)
  ) {
    const block = `${source.slice(0, end)} {}${source.slice(end)}`;
    const retry = parseWithHole(ce, block, start, end, options);
    if (findHole(retry.ast, retry.placeholder, start) !== undefined)
      ({ text, placeholder, ast } = retry);
  }
  const groups = documentBindings(ast, text, {
    visibleAt: start,
    defined: definedOutsideProgram(ce),
    exportedNames: exportedNames(options?.resolveImport),
  });
  const declarations = collectDeclarations(ast, options?.resolveImport);
  const sourceTypes = collectSourceTypes(ast, options?.sumVariants);

  const items: Candidate[] = [];

  // After `g::`, with `g` a namespace of the program
  // (`import "./geometry.epsil" as g`): the names that its module exports.
  const namespace = namespaceBefore(tokens, before);
  if (namespace !== undefined) {
    const answer = (() => {
      try {
        return options?.resolveImport?.({
          specifier: namespace,
          name: 'default',
          whole: true,
        });
      } catch {
        return undefined;
      }
    })();
    for (const name of answer !== undefined && 'names' in answer
      ? answer.names
      : []) {
      const def = importedDefinition(options?.resolveImport, {
        specifier: namespace,
        name,
      });
      items.push({
        label: name,
        kind:
          def === undefined
            ? 'type'
            : 'operator' in def
              ? 'function'
              : 'variable',
        rank: 2,
        tier: 0,
        ...(def === undefined ? {} : { detail: definitionTypeText(def) }),
      });
    }
    return { range, replaceEnd, items: finish(items, prefix) };
  }

  if (isTypePosition(source, before, start)) {
    const seen = new Set<string>();
    const add = (label: string, rank: number, detail?: string) => {
      if (seen.has(label)) return;
      seen.add(label);
      items.push({
        label,
        kind: 'type',
        rank,
        tier: 0,
        ...(detail === undefined ? {} : { detail }),
      });
    };
    // A protocol is not a type (`protocol-in-type-position`, ruling P8),
    // but a type test takes one (`x is Comparable`).
    const lastToken = before[before.length - 1];
    const typeTest =
      lastToken?.type === 'SYMBOL' &&
      (lastToken.text === 'is' || lastToken.text === 'not');
    if (typeTest && lastToken.text === 'is')
      items.push({ label: 'not', kind: 'keyword', rank: 6, tier: 0 });
    for (const group of groups) {
      if (group.kind !== 'type') continue;
      const declaration = declarationOf(group, declarations);
      if (declaration?.kind === 'protocol' && !typeTest) continue;
      add(
        group.name,
        2,
        declaration?.kind === 'type' ? declaration.detail : undefined
      );
    }
    for (const name of options?.typeNames ?? []) add(name, 2);
    if (typeTest) for (const name of options?.protocolNames ?? []) add(name, 2);
    // A type or a protocol that the program imports.
    for (const [name, kind] of importedRecordNames(
      ce,
      ast,
      options?.resolveImport
    ))
      if (kind === 'type' || typeTest) add(name, 2);
    for (const name of Object.values(options?.sumVariants ?? {})) add(name, 2);
    // A variant of a sum type of the source is a type (`let a: red = red()`);
    // a variant known only from the options is not.
    for (const [sum, declared] of sourceTypes)
      if (declared.kind === 'sum')
        for (const variant of declared.variants)
          if (variant.payload !== undefined) add(variant.name, 2, sum);
    for (const name of [...PRIMITIVE_TYPES, 'matrix', 'tensor', 'vector'])
      add(name, 3);
    return { range, replaceEnd, items: finish(items, prefix) };
  }

  const slot = slotAt(source, before, start);
  if (slot.kind === 'words') {
    for (const keyword of slot.keywords)
      items.push({ label: keyword, kind: 'keyword', rank: 6, tier: 0 });
    return { range, replaceEnd, items: finish(items, prefix) };
  }

  if (slot.kind === 'protocol') {
    const seen = new Set<string>();
    const add = (label: string) => {
      if (seen.has(label)) return;
      seen.add(label);
      const spelling = escapeProtocolName(label);
      items.push({
        label,
        kind: 'type',
        rank: 2,
        tier: 0,
        ...(spelling === label ? {} : { insertText: spelling }),
      });
    };
    for (const group of groups)
      if (
        group.kind === 'type' &&
        declarationOf(group, declarations)?.kind === 'protocol'
      )
        add(group.name);
    for (const name of options?.protocolNames ?? []) add(name);
    return { range, replaceEnd, items: finish(items, prefix) };
  }

  // After `.`, the hole is the name of a `Field` or of a `MemberCall`: the
  // path ends at that node, whose value is the member.
  const path =
    slot.kind === 'member'
      ? findMemberHole(ast, placeholder)
      : findHole(ast, placeholder, start);
  const statementStart =
    path === undefined
      ? isStatementStart(source, before, start)
      : ['Program', 'Block'].includes(
          operator(path.nodes[path.nodes.length - 2])
        );

  const visible = visibleBindings(groups, placeholder, start);
  const typeNames = sourceTypeNames(options?.typeNames, sourceTypes);

  const context: Context = {
    ce,
    nodes: path?.nodes ?? [],
    indices: path?.indices ?? [],
    ast,
    visible,
    declarations,
    sourceTypes,
    text,
    typeNames,
  };
  // The documented keys of the dictionary at the offset, or the documented
  // type of the key whose value is being written.
  const option = optionKeysAt(context, tokens, start, end, source);
  let expectedType =
    path === undefined
      ? undefined
      : expectedTypeAt(context, path.nodes.length - 1);
  // The documented type of the key whose value is the word itself, not an
  // operand in the value (`{color: x + ▮`): the expected type when the
  // position gives none, and the source of the string literals below.
  const keyType =
    option?.position === 'value' &&
    path !== undefined &&
    path.nodes.length >= 2 &&
    operator(path.nodes[path.nodes.length - 2]) === 'KeyValuePair' &&
    path.indices[path.indices.length - 1] === 1
      ? option.type
      : undefined;
  if (expectedType === undefined) expectedType = keyType;
  if (expectedType !== undefined && UNINFORMATIVE_TYPES.has(expectedType))
    expectedType = undefined;
  // The type that the position admits, for the fit of each name: `undefined`
  // when the expected type is a type of the source that the engine does not
  // know.
  const admitted =
    path === undefined || expectedType === undefined
      ? undefined
      : admittedTypeAt(context, path.nodes.length - 1, expectedType);
  // A call inserts a snippet, except before `(` (`take▮(xs)`, `take▮ (xs)`),
  // and where a function value is expected (`filter(xs, isPr▮)`): the name is
  // passed there, not called. After `|>` (`xs |> take`), the left side fills
  // the slot that the `Pipe` handler gives it (`pipedTopicField`), and the
  // snippet has no field for it; no snippet when that slot is not known.
  const called = /^[ \t]*\(/.test(source.slice(end));
  const piped =
    path !== undefined &&
    path.nodes.length >= 2 &&
    operator(path.nodes[path.nodes.length - 2]) === 'Pipe' &&
    path.indices[path.indices.length - 1] === 1;
  const expected =
    admitted ??
    (expectedType === undefined
      ? undefined
      : parseSourceType(ce, expectedType, typeNames));
  const passed =
    !piped && expected !== undefined && expectsFunction(context, expected);
  const left =
    piped && path !== undefined
      ? operand(path.nodes[path.nodes.length - 2], 1)
      : null;
  if (
    piped &&
    left &&
    prefix &&
    (operator(left) === 'Quantity' ||
      (operator(left) === 'Apply' &&
        operator(operand(left, 1)) === 'Module' &&
        symbol(operand(operand(left, 1), 1)) === 'quantity') ||
      staticTypeOf(context, left) === 'quantity')
  ) {
    for (const label of new Set([
      ...unitRegistrySymbols(),
      ...Object.keys(UNIT_ALIASES),
    ]))
      if (
        label.startsWith(prefix) &&
        unitName(label) &&
        !context.visible.has(label) &&
        ce.lookupDefinition(label) === undefined
      )
        items.push({
          label,
          kind: 'value',
          detail: 'unit conversion',
          rank: 1,
          tier: 0,
        });
  }
  // `callables` are the signatures of the function, for the slot of the
  // piped value: without them, no snippet after `|>`.
  const snippetOf = (
    spelling: string,
    required: readonly Parameter[] | undefined,
    callables?: readonly Callable[]
  ): { snippet?: string } => {
    if (called || passed || required === undefined) return {};
    if (
      path &&
      operator(path.nodes[path.nodes.length - 2]) === 'At' &&
      path.indices[path.indices.length - 1] > 0 &&
      callables?.some(
        (arm) => arm.result === 'boolean' && arm.params.length === 1
      )
    )
      return {};
    let fields: readonly Parameter[] | undefined = required;
    if (piped) {
      const topic =
        callables === undefined
          ? undefined
          : pipedTopicField(context, left, callables, required.length);
      fields =
        topic === undefined
          ? undefined
          : required.filter((_, i) => i !== topic);
    }
    const snippet =
      fields === undefined ? undefined : callSnippet(spelling, fields);
    return snippet === undefined ? {} : { snippet };
  };
  // Whether the position is the right side of `|>`, where a function may be
  // called with more arguments than the left side (`fitOfCallable`).
  const pipe =
    expectedType !== undefined &&
    path !== undefined &&
    path.nodes.length >= 2 &&
    operator(path.nodes[path.nodes.length - 2]) === 'Pipe';
  // Whether the position is a callback of a library function that takes a
  // variadic list of sources (`map(f, xs, ys)` calls `f` with one argument
  // per source), where the callback may take more arguments than its
  // declared signature (`fitOfFunction`).
  const library =
    expectedType === undefined ||
    path === undefined ||
    path.nodes.length < 2 ||
    context.visible.has(operator(path.nodes[path.nodes.length - 2]))
      ? undefined
      : libraryParameterAt(context, path.nodes.length - 1);
  const variadic = library?.signature.variadicArg?.type;
  const openArity =
    library !== undefined &&
    variadic !== undefined &&
    !isFunctionType(variadic) &&
    isFunctionType(library.parameter);
  // The fit of a name whose type is the type string `type` of the source. A
  // name of a function type where a value is expected may be called
  // (`determinant(f(A))`): it fits by the result of a call too.
  const fitOfText = (type: string | undefined): Fit => {
    if (type === undefined) return 'maybe';
    if (type === expectedType) return 'match';
    const t = parseTypeString(ce, type);
    if (t === undefined || admitted === undefined) return 'maybe';
    if (
      pipe &&
      typeof t === 'object' &&
      ['dictionary', 'record', 'tuple', 'set'].includes(t.kind)
    )
      return 'match';
    const fit = fitValue(ce, t, admitted, { pipe, openArity });
    if (isFunctionType(admitted) || !isFunctionType(t)) return fit;
    const arms = signatureArms(t);
    if (arms === undefined) return bestFit(fit, 'maybe');
    return bestFit(
      fit,
      fitOfFunction(ce, arms.map(callableOf), false, admitted, {
        union: typeof t === 'object' && t.kind === 'union',
      })
    );
  };

  // The fit of a literal value (`0`, `""`, `true`), by the type of the
  // literal (`0` is `0`, `true` is `boolean`). A likely value that is
  // not a literal (`green()`, `(0, "")`, `[]`) is built from the expected
  // type: it matches.
  const fitOfLiteral = (label: string): Fit => {
    let node: MathJsonExpression | null = null;
    try {
      [node] = parseEpsil(label);
    } catch {
      return 'maybe';
    }
    // The parse is a `Program` of one statement.
    if (operator(node) === 'Program') node = operand(node, 1);
    if (node === null || !isLiteral(node)) return 'match';
    // The type of the value itself (`0`, a subtype of `real<0..1>`), not
    // its widened type.
    if (admitted === undefined) return 'maybe';
    let type: Type;
    try {
      type = ce.expr(node).type.type;
    } catch {
      return 'maybe';
    }
    return fitValue(ce, type, admitted, { pipe, openArity });
  };

  // After `.`, the members of the value before the dot, and no other name:
  // none when its type is not known.
  if (slot.kind === 'member') {
    const node = path?.nodes[path.nodes.length - 1] ?? null;
    const receiver =
      path === undefined
        ? undefined
        : receiverTypeOf(context, operand(node, 1));
    // Before `(` (`c.ar▮()`), a function member is inserted as its name.
    const memberCall = operator(node) === 'MemberCall';
    // A member of a type of the source that the engine does not know cannot
    // fit when the body of that type cannot.
    const fitOfMember = (type: Type | undefined): Fit => {
      if (type === undefined) return 'maybe';
      const fit = fitOfText(typeToString(type));
      if (fit !== 'maybe' || admitted === undefined) return fit;
      const body = sourceTypeBody(context, type);
      // A type of the source is not a tuple that a call maps over, also when
      // its body is one (`sqrt(c)` with `c: Circle` is an error).
      return body !== undefined &&
        fitValue(ce, body, admitted, {
          pipe,
          openArity,
          tupleBroadcast: false,
        }) === 'never'
        ? 'never'
        : fit;
    };
    for (const member of receiver === undefined
      ? []
      : membersOf(context, receiver)) {
      // A function member is judged by the result of a call.
      const fit =
        expectedType === undefined
          ? undefined
          : fitOfMember(
              member.kind === 'function' ? member.result : member.type
            );
      const spelling = escapeSymbol(member.name);
      const snippet =
        member.kind === 'function' && !memberCall
          ? snippetOf(spelling, member.required).snippet
          : undefined;
      items.push({
        label: member.name,
        kind: member.kind === 'function' ? 'function' : 'variable',
        rank: fit === 'match' ? 2 : 4,
        tier: 0,
        ...(member.kind === 'function' && member.arity === 0 && !memberCall
          ? { insertText: `${spelling}()` }
          : spelling === member.name
            ? {}
            : { insertText: spelling }),
        ...(snippet === undefined ? {} : { snippet }),
        detail: member.detail,
        ...descriptionItemFields(member.description),
        ...(fit === undefined ? {} : { fit }),
      });
    }
    return {
      range,
      replaceEnd,
      ...(expectedType === undefined ? {} : { expectedType }),
      items: finish(items, prefix),
    };
  }

  // At a case pattern of a `match` whose subject is of a sum type of the
  // source, the variants that no case covers, a fix-it that adds a case for
  // each, and no other item: no name, no literal keyword.
  if (slot.kind === 'pattern') {
    const variants = matchVariantItems(context, source, start, end, options);
    if (variants !== undefined) {
      items.push(...variants);
      return { range, replaceEnd, items: finish(items, prefix) };
    }
  }

  // At a key of a dictionary literal written as an argument of a call whose
  // parameter documents the keys of its options (`plot(s, {▮`): the keys not
  // written yet, and no other name.
  if (option?.position === 'key') {
    const arrow = /^\s*(?:->|:)/.test(source.slice(end));
    option.keys.forEach((key, i) => {
      const spelling = escapeSymbol(key.name);
      const field =
        key.sample !== undefined && !SNIPPET_UNSAFE.test(key.sample)
          ? `\${1:${key.sample}}`
          : '${1}';
      items.push({
        label: key.name,
        kind: 'variable',
        rank: 2,
        // In the order of the documentation.
        tier: i,
        ...(arrow
          ? spelling === key.name
            ? {}
            : { insertText: spelling }
          : {
              insertText: `${spelling}: `,
              ...(SNIPPET_UNSAFE.test(spelling)
                ? {}
                : { snippet: `${spelling}: ${field}\${0}` }),
            }),
        ...(key.type === undefined ? {} : { detail: key.type }),
        ...(key.documentation === undefined
          ? {}
          : {
              documentation: firstLine(key.documentation),
              description: [key.documentation],
            }),
      });
    });
    return { range, replaceEnd, items: finish(items, prefix) };
  }
  // Where the expected type, or the documented type of the key, is a union
  // of string literals (`"red" | "blue"`), those strings first. The
  // documented type can be narrower than the declared one
  // (`record{color: string}` with `@key options.color: "red" | "blue"`).
  const literalsType = [expectedType, keyType].find(
    (t) => t !== undefined && stringLiteralUnion(t) !== undefined
  );
  const literals =
    literalsType === undefined ? undefined : stringLiteralUnion(literalsType);
  literals?.forEach((value, i) =>
    items.push({
      label: value,
      kind: 'value',
      rank: 1,
      tier: i,
      detail: literalsType,
    })
  );

  // At a key of a dictionary literal (`{▮`, `{x: 1, ▮`). A brace in
  // expression position is always a dictionary, and a key is a literal name
  // (`{sin: 1}` has the key "sin"), so no name of the source or of the
  // library fits. When the expected type is a record
  // (`const r: record{x: real} = {▮`), the items are the fields not written
  // yet; otherwise there are none. A computed key is an expression, and
  // gets every name: the key of a comprehension (`{f(p): p for p in ps}`),
  // and a word that more of the key follows (`{key▮(): 1}`,
  // `{keys▮[1]: 1}`), not `:`, `,`, `}` or the end of the text.
  const computedKey = !/^\s*(->|:|,|\}|$)/.test(source.slice(end));
  const brace = recordKeyBrace(before);
  if (
    brace !== undefined &&
    !computedKey &&
    !isComprehensionBrace(tokens, brace)
  ) {
    const fields = recordLiteralFields(context, brace, placeholder);
    if (fields === undefined) return { range, replaceEnd, items: [] };
    // Before a separator (`{▮: 1}`), the name only.
    const arrow = /^\s*(?:->|:)/.test(source.slice(end));
    fields.forEach((field, i) => {
      const spelling = escapeSymbol(field.name);
      const text = arrow ? spelling : `${spelling}: `;
      items.push({
        label: field.name,
        kind: 'variable',
        rank: 2,
        // In the order of the type, the optional fields last.
        tier: field.optional ? fields.length + i : i,
        ...(text === field.name ? {} : { insertText: text }),
        detail: `${typeToString(field.type)}${field.optional ? '?' : ''}`,
      });
    });
    return { range, replaceEnd, items: finish(items, prefix) };
  }

  // At the start of an argument of a call whose callee declares parameter
  // names (`take(xs, ▮`), the names not supplied yet, inserted as
  // `count: `, before every other item. After a named argument only a named
  // argument may follow: the names, and no other item.
  const named =
    path !== undefined &&
    path.nodes.length >= 2 &&
    argumentCallee(before) === operator(path.nodes[path.nodes.length - 2])
      ? namedArgumentsAt(context, path.nodes.length - 1)
      : undefined;
  if (named !== undefined) {
    const docs = calleeParameterDocs(
      context,
      operator(path!.nodes[path!.nodes.length - 2])
    );
    const arms =
      namedCallee(context, operator(path!.nodes[path!.nodes.length - 2]))
        ?.arms ?? [];
    // The names that the call already writes: an arm that lacks one cannot
    // be the arm that the call selects.
    const labels = operands(path!.nodes[path!.nodes.length - 2])
      .filter((arg) => operator(arg) === 'NamedArgument')
      .map((arg) => stringValue(operand(arg, 1)))
      .filter((label): label is string => label !== null);
    const declares = (a: CalleeArm, n: string) =>
      a.params.some((p) => p.name === n);
    named.names.forEach(({ name, type }, i) => {
      // The parameter of that name in the first arm that has it and every
      // name written in the call.
      const arm =
        arms.find(
          (a) => declares(a, name) && labels.every((l) => declares(a, l))
        ) ?? arms.find((a) => declares(a, name));
      const doc =
        arm === undefined
          ? docs.byName.get(name)
          : parameterDocAt(docs, arm, slotOfArgument(arm, 0, name));
      items.push({
        label: name,
        kind: 'variable',
        rank: 0,
        // In the order of the declaration.
        tier: i,
        insertText: `${escapeSymbol(name)}: `,
        ...(type === undefined ? {} : { detail: type }),
        ...(doc?.documentation === undefined
          ? {}
          : {
              documentation: firstLine(doc.documentation),
              description: [doc.documentation],
            }),
        ...(doc?.sample === undefined ? {} : { sample: doc.sample }),
      });
    });
    if (named.only) return { range, replaceEnd, items: finish(items, prefix) };
  }

  // 1. Likely values of the expected type.
  if (expectedType !== undefined)
    for (const value of likelyValues(context, expectedType, 0))
      items.push({
        label: value,
        kind: 'value',
        rank: 1,
        tier: 0,
        fit: fitOfLiteral(value),
      });

  // 2. Names of the source visible at the offset.
  const textLength = text.length;
  for (const group of visible.values()) {
    const declaration = declarationOf(group, declarations);
    // An imported name is a function when the definition that it resolves
    // to is (`collectDeclarations()`).
    const importedFunction =
      group.kind === 'import' &&
      declaration?.kind === 'value' &&
      (() => {
        const t = parseSourceType(ce, declaration.type, typeNames);
        return typeof t === 'object' && t.kind === 'signature';
      })();
    const kind: EpsilCompletionItem['kind'] =
      group.kind === 'function' || importedFunction
        ? 'function'
        : group.kind === 'type'
          ? 'type'
          : 'variable';
    const { detail, type } = declarationDetail(
      ce,
      declaration,
      text,
      typeNames
    );
    // A pipe can map a scalar function over the elements of the left side.
    // A direct call or a callback takes each parameter as declared.
    const callables =
      declaration?.kind === 'function'
        ? sourceDefinitions(context, group).map((d) =>
            sourceCallable(ce, d, text, typeNames)
          )
        : undefined;
    const fit: Fit | undefined =
      expectedType === undefined
        ? undefined
        : kind === 'type'
          ? 'maybe'
          : callables !== undefined && admitted !== undefined
            ? fitOfFunction(ce, callables, pipe, admitted, { pipe, openArity })
            : fitOfText(type);
    const local = group.scope[0] !== 0 || group.scope[1] !== textLength;
    // A name that needs backticks (`` `while` ``) is inserted with them.
    const spelling = escapeSymbol(group.name);
    items.push({
      label: group.name,
      kind,
      rank: fit === 'match' ? 2 : 4,
      tier: local ? 0 : 1,
      ...(spelling === group.name ? {} : { insertText: spelling }),
      ...(declaration?.kind === 'function'
        ? snippetOf(
            spelling,
            sourceParameters(ce, group, declarations, text, typeNames),
            callables
          )
        : {}),
      ...(detail === undefined ? {} : { detail }),
      ...(fit === undefined ? {} : { fit }),
    });
  }

  // The variants of the sum types, as constructors. A variant is a call,
  // also when it has no payload (`green()`), except before `(`
  // (`gree▮()`) and after `|>`, where the left side is the argument; a
  // variant known only from the options has an unknown payload, and is
  // inserted as its name.
  for (const [sum, declared] of sourceTypes) {
    if (declared.kind !== 'sum') continue;
    for (const variant of declared.variants) {
      if (visible.has(variant.name)) continue;
      const spelling = escapeSymbol(variant.name);
      const payload = variant.payload;
      const fit = expectedType === undefined ? undefined : fitOfText(sum);
      items.push({
        label: variant.name,
        kind: 'function',
        rank: fit === 'match' ? 2 : 4,
        ...(fit === undefined ? {} : { fit }),
        tier: 1,
        ...(payload?.length === 0 && !called && !piped
          ? { insertText: `${spelling}()` }
          : spelling === variant.name
            ? {}
            : { insertText: spelling }),
        ...snippetOf(spelling, payloadParameters(context, payload)),
        detail:
          payload === undefined ? sum : `(${payload.join(', ')}) -> ${sum}`,
      });
    }
  }

  // 3. The names that the engine defines above the standard library (a
  // prelude that the host ran), unless a name of the source shadows them,
  // then the library names, unless a name of the source or of the engine
  // shadows them: the spelling reaches the engine's definition first
  // (`engineHover()`).
  const engine = engineEntries(ce);
  const index = libraryEntries(ce);
  const defined = new Set(engine.map((entry) => entry.label));
  for (const entry of [
    ...engine.filter((entry) => !visible.has(entry.label)),
    ...index.entries.filter(
      (entry) => !visible.has(entry.label) && !defined.has(entry.label)
    ),
  ]) {
    const ruleStage =
      piped && entry.kind === 'library-function' && entry.label === 'Rule';
    const fit: Fit | undefined = ruleStage
      ? 'match'
      : expectedType === undefined
        ? undefined
        : admitted === undefined
          ? 'maybe'
          : entry.arms !== undefined
            ? fitOfFunction(
                ce,
                entry.arms.map(callableOf),
                entry.broadcastable === true,
                admitted,
                { union: entry.union === true, pipe, openArity }
              )
            : entry.type !== undefined
              ? fitValue(ce, entry.type, admitted, { pipe, openArity })
              : 'maybe';
    const library = entry.kind.startsWith('library-');
    const spelling = escapeSymbol(entry.label);
    items.push({
      label: entry.label,
      kind: entry.kind,
      // A name of the engine ranks as a name of the source.
      rank: library ? (fit === 'match' ? 3 : 5) : fit === 'match' ? 2 : 4,
      ...(fit === undefined ? {} : { fit }),
      tier: library ? 0 : 1,
      ...(entry.terms === undefined ? {} : { terms: entry.terms }),
      ...(library && LIBRARY_NAME_COUNTS.has(entry.label)
        ? { uses: LIBRARY_NAME_COUNTS.get(entry.label) }
        : {}),
      ...(spelling === entry.label ? {} : { insertText: spelling }),
      ...(ruleStage && !called
        ? { snippet: callSnippet(spelling, libraryParameters(entry) ?? []) }
        : snippetOf(
            spelling,
            libraryParameters(entry),
            entry.arms?.map(callableOf)
          )),
      ...(entry.detail === undefined ? {} : { detail: entry.detail }),
      ...(entry.documentation === undefined
        ? {}
        : { documentation: entry.documentation }),
      ...(entry.description === undefined
        ? {}
        : { description: entry.description }),
      ...(entry.sourceExamples !== undefined
        ? { examples: epsilExamples(ce, entry.sourceExamples, context.visible) }
        : entry.examples === undefined
          ? {}
          : { examples: entry.examples }),
    });
  }

  // 4. Keywords. At the start of a statement an expression is valid too.
  // A case pattern admits the literal keywords only; after the block of an
  // `if`, `else` continues the statement.
  const keywords: Iterable<string> =
    slot.kind === 'pattern'
      ? ['false', 'true']
      : statementStart || slot.kind === 'statement-or-else'
        ? new Set([
            ...STATEMENT_KEYWORDS,
            ...EXPRESSION_KEYWORDS,
            ...(slot.kind === 'statement-or-else' ? ['else'] : []),
          ])
        : EXPRESSION_KEYWORDS;
  // A name of the source hides a keyword only when it inserts the same text:
  // `` `while` `` does not hide `while`. A literal keyword (`true`) is a
  // value, with a fit; the other keywords have none.
  for (const keyword of keywords)
    if (!visible.has(keyword) || escapeSymbol(keyword) !== keyword)
      items.push({
        label: keyword,
        kind: 'keyword',
        rank: 6,
        tier: 0,
        ...(expectedType !== undefined && LITERAL_KEYWORDS.has(keyword)
          ? { fit: fitOfLiteral(keyword) }
          : {}),
      });

  return {
    range,
    replaceEnd,
    ...(expectedType === undefined ? {} : { expectedType }),
    items: finish(items, prefix, searchesDescriptions(index, engine, prefix)),
  };
}

/** The commands of the LaTeX parser of the engine that no entry of its
 * dictionary has as a trigger: the parser reads them itself. */
const STRUCTURAL_LATEX_COMMANDS = ['\\begin', '\\end', '\\mathrm', '\\right'];

type LatexCommand = { label: string; detail?: string };

/** The LaTeX commands that the parser of the engine reads, with the names
 * of the operators and symbols that they stand for. Not cached: an entry
 * added with `ce.latexSyntax.addEntries()` adds its command. */
function latexCommands(ce: ComputeEngine): LatexCommand[] {
  const commands = new Map<string, string[]>();
  for (const { name, triggers } of ce.latexSyntax?.getNamedTriggers?.() ?? [])
    for (const trigger of triggers) {
      const command = /^\\[a-zA-Z]+/.exec(trigger)?.[0];
      if (command === undefined) continue;
      const names = commands.get(command) ?? [];
      if (!names.includes(name)) names.push(name);
      commands.set(command, names);
    }
  if (commands.size > 0)
    for (const command of STRUCTURAL_LATEX_COMMANDS)
      if (!commands.has(command)) commands.set(command, []);
  return Array.from(commands, ([label, names]) =>
    names.length === 0 ? { label } : { label, detail: names.join(', ') }
  );
}

/**
 * The completions of a LaTeX command typed in a `$…$` island (`$\fr▮`
 * gives `\frac`), or `undefined` when the offset is not after a `\` and
 * letters in an island. The range starts at the backslash.
 */
function latexCommandsAt(
  ce: ComputeEngine,
  source: string,
  tokens: readonly Token[],
  offset: number,
  commands?: readonly LatexCommand[]
): EpsilCompletions | undefined {
  const island = tokens.find(
    (t) => t.type === 'LATEX_ISLAND' && t.start < offset && offset <= t.end
  );
  if (island === undefined) return undefined;
  // A closed island ends with its `$`: the offset is before it.
  const closed = !island.diagnostics?.length;
  if (closed && offset === island.end) return undefined;
  const isLetter = (c: string | undefined) =>
    c !== undefined && /[a-zA-Z]/.test(c);
  let start = offset;
  while (start > island.start && isLetter(source[start - 1])) start -= 1;
  // The backslash starts a command when an even number of backslashes
  // precede it (`\\fr` is a line break, then `fr`).
  if (source[start - 1] !== '\\') return undefined;
  start -= 1;
  let slashes = 0;
  while (
    start - 1 - slashes > island.start &&
    source[start - 1 - slashes] === '\\'
  )
    slashes += 1;
  if (slashes % 2 === 1) return undefined;
  let end = offset;
  while (end < island.end && isLetter(source[end])) end += 1;
  const items: Candidate[] = (commands ?? latexCommands(ce)).map(
    ({ label, detail }) => ({
      label,
      kind: 'latex-command',
      rank: 0,
      tier: 0,
      ...(detail === undefined ? {} : { detail }),
    })
  );
  return {
    range: [start, offset],
    replaceEnd: end,
    items: finish(items, source.slice(start, offset)),
  };
}

/** The word under `offset`, as `[start, end]`: the word is scanned by code
 * point (`𝑥` is two UTF-16 units), the offsets stay UTF-16 offsets. */
export function wordAt(source: string, offset: number): [number, number] {
  let start = offset;
  while (start > 0) {
    const pair = source.slice(Math.max(0, start - 2), start);
    const char =
      pair.length === 2 && pair.codePointAt(0)! > 0xffff
        ? pair
        : source[start - 1];
    if (!isWordChar(char.codePointAt(0)!)) break;
    start -= char.length;
  }
  let end = offset;
  while (end < source.length) {
    const char = String.fromCodePoint(source.codePointAt(end)!);
    if (!isWordChar(char.codePointAt(0)!)) break;
    end += char.length;
  }
  return [start, end];
}

/** The source with the hole: `[start, end]` (the whole word under the
 * offset, so that the rest of a word does not glue to the placeholder)
 * replaced by a placeholder name that does not occur in the source, and its
 * raw parse, or `null` when the parse throws. */
export function parseWithHole(
  ce: ComputeEngine,
  source: string,
  start: number,
  end: number,
  options:
    | {
        typeNames?: readonly string[];
        protocolNames?: readonly string[];
        sumVariants?: Readonly<Record<string, string>>;
        parseLatex?: (latex: string) => MathJsonExpression;
      }
    | undefined
): { text: string; placeholder: string; ast: MathJsonExpression | null } {
  let placeholder = 'completionHole';
  for (let i = 1; source.includes(placeholder); i += 1)
    placeholder = `completionHole${i}`;
  const text = source.slice(0, start) + placeholder + source.slice(end);
  let ast: MathJsonExpression | null = null;
  try {
    [ast] = parseEpsil(text, undefined, {
      typeNames: [...ce._typeResolver.names, ...(options?.typeNames ?? [])],
      protocolNames: options?.protocolNames,
      sumVariants: options?.sumVariants,
      parseLatex: options?.parseLatex,
    });
  } catch {
    // A `#error` pragma throws: no tree.
  }
  return { text, placeholder, ast };
}

/** The types of the source and of the `typeNames` option. A variant of a
 * sum type of the source is a type too (`const q: square`). */
function sourceTypeNames(
  typeNames: readonly string[] | undefined,
  sourceTypes: ReadonlyMap<string, SourceType>
): Set<string> {
  return new Set([
    ...(typeNames ?? []),
    ...sourceTypes.keys(),
    ...[...sourceTypes.values()].flatMap((declared) =>
      declared.kind === 'sum'
        ? declared.variants
            .filter((v) => v.payload !== undefined)
            .map((v) => v.name)
        : []
    ),
  ]);
}

/**
 * The context of the type rules of the completions at `start` of the parse
 * with the hole (`parseWithHole`), with no path to a hole: the names visible
 * at `start`, the declarations and the types of the source. For signature
 * help, which reads the slot of the piped value (`implicitTopicSlots`) and
 * the members of a receiver (`memberCallee`) with these rules.
 */
export function contextAt(
  ce: ComputeEngine,
  ast: MathJsonExpression | null,
  text: string,
  placeholder: string,
  start: number,
  options:
    | {
        typeNames?: readonly string[];
        sumVariants?: Readonly<Record<string, string>>;
        resolveImport?: ImportResolver;
      }
    | undefined
): Context {
  const sourceTypes = collectSourceTypes(ast, options?.sumVariants);
  return {
    ce,
    nodes: [],
    indices: [],
    ast,
    visible: visibleBindings(
      documentBindings(ast, text, {
        visibleAt: start,
        defined: definedOutsideProgram(ce),
        exportedNames: exportedNames(options?.resolveImport),
      }),
      placeholder,
      start
    ),
    declarations: collectDeclarations(ast, options?.resolveImport),
    sourceTypes,
    text,
    typeNames: sourceTypeNames(options?.typeNames, sourceTypes),
  };
}

/**
 * The innermost binding of each name visible at `start`. When the walk that
 * made `groups` read a name at `start` (`documentBindings()` with the
 * option `visibleAt`), these are the bindings that it resolves there: a
 * function body also sees a `let` or `const` of an enclosing scope written
 * later (`let h = () => mean` above `let mean = …`). Otherwise the bindings
 * come from the spans of their scopes.
 */
export function visibleBindings(
  groups: readonly BindingGroup[],
  placeholder: string,
  start: number
): Map<string, BindingGroup> {
  const resolved = bindingsVisibleAt(groups);
  if (resolved !== undefined) {
    const visible = new Map(resolved);
    visible.delete(placeholder);
    return visible;
  }
  const visible = new Map<string, BindingGroup>();
  for (const group of groups) {
    if (group.kind === 'free' || group.name === placeholder) continue;
    if (!isNameVisibleAt([group], group.name, start)) continue;
    const known = visible.get(group.name);
    if (known === undefined || group.scope[0] >= known.scope[0])
      visible.set(group.name, group);
  }
  return visible;
}

/**
 * Keep the items that match `prefix`, sort them and drop the sort tier.
 * The prefix matches come first, then the hump matches (`matchClass`). A
 * hump match gets its `matchRanges`.
 */
function finish(
  items: Candidate[],
  prefix: string,
  descriptions = false
): EpsilCompletionItem[] {
  const seen = new Set<string>();
  return items
    .map((item) => ({ item, match: matchClass(item, prefix, descriptions) }))
    .filter(({ match }) => match.order >= 0)
    .sort(
      ({ item: a, match: ma }, { item: b, match: mb }) =>
        ma.order - mb.order ||
        a.rank - b.rank ||
        Number(a.fit === 'never') - Number(b.fit === 'never') ||
        a.tier - b.tier ||
        (b.uses ?? 0) - (a.uses ?? 0) ||
        (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)
    )
    .map(({ item, match }) =>
      match.positions !== undefined
        ? { ...item, matchRanges: rangesOf(match.positions) }
        : match.term !== undefined
          ? { ...item, matchedTerm: match.term }
          : item
    )
    .filter((item) => {
      // A text offered twice (a keyword that is also a likely value, such
      // as `true`) keeps its first, best-ranked item.
      const text = item.insertText ?? item.label;
      if (seen.has(text)) return false;
      seen.add(text);
      return true;
    })
    .map(({ tier: _tier, terms: _terms, uses: _uses, ...item }) => item);
}

/**
 * How the label of `item` matches the word `prefix`, ignoring case: `order`
 * is 0 when it starts with the word, 1 when the word matches its humps, 2
 * when a keyword starts with it, 3 when a word of its
 * description does and `descriptions` is set (`searchesDescriptions()`;
 * `term` is that keyword or word), -1 when it does not match. A word whose
 * characters are only somewhere in the label, in order, does not match:
 * `fte` does not match `filter`, whose `t` and `e` start no hump. A word of
 * one character, a fix-it, a keyword, a likely value and a LaTeX command
 * match by prefix only. `positions` are the offsets in the label of the
 * characters of the word, for a hump match.
 */
function matchClass(
  item: Candidate,
  prefix: string,
  descriptions: boolean
): { order: number; positions?: number[]; term?: string } {
  const label = item.label;
  const word = prefix.toLowerCase();
  if (label.toLowerCase().startsWith(word)) return { order: 0 };
  // The matchers compare UTF-16 code units: a word with a character outside
  // the BMP (a surrogate pair) could match half of one character and half of
  // another, so such a word matches by prefix only.
  if (
    prefix.length < 2 ||
    /[\uD800-\uDFFF]/.test(prefix) ||
    item.kind === 'fixit' ||
    item.kind === 'keyword' ||
    item.kind === 'value' ||
    item.kind === 'latex-command'
  )
    return { order: -1 };
  const humps = matchesHumps(label, prefix);
  if (humps !== undefined) return { order: 1, positions: humps };
  if (item.terms === undefined || word.length < MIN_TERM_PREFIX)
    return { order: -1 };
  const keyword = item.terms.keywords.find((t) => t.startsWith(word));
  if (keyword !== undefined) return { order: 2, term: keyword };
  const described = descriptions
    ? item.terms.description.find((t) => t.startsWith(word))
    : undefined;
  if (described !== undefined) return { order: 3, term: described };
  return { order: -1 };
}

/** The increasing `positions` as ranges, end excluded, adjacent ones merged. */
function rangesOf(positions: readonly number[]): [number, number][] {
  const ranges: [number, number][] = [];
  for (const p of positions) {
    const last = ranges[ranges.length - 1];
    if (last !== undefined && last[1] === p) last[1] = p + 1;
    else ranges.push([p, p + 1]);
  }
  return ranges;
}

/** Whether the character `a` is `b`, ignoring case. */
function sameLetter(a: string, b: string): boolean {
  return a === b || a.toLowerCase() === b.toLowerCase();
}

/**
 * Whether a hump of `label` starts at `i`: its first character, an
 * uppercase letter after a character that is not one (`identityMatrix`),
 * the last uppercase letter of a run before a lowercase letter
 * (`HTMLParser`), the first digit of a run (`log10`), and a character after
 * an `_` (`max_value`).
 */
function isHumpStart(label: string, i: number): boolean {
  if (i === 0) return true;
  const c = label[i];
  const before = label[i - 1];
  if (c === '_') return false;
  if (before === '_') return true;
  if (isDigit(c)) return !isDigit(before);
  if (!isUpper(c)) return false;
  if (!isUpper(before)) return true;
  const after = label[i + 1];
  return after !== undefined && isLower(after);
}

function isDigit(c: string): boolean {
  return c >= '0' && c <= '9';
}

function isUpper(c: string): boolean {
  return c !== c.toLowerCase() && c === c.toUpperCase();
}

function isLower(c: string): boolean {
  return c !== c.toUpperCase() && c === c.toLowerCase();
}

/**
 * Where `word` matches the humps of `label`, ignoring case: its first
 * character is the first character of the label, and each next character
 * continues the current hump or starts a later one (`idM` and `iM` match
 * `identityMatrix`, `invH` matches `inverseHaversine`). The result is the
 * offset of each character of the word in the label, `undefined` when it
 * does not match. Of the ways to match, the one with the fewest runs of
 * adjacent characters is chosen (each run starts a hump): `imat` on
 * `identityMatrixAt` gives `i`, `Mat`, not `i`, `M`, `A`, `t`. On a tie, a
 * character continues the run of the one before rather than starting a
 * hump, and the earliest places are taken. The cost is the length of the
 * label times the length of the word.
 */
function matchesHumps(label: string, word: string): number[] | undefined {
  const n = label.length;
  if (n === 0 || !sameLetter(label[0], word[0])) return undefined;
  // `runs[k][p]`: the fewest runs that match the first `k + 1` characters
  // of the word with the last one at `p`; `from[k][p]`: the offset of the
  // character before it in that match.
  const runs: Int32Array[] = [new Int32Array(n).fill(-1)];
  const from: Int32Array[] = [new Int32Array(n)];
  runs[0][0] = 1;
  for (let k = 1; k < word.length; k++) {
    const c = word[k];
    const before = runs[k - 1];
    const here = new Int32Array(n).fill(-1);
    const at = new Int32Array(n);
    let found = false;
    // The best match of the previous characters that ends before `p`.
    let best = -1;
    let bestAt = -1;
    for (let p = 1; p < n; p++) {
      const q = p - 1;
      if (before[q] >= 0 && (best < 0 || before[q] < best)) {
        best = before[q];
        bestAt = q;
      }
      if (!sameLetter(label[p], c)) continue;
      // Continue the current hump.
      if (before[q] >= 0) {
        here[p] = before[q];
        at[p] = q;
      }
      // Start a later hump.
      if (
        best >= 0 &&
        isHumpStart(label, p) &&
        (here[p] < 0 || best + 1 < here[p])
      ) {
        here[p] = best + 1;
        at[p] = bestAt;
      }
      if (here[p] >= 0) found = true;
    }
    if (!found) return undefined;
    runs.push(here);
    from.push(at);
  }
  const last = runs[word.length - 1];
  let end = -1;
  for (let p = 0; p < n; p++)
    if (last[p] >= 0 && (end < 0 || last[p] < last[end])) end = p;
  const positions: number[] = new Array(word.length);
  for (let k = word.length - 1; k >= 0; k--) {
    positions[k] = end;
    end = from[k][end];
  }
  return positions;
}

/** Whether `start` is inside a string, a LaTeX island or a comment. */
export function insideLiteralOrComment(
  source: string,
  tokens: readonly Token[],
  start: number
): boolean {
  for (const token of tokens) {
    // An unclosed string or island runs to the end of its line or of the
    // source, an unclosed block comment (an `ERROR` token) to the end of the
    // source: the offset just past it is still inside.
    const unclosed = token.diagnostics?.some((d) => {
      const code = typeof d === 'string' ? d : d[0];
      return (
        code === 'string-literal-closing-delimiter-expected' ||
        code === 'string-literal-opening-delimiter-expected' ||
        code === 'end-of-comment-expected'
      );
    });
    if (unclosed && token.start < start && start <= token.end) return true;
    if (token.type !== 'STRING' && token.type !== 'LATEX_ISLAND') continue;
    if (token.start < start && start < token.end) return true;
  }
  // Between tokens the source is whitespace and comments. Lex the trivia
  // before `start` followed by a name: the name is a token unless the trivia
  // ends inside a comment (nested block comments and `//` inside a closed
  // block comment follow the lexer's rules).
  let gapStart = 0;
  for (const token of tokens)
    if (token.type !== 'EOF' && token.end <= start) gapStart = token.end;
  const gap = source.slice(gapStart, start);
  return !tokenize(gap + 'x').some(
    (t) => t.type === 'SYMBOL' && t.start === gap.length
  );
}

/**
 * Whether the tokens before the word being typed end at a type position:
 * `let name:` or `const name:`, `name:` among the parameters of a
 * `function` header, `->` after the parameter list of a `function` header,
 * or `type name =`, or inside the annotation that follows one of these:
 * after `<`, after `,` between type arguments, or after `|`
 * (`let xs: list<▮`, `let x: integer | ▮`). The tokens decide, because the
 * parser drops a statement whose annotation does not parse.
 */
function isTypePosition(
  source: string,
  before: readonly Token[],
  start: number
): boolean {
  // Inside an annotation: scan back over the tokens of a type, then check
  // that they follow an annotation start and alternate operand, operator.
  const last = before[before.length - 1];
  if (
    (last?.type === 'OPERATOR' && (last.text === '<' || last.text === '|')) ||
    last?.type === 'COMMA'
  ) {
    const isOperand = (t: Token) =>
      (t.type === 'SYMBOL' && t.text !== 'is' && t.text !== 'not') ||
      t.type === 'NUMBER';
    const isOperator = (t: Token) =>
      t.type === 'COMMA' ||
      (t.type === 'OPERATOR' &&
        ['<', '>', '>>', '|', '^', '..'].includes(t.text));
    let i = before.length - 1;
    while (i >= 0 && (isOperand(before[i]) || isOperator(before[i]))) i -= 1;
    if (i < 0 || !isAnnotationStart(before.slice(0, i + 1), source))
      return false;
    // The body of a type declaration can start with `|`.
    if (before[i].text === '=' && before[i + 1].text === '|') i += 1;
    let depth = 0;
    let operand = true;
    for (const t of before.slice(i + 1)) {
      // A closing `>` or `>>` follows an operand and is followed by an
      // operator, as an operand is.
      if (t.text === '>' || t.text === '>>') {
        if (operand) return false;
        depth -= t.text.length;
      } else {
        if (isOperand(t) !== operand) return false;
        operand = !operand;
        if (t.text === '<') depth += 1;
      }
      if (depth < 0 || (t.type === 'COMMA' && depth === 0)) return false;
    }
    return true;
  }
  // A type test ends at the end of its line (`x is` and a new statement).
  if (
    last?.type === 'SYMBOL' &&
    (last.text === 'is' || last.text === 'not') &&
    /[\n\r]/.test(source.slice(last.end, start))
  )
    return false;
  return isAnnotationStart(before, source);
}

/** Whether the tokens end at the start of an annotation (see
 * `isTypePosition`). The `is` of a type test follows its operand on the same
 * line of `source`: an `is` at the start of a line is a name. */
function isAnnotationStart(before: readonly Token[], source: string): boolean {
  const last = before[before.length - 1];
  const word = (i: number): string | undefined =>
    before[i]?.type === 'SYMBOL' ? before[i].text : undefined;
  const n = before.length;
  if (word(n - 1) === 'not' && word(n - 2) === 'is')
    return (
      !last.precededByLinebreak &&
      isAnnotationStart(before.slice(0, -1), source)
    );
  // The type test `x is T`; after `type T is` come protocols.
  if (last?.type === 'SYMBOL' && last.text === 'is')
    return (
      endsOperand(before, n - 2) &&
      word(n - 3) !== 'type' &&
      // `let is`: `is` is the declared name.
      !['let', 'const', 'function', 'for'].includes(word(n - 2) ?? '') &&
      !/[\n\r]/.test(source.slice(before[n - 2].end, last.start))
    );
  if (last?.type !== 'OPERATOR') return false;
  if (last.text === ':') {
    if (word(n - 2) === undefined) return false;
    const head = word(n - 3);
    if (head === 'let' || head === 'const') return true;
    const separator = before[n - 3]?.type;
    if (separator !== 'OPEN_PAREN' && separator !== 'COMMA') return false;
    return isFunctionHeader(before, openingParen(before, n - 3));
  }
  if (last.text === '->') {
    if (before[n - 2]?.type !== 'CLOSE_PAREN') return false;
    return isFunctionHeader(before, openingParen(before, n - 3));
  }
  if (last.text === '=') {
    if (word(n - 2) === undefined) return false;
    return (
      word(n - 3) === 'type' ||
      (word(n - 3) === 'alias' && word(n - 4) === 'type')
    );
  }
  return false;
}

/** The index of the unmatched `(` at or before `i`, or -1. */
function openingParen(before: readonly Token[], i: number): number {
  let depth = 0;
  for (let j = i; j >= 0; j -= 1) {
    const type = before[j].type;
    if (
      type === 'CLOSE_PAREN' ||
      type === 'CLOSE_BRACKET' ||
      type === 'CLOSE_BRACE'
    )
      depth += 1;
    else if (
      type === 'OPEN_PAREN' ||
      type === 'OPEN_BRACKET' ||
      type === 'OPEN_BRACE'
    ) {
      if (depth === 0) return type === 'OPEN_PAREN' ? j : -1;
      depth -= 1;
    }
  }
  return -1;
}

/** The callee of the call whose argument starts after the last token of
 * `before`, a `(` or a `,`: the name written before the `(` of the call
 * with no whitespace (verbatim or not). `undefined` for any other bracket,
 * the parameters of a `function` header, a member call and a name qualified
 * by `::`. */
function argumentCallee(before: readonly Token[]): string | undefined {
  const last = before.length - 1;
  const type = before[last]?.type;
  if (type !== 'OPEN_PAREN' && type !== 'COMMA') return undefined;
  const paren = openingParen(before, last);
  const token = before[paren - 1];
  if (
    paren < 1 ||
    before[paren].precededByWhitespace ||
    isFunctionHeader(before, paren)
  )
    return undefined;
  const previous = before[paren - 2];
  if (
    previous?.type === 'OPERATOR' &&
    (previous.text === '.' || previous.text === '::')
  )
    return undefined;
  if (token.type === 'VERBATIM_SYMBOL') return token.value;
  return token.type === 'SYMBOL' ? token.text : undefined;
}

/** Whether the word `[start, end]` ends its line and is in the condition of
 * an `if` or a `while`, or the collection of a `for … in`, whose block is not
 * written yet (`if b && ▮`, `} else if ▮`, `for i in ▮`). */
function beforeMissingBlock(
  source: string,
  start: number,
  end: number
): boolean {
  const lineStart =
    Math.max(
      source.lastIndexOf('\n', start - 1),
      source.lastIndexOf('\r', start - 1)
    ) + 1;
  const lineEnd = source.slice(end).search(/[\n\r]/);
  const after =
    lineEnd < 0 ? source.slice(end) : source.slice(end, end + lineEnd);
  if (after.trim() !== '') return false;
  const line = source.slice(lineStart, start);
  // The statement starts after the last `;` or unclosed `{` of the line.
  let from = 0;
  const open: number[] = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '{') open.push(i + 1);
    else if (line[i] === '}') open.pop();
    else if (line[i] === ';') from = i + 1;
  }
  const statement = line.slice(Math.max(from, open[open.length - 1] ?? 0));
  return /(?:^\s*|\}\s*else\s+)(?:if|while|(?:parallel\s+)?for\s+[^{}]*?\s+in)\s+[^{}]*$/.test(
    statement
  );
}

/** The specifier of the namespace `g` when the tokens `before` end with
 * `g::`, written with no whitespace, and `g` is the local name of a
 * whole-source import `import "<specifier>" as g` in `tokens`. */
function namespaceBefore(
  tokens: readonly Token[],
  before: readonly Token[]
): string | undefined {
  const separator = before[before.length - 1];
  const name = before[before.length - 2];
  if (
    separator?.type !== 'OPERATOR' ||
    separator.text !== '::' ||
    separator.precededByWhitespace ||
    name?.type !== 'SYMBOL'
  )
    return undefined;
  for (let i = 0; i + 3 < tokens.length; i += 1) {
    const [kw, specifier, as, local] = tokens.slice(i, i + 4);
    if (
      kw.type === 'SYMBOL' &&
      kw.text === 'import' &&
      specifier.type === 'STRING' &&
      as.type === 'SYMBOL' &&
      as.text === 'as' &&
      local.type === 'SYMBOL' &&
      local.text === name.text
    )
      return (specifier.parts ?? [])
        .filter((p) => typeof p === 'string')
        .join('');
  }
  return undefined;
}

/** For a position the parser dropped: whether it starts a statement. */
function isStatementStart(
  source: string,
  before: readonly Token[],
  start: number
): boolean {
  const last = before[before.length - 1];
  if (last === undefined) return true;
  if (
    last.type === 'SEMICOLON' ||
    last.type === 'OPEN_BRACE' ||
    last.type === 'CLOSE_BRACE'
  )
    return true;
  if (
    last.type === 'OPERATOR' ||
    last.type === 'OPEN_PAREN' ||
    last.type === 'OPEN_BRACKET' ||
    last.type === 'COMMA'
  )
    return false;
  return source.slice(last.end, start).includes('\n');
}

/**
 * What the grammar admits at a word position, as the tokens before it tell.
 * The parse with a hole does not settle it there: the parser drops the
 * statement, or recovers with the hole as a statement of its own.
 *
 * - `words`: only these keywords, possibly none: a name being declared
 *   (`let ▮`, `function f(▮`), the place after a declared name or a type
 *   (`let a ▮`, `let a: integer ▮`), after a block (`while x { } ▮`), or
 *   after a complete expression on its line (`f(1) ▮`, where `in`, `is` and
 *   a postfix `if` are valid);
 * - `protocol`: a protocol name (`type T is ▮`, `protocol P extends ▮`);
 * - `pattern`: a case pattern of a `match`;
 * - `member`: a member name after `.`;
 * - `statement-or-else`: a statement start that may also continue an `if`;
 * - `default`: the hole decides.
 */
type Slot =
  | { kind: 'words'; keywords: string[] }
  | { kind: 'protocol' }
  | { kind: 'pattern' }
  | { kind: 'member' }
  | { kind: 'statement-or-else' }
  | { kind: 'default' };

/** Words that cannot end an expression: the keywords the grammar consumes,
 * and the contextual heads when they head a statement (checked apart). */
const NON_OPERAND_WORDS: ReadonlySet<string> = new Set([
  'and',
  'not',
  'or',
  'break',
  'const',
  'continue',
  'do',
  'else',
  'for',
  'function',
  'if',
  'in',
  'is',
  'match',
  'protocol',
  'while',
]);

function slotAt(source: string, before: readonly Token[], start: number): Slot {
  const n = before.length;
  if (n === 0) return { kind: 'default' };
  const last = before[n - 1];
  const none: Slot = { kind: 'words', keywords: [] };
  const word = (i: number): string | undefined =>
    before[i]?.type === 'SYMBOL' ? before[i].text : undefined;
  const isName = (i: number): boolean =>
    (before[i]?.type === 'SYMBOL' && !NON_OPERAND_WORDS.has(before[i].text)) ||
    before[i]?.type === 'VERBATIM_SYMBOL';
  // An unclosed verbatim name ends with the linebreak that ends it.
  const newlineAfter = (i: number, end: number) =>
    /[\n\r\u2028\u2029]/.test(
      source.slice(Math.max(before[i].start, before[i].end - 1), end)
    );
  const sameLine = !newlineAfter(n - 1, start);
  // Whether the token `i` heads a statement: `let` and `type` are also
  // ordinary names.
  const isHead = (i: number) =>
    isStatementStart(source, before.slice(0, i), before[i].start);
  const continuesLine = (t: Token) =>
    t.type === 'OPERATOR' ||
    t.type === 'COMMA' ||
    t.type === 'OPEN_PAREN' ||
    t.type === 'OPEN_BRACKET' ||
    t.type === 'OPEN_BRACE';

  if (sameLine && word(n - 1) === 'not' && endsOperand(before, n - 2))
    return { kind: 'words', keywords: ['in'] };

  // The block of a `match`, when the innermost unclosed bracket is one.
  const open = innermostOpen(before, n - 1);
  if (open >= 0 && before[open].type === 'OPEN_BRACE') {
    const head = headOfBlock(source, before, open);
    if (head === 'match') {
      // The start of the current case: after the `{`, a `;`, or a linebreak
      // at the depth of the block.
      // Past the pattern: after its `=>`, or in its guard (`n if n > 0`).
      let arrow = false;
      let guard = false;
      let depth = 0;
      for (let i = n - 1; i > open; i -= 1) {
        const t = before[i];
        if (/^CLOSE_/.test(t.type)) depth += 1;
        else if (/^OPEN_/.test(t.type)) depth -= 1;
        if (depth !== 0) continue;
        if (t.type === 'SEMICOLON') break;
        if (t.type === 'OPERATOR' && t.text === '=>') arrow = true;
        if (t.type === 'SYMBOL' && t.text === 'if') guard = true;
        if (newlineAfter(i - 1, t.start) && !continuesLine(before[i - 1]))
          break;
      }
      const caseStart =
        last === before[open] ||
        last.type === 'SEMICOLON' ||
        (!sameLine && !continuesLine(last));
      if (caseStart) return { kind: 'pattern' };
      if (!arrow && endsOperand(before, n - 1) && sameLine)
        return {
          kind: 'words',
          // In the guard, the `if` of the case is not a postfix `if`.
          keywords: guard ? ['and', 'if', 'in', 'is', 'not', 'or'] : ['if'],
        };
    }
    if (head === 'protocol') {
      // A member of a protocol: a function or a property requirement.
      if (last === before[open] || last.type === 'SEMICOLON' || !sameLine)
        return {
          kind: 'words',
          keywords: ['function', 'readonly', 'readwrite'],
        };
    }
  }

  // A list of protocols, after `type T is` or `protocol P extends`: a name
  // after the keyword or after `,` and `&`, and none after a name (`,`, `&`
  // or `{` follows).
  {
    const separator = (k: number) =>
      before[k].type === 'COMMA' ||
      (before[k].type === 'OPERATOR' && before[k].text === '&');
    let i = n - 1;
    while (i >= 0 && ((isName(i) && word(i) !== 'extends') || separator(i)))
      i -= 1;
    const inList =
      (word(i) === 'extends' && isName(i - 1) && word(i - 2) === 'protocol') ||
      (word(i) === 'is' &&
        isName(i - 1) &&
        word(i - 2) === 'type' &&
        isHead(i - 2));
    if (inList && sameLine)
      return i === n - 1 || separator(n - 1) ? { kind: 'protocol' } : none;
  }

  if (last.type === 'OPERATOR' && last.text === '.') return { kind: 'member' };

  if (last.type === 'SYMBOL') {
    switch (last.text) {
      case 'function':
      case 'const':
      case 'protocol':
      case 'for':
      case 'do':
        return none;
      case 'break':
      case 'continue':
        if (sameLine) return none;
        break;
      case 'else':
        // After a block, `if` or `{` follows; the `else` of a postfix
        // conditional (`a if c else ▮`) takes an expression.
        if (
          before[n - 2]?.type === 'CLOSE_BRACE' &&
          !isCollectionBrace(before, matchingOpen(before, n - 2)) &&
          ['if', 'else'].includes(
            headOfBlock(source, before, matchingOpen(before, n - 2)) ?? ''
          )
        )
          return { kind: 'words', keywords: ['if'] };
        break;
      case 'let':
        if (isHead(n - 1)) return none;
        break;
      case 'type':
        if (isHead(n - 1)) return { kind: 'words', keywords: ['alias'] };
        break;
      case 'parallel':
        if (isHead(n - 1)) return { kind: 'words', keywords: ['for'] };
        break;
      case 'alias':
        if (word(n - 2) === 'type' && isHead(n - 2)) return none;
        break;
      case 'readonly':
      case 'readwrite':
        if (open >= 0 && headOfBlock(source, before, open) === 'protocol')
          return none;
        break;
    }
  }

  // After the name of a declaration, on its line. `is` is a contextual word
  // and can be the name (`let is`).
  if (sameLine && (isName(n - 1) || word(n - 1) === 'is')) {
    const head = word(n - 2);
    if ((head === 'let' && isHead(n - 2)) || head === 'const') return none;
    if (head === 'function') return none;
    if (head === 'for') return { kind: 'words', keywords: ['in'] };
    if (head === 'protocol') return { kind: 'words', keywords: ['extends'] };
    if (head === 'type' && isHead(n - 2))
      return { kind: 'words', keywords: ['is'] };
    if (head === 'alias' && word(n - 3) === 'type') return none;
    // The name of a property requirement: `:` follows.
    if (
      (head === 'readonly' || head === 'readwrite') &&
      open >= 0 &&
      headOfBlock(source, before, open) === 'protocol'
    )
      return none;
  }

  // A parenthesized list of names: the parameters of a function header, the
  // names of a destructuring `let` or `for`. A parameter of a multi-clause
  // function can also be a literal (`function g(true) { 1 }`).
  const paren = openingParen(before, n - 1);
  if (
    paren >= 0 &&
    (isFunctionHeader(before, paren) ||
      ['let', 'const', 'for'].includes(word(paren - 1) ?? '')) &&
    (last.type === 'OPEN_PAREN' || last.type === 'COMMA' || isName(n - 1))
  )
    // A literal parameter makes the signature overloaded, which admits no
    // default value: after `x: integer = 1,` no literal is offered.
    return isFunctionHeader(before, paren) &&
      !isName(n - 1) &&
      !before
        .slice(paren + 1)
        .some((t) => t.type === 'OPERATOR' && t.text === '=')
      ? { kind: 'words', keywords: ['false', 'true'] }
      : none;

  // After the parameters of a function header, and after each word of its
  // specifier (`function roll(n) random -> integer`), a specifier word.
  {
    let i = n - 1;
    while (
      i >= 0 &&
      before[i].type === 'SYMBOL' &&
      SPECIFIER_WORDS.has(before[i].text)
    )
      i -= 1;
    if (sameLine && before[i]?.type === 'CLOSE_PAREN') {
      const p = matchingOpen(before, i);
      if (p >= 0 && isFunctionHeader(before, p))
        return { kind: 'words', keywords: [...SPECIFIER_WORDS].sort() };
    }
  }

  if (sameLine && last.type === 'CLOSE_PAREN') {
    const p = matchingOpen(before, n - 1);
    if (word(p - 1) === 'for') return { kind: 'words', keywords: ['in'] };
    if (word(p - 1) === 'let' || word(p - 1) === 'const') return none;
  }

  // After a type annotation: `=`, `{` or an operator of types follows.
  if (
    sameLine &&
    (endsOperand(before, n - 1) || last.text === '>' || last.text === '>>') &&
    inAnnotation(source, before)
  )
    return none;

  // A `{` after an operator, a comma or an opening bracket opens a set or a
  // dictionary, which ends an operand (`let s = {1} ▮`).
  let collection = false;
  if (last.type === 'CLOSE_BRACE') {
    const p = matchingOpen(before, n - 1);
    // A set, a dictionary, and the block of a `do` or `match` expression end
    // an operand (`let a = do { 1 } if c else 0`).
    collection =
      isCollectionBrace(before, p) ||
      ['do', 'match'].includes(headOfBlock(source, before, p) ?? '');
    if (!collection) {
      const isIf = p >= 0 && headOfBlock(source, before, p) === 'if';
      if (sameLine) return { kind: 'words', keywords: isIf ? ['else'] : [] };
      if (isIf) return { kind: 'statement-or-else' };
      return { kind: 'default' };
    }
  }

  // After a complete expression, offer infix words and the postfix conditional.
  if (sameLine && (collection || endsOperand(before, n - 1))) {
    const keywords = ['and', 'if', 'in', 'is', 'not', 'or'];
    if (hasPostfixIf(source, before)) keywords.push('else');
    return { kind: 'words', keywords };
  }

  return { kind: 'default' };
}

/** The offset of the `{` of the dictionary literal whose key is
 * at the end of `before`: after the `{` or after a `,` at its depth. */
function recordKeyBrace(before: readonly Token[]): number | undefined {
  const n = before.length;
  const open = innermostOpen(before, n - 1);
  if (
    open < 0 ||
    before[open].type !== 'OPEN_BRACE' ||
    !isCollectionBrace(before, open)
  )
    return undefined;
  const last = before[n - 1];
  return last === before[open] || last.type === 'COMMA'
    ? before[open].start
    : undefined;
}

/** Whether the brace that opens at the offset `brace` holds a `for` at its
 * own depth: it is a comprehension (`{k -> v for k in ks}`). */
function isComprehensionBrace(
  tokens: readonly Token[],
  brace: number
): boolean {
  const open = tokens.findIndex((t) => t.start === brace);
  if (open < 0) return false;
  let depth = 0;
  for (let i = open; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (/^OPEN_/.test(t.type)) depth += 1;
    else if (/^CLOSE_/.test(t.type)) {
      depth -= 1;
      if (depth === 0) return false;
    } else if (depth === 1 && t.type === 'SYMBOL' && t.text === 'for')
      return true;
  }
  return false;
}

/** The fields of the record literal at `brace` that it does not write yet,
 * `undefined` when its expected type is not a record (`recordFieldsOf`).
 * The literal is the innermost `Dictionary` or `Set` (`{▮`) of the tree
 * that starts at `brace`; a key that is the placeholder is not written. */
function recordLiteralFields(
  context: Context,
  brace: number,
  placeholder: string
): { name: string; type: Type; optional: boolean }[] | undefined {
  const path = dictionaryPath(context.ast, brace);
  if (path === undefined) return undefined;
  const { nodes, indices } = path;
  const expected = expectedTypeAt(
    { ...context, nodes, indices },
    nodes.length - 1
  );
  if (expected === undefined) return undefined;
  const fields = recordFieldsOf(
    context,
    parseSourceType(context.ce, expected, context.typeNames)
  );
  if (fields === undefined) return undefined;
  const literal = nodes[nodes.length - 1];
  const written = new Set<string>();
  if (operator(literal) === 'Dictionary')
    for (const pair of operands(literal)) {
      const key = stringValue(operand(pair, 1));
      if (operator(pair) === 'KeyValuePair' && key !== null) written.add(key);
    }
  written.delete(placeholder);
  return fields.filter((field) => !written.has(field.name));
}

/** A partially written dictionary without a colon can parse as a set. */
function dictionaryPath(
  ast: MathJsonExpression | null,
  brace: number
): HolePath | undefined {
  const nodes: MathJsonExpression[] = [];
  const indices: number[] = [];
  const visit = (node: MathJsonExpression, index: number): boolean => {
    nodes.push(node);
    indices.push(index);
    const ops = operands(node);
    for (let i = 0; i < ops.length; i += 1) if (visit(ops[i], i)) return true;
    if (
      ['Dictionary', 'Set'].includes(operator(node)) &&
      spanOf(node)?.[0] === brace
    )
      return true;
    nodes.pop();
    indices.pop();
    return false;
  };
  return ast !== null && visit(ast, -1) ? { nodes, indices } : undefined;
}

/** A variant of a sum type of the source, with the sum that declares it. */
type SourceVariant = {
  name: string;
  payload: string[] | undefined;
  sum: string;
};

/**
 * The items at the case pattern of a `match` at `start`, `undefined` when
 * the type of its subject is not a sum type of the source (`variantsOf`):
 * each variant that no other case of the `match` covers (`caseCoverage`),
 * inserted as its pattern (`variantPattern`), in the order of the
 * declaration, then the fix-it that adds a case for each of them. None
 * when a case before the offset covers every variant (`_`, `otherwise`, a
 * bare binding); a catch-all after it covers none of them, and leaves out
 * the fix-it. Before a `(`, a variant is inserted as its name.
 *
 * The `match` is read from the source without the word at the offset, so
 * that the cases after the offset are in the tree; when that source does
 * not parse into a `match` around the offset, from the parse with the hole.
 */
function matchVariantItems(
  context: Context,
  source: string,
  start: number,
  end: number,
  options:
    | {
        typeNames?: readonly string[];
        sumVariants?: Readonly<Record<string, string>>;
        parseLatex?: (latex: string) => MathJsonExpression;
      }
    | undefined
): Candidate[] | undefined {
  let tree: MathJsonExpression | null = null;
  try {
    [tree] = parseEpsil(source.slice(0, start) + source.slice(end), undefined, {
      typeNames: options?.typeNames,
      sumVariants: options?.sumVariants,
      parseLatex: options?.parseLatex,
    });
  } catch {
    // A `#error` pragma throws: no tree.
  }
  const node =
    innermostMatchAt(tree, start) ?? innermostMatchAt(context.ast, start);
  if (node === undefined) return undefined;
  const [subject, ...cases] = operands(node);
  const type = receiverTypeOf(context, subject ?? null);
  const variants =
    type === undefined
      ? genericSumVariants(context, subject ?? null)
      : variantsOf(context, type);
  if (variants === undefined) return undefined;

  const covered = new Set<string>();
  let catchAll = false;
  for (const c of cases) {
    const span = spanOf(c);
    // The case at the offset is the one being written.
    if (span !== undefined && span[0] <= start && start <= span[1]) continue;
    const cover = caseCoverage(context, c, variants);
    if (cover === 'all') {
      // A catch-all after the offset is the default below the specific
      // cases being written: it covers no variant of the list.
      if (span === undefined || span[0] < start) return [];
      catchAll = true;
      continue;
    }
    for (const name of cover) covered.add(name);
  }
  const missing = variants.filter((v) => !covered.has(v.name));
  if (missing.length === 0) return [];

  const patterns = missing.map((v) => variantPattern(context, v));
  // Before a `(` (`re▮()`), the name only.
  const called = /^[ \t]*\(/.test(source.slice(end));
  const items: Candidate[] = missing.map((variant, i) => {
    const insert = called ? escapeSymbol(variant.name) : patterns[i];
    return {
      label: variant.name,
      kind: 'function',
      rank: 2,
      tier: i,
      ...(insert === variant.name ? {} : { insertText: insert }),
      detail: variant.sum,
    };
  });
  // With a catch-all, the `match` is exhaustive: no fix-it.
  const edit = catchAll
    ? undefined
    : missingCasesEdit(source, start, end, patterns);
  if (edit !== undefined)
    items.push({
      label: 'add the missing cases',
      kind: 'fixit',
      rank: 0,
      tier: 0,
      edits: [edit],
      detail: patterns.join(', '),
    });
  return items;
}

/** The innermost `Match` of `tree` whose span holds `offset`, past its
 * start. */
function innermostMatchAt(
  tree: MathJsonExpression | null,
  offset: number
): MathJsonExpression | undefined {
  if (tree === null) return undefined;
  const span = spanOf(tree);
  if (span !== undefined && !(span[0] < offset && offset <= span[1]))
    return undefined;
  for (const op of operands(tree)) {
    const inner = innermostMatchAt(op, offset);
    if (inner !== undefined) return inner;
  }
  return operator(tree) === 'Match' && span !== undefined ? tree : undefined;
}

/**
 * The variants that a value of type `type` may be, in the order of their
 * declaration: those of a sum type of the source, through the transparent
 * aliases (`identity` of `layoutOf`); a variant of the source; a union of
 * variants of the source (`red | green`, also the body of a sum type that
 * the engine knows, whose variants come from the `sumVariants` option).
 * `undefined` for any other type, a nominal type whose body is a sum
 * included: its values are matched by its own constructor (`P(c)`).
 */
function variantsOf(context: Context, type: Type): SourceVariant[] | undefined {
  const { identity } = layoutOf(context, type);
  const variantNamed = (name: string): SourceVariant | undefined => {
    for (const [sum, declared] of context.sourceTypes)
      if (declared.kind === 'sum') {
        const variant = declared.variants.find((v) => v.name === name);
        if (variant !== undefined) return { ...variant, sum };
      }
    return undefined;
  };
  if (typeof identity !== 'object') return undefined;
  if (identity.kind === 'reference') {
    const declared = context.sourceTypes.get(identity.name);
    if (declared?.kind === 'sum')
      return declared.variants.map((v) => ({ ...v, sum: identity.name }));
    const variant = variantNamed(identity.name);
    return variant === undefined ? undefined : [variant];
  }
  if (identity.kind === 'union') {
    const variants: SourceVariant[] = [];
    for (const member of identity.types) {
      const variant =
        typeof member === 'object' && member.kind === 'reference'
          ? variantNamed(member.name)
          : undefined;
      if (variant === undefined) return undefined;
      variants.push(variant);
    }
    return variants;
  }
  return undefined;
}

/**
 * The variants among `variants` that the case `c` of a `match` matches
 * unconditionally, `'all'` for a catch-all, as the lint of exhaustiveness
 * reads a case (`match-exhaustiveness.ts`), from the names of the source
 * only: a wildcard or a bare binding (`_`, `x`, `otherwise`); a
 * constructor pattern whose operands are all wildcards (`circle(r)`,
 * `circle(...)`) and whose count fits the payload; a typed binding (`x:
 * circle`, `x: Color`); or-alternatives of those. A case with any other
 * guard covers nothing.
 */
function caseCoverage(
  context: Context,
  c: MathJsonExpression,
  variants: readonly SourceVariant[]
): 'all' | string[] {
  if (operator(c) !== 'MatchCase') return [];
  const ops = operands(c);
  const pattern = ops[0];
  let guard = ops.length === 3 ? ops[1] : null;
  if (pattern === undefined) return [];
  if (guard !== null && symbol(guard) === 'True') guard = null;
  if (guard !== null) {
    // The typed binding `x: T` is the binding with the implicit guard
    // `MatchesType(x, TypeFrom("T"))`.
    const name = symbol(pattern);
    const test = operand(guard, 2);
    const typeText = stringValue(operand(test, 1));
    if (
      name === null ||
      operator(guard) !== 'MatchesType' ||
      symbol(operand(guard, 1)) !== name.replace(/^_+/, '') ||
      operator(test) !== 'TypeFrom' ||
      typeText === null
    )
      return [];
    if (['any', 'unknown', 'expression'].includes(typeText.trim()))
      return 'all';
    const type = parseSourceType(context.ce, typeText, context.typeNames);
    const bound = type === undefined ? undefined : variantsOf(context, type);
    if (bound === undefined) return [];
    const names = new Set(bound.map((v) => v.name));
    return variants.every((v) => names.has(v.name)) ? 'all' : [...names];
  }
  return patternCoverage(context, pattern, variants);
}

/** The variants that `pattern`, with no guard, matches (`caseCoverage`). */
function patternCoverage(
  context: Context,
  pattern: MathJsonExpression,
  variants: readonly SourceVariant[]
): 'all' | string[] {
  const s = symbol(pattern);
  if (s !== null) return s.startsWith('_') && !s.startsWith('__') ? 'all' : [];
  const head = operator(pattern);
  if (head === 'Alternatives') {
    const names: string[] = [];
    for (const arm of operands(pattern)) {
      const cover = patternCoverage(context, arm, variants);
      if (cover === 'all') return 'all';
      names.push(...cover);
    }
    return names;
  }
  const variant = variants.find((v) => v.name === head);
  if (variant === undefined) return [];
  const args = operands(pattern);
  const wildcard = (x: MathJsonExpression) => symbol(x)?.startsWith('_');
  if (!args.every(wildcard)) return [];
  const rest = args.some((x) => symbol(x)?.startsWith('__'));
  const fixed = args.filter((x) => !symbol(x)?.startsWith('__')).length;
  const arity = payloadFields(context, variant.payload)?.length;
  if (arity !== undefined && (rest ? fixed > arity : fixed !== arity))
    return [];
  return [variant.name];
}

/**
 * The variants of the sum type of the source that a name is declared with
 * an application of (`o: opt<integer>`), whose type does not parse here:
 * `undefined` for any other subject.
 */
function genericSumVariants(
  context: Context,
  subject: MathJsonExpression | null
): SourceVariant[] | undefined {
  const name = symbol(subject);
  const group = name === null ? undefined : context.visible.get(name);
  if (group === undefined || group.kind === 'function') return undefined;
  const { type } = declarationDetail(
    context.ce,
    declarationOf(group, context.declarations),
    context.text,
    context.typeNames
  );
  const sum =
    type === undefined ? undefined : /^\s*([^<\s]+)\s*</.exec(type)?.[1];
  const declared = sum === undefined ? undefined : context.sourceTypes.get(sum);
  return declared?.kind === 'sum'
    ? declared.variants.map((v) => ({ ...v, sum: sum! }))
    : undefined;
}

/** The fields of the payload of a variant (`payloadParameters`). A payload
 * that names a type parameter of a generic sum type (`some(v: T)`) is read
 * with each of its words as a type name, for the names of its fields. */
function payloadFields(
  context: Context,
  payload: readonly string[] | undefined
): Parameter[] | undefined {
  const parameters = payloadParameters(context, payload);
  if (parameters !== undefined || payload === undefined) return parameters;
  const words = payload.flatMap(
    (text) => text.match(/[\p{L}_][\p{L}\p{N}_]*/gu) ?? []
  );
  return payloadParameters(
    { ...context, typeNames: new Set([...context.typeNames, ...words]) },
    payload
  );
}

/** The pattern of a case that covers `variant`: its constructor with a
 * binding per field of its payload, named as the field (`circle(r)`), `_`
 * for a field with no name, and `(...)` when the payload is not known (a
 * variant known only from the `sumVariants` option, a payload whose type
 * does not parse, such as one of a type parameter). */
function variantPattern(context: Context, variant: SourceVariant): string {
  const parameters = payloadFields(context, variant.payload);
  const args =
    parameters === undefined
      ? '...'
      : parameters
          .map((p) => (p.name === undefined ? '_' : escapeSymbol(p.name)))
          .join(', ');
  return `${escapeSymbol(variant.name)}(${args})`;
}

/**
 * The edit of the fix-it that adds a case `<pattern> => nothing` for each of
 * `patterns`, over the word at `[start, end]`: one per line at the
 * indentation of the offset when it starts its line; after the `{` of the
 * `match` on its line, one per line, indented by two spaces more than that
 * line, and the rest of the line (`}`) on a line of its own; else (after a
 * `;`), on the line, separated by `; `. `undefined` when the rest of the
 * line after the word is not empty and does not start with `;` or `}`
 * (`▮ => 1`): the cases would take the text of the case being written.
 */
function missingCasesEdit(
  source: string,
  start: number,
  end: number,
  patterns: readonly string[]
): [number, number, string] | undefined {
  const cases = patterns.map((p) => `${p} => nothing`);
  const rest = /^[^\n\r]*/.exec(source.slice(end))![0];
  const next = rest.trimStart();
  if (next !== '' && !next.startsWith(';') && !next.startsWith('}'))
    return undefined;
  const lineStart =
    Math.max(
      source.lastIndexOf('\n', start - 1),
      source.lastIndexOf('\r', start - 1)
    ) + 1;
  const linePrefix = source.slice(lineStart, start);
  if (/^[ \t]*$/.test(linePrefix))
    return [start, end, cases.join(`\n${linePrefix}`)];
  const lineIndent = /^[ \t]*/.exec(linePrefix)![0];
  if (linePrefix.trimEnd().endsWith('{')) {
    // The blanks after the `{` are replaced too.
    const from = start - (linePrefix.length - linePrefix.trimEnd().length);
    const inner = `${lineIndent}  `;
    const text = `\n${inner}${cases.join(`\n${inner}`)}`;
    if (rest.trim() === '') return [from, end, text];
    const blank = /^[ \t]*/.exec(rest)![0].length;
    return [from, end + blank, `${text}\n${lineIndent}`];
  }
  const text = cases.join('; ');
  if (next.startsWith('}'))
    return [start, end, rest === next ? `${text} ` : text];
  return [start, end, text];
}

/** Whether `before[i]` ends an operand: a name that is not a keyword, a
 * number, a string, a literal, or a closing parenthesis or bracket. */
function endsOperand(before: readonly Token[], i: number): boolean {
  const t = before[i];
  if (t === undefined) return false;
  if (t.type === 'SYMBOL') return !NON_OPERAND_WORDS.has(t.text);
  return [
    'VERBATIM_SYMBOL',
    'NUMBER',
    'STRING',
    'LATEX_ISLAND',
    'CLOSE_PAREN',
    'CLOSE_BRACKET',
    'SUPERSCRIPT',
    'SUBSCRIPT',
  ].includes(t.type);
}

/** Whether the `{` at `p` opens a dictionary, not a block: it
 * follows a comma, an opening bracket, an operator other than `=>`, `in`, or
 * the `else` of a postfix conditional. */
function isCollectionBrace(before: readonly Token[], p: number): boolean {
  const previous = before[p - 1];
  if (p <= 0 || previous === undefined) return false;
  return (
    previous.type === 'COMMA' ||
    /^OPEN_/.test(previous.type) ||
    // The `>` of a type argument list ends a type: a block follows
    // (`-> list<integer> {`, `if x is list<integer> {`).
    (previous.type === 'OPERATOR' &&
      !['=>', '>', '>>'].includes(previous.text)) ||
    (previous.type === 'SYMBOL' && previous.text === 'in') ||
    (previous.type === 'SYMBOL' &&
      previous.text === 'else' &&
      before[p - 2]?.type !== 'CLOSE_BRACE')
  );
}

/** The index of the bracket that `before[i]`, a closing bracket, closes. */
function matchingOpen(before: readonly Token[], i: number): number {
  let depth = 0;
  for (let j = i; j >= 0; j -= 1) {
    if (/^CLOSE_/.test(before[j].type)) depth += 1;
    else if (/^OPEN_/.test(before[j].type)) {
      depth -= 1;
      if (depth === 0) return j;
    }
  }
  return -1;
}

/** The index of the innermost bracket still open at `before[i]`, or -1. */
function innermostOpen(before: readonly Token[], i: number): number {
  let depth = 0;
  for (let j = i; j >= 0; j -= 1) {
    if (/^CLOSE_/.test(before[j].type)) depth += 1;
    else if (/^OPEN_/.test(before[j].type)) {
      if (depth === 0) return j;
      depth -= 1;
    }
  }
  return -1;
}

/** The keyword that heads the block opened by the `{` at `brace`: the first
 * of `if`, `else`, `match`, `while`, `for`, `do`, `function`, `protocol`
 * found back from it at its depth, within its statement. */
function headOfBlock(
  source: string,
  before: readonly Token[],
  brace: number
): string | undefined {
  const heads = [
    'if',
    'else',
    'match',
    'while',
    'for',
    'do',
    'function',
    'protocol',
  ];
  let depth = 0;
  for (let j = brace - 1; j >= 0; j -= 1) {
    const t = before[j];
    if (/^CLOSE_/.test(t.type)) depth += 1;
    else if (/^OPEN_/.test(t.type)) {
      if (depth === 0) return undefined;
      depth -= 1;
    }
    if (depth !== 0) continue;
    if (t.type === 'SEMICOLON') return undefined;
    if (t.type === 'SYMBOL' && heads.includes(t.text)) return t.text;
    // A linebreak ends the statement unless the line before continues.
    const previous = before[j - 1];
    if (
      previous !== undefined &&
      source.slice(previous.end, t.start).includes('\n') &&
      !(
        previous.type === 'OPERATOR' ||
        previous.type === 'COMMA' ||
        /^OPEN_/.test(previous.type)
      )
    )
      return undefined;
  }
  return undefined;
}

/** Whether the tokens end inside a type annotation of a declaration on
 * the line: back from the end, at bracket depth 0, a `:` of `let a:` or of a
 * parameter, a `->` of a function header or the `=` of `type T =` comes
 * before an `=`, a `;` or the start of the line. A type test (`x is T`) is
 * an expression, not an annotation. */
function inAnnotation(source: string, before: readonly Token[]): boolean {
  let depth = 0;
  for (let j = before.length - 1; j >= 0; j -= 1) {
    const t = before[j];
    if (/^CLOSE_/.test(t.type)) depth += 1;
    else if (/^OPEN_/.test(t.type)) {
      if (depth === 0) return false;
      depth -= 1;
    }
    if (depth === 0) {
      if (
        t.text !== 'is' &&
        t.text !== 'not' &&
        isAnnotationStart(before.slice(0, j + 1), source)
      )
        return true;
      if (t.type === 'SEMICOLON' || (t.type === 'OPERATOR' && t.text === '='))
        return false;
    }
    // A linebreak ends the annotation unless the line before continues
    // (`let a: integer |` and `real` on the next line).
    const previous = before[j - 1];
    if (
      previous !== undefined &&
      /[\n\r]/.test(source.slice(previous.end, t.start)) &&
      !(
        previous.type === 'OPERATOR' ||
        previous.type === 'COMMA' ||
        /^OPEN_/.test(previous.type)
      )
    )
      return false;
  }
  return false;
}

/** Whether the line before the offset has a postfix `if` (`a if c`) that
 * has no `else` yet, at depth 0. */
function hasPostfixIf(source: string, before: readonly Token[]): boolean {
  let depth = 0;
  let open = 0;
  for (let j = before.length - 1; j > 0; j -= 1) {
    const t = before[j];
    if (/^CLOSE_/.test(t.type)) depth += 1;
    else if (/^OPEN_/.test(t.type)) {
      if (depth === 0) return false;
      depth -= 1;
    }
    // The first token of the line is not a postfix `if`: the `if` of a
    // statement follows the end of the line before.
    const lineStart = /[\n\r]/.test(source.slice(before[j - 1].end, t.start));
    if (depth === 0 && t.type === 'SYMBOL' && !lineStart) {
      if (t.text === 'else') open -= 1;
      if (t.text === 'if' && endsOperand(before, j - 1)) {
        open += 1;
        if (open > 0) return true;
      }
    }
    if (t.type === 'SEMICOLON' || lineStart) return false;
  }
  return false;
}

/** The path from the root to the placeholder: `nodes[k]` is operand
 * `indices[k]` (zero-based, the head not counted) of `nodes[k - 1]`. */
export type HolePath = { nodes: MathJsonExpression[]; indices: number[] };

export function findHole(
  ast: MathJsonExpression | null,
  placeholder: string,
  start: number
): HolePath | undefined {
  if (ast === null) return undefined;
  const nodes: MathJsonExpression[] = [];
  const indices: number[] = [];
  const visit = (node: MathJsonExpression, index: number): boolean => {
    nodes.push(node);
    indices.push(index);
    if (symbol(node) === placeholder && spanOf(node)?.[0] === start)
      return true;
    const ops = operands(node);
    for (let i = 0; i < ops.length; i += 1) if (visit(ops[i], i)) return true;
    nodes.pop();
    indices.pop();
    return false;
  };
  return visit(ast, -1) ? { nodes, indices } : undefined;
}

/** The path from the root to the `Field` or the `MemberCall` whose member
 * name is the placeholder (`a.▮` parses as `Field(a, "▮")`), as `findHole`
 * gives it. */
function findMemberHole(
  ast: MathJsonExpression | null,
  placeholder: string
): HolePath | undefined {
  if (ast === null) return undefined;
  const nodes: MathJsonExpression[] = [];
  const indices: number[] = [];
  const visit = (node: MathJsonExpression, index: number): boolean => {
    nodes.push(node);
    indices.push(index);
    if (
      (operator(node) === 'Field' || operator(node) === 'MemberCall') &&
      stringValue(operand(node, 2)) === placeholder
    )
      return true;
    const ops = operands(node);
    for (let i = 0; i < ops.length; i += 1) if (visit(ops[i], i)) return true;
    nodes.pop();
    indices.pop();
    return false;
  };
  return visit(ast, -1) ? { nodes, indices } : undefined;
}

export function spanOf(
  node: MathJsonExpression | null
): [number, number] | undefined {
  return typeof node === 'object' && node !== null && !Array.isArray(node)
    ? (node as { sourceOffsets?: [number, number] }).sourceOffsets
    : undefined;
}

export type Context = {
  ce: ComputeEngine;
  nodes: MathJsonExpression[];
  indices: number[];
  ast: MathJsonExpression | null;
  visible: ReadonlyMap<string, BindingGroup>;
  declarations: Declarations;
  sourceTypes: ReadonlyMap<string, SourceType>;
  /** The source with the hole, that the tree was parsed from. */
  text: string;
  /** The types of the source and of the `typeNames` option. */
  typeNames: ReadonlySet<string>;
};

/**
 * The type expected for `nodes[k]`, from its parent:
 * - the value of a `let` with a type: that type;
 * - an element of a list whose expected type is `list<T>`: `T`;
 * - the value of a field of a record literal whose expected type is a
 *   record type (`recordFieldsOf`): the type of the field;
 * - the value of an assignment to a declared variable: its type;
 * - an argument of a call of a function of the source: the type of its
 *   parameter, when it has one;
 * - an argument of a call of a library function: the parameter type of its
 *   signature;
 * - the value of a named argument (`f(n: ▮)`): the type of the parameter of
 *   that name (`namedParameterAt`);
 * - the condition of `if`: `boolean`;
 * - the collection of `for x in ▮`: `collection`;
 * - an operand of `+`: `number | quantity` when every other operand is a
 *   number or a tensor of numbers;
 * - an operand of `-`, `*`, `/`, `^` and of a unary minus: the parameter
 *   type of the signature, or a quantity;
 * - the right side of `|>`: a function of one argument of the type of the
 *   left side (`x |> f` is `f(x)`), `function` when the left side has no
 *   static type.
 */
function expectedTypeAt(context: Context, k: number): string | undefined {
  if (k < 1) return undefined;
  const { ce, nodes } = context;
  const parent = nodes[k - 1];
  const index = context.indices[k];
  const head = operator(parent);

  if (head === '_IndexSpan') return 'integer';
  if (head === 'At' && index > 0) {
    const source =
      index === 1 ? staticTypeOf(context, operand(parent, 1)) : undefined;
    const element = source && collectionElementType(source);
    const param = element ? typeToString(element) : 'unknown';
    return `number | string | character | boolean | indexed_collection | set | expression<By> | ((${param}) any -> boolean)`;
  }

  if (head === 'Pipe') {
    if (index !== 1) return undefined;
    const left = staticTypeOf(context, operand(parent, 1));
    if (left === undefined) return 'function';
    return typeToString({
      kind: 'signature',
      args: [{ type: left }],
      result: 'any',
    });
  }

  if (head === 'KeyValuePair') {
    // The value of a field of a record literal (`{x -> ▮`): the type of the
    // field, when the literal expects a record type.
    const key = stringValue(operand(parent, 1));
    if (key !== null && operator(nodes[k - 2]) === 'Dictionary') {
      if (index !== 1) return undefined;
      const literal = expectedTypeAt(context, k - 2);
      const field =
        literal === undefined
          ? undefined
          : recordFieldsOf(
              context,
              parseSourceType(ce, literal, context.typeNames)
            )?.find((f) => f.name === key);
      return field === undefined ? undefined : typeToString(field.type);
    }
    const declare = nodes[k - 3];
    if (
      index !== 1 ||
      symbol(operand(parent, 1)) !== 'value' ||
      operator(nodes[k - 2]) !== 'Dictionary' ||
      operator(declare) !== 'Declare'
    )
      return undefined;
    return stringValue(operand(declare, 2)) ?? undefined;
  }

  if (head === 'List') {
    const listType = expectedTypeAt(context, k - 1);
    if (listType === undefined) return undefined;
    const type = parseTypeString(ce, listType);
    if (
      typeof type === 'object' &&
      type.kind === 'list' &&
      (type.dimensions === undefined || type.dimensions?.length === 1)
    )
      return typeToString(type.elements);
    return undefined;
  }

  if (head === 'Assign') {
    const name = symbol(operand(parent, 1));
    if (index !== 1 || name === null) return undefined;
    const group = context.visible.get(name);
    const declaration =
      group === undefined
        ? undefined
        : declarationOf(group, context.declarations);
    return declaration?.kind === 'value' ? declaration.type : undefined;
  }

  // A named argument of a call (`f(n: ▮)`): the type of the parameter of
  // that name (`namedParameterAt`).
  if (head === 'NamedArgument')
    return index === 1 ? namedParameterAt(context, k)?.type : undefined;

  // The condition of `if` and of `a if c else b`. (The condition of `while`
  // is the operand of a `Not`, typed by its signature.)
  if (head === 'If') return index === 0 ? 'boolean' : undefined;

  // The collection of a `for … in` clause, of a loop or a comprehension.
  if (
    head === 'Element' &&
    index === 1 &&
    context.indices[k - 1] >= 1 &&
    LOOP_HEADS.has(operator(nodes[k - 2]))
  )
    return 'collection';

  // An operand of `+`: a number or a quantity (or a list of them, by the
  // broadcast) when every other operand is a number or a tensor of numbers.
  // `1 + Quantity(3, "m")` is valid: it stays `3 m + 1`. `+` also adds two
  // tuples of numbers, and its signature admits any value: with another
  // operand of any other type, or of no static type, no expected type.
  if (head === 'Add') {
    const others = operands(parent).filter((_, j) => j !== index);
    return others.length > 0 && others.every((op) => isNumeric(context, op))
      ? 'number | quantity'
      : undefined;
  }

  // An operand of `-`, `*`, `/`, `^` and of a unary minus: the parameter
  // type of the signature, and a quantity, which the handlers take too
  // (`2 * Quantity(3, "m")` is `6 m`).
  if (ARITHMETIC_HEADS.has(head)) {
    const parameter = libraryParameterAt(context, k)?.parameter;
    if (parameter === undefined) return undefined;
    const text = typeToString(parameter);
    return /\bquantity\b/.test(text) ? text : `${text} | quantity`;
  }

  if (head === '' || GRAMMAR_CONSTRUCTS.has(head) || head === 'Program')
    return undefined;

  // An overload may accept a list where another takes a scalar. Only a
  // type shared by all clauses can rule out an argument.
  const group = context.visible.get(head);
  if (group !== undefined) {
    const types = sourceDefinitions(context, group).map((declaration) => {
      const { params, required, rest } = sourceCallable(
        ce,
        declaration,
        context.text,
        context.typeNames
      );
      const topic = implicitTopicSlot(context, k, params, required, rest);
      if (topic === null) return undefined;
      return declaration.params[slotOfOperand(index, topic)];
    });
    return types.every((t) => t === types[0]) ? types[0] : undefined;
  }

  // A library function: the parameter type of its signature.
  const parameter = libraryParameterAt(context, k)?.parameter;
  return parameter === undefined ? undefined : typeToString(parameter);
}

/** The library function called by `nodes[k - 1]`, its signature, and the
 * declared type of the parameter of `nodes[k]`. `topic` is the slot that
 * the piped value fills (`implicitTopicSlot`). */
function libraryParameterAt(
  context: Context,
  k: number
):
  | {
      name: string;
      signature: FunctionSignature;
      parameter: Type;
      topic: number | undefined;
    }
  | undefined {
  const { ce } = context;
  const index = context.indices[k];
  const name = calleeNameOfCall(context, context.nodes[k - 1], 'library');
  const signature =
    name === undefined ? undefined : ce.operatorInfo(name)?.signature?.type;
  if (
    name === undefined ||
    typeof signature !== 'object' ||
    signature.kind !== 'signature'
  )
    return undefined;
  // The type variables are replaced by their bounds, for the fit of the
  // piped value only.
  const bounds: Record<string, Type> = {};
  for (const p of signature.typeParams ?? []) bounds[p.name] = p.bound ?? 'any';
  const params = [
    ...(signature.args ?? []),
    ...(signature.optArgs ?? []),
    ...(signature.variadicArg === undefined ? [] : [signature.variadicArg]),
  ].map((p) => substituteTypeVariables(p.type, bounds));
  const topic = implicitTopicSlot(
    context,
    k,
    params,
    (signature.args?.length ?? 0) +
      (signature.variadicArg === undefined ? 0 : (signature.variadicMin ?? 0)),
    signature.variadicArg !== undefined
  );
  if (topic === null) return undefined;
  const parameter = parameterAt(signature, slotOfOperand(index, topic));
  return parameter === undefined
    ? undefined
    : { name, signature, parameter, topic };
}

/**
 * The slot that the piped value fills in the call `nodes[k - 1]`, when the
 * call is the right side of `|>`, has no `_` operand and misses a required
 * argument: `xs |> filter(p)` is `filter(xs, p)`, and `xs |> map(f)` is
 * `map(f, xs)`. The operands from that slot on bind the next parameter
 * (`slotOfOperand`). `params` are the parameter types of the callee, the
 * variadic one last (`undefined` when not known), and `required` its number
 * of required arguments.
 *
 * The slot is that of the `Pipe` handler (`implicitTopicSlot` in
 * `library/core.ts`) for a callee with one signature, when the operand at
 * the hole fits the slot it binds: `topicSlotOf`. `null` when that slot is
 * not known. `undefined` when the call does not take the piped value as an
 * implicit argument.
 */
function implicitTopicSlot(
  context: Context,
  k: number,
  params: (Type | undefined)[],
  required: number,
  variadic: boolean
): number | null | undefined {
  if (k < 2) return undefined;
  const pipe = context.nodes[k - 2];
  const call = context.nodes[k - 1];
  if (operator(pipe) !== 'Pipe' || context.indices[k - 1] !== 1)
    return undefined;
  const written = operands(call);
  const n = written.length;
  if (written.some((arg) => symbol(arg) === '_')) return undefined;
  if (n >= required || (!variadic && n + 1 > params.length)) return undefined;
  const slot = topicSlotOf(
    context,
    operand(pipe, 1),
    written,
    context.indices[k],
    params
  );
  return slot === 'none' ? null : slot;
}

/**
 * The slot that the piped value `topic` fills in a call of the operands
 * `written` (`null` for an operand not written yet, of unknown type) to a
 * signature with the parameter types `params` (the variadic one last;
 * `undefined` when not known).
 *
 * The `Pipe` handler takes the last slot where the piped value and every
 * written operand fit: a subtype of the parameter (`matches`), a function
 * at a signature parameter, an operand of unknown type at any parameter.
 * Here, a value whose static type cannot overlap the type of the parameter
 * does not fit, and the operand at `hole` fits any slot. The last slot
 * where every value may fit is the slot of the handler when, at that slot,
 * the static type of the piped value and of each written operand other
 * than `hole` and `null` is a subtype of the parameter, or a function type
 * at a signature parameter: every later slot has a value that cannot fit.
 * That slot is returned; `null` when such a test fails or cannot be made
 * (a value or a parameter with no known type), since the handler may then
 * take an earlier slot; `'none'` when no slot may fit.
 */
function topicSlotOf(
  context: Context,
  topic: MathJsonExpression | null,
  written: readonly (MathJsonExpression | null)[],
  hole: number | undefined,
  params: readonly (Type | undefined)[]
): number | null | 'none' {
  const fits = (
    node: MathJsonExpression | null,
    param: Type | undefined
  ): boolean => {
    const type = staticTypeOf(context, node);
    if (param === undefined || type === undefined) return true;
    if (isFunctionType(type) && isFunctionType(param)) return true;
    return typesMayOverlap(type, param) !== false;
  };
  const accepts = (
    node: MathJsonExpression | null,
    param: Type | undefined
  ): boolean => {
    const type = staticTypeOf(context, node);
    if (param === undefined || type === undefined) return false;
    if (isFunctionType(type) && signatureArms(param) !== undefined) return true;
    return subtypeOf(context.ce, type, param) === true;
  };
  const last = params.length - 1;
  const paramOf = (j: number, i: number): Type | undefined =>
    params[Math.min(slotOfOperand(j, i), last)];
  for (let i = Math.min(last, written.length); i >= 0; i -= 1)
    if (
      fits(topic, params[i]) &&
      written.every((arg, j) => j === hole || fits(arg, paramOf(j, i)))
    )
      return accepts(topic, params[i]) &&
        written.every(
          (arg, j) => j === hole || arg === null || accepts(arg, paramOf(j, i))
        )
        ? i
        : null;
  return 'none';
}

/**
 * The field that the piped value `topic` fills in the snippet of a call
 * after `|>`, whose `m` fields are the required parameters of a function
 * with the signatures `callables`. The `Pipe` handler tries the signatures
 * in order and gives the piped value its slot in the call written with the
 * other fields (`topicSlotOf`, the fields of unknown type): `xs |> take` is
 * `take(count)`, and the field `xs` is left out; `xs |> fold` is
 * `fold(reducer, initial)`, and the collection is left out. `m` when the
 * piped value fills the slot after the fields (`[1, 2] |> map` is
 * `map(mapping)`, the collection is the rest parameter). `undefined` when
 * the slot is not known, or when neither call takes the piped value as an
 * implicit argument.
 */
function pipedTopicField(
  context: Context,
  topic: MathJsonExpression | null,
  callables: readonly Callable[],
  m: number
): number | undefined {
  // The call without the field of the piped value, then the call with every
  // field.
  for (const n of [m - 1, m]) {
    if (n < 0 || callables.some((c) => n >= c.required)) continue;
    let slot: number | null | 'none' = 'none';
    for (const c of callables) {
      if (!c.rest && n + 1 > c.params.length) continue;
      slot = topicSlotOf(
        context,
        topic,
        new Array<null>(n).fill(null),
        undefined,
        c.params
      );
      if (slot !== 'none') break;
    }
    if (slot === null) return undefined;
    if (slot !== 'none') return n === m - 1 || slot === m ? slot : undefined;
  }
  return undefined;
}

/** The parameter slot of operand `j` of a call where the piped value fills
 * the slot `topic` (`implicitTopicSlot`). */
export function slotOfOperand(j: number, topic: number | undefined): number {
  return topic !== undefined && j >= topic ? j + 1 : j;
}

/** The type of the parameter at `index` of a signature. */
function parameterAt(
  signature: FunctionSignature,
  index: number
): Type | undefined {
  const args = signature.args ?? [];
  const optArgs = signature.optArgs ?? [];
  return (
    args[index] ??
    optArgs[index - args.length] ??
    (index >= args.length + optArgs.length ? signature.variadicArg : undefined)
  )?.type;
}

/** A parameter of a callee, for its named arguments. */
type CalleeParameter = {
  name?: string;
  /** The declared type, as the source writes it, or as the engine writes the
   * type of a signature. */
  type?: string;
  /** The type for the slot of the piped value (`implicitTopicSlot`): a type
   * variable of a signature is replaced by its bound. */
  slotType?: Type;
  /** The type that the argument admits: a type variable of a signature is
   * `unknown`. */
  admitted?: Type;
  optional: boolean;
  /** Whether a named argument may leave the parameter out when it is
   * optional: a parameter with a default value. An optional parameter of a
   * signature (`number?`) has none: naming a later parameter leaves a hole
   * (`argument-optional-skipped`). */
  skippable: boolean;
};

/** One signature of a callee, for its named arguments: the parameters
 * before the rest parameter, the number of required arguments, and whether
 * there is a rest parameter, with the type of its element and the number of
 * arguments it requires. A rest parameter cannot be filled by name, so a
 * named call cannot complete a signature whose rest parameter requires an
 * argument (`collection<T>+`). */
type CalleeArm = {
  params: CalleeParameter[];
  required: number;
  rest: boolean;
  restType?: Type;
  restMin: number;
};

/**
 * The signatures of the callee `head` when a call may pass it arguments by
 * name: the rule of `normalizeNamedArguments()`, the names of the
 * declaration that the call resolves through.
 *
 * - A `function` of the source: one signature per definition.
 * - A variable whose declared type is a signature or an overload set, also
 *   through an alias, with at least one parameter name. Only the declared
 *   type counts (`valueCalleeSignature()`): a variable with no declared
 *   type, a lambda bound by `:=`, gives `undefined`.
 * - A library function: the arms of its signature. A union of signatures
 *   gives `undefined`: the function is one of them.
 *
 * `broadcastable` tells whether a call maps over a list argument, and
 * `topic` whether the callee takes the piped value as an implicit argument
 * after `|>` (the `Pipe` handler does so for an operator only, not for a
 * variable).
 *
 * `library` resolves `head` in the library only, as a call by the
 * qualified name (`std::take(…)`) does: a name of the source does not
 * shadow it.
 */
function namedCallee(
  context: Context,
  head: string,
  library = false
): { arms: CalleeArm[]; broadcastable: boolean; topic: boolean } | undefined {
  const { ce } = context;
  const group = library ? undefined : context.visible.get(head);
  if (group?.kind === 'function') {
    const arms = sourceDefinitions(context, group).map((declaration) =>
      sourceArm(ce, declaration)
    );
    return arms.length === 0
      ? undefined
      : { arms, broadcastable: false, topic: true };
  }
  if (group !== undefined) {
    const declaration = declarationOf(group, context.declarations);
    if (declaration?.kind !== 'value') return undefined;
    const type = unfoldSourceAliases(
      ce,
      parseSourceType(ce, declaration.type, context.typeNames),
      context.sourceTypes,
      context.typeNames
    );
    const resolved =
      typeof type === 'object' && type.kind === 'reference'
        ? resolveTypeReference(type)
        : type;
    if (typeof resolved !== 'object' || resolved.kind === 'union')
      return undefined;
    const signatures = signatureArms(resolved);
    if (
      signatures === undefined ||
      !signatures.some((s) =>
        [...(s.args ?? []), ...(s.optArgs ?? [])].some(
          (e) => e.name !== undefined
        )
      )
    )
      return undefined;
    return {
      arms: signatures.map(signatureArm),
      broadcastable: false,
      topic: false,
    };
  }
  // The engine matches a named argument against its definition under the
  // written name: for a protocol member, the dispatcher, also when a call
  // falls back to a library function of that name.
  const name = definedCalleeName(ce, head, library);
  // The normalization of named arguments leaves out `Apply`: its first
  // parameter is the callee, whose names a name matches
  // (`boxed-expression/box.ts`).
  if (name === 'Apply') return undefined;
  const type =
    name === undefined ? undefined : ce.operatorInfo(name)?.signature?.type;
  if (name === undefined || typeof type !== 'object' || type.kind === 'union')
    return undefined;
  const signatures = signatureArms(type);
  return signatures === undefined
    ? undefined
    : {
        arms: signatures.map(signatureArm),
        broadcastable: isBroadcastable(ce, name),
        topic: true,
      };
}

/**
 * The signatures whose names a named argument of the call `call` matches
 * (`namedCallee`). The call of a function member of a protocol that is
 * named as a library function matches the names of the function that it
 * reaches, as the engine boxes the call (`namedCallTwin()` in
 * `boxed-expression/box.ts`): the library function when the type of the
 * receiver is known and no value of that type has the member, the member
 * when the type has it (`firstArgumentReceiver`). The receiver is the
 * first argument, or the argument named as the first parameter of the
 * member or of the library function (`take(xs: [1, 2], ▮`). For a member
 * of the engine, the engine decides whether a value of the type can have
 * the member (`receiverTypeReachesTwin()`): with `list<integer>`
 * conforming, a receiver of type `list` can. A member that only a protocol
 * of the source declares is not known to the engine yet: a receiver of a
 * type that has no such member gets the names of the library function, also
 * when a subtype of the type conforms in the source. The engine accepts them
 * too: names that do not fit the member reach the library function for a
 * receiver that does not conform (`namedCallLibraryTwin()` with `fallback`).
 * When the type is not known, or when the call follows `|>` (`piped`), the
 * names are those of `namedCallee`.
 */
function namedCalleeOfCall(
  context: Context,
  call: MathJsonExpression | null,
  piped: boolean
): ReturnType<typeof namedCallee> {
  const head = operator(call);
  if (piped || context.visible.has(head)) return namedCallee(context, head);
  const { ce } = context;
  const library = libraryCalleeName(ce, head);
  const declarations =
    ce.operatorInfo(head) === undefined
      ? protocolMemberDeclarations(ce, context.ast, head, spanOf(call)?.[0])
      : undefined;
  if (library === undefined || library === head || declarations?.length === 0)
    return namedCallee(context, head);
  // The signatures of the member: of its dispatcher for a member of the
  // engine, of each declaration for a member of the source.
  const memberArms =
    declarations === undefined
      ? (namedCallee(context, head)?.arms ?? [])
      : declarations
          .map(
            (declaration) =>
              signatureArms(
                parseSourceType(
                  ce,
                  declaration.signature.replace(/\bSelf\b/g, 'any'),
                  context.typeNames
                )
              )?.[0]
          )
          .filter((s) => s !== undefined)
          .map(signatureArm);
  const libraryArms = namedCallee(context, library, true)?.arms ?? [];
  // The receiver: the first argument, or else the argument named as the
  // first parameter of the member, or else of the library function, as the
  // engine reads it (`firstParameterArgument()`).
  const written = operands(call);
  const namedAs = (arms: readonly CalleeArm[]) => {
    const names = new Set(arms.map((arm) => arm.params[0]?.name));
    return written.find(
      (arg) =>
        operator(arg) === 'NamedArgument' &&
        names.has(stringValue(operand(arg, 1)) ?? undefined)
    );
  };
  const receiver =
    written[0] !== undefined && operator(written[0]) !== 'NamedArgument'
      ? written[0]
      : (namedAs(memberArms) ?? namedAs(libraryArms));
  const told = firstArgumentReceiver(
    context,
    head,
    receiver === undefined
      ? null
      : operator(receiver) === 'NamedArgument'
        ? operand(receiver, 2)
        : receiver
  );
  if (
    told.receiver === 'other' &&
    (declarations !== undefined ||
      (told.type !== undefined && receiverTypeReachesTwin(ce, head, told.type)))
  )
    return namedCallee(context, library, true);
  if (told.member === undefined) return namedCallee(context, head);
  // The function that the protocols install under the name of the member
  // keeps a parameter name only where every protocol declares the same name
  // at that position (`sharedParameterName()`, engine-protocols.ts). The
  // member of the receiver gives the types.
  const arm = signatureArm(told.member.signature);
  const agreed = (i: number): string | undefined => {
    const name = memberArms[0]?.params[i]?.name;
    return memberArms.every((a) => a.params[i]?.name === name)
      ? name
      : undefined;
  };
  return {
    arms: [
      {
        ...arm,
        params: arm.params.map((p, i) =>
          p.name === agreed(i) ? p : { ...p, name: undefined }
        ),
      },
    ],
    broadcastable: false,
    topic: true,
  };
}

/**
 * The documentation of the parameters of the callee `head`, by parameter
 * name: the `@param`, `@key` and `@sample` tags of the `///` comments of a
 * `function` of the source (the first definition that documents a name
 * wins), or the `parameters` of the definition of a function of the engine
 * or of the library, with the tags of its `///` comment (`describeName()`).
 * A `parameters` list documents the parameter at each position of each arm
 * of the signature: `positional` holds it, and `parameterDocAt()` merges it
 * with the documentation by name of the parameter at that position. Empty
 * for a variable of the source.
 */
function calleeParameterDocs(
  context: Context,
  head: string
): {
  byName: Map<string, ParameterDoc>;
  positional: readonly (ParameterDoc | null | undefined)[];
} {
  const { ce } = context;
  const group = context.visible.get(head);
  const result = new Map<string, ParameterDoc>();
  const none = { byName: result, positional: [] };
  if (group?.kind === 'function') {
    if (context.ast === null) return none;
    const sites = definitionSitesByOffset(context.ast);
    for (const o of group.occurrences) {
      if (o.role !== 'definition') continue;
      const description = sites.get(o.start)?.description;
      if (description === undefined) continue;
      for (const [name, doc] of definitionDocs({ description }).parameters)
        if (!result.has(name)) result.set(name, doc);
    }
    return none;
  }
  if (group !== undefined) return none;
  const name = definedCalleeName(ce, head);
  const entry = name === undefined ? undefined : describeName(ce, name);
  for (const [key, doc] of Object.entries(entry?.parameters ?? {}))
    result.set(key, doc);
  // A definition that documents its parameters by position: the name of the
  // parameter at that position in each arm of the signature, so that a named
  // argument (`count: `) has the documentation of its parameter.
  return { byName: result, positional: entry?.positionalParameters ?? [] };
}

/**
 * The documentation of the parameter `slot` of a signature (`arms[a]`,
 * `CalleeArm`): its documentation by name, with the entry at that position
 * of a `parameters` list filling the fields that it leaves out. The slot
 * past the parameters of an arm with a rest parameter is the rest
 * parameter, which has no name in a `CalleeArm`.
 */
function parameterDocAt(
  docs: ReturnType<typeof calleeParameterDocs>,
  arm: CalleeArm,
  slot: number
): ParameterDoc | undefined {
  const name = arm.params[slot]?.name;
  return mergeParameterDocs(
    name === undefined ? undefined : docs.byName.get(name),
    docs.positional[slot]
  );
}

/** The slot of a signature that an argument fills: the parameter of the
 * named argument `label`, or else of the argument `index`, the rest
 * parameter for an argument past the others. -1 when the arm has none. */
function slotOfArgument(
  arm: CalleeArm,
  index: number,
  label: string | undefined
): number {
  if (label !== undefined) return arm.params.findIndex((p) => p.name === label);
  if (index < arm.params.length) return index;
  return arm.rest ? arm.params.length : -1;
}

/** The literal around the cursor, when its brace is the innermost bracket. */
export function dictionaryAtOffset(tokens: readonly Token[], start: number) {
  const before = tokens.filter((t) => t.type !== 'EOF' && t.end <= start);
  const open = innermostOpen(before, before.length - 1);
  return before[open]?.type === 'OPEN_BRACE'
    ? dictionaryAt(tokens, open, start)
    : undefined;
}

/** The documented keys at a dictionary literal, including literals inside
 * tuples, lists and record fields. A union contributes the documented keys
 * of each arm that has a dictionary at the literal's position. */
export function documentedDictionaryKeys(
  context: Context,
  brace: number
): KeyDoc[] | undefined {
  const path = dictionaryPath(context.ast, brace);
  if (path === undefined) return undefined;
  const literal = { ...context, ...path };
  let docs: ParameterDoc | undefined;
  for (const type of expectedLiteralTypes(literal, path.nodes.length - 1)) {
    for (const arm of literalTypeArms(context, type)) {
      if (
        arm.type !== 'dictionary' &&
        (typeof arm.type !== 'object' ||
          (arm.type.kind !== 'dictionary' && arm.type.kind !== 'record'))
      )
        continue;
      for (const description of arm.descriptions) {
        const { keys } = splitDocComment(description, true);
        if (keys !== undefined) docs = mergeParameterDocs(docs, { keys });
      }
    }
  }
  return docs?.keys;
}

/** Follow the literal's position from the enclosing expected type. Keep
 * union arms separate so a general arm such as `any` cannot erase a
 * documented type in another arm. */
function expectedLiteralTypes(context: Context, k: number): Type[] {
  if (k < 1) return [];
  const { ce, nodes, indices, typeNames } = context;
  const parent = nodes[k - 1];
  const head = operator(parent);
  const index = indices[k];
  const field =
    head === 'KeyValuePair' &&
    index === 1 &&
    operator(nodes[k - 2]) === 'Dictionary'
      ? stringValue(operand(parent, 1))
      : null;
  if (head !== 'Tuple' && head !== 'List' && field === null) {
    const text = expectedTypeAt(context, k);
    const type =
      text === undefined ? undefined : parseSourceType(ce, text, typeNames);
    return type === undefined ? [] : [type];
  }
  const parentIndex = field === null ? k - 1 : k - 2;
  const result = new Set<Type>();
  for (const expected of expectedLiteralTypes(context, parentIndex)) {
    for (const { type } of literalTypeArms(context, expected)) {
      if (typeof type !== 'object') continue;
      let element: Type | undefined;
      if (head === 'Tuple' && type.kind === 'tuple')
        element = type.elements[index]?.type;
      else if (
        head === 'List' &&
        type.kind === 'list' &&
        (type.dimensions === undefined || type.dimensions?.length === 1)
      )
        element = type.elements;
      else if (
        field !== null &&
        type.kind === 'record' &&
        Object.hasOwn(type.elements, field)
      )
        element = type.elements[field];
      if (element !== undefined) result.add(element);
    }
  }
  return [...result];
}

/** Unfold only transparent aliases. Preserve their comments in outermost
 * first order, and stop at a repeated alias in a recursive type. */
function* literalTypeArms(
  context: Context,
  type: Type,
  seen: ReadonlySet<string> = new Set(),
  descriptions: readonly string[] = []
): Generator<{ type: Type; descriptions: readonly string[] }> {
  if (typeof type === 'object' && type.kind === 'union') {
    for (const member of type.types)
      yield* literalTypeArms(context, member, seen, descriptions);
    return;
  }
  if (typeof type === 'object' && type.kind === 'reference') {
    const declared = context.sourceTypes.get(type.name);
    const registered =
      lookupRecord(context.ce._typeRegistry, type.name, context.ce) ?? type;
    const alias =
      declared === undefined ? registered.alias : declared.kind === 'alias';
    if (alias && !seen.has(type.name)) {
      const body =
        declared?.kind === 'alias'
          ? parseSourceType(context.ce, declared.body, context.typeNames)
          : (type.def ?? registered.def);
      if (body !== undefined) {
        const description =
          declared?.kind === 'alias'
            ? declared.description
            : registered._description;
        yield* literalTypeArms(
          context,
          body,
          new Set([...seen, type.name]),
          description === undefined
            ? descriptions
            : [...descriptions, description]
        );
      }
    }
    return;
  }
  yield { type, descriptions };
}

/**
 * At a key, the documented keys that the literal does not write yet. At a
 * value, the documented type of the key. Documentation on a parameter
 * takes precedence when the dictionary is the whole argument.
 */
function optionKeysAt(
  context: Context,
  tokens: readonly Token[],
  start: number,
  end: number,
  source: string
):
  | {
      position: 'key';
      keys: {
        name: string;
        type?: string;
        documentation?: string;
        sample?: string;
      }[];
    }
  | { position: 'value'; type: string }
  | undefined {
  const call = callAt(tokens, start);
  const dictionary = call?.dictionary ?? dictionaryAtOffset(tokens, start);
  if (dictionary === undefined) return undefined;
  const typeKeys =
    dictionary.position === 'key' &&
    !/^[ \t]*(->|,|\}|[\r\n\u2028\u2029]|$)/.test(source.slice(end))
      ? undefined
      : documentedDictionaryKeys(context, dictionary.open);
  let parameterKeys: KeyDoc[] | undefined;
  if (call?.dictionary !== undefined && !call.member) {
    const before = tokens.filter((t) => t.end <= call.headStart);
    const previous = before[before.length - 1];
    if (previous?.type !== 'OPERATOR' || previous.text !== '|>') {
      const docs = calleeParameterDocs(context, call.head);
      for (const arm of namedCallee(context, call.head)?.arms ?? []) {
        const slot = slotOfArgument(arm, call.index, call.label);
        if (slot < 0) continue;
        parameterKeys = parameterDocAt(docs, arm, slot)?.keys;
        if (parameterKeys !== undefined && parameterKeys.length > 0) break;
      }
    }
  }
  const keys =
    parameterKeys === undefined || typeKeys === undefined
      ? (parameterKeys ?? typeKeys)
      : mergeParameterDocs({ keys: parameterKeys }, { keys: typeKeys })?.keys;
  if (keys === undefined || keys.length === 0) return undefined;
  if (dictionary.position === 'key') {
    const word = source.slice(start, end);
    const written = new Set(dictionary.written.filter((k) => k !== word));
    return {
      position: 'key',
      keys: keys.filter((k) => !written.has(k.name)),
    };
  }
  const key = keys.find((k) => k.name === dictionary.key);
  if (key?.type === undefined) return undefined;
  return { position: 'value', type: key.type };
}

/** The members of a type string that is a union of string literals
 * (`"red" | "blue"`), as Epsil string literals; `undefined` for another
 * type. */
function stringLiteralUnion(type: string): string[] | undefined {
  const members = type.split('|').map((m) => m.trim());
  return members.every((m) => /^"(?:[^"\\]|\\.)*"$/.test(m))
    ? members
    : undefined;
}

/** All clauses of a function visible under one name. */
function sourceDefinitions(context: Context, group: BindingGroup) {
  return group.occurrences
    .filter((o) => o.role === 'definition')
    .map((o) => context.declarations.get(o.start))
    .filter(
      (d): d is Extract<Declaration, { kind: 'function' }> =>
        d?.kind === 'function'
    );
}

/** A definition of a `function` of the source as a `CalleeArm`. */
function sourceArm(
  ce: ComputeEngine,
  declaration: Extract<Declaration, { kind: 'function' }>
): CalleeArm {
  const n = declaration.params.length - (declaration.rest ? 1 : 0);
  const params = declaration.params.slice(0, n).map((type, i) => {
    const parsed = type === undefined ? undefined : parseTypeString(ce, type);
    const name = declaration.names[i];
    return {
      ...(name === undefined ? {} : { name }),
      ...(type === undefined ? {} : { type }),
      ...(parsed === undefined ? {} : { slotType: parsed, admitted: parsed }),
      optional: declaration.optional[i],
      skippable: declaration.optional[i],
    };
  });
  return {
    params,
    required: params.filter((p) => !p.optional).length,
    rest: declaration.rest,
    restMin: 0,
  };
}

/** A signature as a `CalleeArm`. */
function signatureArm(signature: FunctionSignature): CalleeArm {
  const bounds: Record<string, Type> = {};
  const unknowns: Record<string, Type> = {};
  for (const p of signature.typeParams ?? []) {
    bounds[p.name] = p.bound ?? 'any';
    unknowns[p.name] = 'unknown';
  }
  const parameter = (
    element: { name?: string; type: Type },
    optional: boolean
  ): CalleeParameter => ({
    ...(element.name === undefined ? {} : { name: writtenName(element.name) }),
    type: typeToString(element.type),
    slotType: substituteTypeVariables(element.type, bounds),
    admitted: substituteTypeVariables(element.type, unknowns),
    optional,
    skippable: false,
  });
  const variadic = signature.variadicArg;
  return {
    params: [
      ...(signature.args ?? []).map((e) => parameter(e, false)),
      ...(signature.optArgs ?? []).map((e) => parameter(e, true)),
    ],
    required:
      (signature.args?.length ?? 0) +
      (variadic === undefined ? 0 : (signature.variadicMin ?? 0)),
    rest: variadic !== undefined,
    restMin: variadic === undefined ? 0 : (signature.variadicMin ?? 0),
    ...(variadic === undefined
      ? {}
      : { restType: substituteTypeVariables(variadic.type, bounds) }),
  };
}

/**
 * The parameter names to offer at the argument `nodes[k]` (the hole) of the
 * call `nodes[k - 1]`, and whether only they are valid there (`only`: a
 * named argument comes before the hole, and a positional argument may not
 * follow it). `undefined` when the callee takes no names (`namedCallee`), or
 * when a name at the hole cannot be valid: a positional argument after the
 * hole, a spread argument, after `|>` a callee that does not take the piped
 * value or a slot of the piped value that is not known (`implicitTopicSlot`).
 *
 * A name is offered for a parameter that no argument fills, by position or
 * by name, and that is not the rest parameter. In an overload set, or for a
 * function of the source with several definitions, a name is offered when
 * every signature that can still match the call has it: one that takes the
 * positional arguments and has every name written. A signature that cannot
 * be completed by names offers none: a required parameter with no name that
 * no positional argument fills (`xs |> sort(order: f)` leaves the first
 * parameter of `sort` empty), positional arguments that reach the rest
 * parameter, a rest parameter that requires an argument (`map`: a named
 * call fills no rest parameter), the piped value in a slot after the hole (`xs |> fold(▮` puts
 * it last, after the named arguments: `argument-order-invalid`). An optional
 * parameter of a signature is not offered after an optional parameter with
 * no name and no default that is not filled (`argument-optional-skipped`).
 * The type of a name is the type of its parameter when the signatures agree.
 */
function namedArgumentsAt(
  context: Context,
  k: number
): { names: { name: string; type?: string }[]; only: boolean } | undefined {
  const { nodes, indices } = context;
  const piped =
    k >= 2 && operator(nodes[k - 2]) === 'Pipe' && indices[k - 1] === 1;
  const callee = namedCalleeOfCall(context, nodes[k - 1], piped);
  if (callee === undefined) return undefined;
  const written = operands(nodes[k - 1]);
  const hole = indices[k];
  const isNamed = (arg: MathJsonExpression | null) =>
    operator(arg) === 'NamedArgument';
  if (written.some((arg) => operator(arg) === 'Spread')) return undefined;
  if (written.slice(hole + 1).some((arg) => !isNamed(arg))) return undefined;
  const positional = written.slice(0, hole).filter((a) => !isNamed(a)).length;
  const firstNamed = written.findIndex(isNamed);
  const only = firstNamed >= 0 && firstNamed < hole;
  // A positional argument after a named one: the call is not valid.
  if (only && positional > firstNamed) return undefined;
  const labels = written
    .filter((arg, j) => j !== hole && isNamed(arg))
    .map((arg) => stringValue(operand(arg, 1)));
  if (labels.some((label) => label === null)) return undefined;
  if (piped && !callee.topic) return undefined;
  const topics = piped
    ? implicitTopicSlots(
        context,
        callee.arms,
        operand(nodes[k - 2], 1),
        written,
        hole
      )
    : undefined;

  // The names that each signature that can still match offers.
  const offers: Map<string, string | undefined>[] = [];
  // Whether a signature can still match the call, named or not.
  let matched = false;
  for (const [a, arm] of callee.arms.entries()) {
    let topic: number | undefined;
    if (topics !== undefined) {
      const slot = topics[a];
      // A signature where the piped value fits no slot cannot match.
      if (slot === 'none') continue;
      if (slot === null) return undefined;
      topic = slot;
    }
    const filled = new Set<number>();
    for (let j = 0; j < positional; j += 1) filled.add(slotOfOperand(j, topic));
    if (topic !== undefined) filled.add(topic);
    const overflow = [...filled].some((i) => i >= arm.params.length);
    if (overflow && !arm.rest) continue;
    const names = arm.params.map((p) => p.name);
    const slots = labels.map((label) => names.indexOf(label!));
    if (slots.some((i) => i < 0 || filled.has(i))) continue;
    for (const i of slots) filled.add(i);
    // A named call never fills a required rest, so it never matches such
    // a signature: leave it out of the intersection, which would otherwise
    // hide the names of another signature that a named call can match.
    matched = true;
    if (arm.restMin > 0) continue;
    const offer = new Map<string, string | undefined>();
    offers.push(offer);
    if (overflow || (topic !== undefined && topic > positional)) continue;
    if (
      arm.params.some(
        (p, i) => p.name === undefined && !p.optional && !filled.has(i)
      )
    )
      continue;
    arm.params.forEach((p, i) => {
      if (p.name === undefined || filled.has(i)) return;
      const gap = arm.params
        .slice(0, i)
        .some(
          (q, j) =>
            q.optional && !q.skippable && q.name === undefined && !filled.has(j)
        );
      if (p.optional && gap) return;
      offer.set(p.name, p.type);
    });
  }
  if (!matched) return undefined;
  const names: { name: string; type?: string }[] = [];
  if (offers.length === 0) return { names, only };
  for (const [name, type] of offers[0]) {
    if (!offers.every((offer) => offer.has(name))) continue;
    const agree = offers.every((offer) => offer.get(name) === type);
    names.push({ name, ...(agree && type !== undefined ? { type } : {}) });
  }
  return { names, only };
}

/**
 * The slot that the piped value `topic` fills in each signature `arms` of
 * a call of the operands `written` on the right side of `|>`, when the
 * piped value is an implicit argument, as the `Pipe` handler decides
 * (`pipeStageWithImplicitTopic` in `library/core.ts`): the call has no `_`
 * and is incomplete under every signature. `undefined` otherwise. The slot
 * is that of `topicSlotOf` in each signature, with the operand at `hole`
 * fitting any slot; `'none'` for a signature that has no slot for it. When
 * the operand at `hole` is the last one, the call may get more operands, up
 * to all the required ones but the piped value, as the snippet of the call
 * assumes (`pipedTopicField`): a slot that differs between these counts is
 * not known (`null`; `xs |> fold(▮` fills `initial` with one operand and the
 * collection with two).
 */
function implicitTopicSlots(
  context: Context,
  arms: readonly CalleeArm[],
  topic: MathJsonExpression | null,
  written: readonly (MathJsonExpression | null)[],
  hole: number | undefined
): (number | null | 'none')[] | undefined {
  if (
    written.some((arg) => symbol(arg) === '_') ||
    !arms.every((arm) => written.length < arm.required)
  )
    return undefined;
  return arms.map((arm) => {
    if (!arm.rest && written.length + 1 > arm.params.length) return 'none';
    const params = [
      ...arm.params.map((p) => p.slotType),
      ...(arm.rest ? [arm.restType] : []),
    ];
    const slot = topicSlotOf(context, topic, written, hole, params);
    const padded = arm.required - 1;
    if (hole !== written.length - 1 || padded <= written.length) return slot;
    const full = [
      ...written,
      ...new Array<null>(padded - written.length).fill(null),
    ];
    return topicSlotOf(context, topic, full, hole, params) === slot
      ? slot
      : null;
  });
}

/**
 * The slot that the left side `topic` of `|>` fills in each signature of
 * the call `call` on its right side, for signature help: the signatures of
 * `namedCallee` (one per definition of a function of the source, one per
 * arm of a library function) and their slot (`implicitTopicSlots`), with
 * the argument at `hole` fitting any slot. `undefined` when the callee does
 * not take the piped value as an implicit argument there. `library` names
 * a call by the qualified name (`std::take(…)`), whose callee is the
 * library function also when the source has a function of that name.
 */
export function pipedTopicSlots(
  context: Context,
  topic: MathJsonExpression | null,
  call: MathJsonExpression,
  hole: number | undefined,
  library = false
): (number | null | 'none')[] | undefined {
  const head = operator(call);
  // The signatures of a protocol member that has a library twin are those
  // of the twin, which a call with no receiver reaches.
  const twin =
    library || context.visible.has(head)
      ? undefined
      : libraryTwinOf(context.ce, head);
  const callee =
    twin === undefined
      ? namedCallee(context, head, library)
      : namedCallee(context, twin, true);
  if (callee === undefined || !callee.topic) return undefined;
  return implicitTopicSlots(context, callee.arms, topic, operands(call), hole);
}

/**
 * What the member call `receiver.name(…)` calls, as member completion
 * resolves the member (`membersOf`): a protocol function, with its
 * signature (the receiver is its first parameter, as `canonicalMemberCall`
 * passes it), or a field that holds a function, with its type. `undefined`
 * when the type of the receiver is not known, when it has no member of that
 * name, or when the member is not one function.
 */
export function memberCallee(
  context: Context,
  receiver: MathJsonExpression | null,
  name: string
):
  | { kind: 'function'; signature: FunctionSignature; description?: string }
  | { kind: 'field'; type: Type; description?: string }
  | undefined {
  const base = receiverTypeOf(context, receiver);
  if (base === undefined) return undefined;
  const member = membersOf(context, base).find((m) => m.name === name);
  const described =
    member?.description === undefined
      ? {}
      : { description: member.description };
  if (member?.kind === 'function')
    return member.signature === undefined
      ? undefined
      : { kind: 'function', signature: member.signature, ...described };
  if (member === undefined || member.noCall || member.type === undefined)
    return undefined;
  const unfolded = unfoldSourceAliases(
    context.ce,
    member.type,
    context.sourceTypes,
    context.typeNames
  );
  if (unfolded === undefined) return undefined;
  const type = resolveTypeAlias(unfolded);
  return signatureArms(type) === undefined
    ? undefined
    : { kind: 'field', type, ...described };
}

/**
 * What the first argument of the call `name(…)` written at `start` tells
 * of the function member `name` of a protocol, which a call by the bare
 * name reaches through the dispatcher of the member (`rotate(c, 2)`).
 *
 * `receiver` is `'conforms'` when the type of the first argument has the
 * member, as member completion resolves it (`memberCallee`), and `member`
 * is then that member; `'other'` when the type is known and has no such
 * member; `'unknown'` when the type is not known (`type` is then
 * `undefined`, `any` or `unknown`), or when the name is not called there.
 *
 * When the call follows `|>`, the piped value can be the first argument,
 * and the `Pipe` handler decides (`pipedMemberCall` in
 * `compute-engine/engine-protocols.ts`). `piped` is then `true` when the
 * piped value is the receiver of the member, for a call with no `_` that
 * is complete for no member of that name:
 *
 * - Its type has the member: `receiver` is `'conforms'`, and `member` is
 *   the member of the type of the piped value (`g |> fill(▮`).
 * - It is a parameter, a loop variable or a pattern variable whose type is
 *   not known, and no library function has the name of the member:
 *   `receiver` is `'unknown'`.
 *
 * Otherwise the written arguments do not tell (`receiver` is `'unknown'`):
 * the library function of that name places the piped value, or the slot is
 * not known here. The handler tests whether the call is complete against
 * the protocols that the piped value conforms to, and it has a type for
 * every piped value. The tests here are narrower, so that `piped` is never
 * set for a call that the handler completes in another way: every protocol
 * that declares the member counts, and a piped value that is not such a
 * name (`(1 + 1) |> tint(▮`, a `let` variable) can have a type that the
 * handler knows and this function does not.
 */
export function bareMemberCall(
  context: Context,
  name: string,
  start: number
): {
  type: Type | undefined;
  member?: { signature: FunctionSignature; description?: string };
  receiver: 'conforms' | 'other' | 'unknown';
  piped?: true;
} {
  let call: MathJsonExpression | undefined;
  // The left side of the `|>` whose right side is the call.
  let topic: MathJsonExpression | null | undefined;
  const visit = (
    node: MathJsonExpression,
    piped: MathJsonExpression | null | undefined
  ) => {
    if (operator(node) === name && spanOf(node)?.[0] === start) {
      call = node;
      topic = piped;
    }
    const pipe = operator(node) === 'Pipe';
    operands(node).forEach((op, i) =>
      visit(op, pipe && i === 1 ? operand(node, 1) : undefined)
    );
  };
  if (context.ast !== null) visit(context.ast, undefined);

  if (call === undefined || topic === undefined)
    return firstArgumentReceiver(
      context,
      name,
      call === undefined ? null : operand(call, 1)
    );

  const written = operands(call);
  const untold = {
    type: firstArgumentReceiver(context, name, operand(call, 1)).type,
    receiver: 'unknown' as const,
  };
  if (written.some((arg) => symbol(arg) === '_')) return untold;
  // The number of required parameters of each member of that name.
  const required = protocolMemberDeclarations(
    context.ce,
    context.ast,
    name,
    start
  ).map(
    (declaration) =>
      signatureArms(
        parseSourceType(
          context.ce,
          declaration.signature.replace(/\bSelf\b/g, 'any'),
          context.typeNames
        )
      )?.[0]?.args?.length
  );
  if (required.some((n) => n === undefined || written.length >= n))
    return untold;

  const told = firstArgumentReceiver(context, name, topic);
  if (told.member !== undefined) return { ...told, piped: true };
  const twin = libraryCalleeName(context.ce, name);
  const binding = symbol(topic);
  const kind =
    binding === null ? undefined : context.visible.get(binding)?.kind;
  if (
    told.receiver === 'unknown' &&
    (twin === undefined || twin === name) &&
    (kind === 'parameter' || kind === 'loop' || kind === 'pattern')
  )
    return { type: told.type, receiver: 'unknown', piped: true };
  return untold;
}

/** What the first argument `first` of a call of the function member `name`
 * of a protocol tells (`bareMemberCall`). */
function firstArgumentReceiver(
  context: Context,
  name: string,
  first: MathJsonExpression | null
): ReturnType<typeof bareMemberCall> {
  // A named argument (`fill(self: g, 1)`) is not read.
  const type =
    first === null || operator(first) === 'NamedArgument'
      ? undefined
      : receiverTypeOf(context, first);
  if (type === undefined) return { type, receiver: 'unknown' };
  const member = memberCallee(context, first, name);
  if (member?.kind === 'function')
    return { type, member, receiver: 'conforms' };
  // An arm of a union can conform.
  const told =
    type !== 'any' &&
    type !== 'unknown' &&
    !(typeof type === 'object' && type.kind === 'union');
  return { type, receiver: told ? 'other' : 'unknown' };
}

/**
 * The name of the operator of the engine that describes the call `node`
 * when the source does not bind its head: `libraryCalleeName` of the head,
 * except for a function member of a protocol that is named as a library
 * function, where the first argument tells (`bareMemberCall`): the member
 * for one of a conforming type, the library function for one of another
 * type, and the one that `untold` says when its type is not known. The
 * member is described by its dispatcher, or by no operator (`undefined`)
 * when a protocol of the source declares it and the engine does not have
 * it yet.
 */
function calleeNameOfCall(
  context: Context,
  node: MathJsonExpression,
  untold: 'library' | 'member'
): string | undefined {
  const { ce } = context;
  const head = operator(node);
  const library = libraryCalleeName(ce, head);
  if (library === undefined || library === head) return library;
  const dispatcher = ce.operatorInfo(head) !== undefined;
  if (
    !dispatcher &&
    protocolMemberDeclarations(ce, context.ast, head, spanOf(node)?.[0])
      .length === 0
  )
    return library;
  const { receiver } = firstArgumentReceiver(context, head, operand(node, 1));
  const told = receiver === 'unknown' ? untold : receiver;
  if (told === 'library' || told === 'other') return library;
  return dispatcher ? head : undefined;
}

/**
 * The parameter of the named argument `nodes[k - 1]` of the call
 * `nodes[k - 2]`, whose value is `nodes[k]`: its type and the type that the
 * value admits, from the signatures of the callee (`namedCallee`) that have
 * a parameter of that name and the names of the other named arguments.
 * `undefined` when there is none, or when they disagree about the type.
 */
function namedParameterAt(
  context: Context,
  k: number
): { type?: string; admitted?: Type; broadcastable: boolean } | undefined {
  if (k < 2) return undefined;
  const { nodes, indices } = context;
  const label = stringValue(operand(nodes[k - 1], 1));
  const piped =
    k >= 3 && operator(nodes[k - 3]) === 'Pipe' && indices[k - 2] === 1;
  const callee =
    label === null
      ? undefined
      : namedCalleeOfCall(context, nodes[k - 2], piped);
  if (callee === undefined) return undefined;
  const others = operands(nodes[k - 2])
    .filter(
      (arg, j) => j !== indices[k - 1] && operator(arg) === 'NamedArgument'
    )
    .map((arg) => stringValue(operand(arg, 1)));
  const parameters = callee.arms
    .filter((arm) =>
      others.every((name) => arm.params.some((p) => p.name === name))
    )
    .map((arm) => arm.params.find((p) => p.name === label))
    .filter((p) => p !== undefined);
  const [first] = parameters;
  if (first === undefined || parameters.some((p) => p.type !== first.type))
    return undefined;
  return {
    ...(first.type === undefined ? {} : { type: first.type }),
    ...(first.admitted === undefined ? {} : { admitted: first.admitted }),
    broadcastable: callee.broadcastable,
  };
}

/**
 * The type that `nodes[k]` admits, for the fit of a name: the expected type
 * (`expectedTypeAt`), with three changes.
 *
 * - The right side of `|>` admits a function of the left side (`unknown`
 *   when it has no static type) of any effects.
 * - A type variable of the signature of a library function is bound from
 *   the static type of the other arguments, where one is a variable
 *   parameter or the element of a collection parameter
 *   (`filter([1, 2], ▮` admits `(integer) any -> boolean`); a variable left
 *   unbound is `unknown`.
 * - A broadcastable library function admits a list of the type too
 *   (`A * A` with a matrix `A`). A function of the source declares
 *   `broadcastable<T>` at each parameter that maps over a list.
 *
 * `undefined` when the expected type does not parse (a type of the source
 * that the engine does not know).
 */
function admittedTypeAt(
  context: Context,
  k: number,
  expected: string
): Type | undefined {
  const { ce } = context;
  const parent = context.nodes[k - 1];
  const head = operator(parent);
  let type: Type | undefined;
  let broadcast = false;
  // The heads that `expectedTypeAt` reads before the library functions.
  if (head === 'Pipe')
    // `x |> f` admits a function of the left side, of any effects.
    type = {
      kind: 'signature',
      args: [{ type: staticTypeOf(context, operand(parent, 1)) ?? 'unknown' }],
      result: 'any',
      effects: 'any',
    };
  else if (
    [
      'At',
      'KeyValuePair',
      'List',
      'Assign',
      'Program',
      '',
      'If',
      'Element',
    ].includes(head) ||
    GRAMMAR_CONSTRUCTS.has(head)
  )
    type = parseTypeString(ce, expected);
  else if (ARITHMETIC_HEADS.has(head)) {
    // `1 + ▮` admits a list of numbers too (`1 + [1, 2]`), and a quantity.
    type = parseTypeString(ce, expected);
    broadcast = true;
  } else if (head === 'NamedArgument') {
    const named = namedParameterAt(context, k);
    type = named?.admitted ?? parseTypeString(ce, expected);
    broadcast = named?.broadcastable ?? false;
  } else if (context.visible.get(head)?.kind === 'function') {
    type = parseTypeString(ce, expected);
  } else {
    const library = libraryParameterAt(context, k);
    if (library === undefined) type = parseTypeString(ce, expected);
    else {
      type = library.parameter;
      const { signature } = library;
      if (signature.typeParams !== undefined) {
        const bindings: Record<string, Type> = {};
        // The operands, and the piped value at its slot.
        const args = operands(parent).map((arg, j) => ({
          arg: arg as MathJsonExpression | null,
          slot: slotOfOperand(j, library.topic),
          hole: j === context.indices[k],
        }));
        if (library.topic !== undefined)
          args.push({
            arg: operand(context.nodes[k - 2], 1),
            slot: library.topic,
            hole: false,
          });
        args.forEach(({ arg, slot, hole }) => {
          if (hole) return;
          const param = parameterAt(signature, slot);
          const argType = staticTypeOf(context, arg);
          if (param === undefined || argType === undefined) return;
          if (typeof param !== 'object') return;
          if (param.kind === 'variable') bindings[param.name] ??= argType;
          else if (
            (param.kind === 'collection' ||
              param.kind === 'indexed_collection' ||
              param.kind === 'list' ||
              param.kind === 'set') &&
            typeof param.elements === 'object' &&
            param.elements.kind === 'variable'
          ) {
            const element = collectionElementType(argType);
            if (element !== undefined)
              bindings[param.elements.name] ??= element;
          }
        });
        for (const p of signature.typeParams) bindings[p.name] ??= 'unknown';
        type = substituteTypeVariables(type, bindings);
      }
      broadcast = isBroadcastable(ce, library.name);
    }
  }
  if (type === undefined) return undefined;
  return broadcast && !isFunctionType(type)
    ? { kind: 'broadcastable', elements: type }
    : type;
}

/** Whether a library operator maps over a list argument. */
function isBroadcastable(ce: ComputeEngine, name: string): boolean {
  const def = ce.lookupDefinition(name);
  return isOperatorDef(def) && def.operator._mapsEveryOperand;
}

/** Whether a type is `function` or a signature (an overload set, a union of
 * signatures), also through a transparent alias. */
function isFunctionType(type: Type): boolean {
  const t = resolveTypeAlias(type);
  return t === 'function' || signatureArms(t) !== undefined;
}

/** Whether a position that admits `type` expects a function value, where a
 * call of a name cannot fit: a function type, or a union of function types
 * and `nothing` (`((real) -> real) | nothing`). An alias is unfolded, also
 * one that only the source declares (`type F = (real) -> real`). */
function expectsFunction(context: Context, type: Type): boolean {
  const unfold = (t: Type): Type => {
    for (let i = 0; i < 16; i += 1) {
      t = resolveTypeAlias(t);
      if (
        typeof t !== 'object' ||
        t.kind !== 'reference' ||
        t.def !== undefined
      )
        break;
      const declared = context.sourceTypes.get(t.name);
      const body =
        declared?.kind === 'alias'
          ? parseSourceType(context.ce, declared.body, context.typeNames)
          : undefined;
      if (body === undefined) break;
      t = body;
    }
    return t;
  };
  let t = unfold(type);
  // A broadcastable parameter admits a list of the type too, which a call of
  // a function name does not give either.
  if (typeof t === 'object' && t.kind === 'broadcastable')
    t = unfold(t.elements);
  if (isFunctionType(t)) return true;
  if (typeof t !== 'object' || t.kind !== 'union') return false;
  const arms = t.types.map(unfold);
  return (
    arms.some(isFunctionType) &&
    arms.every((arm) => isFunctionType(arm) || arm === 'nothing')
  );
}

/** The arms of a union that are function types when the union has other
 * arms too (`function | nothing`); `undefined` otherwise. A value of the
 * union fits one of its arms. */
function functionArmsOf(type: Type): Type[] | undefined {
  if (
    typeof type !== 'object' ||
    type.kind !== 'union' ||
    signatureArms(type) !== undefined
  )
    return undefined;
  const arms = type.types.map(resolveTypeAlias).filter(isFunctionType);
  return arms.length > 0 ? arms : undefined;
}

/**
 * The static type of an expression of the source, when the source gives it
 * simply: a literal (`5` is `integer`, `[1, 2]` is `vector<integer^2>`), a
 * name of the source with a type (`declarationDetail`), a call of a library
 * function with one signature that is not generic and does not map over its
 * arguments. `undefined` otherwise.
 */
function staticTypeOf(
  context: Context,
  node: MathJsonExpression | null
): Type | undefined {
  const { ce } = context;
  if (node === null) return undefined;
  if (isLiteral(node)) {
    const text = literalTypeText(ce, node, true);
    return text === undefined ? undefined : parseTypeString(ce, text);
  }
  const name = symbol(node);
  if (name !== null) {
    const group = context.visible.get(name);
    if (group === undefined || group.kind === 'function') return undefined;
    const { type } = declarationDetail(
      ce,
      declarationOf(group, context.declarations),
      context.text,
      context.typeNames
    );
    return type === undefined ? undefined : parseTypeString(ce, type);
  }
  const head = operator(node);
  if (head === '' || context.visible.has(head)) return undefined;
  // A call that can reach a protocol member has the result of the
  // dispatcher of the member, which is not known.
  const library = calleeNameOfCall(context, node, 'member');
  const signature =
    library === undefined
      ? undefined
      : ce.operatorInfo(library)?.signature?.type;
  if (
    library === undefined ||
    typeof signature !== 'object' ||
    signature.kind !== 'signature' ||
    signature.typeParams !== undefined ||
    isBroadcastable(ce, library)
  )
    return undefined;
  return signature.result;
}

/** The arithmetic operators whose value is a number or a tensor of numbers
 * when every operand is one (`isNumeric`). */
const ARITHMETIC_HEADS: ReadonlySet<string> = new Set([
  'Add',
  'Subtract',
  'Multiply',
  'Divide',
  'Negate',
  'Power',
]);

/** Whether the value of `node` is a number or a tensor of numbers
 * (`matrix`, `list<integer>`), by its static type or, for an arithmetic
 * operator (`a + b`), by its operands. A tuple of numbers is not. */
function isNumeric(context: Context, node: MathJsonExpression | null): boolean {
  const { ce } = context;
  const type = staticTypeOf(context, node);
  if (type !== undefined) {
    const tensor = parseTypeString(ce, 'tensor<number>');
    return (
      subtypeOf(ce, type, 'number') === true ||
      (tensor !== undefined && subtypeOf(ce, type, tensor) === true)
    );
  }
  const ops = operands(node);
  return (
    ARITHMETIC_HEADS.has(operator(node)) &&
    ops.length > 0 &&
    ops.every((op) => isNumeric(context, op))
  );
}

/** A member of a value, an item after `.`: a field of a record or of an
 * `object` type, a named element of a tuple, or a property or a function of
 * a protocol that the type of the value conforms to. `type` is the type of
 * a read and `result` the result of a call of a function, `undefined` when
 * not known; `arity` is the number of parameters of a function after the
 * receiver, `undefined` when not known. */
type Member =
  | {
      kind: 'field';
      name: string;
      type: Type | undefined;
      detail: string;
      /** A protocol property listed in place of a protocol function of the
       * same name: `x.name()` calls the function, not the property's value,
       * so the call has no type here. */
      noCall?: true;
      /** The documentation of a protocol property (its `///` comment). */
      description?: string;
    }
  | {
      kind: 'function';
      name: string;
      result: Type | undefined;
      arity: number | undefined;
      /** The required parameters after the receiver, for a snippet:
       * `undefined` when the signature is not known. */
      required: Parameter[] | undefined;
      detail: string;
      /** The signature of the function, the receiver first, when known. */
      signature?: FunctionSignature;
      /** The documentation of a protocol function (its `///` comment). */
      description?: string;
    };

/**
 * The type of the receiver of a member (the expression before `.`): the
 * declared or literal type of a name of the source, which may be a type of
 * the source, the type of a member of a receiver (`a.b`, `a.f()`), else
 * `staticTypeOf`.
 */
export function receiverTypeOf(
  context: Context,
  node: MathJsonExpression | null
): Type | undefined {
  const head = operator(node);
  if (head === 'Field' || head === 'MemberCall') {
    const base = receiverTypeOf(context, operand(node, 1));
    const name = stringValue(operand(node, 2));
    if (base === undefined || name === null) return undefined;
    // A function member is reached by a call only (`c.area` is an error).
    const member = membersOf(context, base).find((m) => m.name === name);
    if (member === undefined) return undefined;
    if (member.kind === 'function')
      return head === 'MemberCall' ? member.result : undefined;
    if (head === 'Field') return member.type;
    if (member.noCall) return undefined;
    // A call of a field that holds a function (`r.make()`): its result.
    const signature =
      member.type === undefined ? undefined : resolveTypeAlias(member.type);
    return typeof signature === 'object' && signature.kind === 'signature'
      ? signature.result
      : undefined;
  }
  const name = symbol(node);
  if (name !== null) {
    const group = context.visible.get(name);
    if (group === undefined || group.kind === 'function') return undefined;
    const declaration = declarationOf(group, context.declarations);
    // A value made by the constructor of a nominal type of the source
    // (`let c = Circle(1)`) has that type.
    if (declaration?.kind === 'call') {
      const { callee } = declaration;
      const binding = context.visible.get(callee);
      if (
        context.sourceTypes.get(callee)?.kind === 'nominal' &&
        (binding === undefined || binding.kind === 'type')
      )
        return parseSourceType(context.ce, callee, context.typeNames);
      // A value made by a function that the engine defines (a prelude's
      // `let c = circle(…)`, the library's `let r = sqrt(2)`) has the
      // declared result type of the function.
      if (binding !== undefined) return undefined;
      const engineName = libraryCalleeName(context.ce, callee) ?? callee;
      const signature = context.ce.operatorInfo(engineName)?.signature?.type;
      const result =
        typeof signature === 'object' && signature.kind === 'signature'
          ? signature.result
          : undefined;
      // A function that maps over a list has a result of another shape
      // than its signature's (`Sin([1, 2])`). A result with type variables
      // (`Pair`: `tuple<T, U>`) depends on the arguments: not known here.
      return result === undefined ||
        hasFreeTypeVariables(result) ||
        result === 'unknown' ||
        result === 'any' ||
        result === 'expression' ||
        (isBroadcastable(context.ce, engineName) &&
          !declaration.scalarArguments)
        ? undefined
        : result;
    }
    const { type } = declarationDetail(
      context.ce,
      declaration,
      context.text,
      context.typeNames
    );
    return type === undefined
      ? undefined
      : parseSourceType(context.ce, type, context.typeNames);
  }
  // A value made in place by the constructor of a nominal type of the
  // source (`Circle(1).area()`) has that type.
  if (context.sourceTypes.get(head)?.kind === 'nominal') {
    const binding = context.visible.get(head);
    if (binding === undefined || binding.kind === 'type')
      return parseSourceType(context.ce, head, context.typeNames);
  }
  return staticTypeOf(context, node);
}

/** The body of a reference to a type that the source declares and the
 * engine does not know: the declared body, or the payload of a variant of a
 * sum type of the source (`square(s: number)` is `tuple<s: number>`). */
function sourceTypeBody(context: Context, type: Type): Type | undefined {
  if (typeof type !== 'object' || type.kind !== 'reference') return undefined;
  if (type.def !== undefined) return undefined;
  const declared = context.sourceTypes.get(type.name);
  if (declared === undefined) {
    const payload = sourceVariantPayload(context.sourceTypes, type.name);
    return payload?.length === 1
      ? parseSourceType(context.ce, payload[0], context.typeNames)
      : undefined;
  }
  if (declared.kind === 'sum') return undefined;
  // Only the body of a nominal type may be an `object{…}` layout.
  return parseSourceType(
    context.ce,
    declared.body,
    context.typeNames,
    declared.kind === 'nominal' ? { allowObjectType: true } : undefined
  );
}

/** The payload of a variant of a sum type of the source, `undefined` when
 * `name` is not one (a variant known only from the `sumVariants` option has
 * no payload here). A payload of several fields is one tuple type string. */
function sourceVariantPayload(
  sourceTypes: ReadonlyMap<string, SourceType>,
  name: string
): string[] | undefined {
  for (const declared of sourceTypes.values())
    if (declared.kind === 'sum')
      for (const variant of declared.variants)
        if (variant.name === name && variant.payload !== undefined)
          return variant.payload;
  return undefined;
}

/**
 * The layout of a value of type `type`: its body through the aliases and
 * the nominal types of the source and of the engine (`body`), the names of
 * the type along its transparent aliases up to and including the first
 * nominal type (`names`), and the type that a conformance names
 * (`identity`): the type at the last of these names, which is the body of
 * a chain of transparent aliases.
 */
function layoutOf(
  context: Context,
  type: Type
): { body: Type; names: Set<string>; identity: Type } {
  const names = new Set<string>([typeToString(type)]);
  let identity: Type = type;
  let nominal = false;
  let body: Type = type;
  for (let i = 0; i < 16; i += 1) {
    body = resolveTypeAlias(body);
    if (!nominal) identity = body;
    if (typeof body !== 'object' || body.kind !== 'reference') break;
    if (!nominal) names.add(body.name);
    if (
      !(body.def !== undefined
        ? body.alias
        : context.sourceTypes.get(body.name)?.kind === 'alias')
    )
      nominal = true;
    const next =
      body.def !== undefined
        ? resolveTypeReference(body)
        : sourceTypeBody(context, body);
    if (next === undefined) break;
    body = next;
  }
  return { body, names, identity };
}

/**
 * The fields of a record literal whose expected type is `type`, in the
 * order of the type: those of a record type, through the transparent
 * aliases (`identity` of `layoutOf`). `undefined` for any other type: a
 * nominal type, whose body may be a record or an `object{…}` layout, does
 * not admit a literal (`const r: P = {x -> 1}` is `incompatible-type`).
 */
function recordFieldsOf(
  context: Context,
  type: Type | undefined
): { name: string; type: Type; optional: boolean }[] | undefined {
  if (type === undefined) return undefined;
  const { identity } = layoutOf(context, type);
  if (typeof identity !== 'object' || identity.kind !== 'record')
    return undefined;
  return Object.entries(identity.elements).map(([name, t]) => ({
    name,
    type: t,
    optional: isOptionalField(identity, name),
  }));
}

/**
 * The members of a value of type `type`, fields first: the fields of a
 * record or of an `object` type, the named elements of a tuple, through an
 * alias or a nominal type of the source or of the engine; then the
 * properties and the functions of the protocols the type conforms to. A
 * field hides a protocol member of the same name (`c.area()` reads a field
 * `area` first). A function member leaves out its receiver: `c.scale(2)` is
 * `scale(c, 2)`.
 *
 * The conformances are those of the source (`type T is P`, with the parents
 * of `P`), to a protocol of the source or of the engine, and those that the
 * engine holds for a type that it knows (a host declaration). A conformance
 * of the source applies through a transparent alias and to a subtype, not
 * through a nominal type (`type Wrapped = Circle` does not conform as
 * `Circle` does); a conformance to a sum type applies to each of its
 * variants. A conditional conformance (`type list<T> is P where T: number`)
 * applies when the receiver matches its head and the argument satisfies the
 * clause, as the engine decides it; a clause that names a protocol holds
 * when an unconditional conformance to that protocol covers the argument
 * (a conditional one is not followed, and gives no member).
 *
 * A member is listed only when exactly one protocol declares it among the
 * protocols of the conformances that apply, even where the engine
 * dispatches to the more specific one (`type number is A` and `type integer
 * is B`, both declaring `f`: an `integer` lists no `f`). The properties and
 * the functions are counted apart, as the engine resolves a read and a call
 * apart; a name listed as both is listed as the property, which a `.` with
 * no parentheses reads.
 */
function membersOf(context: Context, type: Type): Member[] {
  const { ce } = context;
  const members: Member[] = [];
  const seen = new Set<string>();
  const add = (member: Member) => {
    if (seen.has(member.name)) return;
    seen.add(member.name);
    members.push(member);
  };

  const { body, names, identity } = layoutOf(context, type);
  if (typeof body === 'object') {
    if (body.kind === 'record' || body.kind === 'object')
      for (const [name, t] of Object.entries(body.elements))
        add({ kind: 'field', name, type: t, detail: typeToString(t) });
    else if (body.kind === 'tuple')
      for (const element of body.elements)
        if (element.name !== undefined)
          add({
            kind: 'field',
            name: element.name,
            type: element.type,
            detail: typeToString(element.type),
          });
  }

  // The built-in members of a color (`c.r`, `c.matches(d, tol)`), also
  // through an alias of the source. They are listed before the protocol
  // members, which they win over. A nominal type defined as `color` is
  // another type and has none of them.
  if (identity === 'color')
    for (const [name, member] of COLOR_MEMBERS) {
      if (member.kind === 'field') {
        add({
          kind: 'field',
          name,
          type: member.type,
          detail: member.type,
          description: member.description,
        });
        continue;
      }
      const rest = colorFunctionMemberSignature(name);
      if (rest === undefined) continue;
      add({
        kind: 'function',
        name,
        result: rest.result,
        arity: rest.args?.length ?? 0,
        required: parametersOf(rest),
        detail: typeToString(rest),
        signature: {
          ...rest,
          args: [{ name: 'color', type: 'color' }, ...(rest.args ?? [])],
        },
        description: member.description,
      });
    }

  // `Self` in a requirement is the type of the receiver.
  const self = typeToString(type);
  const addRequirement = (name: string, requirement: ProtocolMember) => {
    const described =
      requirement.description === undefined
        ? {}
        : { description: requirement.description };
    if (requirement.kind !== 'function') {
      const text = requirement.type.replace(/\bSelf\b/g, self);
      add({
        kind: 'field',
        name,
        type: parseSourceType(ce, text, context.typeNames),
        detail: text,
        ...described,
      });
      return;
    }
    const text = requirement.signature.replace(/\bSelf\b/g, self);
    const signature = parseSourceType(ce, text, context.typeNames);
    if (
      typeof signature !== 'object' ||
      signature.kind !== 'signature' ||
      (signature.args?.length ?? 0) === 0
    ) {
      add({
        kind: 'function',
        name,
        result: undefined,
        arity: undefined,
        required: undefined,
        detail: text,
        ...described,
      });
      return;
    }
    const rest: FunctionSignature = {
      ...signature,
      args: signature.args!.slice(1),
    };
    add({
      kind: 'function',
      name,
      result: signature.result,
      arity:
        rest.args!.length +
        (rest.optArgs?.length ?? 0) +
        (rest.variadicArg === undefined ? 0 : 1),
      required: parametersOf(rest),
      detail: typeToString(rest),
      signature,
      ...described,
    });
  };

  // The protocols and the conformances of the source.
  const protocols = new Map<
    string,
    { members: [string, ProtocolMember][]; parents: string[] }
  >();
  const conformances: {
    target: string;
    protocols: string[];
    where: string | undefined;
  }[] = [];
  for (const statement of operands(context.ast)) {
    const head = operator(statement);
    if (head === 'DeclareProtocol') {
      const name = symbol(operand(statement, 1));
      if (name === null) continue;
      const requirements: [string, ProtocolMember][] = [];
      const docs = protocolDocumentation(statement).members;
      for (const kv of operands(operand(statement, 2))) {
        const member = symbol(operand(kv, 1));
        const kind = stringValue(operand(operand(kv, 2), 1));
        const text = stringValue(operand(operand(kv, 2), 2));
        if (member === null || text === null) continue;
        const doc = docs.get(member);
        const described = doc === undefined ? {} : { description: doc };
        if (kind === 'function')
          requirements.push([member, { kind, signature: text, ...described }]);
        else if (kind === 'readonly' || kind === 'readwrite')
          requirements.push([member, { kind, type: text, ...described }]);
      }
      protocols.set(name, {
        members: requirements,
        parents: operands(operand(statement, 3))
          .map(symbol)
          .filter((p) => p !== null),
      });
    } else if (head === 'DeclareConformance') {
      const target = stringValue(operand(statement, 1));
      if (target !== null)
        conformances.push({
          target,
          protocols: operands(operand(statement, 2))
            .map(symbol)
            .filter((p) => p !== null),
          where: stringValue(operand(statement, 3)) ?? undefined,
        });
    }
  }
  // Whether an unconditional conformance to `protocol` covers `type`: one
  // of the source, to `protocol` or to a protocol that extends it, or one
  // that the engine holds. A conditional conformance is not followed.
  const extendsProtocol = (
    name: string,
    protocol: string,
    depth = 0
  ): boolean =>
    name === protocol ||
    (depth < 16 &&
      (
        protocols.get(name)?.parents ??
        lookupRecord(ce._protocolRegistry, name, ce)?.extends ??
        []
      ).some((parent) => extendsProtocol(parent, protocol, depth + 1)));
  const covers = (type: Type, protocol: string): boolean => {
    const text = typeToString(type);
    for (const conformance of conformances) {
      if (conformance.where !== undefined) continue;
      if (!conformance.protocols.some((p) => extendsProtocol(p, protocol)))
        continue;
      if (conformance.target === text) return true;
      const sum = context.sourceTypes.get(conformance.target);
      if (
        sum?.kind === 'sum' &&
        sum.variants.some((variant) => variant.name === text)
      )
        return true;
      const t = parseTypeString(ce, conformance.target);
      if (t !== undefined && subtypeOf(ce, type, t) === true) return true;
    }
    if (protocols.has(protocol)) return false;
    const record = lookupRecord(ce._protocolRegistry, protocol, ce);
    return (record === undefined ? [] : protocolEdges(record, ce)).some(
      (edge) =>
        edge.where === undefined && subtypeOf(ce, type, edge.target) === true
    );
  };
  // Whether a conformance of the source applies to the receiver.
  const conformsTo = (target: string, where: string | undefined): boolean => {
    if (where === undefined) {
      if (names.has(target)) return true;
      const sum = context.sourceTypes.get(target);
      if (
        sum?.kind === 'sum' &&
        sum.variants.some((variant) => names.has(variant.name))
      )
        return true;
      const engine = parseTypeString(ce, target);
      return engine !== undefined && subtypeOf(ce, identity, engine) === true;
    }
    // The head and the clause, parsed as the engine does (a carrier
    // signature binds the variables of the head).
    const carrier = parseSourceType(
      ce,
      `(self: ${target}) -> nothing ${where}`,
      context.typeNames
    );
    if (
      typeof carrier !== 'object' ||
      carrier.kind !== 'signature' ||
      carrier.args?.[0] === undefined ||
      carrier.typeParams === undefined
    )
      return false;
    try {
      return (
        conditionalTargetInstance(
          carrier.args[0].type,
          carrier.typeParams,
          identity,
          covers
        ) !== null
      );
    } catch {
      return false;
    }
  };
  // The properties and the functions by name, with the protocols that
  // declare each one and their requirement.
  const properties = new Map<string, Map<string, ProtocolMember>>();
  const functions = new Map<string, Map<string, ProtocolMember>>();
  const require = (
    protocol: string,
    name: string,
    requirement: ProtocolMember
  ) => {
    const byName = requirement.kind === 'function' ? functions : properties;
    const owners = byName.get(name) ?? new Map<string, ProtocolMember>();
    owners.set(protocol, requirement);
    byName.set(name, owners);
  };
  const visit = (protocol: string, visited: Set<string>) => {
    if (visited.has(protocol)) return;
    visited.add(protocol);
    const declared = protocols.get(protocol);
    const record =
      declared === undefined
        ? lookupRecord(ce._protocolRegistry, protocol, ce)
        : undefined;
    for (const [name, requirement] of declared?.members ??
      Object.entries(record?.members ?? {}))
      require(protocol, name, requirement);
    for (const parent of declared?.parents ?? record?.extends ?? [])
      visit(parent, visited);
  };
  for (const conformance of conformances) {
    if (!conformsTo(conformance.target, conformance.where)) continue;
    const visited = new Set<string>();
    for (const protocol of conformance.protocols) visit(protocol, visited);
  }

  // The conformances that the engine holds, for a type that it knows. Here
  // the engine's dispatch gives the owners of a function
  // (`protocolFunctionMemberOwners` keeps the most specific edges only), so
  // a member that the same declarations in the source leave out can be
  // listed: the engine's answer is the call's real dispatch.
  if (parseTypeString(ce, typeToString(identity)) !== undefined)
    for (const record of Object.values(ce._protocolRegistry)) {
      if (protocols.has(record.name)) continue;
      for (const [name, requirement] of Object.entries(record.members)) {
        try {
          const applies =
            requirement.kind === 'function'
              ? protocolFunctionMemberOwners(ce, identity, name).includes(
                  record.name
                )
              : !['error', 'unknown', undefined].includes(
                  protocolPropertyTypeOfReceiver(ce, identity, name, record) as
                    string | undefined
                );
          if (applies) require(record.name, name, requirement);
        } catch {
          // A type that the engine cannot compare: no member.
        }
      }
    }
  // The properties first: `add` keeps the first member of a name.
  for (const byName of [properties, functions])
    for (const [name, owners] of byName)
      if (owners.size === 1) addRequirement(name, [...owners.values()][0]);
  for (const member of members)
    if (
      member.kind === 'field' &&
      functions.has(member.name) &&
      properties.has(member.name)
    )
      member.noCall = true;
  return members;
}

/** Whether a node is a literal whose type the engine gives: a number, a
 * string, `true`, `false`, or a list of these that is not empty. */
function isLiteral(node: MathJsonExpression | null): boolean {
  if (typeof node === 'number' || isNumberNode(node)) return true;
  if (typeof node === 'object' && node !== null && 'str' in node) return true;
  const name = symbol(node);
  if (name === 'True' || name === 'False') return true;
  if (operator(node) !== 'List') return false;
  const elements = operands(node);
  return elements.length > 0 && elements.every(isLiteral);
}

function isNumberNode(node: MathJsonExpression | null): boolean {
  return typeof node === 'object' && node !== null && 'num' in node;
}

/** The type of a literal, as the engine types the value of a declaration
 * with no type: a `const` takes the type of the value with its literal
 * values widened (`5` is `integer`, `[1, 2]` is `vector<integer^2>`), a
 * `let` the wider type of a local (`number`, `list<number>`), which a later
 * assignment keeps. */
function literalTypeText(
  ce: ComputeEngine,
  value: MathJsonExpression,
  constant: boolean
): string | undefined {
  try {
    const type = ce.expr(value).type.type;
    return typeToString(
      constant ? widenValueTypes(type) : widenLocalType(ce, type)
    );
  } catch {
    return undefined;
  }
}

/** The likely values of a type, as source text. */
function likelyValues(
  context: Context,
  typeString: string,
  depth: number
): string[] {
  if (depth > 3) return [];
  const declared = context.sourceTypes.get(typeString);
  if (declared !== undefined) {
    if (declared.kind === 'sum') {
      const values: string[] = [];
      for (const variant of declared.variants) {
        // A variant is a call, also when it has no payload: `green()`.
        // A variant with an unknown payload has no likely value.
        if (variant.payload === undefined) continue;
        // A payload of several fields is one tuple type string, and the
        // constructor takes one argument per field: `pair(0, "")`.
        const payload = variant.payload.flatMap((p) => {
          const t = parseTypeString(context.ce, p);
          return typeof t === 'object' && t.kind === 'tuple'
            ? t.elements.map((e) => typeToString(e.type))
            : [p];
        });
        const args = payload.map((p) => likelyValues(context, p, depth + 1)[0]);
        if (args.every((a) => a !== undefined))
          values.push(`${variant.name}(${args.join(', ')})`);
      }
      return values;
    }
    if (declared.kind === 'alias')
      return likelyValues(context, declared.body, depth + 1);
    // A nominal tuple type is built by its constructor; a nominal record
    // type has none until the source writes one.
    const body = parseTypeString(context.ce, declared.body);
    if (typeof body !== 'object' || body.kind !== 'tuple') return [];
    const args = body.elements.map(
      (e) => likelyValues(context, typeToString(e.type), depth + 1)[0]
    );
    return args.every((a) => a !== undefined)
      ? [`${typeString}(${args.join(', ')})`]
      : [];
  }
  const type = parseTypeString(context.ce, typeString);
  return type === undefined ? [] : valuesOfType(context, type, depth);
}

function valuesOfType(context: Context, type: Type, depth: number): string[] {
  const { ce } = context;
  if (type === 'boolean') return ['true', 'false'];
  if (type === 'string') return ['""'];
  // An empty list, unless the type fixes a size (`vector<integer^3>`).
  const emptyList = (t: Type) =>
    ce.type('list<never>').matches(ce.type(t)) ? ['[]'] : [];
  if (type === 'list') return emptyList(type);
  if (typeof type === 'string' || type.kind === 'numeric') {
    // A numeric type that holds 0: `integer`, `real`, `number`, and a range
    // such as `integer<-5..5>`.
    return ce.number(0).type.matches(ce.type(type)) ? ['0'] : [];
  }
  if (type.kind === 'reference')
    return likelyValues(context, type.name, depth + 1);
  if (type.kind === 'union') {
    const values = type.types.flatMap((t) => valuesOfType(context, t, depth));
    return [...new Set(values)];
  }
  if (type.kind === 'list') return emptyList(type);
  if (type.kind === 'tuple') {
    const args = type.elements.map(
      (e) => valuesOfType(context, e.type, depth + 1)[0]
    );
    // `(0)` is a scalar and `()` does not parse: these arities use the
    // function form, as the serializer writes them.
    if (!args.every((a) => a !== undefined)) return [];
    return args.length < 2
      ? [`Tuple(${args.join(', ')})`]
      : [`(${args.join(', ')})`];
  }
  if (type.kind === 'record') {
    // A key that needs backticks is written as a string, as the serializer
    // writes it (`{"while" -> 0}`, `{"first-name" -> 0}`). The empty key has
    // no spelling: a dictionary refuses it.
    const fields = Object.entries(type.elements).map(([key, t]) => {
      const value = valuesOfType(context, t, depth + 1)[0];
      if (value === undefined || key === '') return undefined;
      if (escapeSymbol(key) === key) return `${key}: ${value}`;
      return `${serializeEpsil({ str: key })}: ${value}`;
    });
    return fields.every((f) => f !== undefined)
      ? [`{${fields.join(', ')}}`]
      : [];
  }
  return [];
}

/** A type string parsed by the engine, or `undefined` when it does not
 * parse (a type of the source that the engine does not know). */
export function parseTypeString(
  ce: ComputeEngine,
  text: string
): Type | undefined {
  try {
    return ce.type(text).type;
  } catch {
    return undefined;
  }
}

/** `type` through the aliases of the source that it names (`type alias F =
 * (x: real) -> real`), which `parseSourceType` gives as a reference with no
 * definition. A cycle of aliases stops at its first repeated name. */
export function unfoldSourceAliases(
  ce: ComputeEngine,
  type: Type | undefined,
  sourceTypes: ReadonlyMap<string, SourceType>,
  typeNames: ReadonlySet<string>
): Type | undefined {
  const seen = new Set<string>();
  while (typeof type === 'object' && type.kind === 'reference') {
    const declared = sourceTypes.get(type.name);
    if (declared?.kind !== 'alias' || seen.has(type.name)) break;
    seen.add(type.name);
    type = parseSourceType(ce, declared.body, typeNames);
  }
  return type;
}

/** A type of the source: parsed by the engine, or else with the names of
 * `typeNames` (the types the source declares and those of the `typeNames`
 * option, which the engine does not know) resolved to a reference by name,
 * as in the parser. A reference with type arguments (`Box<real>`) does not
 * parse: the reference does not record the type parameters. `options` are
 * those of `parseType` (`allowObjectType` for the body of a nominal type). */
export function parseSourceType(
  ce: ComputeEngine,
  text: string,
  typeNames: ReadonlySet<string>,
  options?: ParseTypeOptions
): Type | undefined {
  const type = parseTypeString(ce, text);
  if (type !== undefined || (typeNames.size === 0 && options === undefined))
    return type;
  try {
    return parseType(
      text,
      {
        get names(): string[] {
          return [...typeNames];
        },
        forward: () => undefined,
        resolve: (name) =>
          typeNames.has(name)
            ? { kind: 'reference', name, alias: false, def: undefined }
            : undefined,
      },
      undefined,
      options
    );
  } catch {
    return undefined;
  }
}

const FIT_ORDER: Readonly<Record<Fit, number>> = {
  match: 0,
  maybe: 1,
  never: 2,
};

const worstFit = (a: Fit, b: Fit): Fit =>
  FIT_ORDER[a] >= FIT_ORDER[b] ? a : b;
const bestFit = (a: Fit, b: Fit): Fit => (FIT_ORDER[a] <= FIT_ORDER[b] ? a : b);

/** Whether `a` is a subtype of `b`; `undefined` when the engine cannot
 * tell (a type it does not know). */
function subtypeOf(ce: ComputeEngine, a: Type, b: Type): boolean | undefined {
  try {
    return ce.type(a).matches(ce.type(b));
  } catch {
    return undefined;
  }
}

/** Whether a value can be of both types; `undefined` when the engine cannot
 * tell. */
function typesMayOverlap(a: Type, b: Type): boolean | undefined {
  try {
    return typesOverlap(a, b);
  } catch {
    return undefined;
  }
}

/** The list of `type`, mapped over by a broadcast call, or `type` itself
 * for a function type. */
function broadcastOf(type: Type): Type {
  return isFunctionType(type)
    ? type
    : { kind: 'broadcastable', elements: type };
}

/**
 * How a value of type `type` fits the type `expected`: `'match'` when it is
 * a subtype, `'never'` when no value has both types, `'maybe'` otherwise (a
 * broader type such as `value`, a union with an arm that fits, an overlap of
 * two numeric ranges) and when the engine cannot tell. Where a number is
 * expected, the non-finite values of `type` (NaN, the infinities) do not
 * count against `'match'` (`finitePart`): `number` matches `complex`. A
 * function type where a function is expected is judged by its signature
 * (`fitOfCallable`), also where a union expects a function in one of its arms
 * (`function | nothing`). A transparent alias is unfolded. A tuple where a
 * broadcast call expects `broadcastable<T>` is `'maybe'` at worst, unless
 * `tupleBroadcast` is `false`. The other `options` are those of
 * `fitOfFunction`.
 */
function fitValue(
  ce: ComputeEngine,
  type: Type,
  expected: Type,
  options?: { pipe?: boolean; openArity?: boolean; tupleBroadcast?: boolean }
): Fit {
  type = resolveTypeAlias(type);
  if (options?.pipe && subtypeOf(ce, type, RULE_STAGE_TYPE) === true)
    return 'match';
  expected = resolveTypeAlias(expected);
  const arms = signatureArms(type);
  const mixed = arms !== undefined && functionArmsOf(expected) !== undefined;
  if (arms !== undefined && signatureArms(expected) !== undefined)
    return fitOfFunction(ce, arms.map(callableOf), false, expected, {
      ...options,
      union: typeof type === 'object' && type.kind === 'union',
    });
  let subtype = subtypeOf(ce, type, expected);
  if (subtype === false && typesMayOverlap(expected, 'complex') === true) {
    const finite = finitePart(ce, type);
    if (
      finite !== undefined &&
      finite !== ALIAS_CYCLE &&
      subtypeOf(ce, finite, expected) === true
    )
      subtype = true;
  }
  let fit: Fit =
    subtype === undefined
      ? 'maybe'
      : subtype
        ? 'match'
        : typesMayOverlap(type, expected) === false
          ? 'never'
          : 'maybe';
  // The point arithmetic takes a tuple where its signature shows
  // `broadcastable<T>` (`2 * (1, 2)`), and no function maps over a tuple
  // (`sin((1, 2))` is an error): the expected type does not say which head
  // it is for, so a tuple may fit. `tupleBroadcast` is `false` for the body
  // of a type of the source, which is not mapped over.
  if (
    fit === 'never' &&
    options?.tupleBroadcast !== false &&
    typeof expected === 'object' &&
    expected.kind === 'broadcastable' &&
    hasTupleArm(type)
  )
    fit = 'maybe';
  if (!mixed) return fit;
  return bestFit(
    fit,
    fitOfFunction(ce, arms.map(callableOf), false, expected, {
      ...options,
      union: typeof type === 'object' && type.kind === 'union',
    })
  );
}

/** The non-finite values: NaN and the infinities (`+oo`, `-oo`, `~oo`). */
const NON_FINITE_TYPE: Type = { kind: 'union', types: ['nan', 'infinity'] };

/** The result of `finitePart` when a transparent alias reaches itself. */
const ALIAS_CYCLE = Symbol('alias cycle');

/**
 * `type` without its non-finite values (NaN, the infinities), for the fit
 * of a value where a number is expected: a scalar arm with only non-finite
 * values is dropped, a numeric arm that holds some is narrowed to `complex`
 * (`number` is `complex`, `real | +oo` is `real`). The elements of a list or
 * of a `broadcastable` are narrowed too, for a broadcastable expected type
 * (`sin(`): a collection arm keeps its shape, unchanged when its elements
 * have no finite part (`real | list<nan>` stays so). `undefined` when every
 * value is non-finite. `ALIAS_CYCLE` when a transparent alias reaches
 * itself on the descent: the caller keeps the plain result.
 */
function finitePart(
  ce: ComputeEngine,
  type: Type,
  seen: AliasDescent = undefined
): Type | undefined | typeof ALIAS_CYCLE {
  const unfolded = unfoldAliasOnDescent(type, seen);
  if (unfolded === undefined) return ALIAS_CYCLE;
  const t = unfolded.type;
  seen = unfolded.seen;
  if (subtypeOf(ce, t, NON_FINITE_TYPE) === true) return undefined;
  if (typeof t === 'object') {
    if (t.kind === 'union') {
      const arms: Type[] = [];
      for (const arm of t.types) {
        const finite = finitePart(ce, arm, seen);
        if (finite === ALIAS_CYCLE) return ALIAS_CYCLE;
        if (finite !== undefined) arms.push(finite);
      }
      if (arms.length === 0) return undefined;
      return arms.length === 1 ? arms[0] : { kind: 'union', types: arms };
    }
    if (t.kind === 'broadcastable' || t.kind === 'list') {
      const elements = finitePart(ce, t.elements, descendIntoConstructor(seen));
      if (elements === ALIAS_CYCLE) return ALIAS_CYCLE;
      return elements === undefined ? t : { ...t, elements };
    }
  }
  if (
    subtypeOf(ce, t, 'number') === true &&
    typesMayOverlap(t, NON_FINITE_TYPE) === true
  )
    return narrow(t, 'complex');
  return t;
}

/** Whether a type is a tuple, or a union with a tuple arm, also through a
 * transparent alias. */
function hasTupleArm(type: Type): boolean {
  const t = resolveTypeAlias(type);
  if (t === 'tuple') return true;
  if (typeof t !== 'object') return false;
  if (t.kind === 'tuple') return true;
  return t.kind === 'union' && t.types.some(hasTupleArm);
}

/**
 * How a function name fits the type `expected`. `arms` are its signatures
 * (an overload set has several, a union of signatures is one of its arms),
 * `broadcast` whether it maps over a list argument, `union` whether `arms`
 * are the arms of a union, and `pipe` whether the name is at the right side
 * of `|>`.
 *
 * Where a function is expected (`expected` is a signature, a union or an
 * intersection of signatures, or `function`), the name is passed: its
 * signature is compared (`fitOfCallable`). An overload set fits by its best
 * arm; a union is `'match'` when every arm matches and `'never'` when every
 * arm is. Elsewhere the name is called, and its fit is that of the result of
 * a call: `'match'` when the result of every arm matches, `'never'` when the
 * result of no arm can fit, also as a list of a broadcast call. A union with
 * a function arm and other arms (`function | nothing`) takes the best of the
 * two. A transparent alias of `expected` is unfolded.
 *
 * A function whose result may be a function (or is not known) is not
 * `'never'` where a function is expected: the result of a call is passed
 * (`xs |> f(y)`, `filter(xs, mk(3))`). With `openArity` (a callback of a
 * library function that takes a variadic list of sources, `map(f, xs, ys)`),
 * the callback is called with one argument per source, of the type of its
 * source, not with the arguments of its declared signature: a function is
 * `'maybe'` at best, and `'never'` only for its effects or its result.
 */
function fitOfFunction(
  ce: ComputeEngine,
  arms: readonly Callable[],
  broadcast: boolean,
  expected: Type,
  options?: { union?: boolean; pipe?: boolean; openArity?: boolean }
): Fit {
  if (arms.length === 0) return 'maybe';
  expected = resolveTypeAlias(expected);
  if (expected === 'function') return 'match';
  const expectedArms = signatureArms(expected);
  if (expectedArms === undefined) {
    const fits = arms.map((arm) => {
      if (arm.result === undefined) return 'maybe';
      const fit = fitValue(ce, arm.result, expected);
      if (fit !== 'never') return fit;
      // A parameter whose type is unknown here may still map a list,
      // for example broadcastable<R> with R declared in the source.
      const mayMap =
        broadcast ||
        arm.params.some(
          (p) =>
            p === undefined ||
            (typeof p === 'object' && p.kind === 'broadcastable')
        );
      if (!mayMap) return fit;
      return fitValue(ce, broadcastOf(arm.result), expected) === 'never'
        ? 'never'
        : 'maybe';
    });
    const called = fitOfAll(fits);
    const functionArms = functionArmsOf(expected);
    if (functionArms === undefined) return called;
    return functionArms
      .map((arm) => fitOfFunction(ce, arms, broadcast, arm, options))
      .reduce(bestFit, called);
  }
  const fitOfArm = (x: FunctionSignature) => {
    const fits = arms.map((arm) => {
      const fit = fitOfCallable(
        ce,
        arm,
        broadcast,
        x,
        options?.pipe === true,
        options?.openArity === true
      );
      if (fit !== 'never') return fit;
      const result =
        arm.result === undefined ? undefined : resolveTypeAlias(arm.result);
      return result === undefined ||
        typesMayOverlap(result, 'function') !== false
        ? 'maybe'
        : 'never';
    });
    return options?.union === true ? fitOfAll(fits) : fits.reduce(bestFit);
  };
  const fits = expectedArms.map(fitOfArm);
  return typeof expected === 'object' && expected.kind === 'intersection'
    ? fits.reduce(worstFit)
    : fits.reduce(bestFit);
}

/** The fit of a value that may be any of several values with these fits:
 * `'match'` when they all match, `'never'` when none can. */
function fitOfAll(fits: readonly Fit[]): Fit {
  if (fits.every((f) => f === 'match')) return 'match';
  if (fits.every((f) => f === 'never')) return 'never';
  return 'maybe';
}

/**
 * How a function fits where a function of signature `x` is expected: it is
 * called with the arguments that `x` admits, so it must take the required
 * ones (with its optional and rest parameters), each of its parameters must
 * admit the argument of `x` (contravariant), its result must fit the result
 * of `x`, and its effects must be a subset of those of `x`. A function that
 * cannot take an optional or a variadic argument of `x`, or whose parameter
 * may not admit it, is `'maybe'`: the caller may never pass it. An argument
 * that a broadcast function maps over (a list of the parameter type) gives a
 * list as the result.
 *
 * At the right side of `|>` (`pipe`), the call takes more arguments than the
 * left side (`xs |> take(2)` is `take(xs, 2)`): a function that is
 * `'never'` by this comparison is `'maybe'` when one of its parameters may
 * admit the left side. With `openArity`, a function is `'maybe'` at best
 * (`fitOfFunction`).
 */
function fitOfCallable(
  ce: ComputeEngine,
  callable: Callable,
  broadcast: boolean,
  x: FunctionSignature,
  pipe = false,
  openArity = false
): Fit {
  const fit = fitOfCall(ce, callable, broadcast, x, openArity);
  if (fit !== 'never' || !pipe) return fit;
  const left = x.args?.[0]?.type ?? 'unknown';
  const admits = callable.params.some(
    (param) =>
      param === undefined ||
      typesMayOverlap(left, param) !== false ||
      (broadcast &&
        !isFunctionType(param) &&
        typesMayOverlap(left, broadcastOf(param)) !== false)
  );
  return admits ? 'maybe' : 'never';
}

/** The comparison of `fitOfCallable`, without the rule of `|>`. */
function fitOfCall(
  ce: ComputeEngine,
  callable: Callable,
  broadcast: boolean,
  x: FunctionSignature,
  openArity: boolean
): Fit {
  const { params } = callable;
  // The arguments that `x` may pass, in order: the required ones, the
  // optional ones, then one for the variadic ones.
  const variadicMin = x.variadicArg !== undefined && x.variadicMin === 1;
  const positions = [
    ...(x.args ?? []).map((a) => ({ type: a.type, optional: false })),
    ...(x.optArgs ?? []).map((a) => ({ type: a.type, optional: true })),
    ...(x.variadicArg === undefined
      ? []
      : [{ type: x.variadicArg.type, optional: !variadicMin }]),
  ];
  // The shortest call of `x`, and the longest (`Infinity` when variadic).
  const shortest = positions.filter((p) => !p.optional).length;
  const longest = x.variadicArg === undefined ? positions.length : Infinity;
  if (callable.required > longest && !openArity) return 'never';
  if (!callable.rest && shortest > params.length) return 'never';
  let fit: Fit = callable.required > longest ? 'maybe' : 'match';
  // A call of `x` that the function cannot take: too few arguments, or
  // more than it has parameters.
  if (callable.required > shortest) fit = 'maybe';
  if (!callable.rest && longest > params.length) fit = 'maybe';
  // The effects of the function must be a subset of those of `x`
  // (`isSubtype` of two signatures).
  if (callable.effects === null) {
    if (x.effects !== 'any') fit = 'maybe';
  } else if (!isEffectSubset(callable.effects, x.effects)) return 'never';
  let mapped = false;
  for (const [i, { type: argument, optional }] of positions.entries()) {
    if (i >= params.length && !callable.rest) break;
    let param = i < params.length ? params[i] : params[params.length - 1];
    if (param === undefined) {
      fit = worstFit(fit, 'maybe');
      continue;
    }
    if (subtypeOf(ce, argument, param) === true) continue;
    if (broadcast && !isFunctionType(param)) {
      param = broadcastOf(param);
      mapped = true;
      if (subtypeOf(ce, argument, param) === true) continue;
    }
    if (!optional && !openArity && typesMayOverlap(argument, param) === false)
      return 'never';
    fit = worstFit(fit, 'maybe');
  }
  // The variadic tail of `x` may fill the further parameters of the
  // function: each of them must admit it.
  if (x.variadicArg !== undefined)
    for (let i = positions.length; i < params.length; i++) {
      const param = params[i];
      if (
        param === undefined ||
        subtypeOf(ce, x.variadicArg.type, param) !== true
      )
        fit = worstFit(fit, 'maybe');
    }
  // With `openArity`, the number and the types of the arguments of a call
  // are not those of `x`: one per source, each of the type of its source.
  if (openArity) fit = worstFit(fit, 'maybe');
  if (callable.result === undefined) return worstFit(fit, 'maybe');
  const result = mapped ? broadcastOf(callable.result) : callable.result;
  return worstFit(fit, fitValue(ce, result, x.result));
}

/** A signature as a `Callable`. A type variable of a generic signature is
 * replaced by its bound (`any` when it has none): the widest type of a
 * parameter and of the result. */
function callableOf(signature: FunctionSignature): Callable {
  let s = signature;
  if (signature.typeParams !== undefined) {
    const { typeParams, ...rest } = signature;
    const bindings: Record<string, Type> = {};
    for (const p of typeParams)
      bindings[p.name] = p.bound ?? (p.kind === 'value' ? 'integer' : 'any');
    s = substituteTypeVariables(rest, bindings) as FunctionSignature;
  }
  const params: (Type | undefined)[] = [
    ...(s.args ?? []),
    ...(s.optArgs ?? []),
  ].map((e) => e.type);
  if (s.variadicArg !== undefined) params.push(s.variadicArg.type);
  return {
    params,
    required:
      (s.args?.length ?? 0) +
      (s.variadicArg !== undefined && s.variadicMin === 1 ? 1 : 0),
    rest: s.variadicArg !== undefined,
    result: s.result,
    effects: s.effects ?? [],
  };
}

/** A `function` of the source as a `Callable`. A parameter or a result with
 * no type, or with a type that the engine does not know, is not known; so
 * is the element of a rest parameter, and so are the effects when the
 * definition does not declare them (`function f(x) random -> real`). */
function sourceCallable(
  ce: ComputeEngine,
  declaration: Extract<Declaration, { kind: 'function' }>,
  text: string,
  typeNames: ReadonlySet<string>
): Callable {
  const { params, result } = functionSignatureParts(
    ce,
    declaration,
    text,
    typeNames
  );
  const types = params.map((p, i) =>
    p === undefined || (declaration.rest && i === params.length - 1)
      ? undefined
      : parseTypeString(ce, p)
  );
  return {
    params: types,
    required: params.filter(
      (_, i) =>
        !declaration.optional[i] &&
        !(declaration.rest && i === params.length - 1)
    ).length,
    rest: declaration.rest,
    result: result === undefined ? undefined : parseTypeString(ce, result),
    effects: fullSignature(ce, declaration, text, typeNames)?.effects ?? null,
  };
}

/** A parameter of a call, for a snippet: its name and its type, when they
 * are known. */
type Parameter = { name?: string; type?: string };

/** The characters that a snippet holds only in its field syntax, and the
 * line breaks. */
const SNIPPET_UNSAFE = /[{}$#\\\n\r\u2028\u2029]/;

/** The snippet of a call of `spelling` with the `required` parameters:
 * `undefined` when there is none. The default text of a field is the name of
 * the parameter, else its type, else `arg<n>`: a text that holds a
 * character of `SNIPPET_UNSAFE` is skipped. */
function callSnippet(
  spelling: string,
  required: readonly Parameter[]
): string | undefined {
  if (required.length === 0 || SNIPPET_UNSAFE.test(spelling)) return undefined;
  const safe = (text: string | undefined): text is string =>
    text !== undefined && text !== '' && !SNIPPET_UNSAFE.test(text);
  const fields = required.map(({ name, type }, i) => {
    const label = safe(name) ? name : safe(type) ? type : `arg${i + 1}`;
    return `\${${i + 1}:${label}}`;
  });
  return `${spelling}(${fields.join(', ')})\${0}`;
}

/** The required parameters of a signature. */
function parametersOf(signature: FunctionSignature): Parameter[] {
  return (signature.args ?? []).map((e) => ({
    ...(e.name === undefined ? {} : { name: e.name }),
    type: typeToString(e.type),
  }));
}

/** The required parameters of a library function, from its first signature.
 * An overload set whose signatures differ in the number of required
 * parameters has no single call to insert: `undefined`. The count agrees
 * after `|>` too then, since each signature loses the same first argument. */
function libraryParameters(entry: LibraryEntry): Parameter[] | undefined {
  const arms = entry.arms;
  if (arms === undefined || arms.length === 0) return undefined;
  const count = arms[0].args?.length ?? 0;
  if (arms.some((arm) => (arm.args?.length ?? 0) !== count)) return undefined;
  return parametersOf(arms[0]);
}

/** The required parameters of a `function` of the source: not those with a
 * default value, nor the rest parameter. A function defined several times
 * (clauses or overloads) has them from its first definition, and
 * `undefined` when its definitions differ in the number of required
 * parameters (as `libraryParameters`). */
function sourceParameters(
  ce: ComputeEngine,
  group: BindingGroup,
  declarations: Declarations,
  text: string,
  typeNames: ReadonlySet<string>
): Parameter[] | undefined {
  let first: Parameter[] | undefined;
  for (const occurrence of group.occurrences) {
    if (occurrence.role !== 'definition') continue;
    const declaration = declarations.get(occurrence.start);
    if (declaration?.kind !== 'function') continue;
    const { params } = functionSignatureParts(ce, declaration, text, typeNames);
    const required: Parameter[] = [];
    params.forEach((type, i) => {
      if (declaration.optional[i]) return;
      if (declaration.rest && i === params.length - 1) return;
      const name = declaration.names[i];
      required.push({
        ...(name === undefined ? {} : { name }),
        ...(type === undefined ? {} : { type }),
      });
    });
    if (first === undefined) first = required;
    else if (required.length !== first.length) return undefined;
  }
  return first;
}

/** The parameters of the constructor of a variant: the elements of its
 * payload tuple, with their names when the declaration gives them
 * (`circle(r: real)`). `undefined` for a variant known only from the
 * options, whose payload is not known, or a payload that does not parse. */
function payloadParameters(
  context: Context,
  payload: readonly string[] | undefined
): Parameter[] | undefined {
  if (payload === undefined) return undefined;
  const parameters: Parameter[] = [];
  for (const text of payload) {
    const type = parseSourceType(context.ce, text, context.typeNames);
    if (type === undefined) return undefined;
    if (typeof type === 'object' && type.kind === 'tuple')
      for (const element of type.elements)
        parameters.push({
          ...(element.name === undefined ? {} : { name: element.name }),
          type: typeToString(element.type),
        });
    else parameters.push({ type: text });
  }
  return parameters;
}

/** The ascription of a `function` definition when it is a full signature
 * (the definition declares effects or type parameters), not a return type:
 * a return type follows the `->` of the header in `text`. `null` for a full
 * signature that does not parse (a reference with type arguments to a type
 * of the source): it is not a return type either. */
function fullSignature(
  ce: ComputeEngine,
  declaration: Extract<Declaration, { kind: 'function' }>,
  text: string,
  typeNames: ReadonlySet<string>
): FunctionSignature | null | undefined {
  const { result, resultStart } = declaration;
  if (result === undefined || resultStart === undefined) return undefined;
  const before = tokenize(text).filter(
    (t) => t.type !== 'EOF' && t.end <= resultStart
  );
  const arrow = before[before.length - 1];
  if (arrow?.type === 'OPERATOR' && arrow.text === '->') return undefined;
  const type = parseSourceType(ce, result, typeNames);
  return typeof type === 'object' && type.kind === 'signature' ? type : null;
}

/** The parameter types of a `function` declaration, the text after its
 * parameter list (`-> real`, or the effects, the result and the `where`
 * clause of a full signature: ` pure -> real`) and its result type. A
 * parameter of a full signature typed `unknown` has no declared type; a rest
 * parameter, always last, has no slot in it (its tail is `any*`). A full
 * signature that does not parse gives the parameters of the header and no
 * tail or result. `typeNames` are the types of the source and of the
 * `typeNames` option (see `parseSourceType`). */
export function functionSignatureParts(
  ce: ComputeEngine,
  declaration: Extract<Declaration, { kind: 'function' }>,
  text: string,
  typeNames: ReadonlySet<string>
): { params: (string | undefined)[]; tail: string; result?: string } {
  const signature = fullSignature(ce, declaration, text, typeNames);
  if (signature === null) return { params: declaration.params, tail: '' };
  if (signature === undefined)
    return {
      params: declaration.params,
      tail: declaration.result === undefined ? '' : ` -> ${declaration.result}`,
      ...(declaration.result === undefined
        ? {}
        : { result: declaration.result }),
    };
  const elements = [...(signature.args ?? []), ...(signature.optArgs ?? [])];
  const params = declaration.params.map((type, i) => {
    const t = elements[i]?.type;
    return t === undefined || t === 'unknown' ? type : typeToString(t);
  });
  // The serialization of the signature with no parameters, after the `()`.
  const {
    args: _args,
    optArgs: _optArgs,
    variadicArg: _variadicArg,
    variadicMin: _variadicMin,
    ...rest
  } = signature;
  const result = typeToString(signature.result);
  return {
    params,
    tail: typeToString(rest).slice(2),
    ...(result === 'unknown' ? {} : { result }),
  };
}

/** What an editor shows for a declaration of the source (`detail`): the
 * declared type of a variable or of a parameter, the type of the literal
 * value of a variable with no type (`let a = 5` is `number`, `const a = 5`
 * is `integer`, see `literalTypeText`), the signature of a `function`
 * (`(real, integer?) -> real`), the body of a `type`. `type` is the type of
 * a use of the name, when the declaration gives it: the declared or literal
 * type of a value, the result type of a function. `text` is the source that
 * the declaration was parsed from, and `typeNames` are the types of the
 * source and of the `typeNames` option (see `functionSignatureParts`). */
export function declarationDetail(
  ce: ComputeEngine,
  declaration: Declaration | undefined,
  text: string,
  typeNames: ReadonlySet<string>
): { detail?: string; type?: string } {
  if (declaration?.kind === 'value')
    return { detail: declaration.type, type: declaration.type };
  if (declaration?.kind === 'literal') {
    const type = literalTypeText(ce, declaration.value, declaration.constant);
    return type === undefined ? {} : { detail: type, type };
  }
  if (declaration?.kind === 'function') {
    const { params, tail, result } = functionSignatureParts(
      ce,
      declaration,
      text,
      typeNames
    );
    const detail = `(${params
      .map((p, i) => (p ?? 'any') + (declaration.optional[i] ? '?' : ''))
      .join(', ')})${tail}`;
    return { detail, ...(result === undefined ? {} : { type: result }) };
  }
  if (declaration?.kind === 'type') return { detail: declaration.detail };
  return {};
}

/** The declaration of a binding: the one recorded at its first definition
 * occurrence, or under its name for a name that `import all` brings. */
export function declarationOf(
  group: BindingGroup,
  declarations: Declarations
): Declaration | undefined {
  // Read before the definition: a declaration of the imported name in the
  // program is the error `import-conflict`, and joins the group.
  if (group.kind === 'import') {
    const imported = declarations.get(group.name);
    if (imported !== undefined) return imported;
  }
  const definition = group.occurrences.find((o) => o.role === 'definition');
  return definition === undefined
    ? undefined
    : declarations.get(definition.start);
}

/** What the source declares about each name, keyed by the start offset of
 * the name in its declaration: the type of a `let` or of a parameter, the
 * literal value of a `let` with no type, the parameter and result types of a
 * `function`, the body of a `type`, and the type of the local name of an
 * `import` item, when `resolveImport` resolves it (`importedDefinition()`;
 * the item is then a `value` declaration of that type). A name that `import
 * all` brings has no offset: its declaration is keyed by the name. */
export function collectDeclarations(
  ast: MathJsonExpression | null,
  resolveImport?: ImportResolver
): Declarations {
  const result = new Map<number | string, Declaration>();
  for (const [name, request] of importAllRequests(ast, resolveImport)) {
    const def = importedDefinition(resolveImport, request);
    if (def !== undefined)
      result.set(name, { kind: 'value', type: definitionTypeText(def) });
  }
  const record = (name: MathJsonExpression | null, d: Declaration) => {
    const span = symbol(name) === null ? undefined : spanOf(name);
    if (span !== undefined && !result.has(span[0])) result.set(span[0], d);
  };
  // A parameter with a default is `Optional(param, default)`, a rest
  // parameter is `Spread(param)`.
  const unwrap = (node: MathJsonExpression | null) =>
    operator(node) === 'Optional' || operator(node) === 'Spread'
      ? operand(node, 1)
      : node;
  const typeOf = (node: MathJsonExpression | null): string | undefined =>
    operator(unwrap(node)) === 'Typed'
      ? (stringValue(operand(unwrap(node), 2)) ?? undefined)
      : undefined;
  const nameOf = (node: MathJsonExpression | null): string | undefined => {
    const param = unwrap(node);
    return (
      symbol(operator(param) === 'Typed' ? operand(param, 1) : param) ??
      undefined
    );
  };
  const visit = (node: MathJsonExpression) => {
    const head = operator(node);
    if (head === 'Declare' || head === 'Typed') {
      const type = stringValue(operand(node, 2));
      if (type !== null) record(operand(node, 1), { kind: 'value', type });
      else if (head === 'Declare') {
        // `let a = 5`: the attributes of the declaration hold its value.
        const attribute = (key: string) =>
          operand(
            operands(operand(node, 2)).find(
              (kv) =>
                operator(kv) === 'KeyValuePair' &&
                symbol(operand(kv, 1)) === key
            ) ?? null,
            2
          );
        const value = attribute('value');
        if (operator(operand(node, 2)) === 'Dictionary' && isLiteral(value))
          record(operand(node, 1), {
            kind: 'literal',
            value: value!,
            constant: symbol(attribute('constant')) === 'True',
          });
        else if (
          operator(operand(node, 2)) === 'Dictionary' &&
          operator(value) !== ''
        )
          record(operand(node, 1), {
            kind: 'call',
            callee: operator(value),
            scalarArguments: operands(value).every(
              (a) =>
                typeof a === 'number' ||
                isNumberNode(a) ||
                (typeof a === 'object' && a !== null && 'str' in a)
            ),
          });
      }
    } else if (head === 'DefineFunction') {
      const fn = operand(node, 2);
      if (operator(fn) === 'Function') {
        const body = operand(fn, 1);
        const params = literalParameters(fn);
        record(operand(node, 1), {
          kind: 'function',
          params: params.map(typeOf),
          names: params.map(nameOf),
          optional: params.map((p) => operator(p) === 'Optional'),
          rest: operator(params[params.length - 1]) === 'Spread',
          result: typeOf(body),
          resultStart:
            operator(body) === 'Typed'
              ? spanOf(operand(body, 2))?.[0]
              : undefined,
        });
      }
    } else if (head === 'DeclareType') {
      const body = stringValue(operand(node, 2));
      if (body !== null)
        record(operand(node, 1), { kind: 'type', detail: body });
    } else if (head === 'DeclareSumType') {
      const variants = operands(node)
        .slice(1)
        .map((v) => stringValue(operand(v, 1)))
        .filter((v) => v !== null);
      record(operand(node, 1), { kind: 'type', detail: variants.join(' | ') });
    } else if (head === 'DeclareProtocol') {
      record(operand(node, 1), { kind: 'protocol' });
    } else if (head === 'Import') {
      if (resolveImport === undefined) return;
      const specifier = stringValue(operand(node, 1)) ?? undefined;
      for (const item of operands(node).slice(1)) {
        // `import all`, read above; a name `All` is `Tuple(All, All)`.
        if (symbol(item) === 'All') continue;
        const pair = operator(item) === 'Tuple';
        const name = symbol(pair ? operand(item, 1) : item);
        const local = pair ? operand(item, 2) : item;
        if (name === null) continue;
        const def = importedDefinition(resolveImport, {
          ...(specifier === undefined ? {} : { specifier }),
          name,
          ...(isWholeSourceItem(item) ? { whole: true as const } : {}),
        });
        if (def !== undefined)
          record(local, { kind: 'value', type: definitionTypeText(def) });
      }
      return;
    }
    for (const op of operands(node)) visit(op);
  };
  if (ast !== null) visit(ast);
  return result;
}

/** The types the source declares, and the sum types of the variants the
 * options name, keyed by type name. */
export function collectSourceTypes(
  ast: MathJsonExpression | null,
  sumVariants: Readonly<Record<string, string>> | undefined
): Map<string, SourceType> {
  const result = new Map<string, SourceType>();
  for (const [variant, sum] of Object.entries(sumVariants ?? {})) {
    const known = result.get(sum);
    if (known === undefined)
      result.set(sum, {
        kind: 'sum',
        variants: [{ name: variant, payload: undefined }],
      });
    else if (known.kind === 'sum')
      known.variants.push({ name: variant, payload: undefined });
  }
  for (const statement of operands(ast)) {
    const head = operator(statement);
    const name = symbol(operand(statement, 1));
    if (name === null) continue;
    if (head === 'DeclareSumType') {
      const variants: { name: string; payload: string[] | undefined }[] = [];
      for (const v of operands(statement).slice(1)) {
        const [variant, ...payload] = operands(v).map(stringValue);
        if (variant === null || variant === undefined) continue;
        variants.push({
          name: variant,
          payload: payload.filter(
            (p): p is string => p !== null && p !== 'nothing'
          ),
        });
      }
      result.set(name, { kind: 'sum', variants });
    } else if (head === 'DeclareType') {
      const body = stringValue(operand(statement, 2));
      if (body === null) continue;
      const attributes = operand(statement, 3);
      const alias = operands(attributes).some(
        (kv) =>
          symbol(operand(kv, 1)) === 'alias' &&
          symbol(operand(kv, 2)) === 'True'
      );
      const description = operands(attributes).find(
        (kv) => symbol(operand(kv, 1)) === 'description'
      );
      const doc = stringValue(operand(description ?? null, 2));
      result.set(name, {
        kind: alias ? 'alias' : 'nominal',
        body,
        ...(doc === null ? {} : { description: doc }),
      });
    }
  }
  return result;
}

/**
 * The names that the engine defines in the scopes above the standard
 * library, from the current scope out (an inner definition hides an outer
 * one): the definitions of a prelude that the host ran on the engine, and
 * the host's own. Each is described as `epsilHover()` describes it
 * (`describeName()`): a function by its signature, a value by its type, and
 * the description of the definition (the `///` comment of an Epsil
 * definition). Not cached: the definitions change as the host runs code.
 */
function engineEntries(ce: ComputeEngine): LibraryEntry[] {
  const system = ce.contextStack[0]?.lexicalScope;
  const seen = new Set<string>();
  const entries: LibraryEntry[] = [];
  for (
    let scope: Scope | null | undefined = ce.context.lexicalScope;
    scope !== undefined && scope !== null && scope !== system;
    scope = scope.parent
  )
    for (const name of scope.bindings.keys()) {
      // A member of a namespace (`g::area`) is listed after `g::`.
      if (seen.has(name) || name.startsWith('_') || name.includes('::'))
        continue;
      seen.add(name);
      // The dispatcher of a protocol member named as a library function
      // (`fill`) does not hide the entry of that function: a call that no
      // implementation of the member serves calls it. The member is listed
      // after `.` on a receiver of a conforming type.
      if (libraryTwinOf(ce, name) !== undefined) continue;
      const entry = describeName(ce, name);
      if (entry === undefined) continue;
      const isFunction = entry.kind === 'function' || entry.kind === 'opaque';
      let type: Type | undefined;
      let arms: readonly FunctionSignature[] | undefined;
      let union = false;
      if (isFunction) {
        const signature = ce.operatorInfo(name)?.signature?.type;
        arms = signatureArms(signature);
        union = typeof signature === 'object' && signature.kind === 'union';
      } else {
        type = ce.symbolInfo(name)?.type.type;
        // A name that the host declares with a signature and no value
        // (`ce.declare('draw', '(real) -> nothing')`) is called as a
        // function.
        if (type !== undefined && isFunctionType(type)) {
          arms = signatureArms(type);
          type = undefined;
        }
      }
      // The dispatcher of a protocol member is described by the member: its
      // declared signature and its `///` comment, not the dispatcher's.
      const member = isFunction
        ? protocolMemberDeclaration(ce, null, name)
        : undefined;
      if (member !== undefined) {
        entry.signature = member.signature;
        const docs = descriptionItemFields(member.description);
        entry.description = docs.description;
        entry.examples = docs.examples;
      }
      const documentation = entry.description?.[0]?.split('\n')[0]?.trim();
      entries.push({
        label: writtenName(name),
        terms: searchTerms(writtenName(name), entry),
        kind: isFunction || arms !== undefined ? 'function' : 'variable',
        ...(entry.signature !== undefined || entry.type !== undefined
          ? { detail: entry.signature ?? entry.type }
          : {}),
        ...(documentation ? { documentation } : {}),
        ...(entry.description === undefined
          ? {}
          : { description: entry.description }),
        ...(entry.examples === undefined ? {} : { examples: entry.examples }),
        ...(type === undefined ? {} : { type }),
        ...(arms === undefined ? {} : { arms }),
        ...(union ? { union } : {}),
        ...(isFunction && isBroadcastable(ce, name)
          ? { broadcastable: true }
          : {}),
      });
    }
  return entries;
}

/**
 * The name of the operator of the engine that describes a call `head(…)`
 * when the source does not bind `head`: the definition of the engine under
 * the written name, or else the library name of the spelling (`Fill` for
 * `fill`). The dispatcher of a protocol member that has a library twin (a
 * member `fill` of a protocol of a prelude) is described by the twin: a
 * call that no implementation of the member serves calls the library
 * function. `protocolMemberDeclarations()` gives the member.
 */
export function libraryCalleeName(
  ce: ComputeEngine,
  head: string,
  qualified = false
): string | undefined {
  const name = definedCalleeName(ce, head, qualified);
  return name === head ? (libraryTwinOf(ce, head) ?? head) : name;
}

/** The name of the operator of the engine that a call `head(…)` names when
 * the source does not bind `head`: the definition of the engine under the
 * written name, or else the library name of the spelling. With `qualified`,
 * the call is `std::head(…)`, which no definition of a program answers. */
function definedCalleeName(
  ce: ComputeEngine,
  head: string,
  qualified = false
): string | undefined {
  // A function that an earlier program defined under a library name.
  if (!qualified && ce.operatorInfo(programName(head)) !== undefined)
    return programName(head);
  return ce.operatorInfo(head) !== undefined
    ? head
    : canonicalLibraryName(head);
}

/** The declaration of a function member of a protocol: its signature is the
 * declared text, with `Self` for the receiver, and its description is the
 * `///` comment of the member. */
export type ProtocolMemberText = {
  protocol: string;
  signature: string;
  description?: string;
};

/**
 * The declaration of the function member `name` of a protocol
 * (`protocolMemberDeclarations`) when exactly one protocol declares it.
 * `undefined` when no protocol, or more than one, declares it.
 */
export function protocolMemberDeclaration(
  ce: ComputeEngine,
  ast: MathJsonExpression | null,
  name: string,
  before = Infinity
): ProtocolMemberText | undefined {
  const declared = protocolMemberDeclarations(ce, ast, name, before);
  return declared.length === 1 ? declared[0] : undefined;
}

/**
 * The declarations of the function member `name` of the protocols: of the
 * protocols that the source declares (`ast`) before the offset `before`, or
 * else, when the engine binds `name` to the dispatcher of a protocol member
 * (no function of the engine shadows it), of the protocols of the engine
 * that declare a function of that name.
 */
export function protocolMemberDeclarations(
  ce: ComputeEngine,
  ast: MathJsonExpression | null,
  name: string,
  before = Infinity
): ProtocolMemberText[] {
  // A function that the engine defines above the standard library, and
  // that is not a dispatcher, shadows every protocol member of its name.
  const definition = ce.lookupDefinition(name);
  if (
    definition !== undefined &&
    !isProtocolDispatcher(definition) &&
    ce.contextStack[0]?.lexicalScope.bindings.get(name) !== definition
  )
    return [];
  const declared: ProtocolMemberText[] = [];
  for (const statement of operands(ast)) {
    if (operator(statement) !== 'DeclareProtocol') continue;
    // A member takes the bare spelling after its declaration only.
    const end = spanOf(statement)?.[1];
    if (end !== undefined && end > before) continue;
    const protocol = symbol(operand(statement, 1));
    if (protocol === null) continue;
    for (const kv of operands(operand(statement, 2))) {
      if (symbol(operand(kv, 1)) !== name) continue;
      const kind = stringValue(operand(operand(kv, 2), 1));
      const signature = stringValue(operand(operand(kv, 2), 2));
      if (kind !== 'function' || signature === null) continue;
      const description = protocolDocumentation(statement).members.get(name);
      declared.push({
        protocol,
        signature,
        ...(description === undefined ? {} : { description }),
      });
    }
  }
  if (declared.length > 0) return declared;
  if (!isProtocolDispatcher(definition)) return [];
  for (const record of Object.values(ce._protocolRegistry)) {
    const member = record.members[name];
    if (member?.kind !== 'function') continue;
    declared.push({
      protocol: record.name,
      signature: member.signature,
      ...(member.description === undefined
        ? {}
        : { description: member.description }),
    });
  }
  return declared;
}

/** The first line of a description, trimmed. */
export function firstLine(text: string): string {
  return text.split('\n')[0].trim();
}

/** The `documentation`, `description` and `examples` of an item for the
 * `///` comment `text` of a declaration of the source or of a protocol
 * member, its tag lines split off (`splitDocComment()`). */
export function descriptionItemFields(
  text: string | undefined
): Pick<EpsilCompletionItem, 'documentation' | 'description' | 'examples'> {
  if (text === undefined) return {};
  const { description, examples } = splitDocComment(text);
  return {
    ...(description === undefined
      ? {}
      : {
          documentation: firstLine(description),
          description: paragraphsOf(description),
        }),
    ...(examples.length === 0 ? {} : { examples }),
  };
}

/**
 * The documentation of a `DeclareProtocol` statement: its fourth operand,
 * `["Dictionary", description: …, members: ["Dictionary", member: …]]`, the
 * `///` comments of the protocol and of its members.
 */
export function protocolDocumentation(statement: MathJsonExpression): {
  description?: string;
  members: Map<string, string>;
} {
  const members = new Map<string, string>();
  let description: string | undefined;
  for (const kv of operands(operands(statement)[3] ?? null)) {
    const key = symbol(operand(kv, 1));
    const value = operand(kv, 2);
    if (key === 'description') description = stringValue(value) ?? undefined;
    else if (key === 'members')
      for (const entry of operands(value)) {
        const member = symbol(operand(entry, 1));
        const text = stringValue(operand(entry, 2));
        if (member !== null && text !== null) members.set(member, text);
      }
  }
  return { ...(description === undefined ? {} : { description }), members };
}

/** Cache the library names and their word counts together. */
function libraryEntries(ce: ComputeEngine): LibraryIndex {
  const cached = LIBRARY_ENTRIES.get(ce);
  if (cached !== undefined) return cached;
  const entries: LibraryEntry[] = [];
  const counts = new Map<string, number>();
  // Rule has a constructor spelling but no lowercase alias.
  const names = [...epsilLibraryNames(), ['Rule', 'Rule'] as const];
  for (const [spelling, name] of names) {
    const entry = describeName(ce, name);
    if (entry === undefined) continue;
    const isFunction = entry.kind === 'function' || entry.kind === 'opaque';
    let type: Type | undefined;
    let arms: readonly FunctionSignature[] | undefined;
    let union = false;
    if (isFunction) {
      const signature = ce.operatorInfo(name)?.signature?.type;
      arms = signatureArms(signature);
      union = typeof signature === 'object' && signature.kind === 'union';
    } else type = ce.symbolInfo(name)?.type.type;
    const documentation = entry.description?.[0]?.split('\n')[0]?.trim();
    entries.push({
      label: spelling,
      terms: searchTerms(spelling, entry),
      kind: isFunction ? 'library-function' : 'library-constant',
      ...(entry.signature !== undefined || entry.type !== undefined
        ? { detail: entry.signature ?? entry.type }
        : {}),
      ...(documentation ? { documentation } : {}),
      ...(entry.description === undefined
        ? {}
        : { description: entry.description }),
      ...(entry.examples === undefined
        ? {}
        : { sourceExamples: definitionSourceExamples(ce, name) }),
      ...(type === undefined ? {} : { type }),
      ...(arms === undefined ? {} : { arms }),
      ...(union ? { union } : {}),
      ...(isFunction && isBroadcastable(ce, name)
        ? { broadcastable: true }
        : {}),
    });
  }
  for (const entry of entries)
    for (const w of entry.terms?.description ?? [])
      counts.set(w, (counts.get(w) ?? 0) + 1);
  const common = [...counts]
    .filter(([, n]) => n > MAX_TERM_DESCRIPTIONS)
    .map(([w]) => w);
  const index = { entries, counts, common };
  LIBRARY_ENTRIES.set(ce, index);
  return index;
}
