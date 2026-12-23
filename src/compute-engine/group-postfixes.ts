/**
 * The operators of one operand that apply as a postfix to a group in
 * parentheses, with the LaTeX of the postfix: `(3)!`, `(A)^T`.
 *
 * In a juxtaposition such as `f_1(A)^T` the postfix belongs to the call or to
 * the group, depending on what `f_1` is. The LaTeX parser, the canonical form,
 * the serializer and the LaTeX islands of Epsil must agree on this list.
 */
export const GROUP_POSTFIX_LATEX: ReadonlyMap<string, string> = new Map([
  ['Factorial', '!'],
  ['Factorial2', '!!'],
  ['Transpose', '^{T}'],
  ['ConjugateTranspose', '^{\\star}'],
  ['PseudoInverse', '^{+}'],
]);

/** Is `name` the operator of a postfix of a group: a power, or one of
 * `GROUP_POSTFIX_LATEX`? */
export function isGroupPostfixOperator(name: string): boolean {
  return name === 'Power' || GROUP_POSTFIX_LATEX.has(name);
}
