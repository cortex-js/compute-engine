import { ComputeEngine } from '../../../../src/compute-engine.js';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics.js';

const ce = new ComputeEngine();
ce.jit = 'off';

describe('Knuth up-arrows and Conway chains', () => {
  test.each([
    [3, 1, 4, 81],
    [3, 2, 3, 7625597484987],
    [3, 3, 2, 7625597484987],
    [2, 3, 3, 65536],
    [2, 1000000, 2, 4],
    [1, 1000000, 5, 1],
  ])('computes %i with %i arrows and operand %i', (a, k, b, expected) => {
    expect(ce.expr(['KnuthUpArrow', a, k, b]).evaluate().json).toBe(expected);
    expect(ce.expr(['ConwayChain', a, b, k]).evaluate().json).toBe(expected);
  });

  test('a zero right operand gives one, and a zero rank is invalid', () => {
    expect(ce.expr(['KnuthUpArrow', 3, 2, 0]).evaluate().json).toBe(1);
    expect(ce.expr(['KnuthUpArrow', 3, 0, 2]).evaluate().operator).toBe(
      'KnuthUpArrow'
    );
    expect(ce.expr(['ConwayChain', 2, 0]).evaluate().operator).toBe(
      'ConwayChain'
    );
  });

  test('one arrow is a power', () => {
    ce.declare('base', 'integer');
    expect(ce.expr(['KnuthUpArrow', 'base', 1, 3]).evaluate().json).toEqual([
      'Power', 'base', 3,
    ]);
    expect(ce.expr(['KnuthUpArrow', -2, 1, 3]).evaluate().json).toBe(-8);
    const large = ce.expr(['KnuthUpArrow', 2, 1, 10000003]);
    expect(large.N().isSame(ce.parse('2^{10000003}').N())).toBe(true);
    expect(large.N().operator).toBe('Integer');
    expect(ce.expr(['ConwayChain', 2, 10000003]).evaluate().json).toEqual([
      'Power', 2, 10000003,
    ]);
    // A negative right operand is outside the domain.
    expect(ce.expr(['KnuthUpArrow', 2, 1, -1]).evaluate().operator).toBe(
      'KnuthUpArrow'
    );
  });

  test('a minus sign applies to the whole tower, as with `^`', () => {
    expect(ce.parse('-2\\uparrow 3').evaluate().json).toBe(-8);
    expect(ce.parse('-2\\uparrow\\uparrow 3').evaluate().json).toBe(-16);
    expect(ce.parse('-x\\uparrow 3').json).toEqual([
      'Negate', ['KnuthUpArrow', 'x', 1, 3],
    ]);
    expect(ce.parse('(-2)\\uparrow 2').evaluate().json).toBe(4);
    for (const json of [
      ['Negate', ['KnuthUpArrow', 'x', 2, 3]],
      ['KnuthUpArrow', ['Negate', 'x'], 2, 3],
      ['KnuthUpArrow', ['KnuthUpArrow', 'x', 2, 3], 2, 3],
      ['KnuthUpArrow', 'x', 2, ['Negate', 'y']],
      ['KnuthUpArrow', ['Power', 'x', 2], 2, ['Power', 'y', 2]],
      ['KnuthUpArrow', ['Factorial', 'x'], 2, ['Multiply', 2, 'y']],
      ['Power', ['KnuthUpArrow', 'x', 2, 3], 2],
    ] as const) {
      const term = ce.expr(json);
      expect(ce.parse(term.latex).json).toEqual(term.json);
    }
  });

  test('broadcasts over lists', () => {
    expect(
      ce.expr(['KnuthUpArrow', ['List', 2, 3], 2, 3]).evaluate().json
    ).toEqual(['List', 16, 7625597484987]);
    expect(ce.expr(['ConwayChain', ['List', 2, 3], 2]).evaluate().json).toEqual(
      ['List', 4, 9]
    );
  });

  test('reduces a whole chain without associating pairs', () => {
    expect(ce.expr(['ConwayChain', 7]).evaluate().json).toBe(7);
    expect(ce.expr(['ConwayChain', 3, 4]).evaluate().json).toBe(81);
    expect(ce.expr(['ConwayChain', 2, 4, 2]).evaluate().json).toBe(65536);
    expect(ce.expr(['ConwayChain', 1, 3, 2, 5]).evaluate().json).toBe(1);
    expect(ce.expr(['ConwayChain', 3, 2, 1, 5]).evaluate().json).toBe(9);
    expect(ce.expr(['ConwayChain', 2, 2, 4, 8]).evaluate().json).toBe(4);
    const chain = ce.expr(['ConwayChain', 2, 3, 2, 2]);
    expect(chain.evaluate().json).toEqual(chain.json);
    expect(ce.parse(chain.latex).json).toEqual(chain.json);
    expect(ce.parse('a\\to b').operator).toBe('To');
  });

  test('parses and evaluates towers while bounding work at every level', () => {
    expect(ce.parse('2\\uparrow 3\\uparrow 2').evaluate().json).toBe(512);
    expect(ce.parse('2\\uparrow\\uparrow 4').evaluate().json).toBe(65536);
    expect(ce.parse('3\\uparrow^{3}2').evaluate().json).toBe(7625597484987);
    for (const args of [[2, 2, 1e9], [2, 1e9, 3], [3, 2, 4], [4, 3, 2]]) {
      const term = ce.expr(['KnuthUpArrow', ...args]);
      expect(term.evaluate().json).toEqual(term.json);
    }
  });
});

function ack(m: number, n: number | bigint) {
  return ce.expr(['Ackermann', m, ce.number(n)]).evaluate();
}

// The two-argument definition is a practical oracle only on a small grid.
function reference(m: number, n: number): number {
  if (m === 0) return n + 1;
  return reference(m - 1, n === 0 ? 1 : reference(m, n - 1));
}

describe('Ackermann', () => {
  test('agrees with the recursive definition including both axes', () => {
    for (let m = 0; m <= 3; m++)
      for (let n = 0; n <= 4; n++)
        expect(ack(m, n).json).toBe(reference(m, n));
  });

  test('preserves exact integers beyond machine precision', () => {
    const n = 10n ** 80n + 1n;
    expect(toBigint(ack(0, n))).toBe(n + 1n);
    expect(toBigint(ack(1, n))).toBe(n + 2n);
    expect(toBigint(ack(2, n))).toBe(2n * n + 3n);
    expect(toBigint(ack(3, 90))).toBe(2n ** 93n - 3n);
  });

  test('evaluates every materializable entry of rows four and five', () => {
    expect(ack(4, 0).json).toBe(13);
    expect(ack(4, 1).json).toBe(65533);
    expect(toBigint(ack(4, 2)) === 2n ** 65536n - 3n).toBe(true);
    expect(ack(5, 0).json).toBe(65533);
  });

  test('bounds the shift before allocating a large result', () => {
    expect(toBigint(ack(3, 3321925)) === 2n ** 3321928n - 3n).toBe(true);
    expect(ack(3, 3321926).json).toEqual([
      'Add', -3, ['Power', 2, 3321929],
    ]);
    expect(ack(3, 3321926).N().isSame(ce.parse('2^{3321929}-3').N())).toBe(true);
    expect(ack(3, 3321926).N().operator).toBe('Integer');
    expect(ack(3, 10n ** 80n).operator).toBe('Add');
  });

  test.each([
    [4, 3, 2, 6],
    [5, 1, 3, 4],
    [6, 0, 4, 3],
    [1e9, 0, 999999998, 3],
  ])('keeps A(%i, %i) exact in up-arrow notation', (m, n, rank, height) => {
    const value = ack(m, n);
    expect(value.json).toEqual(['Add', -3, ['KnuthUpArrow', 2, rank, height]]);
    expect(value.evaluate().json).toEqual(value.json);
    expect(value.N().json).toEqual(value.json);
    expect(value.latex).toContain('\\uparrow');
    expect(value.latex.length).toBeLessThan(64);
    expect(ce.parse(value.latex).json).toEqual(value.json);
  });

  test('parses repeated arrows and a superscript arrow count', () => {
    expect(ce.parse('2\\uparrow\\uparrow 6-3').json).toEqual(ack(4, 3).json);
    expect(ce.parse('2\\uparrow^{3}4-3').json).toEqual(ack(5, 1).json);
  });

  test('requires two nonnegative integers', () => {
    expect(ack(-1, 1).operator).toBe('Ackermann');
    expect(ack(1, -1).operator).toBe('Ackermann');
    expect(ack(2, 1.5).isValid).toBe(false);
    expect(ce.expr(['Ackermann', 3]).isValid).toBe(false);
    expect(ce.expr(['Ackermann', 3, 'n']).evaluate().operator).toBe(
      'Ackermann'
    );
  });

  test('accepts named LaTeX calls and broadcasts over lists', () => {
    expect(ce.parse('\\operatorname{Ackermann}(3,3)').evaluate().json).toBe(61);
    expect(
      ce.expr(['Ackermann', ['List', 1, 2, 3], 2]).evaluate().json
    ).toEqual(['List', 4, 7, 29]);
  });
});
