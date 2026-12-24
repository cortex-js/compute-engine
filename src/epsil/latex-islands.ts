import type { MathJsonExpression } from '../math-json/types.js';
import {
  isFunctionObject,
  machineValue,
  nops,
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import { INDEXED_COLLECTION_SHAPE_TYPE } from '../common/type/primitive.js';
// Type-only: `src/epsil` reads the LaTeX syntax of the engine that the host
// passes, and imports no LaTeX parser itself.
import type { ComputeEngine } from '../compute-engine.js';
import type { Scope } from '../compute-engine/global-types.js';
import { isGroupPostfixOperator } from '../compute-engine/group-postfixes.js';

import {
  bindingsAt,
  curriedArgumentsOf,
  variableFacts,
  type VariableFacts,
} from './factor-variables.js';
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
import { canonicalLibraryName } from './library-names.js';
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
     *   be a factor (`VariableFacts.isFactor()`);
     * - a name written with the word of a LaTeX command of the island
     *   (`varepsilon` or `varepsilon_r`, when the island has `\varepsilon`);
     * - the LaTeX name of a name written with the letter of a command of the
     *   island (`theta` for `θ` and `theta_1` for `θ_1`, when the island has
     *   `\theta`). The name is also in the entry when only the engine binds it,
     *   or when the program uses it with no binding;
     * - a name with a subscript in the island (`x` in `x_1`) that the program
     *   shows to be a list, a tuple, a string or a function, and the names
     *   that the program makes with it and a subscript (`x_2`).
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
 * sees:
 *
 * - `function`: a name that a `function` statement defines, or a variable that
 *   holds a function and has a subscript. It is called. When `isDefined` is
 *   set, a subscript on it is its argument: `f_3` is `f(3)`.
 * - `list`: a value whose subscript is an index, also a tuple or a string.
 * - `unknown`: a name with a subscript that the program binds (`x_1`), so that
 *   it is not an element of `x`.
 * - `any`: every other name. It is neither unknown nor a function: the parser
 *   reads a juxtaposition, and the canonical form makes it a product or a call,
 *   by the type of the value.
 *
 * `letter` is present on a LaTeX name that stands for a name of the program
 * written with a letter: `theta` stands for `θ`.
 */
export type IslandNames = ReadonlyMap<string, IslandName>;

type NameType = {
  type: 'any' | 'function' | 'list' | 'unknown';
  isDefined?: boolean;
  /** See `VariableFacts.curriedArguments()`. */
  curriedArguments?: number;
};

type IslandName = NameType & {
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
 *
 * A subscript needs what its base is: after `let x = [5, 6]`, `$x_1$` is the
 * first element of `x`, and not the name `x_1`; and `$\delta_1$` is an element
 * of `delta` when that is a list, and a Kronecker delta otherwise.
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
          Object.fromEntries(
            [...names]
              .filter(([, { isDefined }]) => !isDefined)
              .map(([name, { type }]) => [name, type])
          )
        );
        // The parser reads only that the function has a definition. The
        // program gives the definition when it runs.
        for (const [name, { type, isDefined }] of names)
          if (isDefined)
            ce.declare(
              name,
              { signature: type, evaluate: () => undefined },
              scope
            );
        const formula = separateTexts(latex);
        const expr = readSubscripts(
          ce.parse(formula.latex, { form: 'raw', scope })?.json ?? 'Nothing',
          names
        );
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

/**
 * `expr` with a call in place of a subscript on a function of `names` that has
 * a definition: `f(3)` for `Subscript(f, 3)`.
 *
 * The canonical form does the same only for a function that the current scope
 * already defines. The program is canonicalized before a `let` has its value,
 * and an island can read a function of an enclosing scope. The target of an
 * assignment is not a call.
 *
 * A text subscript on a function or a list is a part of the name: `x_max` for
 * `x_\text{max}`.
 */
function readSubscripts(
  expr: MathJsonExpression,
  names: IslandNames
): MathJsonExpression {
  if (
    ![...names.values()].some((x) => x.isDefined === true || x.type === 'list')
  )
    return expr;
  /** Whether the call `callee`, read from `subscript`, gives a function or
   * another value. `undefined` when `callee` is not a call of the base. */
  const resultOf = (
    subscript: MathJsonExpression,
    callee: MathJsonExpression
  ): 'function' | 'value' | undefined => {
    const name = operator(callee);
    if (name === '' || name !== symbol(operand(subscript, 1))) return undefined;
    const args = operands(callee);
    const count =
      operator(args[0]) === 'Sequence' ? nops(args[0]) : args.length;
    return count > (names.get(name)?.curriedArguments ?? 0)
      ? 'value'
      : 'function';
  };
  const visit = (node: MathJsonExpression): MathJsonExpression => {
    const head = operator(node);
    if (head === '') return node;
    const ops = operands(node);
    if ((head === 'Subscript' || head === 'At') && ops.length === 2) {
      const [base, index] = ops;
      const name = symbol(base) ?? '';
      const known = names.get(name);
      if (
        (known?.isDefined === true || known?.type === 'list') &&
        isText(index)
      ) {
        const label = nameCharacters(stringValue(index)!);
        return label === '' ? node : { sym: `${name}_${label}` };
      }
      if (head === 'Subscript' && known?.isDefined === true) {
        // The parser looks for the name `x_0` in `x_0`, but not in `x^2_0`.
        const suffix = symbol(index) ?? machineValue(index);
        const joined = `${name}_${suffix}`;
        if (suffix !== null && names.has(joined)) return { sym: joined };
        return [name, visit(argumentOf(index))];
      }
    }
    // The parser reads `f_1(2)` as a call of `f(1)`. It is a product, as in
    // `f(1)(2)`, unless `f(1)` is a function.
    if (head === 'Apply' && operator(ops[0]) === 'Subscript') {
      const callee = visit(ops[0]);
      if (resultOf(ops[0], callee) === 'value')
        return [
          'InvisibleOperator',
          operator(callee),
          group(operands(callee)),
          group(ops.slice(1).map(visit)),
        ];
    }
    // The parser reads `f_1(2)^3` as the juxtaposition of `f_1` and `(2)^3`. It
    // is the power of a call when `f(1)` is a function.
    if (head === 'InvisibleOperator') {
      const i = ops.findIndex(
        (op, i) =>
          operator(op) === 'Subscript' &&
          resultOf(op, visit(op)) === 'function' &&
          isArgumentGroup(ops[i + 1] ?? null)
      );
      if (i >= 0) {
        const applied = applyToGroup(ops[i], ops[i + 1]);
        return visit(
          ops.length === 2
            ? applied
            : [head, ...ops.slice(0, i), applied, ...ops.slice(i + 2)]
        );
      }
    }
    const fn = [
      head,
      ...ops.flatMap((op, i) => {
        if (head === 'Assign' && i === 0) return [op];
        const value = visit(op);
        // The canonical form reads a call only in one flat juxtaposition.
        return head === 'InvisibleOperator' &&
          operator(op) === 'Apply' &&
          operator(value) === 'InvisibleOperator'
          ? operands(value)
          : [value];
      }),
    ] as [string, ...MathJsonExpression[]];
    return isFunctionObject(node) ? { ...node, fn } : fn;
  };
  return visit(expr);
}

/** The argument that the subscript `index` gives. */
function argumentOf(index: MathJsonExpression): MathJsonExpression {
  return (
    (operator(index) === 'Delimiter' ? operand(index, 1) : index) ?? 'Nothing'
  );
}

/** Whether `expr` is a group in parentheses, or a postfix of one: `(3)`,
 * `(3)^2`, `(A)^T`. A group in square brackets is an index. */
function isArgumentGroup(expr: MathJsonExpression | null): boolean {
  const head = operator(expr);
  if (isGroupPostfixOperator(head)) return isArgumentGroup(operand(expr, 1));
  return (
    head === 'Delimiter' && !stringValue(operand(expr, 2))?.startsWith('[')
  );
}

/** The application of `callee` to the arguments of `list`, an argument group.
 * A postfix applies to the result: `P_2(3)^2` is `(P_2(3))^2`. */
function applyToGroup(
  callee: MathJsonExpression,
  list: MathJsonExpression
): MathJsonExpression {
  const [first, ...rest] = operands(list);
  if (operator(list) !== 'Delimiter')
    return [operator(list), applyToGroup(callee, first), ...rest];
  if (first === undefined) return ['Apply', callee];
  return [
    'Apply',
    callee,
    ...(operator(first) === 'Sequence' ? operands(first) : [first]),
  ];
}

/** The arguments `args` in parentheses, as the LaTeX parser gives them. */
function group(args: readonly MathJsonExpression[]): MathJsonExpression {
  if (args.length === 0) return ['Delimiter'];
  return args.length === 1 && operator(args[0]) !== 'Sequence'
    ? ['Delimiter', args[0]]
    : [
        'Delimiter',
        args.length === 1 ? args[0] : ['Sequence', ...args],
        { str: '(,)' },
      ];
}

/** The characters of `text` that a symbol name can have: `maxval` for
 * `max val`, as the LaTeX parser reads `x_{\text{max val}}`. */
function nameCharacters(text: string): string {
  return text.replace(/[^\p{XIDC}]/gu, '');
}

/** Whether `node` is a string, and not the shorthand of a symbol. */
function isText(node: MathJsonExpression): boolean {
  return symbol(node) === null && stringValue(node) !== null;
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
 * is set for a number of the engine; `VariableFacts.isFactor()` answers for a
 * name of the program. */
type Binding = NameType & { rank: number; isFactor?: boolean };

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
      const isFunction = info.type.matches('function');
      const isIndexed =
        !info.type.isUnknown &&
        info.type.matches({
          kind: 'union',
          types: [INDEXED_COLLECTION_SHAPE_TYPE, 'tuple'],
        });
      return {
        type: isFunction ? 'function' : isIndexed ? 'list' : 'any',
        isDefined: isFunction && info.definedFunction === true,
        curriedArguments: isFunction ? curriedArgumentsOf(info.type.type) : 0,
        rank: RANK_ENGINE + depth,
        isFactor: !info.type.isUnknown && info.type.matches('number'),
      };
    }
    scope = scope.parent;
  }
  return undefined;
}

/** The bindings of a program, what it proves about them, and the spans of the
 * function literals that each `let` or `const` stores, keyed by the offset of
 * the statement. */
type ProgramBindings = {
  groups: readonly BindingGroup[];
  facts: VariableFacts;
  literals: ReadonlyMap<number, [number, number][]>;
};

/** The `literals` of `ProgramBindings`: the initializer itself, and an element
 * of a list, a tuple or a dictionary, as in `documentBindings()`. */
export function storedLiterals(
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

/** The binding of the program that `name` reads at `offset`. */
export function programBindingOf(
  { groups, literals }: Pick<ProgramBindings, 'groups' | 'literals'>,
  name: string,
  offset: number
): BindingGroup | undefined {
  const isIn = ([from, to]: readonly [number, number]) =>
    offset >= from && offset < to;
  // The initializer of a `let` reads the names outside the statement: in
  // `let θ = $\theta / 2$`, `\theta` is an outer `theta` when there is one. A
  // function literal reads the variable that the statement declares.
  return bindingsAt(groups, name, offset).find(
    ({ kind, declaration }) =>
      kind !== 'variable' ||
      declaration === undefined ||
      !isIn(declaration) ||
      literals.get(declaration[0])?.some(isIn)
  );
}

/** The type of a name that `group` binds. `other` is the type of a value that
 * gives no meaning to a subscript. */
function typeOfBinding(
  { facts }: ProgramBindings,
  group: BindingGroup,
  other: 'any' | 'unknown'
): NameType {
  const subscript = facts.subscriptOf(group);
  if (subscript === 'argument') return { type: 'function', isDefined: true };
  return { type: subscript === 'index' ? 'list' : other };
}

/** How `name` is bound at `offset`: by the program, by the engine
 * (`engineBindingOf()`), or as a free name of the program.
 * `undefined` for a name that is none of them, and for a library name. */
function bindingOf(
  ce: ComputeEngine,
  program: ProgramBindings,
  name: string,
  offset: number
): Binding | undefined {
  const { groups } = program;
  const outside = programBindingOf(program, name, offset);
  if (outside !== undefined)
    return {
      type: outside.kind === 'function' ? 'function' : 'any',
      isDefined: outside.kind === 'function',
      rank: outside.scope[1] - outside.scope[0],
    };

  const engineBinding = engineBindingOf(ce, name);
  if (engineBinding !== undefined) return engineBinding;
  if (bindingsAt(groups, name, offset).length > 0)
    return { type: 'any', rank: RANK_OWN_INITIALIZER };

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
      const { rank: _, ...value } = binding;
      result.set(name, { ...value, letter });
    }
  }
  return result;
}

/** Whether `source` writes a name with the part `word` (`varepsilon_r` for
 * `varepsilon`) other than as a LaTeX command. */
function writesNamePart(source: string, word: string): boolean {
  // No lookbehind assertion: Safari before 16.4 does not support it
  return new RegExp(
    `(?:^|[^\\\\\\p{L}\\p{N}])${word}(?![\\p{L}\\p{N}])`,
    'u'
  ).test(source);
}

/** The names that can have a subscript in `expr`, the MathJSON of an island:
 * `x` for `x_1`, which is one name when the island does not know `x`. */
function subscriptedNames(expr: MathJsonExpression): Set<string> {
  const names = new Set<string>();
  const visit = (node: MathJsonExpression): void => {
    const head = operator(node);
    // The raw form of the name `x_θ` is a string.
    const name = symbol(node) ?? stringValue(node) ?? head;
    for (let i = name.indexOf('_'); i > 0; i = name.indexOf('_', i + 1))
      names.add(name.slice(0, i));
    const ops = operands(node);
    if ((head === 'Subscript' || head === 'At') && ops.length > 0) {
      const base = symbol(ops[0]);
      if (base !== null) names.add(base);
    }
    for (const op of ops) visit(op);
  };
  visit(expr);
  return names;
}

/** The words of an island that are a label when they are a subscript, and not an
 * index: `max` for `\max`, `\mathrm{max}` and `\operatorname{max}`. A variable of
 * the program in `\mathrm{}` is an index, and so is the command of a letter:
 * `\beta` is not the function `Beta`. `readSubscripts()` reads a `\text{}`. */
function labelWords(
  ce: ComputeEngine,
  program: ProgramBindings,
  { latex, offset }: Island
): string[] {
  const upright = [
    ...latex.matchAll(/\\(?:mathrm|operatorname)\{([a-zA-Z]{2,})\}/g),
  ].map(([, word]) => word);
  const words = commandWords(latex);
  const letters = lettersOfLatex(latex, words).commands;
  return [
    ...upright.filter(
      (word) => programBindingOf(program, word, offset) === undefined
    ),
    ...[...words].filter((word) => {
      const name = letters.has(word) ? undefined : canonicalLibraryName(word);
      return name !== undefined && ce._isLibraryFunction(name);
    }),
  ];
}

/** The numbers that are a subscript in `latex`: `12` for `x_{12}`, and `1` and
 * `12` for `x_12`, which the two grammars of LaTeX read in two ways. */
function numberSubscripts(latex: string): string[] {
  return [...latex.matchAll(/_\s*\{?\s*(\d+)/g)].flatMap(([, digits]) => [
    digits,
    digits[0],
  ]);
}

/** Give the names of the island at `offset` the types that a subscript needs,
 * and add the names of `bases` that have such a type. A subscript of `labels`
 * is a part of the name. So is one of `numbers` in the body of the function
 * itself: `x_0` in `function x(t) { $x_0 + 2t$ }` is not a call with no end. */
function addSubscriptTypes(
  program: ProgramBindings,
  names: Map<string, IslandName>,
  bases: Iterable<string>,
  labels: readonly string[],
  numbers: readonly string[],
  offset: number
): void {
  for (const base of bases) {
    if (names.has(base)) continue;
    const group = programBindingOf(program, base, offset);
    if (group === undefined) continue;
    const type = typeOfBinding(program, group, 'any');
    if (type.type !== 'any') names.set(base, type);
  }
  for (const [name, value] of [...names]) {
    const base = programBindingOf(program, value.letter ?? name, offset);
    if (base !== undefined)
      names.set(name, {
        ...value,
        ...(value.type === 'any' ? typeOfBinding(program, base, 'any') : {}),
        curriedArguments: program.facts.curriedArguments(base),
      });
    const { type, isDefined } = names.get(name)!;
    if (type === 'any') continue;
    // `x_1` is an element of `x` only when the program has no name `x_1`.
    for (const { name: joined } of program.groups) {
      if (!joined.startsWith(`${name}_`) || names.has(joined)) continue;
      const group = programBindingOf(program, joined, offset);
      if (group !== undefined)
        names.set(joined, typeOfBinding(program, group, 'unknown'));
    }
    const [from, to] = base?.declaration ?? [0, 0];
    const isInOwnBody = isDefined === true && offset >= from && offset < to;
    for (const label of isInOwnBody ? [...labels, ...numbers] : labels) {
      const joined = `${name}_${label}`;
      if (!names.has(joined)) names.set(joined, { type: 'unknown' });
    }
  }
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
      island,
      calls: calledNames(island.expr),
      bases: island.latex.includes('_')
        ? subscriptedNames(island.expr)
        : undefined,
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
      ({ calls, bases, commands, written }) =>
        written !== undefined ||
        commands.length > 0 ||
        [...calls, ...(bases ?? [])].some((x) => source.includes(x))
    )
  )
    return result;

  const members = protocolFunctionMembers(ast);
  const groups = documentBindings(ast, source, {
    binderSites: (node, isBound, declarationOf) =>
      binderSitesOf(ce, node, source, members, isBound, declarationOf),
    engineRules: { defined: definedOutsideProgram(ce) },
  });
  const facts = variableFacts(ce, ast, groups);
  const { isFactor } = facts;
  const program = { groups, facts, literals: storedLiterals(ast) };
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
  for (const { island, calls, bases, commands, written } of reads) {
    const { offset } = island;
    const names = new Map<string, IslandName>();
    for (const name of calls)
      if (isFactor(name, offset)) names.set(name, { type: 'any' });
    if (commands.length > 0)
      for (const { name, kind } of groups) {
        if (kind === 'type' || names.has(name)) continue;
        // `\pi` is always the constant: `$2\pi(3)$` is 6π in a program that
        // defines a function `pi`.
        if (name === 'pi') continue;
        if (!name.split('_').some((part) => commands.includes(part))) continue;
        const [binding] = bindingsAt(groups, name, offset);
        if (binding !== undefined)
          names.set(name, {
            type: binding.kind === 'function' ? 'function' : 'any',
            isDefined: binding.kind === 'function',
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
    if (bases !== undefined)
      addSubscriptTypes(
        program,
        names,
        bases,
        labelWords(ce, program, island),
        numberSubscripts(island.latex),
        offset
      );
    if (names.size > 0) result.set(offset, names);
  }
  return result;
}
