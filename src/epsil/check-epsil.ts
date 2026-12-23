import { writtenValue } from '../common/program-names.js';
import type { ComputeEngine } from '../compute-engine.js';
import type { Scope } from '../compute-engine/global-types.js';
import type { Type } from '../common/type/types.js';
import { isTimeoutCancellation } from '../common/interruptible.js';
import { FatalParsingError, type ParsingDiagnostic } from './diagnostics.js';
import type { ExecuteEpsilOptions } from './execute-epsil.js';
import { nextEpsilBatchId } from './execute-epsil.js';
import { declaredTypeParameters, sumVariantNames } from './program-sites.js';
import { visibleNames } from '../compute-engine/scoped-registry.js';
import { parseEpsil } from './parse-epsil.js';
import { islandParser } from './latex-islands.js';
import { canonicalLibraryName } from './library-names.js';
import {
  isUnownedLibraryFunction,
  resolveLibraryNames,
} from './resolve-library-names.js';
import { staticDiagnostics } from './static-diagnostics.js';
import { checkableStatements } from './checkable-statements.js';

export interface CheckEpsilResult {
  /** The parse diagnostics, and the `static-type-error` and
   * `variable-redeclaration` diagnostics of the static pass. These are the
   * diagnostics that `executeEpsil` reports before it runs a statement. A
   * problem found only when a statement runs (a `runtime-error`) is not in
   * this list. */
  diagnostics: ParsingDiagnostic[];
}

/**
 * Check an Epsil program against a compute engine without running it.
 *
 * The program is parsed as `executeEpsil` parses it: the engine's declared
 * type names, protocol names and sum variants are known to the parser, so an
 * annotation that names a type the host declared is not an error. The static
 * pass then canonicalizes each statement in a scope of its own and rolls back
 * the types and protocols that the program declares. So the check assigns no
 * value, defines no function and declares no type on `ce`, and a host can run
 * it on a shared engine, for example after each edit of a program.
 *
 * When the parse gives an error, the static pass checks only the top-level
 * statements that hold no error and read no name that a statement with an
 * error may bind (`checkableStatements()`): the rest of the tree is a guess.
 *
 * An expired time limit of `ce` (`ce.withTimeLimit()`) is thrown to the
 * caller as a `CancellationError`.
 */
export function checkEpsil(
  ce: ComputeEngine,
  source: string,
  options?: ExecuteEpsilOptions
): CheckEpsilResult {
  return { diagnostics: writtenValue(checkProgram(ce, source, options)) };
}

/**
 * The types of the variables that the top-level `let` and `const`
 * declarations of `source` declare with no type annotation, keyed by the
 * offset of the name in its declaration: the type that the static pass of
 * `checkEpsil()` infers from the value, widened for a `let` as the engine
 * widens a variable (`let q = t + 1` is a `number`), and with the literal
 * types of the value widened for a `const` (`const q = t + 1` is an
 * `integer`).
 *
 * A declaration in a function body or a block, one whose value is a function
 * literal, and one in a statement that the static pass does not check (after
 * a parse error) has no entry. The check changes nothing on `ce`, as
 * `checkEpsil()`.
 */
export function inferredDeclarationTypes(
  ce: ComputeEngine,
  source: string,
  options?: ExecuteEpsilOptions
): Map<number, Type> {
  const types = new Map<number, Type>();
  checkProgram(ce, source, options, types);
  return types;
}

/**
 * The diagnostics of `checkEpsil()` on `source`, with the scope of the static
 * pass: the top-level definitions of the program, each with the type that the
 * pass gives it and no value. There is no scope when the parse throws or the
 * pass fails. The scope is a child of the lexical scope of `ce` when the check
 * starts. The interface of a file module in an editor
 * (`createEpsilModuleChecker()`): the types and the protocols that the program
 * declares or imports stay visible in the scope, and in no other
 * (`keepScopeRecords()`).
 */
export function checkedProgramScope(
  ce: ComputeEngine,
  source: string,
  options?: ExecuteEpsilOptions
): { scope: Scope | undefined; diagnostics: ParsingDiagnostic[] } {
  let scope: Scope | undefined;
  const diagnostics = writtenValue(
    checkProgram(ce, source, options, undefined, (s) => (scope = s), true)
  );
  return { scope, diagnostics };
}

/** The diagnostics of `checkEpsil()`. With `declarationTypes`, the static
 * pass records in it the types of `inferredDeclarationTypes()`; with
 * `onScope`, it gives the scope of the pass. */
function checkProgram(
  ce: ComputeEngine,
  source: string,
  options: ExecuteEpsilOptions | undefined,
  declarationTypes?: Map<number, Type>,
  onScope?: (scope: Scope) => void,
  keepRecords = false
): ParsingDiagnostic[] {
  const diagnostics: ParsingDiagnostic[] = [];
  let ast;
  try {
    const [parsed, parseDiagnostics] = parseEpsil(source, options?.url, {
      parseLatex: islandParser(ce, options?.parseLatex),
      allowHostPragmas: options?.allowHostPragmas ?? false,
      typeNames: ce._typeResolver.names,
      protocolNames: visibleNames(ce._protocolRegistry),
      sumVariants: sumVariantNames(ce),
      typeParameters: (name) => declaredTypeParameters(ce, name),
      deadline: ce._deadlineFrame,
      isLibraryFunction: (name) => isUnownedLibraryFunction(ce, name),
    });
    ast = resolveLibraryNames(
      parsed,
      source,
      ce,
      options?.resolveImport ?? ce.importResolver
    );
    diagnostics.push(...parseDiagnostics);
  } catch (e) {
    // A `#error` directive throws while it parses; `executeEpsil` reports it
    // as this diagnostic too.
    if (e instanceof FatalParsingError && !isTimeoutCancellation(e)) {
      diagnostics.push({
        severity: 'error',
        message: ['error-directive', e.message],
        range: [0, source.length],
      });
      return diagnostics;
    }
    throw e;
  }
  const checkable = checkableStatements(ast, source, diagnostics);
  if (checkable !== null) {
    // The pass runs under a batch id of its own, as in `executeEpsil`: the
    // protocol registry stamps an implementation with the id, so that a second
    // implementation block for one type and protocol in the same program is
    // an error.
    const enclosingBatch = ce._epsilBatchId;
    const enclosingLibraryName = ce._epsilLibraryName;
    // The resolver of the `import` statements, as in `executeEpsil`. The
    // imports are bound in the scope of the pass, which the pass pops.
    const enclosingResolver = ce.importResolver;
    ce._epsilBatchId = nextEpsilBatchId();
    ce._epsilLibraryName = canonicalLibraryName;
    if (options?.resolveImport !== undefined)
      ce.importResolver = options.resolveImport;
    try {
      staticDiagnostics(ce, checkable, source, diagnostics, {
        declarationTypes,
        onScope,
        keepRecords,
      });
    } finally {
      ce._epsilBatchId = enclosingBatch;
      ce._epsilLibraryName = enclosingLibraryName;
      ce.importResolver = enclosingResolver;
    }
  }
  return diagnostics;
}
