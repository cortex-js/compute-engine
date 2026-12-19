import { ComputeEngine } from '../../../src/compute-engine';

/**
 * A call of a function literal whose parameter has a record type stays
 * unevaluated when its argument is a symbol with no value, declared with a
 * record type whose fields typed `unknown` can fit the parameter. A later
 * evaluation checks the value (`docs/ERROR-MODEL.md`, "A symbolic argument
 * whose type does not decide"). A field declared `unknown` stands for a real
 * number, as a tuple component declared `unknown` does (CE-2119).
 */

const at = (p: string) => ['Function', 7, ['Typed', 'x', `'${p}'`]];

function apply(ce: ComputeEngine, p: string, s: string) {
  return ce.box(['Apply', at(p), s] as never);
}

describe('CE-2270: A SYMBOL WITH NO VALUE AT A RECORD PARAMETER', () => {
  test('a field declared unknown: the call stays, and a later value decides', () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'record{x: unknown}');
    const call = apply(ce, 'record{x: integer}', 'r');
    expect(call.isValid).toBe(true);
    const early = call.evaluate();
    expect(early.operator).toBe('Apply');
    ce.assign('r', ce.box(['Dictionary', ['Tuple', "'x'", 2]] as never));
    expect(early.evaluate().json).toBe(7);
    ce.assign('r', ce.box(['Dictionary', ['Tuple', "'x'", "'a'"]] as never));
    expect(early.evaluate().toString()).toMatch(/incompatible-type/);
  });

  test('a field declared unknown stands for a real number', () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'record{x: unknown}');
    expect(apply(ce, 'record{x: real}', 'r').evaluate().json).toBe(7);
    ce.declareType('V', 'unknown', { alias: true });
    ce.declare('rv', 'record{x: V}');
    expect(apply(ce, 'record{x: real}', 'rv').evaluate().json).toBe(7);
  });

  // A field of a wider type defers too, as a tuple component of a wider type
  // does (CE-3299): the call checks the fields of the value when it runs, so
  // the value `{x: 1.5}` is refused then.
  test('a field of a wider type defers, and a dictionary value of it is refused', () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'record{x: real}');
    ce.declare('s', 'record{x: unknown, y: real}');
    const evaluated = (p: string, s: string) => apply(ce, p, s).evaluate();
    const r = evaluated('record{x: integer}', 'r');
    expect(r.operator).toBe('Apply');
    expect(evaluated('record{x: integer, y: integer}', 's').operator).toBe(
      'Apply'
    );
    ce.assign('r', ce.box(['Dictionary', ['Tuple', "'x'", 1.5]] as never));
    expect(r.evaluate().toString()).toMatch(/incompatible-type/);
    ce.assign('r', ce.box(['Dictionary', ['Tuple', "'x'", 2]] as never));
    expect(r.evaluate().json).toBe(7);
    // An operand whose type has an arm that is not a record is refused.
    ce.declare('v', 'real | record{x: real}');
    expect(apply(ce, 'record{x: real}', 'v').evaluate().toString()).toMatch(
      /incompatible-type/
    );
    ce.declare('u', 'record{x: unknown}');
    const early = apply(ce, 'record{x: integer}', 'u').evaluate();
    ce.assign('u', ce.box(['Dictionary', ['Tuple', "'x'", 1.5]] as never));
    expect(early.evaluate().toString()).toMatch(/incompatible-type/);
  });

  test('a call through a name declared with a signature holds too', () => {
    const ce = new ComputeEngine();
    ce.declare('g', '(record{x: integer}) -> integer');
    ce.assign('g', ce.box(['Function', 7, 'p'] as never));
    ce.declare('r', 'record{x: unknown}');
    const early = ce.box(['g', 'r'] as never).evaluate();
    expect(early.json).toEqual(['g', 'r']);
    ce.assign('r', ce.box(['Dictionary', ['Tuple', "'x'", 2]] as never));
    expect(early.evaluate().json).toBe(7);
    ce.assign('r', ce.box(['Dictionary', ['Tuple', "'x'", "'a'"]] as never));
    expect(early.evaluate().toString()).toMatch(/incompatible-type/);
  });

  test('a dictionary literal with a field of no value is admitted, as a tuple literal is', () => {
    const ce = new ComputeEngine();
    const call = ce.box([
      'Apply',
      at('record{x: integer}'),
      ['Dictionary', ['Tuple', "'x'", 'y']],
    ] as never);
    expect(call.isValid).toBe(true);
  });

  test('an operand that no value can fit is still refused', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'record{x: string}');
    ce.declare('b', 'record{y: unknown}');
    ce.declare('c', 'record{x: unknown, y: unknown}');
    ce.declare('d', 'record{x: unknown, y: string}');
    const refused = (p: string, s: string) =>
      expect(apply(ce, p, s).evaluate().toString()).toMatch(
        /incompatible-type/
      );
    refused('record{x: integer}', 'a');
    refused('record{x: integer}', 'b');
    refused('record{x: integer}', 'c');
    refused('record{x: integer, y: integer}', 'd');
  });

  test('a required parameter field is not filled by an optional field', () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'record{x: unknown, y: integer?}');
    expect(
      apply(ce, 'record{x: integer, y: integer}', 'r').evaluate().toString()
    ).toMatch(/incompatible-type/);
    expect(
      apply(ce, 'record{x: integer, y: integer?}', 'r').evaluate().operator
    ).toBe('Apply');
  });
});
