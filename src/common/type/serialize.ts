import { writtenName } from '../program-names.js';
import { effectSetToString } from './effects.js';
import { isComplexInfinityValue, isOptionalField } from './types.js';
import type {
  NamedElement,
  NumericPrimitiveType,
  ParameterDefault,
  Type,
} from './types.js';
import { cellTypeCanHoldANumber, NUMERIC_TYPES_SET } from './primitive.js';

// Binding tightness, ascending. A node is parenthesized when the context it is
// being emitted into binds *tighter* than the node itself (see the check at the
// end of `typeToString`), so these must mirror the grammar in `parser.ts`.
//
// `signature` is the LOOSEST: the parser reads a signature's result type with
// `parseUnionType()` (`parser.ts:594`), so `->` extends maximally to the right
// and absorbs any following `&`/`|`. A signature appearing as a member of a
// union, an intersection or a negation must therefore be parenthesized —
// without it, `((number) -> real) & string` re-parsed as the single signature
// `(number) -> (real & string)`, a structurally different type with an
// identical serialization.
const SIGNATURE_PRECEDENCE = 1;
const UNION_PRECEDENCE = 2;
const INTERSECTION_PRECEDENCE = 3;
const NEGATION_PRECEDENCE = 4;
const LIST_PRECEDENCE = 5;
const RECORD_PRECEDENCE = 6;
const DICTIONARY_PRECEDENCE = 7;
const SET_PRECEDENCE = 8;
const COLLECTION_PRECEDENCE = 9;
const TUPLE_PRECEDENCE = 10;
const VALUE_PRECEDENCE = 11;

// The context an argument modifier (`?`, `*`, `+`) is emitted into. The
// modifier is written after the whole argument type, so an argument built with
// `|`, `&` or `->` reads as if the modifier applied only to the last member:
// `complex | infinity+` looks like a union with a variadic `infinity` in it,
// where the type is a variadic `complex | infinity`. The parser binds the
// modifier to the whole element either way (`parseArgument()` reads the
// element with `parseUnionType()` before it looks for a modifier), so the
// parentheses this precedence adds are for the reader. A negation is a PREFIX
// form and reads correctly without them.
const ARGUMENT_MODIFIER_PRECEDENCE = NEGATION_PRECEDENCE;

/**
 * While set, {@link typeToString} elides the ` pure` specifier of a STATED
 * empty effect set, emitting the bare arrow instead. See
 * {@link typeToDedupKey}. Read only by the `signature` case below; set and
 * restored around one synchronous, non-reentrant call.
 */
let ELIDE_STATED_PURE = false;

/**
 * While set, {@link typeToString} writes a nominal reference by the identity
 * key of its record (`Point#2` for a record that is not the first of its
 * name), not by its name: two records of one name are two types, and a key
 * must not merge them. Set by {@link typeToDedupKey} and
 * {@link typeToIdentityKey}; a display of the type prints the name.
 */
let WRITE_RECORD_KEYS = false;

/**
 * The text written after a nominal reference in a message, after its
 * arguments (` (/a.epsil)` for `Tree<real> (/a.epsil)`): its name and its
 * identity key (the name for the first record of a name, `Point#2` for a
 * later one) give the text, or `undefined` for none.
 */
export type RecordText = (name: string, key: string) => string | undefined;

/**
 * While set, {@link typeToString} writes after each nominal reference the
 * text that it gives, except where {@link WRITE_RECORD_KEYS} asks for the
 * key. Set by {@link withRecordText}.
 */
let RECORD_TEXT: RecordText | undefined;

/**
 * The value of `f`, with each nominal reference that {@link typeToString}
 * writes for a message written by `recordText`: a message that shows two
 * types of one name writes each one with its module (`Point (/a.epsil)`).
 * A key ({@link typeToIdentityKey}) is not changed.
 */
export function withRecordText<T>(recordText: RecordText, f: () => T): T {
  const previous = RECORD_TEXT;
  RECORD_TEXT = recordText;
  try {
    return f();
  } finally {
    RECORD_TEXT = previous;
  }
}

/**
 * The structural de-duplication key of a type: its serialization, with every
 * stated-pure arrow (`effects: []`) written as a bare arrow.
 *
 * `(int) pure -> int` and `(int) -> int` are the SAME type — the two spellings
 * of ∅ are semantically one state (ruled 2026-08-01, see `EffectSet` in
 * `types.ts`) — so union reduction, which keys members by their serialized
 * form, has to merge them. Serialization alone would not.
 */
export function typeToDedupKey(type: Type): string {
  if (typeof type === 'string') return type;
  const keys = WRITE_RECORD_KEYS;
  ELIDE_STATED_PURE = true;
  WRITE_RECORD_KEYS = true;
  try {
    return typeToString(type);
  } finally {
    ELIDE_STATED_PURE = false;
    WRITE_RECORD_KEYS = keys;
  }
}

/**
 * A key that tells two types apart when they are different types: the
 * serialization of the type. Unlike {@link typeToDedupKey}, it keeps the
 * ` pure` specifier of a stated empty effect set, so a table keyed by it (the
 * intern table, `intern.ts`) keeps the two spellings of one signature apart.
 */
export function typeToIdentityKey(type: Type): string {
  if (typeof type === 'string') return type;
  const keys = WRITE_RECORD_KEYS;
  WRITE_RECORD_KEYS = true;
  try {
    return typeToString(type);
  } finally {
    WRITE_RECORD_KEYS = keys;
  }
}

export function typeToString(type: Type, precedence = 0): string {
  // Primitive types are already strings
  if (typeof type === 'string') return type;

  let result = '';

  switch (type.kind) {
    case 'value':
      // Serialize value types. A string literal is double-quoted, and a
      // backslash or a double quote inside it is escaped, mirroring the two
      // escape sequences the lexer recognizes inside a string literal
      // (`readStringLiteral()` in `lexer.ts`): `\\` reads back as a backslash
      // and `\"` as a quote; every other character is read verbatim.
      if (typeof type.value === 'string')
        result = `"${type.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
      else if (typeof type.value === 'boolean')
        result = type.value ? 'true' : 'false';
      // The unsigned complex infinity carries a sentinel object, not a number,
      // so `toString()` on it would print `[object Object]` instead of a
      // spelling the parser can read back.
      else if (isComplexInfinityValue(type.value)) result = '~oo';
      // The signed infinities print as `+oo`/`-oo` — the spelling the
      // parser documents first and the one the retired
      // `non_finite_number` normalizes into, so an extended-real union
      // reads `real | +oo | -oo` rather than JavaScript's
      // `Infinity`/`-Infinity`.
      else if (type.value === Infinity) result = '+oo';
      else if (type.value === -Infinity) result = '-oo';
      else result = type.value.toString();
      break;

    case 'reference':
      // Serialize reference types. An APPLIED reference to a parameterized
      // nominal type keeps its arguments (`tree<integer>`); the declaration's
      // variance markers belong to the clause, never to an application.
      {
        const name =
          WRITE_RECORD_KEYS && type.key !== undefined ? type.key : type.name;
        result =
          type.args === undefined
            ? name
            : `${name}<${type.args.map((t) => typeToString(t)).join(', ')}>`;
        if (!WRITE_RECORD_KEYS && RECORD_TEXT !== undefined)
          result += RECORD_TEXT(type.name, type.key ?? type.name) ?? '';
      }
      break;

    case 'variable':
      // A type variable is atomic: its name, as the author wrote it. Variable
      // names are NEVER canonicalized here — the author's letters round-trip
      // by construction, which the `where` clause below relies on (the
      // α-blindness of string-keyed identity is recorded and accepted, see
      // §5 of the type-variables design).
      result = type.name;
      break;

    case 'negation':
      // Serialize negation types
      result = `!${typeToString(type.type, NEGATION_PRECEDENCE)}`;
      break;

    case 'union': {
      // Serialize union types. Flatten nested unions and emit members in a
      // canonical (lexicographic-by-serialized-form) order so the string is
      // deterministic regardless of how the union object was built — even for
      // unions that never went through `reduceType` (SYM P2-20).
      const flat: string[] = [];
      const pushMember = (t: Type): void => {
        if (typeof t === 'object' && t.kind === 'union')
          t.types.forEach(pushMember);
        else flat.push(typeToString(t, UNION_PRECEDENCE));
      };
      type.types.forEach(pushMember);
      // The two signed-infinity singletons collapse to their intentional
      // one-word spelling: `signed_infinity` IS the union `+oo | -oo` (the
      // named spelling that replaced the retired `non_finite_number`), so
      // a union containing both members prints the name — `real |
      // signed_infinity`, never `+oo | -oo | real`. A lone singleton
      // keeps its own `+oo`/`-oo` spelling.
      if (flat.includes('+oo') && flat.includes('-oo')) {
        const rest = flat.filter((m) => m !== '+oo' && m !== '-oo');
        rest.push('signed_infinity');
        result = rest.sort().join(' | ');
      } else result = flat.sort().join(' | ');
      break;
    }

    case 'intersection':
      // Serialize intersection types
      result = type.types
        .map((t) => typeToString(t, INTERSECTION_PRECEDENCE))
        .join(' & ');
      break;

    case 'expression':
      result = `expression<${fieldName(type.operator)}>`;
      break;

    case 'symbol':
      result = `symbol<${fieldName(type.name)}>`;
      break;

    case 'numeric': {
      // Open endpoints carry their marker: `0<..` for an excluded lower
      // bound, `..<3` for an excluded upper one (the chained-inequality
      // reading, user-ruled 2026-08-28).
      const lo = Number.isFinite(type.lower)
        ? `${type.lower}${type.lowerOpen ? '<' : ''}`
        : '';
      const hi = Number.isFinite(type.upper)
        ? `${type.upperOpen ? '<' : ''}${type.upper}`
        : '';
      result =
        lo === '' && hi === '' ? `${type.type}` : `${type.type}<${lo}..${hi}>`;
      break;
    }

    case 'list':
      if (type.dimensionVariables !== undefined && type.dimensions) {
        // A list PATTERN with a dimension variable: always the explicit
        // `^` spelling with the element type, so `list<T^N>`, `vector<T^N>`,
        // `matrix<T^(MxN)>` and `tensor<T^(LxMxN)>` round-trip through the
        // same parser path. The head follows the rank, as for a shape of
        // literal lengths below. An open axis beside a variable is spelled
        // `?`.
        const dims = type.dimensions.map(
          (d, i) => type.dimensionVariables![i] ?? (d < 0 ? '?' : String(d))
        );
        const elements = typeToString(type.elements);
        const inner = underLength(type.elements, elements);
        // The parts join with a bare `x` (`MxN`), the spelling the parser
        // splits back — unless a part contains an `x` of its own (`idx`) or
        // is `?`, which the fused form could not separate; those join with a
        // spaced separator (`M x idx`, `N x ?`), the parser's standalone form.
        const shape = dims.some((p) => p === '?' || p.includes('x'))
          ? dims.join(' x ')
          : dims.join('x');
        const named = cellTypeCanHoldANumber(type.elements);
        if (dims.length === 1)
          result = named
            ? `vector<${inner}^${dims[0]}>`
            : `list<${inner}^${dims[0]}>`;
        else if (dims.length === 2) result = `matrix<${inner}^(${shape})>`;
        else result = `tensor<${inner}^(${shape})>`;
        break;
      }
      {
        const dims = type.dimensions;
        const elements = typeToString(type.elements);
        if (dims === null) {
          // A tensor of unknown rank: `tensor` when its cells are `number`,
          // `tensor<U>` otherwise (`tensor<integer>`, `tensor<boolean>`,
          // `tensor<tuple<number, number>>`). The spelling parses back to
          // the same `null` dimensions for every cell type the parser
          // accepts (`cellTypeMayCarryDimensions`). A cell type that is a
          // list (`tensor<list<integer>>`) is refused by the parser, but is
          // still printed with the `tensor` head: this function also gives
          // the interning key (`internType` in `intern.ts`) and the de-dup
          // key (`typeToDedupKey`), and a tensor of unknown rank must never
          // share a key with the plain list of its cells, which is a
          // different type.
          result =
            type.elements === 'number' ? 'tensor' : `tensor<${elements}>`;
        } else if (dims === undefined) {
          // A plain list, whose elements are `elements`. `list<number>` is
          // spelled as written: it is a list of numbers, not a tensor (a
          // tensor's elements are its rows when its rank is 2 or more).
          result = `list<${elements}>`;
        } else {
          // A tensor with a dimension list: `elements` is the type of its
          // cells. An open length is stored as `-1` and is spelled `?`
          // (`matrix<integer^(2x?)>`, `tensor<T^(2x?x3)>`), which parses back
          // to `-1`; the negative number does not parse. The head depends on
          // the rank. Rank 2 is always `matrix` (`matrix<boolean^(2x2)>`,
          // `matrix<integer | missing^(2x2)>`), and an all-open rank 2 is
          // `matrix<T>` (a nested spelling such as `list<list<T>>` is a
          // different, weaker type, whose rows can differ in length). Rank 3
          // or more is always `tensor<T^(…)>`: the parser refuses a list
          // with two or more axes (`list<T^(2x3)>`). Rank 1 uses `vector`
          // for a cell type that can hold a number
          // (`cellTypeCanHoldANumber`): `vector<T>` when the length is open,
          // and `vector<integer^3>` for a numeric name. Any other rank 1 is
          // `list<T^n>` (`list<unknown^2>`, `list<boolean^2>`,
          // `list<boolean^?>`), which is how a consumer that reads the
          // spelling of a list literal sees it. Each spelling parses back to
          // the same shape. The cell type `number` has the short forms
          // `vector`, `vector<3>`, `matrix`, `matrix<2x3>`.
          const inner = underLength(type.elements, elements);
          const numberCells = type.elements === 'number';
          const numericCells =
            typeof type.elements === 'string' &&
            NUMERIC_TYPES_SET.has(type.elements as NumericPrimitiveType);
          const namedHeads = cellTypeCanHoldANumber(type.elements);
          const allOpen = dims.every((d) => d < 0);
          const shape = dims.map((d) => (d < 0 ? '?' : String(d))).join('x');
          if (!namedHeads && dims.length !== 2) {
            result =
              dims.length === 1
                ? `list<${inner}^${shape}>`
                : `tensor<${inner}^(${shape})>`;
          } else if (dims.length === 1) {
            if (numberCells) result = allOpen ? 'vector' : `vector<${shape}>`;
            else if (allOpen) result = `vector<${elements}>`;
            else if (numericCells) result = `vector<${inner}^${shape}>`;
            else result = `list<${inner}^${shape}>`;
          } else if (dims.length === 2) {
            if (numberCells) result = allOpen ? 'matrix' : `matrix<${shape}>`;
            else if (allOpen) result = `matrix<${elements}>`;
            else result = `matrix<${inner}^(${shape})>`;
          } else result = `tensor<${inner}^(${shape})>`;
        }
      }
      break;

    case 'record':
      // Serialize record types. A key that is not a plain identifier is
      // wrapped in backticks by `fieldName()`: the type lexer does not read
      // `my x` as a name, and reads `true` or `NaN` as a value token, so such
      // a key unquoted would not parse back. A name that is not ASCII (`θ`)
      // is always in backticks, although the lexer reads most of them bare.
      // An optional field is written with a `?` after its type
      // (`b: string?`), the marker of an optional function argument. The
      // parser reads the field type with `parseUnionType()` before it looks
      // for the `?`, so the marker applies to the whole field type; a union
      // or a function type is put in parentheses for the reader, as for an
      // argument.
      const elements = Object.entries(type.elements)
        .map(([key, value]) =>
          isOptionalField(type, key)
            ? `${fieldName(key)}: ${typeToString(value, ARGUMENT_MODIFIER_PRECEDENCE)}?`
            : `${fieldName(key)}: ${typeToString(value)}`
        )
        .join(', ');
      result = `record{${elements}}`;
      break;

    case 'object':
      // The stored-field layout of an object type: the same surface form as a
      // record, with the `object` head naming the mutable/nominal category.
      result = `object{${Object.entries(type.elements)
        .map(([key, value]) => `${fieldName(key)}: ${typeToString(value)}`)
        .join(', ')}}`;
      break;

    case 'array':
      result = `array<${typeToString(type.elements)}>`;
      break;

    case 'dictionary':
      result = `dictionary<${typeToString(type.values)}>`;
      break;

    case 'set':
      result = `set<${typeToString(type.elements)}>`;
      break;

    case 'broadcastable':
      result = `broadcastable<${typeToString(type.elements)}>`;
      break;

    case 'collection':
      result = `collection<${typeToString(type.elements)}>`;
      break;

    case 'indexed_collection':
      result = `indexed_collection<${typeToString(type.elements)}>`;
      break;

    case 'tuple':
      // Special case for tuples with 0 or 1 elements: use `tuple()` function
      // since `()` and `(string)` are ambiguous. The empty tuple prints as
      // `tuple<>`: the bare name `tuple` parses as a tuple of any arity.
      if (type.elements.length === 0) result = 'tuple<>';
      else if (type.elements.length === 1) {
        const [el] = type.elements;
        result = `tuple<${namedElement(el)}>`;
      } else {
        result =
          'tuple<' +
          type.elements.map((el) => namedElement(el)).join(', ') +
          '>';
      }
      break;

    case 'signature':
      // Serialize function signatures
      const args = type.args
        ? type.args.map((arg) => namedElement(arg)).join(', ')
        : '';
      const optArgs = type.optArgs
        ? type.optArgs
            .map((arg) =>
              // No type contains a `=`, so the argument type before a
              // default needs no parentheses.
              arg.default !== undefined
                ? `${namedElement(arg)} = ${parameterDefaultToString(arg.default)}`
                : namedElement(arg, ARGUMENT_MODIFIER_PRECEDENCE) + '?'
            )
            .join(', ')
        : '';
      const varArg = type.variadicArg
        ? type.variadicMin === 0
          ? `${namedElement(type.variadicArg, ARGUMENT_MODIFIER_PRECEDENCE)}*`
          : `${namedElement(type.variadicArg, ARGUMENT_MODIFIER_PRECEDENCE)}+`
        : '';
      const argsList = [args, optArgs, varArg].filter((s) => s).join(', ');
      // The effect specifier slot. An ABSENT effect set has an empty slot and
      // serializes byte-identically to an unannotated signature. A STATED
      // empty set (`[]`) is the same set spelled `pure`, and round-trips as
      // such (ruled 2026-08-01) — see `EffectSet` in `types.ts`.
      const effects =
        type.effects === undefined ||
        (ELIDE_STATED_PURE && type.effects !== 'any' && !type.effects.length)
          ? ''
          : ` ${effectSetToString(type.effects)}`;
      // The trailing `where` clause, emitted with the author's variable names
      // (they round-trip by construction). An unbounded variable — including
      // an author-written explicit `: unknown`, which since the bare-synonym
      // ruling (2026-08-17) is the identity bound (`where T` means "some
      // value type") — emits the SHORTHAND (`where T`), so a type has
      // exactly one canonical string (the serialization ruling of the
      // where-clause spec). An explicit `: any` bound is a DIFFERENT, wider
      // contract (it admits absence markers) and must survive serialization
      // — eliding it round-tripped `T: any` into the narrower unbounded
      // reading. A polytype has SIGNATURE_PRECEDENCE, so an arm of an
      // overload set is parenthesized by the check below, exactly as the
      // per-arm clause syntax requires.
      const clause = type.typeParams?.length
        ? ` where ${type.typeParams
            .map((p) => {
              const bound =
                p.bound === undefined ? undefined : typeToString(p.bound);
              const decl =
                bound === undefined || bound === 'unknown'
                  ? p.name
                  : `${p.name}: ${bound}`;
              // A protocol of the slot is its identity key (`P#2`); a
              // display prints its name.
              return p.protocols?.length
                ? `${decl} is ${p.protocols
                    .map((k) =>
                      WRITE_RECORD_KEYS ? k : k.replace(/#\d+$/, '')
                    )
                    .join(' & ')}`
                : decl;
            })
            .join(', ')}`
        : '';
      result = `(${argsList})${effects} -> ${typeToString(type.result)}${clause}`;
      break;

    default: {
      // Every kind has an arm: a new kind fails the type check here.
      const _exhaustive: never = type;
      // If type is not recognized, return an error
      result = 'error';
    }
  }

  // Add parentheses if the current type's precedence is lower than the parent type's precedence
  if (precedence > 0 && precedence > getPrecedence(type.kind))
    return `(${result!})`;

  return result!;
}

/**
 * A tuple element or a function argument.
 *
 * @param precedence The tightness of the context the element is emitted into,
 * as in {@link typeToString}. An argument that carries a `?`, `*` or `+`
 * modifier passes {@link ARGUMENT_MODIFIER_PRECEDENCE} so the modifier cannot
 * be read as applying to part of the type.
 */
function namedElement(el: NamedElement, precedence = 0): string {
  // A label that is not a plain identifier is backticked, for the same reason
  // a record key is: `tuple<my x: integer>` would not parse back.
  // A label that the lexer reads as a keyword or a value token (`true`,
  // `NaN`) is backticked too: it would not parse back as a name.
  if (el.name)
    return `${fieldName(writtenName(el.name))}: ${typeToString(el.type, precedence)}`;
  return typeToString(el.type, precedence);
}

/** A record key or an element label, backticked when the type lexer would
 * not read it back as a name: a name that is not a plain identifier, or one
 * that the lexer reads as a keyword or a value token (`true`, `NaN`). */
function fieldName(name: string): string {
  return KEYWORD_NAMES.has(name) ? `\`${name}\`` : symbolName(name);
}

/** The names that the type lexer reads as a keyword or a value token, not
 * as an identifier. */
const KEYWORD_NAMES = new Set([
  'true',
  'false',
  'NaN',
  'Infinity',
  'oo',
  'Indeterminate',
]);

const RESERVED_DEFAULT_NAMES = new Set([
  ...KEYWORD_NAMES,
  'True',
  'False',
  'Nothing',
  'Missing',
]);

/**
 * The spelling of the default value of a function parameter, as the type
 * parser reads it back: a number, a string or a boolean as its value type
 * prints (`2`, `"a"`, `true`, `NaN`, `+oo`, `-oo`), a symbol by its name
 * (backticked when it is not a plain identifier), and `[]` or `{}`.
 */
export function parameterDefaultToString(value: ParameterDefault): string {
  switch (value.kind) {
    case 'value':
      return typeToString({ kind: 'value', value: value.value });
    case 'symbol':
      // A name that the type lexer reads as a keyword or a value token, or
      // that `parseParameterDefault()` reads as a boolean (`True`), is
      // backticked so that it parses back as the same symbol.
      if (RESERVED_DEFAULT_NAMES.has(value.name)) return `\`${value.name}\``;
      return symbolName(value.name);
    case 'empty-list':
      return '[]';
    case 'empty-dictionary':
      return '{}';
  }
}

function symbolName(name: string): string {
  // If the name is a basic identifier, return it as is
  if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) return name;

  // Otherwise, return the name in backticks. A backslash or a backtick inside
  // the name has to be escaped, mirroring the two escape sequences the lexer
  // recognizes inside a verbatim string (`readVerbatimString()` in
  // `lexer.ts`): `\\` reads back as a backslash and `` \` `` as a backtick.
  // Any other character (including a `\` followed by something else) is read
  // verbatim, so escaping every backslash is what makes the round trip exact.
  return `\`${name.replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\``;
}

function getPrecedence(kind: string): number {
  switch (kind) {
    case 'negation':
      return NEGATION_PRECEDENCE;
    case 'union':
      return UNION_PRECEDENCE;
    case 'intersection':
      return INTERSECTION_PRECEDENCE;
    case 'list':
      return LIST_PRECEDENCE;
    case 'record':
    // Delimited exactly like `record{…}`, so it never needs parentheses.
    case 'object':
      return RECORD_PRECEDENCE;
    case 'dictionary':
      return DICTIONARY_PRECEDENCE;
    case 'set':
      return SET_PRECEDENCE;
    case 'collection':
    case 'indexed_collection':
    case 'broadcastable':
    // Delimited by its own `<…>`, like `collection<…>`.
    case 'array':
      return COLLECTION_PRECEDENCE;
    case 'tuple':
      return TUPLE_PRECEDENCE;
    case 'signature':
      return SIGNATURE_PRECEDENCE;
    case 'value':
    // A type variable is an atom, like a primitive name: never parenthesized.
    case 'variable':
    // A ranged numeric (`real<0..>`), an expression type (`expression<Add>`),
    // a symbol type (`symbol<x>`) and a nominal reference (`tree<integer>`)
    // are atoms too: each is one identifier, optionally followed by its own
    // `<…>` brackets, so no surrounding operator can bind into it. Without a
    // case here they fell to the `default` below, whose 0 is LOWER than every
    // context and made the serializer wrap them everywhere they were nested —
    // `(real<0..>) | string`, `(real<0..>)?`, `!(real<0..>)`.
    case 'numeric':
    case 'expression':
    case 'symbol':
    case 'reference':
      return VALUE_PRECEDENCE;
    default:
      return 0;
  }
}

/**
 * The spelling of a list's element type when a length follows it. A union
 * one of whose arms is itself a list (or another collection) is
 * parenthesized, `list<(list<integer | missing^2> | missing)^2>`: without the
 * parentheses the spelling did not parse back to the same type. A union of
 * scalars keeps its bare spelling, `list<nan | real^3>`, which parses back
 * (the parser binds the length to the list), and which consumers match on.
 */
function underLength(elements: Type, spelling: string): string {
  const r = elements;
  if (
    typeof r === 'string' ||
    (r.kind !== 'union' && r.kind !== 'intersection')
  )
    return spelling;
  const collectionArm = r.types.some(
    (arm) =>
      typeof arm !== 'string' &&
      (arm.kind === 'list' ||
        arm.kind === 'set' ||
        arm.kind === 'collection' ||
        arm.kind === 'indexed_collection' ||
        arm.kind === 'tuple' ||
        arm.kind === 'dictionary' ||
        arm.kind === 'record' ||
        arm.kind === 'array')
  );
  return collectionArm ? `(${spelling})` : spelling;
}
