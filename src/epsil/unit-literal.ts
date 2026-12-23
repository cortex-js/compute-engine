import { HARD_RESERVED_WORDS } from './reserved-words.js';
import type { Token } from './tokens.js';

/** The dot (U+22C5) that the printed form of a quantity writes between the
 * factors of a unit (`6 N⋅m`). It is a product only between two units: in
 * another place `u⋅v` could mean the inner product of two vectors, which `*`
 * does not give. */
export const UNIT_DOT = '\u22C5';

/** `true` for the text of an operator that multiplies two units. */
export function isUnitProduct(text: string): boolean {
  return text === '*' || text === UNIT_DOT;
}

/**
 * The operands that the unit functions read as a unit: by position, and by
 * the name of the parameter for a named argument (`quantity(2, unit: min)`).
 * A unit symbol there keeps its name, also when it is a library spelling
 * (`min`, `lb`, `arcsec`).
 */
export type UnitOperands = {
  readonly positions: readonly number[];
  readonly name?: string;
};
export const UNIT_OPERANDS: ReadonlyMap<string, UnitOperands> = new Map([
  ['Quantity', { positions: [2], name: 'unit' }],
  ['UnitConvert', { positions: [2], name: 'unit' }],
  ['IsCompatibleUnit', { positions: [1, 2] }],
  ['UnitDimension', { positions: [1] }],
]);

/** A unit starts after horizontal space. Keep the words that continue
 * expressions and clauses available to the enclosing grammar. */
export function unitName(name: string): boolean {
  // Compose before checking the letters: A followed by a ring spells Å.
  const spelling = name.normalize('NFC');
  return (
    /^\p{L}[\p{L}\p{N}_]*$/u.test(spelling) &&
    !HARD_RESERVED_WORDS.has(spelling) &&
    !['is', 'where', 'otherwise', 'parallel'].includes(spelling)
  );
}

/** The last token of a quantity starting at a number, or the number
 * itself. The registry never determines how far the literal extends.
 * Only tight operators belong to a unit, so a formatter must preserve
 * the entire span. */
export function unitEnd(
  source: string,
  tokens: readonly Token[],
  i: number
): number {
  const first = tokens[i + 1];
  if (
    first?.type !== 'SYMBOL' ||
    !/^[\t\p{Zs}]+$/u.test(source.slice(tokens[i].end, first.start)) ||
    !unitName(first.text)
  )
    return i;
  return unitFactorsEnd(tokens, i + 1);
}

/** The last token of the unit whose first name is `tokens[i]`: its integer
 * power and the factors written tight after it (`m/s^2`, `J/(mol*K)`). */
export function unitFactorsEnd(tokens: readonly Token[], i: number): number {
  for (;;) {
    i = integerPowerEnd(tokens, i);
    const op = tokens[i + 1];
    const factor = tokens[i + 2];
    // A parenthesized denominator of unit names, written tight
    // (`J/(mol*K)`), is one factor: it ends the unit.
    if (op?.start === tokens[i].end && op.text === '/') {
      const close = groupedUnitEnd(tokens, i + 2, op.end);
      if (close !== undefined) return close;
    }
    if (
      op?.start !== tokens[i].end ||
      (!isUnitProduct(op.text) && op.text !== '/') ||
      factor?.start !== op.end ||
      factor.type !== 'SYMBOL' ||
      !unitName(factor.text)
    )
      return i;
    i += 2;
  }
}

/** The index of the last token of the integer power written tight after the
 * unit name `tokens[i]` (`m²`, `m^2`, `m**-2`), or `i` when there is none. The
 * sign of the power is a token of its own. */
function integerPowerEnd(tokens: readonly Token[], i: number): number {
  const power = tokens[i + 1];
  if (power?.start !== tokens[i].end) return i;
  if (power.type === 'SUPERSCRIPT')
    return /^-?\d+$/.test(power.value ?? '') ? i + 1 : i;
  if (power.type !== 'OPERATOR' || !/^(?:\^|\*\*)$/.test(power.text)) return i;
  let last = i + 2;
  if (tokens[last]?.text === '-' && tokens[last].start === power.end) last++;
  const digits = tokens[last];
  return digits?.type === 'NUMBER' &&
    digits.start === tokens[last - 1].end &&
    /^\d[\d_]*$/.test(digits.text)
    ? last
    : i;
}

/** The index of the `)` that closes a tight group of unit names joined by
 * `*` or `⋅`, each with an optional integer power (`(mol*K)`, `(m*s^2)`), that
 * starts at `tokens[i]`, at the offset `at`; otherwise `undefined`. */
function groupedUnitEnd(
  tokens: readonly Token[],
  i: number,
  at: number
): number | undefined {
  if (tokens[i]?.type !== 'OPEN_PAREN' || tokens[i].start !== at)
    return undefined;
  for (;;) {
    const name = tokens[i + 1];
    if (
      name?.start !== tokens[i].end ||
      name.type !== 'SYMBOL' ||
      !unitName(name.text)
    )
      return undefined;
    i++;
    i = integerPowerEnd(tokens, i);
    const next = tokens[i + 1];
    if (next?.start !== tokens[i].end) return undefined;
    if (next.type === 'CLOSE_PAREN') return i + 1;
    if (!isUnitProduct(next.text)) return undefined;
    i++;
  }
}

/** `true` when the group that holds `tokens[i]` is the operands of a call of
 * `root`. */
function isInRoot(tokens: readonly Token[], i: number): boolean {
  let depth = 0;
  for (let j = i - 1; j > 0; j--) {
    const { type, start } = tokens[j];
    if (/^CLOSE_(?:PAREN|BRACKET|BRACE)$/.test(type)) depth++;
    else if (/^OPEN_(?:PAREN|BRACKET|BRACE)$/.test(type) && depth-- === 0)
      return (
        type === 'OPEN_PAREN' &&
        tokens[j - 1].end === start &&
        /^root$/i.test(tokens[j - 1].text)
      );
  }
  return false;
}

/** `true` when `tokens[i]` is a `⋅` written tight between two factors in the
 * unit operand of a call written with the name of a unit function:
 * `quantity(3/2, N⋅m/K)`. The tokens do not tell what the name is bound to:
 * `resolveLibraryNames()` refuses the dot in a call of another function. The
 * dot in a quantity literal is part of the literal (`unitEnd()`). */
export function isUnitDot(tokens: readonly Token[], i: number): boolean {
  const dot = tokens[i];
  if (
    dot.text !== UNIT_DOT ||
    tokens[i - 1]?.end !== dot.start ||
    tokens[i + 1]?.start !== dot.end
  )
    return false;
  // Read back to the parenthesis of the call. `position` counts the operands
  // from the one that holds the dot, which has only unit names, numbers and
  // the operators of a unit. `depth` counts the groups that are closed
  // between the dot and `tokens[j]`.
  let position = 1;
  let name: string | undefined;
  let depth = 0;
  for (let j = i - 1; j >= 0; j--) {
    const { type, text, start } = tokens[j];
    const inOperand = position === 1 && name === undefined;
    if (/^CLOSE_(?:PAREN|BRACKET|BRACE)$/.test(type)) depth++;
    else if (/^OPEN_(?:PAREN|BRACKET|BRACE)$/.test(type)) {
      if (depth > 0) {
        depth--;
        continue;
      }
      if (type !== 'OPEN_PAREN') return false;
      const callee = tokens[j - 1];
      const isCall = callee?.type === 'SYMBOL' && callee.end === start;
      // A group in the operand (`J/(K⋅mol)`), or a root of a unit
      if (inOperand && (!isCall || /^(?:sqrt|root)$/i.test(callee.text)))
        continue;
      if (!isCall) return false;
      const operands = UNIT_OPERANDS.get(
        callee.text[0].toUpperCase() + callee.text.slice(1)
      );
      if (operands === undefined) return false;
      return name === undefined
        ? operands.positions.includes(position)
        : operands.name === name;
    } else if (depth === 0 && type === 'COMMA') position++;
    else if (inOperand) {
      if (depth === 0 && text === ':') name = tokens[j - 1]?.text;
      else if (
        type !== 'NUMBER' &&
        type !== 'SUPERSCRIPT' &&
        // The comma of `root(m, 3)`; one outside a group is counted above.
        !(type === 'COMMA' && isInRoot(tokens, j)) &&
        !(type === 'SYMBOL' && unitName(text)) &&
        !isUnitProduct(text) &&
        // A sum in a group is an exponent: `m^(n + 1)⋅s`.
        !(text === '+' && depth > 0) &&
        !['/', '^', '**', '-'].includes(text)
      )
        return false;
    }
  }
  return false;
}

/** A name in a unit is never a reference to a binding, even for `min`. */
export function isUnitToken(
  source: string,
  tokens: readonly Token[],
  index: number
): boolean {
  for (let i = index - 1; i >= 0; i--) {
    if (tokens[i].type === 'NUMBER' && tokens[i].end < tokens[i + 1].start)
      return unitEnd(source, tokens, i) >= index;
    if (tokens[i].end !== tokens[i + 1].start) break;
  }
  return false;
}
