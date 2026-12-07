/**
 * An arithmetic operation with an operand that is a set has the type
 * `error`, as its value has. The evaluation does not map an operator over a
 * set (a set has no positions), so `2·{1, 2}` is an `incompatible-type`
 * error, and it was typed `number`; `2 + {1, 2}` was typed
 * `integer | set<integer>`.
 *
 * The rule (`setOperandRefused`, `validate.ts`) applies to the library `Add`
 * and `Multiply`, and to every other library operator that maps over its
 * operands and has a number type at the parameter of the set. It applies at
 * the call site and in the derivation from operand types, which types the
 * call of a user function from its body.
 */
import { ComputeEngine } from '../../../src/compute-engine';

type Json = Parameters<ComputeEngine['box']>[0];

const ce = new ComputeEngine();
ce.declare('S', 'set<integer>');
ce.declare('U', 'set<integer> | integer');

function typeOf(json: Json): string {
  return ce.box(json).type.toString();
}

function valueOf(json: Json): string {
  return ce.box(json).evaluate().toString();
}

describe('an arithmetic operation with a set operand is typed error', () => {
  test.each<[Json]>(
    (
      [
        ['Multiply', 2, ['Set', 1, 2]],
        ['Add', 2, ['Set', 1, 2]],
        ['Subtract', 2, ['Set', 1, 2]],
        ['Divide', 2, ['Set', 1, 2]],
        ['Negate', ['Set', 1, 2]],
        ['Power', ['Set', 1, 2], 2],
        ['Sin', ['Set', 1, 2]],
        ['Sqrt', 'S'],
        ['Multiply', 2, 'S'],
        ['Add', 2, 'S'],
        ['Multiply', 2, 'Integers'],
        ['Multiply', 2, 'EmptySet'],
        ['Multiply', 2, ['Interval', 0, 1]],
        ['Add', ['List', 1, 2], ['Set', 1, 2]],
        ['Multiply', ['List', 1, 2], 'S'],
        ['Add', 1, ['Multiply', 2, 'S']],
      ] as Json[]
    ).map((json) => [json])
  )('%j', (json) => {
    expect(typeOf(json)).toBe('error');
    expect(valueOf(json)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });

  test('the call of a user function is typed from its body', () => {
    const engine = new ComputeEngine();
    engine.declare('h', '(x: collection) -> any');
    engine.assign('h', engine.box(['Function', ['Multiply', 2, 'x'], 'x']));
    engine.declare('g', '(x: T) -> T where T');
    engine.assign('g', engine.box(['Function', ['Multiply', 2, 'x'], 'x']));
    for (const f of ['h', 'g']) {
      const call = engine.box([f, ['Set', 1, 2]]);
      expect(call.type.toString()).toBe('error');
      expect(call.evaluate().toString()).toMatch(
        /^Error\(ErrorCode\("incompatible-type"/
      );
    }
  });
});

describe('positive controls', () => {
  test.each<[Json, string]>([
    // `Abs` of a set is its number of elements.
    [['Abs', 'S'], 'integer | signed_infinity'],
    // A type that may be a set or a number is not refused.
    [['Multiply', 2, 'U'], 'number'],
    // A parameter that is not a number type takes a set.
    [['String', 'S'], 'string'],
    [['Element', 2, 'S'], 'boolean'],
    [['Union', 'S', ['Set', 3]], 'set<integer>'],
    // A list and a lazy indexed collection still map.
    [['Multiply', 2, ['Range', 1, 3]], 'list<integer>'],
    [['Add', ['List', 1, 2], 1], 'vector<integer^2>'],
  ])('%j is typed %s', (json, expected) => {
    expect(typeOf(json)).toBe(expected);
  });

  test('an operand typed never makes the application never', () => {
    const engine = new ComputeEngine();
    engine.declare('S', 'set<integer>');
    engine.declare('m', 'integer<2<..<3>');
    expect(engine.box(['Power', 'S', 'm']).type.toString()).toBe('never');
  });

  test('a host operator whose parameter is broadcastable<number> takes the set', () => {
    // The evaluation does not refuse the set at such a parameter, and the
    // handler answers 42.
    const engine = new ComputeEngine();
    engine.declare('h2', {
      signature: '(x: broadcastable<number>) -> number',
      evaluate: () => engine.number(42),
    });
    const call = engine.box(['h2', ['Set', 1, 2]]);
    expect(call.type.toString()).toBe('number');
    expect(call.evaluate().toString()).toBe('42');
  });

  test('a copy of Add with its own evaluate handler is typed by its handler', () => {
    const engine = new ComputeEngine();
    const add = engine.lookupDefinition('Add');
    if (add === undefined || !('operator' in add)) throw new Error('no Add');
    engine.pushScope();
    engine.declare('Add', {
      ...add.operator,
      evaluate: () => engine.number(42),
      type: () => engine.type('integer'),
    });
    const sum = engine.box(['Add', 2, ['Set', 1, 2]]);
    expect(sum.type.toString()).toBe('integer');
    expect(sum.evaluate().toString()).toBe('42');
  });

  test('a copy of Multiply that keeps the library handler refuses the set', () => {
    const engine = new ComputeEngine();
    const mul = engine.lookupDefinition('Multiply');
    if (mul === undefined || !('operator' in mul)) throw new Error('no Mul');
    engine.pushScope();
    engine.declare('Multiply', { ...mul.operator, description: 'a copy' });
    expect(engine.box(['Multiply', 2, ['Set', 1, 2]]).type.toString()).toBe(
      'error'
    );
  });
});

describe('a set-typed symbol with no value', () => {
  test('Floor(S) is typed error and stays unevaluated', () => {
    // The type reads the declared type of `S`: every set that `S` can get
    // makes the value an error. The evaluation reads the value, and `S` has
    // none, so `Floor(S)` stays as it is.
    expect(typeOf(['Floor', 'S'])).toBe('error');
    expect(valueOf(['Floor', 'S'])).toBe('floor(S)');
  });
});
