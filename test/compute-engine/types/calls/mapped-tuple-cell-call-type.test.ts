/**
 * A call of a function literal over a list whose cells may be tuples.
 *
 * An untyped parameter binds the list whole (parameter-binding model, P1),
 * and the operators of the body map over it: with `T := a ↦ 2a` and
 * `y: number | tuple<real, real>`, `T([y, y])` is `2 [y, y]`, which is
 * `[(6, 8), (6, 8)]` for `y := (3, 4)`. The call is typed from the body at
 * the call site.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { isSubtype } from '../../../../src/common/type/subtype';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

type MathJson = Parameters<ComputeEngine['box']>[0];

const DOUBLE: MathJson = ['Function', ['Multiply', 2, 'a'], 'a'];

const PAIR: MathJson = ['List', 'y', 'y'];

/** An engine with `y` declared `yType` and `T` holding `literal`. With
 * `declareT`, `T` is declared `function` first (a value definition);
 * otherwise the assignment makes an operator definition. */
function engine(
  yType: string,
  literal: MathJson = DOUBLE,
  declareT = true
): ComputeEngine {
  ce.declare('y', yType);
  if (declareT) ce.declare('T', 'function');
  ce.assign('T', ce.box(literal));
  return ce;
}

/** The type of `expr` before `y` has a value, and the value of `expr`
 * after `y := value`, with whether the type holds the value. */
function typeAndValue(
  ce: ComputeEngine,
  expr: MathJson,
  value: MathJson
): { type: string; value: string; fits: boolean } {
  const staticType = ce.box(expr).type;
  ce.assign('y', value);
  const v = ce.box(expr).evaluate();
  return {
    type: staticType.toString(),
    value: v.toString(),
    fits: isSubtype(v.type.type, staticType.type),
  };
}

describe('a call that maps a list whose cells may be tuples', () => {
  test('cells of type `number | tuple<real, real>`, a tuple value', () => {
    expect(
      typeAndValue(
        engine('number | tuple<real, real>'),
        ['T', PAIR],
        ['Tuple', 3, 4]
      )
    ).toEqual({
      type: 'list<number | tuple<real, real>>',
      value: '[(6, 8),(6, 8)]',
      fits: true,
    });
  });

  test('cells of type `number | tuple<real, real>`, a number value', () => {
    expect(
      typeAndValue(engine('number | tuple<real, real>'), ['T', PAIR], 3)
    ).toEqual({
      type: 'list<number | tuple<real, real>>',
      value: '[6,6]',
      fits: true,
    });
  });

  test('an operator definition (no declaration of `T`)', () => {
    expect(
      typeAndValue(
        engine('number | tuple<real, real>', DOUBLE, false),
        ['T', PAIR],
        ['Tuple', 3, 4]
      )
    ).toEqual({
      type: 'list<number | tuple<real, real>>',
      value: '[(6, 8),(6, 8)]',
      fits: true,
    });
  });

  test('a declared list of `number | tuple<real, real>`', () => {
    ce.declare('L', 'list<number | tuple<real, real>>');
    ce.declare('T', 'function');
    ce.assign('T', ce.box(DOUBLE));
    expect(ce.box(['T', 'L']).type.toString()).toBe(
      'list<number | tuple<real, real>>'
    );
    ce.assign('L', ['List', ['Tuple', 3, 4], 5]);
    expect(ce.box(['T', 'L']).evaluate().toString()).toBe('[(6, 8),10]');
  });

  test('cells that are tuples', () => {
    expect(
      typeAndValue(engine('tuple<real, real>'), ['T', PAIR], ['Tuple', 3, 4])
    ).toEqual({
      type: 'list<tuple<real, real>^2>',
      value: '[(6, 8),(6, 8)]',
      fits: true,
    });
  });

  test('a list literal of tuples', () => {
    const ce = engine('real');
    const expr = ce.box(['T', ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]]);
    expect(expr.type.toString()).toBe('list<tuple<integer, integer>^2>');
    expect(expr.evaluate().toString()).toBe('[(2, 4),(6, 8)]');
  });

  test('a body that passes its parameter through', () => {
    expect(
      typeAndValue(
        engine('number | tuple<real, real>', ['Function', 'a', 'a']),
        ['T', PAIR],
        3
      )
    ).toEqual({
      type: 'list<number | tuple<real, real>>',
      value: '[3,3]',
      fits: true,
    });
  });

  test('a list literal of tuples and numbers', () => {
    const ce = engine('real');
    const expr = ce.box(['T', ['List', ['Tuple', 1, 2], 5]]);
    expect(expr.type.toString()).toBe(
      'list<integer | tuple<integer, integer>>'
    );
    expect(expr.evaluate().toString()).toBe('[(2, 4),10]');
  });

  test('a body that is not component-wise is typed from the body', () => {
    // `Abs` maps over the list it receives whole, and the absolute value of
    // a point is its norm: `[5, 5]`. The value of the list literal is typed
    // by its widened elements (`integer`), so it is not compared with the
    // type of the call (`real<0..>`).
    const r = typeAndValue(
      engine('number | tuple<real, real>', ['Function', ['Abs', 'a'], 'a']),
      ['T', PAIR],
      ['Tuple', 3, 4]
    );
    expect([r.type, r.value]).toEqual([
      'list<real<0..> | signed_infinity>',
      '[5,5]',
    ]);
  });

  test('a second operand that the call binds whole', () => {
    expect(
      typeAndValue(
        engine('number | tuple<real, real>', [
          'Function',
          ['Multiply', 'a', 'b'],
          'a',
          'b',
        ]),
        ['T', PAIR, 3],
        ['Tuple', 1, 2]
      )
    ).toEqual({
      type: 'list<number | tuple<real, real>>',
      value: '[(3, 6),(3, 6)]',
      fits: true,
    });
  });

  test.each(['string | tuple<real, real>', 'boolean | tuple<real, real>'])(
    'a tuple arm beside another kind of arm: `%s`',
    (t) => {
      // The body `2a` is typed over `[y, y]`: the arm that `Multiply` refuses
      // is not a value of the call.
      expect(typeAndValue(engine(t), ['T', PAIR], ['Tuple', 3, 4])).toEqual({
        type: 'list<number | tuple<real, real>>',
        value: '[(6, 8),(6, 8)]',
        fits: true,
      });
    }
  );

  test.each([
    ['number | tuple<real, real>', 'pt', 'list<pt^2>'],
    ['string | tuple<real, real>', 'pt', 'list<pt^2>'],
    [
      'number | tuple<real, real>',
      'boolean | pt',
      'list<number | tuple<real, real>>',
    ],
  ])(
    'a transparent alias `pt = %s`, operand `%s`, is unfolded',
    (definition, operand, expected) => {
      const ce = new ComputeEngine();
      ce.declareType('pt', definition, { alias: true });
      ce.declare('y', operand);
      ce.declare('T', 'function');
      ce.assign('T', ce.box(DOUBLE));
      expect(typeAndValue(ce, ['T', PAIR], ['Tuple', 3, 4])).toEqual({
        type: expected,
        value: '[(6, 8),(6, 8)]',
        fits: true,
      });
    }
  );

  test('a parameter that the body does not read: the body value', () => {
    const ce = engine(
      'number | tuple<real, real>',
      ['Function', 1, 'a'],
      false
    );
    expect(ce.box(['T', PAIR]).type.toString()).toBe('1');
  });

  // A list at a parameter declared `number` is an `incompatible-type` error
  // at boxing (parameter-binding model, P2).
  test('a function with no value and a scalar signature refuses a list', () => {
    ce.declare('y', 'string | tuple<real, real>');
    ce.declare('T', '(number) -> number');
    expect(ce.box(['T', PAIR]).type.toString()).toBe('error');
  });

  test('control: cells that are numbers', () => {
    const ce = engine('real');
    expect(ce.box(['T', PAIR]).type.toString()).toBe('vector<real^2>');
  });
});
