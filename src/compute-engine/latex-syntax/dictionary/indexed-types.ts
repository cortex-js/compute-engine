/**
 * Type definitions for the indexed LaTeX dictionary.
 *
 * These are separated from definitions.ts to break a circular dependency:
 * types.ts needs these types for the Serializer interface, while definitions.ts
 * needs types from types.ts. This file is a leaf module imported by both.
 */

import type {
  CommandWord,
  Delimiter,
  EnvironmentParseHandler,
  ExpressionParseHandler,
  InfixParseHandler,
  LatexString,
  LatexToken,
  MatchfixParseHandler,
  PostfixParseHandler,
  Precedence,
  SerializeHandler,
} from '../types.js';

export type CommonEntry = {
  /** Note: a name is required if a serialize handler is provided */
  name?: string;

  serialize?: SerializeHandler;

  /**
   * True when the LaTeX this entry serializes for the bare symbol parses back
   * to that same symbol, so it can be used for an unapplied operator (see
   * `BaseEntry.standaloneSymbol`). Otherwise the name is spelled out.
   */
  standaloneSymbol?: boolean;

  /** Note: not all kinds have a `latexTrigger` or `symbolTrigger`.
   * For example, matchfix operators use `openTrigger`/`closeTrigger`
   */
  latexTrigger?: LatexString;
  symbolTrigger?: string;

  /**
   * True for a function or expression entry that reads its `symbolTrigger`
   * as another name (`gcd` is `GCD`, `sin` is `Sin`). The name that an entry
   * reads is its `parse` when that is a name, else its `name`; an entry with
   * a parse handler and no `name` reads another name. Such an entry yields
   * to a declaration of the word (see `Parser.triggerWordYields()`). An entry
   * that reads the word as itself (`GCD`, `Heaviside`, the entry of a host
   * for a function that it declares) does not.
   */
  yieldsToDeclaration?: boolean;

  /** The declarations that take the command of `latexTrigger` from this
   * entry (see `BaseEntry._yieldsTo`). */
  _yieldsTo?: CommandWord;

  /** For an entry that yields to a declaration (`yieldsToDeclaration` or
   * `_yieldsTo`), the name that it reads: its `parse` when that is a name,
   * else its `name`. */
  reading?: string;
};

export type IndexedSymbolEntry = CommonEntry & {
  kind: 'symbol';

  // The 'precedence' of symbols is used to determine appropriate wrapping when serializing
  precedence: Precedence;

  parse: ExpressionParseHandler;
};

export type IndexedExpressionEntry = CommonEntry & {
  kind: 'expression';

  // The 'precedence' of expressions is used to determine appropriate wrapping when serializing
  precedence: Precedence;

  parse: ExpressionParseHandler;
};

/**
 * A function has the following form:
 * - a prefix such as `\mathrm` or `\operatorname`
 * - a trigger string, such as `gcd`
 * - some postfix operators such as `\prime`
 * - an optional list of arguments in an enclosure (parentheses)
 *
 * Functions of this type are indexed in the dictionary by their trigger string.
 */
export type IndexedFunctionEntry = CommonEntry & {
  kind: 'function';

  parse: ExpressionParseHandler;

  arguments?: 'enclosure' | 'implicit';
};

export type IndexedMatchfixEntry = CommonEntry & {
  kind: 'matchfix';

  openTrigger: Delimiter | LatexToken[];
  closeTrigger: Delimiter | LatexToken[];

  /**
   * Set of distinct first-position tokens that could begin a successful
   * close-delimiter match. Pre-computed from `closeTrigger` plus any
   * `DELIMITER_SHORTHAND` variants and tokenizer-split forms (e.g. `||`
   * splits into two `|` tokens). Used by `parseEnclosure` to skip body
   * parsing when none of these tokens appear ahead.
   */
  closeTokens: Set<LatexToken>;

  parse: MatchfixParseHandler;
};

export type IndexedInfixEntry = CommonEntry & {
  kind: 'infix';
  associativity: 'right' | 'left' | 'none' | 'any';
  precedence: Precedence;

  parse: InfixParseHandler;
};

export type IndexedPrefixEntry = CommonEntry & {
  kind: 'prefix';
  precedence: Precedence;

  parse: ExpressionParseHandler;
};

export type IndexedPostfixEntry = CommonEntry & {
  kind: 'postfix';
  precedence: Precedence;

  parse: PostfixParseHandler;
};

export type IndexedEnvironmentEntry = CommonEntry & {
  kind: 'environment';

  parse: EnvironmentParseHandler;
};

/** @internal */
export type IndexedLatexDictionaryEntry =
  | IndexedExpressionEntry
  | IndexedFunctionEntry
  | IndexedSymbolEntry
  | IndexedMatchfixEntry
  | IndexedInfixEntry
  | IndexedPrefixEntry
  | IndexedPostfixEntry
  | IndexedEnvironmentEntry;

/** @internal */
export type IndexedLatexDictionary = {
  // Mapping from  MathJSON symbols to dictionary entry
  ids: Map<string, IndexedLatexDictionaryEntry>;

  // Maximum number of tokens ahead of the current one that need to be
  // considered (longest trigger length)
  lookahead: number;

  // The symbol names whose generic (letterlike) spelling this dictionary
  // gives to a DIFFERENT symbol, mapped to that spelling: the plain symbol
  // `pi` is spelled `\pi` by the generic speller, but this dictionary reads
  // `\pi` back as `Pi`. Those names are spelled upright instead
  // (`\mathrm{pi}`).
  // Computed at indexing time by `claimedSpellings()`.
  claimedSpellings: Map<string, string>;

  // For each word `w` that this dictionary reads in `\operatorname{w}` (the
  // trigger `\operatorname{w}` or the symbol trigger `w` of a function or an
  // expression entry), the names it reads it as, `undefined` when a parse
  // handler decides. A function name whose `\operatorname{…}` spelling would
  // read as another name keeps `\mathrm{…}` (see `functionNameSpelling()`).
  // Computed at indexing time by `operatorNameReadings()`.
  operatorNameReadings: Map<string, (string | undefined)[]>;

  // For each name, the entries that read a command or a word as that name and
  // yield to a declaration (`_yieldsTo`, `yieldsToDeclaration`): the entry of
  // `\zeta` for `Zeta`, the entry of the word `mean` for `Mean`. The
  // serializer spells the name out when a declaration takes the spelling that
  // it would write (see `Serializer.isTakenByDeclaration()`).
  // Computed at indexing time by `yieldingEntries()`.
  yieldingEntries: Map<string, IndexedLatexDictionaryEntry[]>;

  defs: IndexedLatexDictionaryEntry[];

  // Index of matchfix entries by their opening delimiter token
  // This allows fast lookup of which matchfix defs could match a given opening token
  matchfixByOpen: Map<string, IndexedMatchfixEntry[]>;

  // Trigger-based indexes for fast operator lookup
  // Maps latexTrigger string to definitions of each kind
  // Reduces O(n*lookahead) to O(lookahead) for operator lookups
  infixByTrigger: Map<string, IndexedInfixEntry[]>;
  prefixByTrigger: Map<string, IndexedPrefixEntry[]>;
  postfixByTrigger: Map<string, IndexedPostfixEntry[]>;
  functionByTrigger: Map<string, IndexedFunctionEntry[]>;
  symbolByTrigger: Map<string, IndexedSymbolEntry[]>;
  expressionByTrigger: Map<string, IndexedExpressionEntry[]>;

  // Merged trigger index over infix, prefix and postfix entries, used by
  // `peekDefinitions('operator')`. Entries are in priority order (later
  // definitions first), interleaved across the three kinds.
  operatorByTrigger: Map<
    string,
    (IndexedInfixEntry | IndexedPrefixEntry | IndexedPostfixEntry)[]
  >;

  // Precomputed at indexing time (the dictionary is immutable once indexed):
  // for each `peekDefinitions` kind (including the synthetic 'operator'
  // kind), the definitions with an empty `latexTrigger` (universal triggers),
  // in priority order (later definitions first). Only kinds with at least
  // one such definition have an entry.
  universalDefs: Map<string, IndexedLatexDictionaryEntry[]>;

  // Precomputed at indexing time: for each `peekDefinitions` kind (including
  // 'operator'), a map from `symbolTrigger` to the matching definitions, in
  // priority order. Only kinds with at least one such definition have an
  // entry. Lets `peekDefinitions` parse the symbol ahead once and look it
  // up, instead of one speculative parse per symbolTrigger definition.
  symbolTriggerDefs: Map<string, Map<string, IndexedLatexDictionaryEntry[]>>;

  // Precomputed at indexing time: for each token that can *start* a
  // `latexTrigger` of any indexed kind, the maximum token count of any
  // trigger starting with that token. Used by `lookAhead()` to bound how
  // many lookahead strings to build: most tokens start no multi-token
  // trigger (or no trigger at all, in which case they have no entry and
  // the lookahead is empty).
  triggerStartMax: Map<string, number>;
};
