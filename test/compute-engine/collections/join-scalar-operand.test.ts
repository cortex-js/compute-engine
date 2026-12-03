/**
 * `Join` appends a SCALAR operand as one element, like a tuple (ruled
 * 2026-09-03, Desmos parity: `join(L, 5)` and `join(1, 2, 3)`). A scalar used
 * to be an `incompatible-type` error at boxing.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compile';

const ce = new ComputeEngine();
ce.declare('L', { type: 'list<number>' });
ce.assign('L', ce.box(['List', 1, 2, 3]));

describe('a scalar operand is one element', () => {
  test('box route', () => {
    const e = ce.box(['Join', ['List', 1, 2, 3], 10]);
    expect(e.isValid).toBe(true);
    expect(e.evaluate().toString()).toBe('[1,2,3,10]');
    // The literal operands fold into one list literal at canonicalization,
    // whose type carries the shape.
    expect(String(e.type)).toBe('vector<integer^4>');
  });

  test('parse route', () => {
    const e = ce.parse('\\operatorname{join}(L, 5)');
    expect(e.isValid).toBe(true);
    expect(e.json).toEqual(['Join', 'L', ['List', 5]]);
    expect(e.evaluate().toString()).toBe('[1,2,3,5]');
  });

  test('every operand a scalar', () => {
    expect(ce.box(['Join', 1, 2, 3]).evaluate().toString()).toBe('[1,2,3]');
    expect(ce.box(['Join', 5]).evaluate().toString()).toBe('[5]');
  });

  test('a scalar ahead of a list, and a symbol declared a number', () => {
    ce.declare('k', 'number');
    ce.assign('k', 7);
    expect(
      ce.parse('\\operatorname{join}(0, L, k)').evaluate().toString()
    ).toBe('[0,1,2,3,7]');
  });

  test('the lazy accessors read the element', () => {
    const e = ce.box(['Join', 'L', 10]);
    expect(e.count).toBe(4);
    expect(e.at(4)?.toString()).toBe('10');
    expect(e.contains(ce.number(10))).toBe(true);
    expect(e.isEmptyCollection).toBe(false);
    expect(e.isFiniteCollection).toBe(true);
  });

  test('a set-kind join deduplicates the scalar', () => {
    expect(
      ce
        .box(['Join', ['Set', 1, 2], 2])
        .evaluate()
        .toString()
    ).toBe('Set(1, 2)');
  });

  test('a union whose every arm is atomic is one element', () => {
    ce.declare('m', 'integer | tuple<number, number>');
    const e = ce.box(['Join', 'L', 'm']);
    expect(e.isValid).toBe(true);
    expect(e.json).toEqual(['Join', 'L', ['List', 'm']]);
    ce.assign('m', ce.box(['Tuple', 4, 5]));
    expect(e.evaluate().toString()).toBe('[1,2,3,(4, 5)]');
  });

  test('an unknown-typed operand keeps the collection route and inference', () => {
    const ce2 = new ComputeEngine();
    const e = ce2.box(['Join', 'xs', 3]);
    expect(e.json).toEqual(['Join', 'xs', ['List', 3]]);
    expect(String(e.op1.type)).toBe('collection<any>');
    ce2.box(['Assign', 'xs', ['List', 1, 2]]).evaluate();
    expect(e.evaluate().toString()).toBe('[1,2,3]');
  });
});

describe('a scalar spread in a literal is one element', () => {
  test('list literal, eagerly', () => {
    const e = ce.box(['List', ['Spread', ['List', 1, 2]], 3, ['Spread', 4]]);
    expect(e.json).toEqual(['List', 1, 2, 3, 4]);
    expect(String(e.type)).toBe('vector<integer^4>');
  });

  test('list literal with a lazy segment keeps the scalar in its run', () => {
    const e = ce.box(['List', ['Spread', 'L'], ['Spread', 4], 5]);
    // The list literal with a spread is canonically a `ListJoin`.
    expect(e.json).toEqual(['ListJoin', 'L', ['List', 4, 5]]);
    expect(e.evaluate().toString()).toBe('[1,2,3,4,5]');
  });

  test('set literal', () => {
    expect(
      ce.box(['Set', ['Spread', ['Set', 1, 2]], ['Spread', 2]]).toString()
    ).toBe('Set(1, 2)');
  });
});

// A mapping operator over an operand with no type (`2a`) is typed `number`,
// but its value is a list when the operand holds a list: it is not wrapped,
// and the evaluation decides (CE-2195).
describe('a mapping operator over an untyped operand', () => {
  test('a parameter: a list argument is spliced, a number is one element', () => {
    const ce2 = new ComputeEngine();
    ce2.assign(
      'k',
      ce2.box(['Function', ['Join', ['Multiply', 2, 'a'], ['List', 0]], 'a'])
    );
    expect(
      ce2
        .box(['k', ['List', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('[2,4,0]');
    expect(ce2.box(['k', 3]).evaluate().toString()).toBe('[6,0]');
  });

  test('through two mapping operators and in a later position', () => {
    const ce2 = new ComputeEngine();
    ce2.assign(
      'k',
      ce2.box([
        'Function',
        ['Join', ['List', 0], ['Add', ['Multiply', 2, 'a'], 1]],
        'a',
      ])
    );
    expect(
      ce2
        .box(['k', ['List', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('[0,3,5]');
    expect(ce2.box(['k', 3]).evaluate().toString()).toBe('[0,7]');
  });

  test('a free symbol assigned a list later', () => {
    const ce2 = new ComputeEngine();
    const e = ce2.box(['Join', ['Multiply', 2, 'z'], ['List', 0]]);
    expect(e.json).toEqual(['Join', ['Multiply', 2, 'z'], ['List', 0]]);
    ce2.assign('z', ce2.box(['List', 1, 2]));
    expect(e.evaluate().toString()).toBe('[2,4,0]');
  });

  test('a declared or assigned operand is still wrapped', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('x', 'real');
    ce2.assign('y', 5);
    expect(ce2.box(['Join', ['Multiply', 2, 'x'], ['List', 0]]).json).toEqual([
      'List',
      ['Multiply', 2, 'x'],
      0,
    ]);
    expect(ce2.box(['Join', ['Multiply', 2, 'y'], ['List', 0]]).json).toEqual([
      'List',
      ['Multiply', 2, 'y'],
      0,
    ]);
  });

  test('at a parameter declared a list', () => {
    const ce2 = new ComputeEngine();
    ce2.assign(
      'g',
      ce2.box(['Function', ['Length', 'l'], ['Typed', 'l', "'list<number>'"]])
    );
    expect(ce2.box(['g', ['Multiply', 2, 'w']]).isValid).toBe(true);
    ce2.assign('h', ce2.box(['Function', ['g', ['Multiply', 2, 'a']], 'a']));
    expect(
      ce2
        .box(['h', ['List', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('2');
    // A number is still refused there.
    expect(ce2.box(['g', 2]).isValid).toBe(false);
  });

  test('not at a parameter declared a set or a matrix', () => {
    // A mapping operator gives a list for a list: never a set, and a
    // matrix-accepting slot refuses an operand whose shape is not stated.
    const ce2 = new ComputeEngine();
    expect(ce2.box(['SetMinus', ['Multiply', 2, 'w'], 'p']).isValid).toBe(
      false
    );
    expect(
      ce2.box(['Determinant', ['Add', 'u', ['Multiply', 2, 'v']]]).isValid
    ).toBe(false);
    ce2.assign(
      'f',
      ce2.box(['Function', ['Length', 's'], ['Typed', 's', "'set<number>'"]])
    );
    expect(ce2.box(['f', ['Multiply', 2, 'y']]).isValid).toBe(false);
  });

  test('at a parameter declared a list, of a name declared a function', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('g', 'function');
    ce2.assign(
      'g',
      ce2.box(['Function', ['Length', 'l'], ['Typed', 'l', "'list<number>'"]])
    );
    const call = ce2.box(['g', ['Multiply', 2, 'w']]);
    expect(call.isValid).toBe(true);
    expect(call.type.matches('error')).toBe(false);
  });

  test('the free symbol itself, after a mapping use', () => {
    const ce2 = new ComputeEngine();
    const t = ce2.box([
      'Tuple',
      ['Multiply', 2, 'z'],
      ['Join', 'z', ['List', 0]],
    ]);
    ce2.assign('z', ce2.box(['List', 1, 2]));
    expect(t.evaluate().toString()).toBe('([2,4], [1,2,0])');
  });

  test('the elements of the join, before it is evaluated', () => {
    for (const [value, elements] of [
      [3, [6, 0]],
      [
        ['List', 1, 2],
        [2, 4, 0],
      ],
    ] as const) {
      const ce2 = new ComputeEngine();
      const e = ce2.box(['Join', ['Multiply', 2, 'z'], ['List', 0]]);
      ce2.assign('z', ce2.box(value as never));
      // `at()` first: an enumeration fills a cache that `at()` reads.
      expect(e.at(1)?.evaluate().re).toBe(elements[0]);
      expect(e.at(2)?.evaluate().re).toBe(elements[1]);
      expect(e.count).toBe(elements.length);
      expect(e.at(-1)?.evaluate().re).toBe(0);
      expect(Array.from(e.each(), (x) => x.evaluate().re)).toEqual(elements);
    }
  });
});

describe('compiled, a mapping operator over a parameter with no type', () => {
  const ce2 = new ComputeEngine();
  ce2.declare('x', 'real');
  ce2.declare('L', 'list<real>');
  ce2.assign(
    'k',
    ce2.box(['Function', ['Join', ['Multiply', 2, 'a'], ['List', 0]], 'a'])
  );
  const run = (json: unknown, args: Record<string, unknown>) => {
    const r = compile(ce2.box(json as never), { fallback: false });
    expect(r.success).toBe(true);
    return r.run!(args as never);
  };

  test('a number argument is one element', () => {
    expect(run(['k', 'x'], { x: 3 })).toEqual([6, 0]);
  });

  test('a list argument is spliced, as in the interpreter', () => {
    expect(run(['k', 'L'], { L: [1, 2] })).toEqual([2, 4, 0]);
    ce2.assign('L', ce2.box(['List', 1, 2]));
    expect(ce2.box(['k', 'L']).evaluate().toString()).toBe('[2,4,0]');
  });
});
