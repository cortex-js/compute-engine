import { HARD_RESERVED_WORDS } from './reserved-words.js';
import type { Token } from './tokens.js';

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
      (op.text !== '*' && op.text !== '/') ||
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
 * `*`, each with an optional integer power (`(mol*K)`, `(m*s^2)`), that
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
    if (next.text !== '*') return undefined;
    i++;
  }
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
