import type { MathJsonExpression } from '../math-json/types.js';
import {
  isFunctionObject,
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';

/** How LaTeX writes a letter that a program writes as a character. */
type Letter = {
  /** The names that the LaTeX parser gives to the commands of the letter. */
  commands: readonly string[];
  /** The commands that are read as the letter only when no other name of the
   * program claims them: `\epsilon` for `ε` in a program that has no `ϵ`. */
  fallback?: string;
  /** The name that the LaTeX parser gives to the character itself, when it is
   * not the first command. */
  character?: string;
};

/**
 * The letters that LaTeX writes with a command, by character. `π` is not in the
 * table: it is the constant in every position (`lexer.ts`).
 */
const LETTERS: ReadonlyMap<string, Letter> = new Map<string, Letter>([
  ...greekAlphabet(0x03b1, (name) => name),
  // The LaTeX parser gives the name `CapitalPi` to `\Pi`: `Pi` is the constant.
  ...greekAlphabet(0x0391, (name) =>
    name === 'pi' ? 'CapitalPi' : name[0].toUpperCase() + name.slice(1)
  ),
  // The LaTeX parser reads the characters `ε` and `ϵ` as the other command.
  [
    'ε',
    { commands: ['varepsilon'], fallback: 'epsilon', character: 'epsilon' },
  ],
  [
    'ϵ',
    { commands: ['epsilon'], fallback: 'varepsilon', character: 'varepsilon' },
  ],
  // `\phi` is the command of both forms, because `φ` is the usual character for
  // it on a keyboard. `\varphi` is only `φ`: in a program that has `ϕ` and no
  // `φ`, it is the golden ratio.
  ['φ', { commands: ['phi', 'varphi'], character: 'varphi' }],
  ['ϕ', { commands: ['phi'] }],
  ['ϑ', { commands: ['vartheta'] }],
  ['ϰ', { commands: ['varkappa'] }],
  ['ϖ', { commands: ['varpi'] }],
  ['ϱ', { commands: ['varrho'] }],
  ['ς', { commands: ['varsigma'] }],
  // The micro sign, which some keyboards give for the letter mu.
  ['\u00b5', { commands: ['mu'] }],
  ['ħ', { commands: ['hbar'] }],
  ['ℏ', { commands: ['hbar'], fallback: 'hslash', character: 'hslash' }],
  ['ℓ', { commands: ['ell'] }],
]);

/** The names of the commands of every letter. */
const COMMANDS: ReadonlySet<string> = new Set(
  [...LETTERS.values()].flatMap(({ commands, fallback }) =>
    fallback === undefined ? commands : [...commands, fallback]
  )
);

/** The letters from alpha to omega in the order of their code points, from
 * `first`, each with the name that `spell` gives. */
function greekAlphabet(
  first: number,
  spell: (name: string) => string
): [string, Letter][] {
  const names =
    'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho varsigma sigma tau upsilon phi chi psi omega';
  return names
    .split(' ')
    .map((name, i): [string, Letter] => [
      String.fromCodePoint(first + i),
      { commands: [spell(name)] },
    ])
    .filter(([letter]) => letter !== 'π' && /\p{L}/u.test(letter));
}

/** The letters that a LaTeX formula writes, as commands and as characters. */
export type WrittenLetters = {
  commands: ReadonlySet<string>;
  characters: ReadonlySet<string>;
};

/** The letters of `latex`, which has the commands `words`. */
export function lettersOfLatex(
  latex: string,
  words: ReadonlySet<string>
): WrittenLetters {
  const commands = [...words].map((x) => (x === 'Pi' ? 'CapitalPi' : x));
  return {
    commands: new Set(commands.filter((x) => COMMANDS.has(x))),
    characters: new Set([...latex].filter((x) => LETTERS.has(x))),
  };
}

/**
 * `latex` as the LaTeX parser must read it, and the texts of its `\text{…}`
 * groups. The parser knows the letter mu and not the micro sign, so the micro
 * sign is replaced by the letter, except in a text.
 */
export function separateTexts(latex: string): {
  latex: string;
  texts: string[];
} {
  const texts: string[] = [];
  let result = '';
  let end = 0;
  const math = (from: number, to?: number) =>
    latex.slice(from, to).replaceAll('\u00b5', '\u03bc');
  for (const match of latex.matchAll(/\\(?:text[a-z]*|mbox)\s*\{/g)) {
    if (match.index < end) continue;
    const start = match.index + match[0].length;
    let i = start;
    for (let depth = 1; i < latex.length; i++) {
      if (latex[i] === '\\') i++;
      else if (latex[i] === '{') depth++;
      else if (latex[i] === '}' && --depth === 0) break;
    }
    const text = latex.slice(start, i);
    texts.push(text.replaceAll('\\_', '_'));
    result += math(end, start) + text;
    end = Math.min(i, latex.length);
  }
  return { latex: result + math(end), texts };
}

/** Whether `text` has a character of the table. */
export function hasCharacter(text: string): boolean {
  return [...text].some((x) => LETTERS.has(x));
}

/** Whether a part of `name` is a letter of the table: `θ`, `θ_1`, `x_θ`. */
export function hasLetter(name: string): boolean {
  return name.split('_').some((part) => LETTERS.has(part));
}

/** How strongly a LaTeX name stands for a name of the program. The character
 * itself is stronger than the name in letters, which has the strength of a
 * command. */
export const CHARACTER = 0;
export const COMMAND = 1;
export const FALLBACK = 2;

/**
 * The names that the LaTeX parser gives to `name` in a formula that writes the
 * letters `written`, each with its strength: `theta_1` for `θ_1` when the
 * formula has `\theta`. Empty when the formula does not write a letter of
 * `name`.
 */
export function latexNames(
  name: string,
  written: WrittenLetters
): [name: string, strength: number][] {
  const parts = name.split('_');
  const spellings = parts.map((part, i): [string, number][] => {
    const letter = LETTERS.get(part);
    if (letter === undefined) return [[part, CHARACTER]];
    const result = new Map<string, number>();
    // The LaTeX parser keeps a character in a subscript: `x_θ` is the name
    // `x_θ`. The micro sign is read as the letter mu.
    if (written.characters.has(part))
      result.set(
        i > 0
          ? part.replace('\u00b5', '\u03bc')
          : (letter.character ?? letter.commands[0]),
        CHARACTER
      );
    // A command and a character that have one name in the formula cannot be
    // told apart: both are read as the command.
    for (const command of letter.commands)
      if (written.commands.has(command)) result.set(command, COMMAND);
    if (letter.fallback && written.commands.has(letter.fallback))
      result.set(letter.fallback, FALLBACK);
    return [...result];
  });
  if (!hasLetter(name) || spellings.some((x) => x.length === 0)) return [];
  // The number of names doubles with each letter that has two spellings.
  const isLong = spellings.filter((x) => x.length > 1).length > 3;
  let result = spellings[0];
  if (isLong) result = result.slice(0, 1);
  for (const tails of spellings.slice(1))
    result = result.flatMap(([head, strength]) =>
      (isLong ? tails.slice(0, 1) : tails).map(
        ([tail, other]): [string, number] => [
          `${head}_${tail}`,
          Math.max(strength, other),
        ]
      )
    );
  return result;
}

/**
 * `expr` with each symbol named by a key of `names` replaced by the symbol of
 * its value. The operator of a function expression is replaced only when
 * `isCallee` holds for it. `["Subscript", "x", "theta"]`, which the canonical
 * form reads as the name `x_theta`, is replaced as that name, and is not
 * changed when `isBound` holds for that name. When `x` is also a list, the
 * canonical form then reads an index `theta`, which the program does not bind.
 *
 * A string that is in one of `texts`, the texts of the formula, is not a name.
 */
export function renameSymbols(
  expr: MathJsonExpression,
  names: ReadonlyMap<string, string>,
  texts: readonly string[],
  isCallee: (name: string) => boolean,
  isBound: (name: string) => boolean
): MathJsonExpression {
  const rename = (node: MathJsonExpression): MathJsonExpression => {
    const name = symbol(node);
    if (name !== null) {
      const letter = names.get(name);
      // The string `"θ"` is not the shorthand of a symbol in MathJSON.
      return letter === undefined ? node : { sym: letter };
    }
    // For the same reason, the raw form of the name `x_θ` is a string.
    const text = stringValue(node);
    if (text !== null) {
      const isName = text.includes('_') && !texts.some((x) => x.includes(text));
      const letter = isName ? names.get(text) : undefined;
      return letter === undefined ? node : { sym: letter };
    }
    const head = operator(node);
    if (head === '') return node;
    if (head === 'Subscript') {
      const joined = `${symbol(operand(node, 1))}_${symbol(operand(node, 2))}`;
      const letter = names.get(joined);
      if (letter !== undefined) return { sym: letter };
      if (isBound(joined)) return node;
    }
    const letter = isCallee(head) ? names.get(head) : undefined;
    const fn = [letter ?? head, ...operands(node).map(rename)] as [
      string,
      ...MathJsonExpression[],
    ];
    return isFunctionObject(node) ? { ...node, fn } : fn;
  };
  return rename(expr);
}
