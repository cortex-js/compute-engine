import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import type { MathJsonExpression as Json } from '../../../src/math-json/types';
import { errorFrames } from '../../../src/compute-engine/boxed-expression/error-value';

/**
 * When the callback of `FlatMap`, `Scan`, `ChunkBy`, `GroupBy` or `Iterate`
 * is a function literal whose annotated parameter refuses an argument, the
 * value is the `Error`, as for `Apply` of the same literal and for a cell of
 * `Map`, not the inert `Apply` of the literal. Its frame is the operator and
 * the position of the operand that supplied the argument (CE-2387).
 */

const ce = new ComputeEngine();

const list: Json = ['List', 1, 2.5, 3];

const typed = (body: Json, ...params: Json[]): Json => [
  'Function',
  body,
  ...params,
];
const intK: Json = ['Typed', 'k', { str: 'integer' }];

const ERROR = [
  'Error',
  ['ErrorCode', "'incompatible-type'", "'integer'", "'2.5'"],
  2.5,
];

function expectRefused(
  cell: Expression | undefined,
  operator: string,
  index: number
): void {
  expect(cell?.operator).toBe('Error');
  expect(cell!.json).toEqual([
    ...ERROR,
    ['ErrorTrace', ['ErrorFrame', `'${operator}'`, index]],
  ]);
  expect(errorFrames(cell!)).toEqual([{ operator, index }]);
}

describe('FLATMAP — AN ELEMENT REFUSED BY AN ANNOTATED PARAMETER', () => {
  const expr: Json = ['FlatMap', list, typed(['List', 'k', 'k'], intK)];

  test('the evaluation gives the error in place of the inner result', () => {
    const r = ce.box(expr).evaluate();
    const cells = [...r.each()];
    expect(cells.length).toBe(5);
    expect(cells[0].json).toBe(1);
    expectRefused(cells[2], 'FlatMap', 1);
    expect(cells[4].json).toBe(3);
  });

  test('the lazy view gives the error', () => {
    expectRefused(ce.box(expr).at(3), 'FlatMap', 1);
  });

  test('the asynchronous evaluation gives the error', async () => {
    const r = await ce.box(expr).evaluateAsync();
    expectRefused(r.at(3), 'FlatMap', 1);
  });
});

describe('SCAN — AN ELEMENT REFUSED BY AN ANNOTATED PARAMETER', () => {
  const add: Json = typed(['Add', 'a', 'b'], 'a', [
    'Typed',
    'b',
    { str: 'integer' },
  ]);

  test('indexed access and the walk give the error', () => {
    const r = ce.box(['Scan', list, add]).evaluate();
    expect(r.at(1)?.json).toBe(1);
    expectRefused(r.at(2), 'Scan', 1);
    const cells = [...r.each()];
    expectRefused(cells[1], 'Scan', 1);
    // The error propagates to the next cumulative element.
    expect(r.at(3)?.operator).toBe('Error');
    expect(cells[2].operator).toBe('Error');
  });

  test('an initial value that the parameter refuses has the position 3', () => {
    const first: Json = typed(
      ['Add', 'a', 'b'],
      ['Typed', 'a', { str: 'integer' }],
      'b'
    );
    const r = ce.box(['Scan', ['List', 1, 2], first, 2.5]).evaluate();
    expectRefused(r.at(1), 'Scan', 3);
  });
});

describe('CHUNKBY — AN ELEMENT REFUSED BY AN ANNOTATED PARAMETER', () => {
  const key: Json = typed(['Multiply', 2, 'k'], intK);

  test('the error takes the place of the element, between two runs', () => {
    const r = ce.box(['ChunkBy', ['List', 1, 1, 2.5, 3], key]).evaluate();
    expect(r.nops).toBe(3);
    expect(r.ops![0].json).toEqual(['List', 1, 1]);
    expectRefused(r.ops![1], 'ChunkBy', 1);
    expect(r.ops![2].json).toEqual(['List', 3]);
  });

  test('the lazy view gives the same elements', () => {
    const lazy = ce.box(['ChunkBy', ['List', 2.5, 1, 1, 2.5], key]);
    const cells = [...lazy.each()];
    expect(cells.length).toBe(3);
    expectRefused(cells[0], 'ChunkBy', 1);
    expect(cells[1].json).toEqual(['List', 1, 1]);
    expectRefused(cells[2], 'ChunkBy', 1);
    expectRefused(lazy.at(3), 'ChunkBy', 1);
  });
});

describe('GROUPBY — AN ELEMENT REFUSED BY AN ANNOTATED PARAMETER', () => {
  test('the value is the error', () => {
    const r = ce
      .box(['GroupBy', list, typed(['Multiply', 2, 'k'], intK)])
      .evaluate();
    expectRefused(r, 'GroupBy', 1);
  });
});

describe('ITERATE — AN ACCUMULATOR REFUSED BY AN ANNOTATED PARAMETER', () => {
  test('a computed element gives the error, with the position of the function', () => {
    const it = ce
      .box(['Iterate', typed(['Divide', 'k', 2], intK), 3])
      .evaluate();
    expect(it.at(1)?.json).toEqual(['Rational', 3, 2]);
    const cell = it.at(2);
    expect(cell?.operator).toBe('Error');
    expect(errorFrames(cell!)).toEqual([{ operator: 'Iterate', index: 1 }]);
    const cells = it.each();
    cells.next();
    expect(errorFrames(cells.next().value!)).toEqual([
      { operator: 'Iterate', index: 1 },
    ]);
  });

  test('the initial value gives the error, with its position', () => {
    const it = ce.box(['Iterate', typed('k', intK), 2.5]).evaluate();
    expectRefused(it.at(1), 'Iterate', 2);
    expectRefused(it.each().next().value, 'Iterate', 2);
  });
});

describe('THE ASYNCHRONOUS EVALUATION', () => {
  test('of ChunkBy puts the error between two runs', async () => {
    const r = await ce
      .box(['ChunkBy', list, typed(['Multiply', 2, 'k'], intK)])
      .evaluateAsync();
    expect(r.nops).toBe(3);
    expectRefused(r.ops![1], 'ChunkBy', 1);
  });

  test('of GroupBy gives the error', async () => {
    const r = await ce
      .box(['GroupBy', list, typed(['Multiply', 2, 'k'], intK)])
      .evaluateAsync();
    expectRefused(r, 'GroupBy', 1);
  });
});

describe('A PARSED EXPRESSION', () => {
  test('of FlatMap gives the error', () => {
    const r = ce
      .parse(
        '\\operatorname{FlatMap}([1, 2.5, 3], (k: \\mathrm{integer}) \\mapsto [k])'
      )
      .evaluate();
    expectRefused(r.at(2), 'FlatMap', 1);
  });
});

describe('AN ELEMENT THAT THE PARAMETER DOES NOT REFUSE YET', () => {
  test('stays an application', () => {
    // `m` has no value: the application stays (docs/ERROR-MODEL.md).
    const r = ce
      .box(['FlatMap', ['List', 'm', 1], typed(['List', 'k'], intK)])
      .evaluate();
    expect(r.at(1)?.operator).toBe('Apply');
  });
});
