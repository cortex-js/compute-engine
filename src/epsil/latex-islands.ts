import type { MathJsonExpression } from '../math-json/types.js';
import { operands, operator, symbol } from '../math-json/utils.js';
// Type-only: `src/epsil` reads the LaTeX syntax of the engine that the host
// passes, and imports no LaTeX parser itself.
import type { ComputeEngine } from '../compute-engine.js';
import type { Scope } from '../compute-engine/global-types.js';

import { bindingsAt, factorVariables } from './factor-variables.js';
import {
  COMMAND,
  FALLBACK,
  hasCharacter,
  hasLetter,
  latexNames,
  lettersOfLatex,
  renameSymbols,
  separateTexts,
  type WrittenLetters,
} from './greek-letters.js';
import {
  documentBindings,
  protocolFunctionMembers,
  type BindingGroup,
} from './occurrences.js';
import {
  binderSitesOf,
  definedOutsideProgram,
} from './resolve-library-names.js';

/** One `$…$` island of a program. */
export type Island = {
  /** The source offset of the opening `$`. */
  offset: number;
  /** The LaTeX between the delimiters. */
  latex: string;
  /** The MathJSON that the parser of the islands gave for it. */
  expr: MathJsonExpression;
};

/** The parser of the `$…$` islands of a program. */
export interface IslandParser {
  (latex: string): MathJsonExpression;
  /**
   * Present on the parser that reads islands with an engine
   * (`islandParser()`), and absent on the `parseLatex` option of a host,
   * which reads each island once, with no knowledge of the program.
   */
  readonly withVariables?: {
    /** Parse `latex` with each name of `names` known, with its kind. */
    parse(latex: string, names: IslandNames): MathJsonExpression;
    /**
     * The names that the program `ast` binds where an island is and that the
     * island must know, keyed by the offset of the island:
     *
     * - a name that the island calls although it is a variable that can only
     *   be a factor (`factorVariables()`);
     * - a name written with the word of a LaTeX command of the island
     *   (`varepsilon` or `varepsilon_r`, when the island has `\varepsilon`);
     * - the LaTeX name of a name written with the letter of a command of the
     *   island (`theta` for `θ` and `theta_1` for `θ_1`, when the island has
     *   `\theta`). The name is also in the entry when only the engine binds it,
     *   or when the program uses it with no binding.
     *
     * An island with no such name has no entry. `source` is the text of the
     * program.
     */
    find(
      ast: MathJsonExpression,
      source: string,
      islands: readonly Island[]
    ): ReadonlyMap<number, IslandNames>;
  };
}

/**
 * The names that an island knows, each with the type that the LaTeX parser
 * sees. A name that a `function` statement defines is a `function`, and is
 * called. Any other name is `any`, which is neither unknown nor a function:
 * the parser reads a juxtaposition, and the canonical form makes it a product
 * or a call, by the type of the value.
 *
 * `letter` is present on a LaTeX name that stands for a name of the program
 * written with a letter: `theta` stands for `θ`.
 */
export type IslandNames = ReadonlyMap<string, IslandName>;

type IslandName = {
  type: 'any' | 'function';
  letter?: string;
  /** The value of `letter` is a number or a quantity, and not a function. */
  isFactor?: boolean;
};

/**
 * The parser of the `$…$` islands of a program that a function with an
 * engine reads: the `parseLatex` option of the host when it gives one,
 * otherwise `ce.parse()` in the raw form, which reads the LaTeX with the
 * syntax of the engine (`ce.latexSyntax`) and the engine-wide LaTeX options
 * (`ce.latexOptions`). An engine of the core-only entry has no LaTeX syntax:
 * the result is then `undefined`, and each island is the diagnostic
 * `latex-parsing-unavailable`.
 *
 * `ce.parse()` and not `ce.latexSyntax.parse()`: the parse then knows the
 * functions of the engine, so `$f(x)$` with a declared `f` and
 * `$\operatorname{Gamma}(3)$` are calls and not products, and
 * `$\sin(x) \coloneq 5$` is the error `assignment-to-library-function`. The
 * raw form declares nothing on the engine: the program canonicalizes the
 * MathJSON.
 *
 * The program is parsed before its first statement runs, so the engine does
 * not know the bindings of the program. `parseEpsil()` finds them with
 * `withVariables`: after `let A = 2`, `$A(3)$` is a product and not a call of
 * `A`. A name that can hold a function is not such a variable, because the
 * parser then groups the formula in another way: in `$-F(3)$`, the minus sign
 * applies to the call `F(3)`, and to the factor `A` in `$-A(3)$`.
 *
 * A command also needs the bindings of its own word: after
 * `let varepsilon = 0.8`, `$\varepsilon$` is `varepsilon` and not
 * `epsilonSymbol`; after `let gamma = 1.4`, `$\gamma$` is `gamma` and not
 * `EulerGamma`; and when a `function` statement defines `sigma`,
 * `$-\sigma(3)$` is the opposite of a call.
 *
 * The LaTeX parser always gives the name `theta` for `\theta`. After
 * `let θ = 0.5`, the island is read with `theta` in place of `θ`, and each
 * `theta` of the result is then renamed to `θ`.
 *
 * A host that calls `parseEpsil()`, which takes no engine, passes
 * `islandParser(ce)` as its `parseLatex` option. The islands of the tree then
 * read the names that they read when `executeEpsil(ce, source)` runs the
 * program.
 */
export function islandParser(
  ce: ComputeEngine,
  parseLatex?: (latex: string) => MathJsonExpression
): IslandParser | undefined {
  if (parseLatex) return parseLatex;
  if (!ce.latexSyntax) return undefined;
  // `ce.parse()` gives `null` when the LaTeX parser gives no expression.
  const parse = (latex: string): MathJsonExpression =>
    ce.parse(latex, { form: 'raw' })?.json ?? 'Nothing';
  return Object.assign(parse, {
    withVariables: {
      parse: (latex: string, names: IslandNames): MathJsonExpression => {
        // The scope is used for this parse only.
        const scope = ce.createScope(
          Object.fromEntries([...names].map(([name, { type }]) => [name, type]))
        );
        const formula = separateTexts(latex);
        const expr =
          ce.parse(formula.latex, { form: 'raw', scope })?.json ?? 'Nothing';
        const letters = new Map<string, string>();
        for (const [name, { letter }] of names)
          if (letter !== undefined) letters.set(name, letter);
        if (letters.size === 0) return expr;
        // `\Beta(2, 3)` is a call of the library function also when `Β` is a
        // number of the program.
        const library = ce.contextStack[0]?.lexicalScope.bindings;
        return renameSymbols(
          expr,
          letters,
          formula.texts,
          (name) => names.get(name)?.isFactor !== true || !library?.has(name),
          (name) => names.has(name) || engineBindingOf(ce, name) !== undefined
        );
      },
      find: (
        ast: MathJsonExpression,
        source: string,
        islands: readonly Island[]
      ) => variablesOfIslands(ce, ast, source, islands),
    },
  });
}

/** The names that `expr`, the MathJSON of an island, calls: the operator of
 * each function expression, and the name of each predicate (`P(x)` in the
 * scope of a quantifier is `["Predicate", "P", "x"]`). */
function calledNames(expr: MathJsonExpression): Set<string> {
  const names = new Set<string>();
  const visit = (node: MathJsonExpression): void => {
    const head = operator(node);
    if (head === '') return;
    names.add(head);
    const ops = operands(node);
    if (head === 'Predicate' && ops.length > 0) {
      const name = symbol(ops[0]);
      if (name !== null) names.add(name);
    }
    for (const op of ops) visit(op);
  };
  visit(expr);
  return names;
}

/** The words of the LaTeX commands of an island: `varepsilon` for
 * `\varepsilon`. */
function commandWords(latex: string): Set<string> {
  return new Set(
    (latex.match(/\\[a-zA-Z]+/g) ?? []).map((command) => command.slice(1))
  );
}

/** The names written with a letter (`hasLetter()`) that `ce` binds outside the
 * standard library: those of an earlier program of the session, and those of
 * the host. */
function lettersOfEngine(ce: ComputeEngine): Set<string> {
  const names = new Set<string>();
  const library = ce.contextStack[0]?.lexicalScope;
  let scope = ce.context.lexicalScope as Scope | null | undefined;
  while (scope && scope !== library) {
    for (const name of scope.bindings.keys())
      if (hasLetter(name)) names.add(name);
    scope = scope.parent;
  }
  return names;
}

/** What a name is where an island is. The lower `rank` hides the other when
 * two names stand for one LaTeX name: `θ` and `theta` for `\theta`. `isFactor`
 * is set for a number of the engine; `factorVariables()` answers for a name of
 * the program. */
type Binding = { type: 'any' | 'function'; rank: number; isFactor?: boolean };

/** The ranks of a binding that is not in a scope of the program. The rank of
 * the others is the length of the scope in the source. */
const RANK_ENGINE = 1e12;
const RANK_OWN_INITIALIZER = 1e13;
const RANK_FREE = 1e14;

/** How an earlier program of the session, or the host, binds `name`.
 * `undefined` for a library name, and for a name that was only used. */
function engineBindingOf(ce: ComputeEngine, name: string): Binding | undefined {
  const library = ce.contextStack[0]?.lexicalScope;
  let scope = ce.context.lexicalScope as Scope | null | undefined;
  for (let depth = 0; scope && scope !== library; depth++) {
    if (scope.bindings.has(name)) {
      const info = ce._resolveSymbolFromScope(name);
      if (info === undefined || info.inferred === true) return undefined;
      return {
        type: info.type.matches('function') ? 'function' : 'any',
        rank: RANK_ENGINE + depth,
        isFactor: !info.type.isUnknown && info.type.matches('number'),
      };
    }
    scope = scope.parent;
  }
  return undefined;
}

/** The bindings of a program, and the spans of the function literals that each
 * `let` or `const` stores, keyed by the offset of the statement. */
type ProgramBindings = {
  groups: readonly BindingGroup[];
  literals: ReadonlyMap<number, [number, number][]>;
};

/** The `literals` of `ProgramBindings`: the initializer itself, and an element
 * of a list, a tuple or a dictionary, as in `documentBindings()`. */
function storedLiterals(
  ast: MathJsonExpression
): Map<number, [number, number][]> {
  const result = new Map<number, [number, number][]>();
  const spanOf = (node: MathJsonExpression) =>
    (node as { sourceOffsets?: [number, number] }).sourceOffsets;
  const spansIn = (node: MathJsonExpression): [number, number][] => {
    const head = operator(node);
    if (head === 'Function') return [spanOf(node) ?? [0, 0]];
    if (head === 'KeyValuePair')
      return operands(node).slice(1).flatMap(spansIn);
    return head === 'List' || head === 'Tuple' || head === 'Dictionary'
      ? operands(node).flatMap(spansIn)
      : [];
  };
  const visit = (node: MathJsonExpression): void => {
    const ops = operands(node);
    const span = spanOf(node);
    // The initializer is in the attributes of the statement, a `Dictionary`.
    if (operator(node) === 'Declare' && span !== undefined) {
      const spans = spansIn(ops[ops.length - 1]);
      if (spans.length > 0) result.set(span[0], spans);
    }
    ops.forEach(visit);
  };
  visit(ast);
  return result;
}

/** How `name` is bound at `offset`: by the program, by the engine
 * (`engineBindingOf()`), or as a free name of the program.
 * `undefined` for a name that is none of them, and for a library name. */
function bindingOf(
  ce: ComputeEngine,
  { groups, literals }: ProgramBindings,
  name: string,
  offset: number
): Binding | undefined {
  const isIn = ([from, to]: readonly [number, number]) =>
    offset >= from && offset < to;
  // The initializer of a `let` reads the names outside the statement: in
  // `let θ = $\theta / 2$`, `\theta` is an outer `theta` when there is one. A
  // function literal reads the variable that the statement declares.
  const bindings = bindingsAt(groups, name, offset);
  const outside = bindings.find(
    ({ kind, declaration }) =>
      kind !== 'variable' ||
      declaration === undefined ||
      !isIn(declaration) ||
      literals.get(declaration[0])?.some(isIn)
  );
  if (outside !== undefined)
    return {
      type: outside.kind === 'function' ? 'function' : 'any',
      rank: outside.scope[1] - outside.scope[0],
    };

  const engineBinding = engineBindingOf(ce, name);
  if (engineBinding !== undefined) return engineBinding;
  if (bindings.length > 0) return { type: 'any', rank: RANK_OWN_INITIALIZER };

  return groups.some((group) => group.kind === 'free' && group.name === name)
    ? { type: 'any', rank: RANK_FREE }
    : undefined;
}

/**
 * The LaTeX names that stand, in the island at `offset`, for a name of
 * `candidates`: `theta` for `θ`. The strongest name (`latexNames()`) wins, then
 * the innermost, then the first of `candidates`. A LaTeX name that is itself
 * bound has the strength of a command and is before the candidates: when it
 * wins, it stands for itself and is not in the result. A variable in its own
 * initializer is the weakest, because the initializer reads any other name.
 */
function lettersOfIsland(
  ce: ComputeEngine,
  program: ProgramBindings,
  candidates: Iterable<string>,
  written: WrittenLetters,
  offset: number
): Map<string, IslandName> {
  const result = new Map<string, IslandName>();
  const best = new Map<string, [strength: number, rank: number]>();
  const strengthOf = (strength: number, { rank }: Binding) =>
    rank === RANK_OWN_INITIALIZER ? FALLBACK + 1 : strength;
  for (const letter of candidates) {
    const names = latexNames(letter, written);
    if (names.length === 0) continue;
    const binding = bindingOf(ce, program, letter, offset);
    if (binding === undefined) continue;
    for (const [name, commandStrength] of names) {
      const strength = strengthOf(commandStrength, binding);
      if (!best.has(name)) {
        const own = bindingOf(ce, program, name, offset);
        best.set(
          name,
          own ? [strengthOf(COMMAND, own), own.rank] : [Infinity, Infinity]
        );
      }
      const [bestStrength, bestRank] = best.get(name)!;
      if (strength > bestStrength) continue;
      if (strength === bestStrength && binding.rank >= bestRank) continue;
      best.set(name, [strength, binding.rank]);
      const { type, isFactor } = binding;
      result.set(name, { type, letter, isFactor });
    }
  }
  return result;
}

/** The Greek commands that are the constant or the function of the library
 * also when the program binds the word: `$2\pi(3)$` is 6π in a program that
 * defines a function `pi`. */
const LIBRARY_COMMANDS: ReadonlySet<string> = new Set(['pi', 'varphi', 'zeta']);

/** Whether `source` writes a name with the part `word` (`varepsilon_r` for
 * `varepsilon`) other than as a LaTeX command. */
function writesNamePart(source: string, word: string): boolean {
  // No lookbehind assertion: Safari before 16.4 does not support it
  return new RegExp(
    `(?:^|[^\\\\\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`,
    'u'
  ).test(source);
}

function variablesOfIslands(
  ce: ComputeEngine,
  ast: MathJsonExpression,
  source: string,
  islands: readonly Island[]
): ReadonlyMap<number, IslandNames> {
  const result = new Map<number, IslandNames>();
  const engineLetters = lettersOfEngine(ce);
  const readsLetters = engineLetters.size > 0 || hasCharacter(source);
  const reads = islands.map((island) => {
    const words = commandWords(island.latex);
    const written = lettersOfLatex(island.latex, words);
    return {
      offset: island.offset,
      calls: calledNames(island.expr),
      commands: [...words].filter((word) => writesNamePart(source, word)),
      written:
        readsLetters && written.commands.size + written.characters.size > 0
          ? written
          : undefined,
    };
  });
  // Most islands call only library functions (`\sin(x)`, `a + b`), whose
  // names the program does not write. The bindings are then not needed.
  if (
    !reads.some(
      ({ calls, commands, written }) =>
        written !== undefined ||
        commands.length > 0 ||
        [...calls].some((x) => source.includes(x))
    )
  )
    return result;

  const members = protocolFunctionMembers(ast);
  const groups = documentBindings(ast, source, {
    binderSites: (node, isBound, declarationOf) =>
      binderSitesOf(ce, node, source, members, isBound, declarationOf),
    engineRules: { defined: definedOutsideProgram(ce) },
  });
  const isFactor = factorVariables(ce, ast, groups);
  const program = { groups, literals: storedLiterals(ast) };
  // In the order of the characters, the last first: `ϕ` is before `φ` for
  // `\phi`, and the letter mu before the micro sign.
  const candidates = [
    ...new Set([
      ...groups
        .filter(({ kind, name }) => kind !== 'type' && hasLetter(name))
        .map(({ name }) => name),
      ...engineLetters,
    ]),
  ].sort((a, b) => (a < b ? 1 : -1));
  for (const { offset, calls, commands, written } of reads) {
    const names = new Map<string, IslandName>();
    for (const name of calls)
      if (isFactor(name, offset)) names.set(name, { type: 'any' });
    if (commands.length > 0)
      for (const { name, kind } of groups) {
        if (kind === 'type' || names.has(name)) continue;
        if (LIBRARY_COMMANDS.has(name)) continue;
        if (!name.split('_').some((part) => commands.includes(part))) continue;
        const [binding] = bindingsAt(groups, name, offset);
        if (binding !== undefined)
          names.set(name, {
            type: binding.kind === 'function' ? 'function' : 'any',
          });
      }
    if (written !== undefined)
      for (const [name, value] of lettersOfIsland(
        ce,
        program,
        candidates,
        written,
        offset
      ))
        names.set(name, {
          ...value,
          isFactor: value.isFactor || isFactor(value.letter ?? name, offset),
        });
    if (names.size > 0) result.set(offset, names);
  }
  return result;
}
