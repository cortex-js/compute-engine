import { ComputeEngine, compile } from '../../../../src/compute-engine';

/**
 * CE-3212: the derivative of the norm of a point, `|PointList(a, b)|`, when
 * the type of a component is open: it admits a number and a list of numbers
 * (`broadcastable<number>`), or it is the type of `PointX(P)` for a `P` with
 * no type. The rule of the norm applies to such a component too.
 */

const OPEN_NUMBER = 'broadcastable<number>';
const OPEN_PAIR =
  'broadcastable<tuple<real | signed_infinity | nan, real | signed_infinity | nan>>';
const PAIR = 'tuple<real, real>';

const DX = ['Subtract', ['PointX', 'P'], ['Cos', 'x']];
const DY = ['Subtract', ['PointY', 'P'], ['Sin', 'x']];
const NORM = ['Abs', ['PointList', DX, DY]];

/** `f(x, P) := body` and `g(x, P) := d/dx f(x, P)`. A `null` type writes no
 * annotation. */
function engine(body: unknown, x: string | null, p: string | null) {
  const ce = new ComputeEngine();
  for (const name of ['x', 'X', 'Y']) ce.declare(name, 'real');
  const parameters = [
    x ? ['Typed', 'x', `'${x}'`] : 'x',
    p ? ['Typed', 'P', `'${p}'`] : 'P',
  ];
  ce.assign('f', ce.box(['Function', body, ...parameters] as never));
  ce.assign(
    'g',
    ce.box(['Function', ['D', ['f', 'x', 'P'], 'x'], ...parameters] as never)
  );
  return ce;
}

/** d/dx |(X − cos x, Y − sin x)| = (X sin x − Y cos x) / |…| */
function slope(x: number, X: number, Y: number): number {
  return (
    (X * Math.sin(x) - Y * Math.cos(x)) /
    Math.hypot(X - Math.cos(x), Y - Math.sin(x))
  );
}

describe('CE-3212: the norm of a point with components of an open type', () => {
  describe.each([
    ['x broadcastable<number>, P a broadcastable pair', OPEN_NUMBER, OPEN_PAIR],
    ['x broadcastable<number>, P a pair', OPEN_NUMBER, PAIR],
    ['x broadcastable<number>, P with no type', OPEN_NUMBER, null],
    ['x real, P with no type', 'real', null],
    ['no types', null, null],
  ])('%s', (_label, x, p) => {
    test('the value is the derivative', () => {
      const ce = engine(NORM, x, p);
      const value = ce.box(['g', 0.5, ['Tuple', 2, 3]] as never).evaluate();
      expect(value.re).toBeCloseTo(slope(0.5, 2, 3), 10);
    });

    test('it compiles to a closed form, in JavaScript and in GLSL', () => {
      const ce = engine(NORM, x, p);
      const call = ce.box(['g', 'x', ['Tuple', 'X', 'Y']] as never);
      const js = compile(call, { to: 'javascript', fallback: false } as never);
      expect(`${js.preamble ?? ''}${js.code}`).not.toMatch(/_SYS\.nd\(/);
      expect(js.run!({ x: 0.5, X: 2, Y: 3 } as never)).toBeCloseTo(
        slope(0.5, 2, 3),
        10
      );
      expect(
        compile(call, { to: 'glsl', fallback: false } as never).success
      ).toBe(true);
    });
  });

  test('a list of points gives the list of the derivatives', () => {
    const points = ['List', ['Tuple', 2, 3], ['Tuple', 4, 5]];
    for (const p of [OPEN_PAIR, null]) {
      const value = engine(NORM, OPEN_NUMBER, p)
        .box(['g', 0.5, points] as never)
        .N();
      expect(value.operator).toBe('List');
      const cells = (value as unknown as { ops: { re: number }[] }).ops;
      expect(cells).toHaveLength(2);
      expect(cells[0].re).toBeCloseTo(slope(0.5, 2, 3), 10);
      expect(cells[1].re).toBeCloseTo(slope(0.5, 4, 5), 10);
    }
  });

  /** The derivative at `x = 1` of `|PointList(component, x)|`, with `W`
   * declared `broadcastable<number>` and then assigned. */
  function withSymbol(component: unknown, w: unknown) {
    const ce = new ComputeEngine();
    ce.declare('W', OPEN_NUMBER as never);
    const d = ce
      .box(['D', ['Abs', ['PointList', component, 'x']], 'x'] as never)
      .evaluate();
    ce.assign('W', ce.box(w as never));
    return { d, at1: d.subs({ x: ce.One }).N() };
  }

  test('a symbol that holds a list or a matrix maps cell by cell', () => {
    // d/dx √((W + x)² + x²) at 1 is (W + 2) / √((W + 1)² + 1)
    const expected = (w: number) => (w + 2) / Math.hypot(w + 1, 1);
    /** The numbers of a list or of a list of lists. */
    const cells = (e: unknown): unknown => {
      const { operator, ops, re } = e as {
        operator: string;
        ops: unknown[];
        re: number;
      };
      return operator === 'List' ? ops.map(cells) : re;
    };
    const close = (w: number) => expect.closeTo(expected(w), 10);
    const list = withSymbol(['Add', 'W', 'x'], ['List', 2, 3]).at1;
    expect(cells(list)).toEqual([close(2), close(3)]);
    const matrix = withSymbol(
      ['Add', 'W', 'x'],
      ['List', ['List', 2, 3], ['List', 4, 5]]
    ).at1;
    expect(cells(matrix)).toEqual([
      [close(2), close(3)],
      [close(4), close(5)],
    ]);
  });

  test('a product that can be a matrix product stays unevaluated', () => {
    // The derivative of `W·x` is `W`, and `(W·x)·W` is a matrix product when
    // `W` is a matrix, not the product cell by cell.
    expect(withSymbol(['Multiply', 'W', 'x'], 2).d.operator).toBe('D');
  });

  test('a component that is a literal number is a coordinate', () => {
    // The type of the literal `1` is the literal type `1`.
    const ce = new ComputeEngine();
    const d = (...components: unknown[]) =>
      ce
        .box(['D', ['Abs', ['PointList', ...components]], 't'] as never)
        .evaluate();
    const helix = d(['Cos', 't'], ['Negate', ['Sin', 't']], 1);
    expect(helix.operator).not.toBe('D');
    expect(helix.subs({ t: 0.25 }).N().re).toBeCloseTo(0, 12);
    const line = d('t', 2);
    expect(line.operator).not.toBe('D');
    expect(line.subs({ t: 0.25 }).N().re).toBeCloseTo(
      0.25 / Math.hypot(0.25, 2),
      12
    );
  });

  test('a component that is a list gives a list of points', () => {
    const ce = new ComputeEngine();
    const d = ce.box([
      'D',
      ['Abs', ['PointList', ['List', 'x', 2], 'x']],
      'x',
    ] as never);
    // The norms of the points `(x, x)` and `(2, x)`.
    const slopes = d.evaluate().subs({ x: 1.5 }).N().ops!;
    expect(slopes).toHaveLength(2);
    expect(slopes[0].re).toBeCloseTo(Math.SQRT2, 10);
    expect(slopes[1].re).toBeCloseTo(0.6, 10);
  });
});
