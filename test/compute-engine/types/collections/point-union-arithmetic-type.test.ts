/**
 * Arithmetic over a POINT-OR-POINT-LIST operand — a symbol declared
 * `tuple<number, number> | list<tuple<number, number>>` and left valueless,
 * the parameter type a Desmos document's point-consuming helper carries —
 * keeps that union: a point or a point list scaled, negated, summed or
 * divided by a scalar is still a point or a point list.
 *
 * Before the fix the broadcast type wrapper re-wrapped the arithmetic
 * handler's answer (which already carried the operand's list arm) around
 * the list arm once more, so `P / 2` typed
 * `list<list<tuple<…>> | tuple<…>> | tuple<…>`, a type no evaluated value
 * has, and every further operator added a rank (`P - Q` nested twice). A
 * consumer that declares a point parameter at the two-arm union then
 * rejected such a derived argument as `incompatible-type`.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { isSubtype } from '../../../../src/common/type/subtype';

const scopedEngine = new ComputeEngine();

beforeEach(() => scopedEngine.pushScope());
afterEach(() => scopedEngine.popScope());

const TWO = 'tuple<number, number> | list<tuple<number, number>>';
const THREE =
  'tuple<number, number> | list<tuple<number, number>> | indexed_collection<number | tuple<number, number>>';

function engine(pointType: string): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('P', pointType);
  ce.declare('Q', pointType);
  ce.declare('k', 'number');
  ce.declare('n', 'integer');
  ce.declare('u', 'number | list<number>');
  ce.declare('L', 'list<number>');
  ce.declare('l', { signature: `(${pointType}) -> number` });
  return ce;
}

const typeOf = (ce: ComputeEngine, latex: string) =>
  ce.parse(latex).type.toString();

describe('point-or-point-list union arithmetic keeps the union', () => {
  const ce = engine(TWO);
  const FLAT = 'list<tuple<number, number>> | tuple<number, number>';

  test.each([
    ['-P', FLAT],
    ['P - Q', FLAT],
    ['P + Q', FLAT],
    ['P + (1,2)', FLAT],
    ['P / l(P)', FLAT],
    ['P / 2', FLAT],
    ['P \\cdot k', FLAT],
    ['k \\cdot P', FLAT],
    ['2P', FLAT],
    ['P \\cdot n', FLAT],
    ['l(P) \\cdot P', FLAT],
    // A number-or-list factor: point × number is a point, every other arm
    // combination is a list of points.
    ['P \\cdot u', FLAT],
  ])('%s types %s', (latex, expected) => {
    expect(typeOf(ce, latex)).toBe(expected);
  });

  test('a definite list factor or sibling gives a definite list of points', () => {
    expect(typeOf(ce, 'P \\cdot L')).toBe('list<tuple<number, number>>');
    expect(typeOf(ce, 'L \\cdot P')).toBe('list<tuple<number, number>>');
    expect(typeOf(ce, '[(1,2),(3,4)] + P')).toBe('list<tuple<number, number>>');
    expect(typeOf(ce, 'P + [(1,2),(3,4)]')).toBe('list<tuple<number, number>>');
  });

  test('the derived type fits a parameter declared at the same union', () => {
    ce.declare('f', { signature: `(${TWO}) -> number` });
    for (const arg of ['P / l(P)', '2P', 'P - Q', '-P'])
      expect(ce.parse(`f(${arg})`).isValid).toBe(true);
  });

  test('the value agrees with the type on both arms', () => {
    const ce2 = engine(TWO);
    ce2.assign('P', ce2.parse('[(1,2),(3,4)]'));
    expect(ce2.parse('2P').evaluate().toString()).toBe('[(2, 4),(6, 8)]');
    expect(ce2.parse('P / 2').evaluate().toString()).toBe(
      '[(1/2, 1),(3/2, 2)]'
    );
    expect(ce2.parse('-P').evaluate().toString()).toBe('[(-1, -2),(-3, -4)]');
    const ce3 = engine(TWO);
    ce3.assign('P', ce3.parse('(1,2)'));
    expect(ce3.parse('2P').evaluate().toString()).toBe('(2, 4)');
    expect(ce3.parse('P / 2').evaluate().toString()).toBe('(1/2, 1)');
  });
});

describe('component tiers still widen through the union', () => {
  const ce = engine('tuple<integer, integer> | list<tuple<integer, integer>>');
  test('integer components scaled by a declared number widen', () => {
    expect(typeOf(ce, 'P \\cdot k')).toBe(
      'list<tuple<number, number>> | tuple<number, number>'
    );
  });
  test('integer components scaled by an integer stay integer', () => {
    expect(typeOf(ce, '2P')).toBe(
      'list<tuple<integer, integer>> | tuple<integer, integer>'
    );
  });
  test('a quotient by an integer has rational components', () => {
    expect(typeOf(ce, 'P / 2')).toBe(
      'list<tuple<rational, rational>> | tuple<rational, rational>'
    );
  });
});

describe('a three-arm union keeps its arms as declared', () => {
  const ce = engine(THREE);
  const ARMS =
    'indexed_collection<number | tuple<number, number>> | list<tuple<number, number>> | tuple<number, number>';
  test.each([['-P'], ['P - Q'], ['P + Q'], ['2P'], ['P / 2'], ['P / l(P)']])(
    '%s keeps the three arms',
    (latex) => {
      expect(typeOf(ce, latex)).toBe(ARMS);
    }
  );
});

describe('neighbouring typings are unchanged', () => {
  const ce = engine(TWO);
  test('a scalar-or-list union still carries through', () => {
    expect(typeOf(ce, '2u')).toBe('list<number> | number');
    expect(typeOf(ce, 'u + 1')).toBe('list<number> | number');
  });
  test('a list factor beside a literal point is a list of points', () => {
    expect(
      ce.box(['Multiply', ['Range', -2, 2], ['Tuple', 2, 3]]).type.toString()
    ).toBe('list<tuple<integer, integer>>');
  });
  test('a declared tuple result keeps its tuple cell under a list operand', () => {
    expect(ce.box(['AbsArg', ['List', 1, 2]]).type.toString()).toBe(
      'list<tuple<+oo | real, real>^2>'
    );
  });
});

describe('component types from every arm reach the cell (dual review)', () => {
  test('a three-arm union with integer components widens in every arm', () => {
    const ce = engine(
      'tuple<integer, integer> | list<tuple<integer, integer>> | indexed_collection<number | tuple<integer, integer>>'
    );
    const WIDENED =
      'indexed_collection<number | tuple<number, number>> | list<tuple<number, number>> | tuple<number, number>';
    expect(typeOf(ce, 'P \\cdot k')).toBe(WIDENED);
    expect(typeOf(ce, 'k \\cdot P')).toBe(WIDENED);
    expect(typeOf(ce, 'P / k')).toBe(WIDENED);
  });

  test('the list arm contributes its component types beside a list factor', () => {
    const ce = engine('tuple<integer, integer> | list<tuple<real, real>>');
    ce.declare('I', 'list<integer>');
    expect(typeOf(ce, 'P \\cdot I')).toBe('list<tuple<real, real>>');
    expect(typeOf(ce, 'I \\cdot P')).toBe('list<tuple<real, real>>');
    expect(typeOf(ce, 'P + [(1,2),(3,4)]')).toBe('list<tuple<real, real>>');
  });

  test('a three-arm union beside a definite point list lands in its cells', () => {
    const ce = engine(THREE);
    expect(typeOf(ce, 'P + [(1,2),(3,4)]')).toBe('list<tuple<number, number>>');
  });

  test('a number-or-point symbol scaled by a number widens both arms', () => {
    const ce = engine(TWO);
    ce.declare('W', 'number | tuple<integer, integer>');
    expect(typeOf(ce, 'W \\cdot k')).toBe('number | tuple<number, number>');
  });

  test('a tuple-or-number-list union is not a point union and is typed arm by arm', () => {
    // The bypass is scoped to unions whose collection arms hold points. A
    // union with a list of NUMBERS beside a tuple is typed arm by arm
    // instead (`armwiseUnionBroadcastResultType`): `2V` is a scaled point
    // when `V` holds a point and a scaled list when it holds a list.
    const ce = engine(TWO);
    ce.declare('V', 'tuple<number, number> | list<number>');
    expect(typeOf(ce, '2V')).toBe('list<number> | tuple<number, number>');
  });
});

describe('a union with a tuple arm beside a list of numbers is typed arm by arm', () => {
  // The shape of a Desmos parameter that may hold a number, a point or a
  // list of numbers. Before the fix the broadcast type wrapper wrapped the
  // handler's union answer around the list arm once more, so `2V` typed
  // `list<list<number> | tuple<…>> | list<number> | tuple<…>`, and every
  // further operator added a list level (`b - c` nested three deep). No
  // value has more than one list level.
  const DESMOS =
    'number | list<number> | tuple<number, number> | tuple<number, number, number>';
  const FLAT =
    'list<number> | number | tuple<number, number, number> | tuple<number, number>';
  // No function maps over a tuple: the tuple arms of a power or of a
  // transcendental are gone.
  const NO_TUPLE = 'list<number> | number';
  const ce = new ComputeEngine();
  ce.declare('b', DESMOS);
  ce.declare('c', DESMOS);
  ce.declare('V', 'tuple<number, number> | list<number>');
  ce.declare('u', 'number | list<number>');

  test.each([
    ['b - c', FLAT],
    ['b + c', FLAT],
    ['2b', FLAT],
    ['-b', FLAT],
    ['b / 2', FLAT],
    ['(b - c) / 3', FLAT],
    ['2b - c', FLAT],
    // A power or a transcendental does not map over a point: `(1, 2)^2` is an
    // `incompatible-type` error, so the tuple arms contribute nothing.
    ['b^2', NO_TUPLE],
    ['\\sin b', NO_TUPLE],
    ['\\sqrt{b}', NO_TUPLE],
  ])('%s types %s, one list level', (latex, expected) => {
    const t = typeOf(ce, latex);
    expect(t).toBe(expected);
    expect(t).not.toContain('list<list');
  });

  test('an arm the sum rejects contributes nothing', () => {
    // `(1, 2) + 1` is rejected at boxing (`canonicalAdd`), so the point arm
    // of `V + 1` has no value: the sum is a list of numbers or nothing. The
    // same for `2b + 1`, whose point arms are a point plus a number.
    expect(typeOf(ce, 'V + 1')).toBe('list<number>');
    expect(typeOf(ce, '2b + 1')).toBe('list<number> | number');
  });

  test('a norm head is not typed arm by arm: the tuple is one value', () => {
    // `|b|` of a point is its norm, not a component-wise broadcast, so the
    // one-cell typing stands and keeps its precision.
    expect(typeOf(ce, '|b|')).toBe(
      'list<real<0..> | signed_infinity> | real<0..> | signed_infinity'
    );
  });

  test('a point-or-list factor beside a number-or-list factor', () => {
    expect(typeOf(ce, 'V \\cdot u')).toBe(
      'list<number> | list<tuple<number, number>> | tuple<number, number>'
    );
  });

  test('the value of each arm is admitted by the type', () => {
    // The type is derived with `b` and `c` valueless; each case gives them
    // values in a fresh engine.
    const t = ce.parse('b - c').type;
    const cases: [any, any, string][] = [
      [5, 2, '3'],
      [['Tuple', 1, 2], ['Tuple', 3, 4], '(-2, -2)'],
      [['Tuple', 1, 2, 3], ['Tuple', 3, 4, 5], '(-2, -2, -2)'],
      [['List', 1, 2], 1, '[0,1]'],
      [['List', 1, 2], ['List', 3, 5], '[-2,-3]'],
    ];
    for (const [bv, cv, expected] of cases) {
      const ce2 = new ComputeEngine();
      ce2.declare('b', DESMOS);
      ce2.declare('c', DESMOS);
      ce2.assign('b', ce2.box(bv));
      ce2.assign('c', ce2.box(cv));
      const v = ce2.parse('b - c').evaluate();
      expect(v.toString()).toBe(expected);
      expect(isSubtype(v.type.type, t.type)).toBe(true);
    }
    // The tuple arm of a power is refused: no function maps over a tuple.
    const ce3 = new ComputeEngine();
    ce3.declare('b', DESMOS);
    ce3.assign('b', ce3.box(['Tuple', 1, 2]));
    const square = ce3.parse('b^2').evaluate();
    expect(square.operator).toBe('Error');
    expect(square.toString()).toMatch(/incompatible-type/);
  });

  test('a tuple beside an inferred scalar is not rejected by the handler', () => {
    // `q` is a bare lambda parameter: its number type is inferred from the
    // sum and may be retracted by a tuple argument, so the sum binds and the
    // literal types the tuple arm (Tycho item 241). A tuple argument can
    // have components of any number type, so the components of the tuple
    // arm are `number`: `q = (0.5, 0.5)` gives `(1.5, 2.5)`.
    const ce2 = scopedEngine;
    const lit = ce2.box(['Function', ['Add', 'q', ['Tuple', 1, 2]], 'q']);
    expect(lit.isValid).toBe(true);
    expect(String(lit.type)).toBe('(q: unknown) -> tuple<number, number>');
  });

  test('the Add type handler rejects a tuple beside a number on types alone', () => {
    // The route that types a declared signature from argument types, and
    // the arm-by-arm typing above, ask the handler about a pair boxing
    // never builds. The handler answers what boxing answers.
    const ce2 = scopedEngine;
    ce2.declare('t2', 'tuple<number, number>');
    ce2.declare('k', 'number');
    ce2.declare('L', 'list<number>');
    const structural = (...names: string[]) =>
      ce2
        .function(
          'Add',
          names.map((n) => ce2.symbol(n)),
          { form: 'structural' }
        )
        .type.toString();
    expect(structural('t2', 'k')).toBe('error');
    expect(structural('t2', 'L')).toBe('error');
    expect(structural('t2', 't2')).toBe('tuple<number, number>');
  });
});

describe('a point times a scalar-or-list factor is typed arm by arm', () => {
  // `u: number | list<number>` is a number or a list. A point times a number
  // is a point, and a point times a list is a list of points, so the product
  // is the union of the two. Before the fix it was typed `list<tuple<…>>`
  // alone, which the value `(2cos(a), 2sin(a))` for `u := 2` contradicts.
  const POINT_OR_LIST = 'list<tuple<number, number>> | tuple<number, number>';

  test.each([
    ['(\\cos a, \\sin a) \\cdot u'],
    ['u \\cdot (\\cos a, \\sin a)'],
    ['(1, 2) \\cdot u'],
  ])('%s types the point and the list of points', (latex) => {
    const ce = engine(TWO);
    ce.declare('a', 'real');
    expect(typeOf(ce, latex)).toBe(POINT_OR_LIST);
  });

  test('the value of each arm is admitted by the type', () => {
    for (const value of ['2', '[1, 2]']) {
      const ce = engine(TWO);
      ce.declare('a', 'real');
      ce.assign('u', ce.parse(value));
      const e = ce.parse('(\\cos a, \\sin a) \\cdot u');
      const v = e.evaluate();
      expect(v.type.toString()).toBe(
        value === '2' ? 'tuple<real, real>' : 'list<tuple<real, real>^2>'
      );
      expect(isSubtype(v.type.type, e.type.type)).toBe(true);
    }
  });

  test('a definite list factor beside the union still gives a list of points', () => {
    const ce = engine(TWO);
    ce.declare('a', 'real');
    expect(typeOf(ce, '(\\cos a, \\sin a) \\cdot u \\cdot L')).toBe(
      'list<tuple<number, number>>'
    );
  });
});

describe('a point divided by a list of numbers is a list of points', () => {
  // `(1, 2) / [1, 2]` is the point divided by each element, the same list of
  // points that `(1, 2) · [1, 1/2]` gives. Before the fix the quotient stayed
  // an inert `Divide` typed `tuple<number, number>`.
  test.each([
    [
      ['Divide', ['Tuple', 1, 2], ['List', 1, 2]],
      '[(1, 2),(1/2, 1)]',
      '[(1, 2),(0.5, 1)]',
    ],
    [
      ['Divide', ['Tuple', 1, 2], ['Range', 1, 3]],
      '[(1, 2),(1/2, 1),(1/3, 2/3)]',
      '[(1, 2),(0.5, 1),(0.333333333333333333333, 0.666666666666666666667)]',
    ],
  ])('%j evaluates to a list of points', (json, exact, approx) => {
    const ce = scopedEngine;
    const e = ce.box(json as any);
    expect(e.evaluate().toString()).toBe(exact);
    expect(e.N().toString()).toBe(approx);
    expect(isSubtype(e.evaluate().type.type, e.type.type)).toBe(true);
    expect(e.type.toString()).toMatch(/^list<tuple<rational, rational>/);
  });

  test('a divisor that may be a number or a list gives both arms', () => {
    const ce = engine(TWO);
    ce.declare('a', 'real');
    const POINT_OR_LIST = 'list<tuple<number, number>> | tuple<number, number>';
    expect(typeOf(ce, '\\frac{(\\cos a, \\sin a)}{u}')).toBe(POINT_OR_LIST);
    for (const value of ['2', '[1, 2]']) {
      const ce2 = engine(TWO);
      ce2.declare('a', 'real');
      ce2.assign('u', ce2.parse(value));
      const e = ce2.parse('\\frac{(\\cos a, \\sin a)}{u}');
      const v = e.evaluate();
      expect(v.type.toString()).toBe(
        value === '2' ? 'tuple<real, real>' : 'list<tuple<real, real>^2>'
      );
      expect(isSubtype(v.type.type, e.type.type)).toBe(true);
    }
  });

  test('a point list divided by a list keeps its element-wise reading', () => {
    const ce = scopedEngine;
    expect(
      ce
        .box([
          'Divide',
          ['List', ['Tuple', 3, 4], ['Tuple', 6, 8]],
          ['List', 1, 2],
        ])
        .evaluate()
        .toString()
    ).toBe('[(3, 4),(3, 4)]');
  });
});

describe('a point plus a number-or-list operand is rejected at boxing', () => {
  // `(1, 2) + 3` and `(1, 2) + [1, 2]` are rejected at boxing, so a point
  // plus an operand declared `number | list<number>` is too: it is one of
  // those two errors whichever arm the value holds. Before the fix it was
  // accepted and typed `list<number> | number | tuple<real, real>`.
  const ce = engine(TWO);
  ce.declare('a', 'real');
  ce.declare('PL', 'list<tuple<real, real>>');
  test.each([
    ['(\\cos a, \\sin a) + u'],
    ['u + (\\cos a, \\sin a)'],
    ['(\\cos a, \\sin a) - u'],
    ['u - (\\cos a, \\sin a)'],
  ])('%s is an incompatible-type error', (latex) => {
    const e = ce.parse(latex);
    expect(JSON.stringify(e.json)).toBe(
      `["Error",["ErrorCode","'incompatible-type'","'tuple'","'list<number> | number'"]]`
    );
    expect(e.type.toString()).toBe('error');
  });

  test('a list of points plus such an operand is rejected too', () => {
    for (const json of [
      ['Add', 'PL', 'u'],
      ['Subtract', 'PL', 'u'],
      ['Subtract', 'u', 'PL'],
    ])
      expect(JSON.stringify(ce.box(json as any).json)).toBe(
        `["Error",["ErrorCode","'incompatible-type'","'list<tuple>'","'list<number> | number'"]]`
      );
  });

  test('a point minus a list of numbers is rejected like the sum', () => {
    for (const json of [
      ['Add', ['Tuple', 1, 2], ['List', 1, 2]],
      ['Subtract', ['Tuple', 1, 2], ['List', 1, 2]],
    ])
      expect(JSON.stringify(ce.box(json as any).json)).toBe(
        `["Error",["ErrorCode","'incompatible-type'","'tuple'","'list<number>'"]]`
      );
  });

  test('a scalar-or-list operand beside a number is still a sum', () => {
    expect(typeOf(ce, 'u + 1')).toBe('list<number> | number');
  });
});

describe('a tuple arm of a scalar union or of a broadcastable element is dropped by a function that maps', () => {
  // A valueless symbol declared as a number or a point (`number | tuple<…>`),
  // or as such a value or a list of them (`broadcastable<number | tuple<…>>`),
  // squares to a number: no function maps over a tuple, so `(1, 2)^2` is an
  // `incompatible-type` error and the tuple arm contributes nothing to the
  // type (`u^2` types `number`, `p^2` types `broadcastable<number>`).
  const declare = (ce: ComputeEngine, types: Record<string, string>) => {
    for (const [name, type] of Object.entries(types))
      ce.declare(name, { type });
  };
  const TYPES = {
    u: 'number | tuple<number, number>',
    w: 'number | tuple',
    p: 'broadcastable<number | tuple<number, number>>',
    q: 'broadcastable<number | tuple>',
    r: 'broadcastable<tuple<number, number>>',
    s: 'broadcastable<tuple>',
    d: 'broadcastable<tuple<number, number> | tuple<number, number, number>>',
    n: 'broadcastable<number>',
  };

  test('a function that maps, over a number-or-point union, drops the point arm', () => {
    const ce = scopedEngine;
    declare(ce, TYPES);
    expect(ce.box(['Power', 'u', 2]).type.toString()).toBe('number');
    expect(ce.box(['Sqrt', 'u']).type.toString()).toBe('number');
    expect(ce.box(['Power', 'w', 2]).type.toString()).toBe('number');
    // `number` admits `~oo`, and `Floor(~oo)` is `~oo`, so the scalar arm
    // is `integer | nan | +oo | -oo | ~oo`, which reduces to
    // `infinity | integer | nan`.
    expect(ce.box(['Floor', 'w']).type.toString()).toBe(
      'infinity | integer | nan'
    );
    // A difference of two such values is a number or a point too.
    expect(ce.box(['Subtract', 'u', 'u']).type.toString()).toBe(
      'number | tuple<number, number>'
    );
  });

  test('a function that maps, over a broadcastable with a point arm, drops the point arm', () => {
    const ce = scopedEngine;
    declare(ce, TYPES);
    expect(ce.box(['Power', 'p', 2]).type.toString()).toBe(
      'broadcastable<number>'
    );
    expect(ce.box(['Sin', 'p']).type.toString()).toBe('broadcastable<number>');
    expect(ce.box(['Power', 'q', 2]).type.toString()).toBe(
      'broadcastable<number>'
    );
    expect(ce.box(['Sqrt', 'q']).type.toString()).toBe('broadcastable<number>');
    expect(ce.box(['Floor', 'q']).type.toString()).toBe(
      'broadcastable<infinity | integer | nan>'
    );
    expect(ce.box(['Power', 'r', 2]).type.toString()).toBe(
      'broadcastable<number>'
    );
    expect(ce.box(['Power', 's', 2]).type.toString()).toBe(
      'broadcastable<number>'
    );
    expect(ce.box(['Power', 'd', 2]).type.toString()).toBe(
      'broadcastable<number>'
    );
    // A second broadcastable operand with no point arm takes part as one
    // arm: a number, raised to a number.
    expect(ce.box(['Power', 'q', 'n']).type.toString()).toBe(
      'broadcastable<number>'
    );
    // Unchanged: no point arm, no change.
    expect(ce.box(['Power', 'n', 2]).type.toString()).toBe(
      'broadcastable<number>'
    );
  });

  test('the sum rule applies to each arm', () => {
    const ce = scopedEngine;
    declare(ce, TYPES);
    // A numeric point plus a number is refused at boxing, so that arm
    // contributes nothing: the sum is a number (or a list of numbers).
    expect(ce.box(['Add', 'u', 1]).type.toString()).toBe('number');
    expect(ce.box(['Add', 'p', 1]).type.toString()).toBe(
      'broadcastable<number>'
    );
    expect(ce.box(['Subtract', 'p', 'n']).type.toString()).toBe(
      'broadcastable<number>'
    );
    // Every arm refused: an error whatever the value.
    expect(ce.box(['Add', 'd', 1]).type.toString()).toBe('error');
    // Two such values add arm by arm: number plus number, point plus point.
    expect(ce.box(['Add', 'p', 'p']).type.toString()).toBe(
      'broadcastable<number | tuple<number, number>>'
    );
    // A scale keeps both arms.
    expect(ce.box(['Multiply', 2, 'p']).type.toString()).toBe(
      'broadcastable<number | tuple<number, number>>'
    );
    expect(ce.box(['Negate', 'p']).type.toString()).toBe(
      'broadcastable<number | tuple<number, number>>'
    );
    // A bare `tuple` arm is not a proven numeric tuple, so boxing does not
    // refuse it beside a number, and neither does the sum rule.
    expect(ce.box(['Add', 'w', 1]).type.toString()).toBe('number | tuple');
  });

  test('a norm and a comparison read the point as one value, unchanged', () => {
    const ce = scopedEngine;
    declare(ce, TYPES);
    expect(ce.box(['Abs', 'p']).type.toString()).toBe(
      'broadcastable<real<0..> | signed_infinity>'
    );
    expect(ce.box(['Less', 'p', 3]).type.toString()).toBe(
      'broadcastable<boolean>'
    );
  });

  test('the values the types describe: a point is an incompatible-type error', () => {
    const ce = new ComputeEngine();
    declare(ce, TYPES);
    const square = ce.box(['Power', 'q', 2]);
    const sine = ce.box(['Sin', 'q']);
    ce.assign('q', ce.box(['Tuple', 1, 2]));
    for (const v of [square.evaluate(), sine.evaluate()]) {
      expect(v.operator).toBe('Error');
      expect(v.toString()).toMatch(/incompatible-type/);
    }
    const ce2 = new ComputeEngine();
    declare(ce2, TYPES);
    const sq = ce2.box(['Power', 'q', 2]);
    ce2.assign('q', ce2.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]));
    const cells = sq.evaluate().ops!;
    expect(cells.map((cell) => cell.operator)).toEqual(['Error', 'Error']);
    for (const cell of cells)
      expect(cell.toString()).toMatch(/incompatible-type/);
  });

  test('a list cell with a point arm drops the point arm too', () => {
    // A symbol declared `broadcastable<tuple<…>>` that holds a list of
    // points is typed from its declaration, not from the list it holds (a
    // static type does not depend on a value): its squares are numbers, and
    // the value is a list of `incompatible-type` errors.
    const ce = scopedEngine;
    declare(ce, TYPES);
    ce.assign('r', ce.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]));
    ce.assign('p', ce.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]));
    const squares = ce.box(['Power', 'r', 2]);
    expect(squares.type.toString()).toBe('broadcastable<number>');
    const cells = squares.evaluate().ops!;
    expect(cells.map((cell) => cell.operator)).toEqual(['Error', 'Error']);
    expect(ce.box(['Multiply', 2, 'r']).type.toString()).toBe(
      'broadcastable<tuple<number, number>>'
    );
    // The elements of one list pick their arm on their own (`[1, (1, 2)]`),
    // and the point arm has no value.
    expect(ce.box(['Power', 'p', 2]).type.toString()).toBe(
      'broadcastable<number>'
    );
    // A declared list of numbers or points: each element squares to a
    // number.
    ce.declare('M', { type: 'list<number | tuple<number, number>>' });
    expect(ce.box(['Power', 'M', 2]).type.toString()).toBe('list<number>');
    // A number or such a list: the list branch's element is split the same
    // way (dual review).
    ce.declare('V', { type: 'number | list<number | tuple<number, number>>' });
    expect(ce.box(['Power', 'V', 2]).type.toString()).toBe(
      'list<number> | number'
    );
    expect(ce.box(['Add', 'V', 1]).type.toString()).toBe(
      'list<number> | number'
    );
    // The point arm plus a number is refused, so the sum is a list of
    // numbers; the point arm plus a list of numbers is refused as well.
    expect(ce.box(['Add', 'M', 1]).type.toString()).toBe('list<number>');
    ce.declare('N', { type: 'list<number>' });
    expect(ce.box(['Add', 'M', 'N']).type.toString()).toBe('list<number>');
    // A definite list of points is refused by a function that maps; a sum
    // of two is unchanged.
    ce.declare('L', { type: 'list<tuple<number, number>>' });
    expect(ce.box(['Power', 'L', 2]).type.toString()).toBe('error');
    expect(ce.box(['Add', 'L', 'L']).type.toString()).toBe(
      'list<tuple<number, number>>'
    );
    // A list of tuples is refused whatever its components
    // (`point-list-lift-and-binder-authority`).
    ce.declare('X', { type: 'list<tuple<number, number | list<number>>>' });
    expect(ce.box(['Sqrt', 'X']).type.toString()).toBe('error');
  });

  // A declared type cannot name `missing` (`docs/ERROR-MODEL.md`,
  // "`Missing` is a result only"): the cases of a declared list of absent
  // cells were removed.
  test('two list branches of one operand are shaped apart', () => {
    // Each collection branch of a union is its own group: the answers of
    // one branch's element arms are joined under that branch's wrap, never
    // under another branch's (Codex second pass). The branch of points
    // contributes nothing to a power.
    const ce = scopedEngine;
    ce.declare('K', {
      type: 'number | list<tuple<number, number>> | list<number>',
    });
    expect(ce.box(['Power', 'K', 2]).type.toString()).toBe(
      'list<number> | number'
    );
  });

  test('a mixed list of numbers and points: the number squares, the point is an error', () => {
    const ce = scopedEngine;
    declare(ce, TYPES);
    const sq = ce.box(['Power', 'p', 2]);
    ce.assign('p', ce.box(['List', 1, ['Tuple', 3, 4]]));
    const cells = sq.evaluate().ops!;
    expect(cells[0].json).toBe(1);
    expect(cells[1].operator).toBe('Error');
    expect(cells[1].toString()).toMatch(/incompatible-type/);
  });
});

describe('a product of two points and a quotient by a point are errors on types alone', () => {
  // Boxing rejects `P·Q` for two points (`no-product-between-points`) and
  // `x / P` for a point divisor (`no-division-by-point`). A union typed arm
  // by arm asks the type handlers about the tuple arms without boxing them,
  // and the handlers answered `number`, so `U·U` typed `list<number> |
  // number` where every value of `U` makes the product an error.
  const ce = new ComputeEngine();
  ce.declare('U', 'list<tuple<number, number>> | tuple<number, number>');
  ce.declare('V', 'list<number> | tuple<number, number>');

  test.each([
    ['Multiply', 'U', 'U', 'error'],
    ['Divide', 'U', 'U', 'error'],
    ['Divide', 'V', 'U', 'error'],
    // A list of numbers times a point is a list of points; two points have
    // no product.
    ['Multiply', 'V', 'V', 'list<number> | list<tuple<number, number>>'],
    ['Divide', 'V', 'V', 'list<number> | list<tuple<number, number>>'],
    ['Multiply', 'U', 2, 'list<tuple<number, number>> | tuple<number, number>'],
    ['Divide', 'U', 2, 'list<tuple<number, number>> | tuple<number, number>'],
  ])('%s(%s, %s) types %s', (op, a, b, expected) => {
    expect(ce.box([op, a, b]).type.toString()).toBe(expected);
  });

  test('the handlers answer what boxing answers', () => {
    const ce2 = scopedEngine;
    ce2.declare('t2', 'tuple<number, number>');
    ce2.declare('T', 'tuple');
    ce2.declare('k', 'number');
    const structural = (op: string, ...names: string[]) =>
      ce2
        .function(
          op,
          names.map((n) => ce2.symbol(n)),
          { form: 'structural' }
        )
        .type.toString();
    expect(structural('Multiply', 't2', 'T')).toBe('error');
    expect(structural('Divide', 'k', 't2')).toBe('error');
    expect(structural('Divide', 't2', 'k')).toBe('tuple<number, number>');
    expect(ce2.box(['Multiply', 't2', 'T']).type.toString()).toBe('error');
    expect(ce2.box(['Divide', 'k', 'T']).type.toString()).toBe('error');
  });
});

describe('a list of points counts as a point for the product and quotient checks', () => {
  // Arithmetic with a list of points applies to each point, so a list of
  // points beside a point in a product, or as a divisor, is the same error
  // as for one point (`isPointListCarrier`, `collection-utils.ts`).
  const ce = new ComputeEngine();
  ce.declare('U', 'list<tuple<number, number>> | tuple<number, number>');
  ce.declare('P', 'tuple<number, number>');
  ce.declare('k', 'number');

  test.each([
    [['Multiply', 'U', 'P'], 'error'],
    [['Multiply', 'k', 'U', 'P'], 'error'],
    [['Divide', 'P', 'U'], 'error'],
    [['Divide', ['Tuple', 1, 2], 'U'], 'error'],
    [['Divide', 'U', 'k'], 'list<tuple<number, number>> | tuple<number, number>'],
  ])('%j types %s', (expr, expected) => {
    expect(ce.box(expr as any).type.toString()).toBe(expected);
  });
});

describe('a quotient by a point is an error before any cancellation', () => {
  // `div()` reduced `a / a` to `1` before it looked at the divisor, so a
  // `U / U` boxed while `U` had no value evaluated to `1` once `U` held a
  // point, where its type, and the boxed `(1, 2) / (1, 2)`, say error.
  test('U / U boxed before U has a value', () => {
    const ce = scopedEngine;
    ce.declare('U', 'list<tuple<number, number>> | tuple<number, number>');
    const q = ce.box(['Divide', 'U', 'U']);
    expect(q.type.toString()).toBe('error');
    ce.assign('U', ce.box(['Tuple', 1, 2]));
    expect(q.evaluate().toString()).toBe(
      'Error(ErrorCode("no-division-by-point"))'
    );
    ce.assign('U', ce.box(['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]));
    expect(q.evaluate().toString()).toBe(
      '[Error(ErrorCode("no-division-by-point")),Error(ErrorCode("no-division-by-point"))]'
    );
  });

  test('the div() method', () => {
    const ce = scopedEngine;
    const p = ce.box(['Tuple', 1, 2]);
    expect(p.div(p).toString()).toBe(
      'Error(ErrorCode("no-division-by-point"))'
    );
    // A list divided by itself is still cancelled cell by cell.
    expect(
      ce.box(['Divide', ['List', 1, 2], ['List', 1, 2]]).evaluate().toString()
    ).toBe('[1,1]');
  });
});

describe('a list literal of points of two tuple types', () => {
  test('keeps its length', () => {
    // Before, `[(1/2, 1), (~oo, ~oo)]` was typed with no length, so the
    // value of `[(1, 2), (3, 4)] / [2, 0]` was not a member of the static
    // type of the quotient, `list<tuple<number, number>^2>`.
    const ce = scopedEngine;
    const literal = ce.box([
      'List',
      ['Tuple', ['Rational', 1, 2], 1],
      ['Tuple', 'ComplexInfinity', 'ComplexInfinity'],
    ]);
    expect(literal.type.toString()).toBe(
      'list<(tuple<infinity, infinity> | tuple<rational, integer>)^2>'
    );
    const q = ce.parse('[(1, 2), (3, 4)] / [2, 0]');
    const v = q.evaluate();
    expect(v.toString()).toBe('[(1/2, 1),(~oo, ~oo)]');
    expect(v.type.matches(q.type)).toBe(true);
  });
});

describe('a point-or-nested-list union', () => {
  // A list of lists of numbers beside a point arm is typed with its own
  // cells: the broadcast maps into each inner list. Before, `Divide` read the
  // inner list as a number, and `p / 2` lost a level of nesting.
  const TABLE = 'list<list<number>> | tuple<number, number>';
  test.each([
    [['Divide', 'p', 2], TABLE],
    [['Divide', 2, 'p'], 'list<list<number>>'],
    [['Multiply', 'p', 2], TABLE],
    [['Negate', 'p'], TABLE],
    [['Add', 'p', 1], 'list<list<number>>'],
  ] as const)('%j is %s', (expr, expected) => {
    const ce = scopedEngine;
    ce.declare('p', 'tuple<number, number> | list<list<number>>');
    expect(ce.box(expr as any).type.toString()).toBe(expected);
  });

  test('the value of p / 2 is in its type', () => {
    const ce = scopedEngine;
    ce.declare('p', 'tuple<number, number> | list<list<number>>');
    const d = ce.box(['Divide', 'p', 2]);
    ce.assign('p', ce.box(['List', ['List', 1, 2]]));
    const v = d.evaluate();
    expect(v.toString()).toBe('[[1/2,1]]');
    expect(v.type.matches(d.type)).toBe(true);
  });

  test('three levels', () => {
    const ce = scopedEngine;
    ce.declare('p', 'tuple<number, number> | list<list<list<integer>>>');
    expect(ce.box(['Divide', 'p', 2]).type.toString()).toBe(
      'list<list<list<rational>>> | tuple<number, number>'
    );
  });

  test('a list of lists beside a list keeps both levels', () => {
    // `[1, 2] + [[1, 2], [3, 4]]` is `[[2, 3], [5, 6]]`: the deeper list
    // gives the result its shape.
    const ce = scopedEngine;
    ce.declare('u', 'tuple<real, real> | list<real>');
    ce.declare('w', 'list<list<real>>');
    const s = ce.box(['Add', 'u', 'w']);
    expect(s.type.toString()).toBe('list<list<real>>');
    expect(ce.box(['Divide', 'w', 'u']).type.toString()).toBe(
      'list<list<infinity | nan | real>>'
    );
    ce.assign('u', ce.box(['List', 1, 2]));
    ce.assign('w', ce.box(['List', ['List', 1, 2], ['List', 3, 4]]));
    const v = s.evaluate();
    expect(v.toString()).toBe('[[2,3],[5,6]]');
    expect(v.type.matches(s.type)).toBe(true);
  });

  // A nested list whose depth the descent cannot count is not typed arm by
  // arm: the type it gets instead holds the value.
  test.each([
    [
      'a list of lists of unknown depth',
      { p: 'tuple<number, number> | list<list>' },
      ['Divide', 'p', 2],
      { p: ['List', ['List', ['List', 1, 2]]] },
    ],
    [
      'a list of lists beside a list of vectors',
      { p: 'tuple<real, real> | list<list<real>>', w: 'list<vector<real^2>>' },
      ['Add', 'p', 'w'],
      { p: ['List', ['List', 1, 2]], w: ['List', ['List', 10, 20]] },
    ],
  ] as const)('%s', (_, decl, expr, values) => {
    const ce = scopedEngine;
    for (const [k, t] of Object.entries(decl)) ce.declare(k, t);
    const x = ce.box(expr as any);
    for (const [k, v] of Object.entries(values)) ce.assign(k, ce.box(v as any));
    expect(x.evaluate().type.matches(x.type)).toBe(true);
  });

  test('more nested lists than the descent reads', () => {
    const ce = scopedEngine;
    let t = 'integer';
    for (let i = 0; i < 10; i += 1) t = `list<${t}>`;
    ce.declare('p', `tuple<number, number> | ${t}`);
    expect(ce.box(['Divide', 'p', 2]).type.toString()).toContain(
      'list<list<list<list<list<list<list<list<list<list<rational>>>>>>>>>>'
    );
  });
});
