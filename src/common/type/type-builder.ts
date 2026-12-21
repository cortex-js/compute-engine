import { makeNumericRangeType } from './numeric-range.js';
import type { NumericPrimitiveType } from './types.js';
import {
  TypeNode,
  FunctionSignatureNode,
  ConstrainedTypeNode,
  TypeVariableNode,
  UnionTypeNode,
  IntersectionTypeNode,
  NegationTypeNode,
  GroupTypeNode,
  ListTypeNode,
  VectorTypeNode,
  MatrixTypeNode,
  TensorTypeNode,
  TupleTypeNode,
  RecordTypeNode,
  ObjectTypeNode,
  ArrayTypeNode,
  DictionaryTypeNode,
  SetTypeNode,
  BroadcastableTypeNode,
  CollectionTypeNode,
  ExpressionTypeNode,
  SymbolTypeNode,
  NumericTypeNode,
  PrimitiveTypeNode,
  TypeReferenceNode,
  ValueNode,
  ASTVisitor,
  visitNode,
  NamedElementNode,
  DimensionNode,
} from './ast-nodes.js';
import {
  Type,
  NamedElement,
  TypeResolver,
  TypeParameter,
  TypeReference,
  FunctionSignature,
  makeRecordType,
} from './types.js';
import {
  TypeVariableError,
  aliasDefinitionAt,
  freeTypeVariables,
  lengthBoundOf,
  markValueVariables,
  valueVariableNamesOf,
  satisfiesTypeBound,
  substituteTypeVariables,
} from './instantiate.js';
import type { TypeVariableErrorCode } from './instantiate.js';
import { typeToString } from './serialize.js';
import {
  applyTypeReference,
  noteShapedCellCheck,
  recordForwardArity,
  recordShapedCellUse,
} from './reference.js';
import {
  cellTypeMayCarryDimensions,
  referencesWithoutDefinition,
} from './primitive.js';

/** The `dimensions` and `dimensionVariables` of a list type with a shape. */
type BuiltDimensions = {
  dimensions: number[];
  dimensionVariables?: (string | undefined)[];
};

/**
 * Refuse a dimensioned spelling whose cell type is not allowed. One rule
 * for every head (`list<U^n>`, `vector<U>`, `matrix<U>`, `tensor<U>`, with
 * or without a shape): the cells cannot be lists
 * (`cellTypeMayCarryDimensions` in `primitive.ts`, the one predicate that
 * the engine's literal typing asks too). Every other cell type is accepted:
 * `matrix<boolean>`, `vector<string^2>`, `tensor<tuple<number, number>>`.
 * The shape is spelled in one place, on the outer head, so
 * `list<list<integer^3>^2>`, `matrix<list<integer>>` and
 * `tensor<list<integer>>` are refused, and the error names the spelling
 * with one shape (`matrix<integer^(2x3)>`) when it can be found.
 *
 * `outer` is the shape of the spelling, absent for a tensor of unknown
 * rank. User decisions of 2026-10-21 (no list cells) and 2026-10-22 (one
 * cell rule for every head), recorded in
 * `docs/plans/2026-10-21-list-element-tensor-cell.md` and
 * `docs/plans/2026-10-22-list-lengths-and-tensor-shapes.md` (option U).
 */
function checkTensorCells(
  head: 'list' | 'vector' | 'matrix' | 'tensor',
  cells: Type,
  outer?: BuiltDimensions
): void {
  if (cellTypeMayCarryDimensions(cells, undefined, aliasDefinitionAt)) {
    // A reference with no definition passes the test for now. Record the
    // use, so that the declaration that defines it applies the test again.
    if (
      typeof cells === 'object' &&
      (cells.kind === 'reference' ||
        cells.kind === 'union' ||
        cells.kind === 'intersection')
    )
      noteShapedCellCheck();
    const pending = referencesWithoutDefinition(cells, aliasDefinitionAt);
    if (pending.length > 0) {
      const spelling =
        outer === undefined
          ? `tensor<${typeToString(cells)}>`
          : typeToString({ kind: 'list', elements: cells, ...outer });
      for (const ref of pending)
        recordShapedCellUse(ref, typeToString(ref), spelling);
    }
    return;
  }
  const cellText = typeToString(cells);
  const spelled =
    outer === undefined ? `tensor<${cellText}>` : `${head}<${cellText}^…>`;
  // The advice reads the definition of an alias (`Row` for
  // `vector<integer^3>` gives `matrix<integer^(2x3)>`), at its arguments
  // when the alias is generic, as the test above does.
  let shapeCells = cells;
  for (let i = 0; i < 16; i++) {
    if (
      typeof shapeCells === 'string' ||
      shapeCells.kind !== 'reference' ||
      !shapeCells.alias ||
      shapeCells.def === undefined
    )
      break;
    shapeCells = aliasDefinitionAt(shapeCells) ?? shapeCells.def;
  }
  const nested = nestedListSpelling(shapeCells, outer);
  const merged = mergedShapeSpelling(shapeCells, outer);
  const advice =
    nested !== undefined
      ? `Write \`${nested}\` for rows of any lengths`
      : merged !== undefined
        ? `Write \`${merged}\`, with the shape in one place`
        : 'Spell the shape in one place, on the outer head: `matrix<T^(2x3)>` for two rows of three cells of type `T`, `tensor<T>` for any rank';
  throw new Error(
    `The cells of a ${
      head === 'list' ? 'list with a length' : head
    } cannot be lists, but \`${spelled}\` names \`${cellText}\` as its cell type. ${advice}`
  );
}

/**
 * The spelling with nested plain lists for a shape whose cell type `cells`
 * is a plain list (a list with no length). Such a cell admits lists of
 * different lengths, so a rectangular spelling would refuse values that the
 * written type allows: `list<list<integer>^2>` gives `list<list<integer>>`,
 * not `matrix<integer^(2x?)>`. There is one plain list for each axis of
 * `outer` around `cells`. Otherwise `undefined`.
 */
function nestedListSpelling(
  cells: Type,
  outer: BuiltDimensions | undefined
): string | undefined {
  if (outer === undefined) return undefined;
  if (typeof cells === 'string' || cells.kind !== 'list') return undefined;
  if (cells.dimensions !== undefined) return undefined;
  let result: Type = cells;
  for (let i = 0; i < outer.dimensions.length; i++)
    result = { kind: 'list', elements: result, dimensions: undefined };
  return typeToString(result);
}

/**
 * The spelling with one shape for a shape written in two places: the outer
 * shape `outer` followed by the shape of the cell type `cells`, when `cells`
 * is a list with a length or a shape whose own cells are not lists.
 * `list<list<integer^3>^2>` gives `matrix<integer^(2x3)>`. Otherwise
 * `undefined`.
 */
function mergedShapeSpelling(
  cells: Type,
  outer: BuiltDimensions | undefined
): string | undefined {
  if (outer === undefined) return undefined;
  if (typeof cells === 'string' || cells.kind !== 'list') return undefined;
  if (!Array.isArray(cells.dimensions)) return undefined;
  if (!cellTypeMayCarryDimensions(cells.elements)) return undefined;
  const inner = cells.dimensions;
  const dimensions = [...outer.dimensions, ...inner];
  const hasVariables =
    outer.dimensionVariables !== undefined ||
    cells.dimensionVariables !== undefined;
  const dimensionVariables = hasVariables
    ? [
        ...(outer.dimensionVariables ?? outer.dimensions.map(() => undefined)),
        ...(cells.dimensionVariables ?? inner.map(() => undefined)),
      ]
    : undefined;
  return typeToString({
    kind: 'list',
    elements: cells.elements,
    dimensions,
    ...(dimensionVariables !== undefined ? { dimensionVariables } : {}),
  });
}

export class TypeBuilder implements ASTVisitor<Type> {
  private typeResolver: TypeResolver;

  /** The type VARIABLES in scope, innermost last: the pre-seed (a generic type
   * alias's own parameters) plus one frame per enclosing `where` clause. Their
   * declared BOUNDS are what A7 admission compares when a generic alias is
   * applied to an open argument. */
  private _typeVarScopes: (readonly TypeParameter[])[] = [];

  constructor(
    typeResolver?: TypeResolver,
    typeVars?: readonly TypeParameter[]
  ) {
    this.typeResolver = typeResolver ?? {
      forward: () => undefined,
      resolve: () => undefined,
      get names() {
        return [];
      },
    };
    if (typeVars !== undefined && typeVars.length > 0)
      this._typeVarScopes.push(typeVars);
  }

  buildType(node: TypeNode): Type {
    return visitNode(node, this);
  }

  visitFunctionSignature(node: FunctionSignatureNode): Type {
    const args: NamedElement[] = [];
    const optArgs: NamedElement[] = [];
    let variadicArg: NamedElement | undefined;
    let variadicMin: 0 | 1 | undefined;

    for (const argNode of node.arguments) {
      const element = this.buildNamedElement(argNode.element);
      // A parameter with a default value is always optional (the parser sets
      // the `optional` modifier), so it lands in `optArgs` below. The default
      // is frozen: a type is immutable.
      if (argNode.default !== undefined)
        element.default = Object.freeze({ ...argNode.default });

      switch (argNode.modifier) {
        case 'optional':
          optArgs.push(element);
          break;
        case 'variadic_zero':
          variadicArg = element;
          variadicMin = 0;
          break;
        case 'variadic_one':
          variadicArg = element;
          variadicMin = 1;
          break;
        default:
          args.push(element);
          break;
      }
    }

    const result = this.buildType(node.returnType);

    const signature: any = {
      kind: 'signature',
      args: args.length > 0 ? args : undefined,
      result,
    };

    // An EMPTY slot states nothing and leaves the field off; `pure` states the
    // empty set and attaches `[]`, which serializes back as ` pure`.
    if (node.effects !== undefined) signature.effects = node.effects;
    if (optArgs.length > 0) signature.optArgs = optArgs;
    if (variadicArg) {
      signature.variadicArg = variadicArg;
      signature.variadicMin = variadicMin;
    }

    return signature;
  }

  visitConstrainedType(node: ConstrainedTypeNode): Type {
    // The clause is built BEFORE its body: a generic-alias application inside
    // the body (`(Keyed<T>) -> T where T: value`) is admitted by comparing
    // `T`'s declared bound against the alias parameter's (A7), so the bounds
    // must already be in scope when the body is built. The PARSER seeds all
    // names before parsing any bound, so a bound referencing a clause
    // variable arrives here as a variable node — and is rejected by the
    // declaration-time ground-bound validation (§7.2), not by the parse.
    const typeParams: TypeParameter[] = node.typeParams.map((p) => {
      const param: TypeParameter = { name: p.name };
      if (p.bound !== undefined) {
        const bound = this.buildType(p.bound);
        // The current generic solver treats `: unknown` as its implicit
        // bound, so it normalizes to NO bound — one representation.
        // Migrating this legacy inference default is separate from bare
        // collection-family semantics (see ROADMAP.md).
        // Without this, the serializer's shorthand elision produced a
        // string that re-parsed with `bound: undefined` while the original
        // carried `bound: 'unknown'`, and the two behave differently in
        // the solver's upper-constraint collection and in polytype
        // α-equivalence (which compares bounds structurally).
        if (bound !== 'unknown') param.bound = bound;
      }
      if (p.protocols !== undefined && p.protocols.length > 0)
        param.protocols = p.protocols.map(
          (name) => this.typeResolver.protocolKey?.(name) ?? name
        );
      return param;
    });

    // `_valueNames` is keyed by NAME, so the clause's own variables start
    // unmarked: a variable of the same name that an earlier clause (another
    // arm of an intersection: `((vector<real^N>) -> real where N) & ((N) ->
    // N where N: string)`) or an enclosing clause marked as a value is a
    // different variable. The outer marks are restored once this clause is
    // built.
    const shadowedValueNames = typeParams
      .map((p) => p.name)
      .filter((name) => this._valueNames.delete(name));
    this._typeVarScopes.push(typeParams);
    let body: Type;
    try {
      body = this.buildType(node.body);
    } finally {
      this._typeVarScopes.pop();
    }
    // The clause's VALUE variables are known only once the whole body is
    // built (a length slot may come after a type-position use: `(n: N, x:
    // list<T^N>)`). The clause entries are this builder's own fresh objects,
    // so the kind is recorded on them here, and the body's type-position
    // occurrences are marked in one pass over the finished body.
    for (const p of typeParams)
      if (this._valueNames.has(p.name)) p.kind = 'value';
    body = markValueVariables(body, valueVariableNames(typeParams));
    for (const p of typeParams) this._valueNames.delete(p.name);
    for (const name of shadowedValueNames) this._valueNames.add(name);

    // The clause LIVES on the signature it quantifies. A clause on anything
    // else (a bare intersection, a union, a primitive) has no arm to scope
    // over — §7.2 rejects it here, where the declared type is boxed.
    if (typeof body === 'string' || body.kind !== 'signature')
      throw new TypeVariableError(
        'unsupported-variable-position',
        'A `where` clause can only quantify a function signature. To constrain one arm of an overload set, parenthesize it: `((list<T>) -> T where T) & …`'
      );

    const signature: FunctionSignature = { ...body, typeParams };
    return signature;
  }

  /** The declared upper bound of the in-scope type variable `name` (`any` when
   * unbounded), or `undefined` when no enclosing clause — nor the pre-seed —
   * declares it. */
  private variableBound(name: string): Type | undefined {
    for (let i = this._typeVarScopes.length - 1; i >= 0; i--) {
      const p = this._typeVarScopes[i].find((x) => x.name === name);
      if (p !== undefined) return p.bound ?? 'any';
    }
    return undefined;
  }

  visitTypeVariable(node: TypeVariableNode): Type {
    // A variable whose kind is ALREADY known to be a value (a length slot
    // seen earlier in the same body, or a pre-seeded clause entry that says
    // so) is built marked; the others are marked by the post-pass over the
    // finished body (`markValueVariables`).
    if (
      this._valueNames.has(node.name) ||
      this.typeParameter(node.name)?.kind === 'value'
    )
      return { kind: 'variable', name: node.name, value: true };
    return { kind: 'variable', name: node.name };
  }

  /** The in-scope variable names this build has met in a length slot or as
   * the argument of a value parameter. Kept on the builder, never written
   * onto a pre-seeded clause entry: a declaration's clause objects may be
   * shared with sibling declarations (the variants of a sum type), so the
   * route that owns them decides the kind from the finished body
   * (`valueVariableNamesOf`). */
  private readonly _valueNames = new Set<string>();

  /** The in-scope clause entry for `name` (innermost clause first), or
   * `undefined` when no enclosing clause nor the pre-seed declares it. */
  private typeParameter(name: string): TypeParameter | undefined {
    for (let i = this._typeVarScopes.length - 1; i >= 0; i--) {
      const p = this._typeVarScopes[i].find((x) => x.name === name);
      if (p !== undefined) return p;
    }
    return undefined;
  }

  /**
   * Record that the in-scope variable `name` occurred in a LENGTH slot (or
   * filled a nominal type's value parameter): it is a value variable. The
   * clause entry is the object the parser or the declaration handed in, so
   * the kind is visible to everything that reads the clause afterwards — the
   * declaration validation, the solver, the variance walker.
   */
  private markValueVariable(name: string): void {
    if (this.typeParameter(name) !== undefined) this._valueNames.add(name);
  }

  /** `dimensions` and `dimensionVariables` for a list built from dimension
   * nodes: a named node is the `-1` wildcard plus its name. */
  private buildDimensions(nodes: readonly DimensionNode[]): {
    dimensions: number[];
    dimensionVariables?: (string | undefined)[];
  } {
    const dimensions = nodes.map((d) => this.buildDimension(d));
    if (nodes.every((d) => d.name === undefined)) return { dimensions };
    const dimensionVariables = nodes.map((d) => d.name);
    for (const name of dimensionVariables)
      if (name !== undefined) this.markValueVariable(name);
    return { dimensions, dimensionVariables };
  }

  visitUnionType(node: UnionTypeNode): Type {
    const types = node.types.map((t) => this.buildType(t));
    return { kind: 'union', types };
  }

  visitIntersectionType(node: IntersectionTypeNode): Type {
    const types = node.types.map((t) => this.buildType(t));
    return { kind: 'intersection', types };
  }

  visitNegationType(node: NegationTypeNode): Type {
    const type = this.buildType(node.type);
    return { kind: 'negation', type };
  }

  visitGroupType(node: GroupTypeNode): Type {
    // Groups are just for parsing - return the inner type
    return this.buildType(node.type);
  }

  visitListType(node: ListTypeNode): Type {
    const elements = this.buildType(node.elementType);
    // Keep explicit element arguments, including any and unknown. Their
    // representation must not silently become an omitted annotation.
    if (node.dimensions === undefined)
      return { kind: 'list', elements, dimensions: undefined };
    const shape = this.buildDimensions(node.dimensions);
    checkTensorCells('list', elements, shape);
    // A list has one axis at most, its length (`list<integer^3>`). An array
    // with two or more axes is a matrix or a tensor, and has one spelling
    // (`matrix<integer^(2x3)>`, `tensor<integer^(2x3x4)>`): the spelling
    // `list<integer^(2x3)>` is refused, and the message names the spelling
    // to use. The printer gives that spelling, so it parses back to the
    // same type. User decision of 2026-10-22, recorded in
    // `docs/plans/2026-10-22-list-lengths-and-tensor-shapes.md` (option U).
    if (shape.dimensions.length >= 2) {
      const spelling = typeToString({ kind: 'list', elements, ...shape });
      throw new Error(
        `A list type has one axis at most, its length (\`list<T^n>\`), but this type has ${shape.dimensions.length} axes. Write \`${spelling}\` instead`
      );
    }
    return { kind: 'list', elements, ...shape };
  }

  visitVectorType(node: VectorTypeNode): Type {
    const elements = this.buildType(node.elementType);

    if (node.dimension !== undefined) {
      const shape = this.buildDimensions([node.dimension]);
      checkTensorCells('vector', elements, shape);
      return { kind: 'list', elements, ...shape };
    }

    // An UNSIZED vector is rank-1 with an open length, and `-1` is how this
    // system spells an open dimension. Recording it is what separates
    // `vector<T>` from a bare `list<T>`, whose rank is unconstrained: without
    // the dimension the two built the identical type and the rank-1 promise
    // was silently dropped at parse time. `visitMatrixType` below already
    // defaults the same way, to `[-1, -1]`.
    checkTensorCells('vector', elements, { dimensions: [-1] });
    return { kind: 'list', elements, dimensions: [-1] };
  }

  visitMatrixType(node: MatrixTypeNode): Type {
    const elements = this.buildType(node.elementType);

    if (node.dimensions) {
      const shape = this.buildDimensions(node.dimensions);
      checkTensorCells('matrix', elements, shape);
      // A matrix has exactly two axes. A shape with another number of axes
      // (`matrix<integer^3>`, `matrix<2x3x4>`) is refused, and the message
      // names the spelling the printer gives for that shape, which parses
      // back to the same type (`vector<integer^3>`, `tensor<number^(2x3x4)>`).
      // The check is skipped when a dimension names a variable that no
      // enclosing `where` clause declares: in `matrix<T^(Mxidx)>` with
      // `where T, M, idx`, `Mxidx` is one undeclared name, and the error that
      // the declaration validation gives for it ("is not quantified") names
      // the real mistake, which an axis count does not.
      const undeclared = shape.dimensionVariables?.some(
        (name) => name !== undefined && this.typeParameter(name) === undefined
      );
      if (!undeclared && shape.dimensions.length !== 2) {
        const n = shape.dimensions.length;
        const spelling = typeToString({ kind: 'list', elements, ...shape });
        throw new Error(
          `A matrix type has two axes, but this type has ${n} ${n === 1 ? 'axis' : 'axes'}. Write \`${spelling}\` instead`
        );
      }
      return { kind: 'list', elements, ...shape };
    }

    // Default matrix dimensions (unknown size)
    checkTensorCells('matrix', elements, { dimensions: [-1, -1] });
    return { kind: 'list', elements, dimensions: [-1, -1] };
  }

  visitTensorType(node: TensorTypeNode): Type {
    const elements = this.buildType(node.elementType);

    if (node.dimensions !== undefined) {
      const shape = this.buildDimensions(node.dimensions);
      checkTensorCells('tensor', elements, shape);
      return { kind: 'list', elements, ...shape };
    }
    checkTensorCells('tensor', elements);

    // A tensor of unknown rank (1 or more) whose cells are `elements`:
    // `dimensions: null`. A list node with no `dimensions` is a different
    // type, a plain list whose ELEMENTS are `elements` (`list<number>` holds
    // numbers; a `tensor` holds numbers at any depth, and its elements are
    // its rows when its rank is 2 or more).
    return { kind: 'list', elements, dimensions: null };
  }

  visitTupleType(node: TupleTypeNode): Type {
    const elements = node.elements.map((e) => this.buildNamedElement(e));
    return { kind: 'tuple', elements };
  }

  visitRecordType(node: RecordTypeNode): Type {
    if (node.entries.length === 0) {
      return 'record';
    }

    // Prototype-free: a record KEY is an arbitrary identifier, and
    // `elements['__proto__'] = t` on an ordinary object invokes the inherited
    // setter instead of creating an own key — so `record{__proto__: integer}`
    // parsed back to a record with that field MISSING, and a dictionary whose
    // keys include `__proto__` did not round-trip through its own type
    // spelling.
    const elements: Record<string, Type> = Object.create(null);
    const optional: string[] = [];
    for (const entry of node.entries) {
      elements[entry.key] = this.buildType(entry.valueType);
      if (entry.optional === true) optional.push(entry.key);
    }

    return makeRecordType(elements, optional);
  }

  /** `object` with no field list is the bare primitive ("any object"); with
   * one it is the stored-field layout, which only ever appears as the
   * definition of a declared nominal type. */
  visitObjectType(node: ObjectTypeNode): Type {
    if (node.entries.length === 0) return 'object';

    // Prototype-free — see `visitRecordType`.
    const elements: Record<string, Type> = Object.create(null);
    for (const entry of node.entries)
      elements[entry.key] = this.buildType(entry.valueType);

    return { kind: 'object', elements };
  }

  /** `array<T>`. Bare `array` is the primitive and never reaches here, so
   * `array<any>` keeps its object form: it is not the bare type. */
  visitArrayType(node: ArrayTypeNode): Type {
    return { kind: 'array', elements: this.buildType(node.elementType) };
  }

  visitDictionaryType(node: DictionaryTypeNode): Type {
    const values = this.buildType(node.valueType);

    return { kind: 'dictionary', values };
  }

  visitSetType(node: SetTypeNode): Type {
    const elements = this.buildType(node.elementType);

    return { kind: 'set', elements };
  }

  visitBroadcastableType(node: BroadcastableTypeNode): Type {
    // Do NOT collapse `broadcastable<any>` to a primitive — keep the object
    // form so the constructor is always object-only.
    const elements = this.buildType(node.elementType);
    return { kind: 'broadcastable', elements };
  }

  visitCollectionType(node: CollectionTypeNode): Type {
    const elements = this.buildType(node.elementType);

    if (node.indexed) {
      return { kind: 'indexed_collection', elements };
    }

    return { kind: 'collection', elements };
  }

  visitExpressionType(node: ExpressionTypeNode): Type {
    return { kind: 'expression', operator: node.operator };
  }

  visitSymbolType(node: SymbolTypeNode): Type {
    return { kind: 'symbol', name: node.name };
  }

  visitNumericType(node: NumericTypeNode): Type {
    if (!node.lowerBound && !node.upperBound) {
      return node.baseType as Type;
    }

    const lower = node.lowerBound
      ? this.buildValue(node.lowerBound)
      : -Infinity;
    const upper = node.upperBound ? this.buildValue(node.upperBound) : Infinity;

    if (lower === -Infinity && upper === Infinity) {
      return node.baseType as Type;
    }

    return makeNumericRangeType(
      node.baseType as NumericPrimitiveType,
      lower,
      upper,
      node.lowerOpen === true,
      node.upperOpen === true
    );
  }

  visitPrimitiveType(node: PrimitiveTypeNode): Type {
    return node.name as Type;
  }

  visitTypeReference(node: TypeReferenceNode): Type {
    // Try to resolve the type reference
    const resolved = this.typeResolver.resolve(node.name);
    const record = asTypeReferenceRecord(resolved);

    // A BARE use of a not-yet-declared name (`type forest`) is an application
    // at arity zero: it is recorded too, so a declaration that turns the name
    // generic is caught against it (§4.2).
    if (
      node.isForward &&
      node.args === undefined &&
      record !== undefined &&
      record.def === undefined &&
      record.typeParams === undefined
    )
      recordForwardArity(record, 0);

    // A GENERIC type — written applied (`Pair<integer>`, `tree<integer>`) or
    // declared generic (a bare `Pair`, which is an arity error). Everything
    // else falls through to the plain reference path below.
    if (node.args !== undefined || record?.typeParams !== undefined) {
      const applied = this.applyTypeReference(node, record);
      if (applied !== undefined) return applied;
    }

    // A resolver that gives a bare name, not a record (the syntactic
    // resolvers of the Epsil parser and serializer), for an applied name
    // (`box<T>`): the arguments are kept, so the validation of a `where`
    // clause sees each variable that they use, and `typeToString` writes
    // them back. A bare name is outside the declared result of `resolve`,
    // hence the read as `unknown`; the tests of CE-3722 hold this branch.
    if (node.args !== undefined && typeof (resolved as unknown) === 'string')
      return {
        kind: 'reference',
        name: node.name,
        alias: false,
        def: undefined,
        args: node.args.map((a) => this.buildType(a)),
      };

    if (resolved) {
      return resolved;
    }

    // If it was a forward reference, handle it
    if (node.isForward) {
      const forwardResult = this.typeResolver.forward(node.name);
      if (forwardResult) {
        return forwardResult;
      }
    }

    // Return the name as a primitive type (fallback)
    return node.name as Type;
  }

  /**
   * Apply a generic type reference — the two halves of the feature at the TYPE
   * layer.
   *
   * A generic ALIAS is TRANSPARENT, so the application is EXPANDED here, once,
   * at type-resolution time: no applied-alias node exists in the `Type`
   * representation, and nothing downstream ever meets one
   * (`docs/TYPE-SYSTEM.md`).
   *
   * A parameterized NOMINAL type is OPAQUE, so the application is KEPT: the
   * node carries its `args` and delegates `def` to the declaration record, and
   * subtyping relates two applications by name plus arguments without ever
   * consulting the body (`docs/TYPE-SYSTEM.md`). That is what makes a
   * RECURSIVE parametric type work: the
   * `tree<T>` inside `tree`'s own body needs no definition to be built.
   *
   * Returns `undefined` — "not a generic application, carry on" — only when the
   * resolver does not hand back a type RECORD (the Epsil parser's shim
   * resolves a name to the bare name: it is a syntax check, and the engine
   * re-parses the same text with the real resolver).
   */
  private applyTypeReference(
    node: TypeReferenceNode,
    record: TypeReference | undefined
  ): Type | undefined {
    const name = node.name;
    const params = record?.typeParams;
    const args = node.args;

    // A generic type written BARE (§6/N7): an arity error, for an alias and a
    // nominal type alike.
    if (args === undefined)
      fail(
        'generic-alias-arity',
        `The type \`${name}\` is generic: it takes ${params!.length} type argument${params!.length === 1 ? '' : 's'} (write \`${name}<…>\`)`
      );

    // Not a record — the Epsil resolver shim. Nothing checkable here.
    if (record === undefined) return undefined;

    // An APPLIED FORWARD REFERENCE (`type forest<T>`): the name has no
    // declaration yet, so there is nothing to check the application against.
    // Record the argument count instead — the declaration that fulfills the
    // promise is checked against every recorded use (§4.2).
    if (node.isForward && record.def === undefined && params === undefined) {
      recordForwardArity(record, args.length);
      return applyTypeReference(
        record,
        args.map((a) => this.buildType(a))
      );
    }

    if (params === undefined) {
      if (record.def === undefined)
        fail(
          'generic-alias-forward-reference',
          `The type \`${name}\` is a forward reference and cannot take type arguments`
        );
      fail(
        'generic-alias-arity',
        `The type \`${name}\` is not generic: it takes no type arguments, but ${args.length} ${args.length === 1 ? 'was' : 'were'} given`
      );
    }

    // Expansion is STRUCTURAL: it substitutes into the body and drops the
    // name. Only an alias may be treated that way. The record's own body is
    // still parsing when `def` is undefined: that application is inside it,
    // and recursive generic aliases are out of scope (v1).
    if (record.alias === true && record.def === undefined)
      fail(
        'generic-alias-self-reference',
        `The generic type alias \`${name}\` cannot refer to itself: a generic alias is expanded eagerly, so its body has no definition to expand into yet`
      );

    if (args.length !== params.length)
      fail(
        'generic-alias-arity',
        `The type \`${name}\` takes ${params.length} type argument${params.length === 1 ? '' : 's'}, but ${args.length} ${args.length === 1 ? 'was' : 'were'} given`
      );

    // `Object.create(null)`: a type-variable name may legally be `__proto__`
    // or `toString`, and a plain object literal would treat both as inherited
    // members rather than as bindings.
    const bindings: Record<string, Type> = Object.create(null);
    const built: Type[] = [];
    for (let i = 0; i < params.length; i++) {
      let arg = this.buildType(args[i]);
      const param = params[i];
      if (param.kind === 'value') {
        // A VALUE parameter (`type permutation<N> = list<integer^N>`) takes a
        // value: a literal (`permutation<3>`), or an in-scope variable, which
        // this use makes a value variable of ITS clause (`(p: permutation<N>)
        // -> … where N`).
        if (typeof arg === 'object' && arg.kind === 'variable') {
          // A7 for a value parameter: the variable's own bound (`integer<0..>`
          // when its clause declares none) must satisfy the parameter's, or a
          // call could instantiate an application the builder itself refuses
          // (`(n: N) -> big<N> where N` with `big<N: integer<2..>>`, called
          // with `1`).
          const argBound = lengthBoundOf(this.typeParameter(arg.name)?.bound);
          const bound = lengthBoundOf(param.bound);
          if (!satisfiesTypeBound(argBound, bound))
            fail(
              'generic-alias-bound',
              `The variable \`${arg.name}\`, whose bound is \`${typeToString(argBound)}\`, does not satisfy the bound \`${typeToString(bound)}\` of the value parameter \`${param.name}\` of \`${name}\``
            );
          this.markValueVariable(arg.name);
          arg = { kind: 'variable', name: arg.name, value: true };
        } else {
          // A value (`permutation<3>`), or a FAMILY of values written as a
          // type within the bound (`permutation<integer<0..>>`, which is how
          // an application whose length was never solved prints): anything
          // else is a type where a value belongs. An explicit bound
          // restricts the non-negative length bound, it does not replace it:
          // `perm<-1>` is refused under `N: integer` too.
          const bound = lengthBoundOf(param.bound);
          if (!satisfiesTypeBound(arg, bound))
            fail(
              'type-argument-kind',
              `The parameter \`${param.name}\` of \`${name}\` is a value parameter (a length): its argument must be a value such as \`3\`, a variable of the enclosing \`where\` clause, or a range within \`${typeToString(bound)}\`, not \`${typeToString(arg)}\``
            );
        }
      }
      // A value where a TYPE parameter expects a type (`tree<3>`) is a legal
      // singleton type today, and is admitted by the ordinary bound check.
      const bound = param.bound;
      if (param.kind !== 'value' && bound !== undefined)
        this.checkArgumentBound(name, arg, param);
      bindings[param.name] = arg;
      built.push(arg);
    }

    if (record.alias !== true) return applyTypeReference(record, built);

    return substituteTypeVariables(record.def!, bindings);
  }

  /**
   * A7 — per-argument admission.
   *
   * A GROUND argument is checked against the parameter's declared bound
   * directly. An OPEN one (a type variable quantified by an enclosing `where`
   * clause, or by the enclosing alias's own clause) is checked BOUND AGAINST
   * BOUND: the argument variable's declared bound (`any` when unbounded) must
   * satisfy the parameter's. Both sides are then ground, so the type algebra
   * never sees an open type — the ground-invariant tripwires are never
   * approached. An unbounded variable therefore does NOT satisfy a bounded
   * parameter.
   */
  private checkArgumentBound(
    aliasName: string,
    arg: Type,
    param: TypeParameter
  ): void {
    const bound = param.bound!;

    // Read every free variable occurrence in the argument as its declared
    // bound. For a BARE variable that is exactly A7's bound-vs-bound test; for
    // a composite argument (`Pair<list<T>>`) it is the same rule applied
    // pointwise. A variable no clause declares reads as `any`.
    let subject = arg;
    const free = freeTypeVariables(arg);
    if (free.size > 0) {
      const bindings: Record<string, Type> = Object.create(null);
      for (const v of free) bindings[v] = this.variableBound(v) ?? 'any';
      subject = substituteTypeVariables(arg, bindings);
    }

    if (satisfiesTypeBound(subject, bound)) return;

    const openNote =
      free.size > 0
        ? ` (an open argument is admitted by its own declared bound, \`${typeToString(subject)}\`)`
        : '';
    fail(
      'generic-alias-bound',
      `The type argument \`${typeToString(arg)}\` does not satisfy the bound \`${typeToString(bound)}\` of the parameter \`${param.name}\` of \`${aliasName}\`${openNote}`
    );
  }

  visitValue(node: ValueNode): Type {
    return { kind: 'value', value: node.value };
  }

  private buildNamedElement(node: NamedElementNode): NamedElement {
    const type = this.buildType(node.type);

    if (node.name) {
      return { name: node.name, type };
    }

    return { type };
  }

  private buildDimension(node: DimensionNode): number {
    // -1 represents an unknown size: `?`, and a dimension VARIABLE, whose name
    // rides beside it in `dimensionVariables` (see `buildDimensions`).
    return node.size ?? -1;
  }

  private buildValue(node: ValueNode): any {
    return node.value;
  }

  private isAnyType(type: Type): boolean {
    return (
      type === 'any' ||
      (typeof type === 'object' &&
        'kind' in type &&
        (type as any).kind === 'primitive' &&
        'name' in type &&
        (type as any).name === 'any')
    );
  }
}

/** The resolver's answer as a type RECORD, when it is one.
 *
 * `TypeResolver.resolve` is typed as returning a `TypeReference`, but the
 * Epsil parser's shim resolves a known name to the bare NAME (a string): its
 * type subparse is a syntax check and the built `Type` is discarded. Every
 * generic-alias check needs the record (its `typeParams` and its `def`), so
 * guard on the shape rather than on the declared type. */
function asTypeReferenceRecord(t: unknown): TypeReference | undefined {
  if (typeof t !== 'object' || t === null) return undefined;
  return (t as { kind?: string }).kind === 'reference'
    ? (t as TypeReference)
    : undefined;
}

function fail(code: TypeVariableErrorCode, message: string): never {
  throw new TypeVariableError(code, message);
}

export function buildTypeFromAST(
  node: TypeNode,
  typeResolver?: TypeResolver,
  typeVars?: readonly TypeParameter[]
): Type {
  const builder = new TypeBuilder(typeResolver, typeVars);
  const type = builder.buildType(node);
  // A pre-seeded clause (a generic type declaration's own parameters) learns
  // its value variables from the body just built — a length slot, or an
  // application of another type's value parameter — so the body's
  // type-position occurrences of them are marked once it is complete. The
  // clause entries themselves are NOT written here: they belong to the
  // declaring route, which sets their kind from the finished body
  // (`valueVariableNamesOf`) — see the engine's `declareType`.
  if (typeVars === undefined) return type;
  const names = valueVariableNamesOf(type);
  for (const p of typeVars) if (p.kind === 'value') names.add(p.name);
  return markValueVariables(type, names);
}

/** The names of the `kind: 'value'` entries of a clause. */
function valueVariableNames(params: readonly TypeParameter[]): Set<string> {
  const names = new Set<string>();
  for (const p of params) if (p.kind === 'value') names.add(p.name);
  return names;
}
