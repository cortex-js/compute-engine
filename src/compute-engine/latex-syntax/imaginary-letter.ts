/**
 * The parse option for an imaginary unit written as the bare letter `i` or
 * `j`, and no option for any other spelling.
 *
 * The parser reads the text of the `imaginaryUnit` option as `ImaginaryUnit`
 * before it reads a symbol, so a bare letter there could not be the name of a
 * variable. With the option that this function returns, the parser gives the
 * symbol `i` or `j`, and the scope decides: the library binds the chosen
 * letter to the unit, and a closer declaration shadows it.
 *
 * Only for a parse whose result an engine binds: without the library binding,
 * the letter is a free symbol.
 *
 * This module has no dependencies, so that the engine can use it without
 * statically pulling in the LaTeX parser.
 */
export function imaginaryLetterOption(unit: string | undefined): {
  imaginaryUnit?: string;
} {
  if (unit === 'i') return { imaginaryUnit: '\\imaginaryI' };
  if (unit === 'j') return { imaginaryUnit: '\\imaginaryJ' };
  return {};
}
