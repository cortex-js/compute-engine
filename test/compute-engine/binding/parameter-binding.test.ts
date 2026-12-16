import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';

/**
 * Untyped parameters receive arguments whole. An annotation is a contract,
 * and only a declared broadcastable parameter maps its argument.
 */

type Json = unknown;

function engine(): ComputeEngine {
  return new ComputeEngine();
}

const fn = (body: Json, ...params: Json[]): Json => [
  'Function',
  body,
  ...params,
];
const typed = (name: string, type: string): Json => [
  'Typed',
  name,
  `'${type}'`,
];

function define(ce: ComputeEngine, name: string, literal: Json): void {
  ce.assign(name, ce.box(literal as never));
}

function value(ce: ComputeEngine, json: Json): Expression {
  return ce.box(json as never).evaluate();
}

/** The error code of an `Error` value, or `undefined`. */
function errorCode(x: Expression): string | undefined {
  if (x.operator !== 'Error') return undefined;
  const code = x.ops![0];
  return code.operator === 'ErrorCode'
    ? code.ops![0].string
    : (code.string ?? undefined);
}

describe('Argument binding and declared parameter types', () => {
  test('an untyped parameter binds a matrix whole (matrix power)', () => {
    const ce = engine();
    define(ce, 'g', fn(['Power', 'A', 2], 'A'));
    expect(
      value(ce, ['g', ['List', ['List', 1, 2], ['List', 3, 4]]]).json
    ).toEqual(['List', ['List', 7, 10], ['List', 15, 22]]);
  });

  test('a list at a parameter declared integer is incompatible-type', () => {
    const ce = engine();
    define(ce, 'g', fn(5, typed('s', 'integer')));
    expect(errorCode(value(ce, ['g', ['List', 5, 5]]))).toBe(
      'incompatible-type'
    );
  });

  test('a tuple at a parameter declared real is incompatible-type', () => {
    const ce = engine();
    expect(
      errorCode(value(ce, [fn(7, typed('u', 'real')), ['Tuple', 3, 4]]))
    ).toBe('incompatible-type');
  });

  test('a list of points at a tuple parameter is incompatible-type; broadcastable<tuple> maps', () => {
    const ce = engine();
    const points = ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]];
    const body = ['Add', ['At', 'v', 1], ['At', 'v', 2]];
    define(ce, 'h2', fn(body, typed('v', 'tuple<number, number>')));
    expect(errorCode(value(ce, ['h2', points]))).toBe('incompatible-type');
    define(
      ce,
      'h3',
      fn(body, typed('v', 'broadcastable<tuple<number, number>>'))
    );
    expect(value(ce, ['h3', points]).json).toEqual(['List', 3, 7]);
  });

  test('a written untyped parameter binds whole; Range receives the list', () => {
    const ce = engine();
    define(
      ce,
      'g',
      fn(['Block', ['Assign', 'n', ['Range', 1, 'n']], ['Sum', 'n']], 'n')
    );
    const result = value(ce, ['g', ['List', 3, 4]]);
    expect(errorCode(result)).toBe('incompatible-type');
    expect(value(ce, ['g', 3]).json).toBe(6);
  });

  test('the CE-1697 pairing is a recursion; n: broadcastable<integer> maps', () => {
    const ce = engine();
    const body = (self: string) => [
      'Which',
      ['Equal', 'n', 0],
      0,
      'True',
      ['Add', ['Mean', 'L'], [self, 'L', ['Subtract', 'n', 1]]],
    ];
    define(ce, 'f', fn(body('f'), 'L', 'n'));
    expect(() => value(ce, ['f', ['List', 1, 2, 6], ['List', 1, 2]])).toThrow(
      /Recursion limit/
    );
    define(ce, 'k', fn(body('k'), 'L', typed('n', 'broadcastable<integer>')));
    expect(value(ce, ['k', ['List', 1, 2, 6], ['List', 1, 2]]).json).toEqual([
      'List',
      3,
      6,
    ]);
  });

  test('a tuple at broadcastable<number> is refused: no function maps over a tuple', () => {
    const ce = engine();
    define(ce, 'g', fn(['Add', 'x', 1], typed('x', 'broadcastable<number>')));
    expect(errorCode(value(ce, ['g', ['Tuple', 1, 2]]))).toBe(
      'incompatible-type'
    );
  });
});

describe('When an incompatible argument is rejected', () => {
  test('at boxing, when the static type of the argument decides', () => {
    const ce = engine();
    define(ce, 'g', fn(5, typed('s', 'integer')));
    const call = ce.box(['g', ['List', 5, 5]] as never);
    expect(call.isValid).toBe(false);
    expect(call.type.toString()).toBe('error');
  });

  test('at evaluation, when the argument is assigned later', () => {
    const ce = engine();
    define(ce, 'g', fn(5, typed('s', 'integer')));
    const call = ce.box(['g', 'a'] as never);
    ce.assign('a', ce.box(['List', 5, 5] as never));
    expect(errorCode(call.evaluate())).toBe('incompatible-type');
  });

  test('a function declared first and assigned later is checked against the declared signature', () => {
    const ce = engine();
    ce.declare('g', '(integer) -> integer');
    define(ce, 'g', fn(5, 's'));
    expect(errorCode(value(ce, ['g', ['List', 5, 5]]))).toBe(
      'incompatible-type'
    );
  });
});

describe('Parameter admission edge cases', () => {
  test('empty list at s: integer', () => {
    const ce = engine();
    define(ce, 'g', fn(5, typed('s', 'integer')));
    expect(errorCode(value(ce, ['g', ['List']]))).toBe('incompatible-type');
  });

  test('empty list at broadcastable<integer>', () => {
    const ce = engine();
    define(ce, 'g', fn(5, typed('s', 'broadcastable<integer>')));
    expect(value(ce, ['g', ['List']]).json).toEqual(['List']);
  });

  test('empty list at an untyped parameter: the body with [] in place', () => {
    const ce = engine();
    define(ce, 'g', fn(['Length', 's'], 's'));
    expect(value(ce, ['g', ['List']]).json).toBe(0);
  });

  test('a set at broadcastable<number> is not mapped', () => {
    const ce = engine();
    define(ce, 'g', fn(['Add', 's', 1], typed('s', 'broadcastable<number>')));
    expect(errorCode(value(ce, ['g', ['Set', 1, 2]]))).toBe(
      'incompatible-type'
    );
  });

  test('a string at broadcastable<string> binds whole', () => {
    const ce = engine();
    define(
      ce,
      'h',
      fn(['Tuple', 's', 's'], typed('s', 'broadcastable<string>'))
    );
    expect(value(ce, ['h', "'abc'"]).json).toEqual(['Tuple', "'abc'", "'abc'"]);
  });

  test('(a: broadcastable<number>, b: number), lists at both: incompatible-type for b', () => {
    const ce = engine();
    define(
      ce,
      'g',
      fn(
        ['Add', 'a', 'b'],
        typed('a', 'broadcastable<number>'),
        typed('b', 'number')
      )
    );
    expect(errorCode(value(ce, ['g', ['List', 1, 2], ['List', 3, 4]]))).toBe(
      'incompatible-type'
    );
    expect(value(ce, ['g', ['List', 1, 2], 10]).json).toEqual(['List', 11, 12]);
  });

  test('two broadcastable<number> lists of lengths 3 and 2', () => {
    const ce = engine();
    define(
      ce,
      'g',
      fn(
        ['Add', 'a', 'b'],
        typed('a', 'broadcastable<number>'),
        typed('b', 'broadcastable<number>')
      )
    );
    expect(errorCode(value(ce, ['g', ['List', 1, 2, 3], ['List', 3, 4]]))).toBe(
      'incompatible-dimensions'
    );
  });

  test('a variadic broadcastable<number>+: each argument is a mapped position', () => {
    const ce = engine();
    ce.declare('vv', {
      signature: '(broadcastable<number>+) -> number',
      evaluate: (ops) =>
        ce.number(ops.reduce((acc, x) => acc + (x.re ?? NaN), 0)),
    });
    expect(value(ce, ['vv', ['List', 1, 2], ['List', 10, 20]]).json).toEqual([
      'List',
      11,
      22,
    ]);
  });

  test('an optional broadcastable<number>? left out: the call is not mapped', () => {
    const ce = engine();
    define(
      ce,
      'g',
      fn(['Add', 'a', 'b'], typed('a', 'number'), [
        'Optional',
        typed('b', 'broadcastable<number>'),
        1,
      ])
    );
    expect(value(ce, ['g', 3]).json).toBe(4);
  });

  test('a lazy collection at broadcastable<number> is a lazy map', () => {
    const ce = engine();
    define(ce, 'g', fn(['Add', 'x', 1], typed('x', 'broadcastable<number>')));
    const r = value(ce, ['g', ['Range', 1, 100000000]]);
    expect(r.isLazyCollection).toBe(true);
    expect(r.count).toBe(100000000);
    expect(r.at(3)?.json).toBe(4);
  });

  test('a collection of unknown length at broadcastable<number> is a lazy map, on each route', () => {
    // `Range(1, N)` with `N` unassigned has no length yet. The call maps
    // over it, as `Sin(Range(1, N))` does: bound whole, the range reaches
    // the bound of the sum, which is an `incompatible-type` error.
    const literal = fn(
      ['Sum', 'n', ['Limits', 'n', 1, 'i']],
      typed('i', 'broadcastable<number>')
    );
    const arg = ['Range', 1, 'N'];
    const lazyMap = [
      'Map',
      ['Function', ['Block', ['X', '_1']], '_1'],
      ['Range', 1, 'N'],
    ];
    const routes: Record<string, (ce: ComputeEngine) => void> = {
      'assign': (ce) => define(ce, 'X', literal),
      'declare and assign': (ce) => {
        ce.declare('X', { signature: '(broadcastable<number>) -> unknown' });
        define(ce, 'X', literal);
      },
      'DefineFunction': (ce) => {
        value(ce, ['DefineFunction', 'X', literal]);
      },
    };
    for (const [route, setup] of Object.entries(routes)) {
      const ce = engine();
      ce.declare('N', 'integer');
      setup(ce);
      expect([route, value(ce, ['X', arg]).json]).toEqual([route, lazyMap]);
      expect([route, ce.box(['X', arg] as never).type.toString()]).toEqual([
        route,
        'list<integer | nan | signed_infinity>',
      ]);
      ce.assign('N', 3);
      expect([route, value(ce, ['X', arg]).json]).toEqual([
        route,
        ['List', 1, 3, 6],
      ]);
    }
    // A function literal in the place of the operator maps too.
    const ce = engine();
    ce.declare('N', 'integer');
    for (const call of [
      [literal, arg],
      ['Apply', literal, arg],
    ]) {
      const r = value(ce, call);
      expect(r.operator).toBe('Map');
      expect(r.isValid).toBe(true);
    }
  });

  test('a list of points of unknown length at broadcastable<tuple<real, real>>, on each route', () => {
    const literal = fn(
      ['PointX', 'A'],
      typed('A', 'broadcastable<tuple<real, real>>')
    );
    const routes: Record<string, (ce: ComputeEngine) => void> = {
      'assign': (ce) => define(ce, 'l', literal),
      'declare and assign': (ce) => {
        ce.declare('l', {
          signature: '(broadcastable<tuple<real, real>>) -> real',
        });
        define(ce, 'l', literal);
      },
      'DefineFunction': (ce) => {
        value(ce, ['DefineFunction', 'l', literal]);
      },
    };
    const points = ['PointList', ['Range', 1, 'N'], ['Range', 1, 'N']];
    // A point of each element, or the point of `NaN` coordinates where the
    // restriction is false.
    const restricted = [
      'Map',
      ['Function', ['If', ['Greater', 'k', 1], ['Tuple', 'k', 'k']], 'k'],
      ['Range', 1, 'N'],
    ];
    for (const [route, setup] of Object.entries(routes)) {
      const ce = engine();
      ce.declare('N', 'integer');
      setup(ce);
      // The elements of the source are points: the lazy map is typed with
      // the result of the function, as the call is.
      const call = ce.box(['l', points] as never);
      const mapped = call.evaluate();
      expect([route, mapped.operator]).toEqual([route, 'Map']);
      expect([route, call.type.toString()]).toEqual([route, 'list<real>']);
      expect([route, mapped.type.toString()]).toEqual([route, 'list<real>']);
      const quotient = ce.box(['Divide', points, ['l', points]] as never);
      expect([route, quotient.evaluate().type.toString()]).toEqual([
        route,
        quotient.type.toString(),
      ]);
      // The point of `NaN` coordinates is accepted at the point parameter:
      // as one argument, in the lazy map and in the eager loop.
      expect([route, value(ce, ['l', ['Tuple', 'NaN', 'NaN']]).json]).toEqual([
        route,
        'NaN',
      ]);
      const held = value(ce, ['l', restricted]);
      ce.assign('N', 3);
      expect([route, held.at(1)?.json, held.at(2)?.json]).toEqual([
        route,
        'NaN',
        2,
      ]);
      expect([route, value(ce, ['l', restricted]).json]).toEqual([
        route,
        ['List', 'NaN', 2, 3],
      ]);
      // A value that is not a point is still refused.
      expect([route, errorCode(value(ce, ['l', 'NaN']))]).toEqual([
        route,
        'incompatible-type',
      ]);
      expect([route, errorCode(value(ce, ['l', ['Tuple', 1, "'a'"]]))]).toEqual(
        [route, 'incompatible-type']
      );
    }
  });

  test('broadcastable<number | list<number>>: one rank', () => {
    const ce = engine();
    define(
      ce,
      'g',
      fn(['Length', 's'], typed('s', 'broadcastable<number | list<number>>'))
    );
    expect(
      value(ce, ['g', ['List', ['List', 1, 2], ['List', 3, 4, 5]]]).json
    ).toEqual(['List', 2, 3]);
  });

  test('number | list<number> (no broadcastable): a list binds whole, a matrix is incompatible-type', () => {
    const ce = engine();
    define(ce, 'g', fn(['Add', 's', 1], typed('s', 'number | list<number>')));
    expect(value(ce, ['g', ['List', 1, 2]]).json).toEqual(['List', 2, 3]);
    expect(
      errorCode(value(ce, ['g', ['List', ['List', 1, 2], ['List', 3, 4]]]))
    ).toBe('incompatible-type');
  });

  test('an overload set with a broadcastable clause binds whole', () => {
    const ce = engine();
    value(ce, [
      'DefineFunction',
      'm',
      fn(['Tuple', 'x', 'x'], typed('x', 'broadcastable<value>')),
    ]);
    value(ce, ['DefineFunction', 'm', fn('s', typed('s', 'string'))]);
    expect(value(ce, ['m', ['List', 1, 2]]).json).toEqual([
      'Tuple',
      ['List', 1, 2],
      ['List', 1, 2],
    ]);
    // A list is a `value`: the result of the clause describes the call.
    expect(ce.box(['m', ['List', 1, 2]] as never).type.toString()).toBe(
      'tuple<value, value>'
    );
  });

  test('an overload set: a list at a broadcastable<number> clause is typed unknown', () => {
    // The clause receives the list whole, and its result `number` is the
    // result for one number.
    const ce = engine();
    value(ce, [
      'DefineFunction',
      'm',
      fn(['Add', 'x', 1], typed('x', 'broadcastable<number>')),
    ]);
    value(ce, ['DefineFunction', 'm', fn('s', typed('s', 'string'))]);
    const type = (x: Json) => ce.box(x as never).type.toString();
    expect(value(ce, ['m', ['List', 1, 2]]).json).toEqual(['List', 2, 3]);
    expect(type(['m', ['List', 1, 2]])).toBe('unknown');
    ce.declare('L', 'list<number>');
    expect(type(['m', 'L'])).toBe('unknown');
    ce.declare('z', 'number | list<number>');
    expect(type(['m', 'z'])).toBe('unknown');
    // A number and a string select a clause, and keep its result. A union
    // of the two holds no collection.
    expect(type(['m', 3])).toBe('number');
    expect(type(['m', { str: 'a' }])).toBe('string');
    ce.declare('y', 'number | string');
    expect(type(['m', 'y'])).not.toBe('unknown');
    // The type of a call that a body holds (the descriptor route).
    define(ce, 'g', fn(['m', ['List', 'u', 'u']], typed('u', 'number')));
    expect(value(ce, ['g', 2]).json).toEqual(['List', 3, 3]);
    expect(type(['g', 2])).not.toBe('number');
  });

  test('an overload set: a clause that cannot take the arguments of the call is not read', () => {
    const ce = engine();
    value(ce, [
      'DefineFunction',
      'm',
      fn(['Add', 'x', 1], typed('x', 'broadcastable<number>')),
    ]);
    value(ce, [
      'DefineFunction',
      'm',
      fn(['Length', 'xs'], typed('xs', 'list<number>'), typed('k', 'integer')),
    ]);
    expect(value(ce, ['m', ['List', 1, 2], 0]).json).toBe(2);
    expect(ce.box(['m', ['List', 1, 2], 0] as never).type.toString()).toBe(
      'integer | signed_infinity'
    );
  });
});

describe('Values returned by parameter binding', () => {
  test('g(s) := 5 on [1, 2] is 5', () => {
    const ce = engine();
    define(ce, 'g', fn(5, 's'));
    expect(value(ce, ['g', ['List', 1, 2]]).json).toBe(5);
  });

  test('#665: Apply(Function(s, s, r), [1, 2, 3], []) is [1, 2, 3]', () => {
    const ce = engine();
    expect(
      value(ce, ['Apply', fn('s', 's', 'r'), ['List', 1, 2, 3], ['List']]).json
    ).toEqual(['List', 1, 2, 3]);
  });

  test('#665: the self-application accumulator gives [3, [2, [1, []]]]', () => {
    const ce = engine();
    define(
      ce,
      'f',
      fn(
        [
          'If',
          ['Equal', ['Length', 'L'], 0],
          'a',
          ['g', 'g', ['Rest', 'L'], ['List', ['First', 'L'], 'a']],
        ],
        'g',
        'L',
        'a'
      )
    );
    expect(value(ce, ['f', 'f', ['List', 1, 2, 3], ['List']]).json).toEqual([
      'List',
      3,
      ['List', 2, ['List', 1, ['List']]],
    ]);
  });

  test('a body of operators that map still maps: If, Sin, Length', () => {
    const ce = engine();
    define(ce, 'p', fn(['If', ['Greater', 'x', 0], 1, 0], 'x'));
    expect(value(ce, ['p', ['List', 1, -1]]).json).toEqual(['List', 1, 0]);
    define(ce, 'q', fn(['Length', 'u'], 'u'));
    expect(value(ce, ['q', ['List', 3, 4]]).json).toBe(2);
  });
});

describe('THE LAZY MAP OF AN UNTYPED BODY', () => {
  // `f := x ↦ x^2 + 1` over `Range(1, 1e8)` computes no element eagerly. The
  // value is `Add(Map(…), 1)`, which counts and reads its elements; a lazy
  // `Map` of the whole body would need the body typed at each call.
  const literal = fn(['Add', ['Power', 'x', 2], 1], 'x');
  const range = ['Range', 1, 100000000];
  const check = (call: Expression) => {
    const r = call.evaluate();
    expect(r.count).toBe(100000000);
    expect(r.at(3)?.json).toBe(10);
    expect(r.type.matches(call.type)).toBe(true);
  };
  test('named', () => {
    const ce = engine();
    define(ce, 'f', literal);
    check(ce.box(['f', range] as never));
  });
  test('Apply', () => {
    const ce = engine();
    check(ce.box(['Apply', literal, range] as never));
  });
  test('DefineFunction', () => {
    const ce = engine();
    value(ce, ['DefineFunction', 'f', literal]);
    check(ce.box(['f', range] as never));
  });
  test('declared broadcastable<number>: a lazy Map', () => {
    const ce = engine();
    ce.declare('f', '(broadcastable<number>) -> number');
    define(ce, 'f', literal);
    const r = value(ce, ['f', range]);
    expect(r.isLazyCollection).toBe(true);
    expect(r.count).toBe(100000000);
    expect(r.at(3)?.json).toBe(10);
  });
});

/** The value `x` with each `Error` replaced by its error code, so that the
 * routes compare without the breadcrumb, which names the callee. */
function shape(x: Expression): Json {
  if (x.operator === 'Error') return ['Error', errorCode(x)];
  if (x.operator === 'List' || x.operator === 'Tuple')
    return [x.operator, ...x.ops!.map(shape)];
  return x.json;
}

describe('A list at broadcastable<T> maps on every call route', () => {
  // Broadcast wins: a list maps also when `T` admits it whole, one rank
  // when `T` can hold a list. The named route is the reference.
  const lit = (T: string): Json =>
    fn(['Length', 'x'], typed('x', `broadcastable<${T}>`));
  for (const T of ['value', 'any', 'number | list<number>', 'list<number>'])
    for (const arg of [
      ['List', ['List', 1, 2], ['List', 3, 4, 5]],
      ['List', 1, 2],
    ] as Json[])
      test(`${JSON.stringify(arg)} at broadcastable<${T}>`, async () => {
        const ce = engine();
        define(ce, 'g', lit(T));
        ce.declare('h', `(broadcastable<${T}>) -> integer`);
        define(ce, 'h', lit(T));
        const named = value(ce, ['g', arg]);
        expect(named.operator).toBe('List');
        const want = shape(named);
        for (const json of [
          ['g', arg],
          ['h', arg],
          [lit(T), arg],
          ['Apply', lit(T), arg],
        ]) {
          const x = ce.box(json as never);
          const v = x.evaluate();
          expect([json, shape(v)]).toEqual([json, want]);
          expect([json, x.type.toString()]).toEqual([
            json,
            expect.stringMatching(/^list</),
          ]);
          if (!v.ops!.some((c) => c.operator === 'Error'))
            expect(v.type.matches(x.type)).toBe(true);
        }
        const async = await ce
          .box(['Apply', lit(T), arg] as never)
          .evaluateAsync();
        expect(shape(async)).toEqual(want);
      });

  test('a tuple at broadcastable<value> binds whole on every route', async () => {
    const ce = engine();
    const literal = fn(['Length', 'x'], typed('x', 'broadcastable<value>'));
    define(ce, 'g', literal);
    ce.declare('h', '(broadcastable<value>) -> integer');
    define(ce, 'h', literal);
    const pt = ['Tuple', 1, 2];
    for (const json of [
      ['g', pt],
      ['h', pt],
      [literal, pt],
      ['Apply', literal, pt],
    ])
      expect([json, value(ce, json).json]).toEqual([json, 2]);
    expect(
      (await ce.box(['Apply', literal, pt] as never).evaluateAsync()).json
    ).toBe(2);
  });

  test('a string at broadcastable<string> binds whole on every route', () => {
    const ce = engine();
    const literal = fn(
      ['Tuple', 's', 's'],
      typed('s', 'broadcastable<string>')
    );
    define(ce, 'g', literal);
    for (const json of [
      ['g', "'abc'"],
      [literal, "'abc'"],
      ['Apply', literal, "'abc'"],
    ])
      expect([json, value(ce, json).json]).toEqual([
        json,
        ['Tuple', "'abc'", "'abc'"],
      ]);
  });

  test('a valueless list at broadcastable<any> holds the call', () => {
    const ce = engine();
    ce.declare('xs', 'list<integer>');
    define(ce, 'f', fn(7, typed('x', 'broadcastable<any>')));
    expect(value(ce, ['f', 'xs']).operator).toBe('f');
    ce.assign('xs', ce.box(['List', 1, 2] as never));
    expect(value(ce, ['f', 'xs']).json).toEqual(['List', 7, 7]);
  });
});

describe('TWO MAPPED TUPLES OF DIFFERENT LENGTHS', () => {
  const literal = fn(
    ['Add', 'a', 'b'],
    typed('a', 'broadcastable<real>'),
    typed('b', 'broadcastable<real>')
  );
  const A = ['Tuple', 1, 2];
  const B = ['Tuple', 10, 20, 30];
  test('incompatible-type on every route: no function maps over a tuple', async () => {
    const ce = engine();
    define(ce, 'g', literal);
    for (const json of [
      ['g', A, B],
      [literal, A, B],
      ['Apply', literal, A, B],
    ])
      expect([json, errorCode(value(ce, json))]).toEqual([
        json,
        'incompatible-type',
      ]);
    expect(
      errorCode(await ce.box(['Apply', literal, A, B] as never).evaluateAsync())
    ).toBe('incompatible-type');
  });
});

describe('THE HOLD OF A VALUELESS ARGUMENT COMPARES ONLY THE MAPPED POSITIONS', () => {
  // `c` is bound whole: its length is not compared with the list at `b`.
  const literal = fn(
    ['Add', 'a', 'b', ['Length', 'c']],
    typed('a', 'broadcastable<number>'),
    typed('b', 'broadcastable<number>'),
    typed('c', 'list<number>')
  );
  const call = (f: string): Json => [
    f,
    'xs',
    ['List', 1, 2],
    ['List', 10, 20, 30],
  ];
  test('an operator definition, sync and async', async () => {
    const ce = engine();
    ce.declare('xs', 'list<number>');
    define(ce, 'f', literal);
    expect(value(ce, call('f')).operator).toBe('f');
    expect((await ce.box(call('f') as never).evaluateAsync()).operator).toBe(
      'f'
    );
    ce.assign('xs', ce.box(['List', 5, 6] as never));
    expect(value(ce, call('f')).json).toEqual(['List', 9, 11]);
  });
  test('a value definition (a declared signature), sync and async', async () => {
    const ce = engine();
    ce.declare('xs', 'list<number>');
    ce.declare(
      'k',
      '(broadcastable<number>, broadcastable<number>, list<number>) -> number'
    );
    define(ce, 'k', literal);
    expect(value(ce, call('k')).operator).toBe('k');
    expect((await ce.box(call('k') as never).evaluateAsync()).operator).toBe(
      'k'
    );
  });
});

describe('A VALUELESS TUPLE AT A POSITION THAT MAPS TUPLES', () => {
  // `p: tuple<real, real>` is a tuple by its declaration, so the call is
  // refused before and after the assignment: no function maps over a tuple.
  const seven = fn(7, typed('x', 'broadcastable<real>'));
  const whole = fn(7, typed('x', 'broadcastable<tuple<real, real>>'));
  test('refused before and after the assignment, on every route', async () => {
    const ce = engine();
    ce.declare('p', 'tuple<real, real>');
    define(ce, 'f', seven);
    for (const json of [
      ['f', 'p'],
      ['Apply', seven, 'p'],
    ]) {
      const x = ce.box(json as never);
      expect([json, errorCode(x.evaluate())]).toEqual([
        json,
        'incompatible-type',
      ]);
      expect([json, errorCode(await x.evaluateAsync())]).toEqual([
        json,
        'incompatible-type',
      ]);
    }
    ce.assign('p', ce.box(['Tuple', 1, 2] as never));
    for (const json of [
      ['f', 'p'],
      ['Apply', seven, 'p'],
    ]) {
      const x = ce.box(json as never);
      expect([json, errorCode(x.evaluate())]).toEqual([
        json,
        'incompatible-type',
      ]);
      expect([json, errorCode(await x.evaluateAsync())]).toEqual([
        json,
        'incompatible-type',
      ]);
    }
  });
  test('a broadcastable<tuple<real, real>> slot binds it whole', () => {
    const ce = engine();
    ce.declare('p', 'tuple<real, real>');
    define(ce, 'g', whole);
    expect(value(ce, ['g', 'p']).json).toBe(7);
    expect(value(ce, ['Apply', whole, 'p']).json).toBe(7);
  });
});

describe('AN ARGUMENT BOUND WHOLE BESIDE A LAZY MAP', () => {
  // The lazy map (more than `MAX_SIZE_EAGER_COLLECTION` elements) compares
  // the lengths of the mapped arguments only: `L` is bound whole.
  const literal = fn(
    ['Add', 'x', ['Length', 'L']],
    typed('x', 'broadcastable<real>'),
    typed('L', 'list<real>')
  );
  const whole = ['List', 1, 2, 3];
  for (const n of [50, 200])
    test(`Range(1, ${n}) on every route, sync and async`, async () => {
      const ce = engine();
      define(ce, 'g', literal);
      const range = ['Range', 1, n];
      for (const json of [
        ['g', range, whole],
        [literal, range, whole],
        ['Apply', literal, range, whole],
      ]) {
        for (const r of [
          value(ce, json),
          await ce.box(json as never).evaluateAsync(),
        ]) {
          expect([json, r.count]).toEqual([json, n]);
          expect([json, [1, 2, 3].map((k) => r.at(k)?.json)]).toEqual([
            json,
            [4, 5, 6],
          ]);
        }
      }
    });

  test('two mapped lists of different lengths are incompatible-dimensions', async () => {
    const ce = engine();
    const both = fn(
      ['Add', 'x', 'y'],
      typed('x', 'broadcastable<real>'),
      typed('y', 'broadcastable<real>')
    );
    define(ce, 'g', both);
    const range = ['Range', 1, 200];
    for (const json of [
      ['g', range, whole],
      [both, range, whole],
      ['Apply', both, range, whole],
    ]) {
      expect([json, errorCode(value(ce, json))]).toEqual([
        json,
        'incompatible-dimensions',
      ]);
      expect([
        json,
        errorCode(await ce.box(json as never).evaluateAsync()),
      ]).toEqual([json, 'incompatible-dimensions']);
    }
  });
});

describe('A PARTIAL APPLICATION NEVER MAPS', () => {
  // The partial application of a literal holds each supplied argument
  // whole, a list or a tuple at a parameter declared `broadcastable<T>`
  // included, and the call maps when its last argument arrives
  // (`docs/EFFECTS-MODEL.md`, "Currying / partial application").
  const literal = fn(
    ['Add', 'x', 'y'],
    typed('x', 'broadcastable<real>'),
    typed('y', 'real')
  );
  const withDefault = fn(
    ['Add', 'x', 'y', 'k'],
    typed('x', 'broadcastable<real>'),
    typed('y', 'real'),
    ['Optional', 'k', 2]
  );
  const withRest = fn(
    ['Add', 'x', 'y', ['Length', 'r']],
    typed('x', 'broadcastable<real>'),
    typed('y', 'real'),
    ['Spread', 'r']
  );
  const holds = async (ce: ComputeEngine, json: Json, want?: Json) => {
    const x = ce.box(json as never);
    const v = x.evaluate();
    if (want !== undefined) expect([json, v.json]).toEqual([json, want]);
    expect([json, v.type.matches(x.type)]).toEqual([json, true]);
    expect([json, (await x.evaluateAsync()).json]).toEqual([json, v.json]);
    return v;
  };
  for (const [arg, want] of [
    [
      ['List', 1, 2],
      ['List', 11, 12],
    ],
  ] as [Json, Json][])
    test(`${JSON.stringify(arg)}: one residual; the completed call is the full call`, async () => {
      const ce = engine();
      for (const json of [
        [literal, arg],
        ['Apply', literal, arg],
      ]) {
        const v = await holds(ce, json);
        expect([json, v.operator]).toEqual([json, 'Function']);
        expect([json, ce.box(json as never).type.toString()]).toEqual([
          json,
          '(y: real) -> any',
        ]);
      }
      for (const json of [
        [[literal, arg], 10],
        ['Apply', [literal, arg], 10],
        ['Apply', ['Apply', literal, arg], 10],
        [literal, arg, 10],
      ])
        await holds(ce, json, want);
    });

  test('a tuple is refused at once: no function maps over a tuple', async () => {
    const ce = engine();
    const arg = ['Tuple', 1, 2];
    for (const json of [
      [literal, arg],
      ['Apply', literal, arg],
      [[literal, arg], 10],
      ['Apply', [literal, arg], 10],
      ['Apply', ['Apply', literal, arg], 10],
      [literal, arg, 10],
    ]) {
      const x = ce.box(json as never);
      expect([json, errorCode(x.evaluate())]).toEqual([
        json,
        'incompatible-type',
      ]);
      expect([json, errorCode(await x.evaluateAsync())]).toEqual([
        json,
        'incompatible-type',
      ]);
    }
  });

  test('a scalar keeps the result of the signature', async () => {
    const ce = engine();
    expect(ce.box([literal, 5] as never).type.toString()).toBe(
      '(y: real) -> real'
    );
    await holds(ce, [[literal, 5], 10], 15);
  });

  test('a parameter with a default or a rest parameter', async () => {
    const ce = engine();
    const xs = ['List', 1, 2];
    for (const f of [withDefault, withRest]) {
      const v = await holds(ce, [f, xs]);
      expect(v.operator).toBe('Function');
    }
    await holds(ce, [[withDefault, xs], 10], ['List', 13, 14]);
    await holds(ce, [withDefault, xs, 10], ['List', 13, 14]);
    await holds(ce, [[withRest, xs], 10], ['List', 11, 12]);
    await holds(ce, [withRest, xs, 10], ['List', 11, 12]);
  });

  test('the named route: one residual, as for the literal (CE-1264)', async () => {
    const ce = engine();
    define(ce, 'g', literal);
    const xs = ['List', 1, 2];
    const v = await holds(ce, ['g', xs]);
    expect(v.operator).toBe('Function');
    expect(ce.box(['g', xs] as never).type.toString()).toBe('(y: real) -> any');
    expect(ce.box(['g', 5] as never).type.toString()).toBe('(y: real) -> real');
    for (const json of [
      [['g', xs], 10],
      ['Apply', ['g', xs], 10],
      ['g', xs, 10],
    ])
      await holds(ce, json, ['List', 11, 12]);
    await holds(ce, [['g', 5], 10], 15);
  });

  test('the named route: a parameter with a default or a rest parameter (CE-1264)', async () => {
    const ce = engine();
    define(ce, 'gd', withDefault);
    define(ce, 'gr', withRest);
    const xs = ['List', 1, 2];
    for (const name of ['gd', 'gr']) {
      const v = await holds(ce, [name, xs]);
      expect(v.operator).toBe('Function');
      expect(ce.box([name, 5] as never).type.toString()).toBe('function');
    }
    await holds(ce, [['gd', xs], 10], ['List', 13, 14]);
    await holds(ce, ['Apply', ['gd', 5], 10], 17);
    await holds(ce, [['gr', xs], 10], ['List', 11, 12]);
    // A function that returns the partial application is typed from it.
    for (const name of ['gd', 'gr']) {
      define(ce, `w_${name}`, fn([name, 't'], 't'));
      expect(ce.box(`w_${name}`).type.toString()).toBe(
        '(t: unknown) -> function'
      );
    }
  });
});

describe('A CURRIED CALL EQUALS THE FULL CALL', () => {
  // The residual of a partial application binds its own parameters whole
  // and hands every argument to the original literal, which maps once
  // (`docs/EFFECTS-MODEL.md`, "Currying / partial application"): with two
  // `broadcastable<real>` parameters, `L([1, 2])([10, 20])` is `[11, 22]`,
  // not a 2×2 list.
  const B = 'broadcastable<real>';
  const two = fn(['Add', 'x', 'y'], typed('x', B), typed('y', B));
  const three = fn(
    ['Add', 'x', ['Multiply', 10, 'y'], ['Multiply', 100, 'z']],
    typed('x', B),
    typed('y', B),
    typed('z', B)
  );
  // A return ascription: the literal checks it in each cell.
  const ascribed = fn(
    ['Block', ['Typed', ['Add', 'x', 'y'], "'real'"]],
    typed('x', B),
    typed('y', 'real')
  );
  const same = async (ce: ComputeEngine, json: Json, full: Json) => {
    const want = ce.box(full as never).evaluate();
    const x = ce.box(json as never);
    const v = x.evaluate();
    expect([json, v.json]).toEqual([json, want.json]);
    if (want.operator !== 'Error')
      expect([json, v.type.matches(x.type)]).toEqual([json, true]);
    expect([json, (await x.evaluateAsync()).json]).toEqual([json, want.json]);
  };
  const curried = (f: Json, a: Json, b: Json): Json[] => [
    [[f, a], b],
    ['Apply', [f, a], b],
    ['Apply', ['Apply', f, a], b],
  ];
  for (const [what, a, b] of [
    ['two lists of equal length', ['List', 1, 2], ['List', 10, 20]],
    ['two lists of different lengths', ['List', 1, 2], ['List', 10, 20, 30]],
    ['a list and a scalar', ['List', 1, 2], 10],
    ['a scalar and a list', 5, ['List', 10, 20]],
  ] as [string, Json, Json][])
    test(what, async () => {
      const ce = engine();
      for (const json of curried(two, a, b)) await same(ce, json, [two, a, b]);
    });

  test('a tuple and a list is refused on every route: no function maps over a tuple', async () => {
    const ce = engine();
    const [a, b] = [
      ['Tuple', 1, 2],
      ['List', 10, 20],
    ];
    for (const json of [...curried(two, a, b), [two, a, b]]) {
      const x = ce.box(json as never);
      expect([json, errorCode(x.evaluate())]).toEqual([
        json,
        'incompatible-type',
      ]);
      expect([json, errorCode(await x.evaluateAsync())]).toEqual([
        json,
        'incompatible-type',
      ]);
    }
  });

  test('the values of the full call', () => {
    const ce = engine();
    expect(
      value(ce, ['Apply', ['Apply', two, ['List', 1, 2]], ['List', 10, 20]])
        .json
    ).toEqual(['List', 11, 22]);
    expect(
      errorCode(
        value(ce, [
          'Apply',
          ['Apply', two, ['List', 1, 2]],
          ['List', 10, 20, 30],
        ])
      )
    ).toBe('incompatible-dimensions');
  });

  test('three parameters curried one at a time', async () => {
    const ce = engine();
    const [a, b, c] = [
      ['List', 1, 2],
      ['List', 3, 4],
      ['List', 5, 6],
    ];
    for (const json of [
      ['Apply', ['Apply', ['Apply', three, a], b], c],
      [[[three, a], b], c],
      ['Apply', ['Apply', three, a, b], c],
    ])
      await same(ce, json, [three, a, b, c]);
    expect(
      value(ce, ['Apply', ['Apply', ['Apply', three, a], b], c]).json
    ).toEqual(['List', 531, 642]);
  });

  test('a return ascription is checked in each cell', async () => {
    const ce = engine();
    for (const json of curried(ascribed, ['List', 1, 2], 10))
      await same(ce, json, [ascribed, ['List', 1, 2], 10]);
    expect(
      value(ce, ['Apply', ['Apply', ascribed, ['List', 1, 2]], 10]).json
    ).toEqual(['List', 11, 12]);
  });
});

describe('A PARAMETER TYPED broadcastable<T> BY INFERENCE BINDS WHOLE', () => {
  // `z` has no annotation: the `broadcastable<real>` slot of `L` that it is
  // passed to does not make it map (P1). `L` maps once, over `[1, 2]` and
  // the argument.
  const B = 'broadcastable<real>';
  const L = fn(['Add', 'x', 'y'], typed('x', B), typed('y', B));
  const wrap = fn(['Apply', L, ['List', 1, 2], 'z'], 'z');
  for (const arg of [['List', 10, 20], 10, ['List', 10, 20, 30]] as Json[])
    test(`${JSON.stringify(arg)}: the value of L called directly`, async () => {
      const ce = engine();
      define(ce, 'gg', wrap);
      const want = value(ce, ['Apply', L, ['List', 1, 2], arg]);
      for (const json of [
        [wrap, arg],
        ['Apply', wrap, arg],
        ['gg', arg],
      ]) {
        const x = ce.box(json as never);
        const v = x.evaluate();
        expect([json, v.json]).toEqual([json, want.json]);
        if (want.operator !== 'Error')
          expect([json, v.type.matches(x.type)]).toEqual([json, true]);
        expect([json, (await x.evaluateAsync()).json]).toEqual([
          json,
          want.json,
        ]);
      }
    });
});

describe('A TUPLE BOUND WHOLE BY INFERENCE IS REFUSED BY THE broadcastable<T> SLOT', () => {
  // `z` binds the tuple whole; `L` then refuses it in each cell of the list
  // beside it: no function maps over a tuple. The call of `L` on the
  // literal tuple is refused as a whole.
  const B = 'broadcastable<real>';
  const L = fn(['Add', 'x', 'y'], typed('x', B), typed('y', B));
  const wrap = fn(['Apply', L, ['List', 1, 2], 'z'], 'z');
  const arg = ['Tuple', 10, 20];
  test('a list of incompatible-type errors, one per cell, on every route', async () => {
    const ce = engine();
    define(ce, 'gg', wrap);
    for (const json of [
      [wrap, arg],
      ['Apply', wrap, arg],
      ['gg', arg],
    ]) {
      const x = ce.box(json as never);
      for (const v of [x.evaluate(), await x.evaluateAsync()]) {
        expect([json, v.operator]).toEqual([json, 'List']);
        expect([json, v.ops!.map((cell) => errorCode(cell))]).toEqual([
          json,
          ['incompatible-type', 'incompatible-type'],
        ]);
      }
    }
  });
  test('the call of L on the literal tuple is incompatible-type', () => {
    const ce = engine();
    expect(errorCode(value(ce, ['Apply', L, ['List', 1, 2], arg]))).toBe(
      'incompatible-type'
    );
  });
});

describe('ce.declare WITH evaluate READS THE ANNOTATIONS OF THE LITERAL', () => {
  // `ce.declare('f', {evaluate: literal})` with no signature behaves as
  // `ce.assign('f', literal)`.
  const B = 'broadcastable<real>';
  const L = fn(['Add', 'x', 'y'], typed('x', B), typed('y', B));
  const seven = fn(7, typed('x', B));
  const both = (ce: ComputeEngine) => {
    ce.declare('fd', { evaluate: ce.box(L as never) } as never);
    define(ce, 'fa', L);
    ce.declare('hd', { evaluate: ce.box(seven as never) } as never);
    define(ce, 'ha', seven);
  };
  const same = async (ce: ComputeEngine, d: Json, a: Json) => {
    const x = ce.box(d as never);
    const want = ce.box(a as never);
    const v = x.evaluate();
    const w = want.evaluate();
    const strip = (j: Json) => JSON.stringify(j).replace(/"'?(fd|hd)'?"/g, '');
    const stripA = (j: Json) => JSON.stringify(j).replace(/"'?(fa|ha)'?"/g, '');
    expect([d, strip(v.json)]).toEqual([d, stripA(w.json)]);
    expect([d, x.type.toString()]).toEqual([d, want.type.toString()]);
    expect([d, v.type.matches(x.type)]).toEqual([d, w.type.matches(want.type)]);
    expect([d, strip((await x.evaluateAsync()).json)]).toEqual([
      d,
      stripA(w.json),
    ]);
  };
  test('lists, tuples (refused) and a scalar', async () => {
    const ce = engine();
    both(ce);
    for (const [a, b] of [
      [
        ['List', 1, 2],
        ['List', 10, 20],
      ],
      [
        ['Tuple', 1, 2],
        ['List', 10, 20],
      ],
      [
        ['Tuple', 1, 2],
        ['Tuple', 10, 20],
      ],
      [5, ['List', 10, 20]],
    ] as [Json, Json][])
      await same(ce, ['fd', a, b], ['fa', a, b]);
    expect(value(ce, ['fd', ['List', 1, 2], ['List', 10, 20]]).json).toEqual([
      'List',
      11,
      22,
    ]);
  });
  test('a tuple symbol, valueless then assigned', async () => {
    const ce = engine();
    both(ce);
    ce.declare('p', 'tuple<real, real>');
    await same(ce, ['hd', 'p'], ['ha', 'p']);
    expect(errorCode(value(ce, ['hd', 'p']))).toBe('incompatible-type');
    ce.assign('p', ce.box(['Tuple', 1, 2] as never));
    await same(ce, ['hd', 'p'], ['ha', 'p']);
    expect(errorCode(value(ce, ['hd', 'p']))).toBe('incompatible-type');
  });
});

describe('A FUNCTION LITERAL RETURNED BY A CALL', () => {
  // The parameter types of the returned literal that the body inferred are
  // not a contract (P1); an annotated one is (P2).
  test('an inferred parameter type does not refuse a list', async () => {
    const ce = engine();
    define(ce, 'mk', fn(fn(['Add', ['At', 'p', 1], 'n'], 'p'), 'n'));
    for (const json of [
      ['Apply', ['mk', 1], ['List', 3, 4]],
      [
        ['mk', 1],
        ['List', 3, 4],
      ],
    ]) {
      const x = ce.box(json as never);
      const v = x.evaluate();
      expect([json, v.json]).toEqual([json, 4]);
      expect([json, x.type.toString()]).not.toEqual([json, 'error']);
      expect([json, v.type.matches(x.type)]).toEqual([json, true]);
      expect([json, (await x.evaluateAsync()).json]).toEqual([json, 4]);
    }
  });
  test('an annotated parameter type refuses a list', () => {
    const ce = engine();
    define(ce, 'mk2', fn(fn(['Add', 'p', 'n'], typed('p', 'real')), 'n'));
    const x = ce.box(['Apply', ['mk2', 1], ['List', 3, 4]] as never);
    expect(x.type.toString()).toBe('error');
    expect(errorCode(x.evaluate())).toBe('incompatible-type');
  });
});

describe('A TUPLE AT broadcastable<real> IS REFUSED AT EVERY SIZE', () => {
  // A tuple is one value: no function maps over its components, whatever
  // its size.
  const inc = fn(['Add', 'x', 1], typed('x', 'broadcastable<real>'));
  for (const n of [3, 101])
    test(`${n} components, on every route`, async () => {
      const ce = engine();
      define(ce, 'f', inc);
      const t = ['Tuple', ...Array.from({ length: n }, (_, i) => i)];
      for (const json of [
        [inc, t],
        ['Apply', inc, t],
        ['f', t],
      ]) {
        const x = ce.box(json as never);
        expect([n, json[0], errorCode(x.evaluate())]).toEqual([
          n,
          json[0],
          'incompatible-type',
        ]);
        expect([n, json[0], errorCode(await x.evaluateAsync())]).toEqual([
          n,
          json[0],
          'incompatible-type',
        ]);
      }
    });
});

describe('THE CALL THAT COMPLETES A PARTIAL APPLICATION', () => {
  // The completed call is typed with every argument, the ones of the
  // partial application included (P1: `x` binds the list whole).
  const routes = (f: Json, a: Json, b: Json): Json[] => [
    [[f, a], b],
    ['Apply', [f, a], b],
    [f, a, b],
  ];
  const check = async (ce: ComputeEngine, json: Json, want: Json) => {
    const x = ce.box(json as never);
    const v = x.evaluate();
    expect([json, v.json]).toEqual([json, want]);
    expect([json, v.type.matches(x.type)]).toEqual([json, true]);
    expect([json, (await x.evaluateAsync()).json]).toEqual([json, want]);
    return x.type.toString();
  };
  test('a list bound whole by the partial application', async () => {
    const ce = engine();
    define(
      ce,
      'h8',
      fn(['Add', ['Sqrt', 'x'], ['At', 'a', 1], ['At', 'a', 2]], 'x', 'a')
    );
    for (const json of routes('h8', ['List', 1, 4], ['Tuple', 10, 20]))
      await check(ce, json, ['List', 31, 32]);
  });
  test('a parameter type inferred from the body is not a contract', async () => {
    const ce = engine();
    define(ce, 'h7', fn(['Add', ['Max', 'x', 0], ['At', 'a', 1]], 'x', 'a'));
    const types = new Set<string>();
    for (const json of routes('h7', ['List', 1, -2], ['Tuple', 10, 20]))
      types.add(await check(ce, json, 11));
    expect([...types]).toHaveLength(1);
    expect([...types][0]).not.toBe('error');
  });
  test('a partial application of a literal', async () => {
    const ce = engine();
    for (const json of routes(
      fn(['Add', 'x', 'y'], 'x', 'y'),
      ['List', 1, 2],
      10
    ))
      await check(ce, json, ['List', 11, 12]);
  });
});

describe('A late argument beside a mapped parameter', () => {
  // `(a: broadcastable<number>, b: number)` with `[1, 2]` at `a` and a
  // symbol `u` at `b` that is assigned `[3, 4]` after the call is boxed: the
  // evaluation gives the `incompatible-type` error of the call, as the call
  // boxed with `[3, 4]` does, on every route. It was `[[4, 5], [5, 6]]` on
  // the named route and a list of two errors on the others.
  const annotated = fn(
    ['Add', 'a', 'b'],
    typed('a', 'broadcastable<number>'),
    typed('b', 'number')
  );
  const routes: [string, (ce: ComputeEngine, xs: Json) => Json[]][] = [
    [
      'a declared signature',
      (ce, xs) => {
        ce.declare('f', '(broadcastable<number>, number) -> number');
        define(ce, 'f', fn(['Add', 'a', 'b'], 'a', 'b'));
        return ['f', xs, 'u'];
      },
    ],
    [
      'an annotated literal assigned to a name',
      (ce, xs) => {
        define(ce, 'f', annotated);
        return ['f', xs, 'u'];
      },
    ],
    [
      'an annotated literal declared as the value of a name',
      (ce, xs) => {
        ce.declare('f', { value: ce.box(annotated as never) } as never);
        return ['f', xs, 'u'];
      },
    ],
    // The signature of `ce.declare` is the contract, also when the literal
    // of `evaluate` annotates nothing.
    [
      'ce.declare with a signature and an evaluate literal',
      (ce, xs) => {
        ce.declare('f', {
          signature: '(broadcastable<number>, number) -> number',
          evaluate: fn(['Add', 'a', 'b'], 'a', 'b'),
        } as never);
        return ['f', xs, 'u'];
      },
    ],
    [
      'ce.declare with a signature and a JavaScript handler',
      (ce, xs) => {
        ce.declare('f', {
          signature: '(broadcastable<number>, number) -> number',
          evaluate: (ops: ReadonlyArray<Expression>) => {
            // The handler is never called with a collection at `b`.
            if (ops[1].isCollection) throw new Error('a collection at b');
            return ce.box(['Add', ops[0], ops[1]]).evaluate();
          },
        });
        return ['f', xs, 'u'];
      },
    ],
    ['Apply', (_ce, xs) => ['Apply', annotated, xs, 'u']],
    ['the literal applied directly', (_ce, xs) => [annotated, xs, 'u']],
  ];
  for (const [what, route] of routes)
    for (const xs of [
      ['List', 1, 2],
      ['Range', 1, 1e8],
    ] as Json[])
      for (const utype of ['unknown', 'number | list<number>'])
        test(`${what}, ${JSON.stringify(xs)}, u: ${utype}`, async () => {
          const ce = engine();
          ce.declare('u', utype);
          const json = route(ce, xs);
          const x = ce.box(json as never);
          ce.assign('u', ce.box(['List', 3, 4]));
          const v = x.evaluate();
          expect([json, errorCode(v)]).toEqual([json, 'incompatible-type']);
          expect((await x.evaluateAsync()).json).toEqual(v.json);
          const boxed = json.map((j) => (j === 'u' ? ['List', 3, 4] : j));
          expect(errorCode(value(ce, boxed))).toBe('incompatible-type');
        });

  // The check reads the shape of the value: a list is a list whatever its
  // elements are. With `x` free, `u := [x]` at `b: number` is the error of
  // the call, also when the mapped list is empty. It was `[]`, and with
  // `[1, 2]` at `a` a list of two errors, or `[[x + 1], [x + 2]]` where the
  // literal annotates nothing.
  for (const [what, route] of routes)
    for (const xs of [['List'], ['List', 1, 2]] as Json[])
      test(`a late list that holds a free symbol: ${what}, ${JSON.stringify(xs)}`, async () => {
        const ce = engine();
        const json = route(ce, xs);
        const x = ce.box(json as never);
        ce.assign('u', ce.box(['List', 'x']));
        const v = x.evaluate();
        expect([json, errorCode(v)]).toEqual([json, 'incompatible-type']);
        expect((await x.evaluateAsync()).json).toEqual(v.json);
      });

  test('a union argument with no value holds the call; a number then maps', () => {
    const ce = engine();
    ce.declare('u', 'number | list<number>');
    ce.declare('f', '(broadcastable<number>, number) -> number');
    define(ce, 'f', fn(['Add', 'a', 'b'], 'a', 'b'));
    ce.declare('g', {
      signature: '(broadcastable<number>, number) -> number',
      evaluate: fn(['Add', 'a', 'b'], 'a', 'b'),
    } as never);
    const calls: Json[] = [
      ['f', ['List', 1, 2], 'u'],
      ['g', ['List', 1, 2], 'u'],
      ['Apply', annotated, ['List', 1, 2], 'u'],
    ];
    for (const json of calls) {
      const x = ce.box(json as never);
      expect([json, x.evaluate().json]).toEqual([json, x.json]);
    }
    ce.assign('u', 5);
    for (const json of calls)
      expect([json, value(ce, json).json]).toEqual([json, ['List', 6, 7]]);
  });

  test('named arguments are put in place first: the same error', () => {
    // `f(b: u, a: [1, 2])`: the call is boxed with its arguments in the
    // order of the parameters, and `u := [3, 4]` is the error of the call.
    for (const declared of [true, false]) {
      const ce = engine();
      if (declared)
        ce.declare('f', {
          signature: '(a: broadcastable<number>, b: number) -> number',
          evaluate: fn(['Add', 'a', 'b'], 'a', 'b'),
        } as never);
      else define(ce, 'f', annotated);
      ce.declare('u', 'number | list<number>');
      const x = ce.box([
        'f',
        ['NamedArgument', "'b'", 'u'],
        ['NamedArgument', "'a'", ['List', 1, 2]],
      ] as never);
      expect(x.json).toEqual(['f', ['List', 1, 2], 'u']);
      ce.assign('u', ce.box(['List', 3, 4]));
      expect([declared, errorCode(x.evaluate())]).toEqual([
        declared,
        'incompatible-type',
      ]);
      ce.assign('u', 5);
      expect(x.evaluate().json).toEqual(['List', 6, 7]);
    }
  });
});

describe('A SYMBOLIC INTEGER BESIDE A MAP AND A VALUELESS LIST', () => {
  // `h(k: integer, L: list<number>, x: broadcastable<number>)` with `m`
  // undeclared and `L: list<number>` with no value: `h(m, L, [1, 2])` maps,
  // as on `main`. `m` stands for a number, and `L` satisfies its own
  // parameter: neither is a reason to hold the call. The call stayed
  // unevaluated on the route of a declared signature, where one argument
  // passed each half of the test of the hold.
  const body = ['Add', ['Multiply', 'k', 'x'], ['Length', 'L']];
  const annotated = fn(
    body,
    typed('k', 'integer'),
    typed('L', 'list<number>'),
    typed('x', 'broadcastable<number>')
  );
  const signature = '(integer, list<number>, broadcastable<number>) -> number';
  const want = [
    'List',
    ['Add', 'm', ['Length', 'L']],
    ['Add', ['Multiply', 2, 'm'], ['Length', 'L']],
  ];
  const routes: [string, (ce: ComputeEngine) => void][] = [
    ['an annotated literal', (ce) => define(ce, 'h', annotated)],
    [
      'a declared signature',
      (ce) => {
        ce.declare('h', signature);
        define(ce, 'h', fn(body, 'k', 'L', 'x'));
      },
    ],
    [
      'ce.declare with a signature and an evaluate literal',
      (ce) =>
        ce.declare('h', {
          signature,
          evaluate: fn(body, 'k', 'L', 'x'),
        } as never),
    ],
  ];
  for (const [what, setup] of routes)
    test(what, async () => {
      const ce = engine();
      ce.declare('L', 'list<number>');
      setup(ce);
      const x = ce.box(['h', 'm', 'L', ['List', 1, 2]]);
      expect(x.evaluate().json).toEqual(want);
      expect((await x.evaluateAsync()).json).toEqual(want);
    });
});

describe('A CALLBACK WITH A DECLARED SCALAR PARAMETER REFUSES A ROW', () => {
  // Under P2 a user function with a parameter declared `number` refuses a
  // row, as `f([1, 2])` does; only a parameter declared `broadcastable<T>`
  // maps it (P3), and a parameter with no declaration binds it whole (P1).
  // A library operator maps over the row operator-wide.
  const rows = ['List', ['List', 1, 2], ['List', 3, 4, 5]];
  const each = (x: Expression): Json[] =>
    Array.from(x.evaluate().each()).map((e) => e.json);

  test('a declared (number) -> number: the Map is a type error', () => {
    const ce = engine();
    ce.declare('f', '(number) -> number');
    define(ce, 'f', fn(['Multiply', 2, 'x'], 'x'));
    ce.declare('xs', 'list<list<number>>');
    for (const json of [
      ['Map', 'f', rows],
      ['Map', 'f', 'xs'],
    ])
      expect([json, ce.box(json as never).type.toString()]).toEqual([
        json,
        'error',
      ]);
  });

  test('an annotated literal in place: the Map is a type error', () => {
    const ce = engine();
    const x = ce.box([
      'Map',
      fn(['Multiply', 2, 'x'], typed('x', 'number')),
      rows,
    ] as never);
    expect(x.type.toString()).toBe('error');
  });

  for (const [what, param] of [
    ['broadcastable<number>', typed('x', 'broadcastable<number>')],
    ['no declaration', 'x'],
  ] as [string, Json][])
    test(`a parameter with ${what} keeps its value`, () => {
      const ce = engine();
      const literal = fn(['Multiply', 2, 'x'], param);
      define(ce, 'g', literal);
      for (const json of [
        ['Map', 'g', rows],
        ['Map', literal, rows],
      ]) {
        const x = ce.box(json as never);
        expect([json, x.type.toString()]).not.toEqual([json, 'error']);
        expect([json, each(x)]).toEqual([
          json,
          [
            ['List', 2, 4],
            ['List', 6, 8, 10],
          ],
        ]);
      }
    });

  test('a library operator still maps over each row', () => {
    const ce = engine();
    const x = ce.box(['Map', 'Sqrt', ['List', ['List', 1, 4], ['List', 9]]]);
    expect(x.type.toString()).not.toBe('error');
    expect(each(x)).toEqual([
      ['List', 1, 2],
      ['List', 3],
    ]);
  });
});

describe('A PARTIAL APPLICATION OF A NAME THAT HOLDS A LITERAL', () => {
  // A name declared with a literal as its value (an Epsil `let`) is applied
  // as the literal: its partial application is one residual that holds the
  // list whole, and the completing call maps, as `Apply` does. It was a
  // list of residuals, one per element.
  const literal = fn(
    ['Add', 'x', 'y'],
    typed('x', 'broadcastable<real>'),
    typed('y', 'real')
  );
  const three = fn(
    ['Add', 'x', ['Multiply', 10, 'y'], ['Multiply', 100, 'z']],
    typed('x', 'broadcastable<real>'),
    typed('y', 'real'),
    typed('z', 'real')
  );
  test('one residual, then the full call', async () => {
    const ce = engine();
    ce.declare('L', { value: ce.box(literal as never) } as never);
    const partial = ce.box(['L', ['List', 1, 2]]);
    expect(partial.type.toString()).toBe('(y: real) -> any');
    expect(partial.evaluate().operator).toBe('Function');
    for (const json of [
      ['Apply', ['L', ['List', 1, 2]], 10],
      ['L', ['List', 1, 2], 10],
    ]) {
      const x = ce.box(json as never);
      expect([json, x.evaluate().json]).toEqual([json, ['List', 11, 12]]);
      expect([json, (await x.evaluateAsync()).json]).toEqual([
        json,
        ['List', 11, 12],
      ]);
    }
  });

  test('a parameter with a default or a rest parameter: one residual typed function', async () => {
    const withDefault = fn(
      ['Add', 'x', 'y', 'k'],
      typed('x', 'broadcastable<real>'),
      typed('y', 'real'),
      ['Optional', 'k', 2]
    );
    const withRest = fn(
      ['Add', 'x', 'y'],
      typed('x', 'broadcastable<real>'),
      typed('y', 'real'),
      ['Spread', 'r']
    );
    for (const [f, full] of [
      [withDefault, ['List', 13, 14]],
      [withRest, ['List', 11, 12]],
    ] as [Json, Json][]) {
      const ce = engine();
      ce.declare('L', { value: ce.box(f as never) } as never);
      // The name, `Apply` and the literal applied directly agree.
      for (const json of [
        ['L', ['List', 1, 2]],
        ['Apply', f, ['List', 1, 2]],
        [f, ['List', 1, 2]],
      ]) {
        const x = ce.box(json as never);
        const v = x.evaluate();
        expect([json, x.type.toString()]).toEqual([json, 'function']);
        expect([json, v.operator]).toEqual([json, 'Function']);
        expect([json, v.type.matches(x.type)]).toEqual([json, true]);
        expect([json, (await x.evaluateAsync()).json]).toEqual([json, v.json]);
      }
      for (const json of [
        ['Apply', ['L', ['List', 1, 2]], 10],
        ['L', ['List', 1, 2], 10],
      ]) {
        const x = ce.box(json as never);
        const v = x.evaluate();
        expect([json, v.json]).toEqual([json, full]);
        expect([json, v.type.matches(x.type)]).toEqual([json, true]);
      }
    }
  });

  test('three parameters applied one at a time', () => {
    const ce = engine();
    ce.declare('M', { value: ce.box(three as never) } as never);
    expect(
      value(ce, ['Apply', ['Apply', ['M', ['List', 1, 2]], 3], 4]).json
    ).toEqual(['List', 431, 432]);
    expect(value(ce, ['Apply', ['M', ['List', 1, 2], 3], 4]).json).toEqual([
      'List',
      431,
      432,
    ]);
  });
});

describe('THE CALL THAT COMPLETES A RESIDUAL WITH A LIST AT A STRICT PARAMETER', () => {
  // The residual binds its remaining parameter as the literal declares it:
  // a list at `y: real` is the `incompatible-type` error, and the
  // completing call is typed `error`. It was typed `real`.
  for (const [params, calls] of [
    [
      [typed('x', 'broadcastable<real>'), typed('y', 'real')],
      [
        ['Apply', ['L', 10], ['List', 1, 2]],
        [
          ['L', 10],
          ['List', 1, 2],
        ],
      ],
    ],
    [
      [typed('x', 'real'), typed('y', 'broadcastable<real>')],
      [
        [['L', ['List', 1, 2]], 10],
        ['Apply', ['L', ['List', 1, 2]], 10],
      ],
    ],
  ] as [Json[], Json[]][])
    test(JSON.stringify(params), async () => {
      const ce = engine();
      const literal = fn(['Add', 'x', 'y'], ...params);
      ce.declare('L', { value: ce.box(literal as never) } as never);
      for (const json of calls) {
        const x = ce.box(json as never);
        expect([json, x.type.toString()]).toEqual([json, 'error']);
        expect([json, errorCode(x.evaluate())]).toEqual([
          json,
          'incompatible-type',
        ]);
        expect([json, errorCode(await x.evaluateAsync())]).toEqual([
          json,
          'incompatible-type',
        ]);
      }
    });
});

describe('THE FULL CALL OF A NAME DECLARED WITH AN ANNOTATED LITERAL AS ITS VALUE', () => {
  // A parameter that the literal annotates other than `broadcastable<T>` is
  // strict (P2), and the call that it refuses is typed `error` through a
  // name declared with the literal as its value, as through a name assigned
  // the literal and the literal applied directly. `L(10, [1, 2])` was typed
  // `real` on the first route.
  const literal = fn(
    ['Add', 'x', 'y'],
    typed('x', 'broadcastable<real>'),
    typed('y', 'real')
  );
  const withDefault = fn(
    ['Add', 'x', 'y', 'k'],
    typed('x', 'broadcastable<real>'),
    typed('y', 'real'),
    ['Optional', 'k', 2]
  );
  const withRest = fn(
    ['Add', 'x', 'y'],
    typed('x', 'broadcastable<real>'),
    typed('y', 'real'),
    ['Spread', 'r']
  );
  const routes: [string, (ce: ComputeEngine, f: Json, call: Json[]) => Json][] =
    [
      [
        'declared as a value',
        (ce, f, call) => {
          ce.declare('L', { value: ce.box(f as never) } as never);
          return call;
        },
      ],
      [
        'assigned',
        (ce, f, call) => {
          define(ce, 'L', f);
          return call;
        },
      ],
      [
        'applied directly',
        (_ce, f, call) => call.map((x) => (x === 'L' ? f : x)),
      ],
    ];
  // [what, literal, call, type, value]
  const rows: [string, Json, Json[], string, Json][] = [
    [
      'a list at y',
      literal,
      ['L', 10, ['List', 1, 2]],
      'error',
      'incompatible-type',
    ],
    [
      'a tuple at y',
      literal,
      ['L', 10, ['Tuple', 1, 2]],
      'error',
      'incompatible-type',
    ],
    ['a string at y', literal, ['L', 10, "'ab'"], 'error', 'incompatible-type'],
    [
      'a parameter with a default',
      withDefault,
      ['L', 10, ['List', 1, 2]],
      'error',
      'incompatible-type',
    ],
    [
      'a rest parameter',
      withRest,
      ['L', 10, ['List', 1, 2]],
      'error',
      'incompatible-type',
    ],
    [
      'an unannotated literal binds the list whole',
      fn(['Add', 'x', 'y'], 'x', 'y'),
      ['L', 10, ['List', 1, 2]],
      'vector<integer^2>',
      ['List', 11, 12],
    ],
  ];
  for (const [what, f, call, type, want] of rows)
    for (const [route, setup] of routes)
      test(`${what}: ${route}`, async () => {
        const ce = engine();
        const json = setup(ce, f, call);
        const x = ce.box(json as never);
        expect(x.type.toString()).toBe(type);
        const v = x.evaluate();
        if (typeof want === 'string') expect(errorCode(v)).toBe(want);
        else expect(v.json).toEqual(want);
        expect((await x.evaluateAsync()).json).toEqual(v.json);
      });

  test('a list at the mapped parameter keeps its type', () => {
    const ce = engine();
    ce.declare('L', { value: ce.box(literal as never) } as never);
    const x = ce.box(['L', ['List', 1, 2], 10]);
    expect(x.type.toString()).toBe('vector<real^2>');
    expect(x.evaluate().json).toEqual(['List', 11, 12]);
  });

  test('a symbol that may be a number is not an error', () => {
    const ce = engine();
    ce.declare('u', 'number | list<number>');
    ce.declare('L', { value: ce.box(literal as never) } as never);
    const x = ce.box(['L', 10, 'u']);
    expect(x.type.toString()).not.toBe('error');
    expect(x.evaluate().json).toEqual(['L', 10, 'u']);
  });

  test('the call as an operand of another call', () => {
    const ce = engine();
    ce.declare('L', { value: ce.box(literal as never) } as never);
    const x = ce.box(['Add', ['L', 10, ['List', 1, 2]], 1]);
    expect(x.type.toString()).toBe('error');
    expect(errorCode(x.evaluate())).toBe('incompatible-type');
  });
});

describe('A HOLD BESIDE A MAP WHEN THE ADMISSION IS UNDECIDED', () => {
  // `u: real | list<real>` with no value at `b: boolean | list<real>`: the
  // `real` arm is refused and the `list<real>` arm is not, so the call is
  // held, and `u := 3` is then the `incompatible-type` error of the call.
  // It was `[7, 7]`, which the assignment did not change.
  const literal = fn(
    7,
    typed('a', 'broadcastable<real>'),
    typed('b', 'boolean | list<real>')
  );
  const signature = '(broadcastable<real>, boolean | list<real>) -> integer';
  const routes: [string, (ce: ComputeEngine) => Json][] = [
    [
      'an annotated literal',
      (ce) => {
        define(ce, 'f', literal);
        return ['f', ['List', 1, 2], 'u'];
      },
    ],
    [
      'a declared signature',
      (ce) => {
        ce.declare('f', signature);
        define(ce, 'f', fn(7, 'a', 'b'));
        return ['f', ['List', 1, 2], 'u'];
      },
    ],
    [
      'ce.declare with a signature and an evaluate literal',
      (ce) => {
        ce.declare('f', { signature, evaluate: fn(7, 'a', 'b') } as never);
        return ['f', ['List', 1, 2], 'u'];
      },
    ],
    ['Apply', () => ['Apply', literal, ['List', 1, 2], 'u']],
  ];
  for (const [what, route] of routes)
    test(what, async () => {
      const ce = engine();
      ce.declare('u', 'real | list<real>');
      const json = route(ce);
      const x = ce.box(json as never);
      expect(x.evaluate().json).toEqual(x.json);
      expect((await x.evaluateAsync()).json).toEqual(x.json);
      ce.assign('u', 3);
      expect(errorCode(x.evaluate())).toBe('incompatible-type');
      ce.assign('u', ce.box(['List', 1.5]));
      expect(x.evaluate().json).toEqual(['List', 7, 7]);
    });

  test('a symbol declared string at b: number is refused at once', () => {
    const ce = engine();
    ce.declare('v', 'string');
    define(
      ce,
      'f',
      fn(
        ['Add', 'a', 'b'],
        typed('a', 'broadcastable<number>'),
        typed('b', 'number')
      )
    );
    const x = ce.box(['f', ['List', 1, 2], 'v']);
    expect(x.type.toString()).toBe('error');
    expect(errorCode(x.evaluate())).toBe('incompatible-type');
  });
});

describe('A PARTIAL APPLICATION WITH A REFUSED ARGUMENT', () => {
  // The supplied arguments of a partial application are checked against the
  // annotations at once: with `L := (x: real, y: real, k = 2) ↦ 7`, `L("ab")`
  // is the `incompatible-type` error, and is typed `error`. It was typed
  // `function` with a default or a rest parameter, and `(y: real) -> integer`
  // with neither.
  for (const [what, last] of [
    ['a parameter with a default', ['Optional', 'k', 2]],
    ['a rest parameter', ['Spread', 'r']],
    ['two plain parameters', undefined],
  ] as [string, Json][])
    test(what, async () => {
      const ce = engine();
      const params = [typed('x', 'real'), typed('y', 'real')];
      if (last !== undefined) params.push(last);
      ce.declare('L', { value: ce.box(fn(7, ...params) as never) } as never);
      const x = ce.box(['L', "'ab'"]);
      expect(x.type.toString()).toBe('error');
      expect(errorCode(x.evaluate())).toBe('incompatible-type');
      expect(errorCode(await x.evaluateAsync())).toBe('incompatible-type');
      // A number is accepted: the residual is a function.
      const y = ce.box(['L', 5]);
      expect(y.type.toString()).not.toBe('error');
      expect(y.evaluate().operator).toBe('Function');
    });
});

describe('AN ABSENT ARGUMENT AT AN ANNOTATED PARAMETER OF A DECLARED LITERAL', () => {
  // The call gives `Missing` at a numeric or a point parameter, and is typed
  // `missing`; at a `string` parameter it is the `incompatible-type` error,
  // typed `error`, as at boxing (`refusesAbsentArgument`).
  for (const [param, type, want] of [
    ['tuple<number, number>', 'missing', '"Missing"'],
    ['real', 'missing', '"Missing"'],
    ['string', 'error', 'incompatible-type'],
  ] as [string, string, string][])
    test(param, () => {
      const ce = engine();
      const literal = fn(['Tuple', 'a', 1], typed('a', param));
      ce.declare('f', { value: ce.box(literal as never) } as never);
      const x = ce.box(['f', 'Missing']);
      const v = x.evaluate();
      expect(x.type.toString()).toBe(type);
      if (want === 'incompatible-type') expect(errorCode(v)).toBe(want);
      else expect(v.toString()).toBe(want);
      expect(v.type.matches(x.type)).toBe(true);
    });
});

describe('CE-2840: completing a partial call with an absent first argument', () => {
  test.each([
    ['tuple<real, real>', 'missing'],
    ['real', 'missing'],
    ['tuple<string, string>', 'error'],
    ['string', 'error'],
  ])('%s has the same admission as a full call', (type, expected) => {
    const ce = engine();
    define(ce, 'f', fn(7, typed('x', type), typed('y', 'real')));
    for (const call of [
      ['f', 'Missing', 2],
      [['f', 'Missing'], 2],
      ['Apply', ['f', 'Missing'], 2],
    ]) {
      const e = ce.box(call);
      expect(e.type.toString()).toBe(expected);
      const result = e.evaluate();
      if (expected === 'missing') expect(result.json).toBe('Missing');
      else expect(errorCode(result)).toBe('incompatible-type');
    }
  });
});

describe('A RESTRICTION AT A broadcastable<T> PARAMETER', () => {
  // `f(If(0 < t, [1, 2, 3]))` maps over the list and lifts the restriction
  // over the call, as `Sin` does: the restriction selects the list whole
  // (CE-2117). With `t := 1` the result is the value of the call.
  const cond = ['If', ['Less', 0, 't'], ['List', 1, 2, 3]];
  const f = fn(['Multiply', 2, 'x'], typed('x', 'broadcastable<real>'));
  test('t free: the restriction is held around the mapped list', () => {
    const ce = engine();
    define(ce, 'f', f);
    expect(value(ce, ['f', cond]).json).toEqual([
      'If',
      ['Less', 0, 't'],
      ['List', 2, 4, 6],
    ]);
  });
  test('t := -1 after the call: Missing, not a list of NaN', () => {
    const ce = engine();
    define(ce, 'f', f);
    const held = value(ce, ['f', cond]);
    ce.assign('t', -1);
    expect(held.evaluate().json).toBe('Missing');
    expect(value(ce, ['f', cond]).json).toBe('Missing');
  });
  test('the async route holds the same restriction', async () => {
    const ce = engine();
    define(ce, 'f', f);
    const r = await ce.box(['f', cond] as never).evaluateAsync();
    expect(r.json).toEqual(['If', ['Less', 0, 't'], ['List', 2, 4, 6]]);
  });
  test('a mask condition still selects element-wise', () => {
    const ce = engine();
    define(ce, 'f', f);
    const masked = ['If', ['List', 'True', 'False', 'True'], ['List', 1, 2, 3]];
    expect(value(ce, ['f', masked]).toString()).toBe('[2,NaN,6]');
  });
  test('Apply, an inline literal and a declared name lift it too', async () => {
    const ce = engine();
    ce.declare('h', '(broadcastable<real>) -> broadcastable<real>');
    define(ce, 'h', f);
    const want = ['If', ['Less', 0, 't'], ['List', 2, 4, 6]];
    for (const json of [
      ['Apply', f, cond],
      [f, cond],
      ['h', cond],
    ]) {
      expect([json, value(ce, json).json]).toEqual([json, want]);
      const r = await ce.box(json as never).evaluateAsync();
      expect([json, r.json]).toEqual([json, want]);
    }
    const held = value(ce, ['h', cond]);
    ce.assign('t', -1);
    expect(held.evaluate().json).toBe('Missing');
    expect(value(ce, ['Apply', f, cond]).json).toBe('Missing');
  });
  test('the async route awaits the body of the lifted call', async () => {
    const ce = engine();
    ce.declare('AsyncOnly', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => ce.number(x.re + 5),
    } as never);
    const a = fn(['AsyncOnly', 'x'], typed('x', 'broadcastable<real>'));
    define(ce, 'a', a);
    const L = ['If', ['Less', 0, 't'], ['List', 1, 2]];
    const want = ['If', ['Less', 0, 't'], ['List', 6, 7]];
    for (const json of [
      ['Apply', a, L],
      [a, L],
      ['a', L],
    ]) {
      const r = await ce.box(json as never).evaluateAsync();
      expect([json, r.json]).toEqual([json, want]);
    }
  });
  test('an error argument is the value of the call, not held', () => {
    const ce = engine();
    const k = fn(
      ['Add', 'x', 'y'],
      typed('x', 'broadcastable<real>'),
      typed('y', 'real')
    );
    define(ce, 'k', k);
    const L = ['If', ['Less', 0, 't'], ['List', 1, 2]];
    for (const json of [
      ['Apply', k, L, ['List', 1, 2, 3]],
      ['k', L, ['List', 1, 2, 3]],
    ])
      expect([json, errorCode(value(ce, json))]).toEqual([
        json,
        'incompatible-type',
      ]);
  });
  test('an error of the lifted call is held by the restriction', async () => {
    // Lists of different lengths are the error of the call `m([1, 2],
    // [10, 20, 30])`, which the restriction selects whole: `Missing` when
    // it is false.
    const m = fn(
      ['Add', 'x', 'y'],
      typed('x', 'broadcastable<real>'),
      typed('y', 'broadcastable<real>')
    );
    const L = ['If', ['Less', 0, 't'], ['List', 1, 2]];
    const M = ['List', 10, 20, 30];
    const calls = [
      ['Apply', m, L, M],
      [m, L, M],
      ['m', L, M],
      ['h', L, M],
    ];
    const setup = () => {
      const ce = engine();
      define(ce, 'm', m);
      ce.declare(
        'h',
        '(broadcastable<real>, broadcastable<real>) -> broadcastable<real>'
      );
      define(ce, 'h', m);
      return ce;
    };
    let ce = setup();
    const held = calls.map((json) => value(ce, json));
    for (const [i, r] of held.entries()) {
      expect([calls[i], r.operator, r.op1.json]).toEqual([
        calls[i],
        'If',
        ['Less', 0, 't'],
      ]);
      // The name of an operator definition (`m`) and an application of the
      // literal (`Apply`, also the canonical form of the literal applied
      // directly) hold their call unevaluated under the restriction
      // (`liftWholeRestrictions`).
      const head = calls[i][0];
      expect([calls[i], errorCode(r.op2) ?? r.op2.operator]).toEqual([
        calls[i],
        head === 'h' ? 'incompatible-dimensions' : head === 'm' ? 'm' : 'Apply',
      ]);
      const a = await ce.box(calls[i] as never).evaluateAsync();
      expect([calls[i], a.operator, errorCode(a.op2)]).toEqual([
        calls[i],
        'If',
        'incompatible-dimensions',
      ]);
    }
    ce.assign('t', -1);
    for (const [i, r] of held.entries())
      expect([calls[i], r.evaluate().json]).toEqual([calls[i], 'Missing']);
    // CE-3045: `Apply` and the literal applied directly lift the restriction
    // written as their argument before it is evaluated to `Missing`.
    for (const json of calls) {
      expect([json, value(ce, json).json]).toEqual([json, 'Missing']);
      const a = await ce.box(json as never).evaluateAsync();
      expect([json, a.json]).toEqual([json, 'Missing']);
    }
    ce = setup();
    ce.assign('t', 1);
    for (const json of calls)
      expect([json, errorCode(value(ce, json))]).toEqual([
        json,
        'incompatible-dimensions',
      ]);
  });
  test('CE-3045: Apply evaluates the condition once, before the other arguments', async () => {
    // As for the call of a name: when the condition is false, the call is
    // `Missing` and the other argument is not evaluated.
    const m = fn(
      ['Add', 'x', 'y'],
      typed('x', 'broadcastable<real>'),
      typed('y', 'broadcastable<real>')
    );
    for (const sync of [true, false]) {
      const ce = engine();
      let draws = 0;
      let ticks = 0;
      ce.declare('Draw', {
        signature: '() -> boolean',
        pure: false,
        evaluate: () => (++draws, ce.False),
      } as never);
      ce.declare('Tick', {
        signature: '() -> real',
        pure: false,
        evaluate: () => ce.number(++ticks),
      } as never);
      const L = ['If', ['Draw'], ['List', 1, 2, 3]];
      const M = ['List', ['Tick'], 20, 30];
      for (const json of [
        ['Apply', m, L, M],
        [m, L, M],
      ]) {
        const x = ce.box(json as never);
        const r = sync ? x.evaluate() : await x.evaluateAsync();
        expect([json, sync, r.json]).toEqual([json, sync, 'Missing']);
      }
      expect([sync, draws, ticks]).toEqual([sync, 2, 0]);
    }
  });
  test('CE-3045: a host definition of Apply receives the arguments', () => {
    // Only the library `Apply` lifts the restriction before its arguments
    // are evaluated: a host replacement can discharge an absent argument.
    const ce = engine();
    ce.declare('Apply', {
      signature: '(any, any*) -> any',
      evaluate: () => ce.string('host'),
    } as never);
    ce.assign('t', -1);
    const m = fn(
      ['Add', 'x', 'y'],
      typed('x', 'broadcastable<real>'),
      typed('y', 'broadcastable<real>')
    );
    const L = ['If', ['Less', 0, 't'], ['List', 1, 2, 3]];
    expect(value(ce, ['Apply', m, L, ['List', 10, 20, 30]]).json).toBe(
      "'host'"
    );
  });
  test('a generic signature is not lifted over the call', () => {
    // The bound of a type parameter can admit `Missing`, which the body
    // then discharges: the call of the name keeps one restricted cell per
    // element. `Apply` binds the list whole (CE-3047): the assertion on it
    // changes when CE-3047 is fixed.
    const ce = engine();
    const g = [
      'Function',
      ['Multiply', 2, 'x'],
      "'(x: broadcastable<real>, tag: T) -> real where T'",
    ];
    define(ce, 'g', g);
    const L = ['If', ['Less', 0, 't'], ['List', 1, 2]];
    expect(value(ce, ['g', L, 7]).json).toEqual([
      'List',
      ['If', ['Less', 0, 't'], 2],
      ['If', ['Less', 0, 't'], 4],
    ]);
    // `Apply` binds the restricted list whole to `x` (CE-3047), and the body
    // `2x` reads it as a restricted list (CE-3031).
    expect(value(ce, ['Apply', g, L, 7]).json).toEqual([
      'If',
      ['Less', 0, 't'],
      ['List', 2, 4],
    ]);
  });
  test('a partial call holds the restricted list whole', () => {
    // The residual maps when its last argument arrives.
    const ce = engine();
    const g = fn(
      ['Add', 'x', 'y'],
      typed('x', 'broadcastable<real>'),
      typed('y', 'real')
    );
    define(ce, 'g', g);
    const L = ['If', ['Less', 0, 't'], ['List', 1, 2]];
    const residual = value(ce, ['g', L]);
    expect(residual.operator).toBe('Function');
    ce.assign('t', 1);
    expect(value(ce, ['Apply', residual.json, 10]).json).toEqual([
      'List',
      11,
      12,
    ]);
    ce.assign('t', -1);
    expect(value(ce, ['Apply', residual.json, 10]).json).toBe('Missing');
  });
  test('t := 1: the value of the call', () => {
    const ce = engine();
    define(ce, 'f', f);
    ce.assign('t', 1);
    expect(value(ce, ['f', cond]).json).toEqual(['List', 2, 4, 6]);
  });
});

describe('CE-3031: A NAME WHOSE VALUE IS A RESTRICTED LIST', () => {
  // `L := If(0 < t, [1, 2, 3])`: an operator that maps over `L` lifts the
  // restriction, as over the restriction written in place, so the result
  // is `Missing` when `0 < t` is false, not a list of NaN.
  const literal = fn(
    ['Add', 'x', 'y'],
    typed('x', 'broadcastable<real>'),
    typed('y', 'broadcastable<real>')
  );
  const setup = (): ComputeEngine => {
    const ce = engine();
    ce.declare('t', 'real');
    ce.assign('L', ce.box(['If', ['Less', 0, 't'], ['List', 1, 2, 3]]));
    ce.assign('M', ce.box(['List', 10, 20, 30]));
    define(ce, 'g', literal);
    return ce;
  };
  const held = (v: Json): Json => ['If', ['Less', 0, 't'], v];
  const cases: [Json, Json][] = [
    [
      ['Multiply', 2, 'L'],
      ['List', 2, 4, 6],
    ],
    [
      ['Sin', 'L'],
      ['List', ['Sin', 1], ['Sin', 2], ['Sin', 3]],
    ],
    [
      ['Add', 'L', 'M'],
      ['List', 11, 22, 33],
    ],
    [
      ['g', 'L', 'M'],
      ['List', 11, 22, 33],
    ],
    // CE-3045: the literal applied directly, and by `Apply`.
    [
      [literal, 'L', 'M'],
      ['List', 11, 22, 33],
    ],
    [
      ['Apply', literal, 'L', 'M'],
      ['List', 11, 22, 33],
    ],
  ];
  test('t free: the restriction is held around the mapped list', async () => {
    const ce = setup();
    for (const [json, want] of cases) {
      expect([json, value(ce, json).json]).toEqual([json, held(want)]);
      const r = await ce.box(json as never).evaluateAsync();
      expect([json, r.json]).toEqual([json, held(want)]);
    }
  });
  test('t := -1 after the call: Missing, not a list of NaN', () => {
    const ce = setup();
    const results = cases.map(([json]) => value(ce, json));
    ce.assign('t', -1);
    for (const [i, r] of results.entries())
      expect([cases[i][0], r.evaluate().json]).toEqual([
        cases[i][0],
        'Missing',
      ]);
  });
  test('t := -1 before the call: Missing', async () => {
    const ce = setup();
    ce.assign('t', -1);
    for (const [json] of cases) {
      expect([json, value(ce, json).json]).toEqual([json, 'Missing']);
      const r = await ce.box(json as never).evaluateAsync();
      expect([json, r.json]).toEqual([json, 'Missing']);
    }
  });
  test('t := 1: the value of the call', () => {
    const ce = setup();
    ce.assign('t', 1);
    for (const [json, want] of cases)
      expect([json, value(ce, json).json]).toEqual([json, want]);
  });
  test('an unannotated parameter receives the selection', () => {
    // The body discharges the absent list.
    const ce = setup();
    define(ce, 'u', fn(['Coalesce', 'x', ['List', 0]], 'x'));
    ce.assign('t', -1);
    expect(value(ce, ['u', 'L']).json).toEqual(['List', 0]);
    ce.assign('t', 1);
    expect(value(ce, ['u', 'L']).json).toEqual(['List', 1, 2, 3]);
  });
  test('a name whose value has a mask condition still selects element-wise', () => {
    const ce = engine();
    ce.assign(
      'K',
      ce.box(['If', ['List', 'True', 'False', 'True'], ['List', 1, 2, 3]])
    );
    expect(value(ce, ['Multiply', 2, 'K']).toString()).toBe('[2,NaN,6]');
  });
  test('a name held until N is read as its evaluation reads it', () => {
    // `evaluate()` keeps the name `H` at a position that is not lifted.
    const ce = engine();
    ce.declare('t', 'real');
    ce.declare('H', {
      value: ce.box(['If', ['Less', 0, 't'], ['List', 1, 2, 3]]),
      holdUntil: 'N',
    } as never);
    define(ce, 'u', fn('x', 'x'));
    ce.assign('t', -1);
    expect(value(ce, ['u', 'H']).json).toBe('H');
  });
  test('a name held until N is lifted through its stored restriction', async () => {
    // The broadcast maps over the cells of the held name `H`, so the lift
    // reads its stored restriction: `2H` is `Missing`, as
    // `2 If(0 < t, [1, 2, 3])` is, and not `[NaN, NaN, NaN]`.
    const ce = engine();
    ce.declare('t', 'real');
    ce.declare('H', {
      value: ce.box(['If', ['Less', 0, 't'], ['List', 1, 2, 3]]),
      holdUntil: 'N',
    } as never);
    define(ce, 'u', fn('x', 'x'));
    const twice: Json = ['Multiply', 2, 'H'];
    ce.assign('t', -1);
    expect(value(ce, twice).json).toBe('Missing');
    expect(ce.box(twice as never).N().json).toBe('Missing');
    expect((await ce.box(twice as never).evaluateAsync()).json).toBe('Missing');
    expect(value(ce, ['Add', 'H', ['u', 'H']]).json).toBe('Missing');
    ce.assign('t', 1);
    expect(value(ce, twice).json).toEqual(['List', 2, 4, 6]);
    expect((await ce.box(twice as never).evaluateAsync()).json).toEqual([
      'List',
      2,
      4,
      6,
    ]);
  });
  test('one boxed held name at two positions is read at each position', () => {
    // `ce.function` keeps the one object `h` at both positions: the lifted
    // position reads the stored restriction, the other keeps the name, as
    // when each operand is boxed on its own.
    const ce = engine();
    ce.declare('c', 'boolean');
    ce.declare('H', {
      value: ce.box(['If', 'c', ['List', 1, 2, 3]]),
      holdUntil: 'N',
    } as never);
    define(
      ce,
      'w',
      fn(['Pair', 'x', 'y'], typed('y', 'broadcastable<real>'), 'x')
    );
    const h = ce.box('H');
    for (const c of [false, true]) {
      ce.assign('c', c);
      const shared = ce.function('w', [h, h]).evaluate().json;
      expect([c, shared]).toEqual([c, value(ce, ['w', 'H', 'H']).json]);
      if (!c) expect(shared).toBe('Missing');
    }
  });
  test('a held name at a broadcastable parameter of a function literal is read through its stored restriction', async () => {
    // `w` is declared a `function` before its value: a value definition
    // holds the literal, and its call evaluates the operands first.
    const ce = engine();
    ce.declare('c', 'boolean');
    ce.declare('H', {
      value: ce.box(['If', 'c', ['List', 1, 2, 3]]),
      holdUntil: 'N',
    } as never);
    ce.declare('w', 'function');
    define(ce, 'w', fn('y', typed('y', 'broadcastable<real>')));
    ce.assign('c', false);
    expect(value(ce, ['w', 'H']).json).toBe('Missing');
    expect((await ce.box(['w', 'H']).evaluateAsync()).json).toBe('Missing');
    expect(value(ce, ['w', ['If', 'c', ['List', 1, 2, 3]]]).json).toBe(
      'Missing'
    );
    ce.assign('c', true);
    expect(value(ce, ['w', 'H']).json).toEqual(['List', 1, 2, 3]);
    expect((await ce.box(['w', 'H']).evaluateAsync()).json).toEqual([
      'List',
      1,
      2,
      3,
    ]);
  });
  test('the stored restriction of a held name is read once', () => {
    const ce = engine();
    let n = 0;
    ce.declare('Tick', {
      signature: '() -> real',
      pure: false,
      evaluate: () => ce.number(++n),
    } as never);
    ce.declare('c', 'boolean');
    ce.declare('H', {
      value: ce.box(['If', 'c', ['List', ['Tick']]]),
      holdUntil: 'N',
    } as never);
    ce.assign('c', true);
    expect(value(ce, ['Add', 'H', 'H']).json).toEqual(['List', 2]);
    expect(n).toBe(1);
  });
  test('the value of the name is read once', () => {
    const ce = engine();
    let n = 0;
    ce.declare('Tick', {
      signature: '() -> real',
      pure: false,
      evaluate: () => ce.number(++n),
    } as never);
    ce.declare('c', 'boolean');
    ce.assign('T', ce.box(['If', 'c', ['List', ['Tick']]]));
    ce.assign('c', true);
    expect(value(ce, ['Multiply', 2, 'T']).json).toEqual(['List', 2]);
    expect(n).toBe(1);
  });
  test('the async route awaits the condition before the list', async () => {
    // `Gate` has only an asynchronous handler, which gives `False`: the
    // list of `T` is not evaluated.
    const ce = engine();
    let n = 0;
    ce.declare('Tick', {
      signature: '() -> real',
      pure: false,
      evaluate: () => ce.number(++n),
    } as never);
    ce.declare('Gate', {
      signature: '() -> boolean',
      pure: false,
      evaluateAsync: async () => ce.False,
    } as never);
    ce.assign('T', ce.box(['If', ['Gate'], ['List', ['Tick']]]));
    const r = await ce.box(['Multiply', 2, 'T'] as never).evaluateAsync();
    expect(r.json).toBe('Missing');
    expect(n).toBe(0);
  });
  test('a false guard written in place is tested before the name is read', async () => {
    // `b` is false, so the call is `Missing`, and the list of `T` is not
    // evaluated.
    const ce = engine();
    let n = 0;
    ce.declare('Tick', {
      signature: '() -> real',
      pure: false,
      evaluate: () => ce.number(++n),
    } as never);
    ce.declare('a', 'boolean');
    ce.declare('b', 'boolean');
    ce.assign('T', ce.box(['If', 'a', ['List', ['Tick']]]));
    ce.assign('a', true);
    ce.assign('b', false);
    const json = ['Add', 'T', ['If', 'b', ['List', 10]]];
    expect(value(ce, json).json).toBe('Missing');
    expect(n).toBe(0);
    const r = await ce.box(json as never).evaluateAsync();
    expect(r.json).toBe('Missing');
    expect(n).toBe(0);
  });
  test('a name that is the operand twice is read once', async () => {
    const ce = engine();
    let n = 0;
    ce.declare('Flag', {
      signature: '() -> boolean',
      pure: false,
      evaluate: () => (++n, ce.True),
    } as never);
    define(
      ce,
      'g',
      fn(
        ['Add', 'x', 'y'],
        typed('x', 'broadcastable<real>'),
        typed('y', 'broadcastable<real>')
      )
    );
    ce.assign('T', ce.box(['If', ['Flag'], ['List', 1, 2]]));
    expect(value(ce, ['g', 'T', 'T']).json).toEqual(['List', 2, 4]);
    expect(n).toBe(1);
    n = 0;
    const r = await ce.box(['g', 'T', 'T'] as never).evaluateAsync();
    expect(r.json).toEqual(['List', 2, 4]);
    expect(n).toBe(1);
  });
  test('two names with one spelling and two bindings are read separately', () => {
    const ce = engine();
    define(
      ce,
      'g',
      fn(
        ['Add', 'x', 'y'],
        typed('x', 'broadcastable<real>'),
        typed('y', 'broadcastable<real>')
      )
    );
    ce.declare('a', 'boolean');
    ce.assign('a', true);
    ce.assign('L', ce.box(['If', 'a', ['List', 1, 2]]));
    const outer = ce.box('L');
    ce.pushScope();
    ce.declare('L', {
      value: ce.box(['If', 'a', ['List', 10, 20]]),
    } as never);
    const inner = ce.box('L');
    const r = ce.function('g', [outer, inner]).evaluate();
    ce.popScope();
    expect(r.json).toEqual(['List', 11, 22]);
  });
  test('the async route reads a local of a block beside the name', async () => {
    // The restriction written in place holds the local `n` of the block:
    // it is lifted with the restriction of `L`, as on the synchronous route.
    const ce = engine();
    // The read of `L` awaits `Gate`, which ends the synchronous part of the
    // evaluation. Outside the block, `n` is a number.
    ce.declare('Gate', {
      signature: '() -> boolean',
      pure: false,
      evaluate: () => ce.True,
      evaluateAsync: async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        return ce.True;
      },
    } as never);
    ce.declare('b', 'boolean');
    ce.assign('L', ce.box(['If', ['Gate'], ['List', 1, 2, 3]]));
    ce.assign('n', 5);
    const json = [
      'Block',
      ['Declare', 'n', { str: 'list<real>' }, ['List', 10, 20, 30]],
      ['Add', 'L', ['If', 'b', 'n']],
    ];
    const want = ['If', 'b', ['List', 11, 22, 33]];
    expect(value(ce, json).json).toEqual(want);
    const r = await ce.box(json as never).evaluateAsync();
    expect(r.json).toEqual(want);
  });
  test('a jump operator under N() reads the exact elements', () => {
    // `q = (25! − 1)/24!`: its 21-digit float is `25.0`, its floor 24.
    const ce = engine();
    const q = ['Divide', ['Subtract', ['Factorial', 25], 1], ['Factorial', 24]];
    ce.declare('d', 'boolean');
    ce.assign('Q', ce.box(['If', 'd', ['List', q]]));
    expect(ce.box(['Floor', 'Q']).N().toString()).toBe('[If(d, 24)]');
    ce.assign('d', true);
    expect(ce.box(['Floor', 'Q']).N().toString()).toBe('[24]');
  });
});

describe('A UNION OF A NUMBER AND A POINT AT broadcastable<number>', () => {
  // `T := (a: broadcastable<number>) ↦ 2a` and `y: number | tuple<real,
  // real>`: once `y` holds a point, the list `[y, y]` maps and each cell
  // binds the point whole.
  const T = fn(['Multiply', 2, 'a'], typed('a', 'broadcastable<number>'));
  test('[y, y] with y := (1, 2): each cell refuses the point', () => {
    const ce = engine();
    define(ce, 'T', T);
    ce.declare('y', 'number | tuple<real, real>');
    ce.assign('y', ce.box(['Tuple', 1, 2]));
    for (const json of [
      ['Apply', T, ['List', 'y', 'y']],
      ['T', ['List', 'y', 'y']],
    ]) {
      const v = value(ce, json);
      expect([json, v.operator]).toEqual([json, 'List']);
      expect([json, v.ops!.map((cell) => errorCode(cell))]).toEqual([
        json,
        ['incompatible-type', 'incompatible-type'],
      ]);
    }
  });

  // CE-2115. The declared type of `y` does not show that it fits `number`:
  // the value of `y` decides, and with no value the cell is the call
  // `T(y)`, which stays as the direct call `T(y)` stays.
  //
  // The three routes of a named call: a name assigned an annotated literal,
  // a name declared with a signature and assigned a literal with no
  // annotation, and a name declared with a signature and a literal as its
  // `evaluate`.
  const routes: [string, (ce: ComputeEngine) => void][] = [
    ['assigned', (ce) => define(ce, 'T', T)],
    [
      'declared, then assigned',
      (ce) => {
        ce.declare('T', '(broadcastable<number>) -> any');
        define(ce, 'T', fn(['Multiply', 2, 'a'], 'a'));
      },
    ],
    [
      'declared with an evaluate literal',
      (ce) =>
        ce.declare('T', {
          signature: '(broadcastable<number>) -> any',
          evaluate: fn(['Multiply', 2, 'a'], 'a'),
        } as never),
    ],
  ];
  for (const [what, declareT] of routes) {
    test(`[y, y] with y := 4: ${what}`, async () => {
      const ce = engine();
      declareT(ce);
      ce.declare('y', 'number | tuple<real, real>');
      ce.assign('y', 4);
      const x = ce.box(['T', ['List', 'y', 'y']] as never);
      expect(x.evaluate().json).toEqual(['List', 8, 8]);
      expect((await x.evaluateAsync()).json).toEqual(['List', 8, 8]);
      expect(value(ce, ['T', ['List', 'y', 1]]).json).toEqual(['List', 8, 2]);
    });

    test(`[y, y] with no value for y stays, then follows the value: ${what}`, async () => {
      const ce = engine();
      declareT(ce);
      ce.declare('y', 'number | tuple<real, real>');
      const x = ce.box(['T', ['List', 'y', 'y']] as never);
      const held = ['List', ['T', 'y'], ['T', 'y']];
      expect(value(ce, ['T', 'y']).json).toEqual(['T', 'y']);
      expect(x.evaluate().json).toEqual(held);
      expect((await x.evaluateAsync()).json).toEqual(held);
      expect(value(ce, ['T', ['List', 'y', 1]]).json).toEqual([
        'List',
        ['T', 'y'],
        2,
      ]);
      ce.assign('y', 4);
      expect(x.evaluate().json).toEqual(['List', 8, 8]);
      ce.assign('y', ce.box(['Tuple', 1, 2]));
      expect(x.evaluate().ops!.map((cell) => errorCode(cell))).toEqual([
        'incompatible-type',
        'incompatible-type',
      ]);
    });
  }

  test('a cell that stays keeps the binding of the call', async () => {
    // A definition of `T` in a later scope does not take the cells of a
    // call that was boxed before it.
    const ce = engine();
    define(ce, 'T', T);
    ce.declare('y', 'number | tuple<real, real>');
    const x = ce.box(['T', ['List', 'y', 'y']] as never);
    ce.pushScope();
    ce.declare('T', '(number) -> number');
    const v = x.evaluate();
    const w = await x.evaluateAsync();
    ce.popScope();
    for (const cells of [v, w]) {
      expect(cells.json).toEqual(['List', ['T', 'y'], ['T', 'y']]);
      for (const cell of cells.ops!)
        expect(cell.baseDefinition).toBe(x.baseDefinition);
    }
  });

  test('a value that the parameter refuses is the error of its cell', () => {
    const ce = engine();
    define(ce, 'T', T);
    ce.declare('w', 'number | string');
    ce.assign('w', ce.string('ab'));
    const v = value(ce, ['T', ['List', 'w', 1]]);
    expect(errorCode(v.ops![0])).toBe('incompatible-type');
    expect(v.ops![1].json).toBe(2);
  });

  test('a symbol declared real at broadcastable<integer>', () => {
    const ce = engine();
    ce.declare('h', '(broadcastable<integer>) -> integer');
    define(ce, 'h', fn(['Multiply', 2, 'k'], 'k'));
    ce.declare('z', 'real');
    const x = ce.box(['h', ['List', 'z', 1]] as never);
    expect(x.evaluate().json).toEqual(['List', ['h', 'z'], 2]);
    ce.assign('z', 3);
    expect(x.evaluate().json).toEqual(['List', 6, 2]);
    ce.assign('z', 1.5);
    expect(errorCode(x.evaluate().ops![0])).toBe('incompatible-type');
  });

  // CE-2303. A symbol with no declared type in a cell gets the body, and
  // the element type `T`: the next cell with the same symbol gets the body
  // too.
  for (const [what, declareT] of routes) {
    test(`[m, m] with m not declared: ${what}`, async () => {
      const ce = engine();
      declareT(ce);
      const cells = ['List', ['Multiply', 2, 'm'], ['Multiply', 2, 'm']];
      const x = ce.box(['T', ['List', 'm', 'm']] as never);
      expect(x.evaluate().json).toEqual(cells);
      expect((await x.evaluateAsync()).json).toEqual(cells);
      expect(value(ce, ['Apply', T, ['List', 'n', 'n']]).json).toEqual([
        'List',
        ['Multiply', 2, 'n'],
        ['Multiply', 2, 'n'],
      ]);
    });
  }

  test('a symbol declared unknown keeps its type', async () => {
    const ce = engine();
    define(ce, 'T', T);
    ce.declare('y', 'unknown');
    const x = ce.box(['T', ['List', 'y', 1]] as never);
    const cells = ['List', ['Multiply', 2, 'y'], 2];
    expect(x.evaluate().json).toEqual(cells);
    expect(ce.box('y').type.toString()).toBe('unknown');
    expect(value(ce, ['Length', 'y']).json).toEqual(['Length', 'y']);
    expect(x.evaluate().json).toEqual(cells);
    expect((await x.evaluateAsync()).json).toEqual(cells);
    ce.assign('y', 4);
    expect(x.evaluate().json).toEqual(['List', 8, 2]);
  });

  test('a symbol not declared at broadcastable<integer>', () => {
    const ce = engine();
    ce.declare('h', '(broadcastable<integer>) -> integer');
    define(ce, 'h', fn(['Multiply', 2, 'k'], 'k'));
    ce.declare('y', 'unknown');
    expect(value(ce, ['h', ['List', 'm', 'm']]).json).toEqual([
      'List',
      ['Multiply', 2, 'm'],
      ['Multiply', 2, 'm'],
    ]);
    expect(value(ce, ['h', ['List', 'y', 'y']]).json).toEqual([
      'List',
      ['Multiply', 2, 'y'],
      ['Multiply', 2, 'y'],
    ]);
    expect(ce.box('y').type.toString()).toBe('unknown');
  });

  test('an element typed any is decided by its value', () => {
    const ce = engine();
    define(ce, 'T', T);
    ce.declare('L', 'list<any>');
    const x = ce.box(['T', ['List', ['First', 'L']]] as never);
    expect(x.evaluate().json).toEqual(['List', ['T', ['First', 'L']]]);
    ce.assign('L', ce.box(['List', 5, 6]));
    expect(x.evaluate().json).toEqual(['List', 10]);
    ce.assign('L', ce.box(['List', { str: 'ab' }, 6]));
    expect(errorCode(x.evaluate().ops![0])).toBe('incompatible-type');
  });

  // CE-2301. An element with no value whose type straddles the parameter
  // type stays as the call on it, as the direct call does, at a point
  // parameter, at a parameter that maps one rank, and at a parameter that
  // maps a tuple.
  test('a symbol with no value at a point parameter stays', async () => {
    const ce = engine();
    define(
      ce,
      'P',
      fn(['PointX', 'p'], typed('p', 'broadcastable<tuple<real, real>>'))
    );
    ce.declare('y', 'number | tuple<real, real>');
    const x = ce.box(['P', ['List', 'y', 'y']] as never);
    const held = ['List', ['P', 'y'], ['P', 'y']];
    expect(value(ce, ['P', 'y']).json).toEqual(['P', 'y']);
    expect(x.evaluate().json).toEqual(held);
    expect((await x.evaluateAsync()).json).toEqual(held);
    expect(value(ce, ['P', ['List', 'y', ['Tuple', 3, 4]]]).json).toEqual([
      'List',
      ['P', 'y'],
      3,
    ]);
    ce.assign('y', ce.box(['Tuple', 1, 2]));
    expect(x.evaluate().json).toEqual(['List', 1, 1]);
  });

  // The cell is the application of the literal, which waits as an
  // `ApplyWhole` while the type of the element does not decide the
  // parameter. The lazy map of a long list has the same cells (CE-2403).
  describe('a symbol with no value at a parameter that maps one rank stays', () => {
    const G = fn(
      ['Multiply', 2, 'a'],
      typed('a', 'broadcastable<number | list<number>>')
    );
    const held = (s: string): Json => [
      'ApplyWhole',
      engine().box(G as never).json,
      s,
    ];
    const long = (s: string): Json => ['List', ...Array(300).fill(s)];

    test('an element whose type cannot hold a list', async () => {
      const ce = engine();
      define(ce, 'G', G);
      ce.declare('w', 'number | string');
      const x = ce.box(['G', ['List', 'w', 'w']] as never);
      const cells = ['List', held('w'), held('w')];
      expect(value(ce, ['G', 'w']).json).toEqual(['G', 'w']);
      expect(x.evaluate().json).toEqual(cells);
      expect((await x.evaluateAsync()).json).toEqual(cells);
      const lazy = value(ce, ['G', long('w')]);
      expect(value(ce, ['At', lazy.json, 1]).json).toEqual(held('w'));
      ce.assign('w', 4);
      expect(x.evaluate().json).toEqual(['List', 8, 8]);
      expect(value(ce, ['At', lazy.json, 1]).json).toBe(8);
    });

    test('an element whose type can hold a list', async () => {
      // The call by name `G(v)` would map again a value that is a list,
      // where the element binds whole.
      const ce = engine();
      define(ce, 'G', G);
      ce.declare('v', 'list<number> | string');
      const x = ce.box(['G', ['List', 'v', 1]] as never);
      const cells = ['List', held('v'), 2];
      expect(x.evaluate().json).toEqual(cells);
      expect((await x.evaluateAsync()).json).toEqual(cells);
      const lazy = value(ce, ['G', long('v')]);
      expect(value(ce, ['At', lazy.json, 1]).json).toEqual(held('v'));
      ce.assign('v', ce.box(['List', 1, 2]));
      expect(x.evaluate().json).toEqual(['List', ['List', 2, 4], 2]);
      expect(value(ce, ['At', lazy.json, 1]).json).toEqual(['List', 2, 4]);
      ce.assign('v', ce.box({ str: 'ab' } as never));
      expect(errorCode(x.evaluate().ops![0])).toBe('incompatible-type');
    });

    test('a body that does not read its parameter keeps the check', () => {
      const ce = engine();
      define(
        ce,
        'G7',
        fn(7, typed('a', 'broadcastable<number | list<number>>'))
      );
      ce.declare('w', 'number | string');
      const eager = value(ce, ['G7', ['List', 'w', 'w']]);
      const lazy = value(ce, ['G7', long('w')]);
      ce.assign('w', ce.box({ str: 'ab' } as never));
      expect(errorCode(eager.evaluate().ops![0])).toBe('incompatible-type');
      expect(errorCode(value(ce, ['At', lazy.json, 1]))).toBe(
        'incompatible-type'
      );
    });

    test('a numeric approximation keeps the cell that waits', () => {
      const ce = engine();
      define(ce, 'G', G);
      ce.declare('w', 'number | string');
      expect(ce.box(['G', ['List', 'w', 'w']] as never).N().json).toEqual([
        'List',
        held('w'),
        held('w'),
      ]);
      const lazy = value(ce, ['G', long('w')]);
      expect(ce.box(['At', lazy.json, 1] as never).N().json).toEqual(held('w'));
    });

    test('an element at a slot that maps to the cells beside it', () => {
      // The call by name keeps the check of `b` on the eager route; the
      // lazy route waits for `w`. Both give the same value when `w` and `m`
      // get one. A row whose element at the one-rank slot has a value is
      // CE-2485.
      const ce = engine();
      const H = fn(
        ['Add', 'a', 'b'],
        typed('a', 'broadcastable<number | list<number>>'),
        typed('b', 'broadcastable<integer>')
      );
      define(ce, 'H', H);
      ce.declare('w', 'number | string');
      ce.declare('m', 'number');
      const eager = value(ce, ['H', ['List', 'w', 'w'], ['List', 'm', 'm']]);
      expect(eager.json).toEqual(['List', ['H', 'w', 'm'], ['H', 'w', 'm']]);
      const lazy = value(ce, ['H', long('w'), long('m')]);
      expect(value(ce, ['At', lazy.json, 1]).json).toEqual([
        'ApplyWhole',
        engine().box(H as never).json,
        'w',
        'm',
      ]);
      ce.assign('w', 2);
      ce.assign('m', 1.5);
      expect(errorCode(eager.evaluate().ops![0])).toBe('incompatible-type');
      expect(errorCode(value(ce, ['At', lazy.json, 1]))).toBe(
        'incompatible-type'
      );
      ce.assign('m', 3);
      expect(eager.evaluate().json).toEqual(['List', 5, 5]);
      expect(value(ce, ['At', lazy.json, 1]).json).toBe(5);
    });

    test('a signature declared on the name keeps the call by name', () => {
      // The literal does not annotate its parameter, so its application
      // would not check the element. The lazy map of a long list still
      // applies the literal (CE-2485).
      const ce = engine();
      ce.declare('G', '(broadcastable<number | list<number>>) -> number');
      define(ce, 'G', fn(7, 'a'));
      ce.declare('w', 'number | string');
      expect(value(ce, ['G', ['List', 'w', 'w']]).json).toEqual([
        'List',
        ['G', 'w'],
        ['G', 'w'],
      ]);
    });

    test('a literal that admits more than the declared signature keeps the call by name', () => {
      const ce = engine();
      ce.declare('G', '(broadcastable<number | list<number>>) -> number');
      define(
        ce,
        'G',
        fn(7, typed('a', 'broadcastable<number | string | list<number>>'))
      );
      ce.declare('w', 'number | string');
      const x = ce.box(['G', ['List', 'w', 'w']] as never);
      expect(x.evaluate().json).toEqual(['List', ['G', 'w'], ['G', 'w']]);
      ce.assign('w', ce.box({ str: 'ab' } as never));
      expect(errorCode(x.evaluate().ops![0])).toBe('incompatible-type');
    });
  });

  test('a symbol with no value declared as a point at a number parameter is refused', async () => {
    const ce = engine();
    define(ce, 'T', T);
    ce.declare('q', 'tuple<real, real>');
    const x = ce.box(['T', ['List', 'q', 'q']] as never);
    const refused = ['incompatible-type', 'incompatible-type'];
    expect(errorCode(value(ce, ['T', 'q']))).toBe('incompatible-type');
    expect(x.evaluate().ops!.map((cell) => errorCode(cell))).toEqual(refused);
    expect(
      (await x.evaluateAsync()).ops!.map((cell) => errorCode(cell))
    ).toEqual(refused);
    // The lazy map of a long list is an error too.
    const long = value(ce, ['T', ['List', ...Array(300).fill('q')]]);
    expect(errorCode(long)).toBe('incompatible-type');
    ce.assign('q', ce.box(['Tuple', 1, 2]));
    expect(x.evaluate().ops!.map((cell) => errorCode(cell))).toEqual(refused);
  });

  test('a point is an error whatever its components', () => {
    // The direct call `T(s)` is an error too: a tuple is refused whole.
    const ce = engine();
    define(ce, 'T', T);
    for (const type of ['tuple<string, string>', 'tuple<>']) {
      ce.declare(`s${type.length}`, type);
      const v = value(ce, ['T', ['List', `s${type.length}`, 1]]);
      expect(errorCode(v.ops![0])).toBe('incompatible-type');
      expect(v.ops![1].json).toBe(2);
    }
    for (const type of [
      'tuple<real, string>',
      'tuple<tuple<real, real>, string>',
    ]) {
      ce.declare(`m${type.length}`, type);
      const v = value(ce, ['T', ['List', `m${type.length}`, 1]]);
      expect(errorCode(v.ops![0])).toBe('incompatible-type');
      expect(v.ops![1].json).toBe(2);
    }
  });

  test('a point with no value beside a list of the next level is still an error', () => {
    // At the next level the point would be a scalar, and not be mapped.
    const ce = engine();
    define(
      ce,
      'F',
      fn(
        ['Add', 'a', 'b'],
        typed('a', 'broadcastable<number>'),
        typed('b', 'broadcastable<number>')
      )
    );
    ce.declare('q', 'tuple<real, real>');
    const v = value(ce, ['F', ['List', 'q'], ['List', ['List', 1, 2]]]);
    expect(errorCode(v.ops![0])).toBe('incompatible-type');
  });

  // Two mapped parameters. A row with a second list maps again, and `y` is
  // then a scalar beside that list: the body is applied to it, as in the
  // direct call `F(y, [1, 2])`.
  test('two mapped parameters', () => {
    const ce = engine();
    define(
      ce,
      'F',
      fn(
        ['Add', 'a', 'b'],
        typed('a', 'broadcastable<number>'),
        typed('b', 'broadcastable<number>')
      )
    );
    ce.declare('y', 'number | tuple<real, real>');
    const flat = ce.box(['F', ['List', 'y', 'y'], ['List', 1, 2]] as never);
    const nested = ce.box([
      'F',
      ['List', 'y', 'y'],
      ['List', ['List', 1, 2], ['List', 3, 4]],
    ] as never);
    expect(flat.evaluate().json).toEqual([
      'List',
      ['F', 'y', 1],
      ['F', 'y', 2],
    ]);
    expect(nested.evaluate().json).toEqual([
      'List',
      value(ce, ['F', 'y', ['List', 1, 2]]).json,
      value(ce, ['F', 'y', ['List', 3, 4]]).json,
    ]);
    ce.assign('y', 4);
    expect(flat.evaluate().json).toEqual(['List', 5, 6]);
    expect(nested.evaluate().json).toEqual([
      'List',
      ['List', 5, 6],
      ['List', 7, 8],
    ]);
  });

  test('a parameter that maps one rank reads the value too', () => {
    const ce = engine();
    define(
      ce,
      'G',
      fn(
        ['Multiply', 2, 'a'],
        typed('a', 'broadcastable<number | list<number>>')
      )
    );
    ce.declare('w', 'number | string');
    ce.assign('w', 4);
    expect(value(ce, ['G', ['List', 'w', 'w']]).json).toEqual(['List', 8, 8]);
  });
});

describe('A TRANSPARENT ALIAS OF A UNION BESIDE A MAP', () => {
  // With `U = real | list<real>`, `u: U` with no value at `b: real` beside a
  // map is undecided: the alias is unfolded before the type is split into
  // arms. The call is held, and `u := [1, 2]` is then the
  // `incompatible-type` error of the call. It was `[7, 7]`.
  const literal = fn(7, typed('a', 'broadcastable<real>'), typed('b', 'real'));
  const routes: [string, (ce: ComputeEngine) => Json][] = [
    [
      'an annotated literal',
      (ce) => {
        define(ce, 'f', literal);
        return ['f', ['List', 1, 2], 'u'];
      },
    ],
    [
      'a name declared with the literal as its value',
      (ce) => {
        ce.declare('f', { value: ce.box(literal as never) } as never);
        return ['f', ['List', 1, 2], 'u'];
      },
    ],
    ['Apply', () => ['Apply', literal, ['List', 1, 2], 'u']],
  ];
  for (const [what, route] of routes)
    test(what, () => {
      const ce = engine();
      ce.declareType('U', 'real | list<real>', { alias: true });
      ce.declare('u', 'U');
      const x = ce.box(route(ce) as never);
      const early = x.evaluate();
      expect(early.json).toEqual(x.json);
      ce.assign('u', ce.box(['List', 1, 2]));
      expect(errorCode(x.evaluate())).toBe('incompatible-type');
      expect(errorCode(early.evaluate())).toBe('incompatible-type');
      ce.assign('u', 2.5);
      expect(x.evaluate().json).toEqual(['List', 7, 7]);
    });
});

describe('A NaN POINT AT A POINT PARAMETER OF A LITERAL HELD BY A NAME', () => {
  // The evaluation accepts a point of `NaN` coordinates at a point parameter
  // (the value of a read past the end of a list of points), and the type of
  // the call reads the same admission (`acceptsAbsentOrNaNTypeAt`): with
  // `L` declared with the value `(p: tuple<real, real>, k: real) ↦ 7`,
  // `L((NaN, NaN))` is a residual function, and its completed call is `7`.
  // Both were typed `error`. Applied directly, the completed call was
  // typed `error` too.
  const literal = fn(7, typed('p', 'tuple<real, real>'), typed('k', 'real'));
  const nanPoint = ['Tuple', 'NaN', 'NaN'];
  for (const how of ['declared', 'applied directly'])
    test(`a literal ${how}`, () => {
      const ce = engine();
      let head: Json = literal;
      if (how === 'declared') {
        ce.declare('L', { value: ce.box(literal as never) } as never);
        head = 'L';
      }
      const partial = ce.box([head, nanPoint] as never);
      expect(partial.type.toString()).not.toBe('error');
      expect(partial.evaluate().operator).toBe('Function');
      const full = ce.box([head, nanPoint, 1] as never);
      expect(full.type.toString()).toBe('integer');
      expect(full.evaluate().json).toBe(7);
      const completed = ce.box([[head, nanPoint], 1] as never);
      expect(completed.type.toString()).not.toBe('error');
      expect(completed.evaluate().json).toBe(7);
      // The scalar `NaN` is not a point: it is refused.
      const scalar = ce.box([head, 'NaN', 1] as never);
      expect(scalar.type.toString()).toBe('error');
      expect(errorCode(scalar.evaluate())).toBe('incompatible-type');
    });
});
