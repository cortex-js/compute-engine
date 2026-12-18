import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();
ce.declare('c', 'real');

const erf = (x: any) => ['Erf', x];
const erfc = (x: any) => ['Erfc', x];
const neg = (x: any) => ['Negate', x];
const simplified = (e: any) => ce.box(e).simplify().toString();

describe('Erfc in a sum', () => {
  test.each([
    ['Erfc(x) + Erfc(-x)', ['Add', erfc('x'), erfc(neg('x'))], '2'],
    ['Erfc(x) - Erfc(-x)', ['Subtract', erfc('x'), erfc(neg('x'))], '-2Erf(x)'],
    ['Erfc(x) + Erf(x)', ['Add', erfc('x'), erf('x')], '1'],
    ['Erfc(-x) - Erf(x)', ['Subtract', erfc(neg('x')), erf('x')], '1'],
    ['Erfc(x) - 1', ['Subtract', erfc('x'), 1], '-Erf(x)'],
    ['1 - Erfc(x)', ['Subtract', 1, erfc('x')], 'Erf(x)'],
    [
      'c·Erfc(x) + c·Erfc(-x)',
      ['Add', ['Multiply', 'c', erfc('x')], ['Multiply', 'c', erfc(neg('x'))]],
      '2c',
    ],
    [
      'c·Erfc(x) - c',
      ['Subtract', ['Multiply', 'c', erfc('x')], 'c'],
      '-(c * Erf(x))',
    ],
    [
      'with a third term',
      ['Add', erfc('x'), erfc(neg('x')), erfc('y')],
      'Erfc(y) + 2',
    ],
  ])('%s', (_, expr, expected) => {
    expect(simplified(expr)).toBe(expected);
  });

  test('terms that do not combine keep Erfc, which has the digits of a tail', () => {
    for (const e of [
      ['Add', 1, erfc('x')],
      ['Add', erfc('x'), erfc('y')],
      ['Subtract', erfc('x'), erf('x')],
      ['Subtract', erfc('x'), 2],
      ['Add', ['Multiply', 2, erfc('x')], erfc(neg('x'))],
    ])
      expect(
        ce
          .box(e as any)
          .simplify()
          .isSame(ce.box(e as any))
      ).toBe(true);
  });

  test('two draws are two values', () => {
    const e = ce.box(['Add', erfc(['Random']), erfc(neg(['Random']))] as any);
    expect(e.simplify().has('Random')).toBe(true);
  });

  test('a user function named Erfc is not the error function', () => {
    const own = new ComputeEngine();
    own.pushScope();
    own.declare('Erfc', { signature: '(real) -> real' });
    const e = own.box(['Add', erfc('x'), erfc(neg('x'))] as any);
    expect(e.simplify().has('Erfc')).toBe(true);
  });
});
