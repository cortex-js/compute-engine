import { ComputeEngine } from '../../../src/compute-engine';

// A canonical `subs()` keeps the rebuilt node canonical when a replacement
// makes an operand invalid, as boxing the same tree does (CE-1212). A
// conditional then gives the value of the branch that its condition
// selects: `If(n < 0, 1, ⌊√n⌋)` with `n` replaced by `-1` stayed
// unevaluated, where the same expression boxed with `-1` evaluates to `1`.

const ce = new ComputeEngine();
ce.declare('n', 'integer');
ce.declare('m', 'integer');

describe('SUBS WITH AN OPERAND MADE INVALID', () => {
  test('The rebuilt conditional is canonical and evaluates its branch', () => {
    const expr = ce.box(['If', ['Less', 'n', 0], 1, ['Floor', ['Sqrt', 'n']]]);
    const result = expr.subs({ n: ce.number(-1) });
    expect(result.isValid).toBe(false);
    expect(result.isCanonical).toBe(true);
    expect(result.evaluate().json).toBe(1);
    const boxed = ce.box(['If', ['Less', -1, 0], 1, ['Floor', ['Sqrt', -1]]]);
    expect(result.isSame(boxed)).toBe(true);
  });

  test('A branch made invalid by Mod with a zero divisor', () => {
    const expr = ce.box([
      'If',
      ['Equal', 'm', 0],
      1,
      ['Abs', ['Mod', 'n', 'm']],
    ]);
    const result = expr.subs({ n: ce.number(5), m: ce.number(0) });
    expect(result.evaluate().json).toBe(1);
  });

  test('A structural node with an operand made invalid is rebuilt raw', () => {
    const expr = ce.parse('x+1', { form: 'structural' });
    const result = expr.subs({ x: ce.box(['Divide', 1, { str: 'a' }]) });
    expect(result.isValid).toBe(false);
    expect(result.isCanonical).toBe(false);
    expect(result.isStructural).toBe(false);
  });
});
