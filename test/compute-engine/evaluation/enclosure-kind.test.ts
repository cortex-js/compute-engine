// Value kinds, phase 3: `Enclosure` is a value kind
// (`docs/plans/2026-10-26-value-kinds.md`, sections 4.9.2 and 4.9.3).
//
// An enclosure `Enclosure(lo, hi)` is a closed interval that holds one real
// number. It is a value of the kind type `enclosure`, admitted where a real
// is admitted (`admittedAs: 'real'`, the hooks of `ENCLOSURE_ARITHMETIC`,
// `src/compute-engine/library/enclosure-arithmetic.ts`). This file checks the
// value, the arithmetic hooks, the order (`compare`, `eq`, `extremum`), the
// collections and the refusals, each row on the three routes `ce.function`,
// `ce.box` and `ce.parse`. The image of the numeric functions (`apply`) and
// the `.N()` route are in `enclosure-apply.test.ts`.

import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';
import {
  isFunction,
  isInexactOperand,
} from '../../../src/compute-engine/boxed-expression/type-guards';
import { MachineNumericValue } from '../../../src/compute-engine/numeric-value/machine-numeric-value';
import { executeEpsil } from '../../../src/epsil';
import {
  orderAnswer,
  type KindCompareAnswer,
} from '../../../src/compute-engine/boxed-expression/kind-compare';

type Json = MathJsonExpression;

const ce = new ComputeEngine();

const E = (lo: Json, hi?: Json): Json =>
  hi === undefined ? ['Enclosure', lo] : ['Enclosure', lo, hi];

/** `x` built with `ce.function()` from operands boxed one by one. */
function viaFunction(engine: ComputeEngine, x: Json): Expression {
  if (Array.isArray(x) && typeof x[0] === 'string')
    return engine.function(
      x[0],
      (x.slice(1) as Json[]).map((op) => viaFunction(engine, op))
    );
  return engine.box(x);
}

type Route = 'function' | 'box' | 'parse';
const ROUTES: Route[] = ['function', 'box', 'parse'];

/** `x` on the route `route`. The parse route reads the LaTeX of `x` boxed
 * raw, or `latex` when it is given. */
function onRoute(
  route: Route,
  x: Json,
  latex?: string,
  engine: ComputeEngine = ce
): Expression {
  if (route === 'function') return viaFunction(engine, x);
  if (route === 'box') return engine.box(x);
  return engine.parse(latex ?? engine.box(x, { form: 'raw' }).latex);
}

/** The error code of the first `Error` operand of `x`, or `undefined`. */
function errorCode(x: Expression): string | undefined {
  if (x.operator === 'Error') {
    const code = x.ops?.[0];
    if (code?.operator === 'ErrorCode') return code.ops?.[0]?.string;
    return code?.string;
  }
  for (const op of x.ops ?? []) {
    const c = errorCode(op);
    if (c !== undefined) return c;
  }
  return undefined;
}

/** A row whose value is the indeterminate value is checked with `isNaN`. */
const INDETERMINATE = 'indeterminate';

function expectValue(x: Expression, expected: string): void {
  const v = x.evaluate();
  if (expected === INDETERMINATE) expect(v.isNaN).toBe(true);
  else expect(v.symbol ?? v.toString()).toBe(expected);
}

describe('THE KIND TYPE `enclosure`', () => {
  test('an enclosure is typed `enclosure`', () => {
    expect(ce.box(E(0, 1)).type.toString()).toBe('enclosure');
    expect(ce.box(E(0, 1)).evaluate().type.toString()).toBe('enclosure');
  });

  test('`enclosure` is a subtype of `value`, disjoint from the numbers and the sets', () => {
    expect(ce.type('enclosure').matches('value')).toBe(true);
    expect(ce.type('enclosure').matches('real')).toBe(false);
    expect(ce.type('enclosure').matches('number')).toBe(false);
    expect(ce.type('real').matches('enclosure')).toBe(false);
    expect(ce.type('enclosure').matches('set<real>')).toBe(false);
  });

  test('the type `enclosure` round-trips through the type parser', () => {
    expect(ce.type('enclosure | nan').toString()).toBe('enclosure | nan');
    expect(ce.type('list<enclosure>').toString()).toBe('list<enclosure>');
  });

  test('LaTeX: `\\mathrm{Enclosure}(a, b)` round trip, `\\operatorname` parses', () => {
    expect(ce.box(E(0, 1)).latex).toBe('\\operatorname{Enclosure}(0, 1)');
    expect(ce.parse('\\operatorname{Enclosure}(0, 1)').json).toEqual([
      'Enclosure',
      0,
      1,
    ]);
    expect(ce.parse('\\operatorname{Enclosure}(0, 1)').json).toEqual([
      'Enclosure',
      0,
      1,
    ]);
  });
});

describe('THE VALUE', () => {
  const ROWS: [string, Json, string][] = [
    ['Enclosure(2, 1)', E(2, 1), 'Enclosure(1, 2)'],
    ['Enclosure(3)', E(3), 'Enclosure(3, 3)'],
    ['Enclosure(-oo, 0)', E('NegativeInfinity', 0), 'Enclosure(-oo, 0)'],
    ['Enclosure(Interval(0, 1))', E(['Interval', 0, 1]), 'Enclosure(0, 1)'],
    [
      'Enclosure(Interval(0, +oo))',
      E(['Interval', 0, 'PositiveInfinity']),
      'Enclosure(0, +oo)',
    ],
    [
      'Enclosure(Interval(Open(0), Open(1)))',
      E(['Interval', ['Open', 0], ['Open', 1]]),
      'Enclosure(0, 1)',
    ],
    ['Enclosure(Interval(2, 1))', E(['Interval', 2, 1]), INDETERMINATE],
    [
      'Enclosure(Interval(Open(1), Open(1)))',
      E(['Interval', ['Open', 1], ['Open', 1]]),
      INDETERMINATE,
    ],
    ['Enclosure(NaN, 2)', E('NaN', 2), INDETERMINATE],
    [
      'Enclosure(+oo, +oo)',
      E('PositiveInfinity', 'PositiveInfinity'),
      INDETERMINATE,
    ],
  ];
  for (const route of ROUTES)
    test.each(ROWS)(`${route}: %s`, (_, x, expected) =>
      expectValue(onRoute(route, x), expected)
    );

  test('the canonical form orders the endpoints', () => {
    for (const route of ROUTES)
      expect(onRoute(route, E(2, 1)).toString()).toBe('Enclosure(1, 2)');
  });

  test('an exact empty set is `NaN`', () => {
    expect(ce.box(E(['Interval', 2, 1])).evaluate().isNaN).toBe(true);
  });

  test('a pair of endpoints whose order is not decided is kept as written', () => {
    const x = ce.box(E(['Sin', ['Power', 10, 600]], 0));
    expect(x.operator).toBe('Enclosure');
    expect(x.op1.operator).toBe('Sin');
    expect(x.op2.isSame(0)).toBe(true);
  });

  test('an endpoint of class 2 and a float are ordered numerically', () => {
    for (const route of ROUTES)
      expect(onRoute(route, E('Pi', 3.5)).toString()).toBe(
        'Enclosure(pi, 3.5)'
      );
    expect(ce.box(E('Pi', 3.1)).toString()).toBe('Enclosure(3.1, pi)');
  });

  const REFUSED: [string, Json][] = [
    ['Enclosure(Interval(0, 1), 2)', E(['Interval', 0, 1], 2)],
    ['Enclosure(i, 2)', E('ImaginaryUnit', 2)],
    ['Enclosure(~oo, 2)', E('ComplexInfinity', 2)],
    ['Enclosure(Measurement(1, 0.1), 2)', E(['Measurement', 1, 0.1], 2)],
    ['Enclosure(Enclosure(0, 1), 2)', E(E(0, 1), 2)],
    ['Enclosure("a", 2)', E("'a'", 2)],
    ['Enclosure(Set(1, 2))', E(['Set', 1, 2])],
  ];
  for (const route of ROUTES)
    test.each(REFUSED)(
      `${route}: %s is incompatible-type at boxing`,
      (_, x) => {
        const boxed = onRoute(route, x);
        expect(errorCode(boxed)).toBe('incompatible-type');
        expect(boxed.isValid).toBe(false);
      }
    );

  test('`Enclosure(a, 2)` orders again after the substitution of `a`', () => {
    const ce2 = new ComputeEngine();
    for (const route of ROUTES) {
      const sum = onRoute(route, ['Add', E('a', 2), 1], undefined, ce2);
      // Before the assignment, the endpoint `a` is of class 3: the sum stays.
      const before = sum.evaluate();
      expect(before.operator).toBe('Add');
      expect(before.toString()).toBe('Enclosure(a, 2) + 1');
    }
    ce2.assign('a', 3);
    for (const route of ROUTES)
      expect(
        onRoute(route, E('a', 2), undefined, ce2).evaluate().toString()
      ).toBe('Enclosure(2, 3)');
  });

  test('`Enclosure(Interval(a, 2))` with `a := 3` is the empty set', () => {
    const ce2 = new ComputeEngine();
    const xs = ROUTES.map((route) =>
      onRoute(route, E(['Interval', 'a', 2]), undefined, ce2)
    );
    ce2.assign('a', 3);
    for (const x of xs) expect(x.evaluate().isNaN).toBe(true);
  });

  test('a symbol typed as a set is read at evaluation', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('S', 'set<real>');
    const x = ce2.box(E('S'));
    expect(x.isValid).toBe(true);
    ce2.assign('S', ce2.box(['Interval', 0, 1]));
    expect(x.evaluate().toString()).toBe('Enclosure(0, 1)');
    ce2.assign('S', ce2.box(['Set', 1, 2]));
    expect(errorCode(x.evaluate())).toBe('incompatible-type');
  });

  test('an endpoint whose value is a kind value is incompatible-type at evaluation', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('v', 'value');
    const x = ce2.box(E('v', 2));
    ce2.assign('v', ce2.box(['Measurement', 1, 0.1]));
    expect(errorCode(x.evaluate())).toBe('incompatible-type');
  });

  test('`Enclosure(f(1), 2) + 1` stays a sum (no numeric value: class 3)', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('f', '(real) -> real');
    for (const route of ROUTES) {
      const v = onRoute(route, ['Add', E(['f', 1], 2), 1], undefined, ce2);
      expect(v.evaluate().operator).toBe('Add');
    }
  });

  test('the asynchronous route gives the values of the synchronous route', async () => {
    const ce2 = new ComputeEngine();
    const xs = [E('a', 2), E(['Interval', 'a', 2]), ['Add', E('a', 2), 1]];
    const boxed = xs.map((x) => ce2.box(x));
    ce2.assign('a', 3);
    const values = await Promise.all(boxed.map((x) => x.evaluateAsync()));
    expect(values[0].toString()).toBe('Enclosure(2, 3)');
    expect(values[1].isNaN).toBe(true);
    expect(values[2].toString()).toBe('Enclosure(3, 4)');
  });

  test('`.N()` converts the endpoints outward to doubles', () => {
    for (const route of ROUTES) {
      const pi = onRoute(route, E(0, 'Pi')).N();
      expect(pi.op1.re).toBe(0);
      // The smallest double above π.
      expect(pi.op2.re).toBe(3.1415926535897936);
      const tenth = onRoute(route, E(0.1, 0.2)).N();
      expect(tenth.op1.re).toBe(0.09999999999999999);
      expect(tenth.op2.re).toBe(0.2);
    }
  });

  test('`.re` of an enclosure is `NaN`, `.N()` keeps the enclosure', () => {
    const x = ce.box(E(1, 2));
    expect(Number.isNaN(x.re)).toBe(true);
    expect(x.N().operator).toBe('Enclosure');
  });
});

describe('THE ARITHMETIC HOOKS', () => {
  const ROWS: [string, Json, string][] = [
    [
      'Enclosure(0, 1) + Enclosure(1/3, 2)',
      ['Add', E(0, 1), E(['Rational', 1, 3], 2)],
      'Enclosure(1/3, 3)',
    ],
    ['Enclosure(0, 1) + 2', ['Add', E(0, 1), 2], 'Enclosure(2, 3)'],
    [
      'Sin(Enclosure(0, 1)) + 1',
      ['Add', ['Sin', E(0, 1)], 1],
      'Enclosure(1, 1 + sin(1))',
    ],
    ['-Enclosure(1, 2)', ['Negate', E(1, 2)], 'Enclosure(-2, -1)'],
    [
      'Enclosure(1, 2) - Enclosure(1, 2)',
      ['Subtract', E(1, 2), E(1, 2)],
      'Enclosure(-1, 1)',
    ],
    [
      'Enclosure(-1, 2) * Enclosure(3, 4)',
      ['Multiply', E(-1, 2), E(3, 4)],
      'Enclosure(-4, 8)',
    ],
    [
      'Enclosure(0, +oo) * Enclosure(0, 1)',
      ['Multiply', E(0, 'PositiveInfinity'), E(0, 1)],
      'Enclosure(0, +oo)',
    ],
    [
      'Enclosure(1, 2) / Enclosure(4, 8)',
      ['Divide', E(1, 2), E(4, 8)],
      'Enclosure(1/8, 1/2)',
    ],
    ['1 / Enclosure(0, 1)', ['Divide', 1, E(0, 1)], 'Enclosure(1, +oo)'],
    ['1 / Enclosure(-1, 1)', ['Divide', 1, E(-1, 1)], 'Enclosure(-oo, +oo)'],
    ['1 / Enclosure(0, 0)', ['Divide', 1, E(0, 0)], INDETERMINATE],
    [
      'Enclosure(0, 1) + +oo',
      ['Add', E(0, 1), 'PositiveInfinity'],
      INDETERMINATE,
    ],
    [
      'Enclosure(-oo, 0) + +oo',
      ['Add', E('NegativeInfinity', 0), 'PositiveInfinity'],
      INDETERMINATE,
    ],
    [
      'Enclosure(0, 1) - 1/3',
      ['Subtract', E(0, 1), ['Rational', 1, 3]],
      'Enclosure(-1/3, 2/3)',
    ],
    ['Enclosure(0, 1) + Pi', ['Add', E(0, 1), 'Pi'], 'Enclosure(pi, 1 + pi)'],
  ];
  for (const route of ROUTES)
    test.each(ROWS)(`${route}: %s`, (_, x, expected) =>
      expectValue(onRoute(route, x), expected)
    );

  test('`Enclosure(Sin(10^600), 0) + 1` has float endpoints, ordered, and is not exact', () => {
    for (const route of ROUTES) {
      const v = onRoute(route, [
        'Add',
        E(['Sin', ['Power', 10, 600]], 0),
        1,
      ]).evaluate();
      expect(v.operator).toBe('Enclosure');
      expect(v.op1.re).toBeLessThan(v.op2.re);
      expect(v.op1.re).toBeLessThanOrEqual(1);
      expect(isInexactOperand(v)).toBe(true);
    }
  });

  test('an exact enclosure is exact', () => {
    expect(isInexactOperand(ce.box(E(0, ['Sin', 1])).evaluate())).toBe(false);
    expect(isInexactOperand(ce.box(E(0, 0.5)).evaluate())).toBe(true);
  });

  test('a complex number, a value of another kind, a symbol stay beside the enclosure', () => {
    for (const route of ROUTES) {
      const i = onRoute(route, ['Add', E(0, 1), 'ImaginaryUnit']).evaluate();
      expect(i.operator).toBe('Add');
      const m = onRoute(route, [
        'Add',
        E(0, 1),
        ['Measurement', 1, ['Rational', 1, 10]],
      ]).evaluate();
      expect(m.operator).toBe('Add');
      expect(m.type.toString()).toBe('enclosure | measurement');
      const z = onRoute(route, ['Add', E(0, 1), 'z', 2]).evaluate();
      expect(z.toString()).toBe('z + Enclosure(2, 3)');
    }
  });

  test('a set beside an enclosure is incompatible-type at evaluation', () => {
    for (const route of ROUTES)
      expect(
        errorCode(
          onRoute(route, ['Add', E(0, 1), ['Interval', 0, 1]]).evaluate()
        )
      ).toBe('incompatible-type');
  });

  test('`simplify()` folds a sum of enclosures', () => {
    for (const route of ROUTES)
      expect(
        onRoute(route, ['Add', E(0, 1), E(1, 2)])
          .simplify()
          .toString()
      ).toBe('Enclosure(1, 3)');
  });

  test('the public methods use the hooks', () => {
    const a = ce.box(E(0, 1));
    const b = ce.box(E(1, 2));
    expect(a.add(b).toString()).toBe('Enclosure(1, 3)');
    expect(a.mul(b).toString()).toBe('Enclosure(0, 2)');
    expect(b.neg().evaluate().toString()).toBe('Enclosure(-2, -1)');
  });
});

describe('THE TYPES', () => {
  const ce2 = new ComputeEngine();
  ce2.declare('x', 'enclosure');
  ce2.declare('y', 'number');
  ce2.declare('r', 'real');
  const typeOf = (x: Json): string => ce2.box(x).type.toString();

  test('`x + 1` with `x: enclosure` is `enclosure`; with `y: number`, `enclosure | nan`', () => {
    expect(typeOf(['Add', 'x', 1])).toBe('enclosure');
    expect(typeOf(['Add', 'x', 'r'])).toBe('enclosure');
    expect(typeOf(['Multiply', 'x', 2])).toBe('enclosure');
    expect(typeOf(['Add', 'x', 'y'])).toBe('enclosure | nan');
  });

  test('`Divide`, `Power` and the domain-restricted functions may be `NaN`', () => {
    expect(typeOf(['Divide', 'x', 2])).toBe('enclosure | nan');
    expect(typeOf(['Power', 'x', 2])).toBe('enclosure | nan');
    expect(typeOf(['Ln', 'x'])).toBe('enclosure | nan');
    expect(typeOf(['Tan', 'x'])).toBe('enclosure | nan');
  });

  test('the image of `Sin`, `Abs` is an enclosure', () => {
    expect(typeOf(['Sin', 'x'])).toBe('enclosure');
    expect(typeOf(['Abs', 'x'])).toBe('enclosure');
  });

  // The exact type: a type without `nan` would not hold the value `NaN`.
  test('an operand that may be `NaN` is admitted, and its image may be `NaN` (CE-3906)', () => {
    const engine = new ComputeEngine();
    engine.declare('u', 'enclosure | nan');
    for (const f of ['Sin', 'Abs', 'Gamma', 'Floor', 'Sign', 'Ln']) {
      const call = engine.box([f, 'u']);
      expect([f, call.isValid, call.type.toString()]).toEqual([
        f,
        true,
        'enclosure | nan',
      ]);
    }
    expect(engine.box(['Cos', ['Sin', ['Divide', 'u', 2]]]).isValid).toBe(true);
    engine.assign('u', engine.box(E(1, 2)));
    expect(engine.box(['Sin', 'u']).evaluate().toString()).toBe(
      'Enclosure(sin(1), 1)'
    );
    engine.assign('u', engine.box('NaN'));
    expect(engine.box(['Sin', 'u']).evaluate().toString()).toBe('NaN');
  });

  test('a function of a real number refuses `enclosure | imaginary` (CE-4009)', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'enclosure | imaginary');
    ce.declare('z', 'imaginary');
    const fy = ce.box(['Floor', 'y']);
    const fz = ce.box(['Floor', 'z']);
    expect([fy.isValid, String(fy.type), fz.isValid]).toEqual([
      false,
      'error',
      false,
    ]);
  });

  test('the numbers beside an enclosure are read as a plain number operand is (CE-4009)', () => {
    const engine = new ComputeEngine();
    const isValid = (f: string, type: string): boolean => {
      const name = `n_${type.replace(/\W+/g, '_')}`;
      if (engine.lookupDefinition(name) === undefined)
        engine.declare(name, type);
      return engine.box([f, name]).isValid;
    };
    for (const type of ['enclosure | imaginary', 'enclosure | imaginary | nan'])
      expect([type, isValid('Haversine', type)]).toEqual([type, false]);
    // The numbers can be a real number, or are `NaN` or an infinity.
    for (const type of [
      'enclosure | complex',
      'enclosure | real | imaginary',
      'enclosure | nan | infinity',
    ])
      expect([type, isValid('Haversine', type)]).toEqual([type, true]);
    // `Sin` takes a complex number.
    expect(isValid('Sin', 'enclosure | imaginary')).toBe(true);
    // The enclosure stays in the type.
    engine.declare('w', 'enclosure | real | imaginary');
    expect(
      engine.type('enclosure').matches(engine.box(['Floor', 'w']).type)
    ).toBe(true);
  });

  test('a list of enclosures and imaginary numbers is accepted as a list of imaginary numbers is, and its type keeps the enclosures (CE-4009)', () => {
    const engine = new ComputeEngine();
    engine.declare('L', 'list<enclosure | imaginary>');
    engine.declare('M', 'list<imaginary>');
    expect(engine.box(['Haversine', 'M']).isValid).toBe(true);
    const enclosures = engine.type('list<enclosure>');
    const calls: Json[] = [
      ['Haversine', 'L'],
      ['Floor', 'L'],
      ['Map', 'Floor', 'L'],
      ['Map', ['Function', ['Floor', 'x'], 'x'], 'L'],
    ];
    for (const x of calls) {
      const call = engine.box(x);
      expect(call.isValid).toBe(true);
      // The value below has an enclosure in it, so the type must have one.
      expect([x, enclosures.matches(call.type)]).toEqual([x, true]);
    }
    engine.assign('L', engine.box(['List', E(1, 2), ['Complex', 0, 1]]));
    const value = engine.box(['Floor', 'L']).evaluate();
    if (!isFunction(value)) throw new Error('expected a list');
    expect(value.ops[0].toString()).toBe('Enclosure(1, 2)');
    expect(value.ops[1].operator).toBe('Error');
  });

  test('`Sin` of an enclosure divided by a number, beside a function that calls `enclosure` (CE-3906)', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `function point(a) { enclosure(a, a) }
let tiny = N(enclosure(1 / 10^8))
sin(tiny / 2)`
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe(
      'Enclosure(4.9999999999999985e-9, 5.000000000000001e-9)'
    );
  });

  test('a list with a cell that may be `NaN` keeps the enclosure in its type', () => {
    const engine = new ComputeEngine();
    engine.declare('L', 'list<enclosure | nan>');
    engine.declare('C', 'indexed_collection<enclosure | nan>');
    for (const call of [
      ['Sin', 'L'],
      ['Floor', 'L'],
      ['Floor', 'C'],
      ['Mod', 'L', 2],
    ])
      expect(engine.box(call as Json).type.toString()).toBe(
        'list<enclosure | nan>'
      );
  });

  // The handler reads numbers: it must not receive an enclosure at `real`.
  test('an overload set does not call its handler with an enclosure at a `real` parameter (CE-3906)', () => {
    const engine = new ComputeEngine();
    const evaluate = jest.fn(() => engine.number(-7));
    engine.declare('F', {
      signature: '((real, real) -> real) & ((string) -> boolean)',
      evaluate,
    });
    engine.declare('B', {
      signature: '((broadcastable<real>) -> real) & ((string) -> boolean)',
      evaluate,
    });
    engine.declare('r', 'real');
    engine.declare('n', 'number');
    engine.declare('v', 'value');
    // The second operand has no value, and its type does not decide the arm.
    for (const call of [
      ['F', E(1, 2), 'n'],
      ['F', E(1, 2), 'v'],
      ['F', E(1, 2), ['Sqrt', 'r']],
      ['B', ['List', E(1, 2), 'NaN']],
    ]) {
      const expr = engine.box(call as Json);
      expect(expr.isValid).toBe(true);
      expect(expr.evaluate().operator).toBe(call[0]);
      expect(expr.N().operator).toBe(call[0]);
    }
    expect(evaluate).not.toHaveBeenCalled();
  });

  test('a value that an arm takes by its type goes to the handler', () => {
    const engine = new ComputeEngine();
    const evaluate = jest.fn(() => engine.True);
    engine.declare('F', {
      signature: '((real) -> string) & ((enclosure) -> boolean)',
      evaluate,
    });
    engine.declare('u', 'enclosure | nan');
    engine.assign('u', engine.box(E(1, 2)));
    expect(engine.box(['F', 'u']).evaluate().toString()).toBe('True');
    expect(evaluate).toHaveBeenCalledTimes(1);
  });

  test('a parameter that is a type variable gives the call a type', () => {
    expect(typeOf(['Conjugate', 'x'])).toBe('enclosure | nan');
    expect(typeOf(['BaseForm', 'x'])).toBe('enclosure | nan');
    expect(typeOf(['Remainder', 'x', 2])).toBe('enclosure | nan');
  });

  test('the extrema: `enclosure`, or with the arms of an infinite operand', () => {
    expect(typeOf(['Max', 'x', 3])).toBe('enclosure');
    expect(typeOf(['Max', 'x', 'y'])).toBe('enclosure | nan | signed_infinity');
    expect(typeOf(['ElementMin', 'x', 3])).toBe('enclosure');
    expect(typeOf(['Clamp', 'x', 0, 1])).toBe('enclosure');
  });

  test('`Sin([Enclosure(0, 1), 2])` is a list of an enclosure and a real', () => {
    for (const route of ROUTES) {
      const v = onRoute(route, ['Sin', ['List', E(0, 1), 2]]).evaluate();
      expect(v.toString()).toBe('[Enclosure(0, sin(1)),sin(2)]');
      expect(v.type.toString()).toBe('list<enclosure | real^2>');
    }
  });
});

describe('THE ORDER: `compare`, `eq`, `extremum`', () => {
  const ROWS: [string, Json, string][] = [
    ['Enclosure(0, 1) < Enclosure(2, 3)', ['Less', E(0, 1), E(2, 3)], 'True'],
    ['Enclosure(0, 1) < +oo', ['Less', E(0, 1), 'PositiveInfinity'], 'True'],
    [
      'Enclosure(0, +oo) <= +oo',
      ['LessEqual', E(0, 'PositiveInfinity'), 'PositiveInfinity'],
      'True',
    ],
    [
      'Enclosure(0, 2) < Enclosure(1, 3)',
      ['Less', E(0, 2), E(1, 3)],
      'Enclosure(0, 2) < Enclosure(1, 3)',
    ],
    [
      'Enclosure(0, 1) <= Enclosure(1, 2)',
      ['LessEqual', E(0, 1), E(1, 2)],
      'True',
    ],
    [
      'Enclosure(0, 1) > Enclosure(1, 2)',
      ['Greater', E(0, 1), E(1, 2)],
      'False',
    ],
    [
      'Enclosure(0, 1) < Enclosure(1, 2)',
      ['Less', E(0, 1), E(1, 2)],
      'Enclosure(0, 1) < Enclosure(1, 2)',
    ],
    [
      'Enclosure(1, 1) <= Enclosure(1, 2)',
      ['LessEqual', E(1, 1), E(1, 2)],
      'True',
    ],
    [
      'Enclosure(1, 2) >= Enclosure(0, 1)',
      ['GreaterEqual', E(1, 2), E(0, 1)],
      'True',
    ],
    [
      'Enclosure(0, 1) >= Enclosure(1, 2)',
      ['GreaterEqual', E(0, 1), E(1, 2)],
      'Enclosure(1, 2) <= Enclosure(0, 1)',
    ],
    ['Enclosure(1, 1) = 1', ['Equal', E(1, 1), 1], 'True'],
    [
      'Enclosure(0, 2) = Enclosure(1, 3)',
      ['Equal', E(0, 2), E(1, 3)],
      'Enclosure(0, 2) == Enclosure(1, 3)',
    ],
    ['Enclosure(0, 1) = Enclosure(2, 3)', ['Equal', E(0, 1), E(2, 3)], 'False'],
    ['Enclosure(0, 1) = Enclosure(0, 1)', ['Equal', E(0, 1), E(0, 1)], 'True'],
    [
      'LessEqual(Enclosure(0, 1), Enclosure(1, 2), Enclosure(2, 3))',
      ['LessEqual', E(0, 1), E(1, 2), E(2, 3)],
      'True',
    ],
    [
      'Max(Enclosure(0, 1), Enclosure(2, 3))',
      ['Max', E(0, 1), E(2, 3)],
      'Enclosure(2, 3)',
    ],
    [
      'Max(Enclosure(0, 2), Enclosure(1, 3))',
      ['Max', E(0, 2), E(1, 3)],
      'Enclosure(1, 3)',
    ],
    [
      'Max([Enclosure(0, 2), Enclosure(1, 3)])',
      ['Max', ['List', E(0, 2), E(1, 3)]],
      'Enclosure(1, 3)',
    ],
    [
      'ElementMax(Enclosure(0, 2), Enclosure(1, 3))',
      ['ElementMax', E(0, 2), E(1, 3)],
      'Enclosure(1, 3)',
    ],
    [
      'Min(Enclosure(0, 2), Enclosure(1, 3))',
      ['Min', E(0, 2), E(1, 3)],
      'Enclosure(0, 2)',
    ],
    ['Max(Enclosure(0, 1), +oo)', ['Max', E(0, 1), 'PositiveInfinity'], '+oo'],
    [
      'Min(Enclosure(0, 1), +oo)',
      ['Min', E(0, 1), 'PositiveInfinity'],
      'Enclosure(0, 1)',
    ],
    [
      'Clamp(Enclosure(0, 1), -oo, +oo)',
      ['Clamp', E(0, 1), 'NegativeInfinity', 'PositiveInfinity'],
      'Enclosure(0, 1)',
    ],
    [
      'Clamp(Enclosure(0, 5), 1, 3)',
      ['Clamp', E(0, 5), 1, 3],
      'Enclosure(1, 3)',
    ],
    ['Max(Enclosure(0, 1), 3)', ['Max', E(0, 1), 3], 'Enclosure(3, 3)'],
    ['Max(Enclosure(0, 1), NaN)', ['Max', E(0, 1), 'NaN'], 'NaN'],
  ];
  for (const route of ROUTES)
    test.each(ROWS)(`${route}: %s`, (_, x, expected) =>
      expectValue(onRoute(route, x), expected)
    );

  test('`.is()`: two points within the tolerance', () => {
    expect(ce.box(E(1, 1)).is(1.05, 0.1)).toBe(true);
    expect(ce.box(E(1, 1)).is(1.05)).toBe(false);
    expect(ce.box(E(1, 1)).is(1)).toBe(true);
  });

  test('identical operands: `c <= c` is `True`, `c < c` is `False`', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('c', ce2.box(E(0, 1)));
    for (const route of ROUTES) {
      expect(
        onRoute(route, ['LessEqual', 'c', 'c'], undefined, ce2).evaluate()
          .symbol
      ).toBe('True');
      expect(
        onRoute(route, ['Less', 'c', 'c'], undefined, ce2).evaluate().symbol
      ).toBe('False');
    }
  });

  test('the comparison methods read `<=` and `>=` by the truth table', () => {
    const a = ce.box(E(0, 1));
    const b = ce.box(E(1, 2));
    expect(a.isLessEqual(b)).toBe(true);
    expect(a.isGreater(b)).toBe(false);
    expect(a.isLess(b)).toBeUndefined();
    expect(a.isGreaterEqual(b)).toBeUndefined();
    expect(b.isGreaterEqual(a)).toBe(true);
    expect(b.isLess(a)).toBe(false);
  });

  test('`Sort` needs a total order: two enclosures that touch stay unsorted', () => {
    expect(
      ce
        .box(['Sort', ['List', E(2, 3), E(0, 1)]])
        .evaluate()
        .toString()
    ).toBe('[Enclosure(0, 1),Enclosure(2, 3)]');
    expect(
      ce.box(['Sort', ['List', E(1, 2), E(0, 1)]]).evaluate().operator
    ).toBe('Sort');
  });

  test('`x + Max(x, +oo)` with `x` an enclosure is indeterminate', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('x', 'enclosure');
    ce2.assign('x', ce2.box(E(0, 1)));
    for (const route of ROUTES)
      expect(
        onRoute(
          route,
          ['Add', 'x', ['Max', 'x', 'PositiveInfinity']],
          undefined,
          ce2
        ).evaluate().isNaN
      ).toBe(true);
  });

  test('`orderAnswer()`: the truth table of `<=` and `>=`', () => {
    const table: [KindCompareAnswer, (boolean | undefined)[]][] = [
      // Less, LessEqual, Greater, GreaterEqual
      [-1, [true, true, false, false]],
      [0, [false, true, false, true]],
      [1, [false, false, true, true]],
      ['<=', [undefined, true, false, undefined]],
      ['>=', [false, undefined, undefined, true]],
      ['unordered', [false, false, false, false]],
      ['incomparable', [undefined, undefined, undefined, undefined]],
    ];
    for (const [answer, verdicts] of table)
      expect(
        (['Less', 'LessEqual', 'Greater', 'GreaterEqual'] as const).map((r) =>
          orderAnswer(answer, r)
        )
      ).toEqual(verdicts);
    expect(orderAnswer('<=', 'order')).toBe('<=');
    expect(orderAnswer(-1, 'order')).toBe('<');
    expect(orderAnswer('<=', 'total')).toBeUndefined();
    expect(orderAnswer(1, 'total')).toBe(1);
  });
});

describe('COLLECTIONS', () => {
  const ROWS: [string, Json, string][] = [
    [
      'Sum([Enclosure(0, 1), Enclosure(1, 2), 3])',
      ['Sum', ['List', E(0, 1), E(1, 2), 3]],
      'Enclosure(4, 6)',
    ],
    [
      'Product([Enclosure(0, 1), Enclosure(1, 2), 3])',
      ['Product', ['List', E(0, 1), E(1, 2), 3]],
      'Enclosure(0, 6)',
    ],
    [
      'Mean([Enclosure(0, 1), Enclosure(1, 2), 3])',
      ['Mean', ['List', E(0, 1), E(1, 2), 3]],
      'Enclosure(4/3, 2)',
    ],
    [
      'Mean([Enclosure(0, 1), +oo])',
      ['Mean', ['List', E(0, 1), 'PositiveInfinity']],
      INDETERMINATE,
    ],
  ];
  for (const route of ROUTES)
    test.each(ROWS)(`${route}: %s`, (_, x, expected) =>
      expectValue(onRoute(route, x), expected)
    );

  test('`Median` of enclosures stays unevaluated', () => {
    for (const route of ROUTES)
      expect(
        onRoute(route, ['Median', ['List', E(0, 1), E(1, 2), 3]]).evaluate()
          .operator
      ).toBe('Median');
  });

  test('`Sum([])` is `0`', () => {
    expect(
      ce
        .box(['Sum', ['List']])
        .evaluate()
        .toString()
    ).toBe('0');
  });
});

describe('`Measurement` AND `Quantity` REFUSE AN ENCLOSURE', () => {
  for (const route of ROUTES) {
    test(`${route}: at boxing`, () => {
      expect(errorCode(onRoute(route, ['Measurement', E(0, 1), 0.1]))).toBe(
        'incompatible-type'
      );
      expect(errorCode(onRoute(route, ['Quantity', E(0, 1), 'm']))).toBe(
        'incompatible-type'
      );
    });
  }

  test('at evaluation, when a symbol is assigned an enclosure after boxing', async () => {
    const ce2 = new ComputeEngine();
    ce2.declare('v', 'value');
    const m = ce2.box(['Measurement', 'v', 0.1]);
    const q = ce2.box(['Quantity', 'v', 'm']);
    ce2.assign('v', ce2.box(E(0, 1)));
    expect(errorCode(m.evaluate())).toBe('incompatible-type');
    expect(errorCode(q.evaluate())).toBe('incompatible-type');
    expect(errorCode(await m.evaluateAsync())).toBe('incompatible-type');
    expect(errorCode(await q.evaluateAsync())).toBe('incompatible-type');
  });

  test('a set operand of `Measurement` is not changed', () => {
    expect(
      errorCode(ce.box(['Measurement', ['Interval', 0, 1], 0.1]))
    ).toBeUndefined();
  });
});

describe('THE SET `Interval` IS NOT CHANGED', () => {
  test('`Abs` of a set is its cardinality', () => {
    for (const route of ROUTES)
      expect(
        onRoute(route, ['Abs', ['Interval', -1, 2]])
          .evaluate()
          .toString()
      ).toBe('+oo');
  });
});

describe('A SETTING OF THE ENGINE CHANGES THE VALUE OF AN ENDPOINT', () => {
  // The numeric value of an endpoint (`Sin(1)`) depends on the angular
  // unit, so a value read from it is computed again when the unit changes,
  // also for one endpoint object shared by two enclosures.
  test('the angular unit', () => {
    const ce2 = new ComputeEngine();
    ce2.angularUnit = 'deg';
    const s = ce2.box(['Sin', 1]);
    // sin 1° ≈ 0.017
    expect(ce2.function('Enclosure', [ce2.Zero, s]).isLess(0.5)).toBe(true);
    expect(ce2.function('Enclosure', [s, ce2.One]).isGreater(0.5)).toBe(
      undefined
    );
    ce2.angularUnit = 'rad';
    // sin 1 ≈ 0.84
    expect(ce2.function('Enclosure', [ce2.Zero, s]).isLess(0.5)).toBe(
      undefined
    );
    expect(ce2.function('Enclosure', [s, ce2.One]).isGreater(0.5)).toBe(true);
    const [lo, hi] = [
      ce2.function('Enclosure', [s, s]).N().op1.re,
      ce2.function('Enclosure', [s, s]).N().op2.re,
    ];
    expect(lo).toBeLessThanOrEqual(Math.sin(1));
    expect(hi).toBeGreaterThanOrEqual(Math.sin(1));
    expect(hi - lo).toBeLessThan(1e-15);
  });

  test('the precision', () => {
    const ce2 = new ComputeEngine();
    const defaultPrecision = ce2.precision;
    const third = ce2.box(['Rational', 1, 3]);
    const check = () => {
      const e = ce2.function('Enclosure', [third, third]);
      expect(e.isGreater(0.3)).toBe(true);
      expect(e.isLess(0.4)).toBe(true);
      const v = e.N();
      expect(v.op1.re).toBeLessThanOrEqual(1 / 3);
      expect(v.op2.re).toBeGreaterThanOrEqual(1 / 3);
    };
    try {
      check();
      ce2.precision = 50;
      check();
    } finally {
      ce2.precision = defaultPrecision;
    }
  });
});

// The accessors, the hull, the intersection and the containment
// (`EnclosureLower`, …, `enclosure.ts`; `enclosureContains()`,
// `enclosure-arithmetic.ts`). The rounded values were checked against exact
// fractions and `mpmath` (`N(Enclosure(1/10))` has a width of exactly
// 2^-56; the double above π is 3.1415926535897936).
describe('THE ACCESSORS, THE HULL AND THE INTERSECTION', () => {
  const ev = (x: Json): string => ce.box(x).evaluate().toString();
  const N = (x: Json): string => ce.box(x).N().toString();

  test('an endpoint is returned as it is stored', () => {
    expect(ev(['EnclosureLower', E(2, 1)])).toBe('1');
    expect(ev(['EnclosureUpper', E(['Rational', 1, 3], 2)])).toBe('2');
    expect(ev(['EnclosureUpper', E(0, 'Pi')])).toBe('pi');
    expect(ev(['EnclosureLower', E('NegativeInfinity', 3)])).toBe('-oo');
  });

  test('the width and the midpoint are exact for exact endpoints', () => {
    expect(ev(['EnclosureWidth', E(['Rational', 1, 3], 2)])).toBe('5/3');
    expect(ev(['EnclosureMidpoint', E(1, 2)])).toBe('3/2');
    expect(ev(['EnclosureWidth', E(0, 'Pi')])).toBe('pi');
    expect(ev(['EnclosureMidpoint', E(0, 'Pi')])).toBe('1/2 * pi');
  });

  test('a real number is the point enclosure', () => {
    expect(ev(['EnclosureLower', 3])).toBe('3');
    expect(ev(['EnclosureWidth', 3])).toBe('0');
    expect(ev(['EnclosureMidpoint', 3])).toBe('3');
    expect(ev(['EnclosureHull', 1, 3])).toBe('Enclosure(1, 3)');
  });

  test('an unbounded enclosure', () => {
    expect(ev(['EnclosureWidth', E(1, 'PositiveInfinity')])).toBe('+oo');
    // A point inside, as IEEE 1788 and Julia's `mid` give it.
    expect(
      ev(['EnclosureMidpoint', E('NegativeInfinity', 'PositiveInfinity')])
    ).toBe('0');
    expect(ev(['EnclosureMidpoint', E(1, 'PositiveInfinity')])).toBe(
      '1.7976931348623157e+308'
    );
    expect(ev(['EnclosureMidpoint', E('NegativeInfinity', 1)])).toBe(
      '-1.7976931348623157e+308'
    );
    // A finite endpoint beyond the largest double is the point inside.
    expect(
      ev([
        'EnclosureMidpoint',
        E('NegativeInfinity', ['Negate', ['Power', 10, 400]]),
      ])
    ).toBe('-1e+400');
  });

  test('machine endpoints: the width is rounded upward', () => {
    const tenth = ce.box(['EnclosureWidth', ['N', E(['Rational', 1, 10])]]);
    expect(tenth.evaluate().re).toBe(2 ** -56);
    expect(N(['EnclosureLower', E(0, 'Pi')])).toBe('0');
    expect(N(['EnclosureUpper', E(0, 'Pi')])).toBe('3.1415926535897936');
    expect(N(['EnclosureWidth', E(0, 'Pi')])).toBe('3.1415926535897936');
    expect(N(['EnclosureMidpoint', E(0, 'Pi')])).toBe('1.5707963267948968');
    const s = ['Sin', E(0, 1)] as Json;
    expect(N(['EnclosureUpper', s])).toBe('0.8414709848078966');
    expect(N(['EnclosureMidpoint', s])).toBe('0.4207354924039483');
    // Decimal endpoints are read as written: 1.4 - 1.2 is 1/5, rounded up.
    const w = ce.box(['EnclosureWidth', E(1.2, 1.4)]).evaluate();
    expect(w.re).toBe(0.2);
    expect(ev(['EnclosureMidpoint', E(1.2, 1.4)])).toBe('1.3');
  });

  test('the hull and the intersection', () => {
    expect(ev(['EnclosureHull', E(0, 1), E(3, 4)])).toBe('Enclosure(0, 4)');
    expect(ev(['EnclosureHull', E(0, 1), E(-1, ['Rational', 1, 2]), 5])).toBe(
      'Enclosure(-1, 5)'
    );
    expect(ev(['EnclosureIntersection', E(0, 2), E(1, 3)])).toBe(
      'Enclosure(1, 2)'
    );
    expect(ev(['EnclosureIntersection', E(0, 'Pi'), E(3, 4)])).toBe(
      'Enclosure(3, pi)'
    );
    // Two enclosures that touch give the point; disjoint ones, `NaN`.
    expect(ev(['EnclosureIntersection', E(0, 1), E(1, 2)])).toBe(
      'Enclosure(1, 1)'
    );
    expect(ev(['EnclosureIntersection', E(0, 1), E(2, 3)])).toBe('NaN');
    // Under `N`, the result is rounded outward as `N(Enclosure(…))` is.
    expect(N(['EnclosureHull', E(0, 'Pi'), 1])).toBe(
      'Enclosure(0, 3.1415926535897936)'
    );
  });

  test('an operand that is not known yet, or not an enclosure', () => {
    expect(ev(['EnclosureLower', 'x'])).toBe('EnclosureLower(x)');
    expect(ev(['EnclosureHull', 'x', E(0, 1)])).toBe(
      'EnclosureHull(x, Enclosure(0, 1))'
    );
    expect(ev(['EnclosureLower', 'PositiveInfinity'])).toBe('NaN');
    expect(errorCode(ce.box(['EnclosureLower', ['Quantity', 3, 'm']]))).toBe(
      'incompatible-type'
    );
    expect(errorCode(ce.box(['EnclosureLower', "'a'"]))).toBe(
      'incompatible-type'
    );
  });

  test('an operand whose value is not a number is a type error', () => {
    // Declared `any`: the type error comes from the value, not the type.
    const ce2 = new ComputeEngine();
    for (const v of ['s', 'l', 'b']) ce2.declare(v, 'any');
    ce2.assign('s', ce2.string('ab'));
    ce2.assign('l', ce2.box(['List', 1, 2]));
    ce2.assign('b', ce2.True);
    for (const v of ['s', 'l', 'b']) {
      expect(errorCode(ce2.box(['EnclosureWidth', v]).evaluate())).toBe(
        'incompatible-type'
      );
      expect(errorCode(ce2.box(['EnclosureHull', v, 1]).evaluate())).toBe(
        'incompatible-type'
      );
    }
  });

  test('the result types', () => {
    const t = (x: Json): string => ce.box(x).type.toString();
    expect(t(['EnclosureLower', E(0, 1)])).toBe('real | signed_infinity');
    expect(t(['EnclosureWidth', E(0, 1)])).toBe('real<0..> | signed_infinity');
    expect(t(['EnclosureMidpoint', E(0, 1)])).toBe('real');
    expect(t(['EnclosureHull', E(0, 1), 2])).toBe('enclosure');
    expect(t(['EnclosureIntersection', E(0, 1), 2])).toBe('enclosure | nan');
    expect(t(['EnclosureLower', 'x'])).toBe('nan | real | signed_infinity');
  });
});

describe('`Element` WITH AN ENCLOSURE', () => {
  const ev = (x: Json): string => ce.box(x).evaluate().toString();

  test('a real is in the enclosure when it is between the endpoints', () => {
    expect(ev(['Element', 1.5, E(1, 2)])).toBe('True');
    expect(ev(['Element', 3, E(1, 2)])).toBe('False');
    expect(ev(['Element', 2, E(1, 2)])).toBe('True');
    expect(ev(['Element', 'Pi', E(3, 4)])).toBe('True');
    expect(ev(['Element', 'Pi', E(0, 3)])).toBe('False');
    expect(ev(['NotElement', 3, E(1, 2)])).toBe('True');
    expect(ev(['Element', 'PositiveInfinity', E(1, 'PositiveInfinity')])).toBe(
      'False'
    );
  });

  test('an enclosure is in an enclosure when it is a part of it', () => {
    expect(ev(['Element', E(1.2, 1.4), E(1, 2)])).toBe('True');
    expect(ev(['Element', E(0, 1), E(0, 1)])).toBe('True');
    expect(ev(['Element', E(0, 3), E(1, 2)])).toBe('False');
  });

  test('a machine endpoint is compared by its exact value (CE-3904)', () => {
    // The upper endpoint of `N(Enclosure(14/15))` is the double above 14/15,
    // whose shortest decimal 0.9333333333333333 is below it.
    const x = ce.box(['N', E(['Rational', 14, 15])]).evaluate();
    expect(
      ce
        .function('Element', [ce.number([14, 15]), x])
        .evaluate()
        .toString()
    ).toBe('True');
  });

  test('an endpoint taken out of an enclosure is compared by its binary value (CE-3904)', () => {
    // The operands are boxed expressions: the MathJSON of a machine double is
    // a number, which `box()` reads as the decimal it spells.
    const cmp = (op: string, a: Expression, b: Expression): string =>
      ce.function(op, [a, b]).evaluate().toString();
    const x = ce.box(['N', E(['Rational', 14, 15])]).evaluate();
    const q = ce.number([14, 15]);
    // The upper endpoint is the double above 14/15, the lower one the double
    // below it, as an operand and through the accessors.
    const his = [x.ops![1], ce.box(['EnclosureUpper', x]).evaluate()];
    for (const hi of his) {
      expect(cmp('GreaterEqual', hi, q)).toBe('True');
      expect(cmp('Greater', hi, q)).toBe('True');
      expect(cmp('Less', hi, q)).toBe('False');
    }
    const los = [x.ops![0], ce.box(['EnclosureLower', x]).evaluate()];
    for (const lo of los) {
      expect(cmp('LessEqual', lo, q)).toBe('True');
      expect(cmp('Less', lo, q)).toBe('True');
    }
    // The endpoints of `N(Enclosure(1/10))` are one unit in the last place
    // apart: their difference and the width are 2^-56 exactly.
    const y = ce.box(['N', E(['Rational', 1, 10])]).evaluate();
    const ulp = ce.box(['Power', 2, -56]);
    expect(cmp('Equal', y.ops![1].sub(y.ops![0]).evaluate(), ulp)).toBe('True');
    expect(cmp('Equal', ce.box(['EnclosureWidth', y]).evaluate(), ulp)).toBe(
      'True'
    );
    // An exact operand that is not a rational: the endpoints of
    // `N(Enclosure(Pi))` are the doubles around π
    const pi = ce.box(['N', E('Pi')]).evaluate();
    expect(cmp('Less', pi.ops![0], ce.box('Pi'))).toBe('True');
    expect(cmp('Greater', pi.ops![1], ce.box('Pi'))).toBe('True');
    // A float literal is still the decimal it spells
    expect(cmp('Equal', ce.box(0.1), ce.number([1, 10]))).toBe('True');
  });

  test('every route orders a machine double and an exact value the same way (CE-3904)', () => {
    // For each pair `[x, y, order]`, the order of `x` and `y`: the operators,
    // the methods, `Max`, `Min` and `Sort` agree
    const endpoints = (x: Json) => ce.box(['N', E(x)]).evaluate().ops!;
    const [, h] = endpoints(['Rational', 14, 15]);
    // The double below 3π prints as `9.42477796076938`, which is above 3π
    const [lo3pi] = endpoints(['Multiply', 3, 'Pi']);
    // The double 0.2 is exactly 3602879701896397/2^54
    const [, fifth] = endpoints(['Rational', 1, 5]);
    // The upper endpoint of `N(Enclosure(1/10))` is above 1/10, which is
    // `2w` with `w := 1/20`
    const tenth = ce.box(['N', E(['Rational', 1, 10])]).evaluate();
    const [, hi10] = tenth.ops!;
    ce.assign('ce3904Endpoint', h);
    ce.declare('ce3904Constant', { isConstant: true, value: h });
    ce.declare('ce3904W', 'real');
    ce.assign('ce3904W', ce.number([1, 20]));
    const x1415 = ce.box(['N', E(['Rational', 14, 15])]).evaluate();
    const pairs: [Expression, Expression, -1 | 0 | 1][] = [
      [h, ce.number([14, 15]), 1],
      [lo3pi, ce.box(['Multiply', 3, 'Pi']), -1],
      [ce.symbol('ce3904Endpoint'), ce.number([14, 15]), 1],
      [ce.symbol('ce3904Constant'), ce.number([14, 15]), 1],
      [fifth, ce.number([3602879701896397n, 2n ** 54n]), 0],
      [hi10, ce.box(['Multiply', 2, 'ce3904W']), 1],
      // Operands that are a machine double only once evaluated
      [ce.box(['EnclosureUpper', x1415]), ce.number([14, 15]), 1],
      [ce.box(['EnclosureWidth', tenth]), ce.box(['Power', 2, -56]), 0],
    ];
    const run = (op: string, ...xs: Expression[]): string =>
      ce.function(op, xs).evaluate().toString();
    for (const [x, y, order] of pairs) {
      const [u, v] = [x.evaluate(), y.evaluate()];
      const [small, large] = order < 0 ? [u, v] : [v, u];
      expect([
        run('Less', x, y),
        run('Equal', x, y),
        run('Greater', x, y),
        x.isLess(y),
        x.isEqual(y),
        x.isGreater(y),
      ]).toEqual([
        order < 0 ? 'True' : 'False',
        order === 0 ? 'True' : 'False',
        order > 0 ? 'True' : 'False',
        order < 0,
        order === 0,
        order > 0,
      ]);
      if (order === 0) continue;
      expect(run('Max', x, y)).toBe(large.toString());
      expect(run('Min', x, y)).toBe(small.toString());
      expect(run('Sort', ce.function('List', [x, y]))).toBe(
        ce.function('List', [small, large]).toString()
      );
    }
  });

  test('a machine double is above the literal of its printed digits (CE-3904)', () => {
    // The literal is the decimal it spells, which is below 14/15; the double
    // is read by its binary value, which is above 14/15.
    const h = ce.box(['N', E(['Rational', 14, 15])]).evaluate().ops![1];
    expect(h.json).toBe(0.9333333333333333);
    for (const literal of [ce.box(h.json), ce.parse('0.9333333333333333')]) {
      expect(ce.function('Equal', [h, literal]).evaluate().toString()).toBe(
        'False'
      );
      expect(ce.function('Greater', [h, literal]).evaluate().toString()).toBe(
        'True'
      );
    }
  });

  test('a machine double and a rational are compared exactly at any precision above machine (CE-3904)', () => {
    const precision = ce.precision;
    try {
      ce.precision = 16;
      // The upper endpoint of `N(Enclosure(1/5))` is the double 0.2, which
      // is exactly 3602879701896397/2^54
      const hi = ce.box(['N', E(['Rational', 1, 5])]).evaluate().ops![1];
      const q = ce.number([3602879701896397n, 2n ** 54n]);
      const cmp = (op: string): string =>
        ce.function(op, [hi, q]).evaluate().toString();
      expect(cmp('Equal')).toBe('True');
      expect(cmp('Less')).toBe('False');
      expect(cmp('Greater')).toBe('False');
    } finally {
      ce.precision = precision;
    }
  });

  test('at machine precision, a float literal is the decimal it spells', () => {
    // A float literal is a machine double at this precision: the reading of
    // CE-3904 does not apply (the endpoints at machine precision: CE-3968)
    const precision = ce.precision;
    try {
      ce.precision = 'machine';
      const cmp = (op: string, a: Json, b: Json): string =>
        ce.box([op, a, b]).evaluate().toString();
      expect(cmp('Equal', 0.1, ['Rational', 1, 10])).toBe('True');
      expect(cmp('Equal', ['Add', 0.1, 0.2], ['Rational', 3, 10])).toBe(
        'False'
      );
    } finally {
      ce.precision = precision;
    }
  });

  test('a symbol stays unevaluated', () => {
    expect(ev(['Element', 'x', E(0, 1)])).toBe('Element(x, Enclosure(0, 1))');
  });
});

describe('THE ACCESSORS: EXACT OPERANDS AND THE LIMITS OF THE DOUBLES', () => {
  const ev = (x: Json): Expression => ce.box(x).evaluate();
  const N = (x: Json): string => ce.box(x).N().toString();

  test('under `N`, a scalar operand is the point enclosure of its exact value', () => {
    // The operand is evaluated exactly before the outward conversion: the
    // upper endpoint of `Pi` is the double above π, not `Math.PI`.
    for (const v of ['Pi', ['Rational', 1, 3], ['Sqrt', 2]] as Json[]) {
      for (const op of [
        'EnclosureLower',
        'EnclosureUpper',
        'EnclosureWidth',
        'EnclosureMidpoint',
      ])
        expect(N([op, v])).toBe(N([op, E(v)]));
      for (const op of ['EnclosureHull', 'EnclosureIntersection'])
        expect(N([op, v, E(0, 4)])).toBe(N([op, E(v), E(0, 4)]));
    }
    expect(N(['EnclosureUpper', 'Pi'])).toBe('3.1415926535897936');
  });

  test('`N(EnclosureHull(Pi, 4))` contains π', () => {
    const h = ce.box(['EnclosureHull', 'Pi', 4]).N();
    expect(ce.box(['Element', 'Pi', h]).evaluate().json).toBe('True');
    expect(h.op1.re).toBe(3.141592653589793);
  });

  test('the width is an upper bound past the largest double', () => {
    // The true width is about 3.1e400; the outward double of the upper
    // endpoint is `Infinity`, which has no rational value.
    const pi400 = ['Multiply', 'Pi', ['Power', 10, 400]] as Json;
    expect(ev(['EnclosureWidth', E(0.5, pi400)]).toString()).toBe('+oo');
  });

  test('a midpoint past the largest double is a finite point inside', () => {
    const m = ev([
      'EnclosureMidpoint',
      E({ num: '1.7976931348623157e308' }, { num: '1.8e308' }),
    ]);
    expect(m.isFinite).toBe(true);
    expect(m.re).toBe(Number.MAX_VALUE);
  });

  test('the midpoint of a constant and a float is a double inside', () => {
    // The exact order puts π below the float 3.1415926535897936, and the
    // double nearest the midpoint, 3.14159265358979356…, is between them.
    expect(ev(['EnclosureMidpoint', E('Pi', 3.1415926535897936)]).re).toBe(
      3.1415926535897936
    );
  });

  test('the midpoint of a half-line whose order with the largest double is not decided', () => {
    // π·10^400 is beyond the largest double, so the largest double is not
    // inside `[π·10^400, +oo]`: the finite endpoint is.
    const pi400 = ['Multiply', 'Pi', ['Power', 10, 400]] as Json;
    expect(
      ev(['EnclosureMidpoint', E(pi400, 'PositiveInfinity')]).toString()
    ).toBe('1e+400 * pi');
  });

  test('a value of another kind or type is not in an enclosure', () => {
    for (const v of [
      "'abc'",
      ['Quantity', 3, 'm'],
      ['List', 1, 2],
      ['Measurement', 1.5, 0.1],
    ] as Json[]) {
      expect(ev(['Element', v, E(1, 2)]).json).toBe('False');
      expect(ev(['NotElement', v, E(1, 2)]).json).toBe('True');
    }
    expect(ev(['Element', 'x', E(1, 2)]).operator).toBe('Element');
  });
});

describe('THE ACCESSORS: THE OPERANDS ARE EVALUATED ONCE', () => {
  test('an undecided call keeps its evaluated operands', () => {
    const ce2 = new ComputeEngine();
    const h = ce2.box(['EnclosureHull', 'a', ['Sin', E(0, 'Pi')]]).evaluate();
    expect(h.json).toEqual(['EnclosureHull', 'a', ['Enclosure', 0, 1]]);
  });

  test('an operand with an effect runs once over two evaluations', () => {
    const ce2 = new ComputeEngine();
    let calls = 0;
    ce2.declare('Tick', {
      signature: '() -> integer',
      pure: false,
      evaluate: () => ce2.number(++calls),
    });
    for (const op of ['EnclosureLower', 'EnclosureHull']) {
      calls = 0;
      const json = (
        op === 'EnclosureHull'
          ? [op, 'a', ['Tick']]
          : [op, ['Add', 'a', ['Tick']]]
      ) as Json;
      const r = ce2.box(json).evaluate();
      r.evaluate();
      expect(calls).toBe(1);
    }
  });

  test('the asynchronous route awaits an operand', async () => {
    // `Fetch` has only an asynchronous handler: the synchronous route cannot
    // evaluate it.
    const ce2 = new ComputeEngine();
    ce2.declare('Fetch', {
      signature: '() -> enclosure',
      evaluateAsync: async () => ce2.box(E(['Rational', 1, 3], 2)),
    });
    expect(
      (await ce2.box(['EnclosureLower', ['Fetch']]).evaluateAsync()).json
    ).toEqual(['Rational', 1, 3]);
    expect(
      (await ce2.box(['EnclosureHull', ['Fetch'], 5]).evaluateAsync()).json
    ).toEqual(['Enclosure', ['Rational', 1, 3], 5]);
  });
});

describe('THE HULL AND THE INTERSECTION SEPARATE A FLOAT FROM A CONSTANT', () => {
  const ev = (x: Json): string => ce.box(x).evaluate().toString();
  // `3.141592653589793` (`Math.PI`) is below π, and `3.1415926535897936`
  // is above it: their outward doubles overlap π's, so only the exact order
  // separates them.
  test('the intersection of two different points is empty', () => {
    expect(ev(['EnclosureIntersection', 'Pi', 3.141592653589793])).toBe('NaN');
    expect(ev(['EnclosureIntersection', 'Pi', 3.1415926535897936])).toBe('NaN');
  });

  test('the intersection of two enclosures with a float and a constant', () => {
    // The double above π is beyond the upper endpoint π: empty.
    expect(
      ev(['EnclosureIntersection', E(3, 'Pi'), E(3.1415926535897936, 4)])
    ).toBe('NaN');
    // `Math.PI` is below π: the common part is `[Math.PI, π]`.
    expect(
      ev(['EnclosureIntersection', E(3, 'Pi'), E(3.141592653589793, 4)])
    ).toBe('Enclosure(3.141592653589793, pi)');
    expect(ev(['EnclosureIntersection', E(3, 'Pi'), E(3.14159, 4)])).toBe(
      'Enclosure(3.14159, pi)'
    );
  });

  test('an enclosure of a float and a constant is ordered exactly', () => {
    // `Math.PI` is below π: the endpoints are in order, the lower one is
    // the float as stored and the midpoint is inside.
    const r = E(3.141592653589793, 'Pi');
    expect(ev(['Element', 100, r])).toBe('False');
    expect(ev(['Element', 'Pi', r])).toBe('True');
    expect(ev(['EnclosureLower', r])).toBe('3.141592653589793');
    expect(ev(['EnclosureUpper', r])).toBe('pi');
    expect(ev(['Element', ['EnclosureMidpoint', r], r])).toBe('True');
    // The double above π is beyond it: the order is reversed.
    const s = E(3.1415926535897936, 'Pi');
    expect(ev(['EnclosureLower', s])).toBe('pi');
    expect(ev(['Element', 3.2, s])).toBe('False');
  });

  test('the hull orders a float and a constant', () => {
    expect(ev(['EnclosureHull', 'Pi', 3.141592653589793])).toBe(
      'Enclosure(3.141592653589793, pi)'
    );
    expect(ev(['EnclosureHull', 'Pi', 3.1415926535897936])).toBe(
      'Enclosure(pi, 3.1415926535897936)'
    );
  });
});

describe('`Element` WITH AN ENCLOSURE UNDER `N` READS THE EXACT OPERANDS', () => {
  const w = E(0, 3.141592653589793);
  const N = (x: Json) => ce.box(x).N().json;

  test('π is not in `[0, Math.PI]`, also under `N`', () => {
    expect(ce.box(['Element', 'Pi', w]).evaluate().json).toBe('False');
    expect(N(['Element', 'Pi', w])).toBe('False');
    expect(N(['NotElement', 'Pi', w])).toBe('True');
  });

  test('the asynchronous route reads the exact operands too', async () => {
    const r = await ce
      .box(['Element', 'Pi', w])
      .evaluateAsync({ numericApproximation: true });
    expect(r.json).toBe('False');
    const s = await ce
      .box(['NotElement', 'Pi', w])
      .evaluateAsync({ numericApproximation: true });
    expect(s.json).toBe('True');
  });

  test('an `N` written in an operand keeps its meaning', () => {
    // The outward upper endpoint of `N(Enclosure(0, Pi))` is above π.
    expect(N(['Element', 'Pi', ['N', E(0, 'Pi')]])).toBe('True');
  });

  test('a member well inside stays a member', () => {
    expect(N(['Element', 1.5, E(1, 2)])).toBe('True');
    expect(N(['Element', ['Rational', 1, 3], E(0, 1)])).toBe('True');
  });

  test('an operand with an effect runs once', () => {
    const ce2 = new ComputeEngine();
    let calls = 0;
    ce2.declare('Tick', {
      signature: '() -> integer',
      pure: false,
      evaluate: () => ce2.number(++calls),
    });
    expect(ce2.box(['Element', ['Tick'], E(0, 2)]).N().json).toBe('True');
    expect(calls).toBe(1);
  });

  test('an effect in one operand does not change the other one', () => {
    // `x` is read once, before the enclosure assigns it.
    const ce2 = new ComputeEngine();
    const set = ['Block', ['Assign', 'x', 2], E(0, 1)];
    ce2.assign('x', 0);
    expect(ce2.box(['Element', 'x', set]).N().json).toBe('True');
    ce2.assign('x', 0);
    expect(ce2.box(['NotElement', 'x', set]).N().json).toBe('False');
  });

  test('a constant operand is read exactly beside an effect', () => {
    // π is a constant: the assignment in the enclosure cannot change it.
    const ce2 = new ComputeEngine();
    ce2.assign('d', 0);
    const set = ['Block', ['Assign', 'd', 1], w];
    expect(ce2.box(['Element', 'Pi', set]).N().json).toBe('False');
    expect(ce2.box(['NotElement', 'Pi', set]).N().json).toBe('True');
  });

  test('a call of a user function is not read again beside an effect', () => {
    // `f()` reads `x`: its value is the one before the assignment.
    const ce2 = new ComputeEngine();
    ce2.assign('f', ce2.box(['Function', 'x']));
    const set = ['Block', ['Assign', 'x', 2], E(0, 1)];
    ce2.assign('x', 0);
    expect(ce2.box(['Element', ['f'], set]).N().json).toBe('True');
    ce2.assign('x', 0);
    expect(ce2.box(['NotElement', ['f'], set]).N().json).toBe('False');
  });
});

// Above machine precision, `eq()` and `cmp()` read a double by its binary
// value: the upper endpoint `0.9333333333333333` of `N(enclosure(14/15))` is
// the double `0.93333333333333334813…`, which is above `14/15`.
describe('AN ENDPOINT COMPARES BY ITS VALUE, NOT BY ITS DIGITS (CE-3904)', () => {
  const run = (source: string): string => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    return result.value.toString();
  };
  const double = (x: number, engine = ce): Expression =>
    engine.number(new MachineNumericValue(x));
  const rational = (p: number, q: number, engine = ce): Expression =>
    engine.number([BigInt(p), BigInt(q)]);

  test('the upper endpoint is not below the enclosed number', () => {
    const value = run(`let X = N(enclosure(14/15))
let h = match X { Enclosure(lo, hi) => hi; _ => NaN }
[X, h, h >= 14/15, h < 14/15, h - 14/15, 0.9333333333333333 - 14/15]`);
    expect(value).toBe(
      '[Enclosure(0.9333333333333332, 0.9333333333333333),0.9333333333333333,True,False,0,-3.3333e-17]'
    );
  });

  test('the width of the enclosure of 1/10 is 2^-56', () => {
    const value = run(`let Y = N(enclosure(1/10))
match Y { Enclosure(lo, hi) => hi - lo == 2^(-56); _ => NaN }`);
    expect(value).toBe('True');
  });

  test.each([16, 17, 21, 50])('both endpoints, at %d digits', (precision) => {
    const engine = new ComputeEngine();
    engine.precision = precision;
    for (const [p, q] of [
      [14, 15],
      [1, 10],
      [-2, 3],
      [1, 3],
      [2, 7],
    ]) {
      const x = rational(p, q, engine);
      const e = engine.box(['N', ['Enclosure', x]]).evaluate();
      if (!isFunction(e, 'Enclosure')) throw new Error('not an enclosure');
      expect(e.op1.isLessEqual(x)).toBe(true);
      expect(e.op2.isGreaterEqual(x)).toBe(true);
    }
  });

  test('a double and the exact number it is nearest to', () => {
    expect(double(0.1).isGreater(rational(1, 10))).toBe(true);
    expect(double(0.1).isEqual(rational(1, 10))).toBe(false);
    expect(double(-0.1).isLess(rational(-1, 10))).toBe(true);
    expect(double(2.5).isEqual(rational(5, 2))).toBe(true);
    expect(double(2 ** -56).isEqual(ce.parse('2^{-56}'))).toBe(true);
    expect(double(5e-324).isGreater(0)).toBe(true);
    expect(double(2 ** 60).isEqual(ce.number(2n ** 60n))).toBe(true);
  });

  test('a decimal literal and a JavaScript number are read as written', () => {
    expect(ce.number(0.1).isEqual(rational(1, 10))).toBe(true);
    expect(ce.parse('0.1').isEqual(rational(1, 10))).toBe(true);
    expect(double(0.1).isGreater(0.1)).toBe(true);
  });

  test('at 16 digits, two doubles compare by 16 digits and a dyadic number is equal', () => {
    const engine = new ComputeEngine();
    engine.precision = 16;
    const x = double(0.1, engine);
    expect(x.isEqual(double(0.10000000000000002, engine))).toBe(true);
    expect(x.isLess(double(0.1000000000000001, engine))).toBe(true);
    const y = engine.number([1n, 2n ** 54n]);
    expect(double(2 ** -54, engine).isEqual(y)).toBe(true);
  });

  test('at machine precision, a double is read by its shortest digits', () => {
    const engine = new ComputeEngine();
    engine.precision = 'machine';
    expect(double(0.1, engine).isEqual(rational(1, 10, engine))).toBe(true);
  });

  test('at machine precision, the lower endpoint is not above the enclosed number (CE-3973)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const e = ce.box(['N', ['Enclosure', ['Rational', 14, 15]]]).evaluate();
    if (!isFunction(e, 'Enclosure')) throw new Error('not an enclosure');
    expect(e.json).toEqual([
      'Enclosure',
      0.9333333333333332,
      0.9333333333333333,
    ]);
    expect(e.op1.isLessEqual(ce.number([14n, 15n]))).toBe(true);
    expect(e.op1.isLess(ce.number([14n, 15n]))).toBe(true);
    expect(e.op2.isGreaterEqual(ce.number([14n, 15n]))).toBe(true);
  });

  // At machine precision, a double and a number are compared as two doubles
  // (CE-3973). At 16 digits, both are rounded to 16 digits (CE-4013). Each
  // rounding keeps the order, so a number is never on the other side of an
  // endpoint.
  test.each(['machine', 16] as const)(
    'both endpoints of many enclosures, at precision %s',
    (precision) => {
      const engine = new ComputeEngine();
      engine.precision = precision;
      const xs = [engine.parse('\\sqrt{2}'), engine.parse('\\sqrt{3}/7')];
      for (let q = 3; q < 60; q++)
        xs.push(
          rational(1, q, engine),
          rational(-2 * q - 1, q, engine),
          rational(123456789, 1000 + q, engine)
        );
      for (const x of xs) {
        const e = engine.box(['N', ['Enclosure', x]]).evaluate();
        if (!isFunction(e, 'Enclosure')) throw new Error('not an enclosure');
        const answers = [
          e.op1.isLessEqual(x),
          x.isGreaterEqual(e.op1),
          e.op2.isGreaterEqual(x),
          x.isLessEqual(e.op2),
        ];
        expect([x.toString(), ...answers]).toEqual([
          x.toString(),
          true,
          true,
          true,
          true,
        ]);
      }
    }
  );

  test.each(['machine', 16] as const)(
    'a number and a double have one order, at precision %s',
    (precision) => {
      const engine = new ComputeEngine();
      engine.precision = precision;
      const order = (x: Expression, y: Expression) => [
        x.isLess(y),
        x.isEqual(y),
        x.isGreater(y),
      ];
      const third = rational(1, 3, engine);
      expect(order(third, double(1 / 3, engine))).toEqual([false, true, false]);
      expect(order(third, double(0.333333333333333, engine))).toEqual([
        false,
        false,
        true,
      ]);
      // 0.3000000000000000444… is 3/10 when it is rounded to 16 digits
      const threeTenths = rational(3, 10, engine);
      expect(order(threeTenths, double(0.1 + 0.2, engine))).toEqual(
        precision === 16 ? [false, true, false] : [true, false, false]
      );
      // Outside the range of the doubles, a number keeps its value
      const huge = engine.number(10n ** 400n);
      expect(huge.isGreater(double(1e308, engine))).toBe(true);
      const tiny = engine.number([1n, 10n ** 400n]);
      expect(tiny.isGreater(0)).toBe(true);
      expect(tiny.isLess(double(5e-324, engine))).toBe(true);
    }
  );

  // `isEqual()` and `isLess()` read one value for each operand
  test.each(['machine', 16, 17, 21] as const)(
    'exactly one of less, equal and greater holds, at precision %s',
    (precision) => {
      const engine = new ComputeEngine();
      engine.precision = precision;
      const other = new ComputeEngine();
      const wrong: string[] = [];
      for (let q = 3; q < 40; q++) {
        const x = rational(1, q, engine);
        engine.assign('x', x);
        const root = engine.parse(`\\sqrt{3}/${q}`);
        for (let k = -3; k <= 3; k++) {
          const d = (1 / q) * (1 + k * 2 ** -53);
          const e = (Math.sqrt(3) / q) * (1 + k * 2 ** -53);
          const pairs: [string, Expression, number | Expression][] = [
            ['rational', x, double(d, engine)],
            ['reversed', double(d, engine), x],
            ['symbol', engine.symbol('x'), double(d, engine)],
            ['JavaScript number', x, d],
            ['function', engine.function('Abs', [double(d, engine)]), x],
            [
              'function, reversed',
              x,
              engine.function('Abs', [double(d, engine)]),
            ],
            ['two engines', x, double(d, other)],
            ['two engines, reversed', double(d, other), x],
            ['radical', root, double(e, engine)],
            ['radical, JavaScript number', root, e],
          ];
          for (const [name, a, b] of pairs) {
            const relations = [a.isLess(b), a.isEqual(b), a.isGreater(b)];
            if (relations.filter((r) => r === true).length !== 1)
              wrong.push(`${name} ${q} ${k}: ${relations}`);
          }
        }
      }
      expect(wrong).toEqual([]);
    }
  );

  test('a symbol keeps the value it had before the other operand assigned it', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'number');
    engine.assign('x', 1.1);
    engine.declare('assignX', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        engine.assign('x', 1.2);
        return engine.number(1.2);
      },
    });
    expect(engine.symbol('x').isEqual(engine.box(['assignX']))).toBe(false);
    expect(engine.symbol('x').isEqual(1.2)).toBe(true);
  });

  test('a JavaScript `NaN` has no order', () => {
    const x = rational(1, 5);
    expect(x.isLess(NaN)).toBeUndefined();
    expect(x.isGreaterEqual(NaN)).toBeUndefined();
    expect(x.isEqual(NaN)).toBe(false);
  });

  test('1/7 is equal to its nearest double only, at machine precision', () => {
    const engine = new ComputeEngine();
    engine.precision = 'machine';
    const x = rational(1, 7, engine);
    const y = double(0.14285714285714285, engine);
    const z = double(0.1428571428571429, engine);
    expect([x.isEqual(y), x.isLess(y), x.isGreater(y)]).toEqual([
      true,
      false,
      false,
    ]);
    expect([x.isEqual(z), x.isLess(z), x.isGreater(z)]).toEqual([
      false,
      true,
      false,
    ]);
    // 1 + 3·2^-53, halfway between two doubles: the even one is the nearest
    const middle = engine.number([2n ** 53n + 3n, 2n ** 53n]);
    expect(middle.isEqual(double(1.0000000000000004, engine))).toBe(true);
    expect(middle.isGreater(double(1.0000000000000002, engine))).toBe(true);
  });

  // The binary value of the double is 0.142857142857142849…
  test('at 16 digits, 1/7 is greater than its nearest double and equal to its `.N()`', () => {
    const engine = new ComputeEngine();
    engine.precision = 16;
    const x = rational(1, 7, engine);
    const y = double(0.14285714285714285, engine);
    expect([x.isEqual(y), x.isLess(y), x.isGreater(y)]).toEqual([
      false,
      false,
      true,
    ]);
    // `isSame()` matches the two numbers, but their values differ
    expect(engine.box(['List', x, 1]).isEqual(engine.box(['List', y, 1]))).toBe(
      false
    );
    expect(x.isEqual(double(0.1428571428571429, engine))).toBe(true);
    for (let q = 3; q < 60; q++) {
      const r = rational(1, q, engine);
      expect(r.isEqual(r.N())).toBe(true);
    }
  });

  test('at 16 digits, 2/3, a double and a decimal have one order (CE-4013)', () => {
    const ce = new ComputeEngine();
    ce.precision = 16;
    const d = ce.number(new MachineNumericValue(2 / 3)); // a machine double
    const r = ce.number([2, 3]);
    const lit = ce.box({ num: '0.6666666666666666' });
    expect([
      r.isEqual(d),
      d.isEqual(lit),
      r.isEqual(lit),
      r.isGreater(lit),
    ]).toEqual([false, true, false, true]);
    expect(r.isGreater(d)).toBe(true);
  });

  // Two exact numbers are compared exactly, so the list has no two exact
  // numbers that are equal at the working precision.
  test.each(['machine', 16, 17, 21, 30] as const)(
    'equality and order are transitive, at precision %s (CE-4013)',
    (precision) => {
      const engine = new ComputeEngine();
      engine.precision = precision;
      const xs: Expression[] = [];
      for (const [p, q] of [
        [2, 3],
        [1, 7],
        [1, 10],
        [19, 20],
        [1, 1],
      ]) {
        const r = rational(p, q, engine);
        xs.push(r, r.N());
        const ulp = 2 ** (Math.floor(Math.log2(p / q)) - 52);
        for (let k = -2; k <= 2; k++) {
          const x = p / q + k * ulp;
          xs.push(double(x, engine), engine.box({ num: String(x) }));
        }
      }
      const less = xs.map((x) => xs.map((y) => x.isLess(y) === true));
      const equal = xs.map((x) => xs.map((y) => x.isEqual(y) === true));
      const wrong: string[] = [];
      const n = xs.length;
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          if (+less[i][j] + +equal[i][j] + +less[j][i] !== 1)
            wrong.push(`${xs[i]} and ${xs[j]}`);
          for (let k = 0; k < n; k++)
            if (
              (equal[i][j] && equal[j][k] && !equal[i][k]) ||
              (equal[i][j] && less[j][k] && !less[i][k]) ||
              (less[i][j] && less[j][k] && !less[i][k])
            )
              wrong.push(`${xs[i]}, ${xs[j]} and ${xs[k]}`);
        }
      expect(wrong).toEqual([]);
    }
  );

  test('a tuple, a list and a point enclosure answer as their numbers do', () => {
    for (const head of ['Tuple', 'List']) {
      const a = ce.box([head, double(0.1), 1]);
      expect(a.isEqual(ce.box([head, rational(1, 10), 1]))).toBe(false);
      expect(a.isEqual(ce.box([head, double(0.1), 1]))).toBe(true);
      expect(
        ce
          .box([head, double(0.5), 1])
          .isEqual(ce.box([head, rational(1, 2), 1]))
      ).toBe(true);
    }
    const point = ce.box(['Enclosure', double(0.1), double(0.1)]);
    expect(point.isEqual(rational(1, 10))).toBe(false);
    expect(point.isEqual(double(0.1))).toBe(true);
    // 1/10 is below the double 0.1
    const member = (lo: Expression, hi: Expression) =>
      ce.box(['Element', rational(1, 10), ['Enclosure', lo, hi]]).evaluate()
        .json;
    expect(member(double(0.1), ce.One)).toBe('False');
    expect(member(ce.Zero, double(0.1))).toBe('True');
  });

  test('two enclosures whose endpoints have different values', () => {
    const E2 = (lo: Expression, hi: Expression) =>
      ce.box(['Enclosure', lo, hi]);
    const [d, r] = [double(0.1), rational(1, 10)];
    expect(E2(d, d).isEqual(E2(r, r))).toBe(false);
    expect(E2(d, d).isGreater(E2(r, r))).toBe(true);
    // They overlap: the two enclosed numbers can be equal
    expect(E2(d, ce.One).isEqual(E2(r, ce.One))).toBeUndefined();
    expect(E2(d, ce.One).isEqual(E2(double(0.1), ce.One))).toBe(true);
    expect(E2(d, ce.One).is(E2(r, ce.One))).toBe(true);
  });

  test('at machine precision, a literal endpoint is read as written', () => {
    const engine = new ComputeEngine();
    engine.precision = 'machine';
    const value = (x: Json) => engine.box(x).evaluate().json;
    const r: Json = ['Rational', 1, 10];
    expect(value(['Element', r, ['Enclosure', 0.1, 1]])).toBe('True');
    expect(value(['Element', 0.1, ['Enclosure', 0, r]])).toBe('True');
    expect(value(['Equal', ['Enclosure', 0.1, r], r])).toBe('True');
    expect(value(['Equal', ['Tuple', 0.1, 1], ['Tuple', r, 1]])).toBe('True');
  });

  test('one double in engines of two precisions is one value', () => {
    const engine = new ComputeEngine();
    for (const precision of [15, 17, 30]) {
      engine.precision = precision;
      const [x, y] = [double(0.1, engine), double(0.1)];
      expect(x.isEqual(y)).toBe(true);
      expect(y.isEqual(x)).toBe(true);
      expect(x.isLess(y)).toBe(false);
      expect(x.isGreaterEqual(y)).toBe(true);
    }
  });

  test('`isSame()` stays transitive between engines of two precisions', () => {
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    const a = double(0.1);
    const b = double(0.1, machine);
    const c = rational(1, 10, machine);
    expect([a.isSame(b), b.isSame(c), a.isSame(c)]).toEqual([true, true, true]);
  });
});
