import type { MathJsonExpression } from '../math-json/types.js';
import { operand, operands, operator, symbol } from '../math-json/utils.js';
import { FatalParsingError, type ParsingDiagnostic } from './diagnostics.js';
import { parseEpsil } from './parse-epsil.js';

//
// The interface of an Epsil program: the names that it imports and the names
// that it exports, read from the source alone (no engine, no evaluation, no
// resolver). A notebook builds its dependency graph from it: a cell reads its
// imports and defines its exports. See
// `docs/EPSIL-LANGUAGE-MODEL.md`, "Imports and exports".
//

/** An imported name of {@link ProgramInterface}. */
export type ProgramImport = {
  /** The string after `from`, or after `import` in `import "…" as x`.
   * Absent for an import of a name that the host supplies (`import x`). */
  specifier?: string;
  /** The source range of the specifier string, quotes included: a host
   * that renames a source rewrites the string there. Present when
   * `specifier` is. */
  specifierRange?: [number, number];
  /** The name in the exporter. `"*"` for `from "…" import all`, which names
   * no name (`*` cannot be the name of a symbol). `"default"` for
   * `import "…" as x`. */
  name: string;
  /** The name in the program: the name after `as`, or `name`. */
  local: string;
  /** `true` for `import "…" as x`, which takes the source as a whole: for
   * a file module, the namespace `x`, whose members the program reads as
   * `x::name`; for a source that a host supplies, the same import as
   * `from "…" import default as x`. */
  whole?: true;
  /** The source range of the item, `name` or `name as local`; for
   * `import "…" as x`, from the string to `x`. */
  range: [number, number];
};

/** An exported name of {@link ProgramInterface}. */
export type ProgramExport = {
  /** The name in the program. */
  local: string;
  /** The name that importers use: the name after `as`, or `local`. */
  name: string;
  /** What the program declares under `local` at its top level: a `type`
   * (with its constructor, when it has one; a variant of a sum type is a
   * type), a `protocol`, or else a `value` (a constant, a function, or a
   * name that the program imports, whatever it names in its source). */
  kind: 'value' | 'type' | 'protocol';
  /** The source range of the item: `local` or `local as name` in an export
   * list, the name of the declaration in the prefix form (`export const
   * k = 5`). */
  range: [number, number];
};

/** The result of {@link programInterface}. */
export type ProgramInterface = {
  imports: ProgramImport[];
  exports: ProgramExport[];
  /** The diagnostics of the parser, for the whole source. */
  diagnostics: ParsingDiagnostic[];
};

/**
 * The names that the Epsil program `source` imports and exports, from its
 * top-level `import` and `export` statements, in the order of the source.
 * The function parses the source and does nothing else: it needs no engine,
 * and it does not check that a name resolves or that an exported name is
 * declared.
 *
 * ```ts
 * programInterface('import gain as g\nexport const k = 2 * g');
 * // ➔ imports: [{ name: 'gain', local: 'g', range: [7, 16] }]
 * //   exports: [{ local: 'k', name: 'k', kind: 'value', range: [30, 31] }]
 * ```
 *
 * A statement that is not a direct statement of the program (an `import` in
 * a block) is not part of the interface; it has a diagnostic.
 */
export function programInterface(source: string): ProgramInterface {
  let program: MathJsonExpression;
  let diagnostics: ParsingDiagnostic[];
  try {
    [program, diagnostics] = parseEpsil(source);
  } catch (e) {
    // A `#error` pragma throws: it is a diagnostic of the whole source.
    if (!(e instanceof FatalParsingError)) throw e;
    return {
      imports: [],
      exports: [],
      diagnostics: [
        {
          severity: 'error',
          message: ['error-directive', e.message],
          range: [0, source.length],
        },
      ],
    };
  }

  return programInterfaceOf(program, diagnostics);
}

/**
 * The interface of the parsed program `program`, as `programInterface()`
 * gives it for its source; `diagnostics` are the diagnostics of the parse.
 * For a caller that also reads the statements of the program (the loader of
 * file modules, `modules.ts`), so that the source is parsed once.
 */
export function programInterfaceOf(
  program: MathJsonExpression,
  diagnostics: ParsingDiagnostic[]
): ProgramInterface {
  const imports: ProgramImport[] = [];
  const exports: ProgramExport[] = [];
  const statements = operator(program) === 'Program' ? operands(program) : [];
  const kinds = declaredKinds(statements);
  for (const statement of statements) {
    const head = operator(statement);
    if (head === 'Import') {
      const source = operand(statement, 1);
      const specifier =
        source !== null && typeof source === 'object' && 'str' in source
          ? source.str
          : undefined;
      const specifierFields =
        specifier === undefined || source === null
          ? {}
          : { specifier, specifierRange: rangeOf(source, statement) };
      for (const item of operands(statement).slice(1)) {
        const names = itemNames(item);
        if (names === null) continue;
        // `import all` is the symbol `All`; a name `All` is `(All, All)`.
        const all = symbol(item) === 'All';
        imports.push({
          ...specifierFields,
          name: all ? '*' : names[0],
          local: all ? '*' : names[1],
          ...(isWholeSourceItem(item) ? { whole: true as const } : {}),
          range: rangeOf(item, statement),
        });
      }
    } else if (head === 'Export') {
      for (const item of operands(statement)) {
        const names = itemNames(item);
        if (names === null) continue;
        exports.push({
          local: names[0],
          name: names[1],
          kind: kinds.get(names[0]) ?? 'value',
          range: rangeOf(item, statement),
        });
      }
    }
  }
  return { imports, exports, diagnostics };
}

/** The names of the types and the protocols that the top-level
 * `statements` declare: a `type`, a sum type and each of its variants, a
 * `protocol`. */
function declaredKinds(
  statements: readonly MathJsonExpression[]
): Map<string, 'type' | 'protocol'> {
  const kinds = new Map<string, 'type' | 'protocol'>();
  for (const statement of statements) {
    const head = operator(statement);
    const name = symbol(operand(statement, 1));
    if (name === null) continue;
    if (head === 'DeclareProtocol') kinds.set(name, 'protocol');
    else if (head === 'DeclareType') kinds.set(name, 'type');
    else if (head === 'DeclareSumType') {
      kinds.set(name, 'type');
      // `["DeclareSumType", name, ["Tuple", "variant", "payload"], …]`
      for (const variant of operands(statement).slice(1)) {
        const v = operand(variant, 1);
        if (v !== null && typeof v === 'object' && 'str' in v)
          kinds.set(v.str, 'type');
      }
    }
  }
  return kinds;
}

/** Whether `item` is the item of `import "…" as x`:
 * `["Tuple", default, x, Whole]`. */
export function isWholeSourceItem(item: MathJsonExpression | null): boolean {
  return (
    operator(item) === 'Tuple' &&
    operands(item).length === 3 &&
    symbol(operand(item, 1)) === 'default' &&
    symbol(operand(item, 3)) === 'Whole'
  );
}

/** The two names of an item, `[name, name]` for a symbol and `[a, b]` for
 * `["Tuple", a, b]` (or `["Tuple", a, b, Whole]`), or `null` for another
 * shape. */
function itemNames(item: MathJsonExpression): [string, string] | null {
  const name = symbol(item);
  if (name !== null) return [name, name];
  if (operator(item) !== 'Tuple') return null;
  const a = symbol(operand(item, 1));
  const b = symbol(operand(item, 2));
  return a === null || b === null ? null : [a, b];
}

/** The source range of `node`, or of `statement` when the node has none. */
function rangeOf(
  node: MathJsonExpression,
  statement: MathJsonExpression
): [number, number] {
  for (const x of [node, statement]) {
    if (typeof x === 'object' && x !== null && 'sourceOffsets' in x) {
      const offsets = x.sourceOffsets;
      if (offsets !== undefined) return [offsets[0], offsets[1]];
    }
  }
  return [0, 0];
}
