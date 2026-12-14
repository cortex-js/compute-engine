import { ComputeEngine } from '../../../src/compute-engine';

/**
 * A call of a function literal whose parameter has a collection type
 * (`list<real>`, `tuple<real, real>`) stays unevaluated when its argument is
 * a symbol with no value whose type does not fit the parameter. A later
 * evaluation checks the value (`docs/ERROR-MODEL.md`, "A symbolic argument
 * whose type does not decide").
 */

const F = ['Function', 'x', ['Typed', 'x', "'list<real>'"]];

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declareType('U', 'real | list<real>', { alias: true });
  return ce;
}

describe('CE-2119: A SYMBOL WITH NO VALUE AT A COLLECTION PARAMETER', () => {
  test('a symbol with no declared type: the call stays, and a later scalar is refused', () => {
    const ce = engine();
    const early = ce.box(['Apply', F, 's'] as never).evaluate();
    expect(early.operator).toBe('Apply');
    ce.assign('s', 3);
    expect(early.evaluate().toString()).toMatch(/incompatible-type/);
    expect(() => ce.assign('s', ce.box(['List', 1, 2] as never))).toThrow(
      /not compatible/
    );
  });

  test('a symbol typed real | list<real>: the call stays, and a later scalar is refused', () => {
    const ce = engine();
    ce.declare('s', 'real | list<real>');
    const early = ce.box(['Apply', F, 's'] as never).evaluate();
    expect(early.operator).toBe('Apply');
    ce.assign('s', 2.5);
    expect(early.evaluate().toString()).toMatch(/incompatible-type/);
    ce.assign('s', ce.box(['List', 1, 2] as never));
    expect(early.evaluate().json).toEqual(['List', 1, 2]);
  });

  test('a symbol typed with the alias U = real | list<real> is admitted, and its value decides', () => {
    const ce = engine();
    ce.declare('s', 'U');
    const call = ce.box(['Apply', F, 's'] as never);
    expect(call.isValid).toBe(true);
    const early = call.evaluate();
    expect(early.operator).toBe('Apply');
    ce.assign('s', ce.box(['List', 1, 2] as never));
    expect(call.evaluate().json).toEqual(['List', 1, 2]);
    expect(early.evaluate().json).toEqual(['List', 1, 2]);
    ce.assign('s', 2.5);
    expect(call.evaluate().toString()).toMatch(/incompatible-type/);
  });

  test('a symbol typed list<real> fits: the body is applied', () => {
    const ce = engine();
    ce.declare('s', 'list<real>');
    expect(ce.box(['Apply', F, 's'] as never).evaluate().json).toBe('s');
  });

  test('a tuple parameter holds a symbol with no declared type', () => {
    const ce = engine();
    const G = ['Function', 'x', ['Typed', 'x', "'tuple<real, real>'"]];
    const early = ce.box(['Apply', G, 's'] as never).evaluate();
    expect(early.operator).toBe('Apply');
    ce.assign('s', 3);
    expect(early.evaluate().toString()).toMatch(/incompatible-type/);
  });

  test('a component or an element declared unknown stands for a real number', () => {
    const ce = engine();
    ce.declareType('Q', 'tuple<unknown, unknown>', { alias: true });
    ce.declare('q', 'Q');
    ce.declare('q3', 'tuple<unknown, unknown>');
    ce.declare('L', 'list<unknown>');
    const at = (p: string) => ['Function', 7, ['Typed', 'x', `'${p}'`]];
    const apply = (p: string, s: string) =>
      ce.box(['Apply', at(p), s] as never).evaluate();
    expect(apply('tuple<real, real>', 'q').json).toBe(7);
    expect(apply('list<real>', 'L').json).toBe(7);
    ce.declareType('V', 'unknown', { alias: true });
    ce.declare('LV', 'list<V>');
    expect(apply('list<real>', 'LV').json).toBe(7);
    expect(apply('tuple<integer, integer>', 'q3').operator).toBe('Apply');
  });

  test('an index into an alias that names itself in a nested union reads every arm', () => {
    const ce = engine();
    ce.declareType(
      'A',
      'tuple<real, real> | (A | list<string>) | list<boolean>',
      { alias: true }
    );
    ce.declare('a', 'A');
    expect(ce.box(['At', 'a', 1] as never).type.toString()).toBe(
      'boolean | real | string'
    );
  });

  test('a call through a name holds too', () => {
    const ce = engine();
    ce.assign('f', ce.box(F as never));
    const early = ce.box(['f', 's'] as never).evaluate();
    expect(early.json).toEqual(['f', 's']);
    ce.assign('s', 3);
    expect(early.evaluate().toString()).toMatch(/incompatible-type/);
  });

  test('a list literal keeps its value', () => {
    const ce = engine();
    expect(
      ce.box(['Apply', F, ['Range', 1, 3]] as never).evaluate().operator
    ).not.toBe('Apply');
  });
});
