import type { MathJsonExpression } from '../math-json/types.js';
import { operands, operator, symbol } from '../math-json/utils.js';
// Type-only: `src/epsil` reads the LaTeX syntax of the engine that the host
// passes, and imports no LaTeX parser itself.
import type { ComputeEngine } from '../compute-engine.js';

import { factorVariables } from './factor-variables.js';
import { documentBindings, protocolFunctionMembers } from './occurrences.js';
import {
  binderSitesOf,
  definedOutsideProgram,
} from './resolve-library-names.js';

/** One `$…$` island of a program. */
export type Island = {
  /** The source offset of the opening `$`. */
  offset: number;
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
    /** Parse `latex` with each name of `variables` known as a variable. */
    parse(latex: string, variables: readonly string[]): MathJsonExpression;
    /**
     * The names that each island calls although the program `ast` binds them,
     * where the island is, as a variable that can only be a factor
     * (`factorVariables()`), keyed by the offset of the island. An island with
     * no such name has no entry. `source` is the text of the program.
     */
    find(
      ast: MathJsonExpression,
      source: string,
      islands: readonly Island[]
    ): ReadonlyMap<number, readonly string[]>;
  };
}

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
      parse: (
        latex: string,
        variables: readonly string[]
      ): MathJsonExpression => {
        // With the type `any`, which is neither unknown nor a function, the
        // LaTeX parser reads a juxtaposition. The canonical form makes it a
        // product, by the type of the value. The scope is used for this parse
        // only.
        const scope = ce.createScope(
          Object.fromEntries(variables.map((name) => [name, 'any']))
        );
        return ce.parse(latex, { form: 'raw', scope })?.json ?? 'Nothing';
      },
      find: (
        ast: MathJsonExpression,
        source: string,
        islands: readonly Island[]
      ) => variablesCalledInIslands(ce, ast, source, islands),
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

function variablesCalledInIslands(
  ce: ComputeEngine,
  ast: MathJsonExpression,
  source: string,
  islands: readonly Island[]
): ReadonlyMap<number, readonly string[]> {
  const result = new Map<number, readonly string[]>();
  const calls = islands.map(({ offset, expr }) => ({
    offset,
    names: calledNames(expr),
  }));
  // Most islands call only library functions (`\sin(x)`, `a + b`), whose
  // names the program does not write. The bindings are then not needed.
  if (!calls.some(({ names }) => [...names].some((x) => source.includes(x))))
    return result;

  const members = protocolFunctionMembers(ast);
  const groups = documentBindings(ast, source, {
    binderSites: (node, isBound, declarationOf) =>
      binderSitesOf(ce, node, source, members, isBound, declarationOf),
    engineRules: { defined: definedOutsideProgram(ce) },
  });
  const isFactor = factorVariables(ce, ast, groups);
  for (const { offset, names } of calls) {
    const variables = [...names].filter((name) => isFactor(name, offset));
    if (variables.length > 0) result.set(offset, variables);
  }
  return result;
}
