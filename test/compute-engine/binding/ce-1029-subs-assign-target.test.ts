import { ComputeEngine } from '../../../src/compute-engine';

// `subs()` keeps the target of an `Assign` unless the replacement is a name
// (CE-1029). A value in place of the target is not a valid target:
// `If(z > 0, Assign(z, 5), 0)` with `z` replaced by `7` gave
// `Assign(Error(incompatible-type, …), 5)`.

const ce = new ComputeEngine();
ce.declare('z', 'real');
ce.declare('a', 'real');
ce.declare('b', 'real');

describe('SUBS KEEPS THE TARGET OF AN ASSIGN', () => {
  test('A number replacement keeps the target and replaces the reads', () => {
    const expr = ce.expr(['If', ['Greater', 'z', 0], ['Assign', 'z', 5], 0]);
    const result = expr.subs({ z: 7 });
    expect(result.isValid).toBe(true);
    expect(result.json).toEqual(['If', ['Less', 0, 7], ['Assign', 'z', 5], 0]);
  });

  test('A name replacement renames the target', () => {
    const expr = ce.expr(['If', ['Greater', 'z', 0], ['Assign', 'z', 5], 0]);
    expect(expr.subs({ z: 'w' }).json).toEqual([
      'If',
      ['Less', 0, 'w'],
      ['Assign', 'w', 5],
      0,
    ]);
  });

  test('The name of a constant keeps the target', () => {
    const expr = ce.expr(['If', ['Greater', 'z', 0], ['Assign', 'z', 5], 0]);
    expect(expr.subs({ z: 'Pi' }).json).toEqual([
      'If',
      ['Less', 0, 'Pi'],
      ['Assign', 'z', 5],
      0,
    ]);
  });

  test('The value of the assignment is replaced', () => {
    expect(ce.expr(['Assign', 'z', 'z']).subs({ z: 9 }).json).toEqual([
      'Assign',
      'z',
      9,
    ]);
  });

  test('The list of an element in a destructuring target (CE-3140)', () => {
    const expr = ce.box(
      ['Assign', ['Tuple', ['At', 'l', 'j'], 'r'], ['Tuple', 'j', 1]],
      { form: 'raw' }
    );
    expect(expr.subs({ j: 2, l: ce.box(['List', 7, 8]) }).json).toEqual([
      'Assign',
      ['Tuple', ['At', 'l', 2], 'r'],
      ['Tuple', 2, 1],
    ]);
  });

  test('Each name of a destructuring target', () => {
    const expr = ce.expr([
      'Assign',
      ['Tuple', 'a', ['Tuple', 'b', '_']],
      ['Tuple', 1, ['Tuple', 2, 3]],
    ]);
    expect(expr.subs({ a: 3, b: 'c' }).json).toEqual([
      'Assign',
      ['Tuple', 'a', ['Tuple', 'c', '_']],
      ['Tuple', 1, ['Tuple', 2, 3]],
    ]);
  });

  test('A wildcard target is replaced', () => {
    const expr = ce.expr(['Assign', '_x', 5], { form: 'raw' });
    expect(expr.subs({ _x: 7 }, { canonical: false }).json).toEqual([
      'Assign',
      7,
      5,
    ]);
  });

  test('A rule fills a wildcard target', () => {
    const result = ce.expr(['Assign', 'z', 5]).replace({
      match: ['Assign', '_x', '_v'],
      replace: ['Assign', '_x', ['Add', '_v', 1]],
    });
    expect(result?.json).toEqual(['Assign', 'z', 6]);
  });

  test('A block that writes an outer variable still gets a first statement', () => {
    const expr = ce.expr(['Block', ['Assign', 'z', ['Add', 'z', 1]], 'z']);
    const result = expr.subs({ z: 2 });
    expect(result.json).toEqual([
      'Block',
      ['Assign', 'z', 2],
      ['Assign', 'z', ['Add', 'z', 1]],
      'z',
    ]);
    expect(result.evaluate().json).toEqual(3);
  });
});
