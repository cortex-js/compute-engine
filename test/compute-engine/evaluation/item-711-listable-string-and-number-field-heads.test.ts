import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();

// Strings and characters print as `'…'` and `CharacterFrom('…')` in `.json`
const strings = ['List', { str: 'ab' }, { str: 'cd' }];
const chars = (text: string) => [
  'List',
  ...[...text].map((c) => ['CharacterFrom', `'${c}'`]),
];
const radicals = ['List', ['Sqrt', 2], ['Sqrt', 3]];

const evaluate = (expr: any) => ce.box(expr).evaluate().json;

// A list maps; a scalar is unchanged
describe('Heads that map over a list (#711)', () => {
  test.each([
    ['Characters', strings, ['List', chars('ab'), chars('cd')]],
    ['ToUpperCase', strings, ['List', "'AB'", "'CD'"]],
    ['ToLowerCase', ['List', { str: 'AB' }], ['List', "'ab'"]],
    [
      'CaseFold',
      ['List', { str: 'AB' }, { str: 'Cd' }],
      ['List', "'ab'", "'cd'"],
    ],
    ['Trim', ['List', { str: ' a ' }, { str: 'b ' }], ['List', "'a'", "'b'"]],
    ['TrimStart', ['List', { str: ' a ' }], ['List', "'a '"]],
    ['TrimEnd', ['List', { str: ' a ' }], ['List', "' a'"]],
    [
      'Utf8',
      ['List', { str: 'a' }, { str: 'é' }],
      ['List', ['List', 97], ['List', 195, 169]],
    ],
    [
      'Utf16',
      ['List', { str: 'a' }, { str: 'b' }],
      ['List', ['List', 97], ['List', 98]],
    ],
    ['UnicodeScalars', strings, ['List', ['List', 97, 98], ['List', 99, 100]]],
    ['GraphemeClusters', strings, ['List', chars('ab'), chars('cd')]],
    ['AlgebraicNumberNorm', radicals, ['List', -2, -3]],
    ['AlgebraicNumberTrace', radicals, ['List', 0, 0]],
    ['NumberFieldDiscriminant', radicals, ['List', 8, 12]],
    [
      'NumberFieldSignature',
      radicals,
      ['List', ['List', 2, 0], ['List', 2, 0]],
    ],
    [
      'NumberFieldIntegralBasis',
      radicals,
      ['List', ['List', 1, ['Sqrt', 2]], ['List', 1, ['Sqrt', 3]]],
    ],
  ])('%s of a list', (head, list, expected) => {
    const boxed = ce.box([head, list] as any);
    expect(boxed.isValid).toBe(true);
    expect(boxed.evaluate().json).toEqual(expected);
  });

  test.each([
    ['Characters', { str: 'ab' }, chars('ab')],
    ['ToUpperCase', { str: 'ab' }, "'AB'"],
    ['ToLowerCase', { str: 'AB' }, "'ab'"],
    ['CaseFold', { str: 'AB' }, "'ab'"],
    ['Trim', { str: ' a ' }, "'a'"],
    ['TrimStart', { str: ' a ' }, "'a '"],
    ['TrimEnd', { str: ' a ' }, "' a'"],
    ['Utf8', { str: 'é' }, ['List', 195, 169]],
    ['Utf16', { str: 'a' }, ['List', 97]],
    ['UnicodeScalars', { str: 'ab' }, ['List', 97, 98]],
    ['GraphemeClusters', { str: 'ab' }, chars('ab')],
    ['AlgebraicNumberNorm', ['Sqrt', 2], -2],
    ['AlgebraicNumberTrace', ['Sqrt', 2], 0],
    ['NumberFieldDiscriminant', ['Sqrt', 2], 8],
    ['NumberFieldSignature', ['Sqrt', 2], ['List', 2, 0]],
    ['NumberFieldIntegralBasis', ['Sqrt', 2], ['List', 1, ['Sqrt', 2]]],
  ])('%s of a scalar is unchanged', (head, arg, expected) => {
    expect(evaluate([head, arg])).toEqual(expected);
  });

  // The characters to remove are one set, not mapped
  test('Trim maps the strings and keeps its set of characters whole', () => {
    expect(
      evaluate([
        'Trim',
        ['List', { str: '-a+' }, { str: '+b-' }],
        ['List', { str: '-' }, { str: '+' }],
      ])
    ).toEqual(['List', "'a'", "'b'"]);
  });
});
