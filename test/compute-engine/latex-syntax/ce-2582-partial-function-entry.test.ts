import { ComputeEngine } from '../../../src/compute-engine';
import {
  LatexSyntax,
  LATEX_DICTIONARY,
  type MathJsonExpression,
  type Parser,
} from '../../../src/latex-syntax';
import { latexForm } from '../../latex-function-form';

// CE-2582: after a bare `\partial`, a name that a function entry of the LaTeX
// dictionary claims (`\operatorname{Li}_{n}`, `\operatorname{erf}`) is read
// by that entry, as after `\mathrm{d}`. Before, the marker read it as a
// symbol (`Li_n`, `erf`), so the printed derivative of a polylogarithm did
// not parse back to what was printed.

const ce = new ComputeEngine();

const json = (latex: string) => ce.parse(latex).json;

describe('CE-2582: a function entry after a bare \\partial', () => {
  test('the witness', () => {
    expect(
      json('\\frac{\\partial\\operatorname{Li}_{n}(z)}{\\partial z}')
    ).toEqual(latexForm(['D', ['PolyLog', 'n', 'z'], 'z'], 'canonical'));
  });

  test('the same as the \\mathrm{d} spelling', () => {
    for (const fn of [
      '\\operatorname{Li}_{n}(z)',
      '\\operatorname{Li}_2(z)',
      '\\operatorname{erf}(z)',
    ])
      expect(json(`\\frac{\\partial ${fn}}{\\partial z}`)).toEqual(
        json(`\\frac{\\mathrm{d}${fn}}{\\mathrm{d}z}`)
      );
  });

  test('a degree in the numerator', () => {
    expect(
      json('\\frac{\\partial^2\\operatorname{Li}_{n}(z)}{\\partial z^2}')
    ).toEqual(latexForm(['D', ['PolyLog', 'n', 'z'], 'z', 'z'], 'canonical'));
  });

  test('round trip of D(PolyLog(n, z), z)', () => {
    const expr = ce.expr(['D', ['PolyLog', 'n', 'z'], 'z']);
    expect(expr.latex).toBe(
      '\\frac{\\partial \\operatorname{Li}_{n}(z)}{\\partial z}'
    );
    expect(ce.parse(expr.latex).json).toEqual(
      latexForm(expr.json, 'canonical')
    );
  });

  test('round trip of a mixed partial of PolyLog', () => {
    const expr = ce.expr([
      'D',
      ['PolyLog', 'n', ['Multiply', 'x', 'y']],
      'x',
      'y',
    ]);
    expect(ce.parse(expr.latex).json).toEqual(
      latexForm(expr.json, 'canonical')
    );
  });

  test('a host entry with a subscripted trigger', () => {
    const syntax = new LatexSyntax({ dictionary: [...LATEX_DICTIONARY] });
    syntax.addEntries([
      {
        name: 'Foo',
        latexTrigger: ['\\operatorname{Foo}'],
        parse: (parser: Parser): MathJsonExpression | null => {
          if (!parser.match('_')) return null;
          const index = parser.parseGroup() ?? parser.parseToken();
          const args = parser.parseArguments();
          if (index === null || args === null) return null;
          return ['Foo', index, ...args] as MathJsonExpression;
        },
      },
    ]);
    expect(
      syntax.parse('\\frac{\\partial\\operatorname{Foo}_{k}(z)}{\\partial z}')
    ).toEqual(latexForm(['D', ['Foo', 'k', 'z'], 'z']));
  });

  // `\mathrm{e}` is an entry that gives a symbol, and `\mathrm{speed}` is
  // matched only by the one-token `\mathrm` entry of units: both stay the
  // variable that the serializer writes that way.
  test('a name that no entry reads as a function stays a variable', () => {
    const raw = (latex: string) => ce.parse(latex, { form: 'raw' }).json;
    expect(raw('\\frac{\\partial f}{\\partial \\mathrm{e}}')).toEqual(
      latexForm(['D', 'f', 'e_upright'])
    );
    expect(
      raw('\\frac{\\partial^{2}f}{\\partial \\mathrm{speed}^{2}}')
    ).toEqual(latexForm(['D', 'f', 'speed', 'speed']));
    expect(raw('\\frac{\\partial \\operatorname{Li}(z)}{\\partial z}')).toEqual(
      raw('\\frac{\\mathrm{d}\\operatorname{Li}(z)}{\\mathrm{d}z}')
    );
  });

  // A name that a function entry claims (`tr`, `max`) is a call only with
  // arguments: without them it stays the variable, also as a later term of a
  // chain, so the serializer's spelling of `D(f, x, tr)` round-trips.
  test('a function name with no call stays a variable', () => {
    const raw = (latex: string) => ce.parse(latex, { form: 'raw' }).json;
    expect(raw('\\frac{\\partial f}{\\partial \\mathrm{tr}}')).toEqual(
      latexForm(['D', 'f', 'tr'])
    );
    expect(
      raw('\\frac{\\partial^2 f}{\\partial x\\,\\partial \\mathrm{max}}')
    ).toEqual(latexForm(['D', 'f', 'x', 'max']));
    for (const json of [
      ['D', 'f', 'x', 'tr'],
      ['D', 'f', 'tr', 'x'],
      ['D', 'f', 'max', 'x'],
    ] as any[]) {
      const expr = ce.expr(json, { form: 'raw' });
      expect(raw(expr.latex)).toEqual(latexForm(json));
    }
    expect(
      raw('\\frac{\\partial \\operatorname{Li}_{n}}{\\partial n}')
    ).toEqual(latexForm(['D', 'Li_n', 'n']));
  });

  test('a symbol is still captured', () => {
    expect(
      ce.parse('\\frac{\\partial f(x,y)}{\\partial x}', { form: 'raw' }).json
    ).toEqual(
      latexForm([
        'D',
        [
          'InvisibleOperator',
          'f',
          ['Delimiter', ['Sequence', 'x', 'y'], "'(,)'"],
        ],
        'x',
      ])
    );
    expect(json('\\frac{\\partial \\alpha}{\\partial \\beta}')).toEqual(
      json('\\frac{\\mathrm{d}\\alpha}{\\mathrm{d}\\beta}')
    );
  });
});
