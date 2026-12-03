import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

//
// CE-2257: the type of a call of a function literal is derived from its body
// with the parameters typed as the arguments. That derivation is computed
// again after each declaration, so its cost is paid once for each row of a
// document. Two reads made it expensive:
//
// - the test for a partial application read the type of the whole literal,
//   also for a call with an argument for each parameter;
// - the derivation read the type of each list literal of the body, although
//   it uses only the shape of the literal.
//
// The time is measured with Tycho's instrument (the issue names it). These
// tests pin that the two changes keep the types and the values.
//

type Json = MathJsonExpression;

describe('CE-2257: the type of a call of a function literal', () => {
  test('a body with a list literal', () => {
    const ce = new ComputeEngine();
    const body: Json = [
      'If',
      ['Greater', 'n', 0],
      ['List', ['Add', 'n', 1], ['Multiply', 2, 'n']],
      0,
    ];
    ce.declare('f', { value: ce.expr(['Function', body, 'n']) });
    const call = ce.expr(['f', 3]);
    expect(call.type.toString()).toBe('integer | vector<integer^2>');
    expect(call.evaluate().json).toEqual(['List', 4, 6]);
    expect(ce.expr(['f', -1]).evaluate().json).toEqual(0);
    // The type is the same after a declaration, which makes the engine
    // derive it again.
    ce.declare('a', 'integer');
    expect(ce.expr(['f', 3]).type.toString()).toBe(
      'integer | vector<integer^2>'
    );
  });

  test('a list of lists keeps its rows', () => {
    const ce = new ComputeEngine();
    ce.declare('g', {
      value: ce.expr([
        'Function',
        ['List', ['List', 't', 1], ['List', 2, 3]],
        't',
      ]),
    });
    expect(ce.expr(['g', 5]).type.toString()).toBe('matrix<integer^(2x2)>');
    expect(ce.expr(['g', 5]).evaluate().json).toEqual([
      'List',
      ['List', 5, 1],
      ['List', 2, 3],
    ]);
  });

  test('a partial application of a literal with a default is a function', () => {
    const ce = new ComputeEngine();
    ce.declare('L', {
      value: ce.expr([
        'Function',
        ['Add', 'x', 'y', 'k'],
        ['Typed', 'x', "'real'"],
        ['Typed', 'y', "'real'"],
        ['Optional', 'k', 2],
      ]),
    });
    expect(ce.expr(['L', 1]).type.toString()).toBe('function');
    // An argument for each parameter with no default, and for each
    // parameter: not a partial application.
    expect(ce.expr(['L', 1, 2]).type.toString()).toBe('number');
    expect(ce.expr(['L', 1, 2, 3]).type.toString()).toBe('number');
    expect(ce.expr(['L', 1, 2]).evaluate().json).toEqual(5);
    expect(ce.expr(['L', 1, 2, 3]).evaluate().json).toEqual(6);
  });
});
