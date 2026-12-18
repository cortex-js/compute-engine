import { ComputeEngine } from '../../../src/compute-engine';

// ROADMAP CE-671: the product of a scalar and a list with a failed cell (an
// `Error` element), or of two lists, is a list whose failed cell is the
// error of the cell product (`docs/ERROR-MODEL.md` §3: a broadcast gives the
// cell to the body). The error carries the frame of the operation that ran,
// `Multiply`, as `3·Error(…)` does, and `evaluate()`, `.N()` and
// `evaluateAsync()` give the same result.
//
// Before the fix, `evaluate()` added a `Divide` frame: the cell product was
// built as `Divide(3·Error(…), 1)`, because `canonicalDivide` keeps a
// divisor of `1` when the numerator holds an error. And `.N()` kept the cell
// product unevaluated, `3·Error(…)`, where the error must bubble.

const E = ['Error', "'missing'"];
const errorWithFrame = (index: number) => [
  'Error',
  "'missing'",
  ['ErrorTrace', ['ErrorFrame', "'Multiply'", index]],
];

// An integral that `evaluate()` leaves unevaluated, and `.N()` computes.
const I = ['Integrate', ['Power', 'x', 'x'], ['Limits', 'x', 0, 1]];

describe('CE-671: A PRODUCT WITH A FAILED CELL', () => {
  const ce = new ComputeEngine();

  async function routes(json: any) {
    const expr = ce.box(json);
    return {
      evaluate: expr.evaluate().json,
      N: expr.N().json,
      async: (await expr.evaluateAsync()).json,
    };
  }

  test('the control: a scalar product with an error is the error', async () => {
    const r = await routes(['Multiply', 'y', E]);
    expect(r.evaluate).toEqual(errorWithFrame(2));
    expect(r.N).toEqual(errorWithFrame(2));
    expect(r.async).toEqual(errorWithFrame(2));
  });

  test('a scalar times a list beside an integral', async () => {
    const r = await routes(['Multiply', 'y', ['List', E, I]]);
    expect(r.evaluate[1]).toEqual(errorWithFrame(2));
    expect(r.N[1]).toEqual(errorWithFrame(2));
    expect(r.async[1]).toEqual(errorWithFrame(2));
    // The other cell is computed on each route: the product of `y` and the
    // integral, the same on the two exact routes.
    expect(r.evaluate[2][0]).toBe('Multiply');
    expect(JSON.stringify(r.evaluate[2])).toContain('y');
    expect(r.async[2]).toEqual(r.evaluate[2]);
    expect(JSON.stringify(r.N[2])).toContain('Measurement');
  });

  test('a number times a list', async () => {
    const expected = ['List', errorWithFrame(2), 6];
    const r = await routes(['Multiply', 3, ['List', E, 2]]);
    expect(r.evaluate).toEqual(expected);
    expect(r.N).toEqual(expected);
    expect(r.async).toEqual(expected);
  });

  test('two scalars times a list: the frame is the position in the product', async () => {
    const expected = ['List', errorWithFrame(3), ['Multiply', 2, 'y', 'z']];
    const r = await routes(['Multiply', 'y', 'z', ['List', E, 2]]);
    expect(r.evaluate).toEqual(expected);
    expect(r.N).toEqual(expected);
    expect(r.async).toEqual(expected);
  });

  test('a number times a matrix', async () => {
    const expected = ['List', ['List', errorWithFrame(2), 2], ['List', 4, 6]];
    const r = await routes([
      'Multiply',
      2,
      ['List', ['List', E, 1], ['List', 2, 3]],
    ]);
    expect(r.evaluate).toEqual(expected);
    expect(r.N).toEqual(expected);
    expect(r.async).toEqual(expected);
  });

  test('the element-wise product of two vectors', async () => {
    const expected = ['List', errorWithFrame(2), 8];
    const r = await routes(['Multiply', ['List', E, 2], ['List', 3, 4]]);
    expect(r.evaluate).toEqual(expected);
    expect(r.N).toEqual(expected);
    expect(r.async).toEqual(expected);
  });
});

// A cell that embeds an error (`If(0 < x, Error("bad"), 0)`) is not canonical,
// because `.canonical` returns an invalid tree as it is.
describe('CE-3382: A PRODUCT WITH A CELL THAT EMBEDS AN ERROR', () => {
  const conditional = (value: any) => ['If', ['Less', 0, 'x'], value, 0];
  const BAD = conditional(['Error', 'bad']);
  let assertions: jest.SpyInstance;

  beforeEach(() => {
    assertions = jest.spyOn(console, 'assert').mockImplementation(() => {});
  });
  afterEach(() => {
    const failed = assertions.mock.calls.filter(([condition]) => !condition);
    assertions.mockRestore();
    expect(failed).toEqual([]);
  });

  test('the witness: a number times a list with a conditional', () => {
    const ce = new ComputeEngine();
    const values = [1, ['Error', 'bad']].map((v) =>
      ce
        .expr(['Multiply', 2, ['List', conditional(v), 1]] as any)
        .evaluate()
        .toString()
    );
    expect(values).toEqual(['[2If(0 < x, 1, 0),2]', '[Error("bad"),2]']);
  });

  test.each([
    ['a matrix', ['Multiply', 2, ['List', ['List', BAD, 1], ['List', 1, 2]]]],
    ['a sum as the scalar', ['Multiply', ['Add', 'x', 1], ['List', BAD, 1]]],
    ['two vectors', ['Multiply', ['List', 3, 4], ['List', BAD, 1]]],
    [
      'two vectors with the same cell',
      ['Multiply', ['List', BAD, 4], ['List', BAD, 1]],
    ],
    [
      'two vectors with a quotient',
      [
        'Multiply',
        ['List', ['Divide', BAD, 3], 4],
        ['List', ['Divide', BAD, 3], 1],
      ],
    ],
  ])('%s: the cell is the error on each route', async (_name, json: any) => {
    const expr = new ComputeEngine().expr(json);
    for (const value of [expr.evaluate(), expr.N(), await expr.evaluateAsync()])
      expect(value.toString()).toMatch(/^\[+Error\("bad"\),/);
  });

  test('the error has the frames of the operators as written', () => {
    const product = new ComputeEngine().expr([
      'Multiply',
      2,
      ['List', ['Divide', BAD, 3], 1],
    ] as any);
    expect(product.evaluate().json).toEqual([
      'List',
      [
        'Error',
        'bad',
        [
          'ErrorTrace',
          ['ErrorFrame', "'If'", 2],
          ['ErrorFrame', "'Divide'", 1],
          ['ErrorFrame', "'Multiply'", 2],
        ],
      ],
      2,
    ]);
  });
});
