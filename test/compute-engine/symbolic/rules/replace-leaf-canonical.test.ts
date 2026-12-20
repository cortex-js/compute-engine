import { ComputeEngine } from '../../../../src/compute-engine';

// A rule applied to a canonical symbol or number literal gives a canonical
// replacement, as the same rule applied to a canonical call does (CE-3627).
const ce = new ComputeEngine();

describe('A rule applied to a canonical symbol or number', () => {
  test('a symbol at the root', () => {
    const r = ce
      .parse('x')
      .replace({ match: 'x', replace: ['Pair', 1, ['Add', 1, 1]] })!;
    expect(r.json).toEqual(['Tuple', 1, 2]);
    expect(r.isCanonical).toBe(true);
  });

  test('a negative number at the root', () => {
    const r = ce
      .parse('-3')
      .replace({ match: ['Negate', '_a'], replace: ['Add', '_a', 1] })!;
    expect(r.json).toEqual(4);
    expect(r.isCanonical).toBe(true);
  });

  test('a rational at the root', () => {
    const r = ce.expr(['Rational', 3, 2]).replace({
      match: ['Divide', '_a', '_b'],
      replace: ['Pair', '_a', '_b'],
    })!;
    expect(r.json).toEqual(['Tuple', 3, 2]);
    expect(r.isCanonical).toBe(true);
  });

  test('a symbol in a canonical call, with a recursive replace', () => {
    const r = ce
      .parse('f(x)')
      .replace({ match: 'x', replace: ['Add', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(['f', 2]);
    expect(r.isCanonical).toBe(true);
  });

  test('a symbol in a structural call keeps the structural form', () => {
    const r = ce
      .box(['Add', 'x', 1], { form: 'structural' })
      .replace({ match: 'x', replace: ['Add', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(['Add', ['Add', 1, 1], 1]);
    expect(r.isCanonical).toBe(false);
  });

  test('a number in a raw call keeps the structural form', () => {
    const r = ce
      .parse('1+2', { form: 'raw' })
      .replace({ match: 1, replace: ['Multiply', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(['Add', ['Multiply', 1, 1], 2]);
    expect(r.isCanonical).toBe(false);
  });

  test('a symbol in a canonical sum, whose operator is lazy', () => {
    const r = ce
      .parse('x+1')
      .replace({ match: 'x', replace: ['Add', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(3);
    expect(r.isCanonical).toBe(true);
  });

  test('a lazy operator without a canonical handler keeps the replacement as written', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('g', {
      lazy: true,
      signature: '(any) -> any',
      evaluate: (ops) => ops[0],
    });
    const r = ce2
      .box(['g', 'x'])
      .replace({ match: 'x', replace: ['Add', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(['g', ['Add', 1, 1]]);
  });

  test('a symbol held by Hold keeps the replacement as written', () => {
    const r = ce
      .box(['Hold', 'x'])
      .replace({ match: 'x', replace: ['Add', 1, 1] }, { recursive: true })!;
    expect(r.json).toEqual(['Hold', ['Add', 1, 1]]);
  });

  test('a radical, whose rules apply to its structural form', () => {
    const r = ce
      .parse('\\sqrt{2}')
      .replace({ match: ['Sqrt', '_a'], replace: ['Add', '_a', 1] })!;
    expect(r.json).toEqual(3);
    expect(r.isCanonical).toBe(true);
  });

  test('a complex number, whose rules apply to its structural form', () => {
    const r = ce.parse('2+3i').replace({
      match: ['Complex', '_a', '_b'],
      replace: ['Pair', '_a', ['Add', '_b', 1]],
    })!;
    expect(r.json).toEqual(['Tuple', 2, 4]);
    expect(r.isCanonical).toBe(true);
  });
});
