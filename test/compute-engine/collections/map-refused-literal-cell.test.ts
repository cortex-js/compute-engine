import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import type { MathJsonExpression as Json } from '../../../src/math-json/types';
import {
  broadcastFrames,
  errorFrames,
} from '../../../src/compute-engine/boxed-expression/error-value';

/**
 * A cell of a `Map` whose function literal has an annotated parameter that
 * refuses the element is the `Error` itself, as `Apply` of the same literal
 * gives it, not the inert `Apply` of the literal. Its frame is `Map` and the
 * position of the source of the element (CE-2307).
 */

const ce = new ComputeEngine();

const bump: Json = [
  'Function',
  ['Add', 'n', 1],
  ['Typed', 'n', { str: 'integer' }],
];
const list: Json = ['List', 1, 2.5, 3];

const ERROR = [
  'Error',
  ['ErrorCode', "'incompatible-type'", "'integer'", "'2.5'"],
  2.5,
];

function expectRefused(cell: Expression | undefined, index: number): void {
  expect(cell?.operator).toBe('Error');
  expect(cell!.json).toEqual([
    ...ERROR,
    ['ErrorTrace', ['ErrorFrame', "'Map'", index]],
  ]);
  expect(errorFrames(cell!)).toEqual([{ operator: 'Map', index }]);
  expect(broadcastFrames(cell!)).toEqual([]);
}

describe('MAP — A CELL REFUSED BY AN ANNOTATED PARAMETER', () => {
  test('indexed access gives the error', () => {
    const map = ce.box(['Map', bump, list]).evaluate();
    expectRefused(map.at(2), 2);
    expectRefused(map.at(-2), 2);
    expect(map.at(1)?.json).toBe(2);
    expect(map.at(3)?.json).toBe(4);
  });

  test('the walk gives the error', () => {
    const map = ce.box(['Map', bump, list]).evaluate();
    const cells = [...map.each()];
    expect(cells.length).toBe(3);
    expectRefused(cells[1], 2);
    expect(map.toString()).toBe(
      '[2,Error(ErrorCode("incompatible-type", "integer", "2.5"), 2.5),4]'
    );
  });

  test('`At` gives the cell', () => {
    expectRefused(ce.box(['At', ['Map', bump, list], 2]).evaluate(), 2);
  });

  test('a numeric evaluation gives the error', () => {
    expectRefused(ce.box(['Map', bump, list]).N().at(2), 2);
  });

  test('the frame holds the position of the source', () => {
    const add: Json = [
      'Function',
      ['Add', 'n', 'm'],
      'n',
      ['Typed', 'm', { str: 'integer' }],
    ];
    const map = ce.box(['Map', add, ['List', 1, 1, 1], list]).evaluate();
    expectRefused(map.at(2), 3);
    expectRefused([...map.each()][1], 3);
  });

  test('a set source gives the error', () => {
    const map = ce.box(['Map', bump, ['Set', 1, 2.5]]).evaluate();
    const cells = [...map.each()];
    expect(cells.length).toBe(2);
    expect(cells[0].json).toBe(2);
    expectRefused(cells[1], 2);
  });

  test('an element that the parameter does not refuse yet stays', () => {
    // `m` has no value: the application stays (docs/ERROR-MODEL.md).
    const map = ce.box(['Map', bump, ['List', 'm', 1]]).evaluate();
    expect(map.at(1)?.operator).toBe('Apply');
    expect(map.at(2)?.json).toBe(2);
  });
});
