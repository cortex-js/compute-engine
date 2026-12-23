import type { ComputeEngine } from '../compute-engine.js';
import type { ImportResolver } from '../compute-engine/global-types.js';
import type { MathJsonExpression } from '../math-json/types.js';
import {
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import { CancellationError } from '../common/interruptible.js';
import type { Type } from '../common/type/types.js';
import { typeToString } from '../common/type/serialize.js';
import { widenLocalType } from '../compute-engine/boxed-expression/boxed-value-definition.js';

import {
  collectDeclarations,
  collectSourceTypes,
  receiverTypeOf,
  spanOf,
  visibleBindings,
  type Context,
} from './completion.js';
import { inferredDeclarationTypes } from './check-epsil.js';
import { islandParser } from './latex-islands.js';
import { documentBindings } from './occurrences.js';
import { parseEpsil } from './parse-epsil.js';
import {
  definedOutsideProgram,
  exportedNames,
} from './resolve-library-names.js';

//
// The types of the `let` and `const` declarations that write no type, for
// an editor that shows them in the text (`const another = 5  : integer`).
// A top-level declaration has the type that the static check infers, as in
// the hover (CE-2656). A declaration in a body has the type that completion
// gives the name (CE-1661): the type of a literal value, widened as the
// engine widens it, and the result type of the callee of a call. A
// declaration whose type is not known either way has no hint.
//

/** The type of a declaration that writes none. */
export type EpsilInlayHint = {
  /** The offset after the declared name, where a type annotation goes
   * (`let a▮ = 5`): an editor that inserts `: <type>` there writes the
   * annotation. */
  offset: number;
  /** The end of the declaration statement (`let a = 5▮`), for an editor that
   * shows the type at the end of the statement. */
  end: number;
  /** The name declared. */
  name: string;
  /** The type, in the syntax of a type annotation (`integer`,
   * `list<real>`). */
  type: string;
};

/** Whether a `Declare` node is a `const`: its attributes hold
 * `constant: True`. */
function isConstant(node: MathJsonExpression): boolean {
  return operands(operand(node, 2)).some(
    (kv) =>
      operator(kv) === 'KeyValuePair' &&
      symbol(operand(kv, 1)) === 'constant' &&
      symbol(operand(kv, 2)) === 'True'
  );
}

/** The value of a `Declare` node: the `value` attribute. */
function valueOf(node: MathJsonExpression): MathJsonExpression | null {
  const kv = operands(operand(node, 2)).find(
    (kv) =>
      operator(kv) === 'KeyValuePair' && symbol(operand(kv, 1)) === 'value'
  );
  return kv === undefined ? null : operand(kv, 2);
}

/** The types that say nothing about a value. */
const UNINFORMATIVE: ReadonlySet<string> = new Set([
  'any',
  'unknown',
  'expression',
  'value',
  'error',
]);

/**
 * The types of the `let` and `const` declarations of `source` that write
 * no type, in the order of the source.
 *
 * The type of a top-level declaration is the type that the static check of
 * `checkEpsil()` infers from its value (`inferredDeclarationTypes()`):
 * with `const t = 54`, `let q = t + 1` is `number` and `const c = t + 1` is
 * `integer`. The type of a declaration in a body, and of a top-level one
 * that the check gives no type, is the type that `epsilCompletions()`
 * gives the name, widened for a `let` as the engine widens the value of a
 * variable, so that the hint written as an annotation admits what the
 * program may assign: the type of a literal value (`const a = 5` is `integer`,
 * `let a = 5` is `number`, `let s = "ab"` is `string`); the type of a value
 * made by the constructor of a nominal type of the source
 * (`let c = Circle(1)`); and the declared result type of a function that
 * the engine defines (`const m = length(xs)` is `infinity | integer`,
 * `let n = length(xs)` is `number`), except where a function that maps
 * over a list may return a list. A declaration whose
 * value is of another form, and one whose type is `any`, `unknown`,
 * `expression`, `value` or `error`, has no hint. A `let` that declares a
 * type (`let a: real = 5`), a declaration with no value (`let a`) and a
 * function have no hint.
 *
 * The source is parsed and not evaluated; for the types of the top-level
 * declarations, it is checked as `checkEpsil()` checks it, which changes
 * nothing on `ce`. The options are those of `epsilCompletions()`.
 */
export function epsilInlayHints(
  ce: ComputeEngine,
  source: string,
  options?: {
    typeNames?: readonly string[];
    protocolNames?: readonly string[];
    sumVariants?: Readonly<Record<string, string>>;
    parseLatex?: (latex: string) => MathJsonExpression;
    resolveImport?: ImportResolver;
  }
): EpsilInlayHint[] {
  let ast: MathJsonExpression | null = null;
  try {
    [ast] = parseEpsil(source, undefined, {
      typeNames: [...ce._typeResolver.names, ...(options?.typeNames ?? [])],
      protocolNames: options?.protocolNames,
      sumVariants: options?.sumVariants,
      parseLatex: islandParser(ce, options?.parseLatex),
    });
  } catch {
    // A `#error` pragma throws: no tree.
    return [];
  }
  if (ast === null) return [];

  const sourceTypes = collectSourceTypes(ast, options?.sumVariants);
  const declarations = collectDeclarations(ast, options?.resolveImport);
  const groups = documentBindings(ast, source, {
    defined: definedOutsideProgram(ce),
    exportedNames: exportedNames(options?.resolveImport),
  });
  const typeNames = new Set([
    ...(options?.typeNames ?? []),
    ...sourceTypes.keys(),
    ...[...sourceTypes.values()].flatMap((declared) =>
      declared.kind === 'sum'
        ? declared.variants
            .filter((v) => v.payload !== undefined)
            .map((v) => v.name)
        : []
    ),
  ]);

  // The types that the static check infers for the top-level declarations,
  // computed once, when a top-level statement is a `Declare` that writes no
  // type.
  const topLevel = new Set(operator(ast) === 'Program' ? operands(ast) : [ast]);
  let inferred: Map<number, Type> | undefined;
  const inferredType = (start: number): Type | undefined => {
    inferred ??= inferTypes(ce, source, options);
    return inferred.get(start);
  };

  const hints: EpsilInlayHint[] = [];
  const visit = (node: MathJsonExpression) => {
    if (operator(node) === 'Declare') hint(node);
    for (const op of operands(node)) visit(op);
  };
  const hint = (node: MathJsonExpression) => {
    const nameNode = operand(node, 1);
    const name = symbol(nameNode);
    const nameSpan = spanOf(nameNode);
    const statement = spanOf(node);
    if (name === null || nameSpan === undefined || statement === undefined)
      return;
    // A top-level declaration that writes no type has the type that the
    // static check infers (`let q = t + 1` is a `number`), as in the hover.
    if (topLevel.has(node) && stringValue(operand(node, 2)) === null) {
      const type = inferredType(nameSpan[0]);
      const text = type === undefined ? undefined : typeToString(type);
      if (text !== undefined && !UNINFORMATIVE.has(text)) {
        hints.push({
          offset: nameSpan[1],
          end: statement[1],
          name,
          type: text,
        });
        return;
      }
    }
    const declaration = declarations.get(nameSpan[0]);
    if (declaration?.kind !== 'literal' && declaration?.kind !== 'call') return;
    // The binding that the statement declares, and the names visible at
    // the statement, where the callee of its value is resolved.
    const group = groups.find(
      (g) =>
        g.name === name &&
        g.occurrences.some(
          (o) => o.role === 'definition' && o.start === nameSpan[0]
        )
    );
    if (group === undefined) return;
    const visible = visibleBindings(groups, '', statement[0]);
    visible.set(name, group);
    // The callee is the binding that the walk resolved at its name, which
    // may be a declaration of an enclosing scope written after a function
    // body (`let length = …` after `function g() { const n = length(xs) }`).
    // A callee that the walk left free is the library's. A callee whose
    // name the call does not start with (`(length)(xs)`) keeps the binding
    // visible at the statement. A declaration that shadows its callee
    // (`const f = f(1)`) keeps its own binding: the callee then resolves to
    // a binding of the source, and the declaration has no hint.
    if (declaration.kind === 'call' && declaration.callee !== name) {
      const at = spanOf(valueOf(node))?.[0];
      const callee = groups.find(
        (g) =>
          g.name === declaration.callee &&
          g.occurrences.some((o) => o.start === at)
      );
      if (callee?.kind === 'free') visible.delete(declaration.callee);
      else if (callee !== undefined) visible.set(declaration.callee, callee);
    }
    const context: Context = {
      ce,
      nodes: [],
      indices: [],
      ast,
      visible,
      declarations,
      sourceTypes,
      text: source,
      typeNames,
    };
    // A type that the engine refuses to build gives no hint for this
    // declaration, and leaves the hints of the others.
    let text: string;
    try {
      let type = receiverTypeOf(context, nameNode);
      if (type === undefined) return;
      // The value of a variable is widened as the engine widens it (`let n =
      // length(xs)` is a `number` variable), so that the hint written as the
      // annotation admits what the program may assign. A literal value is
      // widened already (`literalTypeText()`).
      if (declaration.kind === 'call' && !isConstant(node))
        type = widenLocalType(ce, type);
      text = typeToString(type);
    } catch {
      return;
    }
    if (UNINFORMATIVE.has(text)) return;
    hints.push({ offset: nameSpan[1], end: statement[1], name, type: text });
  };
  visit(ast);
  return hints;
}

/** The types of `inferredDeclarationTypes()`, or none when the check fails.
 * An expired time limit of `ce` is thrown. */
function inferTypes(
  ce: ComputeEngine,
  source: string,
  options:
    | {
        parseLatex?: (latex: string) => MathJsonExpression;
        resolveImport?: ImportResolver;
      }
    | undefined
): Map<number, Type> {
  try {
    return inferredDeclarationTypes(ce, source, {
      parseLatex: options?.parseLatex,
      resolveImport: options?.resolveImport,
    });
  } catch (error) {
    if (error instanceof CancellationError) throw error;
    return new Map();
  }
}
