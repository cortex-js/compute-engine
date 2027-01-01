import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import {
  provablyAdmits,
} from '../../../../src/common/type/subtype';
import { reduceType } from '../../../../src/common/type/reduce';
import { parseType } from '../../../../src/common/type/parse';
import { typeToString } from '../../../../src/common/type/serialize';
import type { MathJsonExpression } from '../../../../src/math-json';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

// `unknown` is an inference marker: a type still to be inferred, not a
// content contract (`docs/plans/2026-10-21-unknown-inference-marker.md`,
// user decisions D1 to D4, 2026-10-21).
//
// D1  every type is a subtype of `unknown`; `unknown` proves no contract.
// D2  an explicit `<unknown>` element requests inference, like the bare name.
// D3  bare `tuple` and `record` refine their slots from an assignment.
// D4  a join keeps the unresolved arm.
// R7  a transparent alias carries the instruction of its definition.

const s = (t: unknown): string => typeToString(t as any);

describe('D4: a value-derived join keeps the unresolved arm', () => {
  test('the type of a collection result holds its value (the ROADMAP defects)', () => {
    ce.declare('fs', 'list<unknown>');
    // The element of `fs` is unresolved: the join is unresolved too, and a
    // value such as `[Error(…), 2]` is in `list<unknown>` (it was typed
    // `list<integer>`).
    const join = ce.box(['ListJoin', 'fs', ['List', 2]]);
    expect(join.type.toString()).toBe('list<unknown>');
    const keep: MathJsonExpression = ['Function', ['Greater', '_', 0], '_'];
    // A declared type cannot name `missing` (`docs/ERROR-MODEL.md`,
    // "`Missing` is a result only"): `tu` takes the type inferred from the
    // value it is assigned, a `tuple<integer, missing>`. A tuple is not a
    // collection (`docs/plans/2026-11-29-tuple-as-value.md`, item 7), so
    // `Filter` and `Sort` refuse it, and `tl` holds the same elements in a
    // list.
    ce.assign('tu', ce.box(['Tuple', 1, 'Missing']));
    expect(ce.box('tu').type.toString()).toBe('tuple<integer, missing>');
    expect(ce.box(['Filter', 'tu', keep]).evaluate().toString()).toMatch(
      /incompatible-type/
    );
    expect(ce.box(['Sort', 'tu']).evaluate().toString()).toMatch(
      /incompatible-type/
    );
    ce.assign('tl', ce.box(['List', 1, 'Missing']));
    const filtered = ce.box(['Filter', 'tl', keep]);
    expect(filtered.type.toString()).toBe('list<integer | missing>');
    expect(filtered.evaluate().toString()).toBe('[1]');
    const sorted = ce.box(['Sort', 'tl']);
    expect(sorted.type.toString()).toBe('list<integer | missing>');
    const value = sorted.evaluate();
    expect(value.toString()).toBe('[1,"Missing"]');
    expect(value.type.matches(sorted.type)).toBe(true);
  });

  test('a comparator whose parameters are not inferred yet is no evidence for the element variable', () => {
    // The lambda `(a, b) ↦ b - a` is typed `(unknown, unknown) -> number`;
    // under D1 it fits the ground `(any, any) -> number | boolean` arm of
    // the comparator slot of `Sort`, which must not solve the element
    // variable to `never` (Rule U of the solver).
    const ce = new ComputeEngine();
    const cmp: MathJsonExpression = [
      'Function',
      ['Subtract', 'b', 'a'],
      'a',
      'b',
    ];
    const e = ce.box(['Sort', 'zs', cmp]);
    expect(e.type.toString()).toBe('list<any> | string');
    expect(e.op1.type.toString()).toBe('indexed_collection<any>');
    const ce2 = new ComputeEngine();
    const r = executeEpsil(
      ce2,
      'function h(xs) { sort(xs, (a, b) => b - a) }\nh([1, 2, 3])'
    );
    expect(r.value?.toString()).toBe('[3,2,1]');
    expect(ce2.symbol('h').type.toString()).toBe(
      '(xs: indexed_collection<any>) -> list<any> | string'
    );
  });

  test('an unresolved callback result is not evidence of an omission', () => {
    const IDENTITY: MathJsonExpression = ['Function', 'x', 'x'];
    expect(
      ce.box(['Map', IDENTITY, ['List', 1, 'Missing']]).type.toString()
    ).toBe('list<integer | missing^2>');
    expect(ce.box(['Tuple', 1, 'Missing']).type.toString()).toBe(
      'tuple<integer, missing>'
    );
  });
});

describe('D2, D3, R7: a declaration with contents left to inference refines from each assignment', () => {
  const declareAssign = (
    type: string,
    value: MathJsonExpression,
    name = 'v'
  ): string => {
    const ce = new ComputeEngine();
    ce.declare(name, type);
    ce.assign(name, ce.box(value));
    return ce.box(name).type.toString();
  };

  test('an explicit <unknown> element refines like the bare name', () => {
    expect(declareAssign('list<unknown>', ['List', 1, 2])).toBe(
      'list<integer>'
    );
    expect(declareAssign('list<unknown>', ['List', 1, 'Missing'])).toBe(
      'list<integer | missing>'
    );
    expect(declareAssign('set<unknown>', ['Set', 1, 2])).toBe('set<integer>');
    expect(
      declareAssign('dictionary<unknown>', [
        'Dictionary',
        ['Tuple', { str: 'a' }, 1],
      ])
    ).toBe('dictionary<integer>');
    expect(declareAssign('collection<unknown>', ['List', 1, 2])).toBe(
      'collection<integer>'
    );
    expect(declareAssign('indexed_collection<unknown>', ['List', 1, 2])).toBe(
      'indexed_collection<integer>'
    );
  });

  test('a content contract never moves', () => {
    expect(declareAssign('list<any>', ['List', 1, 2])).toBe('list<any>');
    expect(declareAssign('list<expression>', ['List', 1, 2])).toBe(
      'list<expression>'
    );
    expect(declareAssign('list<integer>', ['List', 1, 2])).toBe(
      'list<integer>'
    );
    expect(declareAssign('list<unknown^2>', ['List', 1, 2])).toBe(
      'list<unknown^2>'
    );
    const ce = new ComputeEngine();
    ce.declare('e', 'list<expression>');
    // A failed element passes a declared type (`docs/ERROR-MODEL.md`, §3).
    ce.assign('e', ce.box(['List', ['Error', { str: 'x' }], 2]));
    expect(ce.expr('e').type.toString()).toBe('list<expression>');
    expect(ce.expr('e').evaluate().toString()).toBe('[Error("x"),2]');
    // A successful element of another type does not.
    ce.declare('n', 'list<integer>');
    expect(() =>
      ce.assign('n', ce.box(['List', ['Error', { str: 'x' }], { str: 'a' }]))
    ).toThrow();
  });

  test('bare tuple and record refine their slots and fields', () => {
    expect(declareAssign('tuple', ['Tuple', 1, 'Missing'])).toBe(
      'tuple<integer, missing>'
    );
    expect(declareAssign('tuple', ['Tuple', 1, { str: 'a' }, 3])).toBe(
      'tuple<integer, string, integer>'
    );
    expect(
      declareAssign('record', ['Dictionary', ['Tuple', { str: 'a' }, 1]])
    ).toBe('record{a: integer}');
    // The contract stays the kind: an explicit tuple type never moves.
    expect(declareAssign('tuple<any, any>', ['Tuple', 1, 2])).toBe(
      'tuple<any, any>'
    );
  });

  test('re-assignment re-refines, another arity included', () => {
    ce.declare('t', 'tuple');
    ce.assign('t', ce.box(['Tuple', 1, 2]));
    expect(ce.box('t').type.toString()).toBe('tuple<integer, integer>');
    ce.assign('t', ce.box(['Tuple', { str: 'a' }]));
    expect(ce.box('t').type.toString()).toBe('tuple<string>');
    expect(() => ce.assign('t', ce.box(['List', 1]))).toThrow();
    ce.declare('u', 'list<unknown>');
    ce.assign('u', ce.box(['List', 1]));
    ce.assign('u', ce.box(['List', { str: 'a' }]));
    expect(ce.box('u').type.toString()).toBe('list<string>');
    expect(() => ce.assign('u', 42)).toThrow();
  });

  test('an unknown at a nested position refines from each assignment (CE-3.5)', () => {
    const check = (
      type: string,
      value: MathJsonExpression,
      expected: string
    ): void => {
      const ce = new ComputeEngine();
      ce.declare('v', type);
      ce.assign('v', ce.box(value));
      const sym = ce.box('v');
      expect(sym.type.toString()).toBe(expected);
      // The refined static type holds the value.
      expect(sym.evaluate().type.matches(sym.type)).toBe(true);
    };
    check(
      'tuple<unknown, integer>',
      ['Tuple', { str: 'x' }, 2],
      'tuple<string, integer>'
    );
    check(
      'list<list<unknown>>',
      ['List', ['List', 1, 2], ['List', 3]],
      'list<list<integer>>'
    );
    check(
      'record{a: unknown}',
      ['Dictionary', ['Tuple', { str: 'a' }, 1.5]],
      'record{a: real}'
    );
    check(
      'list<tuple<unknown, string>>',
      ['List', ['Tuple', 1, { str: 'a' }]],
      'list<tuple<integer, string>>'
    );
    check(
      'dictionary<list<unknown>>',
      ['Dictionary', ['Tuple', { str: 'a' }, ['List', 1]]],
      'dictionary<list<integer>>'
    );
    // A position that is not `unknown` is a contract and does not move.
    check(
      'tuple<unknown, real>',
      ['Tuple', 1, 2],
      'tuple<integer, real>'
    );
  });

  test('a nested unknown position re-refines, and the other positions stay the contract', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'tuple<unknown, integer>');
    ce.assign('t', ce.box(['Tuple', { str: 'x' }, 2]));
    expect(ce.box('t').type.toString()).toBe('tuple<string, integer>');
    ce.assign('t', ce.box(['Tuple', 1.5, 3]));
    expect(ce.box('t').type.toString()).toBe('tuple<real, integer>');
    expect(() =>
      ce.assign('t', ce.box(['Tuple', 1.5, { str: 'y' }]))
    ).toThrow();
    // Program variables retain the declared placeholder contract.
    const ce2 = new ComputeEngine();
    executeEpsil(ce2, 'let p: tuple<unknown, integer> = ("a", 2)');
    expect(ce2.symbol('p').type.toString()).toBe('tuple<unknown, integer>');
  });

  test('a transparent alias carries the instruction of its definition', () => {
    const ce = new ComputeEngine();
    ce.declareType('L', 'list', { alias: true });
    ce.declareType('LU', 'list<unknown>', { alias: true });
    ce.declareType('LA', 'list<any>', { alias: true });
    ce.declareType('TU', 'tuple', { alias: true });
    for (const [name, type, expected] of [
      ['a', 'L', 'list<integer>'],
      ['b', 'LU', 'list<integer>'],
      ['c', 'LA', 'LA'],
    ]) {
      ce.declare(name, type);
      ce.assign(name, ce.box(['List', 1, 2]));
      expect(ce.box(name).type.toString()).toBe(expected);
    }
    ce.declare('t', 'TU');
    ce.assign('t', ce.box(['Tuple', 1, { str: 'x' }]));
    expect(ce.box('t').type.toString()).toBe('tuple<integer, string>');
  });

  test('Program placeholders remain stable while standalone Declare refines', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      ['let a: list<unknown> = [1, 2]', 'let t: tuple = (1, "a")'].join('\n')
    );
    expect(ce.symbol('a').type.toString()).toBe('list<unknown>');
    expect(ce.symbol('t').type.toString()).toBe('tuple');
    // A `Declare` has a value (`declaration-without-value` otherwise).
    const ce2 = new ComputeEngine();
    ce2
      .box(['Declare', 'q', { str: 'list<unknown>' }, ['List', 1, 2]])
      .evaluate();
    expect(ce2.box('q').type.toString()).toBe('list<integer>');
  });

  test('a declaration serializes as written: the instruction survives a round trip', () => {
    for (const spelling of ['list', 'list<unknown>', 'list<any>', 'tuple'])
      expect(ce.type(spelling).toString()).toBe(spelling);
    expect(
      ce.box(['Declare', 'q', { str: 'list<unknown>' }, ['List', 1, 2]]).json
    ).toEqual(['Declare', 'q', "'list<unknown>'", ['List', 1, 2]]);
  });

  test('review: a recursive transparent alias ends the evidence walk', () => {
    const ce = new ComputeEngine();
    ce.declareType('cyc', 'cyc | list<integer>', { alias: true });
    ce.declareType('cyz', 'cyz | 0', { alias: true });
    expect(provablyAdmits('missing', ce.type('cyc').type)).toBe(false);
    expect(provablyAdmits('nothing', ce.type('cyz').type)).toBe(false);
  });

  test('review: the reducer reads aliases of the markers and is order-independent', () => {
    const ce = new ComputeEngine();
    // An alias of `missing` cannot be declared (`docs/ERROR-MODEL.md`,
    // "`Missing` is a result only").
    ce.declareType('U', 'unknown', { alias: true });
    expect(s(reduceType(ce.type('missing | U').type))).toBe('U | missing');
    expect(s(reduceType({ kind: 'union', types: ['unknown', 'any'] }))).toBe(
      'any'
    );
    expect(s(reduceType({ kind: 'union', types: ['any', 'unknown'] }))).toBe(
      'any'
    );
    // An `error` arm is the reducer's standing rule: the union is `error`.
    expect(s(reduceType(parseType('error | unknown')))).toBe('error');
  });

  test('review: the unresolved-parameter rule reaches aliases and unknown arms', () => {
    const ce = new ComputeEngine();
    ce.declareType('U', 'unknown', { alias: true });
    expect(ce.type('(U) -> number').matches('(any) -> number')).toBe(false);
    expect(
      ce.type('(unknown | missing) -> number').matches('(any) -> number')
    ).toBe(false);
    expect(
      ce.type('(unknown | missing) -> number').matches('(missing) -> number')
    ).toBe(true);
    expect(ce.type('(unknown) -> number').matches('(integer) -> number')).toBe(
      true
    );
    expect(ce.type('(unknown*) -> unknown').matches('(unknown*) -> unknown')).toBe(
      true
    );
  });

  test('D5: a diagnostic shows an unbound type variable by its name', () => {
    ce.declare('idc', '(indexed_collection<T>) -> T where T');
    expect(ce.box(['idc', 5]).toString()).toBe(
      'idc(Error(ErrorCode("incompatible-type", "indexed_collection<T>", "5"), 5))'
    );
    ce.declare('ov', '((T) -> T where T: string) & ((indexed_collection<T>) -> list<T> where T)');
    expect(ce.box(['ov', 5]).toString()).toContain('indexed_collection<T>');
  });

  test('a whole-symbol unknown still promotes the assigned literal', () => {
    ce.declare('x', 'unknown');
    ce.assign('x', 5);
    expect(ce.box('x').type.toString()).toBe('integer');
  });
});
