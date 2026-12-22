import type { MathJsonExpression } from '../math-json/types.js';
import { operands, operator, symbol } from '../math-json/utils.js';
// Type-only: `src/epsil` reads the LaTeX syntax of the engine that the host
// passes, and imports no LaTeX parser itself.
import type { ComputeEngine } from '../compute-engine.js';

import { bindingsAt, factorVariables } from './factor-variables.js';
import { documentBindings, protocolFunctionMembers } from './occurrences.js';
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
     *   (`varepsilon` or `varepsilon_r`, when the island has `\varepsilon`).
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
 */
export type IslandNames = ReadonlyMap<string, 'any' | 'function'>;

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
 */
export function islandParser(
  ce: ComputeEngine,
  parseLatex: ((latex: string) => MathJsonExpression) | undefined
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
        const scope = ce.createScope(Object.fromEntries(names));
        return ce.parse(latex, { form: 'raw', scope })?.json ?? 'Nothing';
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

/** The Greek commands that are the constant or the function of the library
 * also when the program binds the word: `$2\pi(3)$` is 6π in a program that
 * defines a function `pi`. */
const LIBRARY_COMMANDS: ReadonlySet<string> = new Set(['pi', 'varphi', 'zeta']);

/** Whether `source` writes a name with the part `word` (`varepsilon_r` for
 * `varepsilon`) other than as a LaTeX command. */
function writesNamePart(source: string, word: string): boolean {
  return new RegExp(
    `(?<![\\\\\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`,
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
  const reads = islands.map((island) => ({
    offset: island.offset,
    calls: calledNames(island.expr),
    commands: [...commandWords(island.latex)].filter((word) =>
      writesNamePart(source, word)
    ),
  }));
  // Most islands call only library functions (`\sin(x)`, `a + b`), whose
  // names the program does not write. The bindings are then not needed.
  if (
    !reads.some(
      ({ calls, commands }) =>
        commands.length > 0 || [...calls].some((x) => source.includes(x))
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
  for (const { offset, calls, commands } of reads) {
    const names = new Map<string, 'any' | 'function'>();
    for (const name of calls)
      if (isFactor(name, offset)) names.set(name, 'any');
    if (commands.length > 0)
      for (const { name, kind } of groups) {
        if (kind === 'type' || names.has(name)) continue;
        if (LIBRARY_COMMANDS.has(name)) continue;
        if (!name.split('_').some((part) => commands.includes(part))) continue;
        const [binding] = bindingsAt(groups, name, offset);
        if (binding !== undefined)
          names.set(name, binding.kind === 'function' ? 'function' : 'any');
      }
    if (names.size > 0) result.set(offset, names);
  }
  return result;
}
