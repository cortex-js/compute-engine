import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json';

// `Nothing` is not a number, so a product that meets it as a factor gives the
// `incompatible-type` error of `Add(1, Nothing)` (`docs/ERROR-MODEL.md`, "One
// static error, one dynamic non-value per domain", item 3). The list
// `[1, Nothing]` is typed `list<integer>`, so the signature of `Dot` admits it.

const ce = new ComputeEngine();

const nothingError = [
  'Error',
  ['ErrorCode', "'incompatible-type'", "'number'", "'nothing'"],
  'Nothing',
];

describe('a product of an operand that holds Nothing', () => {
  test.each<[string, MathJsonExpression]>([
    ['vector', ['Dot', ['List', 1, 'Nothing'], ['List', 1, 2]]],
    ['vector, right operand', ['Dot', ['List', 1, 2], ['List', 'Nothing', 2]]],
    ['point', ['Dot', ['Tuple', 1, 'Nothing'], ['Tuple', 1, 2]]],
    [
      'matrix',
      ['Dot', ['List', ['List', 1, 'Nothing'], ['List', 3, 4]], ['List', 1, 2]],
    ],
    [
      'list of points',
      [
        'Dot',
        ['List', ['Tuple', 1, 'Nothing'], ['Tuple', 3, 4]],
        ['Tuple', 1, 2],
      ],
    ],
    // A `Nothing` row or point stands for its cells, which are numbers.
    [
      'Nothing row',
      ['Dot', ['List', ['List', 1, 2], 'Nothing'], ['List', 1, 2]],
    ],
    [
      'Nothing point',
      ['Dot', ['List', ['Tuple', 1, 2], 'Nothing'], ['Tuple', 1, 2]],
    ],
    // The error wins over an absent cell, as it does for `Norm`.
    [
      'vector with an absent cell',
      ['Dot', ['List', 1, 'Missing'], ['List', 1, 'Nothing']],
    ],
    [
      'MatrixMultiply',
      [
        'MatrixMultiply',
        ['List', ['List', 1, 'Nothing'], ['List', 3, 4]],
        ['List', ['List', 1, 2], ['List', 3, 4]],
      ],
    ],
  ])('%s: incompatible-type error', (_, input) => {
    const expr = ce.box(input);
    expect(expr.evaluate().json).toEqual(nothingError);
    expect(expr.N().json).toEqual(nothingError);
  });

  test('a lazy operand that gives Nothing', () => {
    const values = [1, 'Nothing'];
    const engine = new ComputeEngine();
    engine.declare('Datum', {
      signature: '(integer) -> any',
      pure: false,
      evaluate: ([i]) => engine.box(values[i.re - 1]),
    });
    const source = engine.box(['Map', 'Datum', ['Range', 1, 2]]);
    expect(
      engine.function('Dot', [source, engine.box(['List', 1, 2])]).evaluate()
        .json
    ).toEqual(nothingError);
  });

  test('a product without Nothing is not changed', () => {
    expect(
      ce.box(['Dot', ['List', 1, 2], ['List', 3, 4]]).evaluate().json
    ).toEqual(11);
  });
});
