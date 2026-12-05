/**
 * The type of a call of a function with a parameter declared
 * `broadcastable<T>` over an argument whose type has an arm that the call
 * maps and an arm that it does not map (CE-2319): a signature that is not
 * generic, a parameter whose element type cannot hold a list (a set or a
 * string arm is refused), and an `indexed_collection<E>` argument, whose
 * tuple values bind whole. The type of the call must hold the value of each
 * arm.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import type { BoxedType } from '../../../src/common/type/boxed-type';
import { expectTypeBetween } from '../../utils';

type Json = unknown;

const PAIR: Json = ['Tuple', 'x', 'x'];
const DOUBLE: Json = ['Multiply', 2, 'x'];

function call(
  sig: string,
  body: Json,
  type: string,
  value: Json
): { type: BoxedType; holds: boolean; valid: boolean } {
  const ce = new ComputeEngine();
  ce.declare('f', sig);
  ce.assign('f', ce.box(['Function', body, 'x'] as never));
  ce.declare('u', type);
  ce.assign('u', ce.box(value as never));
  const expr = ce.box(['f', 'u']);
  const v = expr.evaluate();
  return {
    type: expr.type,
    holds: v.type.matches(expr.type),
    valid: v.isValid,
  };
}

const CASES: [string, Json, string, Json][] = [
  // A signature that is not generic, at a parameter that can hold a list.
  [
    '(x: broadcastable<any>) -> any',
    PAIR,
    'list<integer> | set<integer>',
    ['Set', 1, 2],
  ],
  [
    '(x: broadcastable<any>) -> any',
    PAIR,
    'list<integer> | set<integer>',
    ['List', 1, 2],
  ],
  [
    '(x: broadcastable<value>) -> tuple<value, value>',
    PAIR,
    'list<integer> | set<integer>',
    ['Set', 1, 2],
  ],
  [
    '(x: broadcastable<value>) -> tuple<value, value>',
    PAIR,
    'list<integer> | set<integer>',
    ['List', 1, 2],
  ],
  // A bound that cannot hold a list: a set arm is refused.
  [
    '(x: broadcastable<T>) -> tuple<T, T> where T: number',
    PAIR,
    'integer | list<integer> | set<integer>',
    5,
  ],
  [
    '(x: broadcastable<T>) -> tuple<T, T> where T: number',
    PAIR,
    'integer | list<integer> | set<integer>',
    ['List', 1, 2],
  ],
  [
    '(x: broadcastable<T>) -> tuple<T, T> where T: number',
    PAIR,
    'list<list<integer>> | set<integer>',
    ['List', ['List', 1, 2], ['List', 3, 4]],
  ],
  [
    '(x: broadcastable<number>) -> number',
    DOUBLE,
    'integer | list<integer> | set<integer>',
    5,
  ],
  [
    '(x: broadcastable<number>) -> number',
    DOUBLE,
    'integer | list<integer> | string',
    5,
  ],
  // An indexed collection can hold a tuple, which binds whole.
  [
    '(x: broadcastable<T>) -> tuple<T, T> where T',
    PAIR,
    'indexed_collection<integer>',
    ['Tuple', 1, 2],
  ],
  [
    '(x: broadcastable<T>) -> tuple<T, T> where T',
    PAIR,
    'indexed_collection<integer>',
    ['List', 1, 2],
  ],
  [
    '(x: broadcastable<T>) -> tuple<T, T> where T',
    PAIR,
    'indexed_collection<integer> | set<integer>',
    ['Tuple', 1, 2],
  ],
  [
    '(x: broadcastable<any>) -> any',
    PAIR,
    'indexed_collection<integer>',
    ['Tuple', 1, 2],
  ],
];

describe('the type of the call holds its value', () => {
  test.each(CASES)('%s, body %j, u: %s := %j', (sig, body, type, value) => {
    const r = call(sig, body, type, value);
    expect(r.valid).toBe(true);
    expect(r.holds).toBe(true);
  });
});

// Each type is at least as precise as the type of the fix (`atMost`), and
// it is not the type before the fix, which typed the call as the list map
// only and did not hold the value of another arm (`above`).
describe('the types of the witness', () => {
  test('a signature that is not generic', () => {
    expectTypeBetween(
      call(
        '(x: broadcastable<value>) -> tuple<value, value>',
        PAIR,
        'list<integer> | set<integer>',
        ['Set', 1, 2]
      ).type,
      {
        atMost: 'list<tuple<value, value>> | tuple<value, value>',
        above: 'list<tuple<value, value>>',
      }
    );
    expectTypeBetween(
      call(
        '(x: broadcastable<any>) -> any',
        PAIR,
        'list<integer> | set<integer>',
        ['Set', 1, 2]
      ).type,
      { atMost: 'any', above: 'list<any>' }
    );
  });

  test('a bound that cannot hold a list keeps the scalar arm', () => {
    expectTypeBetween(
      call(
        '(x: broadcastable<T>) -> tuple<T, T> where T: number',
        PAIR,
        'integer | list<integer> | set<integer>',
        5
      ).type,
      {
        atMost: 'list<tuple<integer, integer>> | tuple<integer, integer>',
        above: 'list<tuple<integer, integer>>',
      }
    );
    expectTypeBetween(
      call(
        '(x: broadcastable<number>) -> number',
        DOUBLE,
        'integer | list<integer> | set<integer>',
        5
      ).type,
      { atMost: 'list<number> | number', above: 'list<number>' }
    );
  });

  test('a bound that cannot hold a list keeps the rank of the list arm', () =>
    expectTypeBetween(
      call(
        '(x: broadcastable<T>) -> tuple<T, T> where T: number',
        PAIR,
        'list<list<integer>> | set<integer>',
        ['List', ['List', 1, 2], ['List', 3, 4]]
      ).type,
      {
        atMost: 'list<list<tuple<integer, integer>>>',
        above: 'list<tuple<integer, integer>>',
      }
    ));

  test('an indexed collection binds a tuple whole', () =>
    expectTypeBetween(
      call(
        '(x: broadcastable<T>) -> tuple<T, T> where T',
        PAIR,
        'indexed_collection<integer>',
        ['Tuple', 1, 2]
      ).type,
      {
        atMost: 'list<tuple<integer, integer>> | tuple<tuple, tuple>',
        above: 'list<tuple<integer, integer>>',
      }
    ));

  test('an indexed collection that admits a string binds it whole', () => {
    // The value of the call over a string held by such a name is an error
    // today (CE-2459), so only the type is checked: it must hold the pair
    // of strings.
    const ce = new ComputeEngine();
    ce.declare('f', '(x: broadcastable<T>) -> tuple<T, T> where T');
    ce.declare('u', 'indexed_collection<character>');
    const t = ce.box(['f', 'u']).type;
    expectTypeBetween(t, {
      atMost:
        'list<tuple<character, character>> | tuple<string | tuple, string | tuple>',
      above: 'list<tuple<character, character>> | tuple<tuple, tuple>',
    });
    expect(ce.type('tuple<string, string>').matches(t)).toBe(true);
  });
});
