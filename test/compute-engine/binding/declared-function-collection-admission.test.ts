import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

// A declared function admits a collection symbol with no value only when the
// type of the symbol shares a value with the parameter. A declared scalar
// parameter is strict: it refuses every list. A symbol whose type shares no
// value with the parameter is refused when the call is boxed, as a string
// symbol is.

describe('a declared function refuses a valueless collection symbol that cannot fit', () => {
  const ce = new ComputeEngine();
  ce.declare('h', '(list<integer>) -> integer');
  ce.declare('f', '(matrix<2x2>) -> integer');
  ce.declare('g', '(integer) -> integer');
  ce.declare('S', 'list<string>');
  ce.declare('B', 'list<boolean>');
  ce.declare('N', 'list<integer>');
  ce.declare('M', 'matrix<integer^(2x2)>');
  ce.declare('X', 'list');

  const valid = (fn: string, arg: string) => ce.box([fn, arg]).isValid;

  test('a scalar parameter refuses a list whose elements cannot fit', () => {
    expect(valid('g', 'S')).toBe(false);
    expect(valid('g', 'B')).toBe(false);
  });

  test('a scalar parameter refuses a list whose elements can fit', () => {
    // A declared scalar parameter is strict: it does not map over a list.
    expect(valid('g', 'N')).toBe(false);
    expect(valid('g', 'M')).toBe(false);
    expect(valid('g', 'X')).toBe(false);
  });

  test('a matrix parameter refuses a list that cannot be a 2×2 matrix', () => {
    expect(valid('f', 'S')).toBe(false);
    expect(valid('f', 'N')).toBe(false);
    expect(valid('f', 'M')).toBe(true);
    expect(valid('f', 'X')).toBe(true);
  });

  test('a list parameter admits a list that shares the empty list with it', () => {
    // The empty list is a value of both `list<string>` and `list<integer>`.
    expect(valid('h', 'S')).toBe(true);
    expect(valid('h', 'N')).toBe(true);
  });

  test('a literal list is refused, for a function with a body', () => {
    const ce = new ComputeEngine();
    ce.declare('g', '(integer) -> integer');
    ce.assign('g', ce.box(['Function', 'n', 'n']));
    expect(ce.box(['g', ['List', { str: 'a' }]]).isValid).toBe(false);
  });
});

// CE-1839: a function that is declared with a signature and has no body is
// never applied, so no application reports the elements of a list that it
// holds. Such a list is refused when the call is boxed, when none of its
// elements can fit the parameter.
describe('a declared function with no body refuses a held list that cannot fit', () => {
  const ce = new ComputeEngine();
  ce.declare('g', '(integer) -> integer');
  ce.declare('k', '(real, string) -> real');
  ce.declare('h', '(tuple<real, real>, string) -> real');
  ce.declare('r', 'real');
  ce.assign('held', ['List', 1, 2]);

  const str = (s: string) => ({ str: s });

  test('a list of numbers at a `string` parameter is `incompatible-type`', () => {
    expect(ce.box(['k', 1, ['List', 1, 2]]).toString()).toBe(
      'k(1, Error(ErrorCode("incompatible-type", "string", "vector<integer^2>"), [1,2]))'
    );
    expect(ce.box(['k', 1, ['List', 1, 2]]).type.toString()).toBe('error');
    // A point parameter beside the scalar parameter (the witness of CE-1745
    // for a function).
    expect(ce.box(['h', ['Tuple', 1, 0], ['List', 1, 2]]).toString()).toBe(
      'h((1, 0), Error(ErrorCode("incompatible-type", "string", "vector<integer^2>"), [1,2]))'
    );
    expect(ce.box(['g', ['List', str('a')]]).isValid).toBe(false);
    expect(ce.box(['k', ['List', str('a')], str('b')]).isValid).toBe(false);
  });

  test('a nested list and a list of typed symbols are refused', () => {
    expect(ce.box(['k', 1, ['List', ['List', 1], ['List', 2]]]).isValid).toBe(
      false
    );
    expect(ce.box(['k', 1, ['List', 'r']]).isValid).toBe(false);
  });

  test('a symbol that holds a list is refused', () => {
    expect(ce.box(['k', 1, 'held']).isValid).toBe(false);
    expect(ce.box(['k', 1, ['List', 'held']]).isValid).toBe(false);
  });

  test('`NaN` and `Missing` elements fit a numeric parameter', () => {
    expect(ce.box(['k', 'NaN', str('a')]).isValid).toBe(true);
    expect(ce.box(['k', ['List', 'NaN'], str('a')]).isValid).toBe(false);
    expect(ce.box(['k', ['List', 'Missing'], str('a')]).isValid).toBe(false);
    expect(ce.box(['k', 1, ['List', 'NaN']]).isValid).toBe(false);
  });

  test('a list whose elements can fit is refused', () => {
    expect(ce.box(['k', 1, ['List', str('a'), str('b')]]).type.toString()).toBe(
      'error'
    );
    expect(ce.box(['k', ['List', 1, 2], str('a')]).isValid).toBe(false);
  });

  test('a list with one element that can fit is refused', () => {
    expect(ce.box(['k', 1, ['List', str('a'), 2]]).isValid).toBe(false);
    expect(
      ce.box(['k', 1, ['List', ['List', 1], ['List', str('a')]]]).isValid
    ).toBe(false);
  });

  test('a list of elements with no declared type is refused', () => {
    expect(ce.box(['k', 1, ['List', 'v']]).isValid).toBe(false);
    expect(ce.box(['k', 1, ['List', ['List', 'w']]]).isValid).toBe(false);
  });

  test('the empty list and a lazy view are refused', () => {
    expect(ce.box(['k', 1, ['List']]).isValid).toBe(false);
    expect(ce.box(['k', 1, ['Range', 1, 3]]).isValid).toBe(false);
  });

  test('the call is refused also after the function receives a body', () => {
    const ce = new ComputeEngine();
    ce.declare('k', '(real, string) -> real');
    const call = ce.box(['k', 1, ['List', 1, 2]]);
    ce.assign('k', ce.box(['Function', 'a', 'a', 's']));
    expect(call.isValid).toBe(false);
    // A call that is boxed after the assignment is refused too.
    expect(ce.box(['k', 1, ['List', 1, 2]]).isValid).toBe(false);
  });
});

describe('the same on the Epsil route', () => {
  const staticErrors = (source: string) => {
    const ce = new ComputeEngine();
    ce.declare('k', '(real, string) -> real');
    return executeEpsil(ce, source).diagnostics.filter(
      (d) => d.message[0] === 'static-type-error'
    );
  };

  test('a call of a function that the host declares with no body reports the list', () => {
    expect(staticErrors('k(1, [1, 2])')).toHaveLength(1);
    expect(staticErrors('k(1, ["a", "b"])')).toHaveLength(1);
  });

  test('a variable or a parameter that receives its function when the program runs reports the list', () => {
    const wholeList =
      'Error(ErrorCode("incompatible-type", "string", "vector<integer^2>"), [1,2])';
    expect(
      executeEpsil(
        new ComputeEngine(),
        `let k: (real, string) -> real
if (1 > 0) { k = (a, s) => 7 }
k(1, [1, 2])`
      ).value!.toString()
    ).toBe(wholeList);
    // The body of `ap` has a static type error, so the call is not applied.
    expect(
      executeEpsil(
        new ComputeEngine(),
        `function ap(k: (real, string) -> real) { k(1, [1, 2]) }
ap((a, s) => 7)`
      ).value!.toString()
    ).toBe('ap((a, s) => 7)');
  });

  test('a function with a body reports the list', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `function k(a: real, s: string) { s }
k(1, [1, 2])`
    );
    expect(r.value!.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "string", "vector<integer^2>"), [1,2])'
    );
  });
});

// CE-2272: the type of `[1.5]` is `vector<real^1>`, which shares the empty
// list with `list<integer>`, so the types alone admit the call. The elements
// that the list holds decide.
describe('a list parameter refuses a list that holds an element it cannot hold', () => {
  const str = (s: string) => ({ str: s });

  // A function declared `signature`, whose body returns its first element.
  const engine = (signature: string): ComputeEngine => {
    const ce = new ComputeEngine();
    ce.declare('h', signature);
    ce.assign('h', ce.box(['Function', ['At', 'x', 1], 'x']));
    return ce;
  };
  const call = (signature: string, arg: unknown) =>
    engine(signature).box(['h', arg] as never);
  const valid = (signature: string, arg: unknown) =>
    call(signature, arg).isValid;

  const INTEGERS = '(list<integer>) -> unknown';

  test('a literal list is refused when the call is boxed', () => {
    const refused = call(INTEGERS, ['List', 1.5]);
    expect(refused.type.toString()).toBe('error');
    expect(refused.evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "list<integer>", "vector<real^1>"), [1.5])'
    );
    expect(valid(INTEGERS, ['List', 1, str('a')])).toBe(false);
    expect(valid(INTEGERS, ['List', 1, ['Rational', 1, 2]])).toBe(false);
    expect(valid(INTEGERS, ['List', 1, ['Complex', 0, 1]])).toBe(false);
    expect(valid(INTEGERS, ['List', 1, 'PositiveInfinity'])).toBe(false);
    expect(valid(INTEGERS, ['List', 1, ['List', 2]])).toBe(false);
    expect(valid('(list<string>) -> unknown', ['List', str('a'), 1])).toBe(
      false
    );
  });

  test('a list whose elements fit is bound', () => {
    expect(call(INTEGERS, ['List', 7, 2]).evaluate().json).toBe(7);
    // `7.0` is the integer 7.
    expect(call(INTEGERS, ['List', 7.0, 2]).evaluate().json).toBe(7);
    expect(valid(INTEGERS, ['List'])).toBe(true);
    expect(valid(INTEGERS, ['Range', 1, 3])).toBe(true);
    expect(
      call('(list<real>) -> unknown', [
        'List',
        1.5,
        ['Rational', 1, 2],
      ]).evaluate().json
    ).toBe(1.5);
  });

  test('one refused element refuses a list with elements that have no value', () => {
    expect(valid(INTEGERS, ['List', 1, 'y'])).toBe(true);
    expect(valid(INTEGERS, ['List', 1.5, 'y'])).toBe(false);
    expect(
      valid('(list<list<integer>>) -> unknown', ['List', ['List', 1.5, 'y']])
    ).toBe(false);
  });

  test('a symbol that holds such a list is refused when the call is evaluated', () => {
    const ce = engine(INTEGERS);
    ce.assign('held', ['List', 1.5]);
    ce.assign('fits', ['List', 4, 5]);
    expect(ce.box(['h', 'held']).evaluate().json).toEqual([
      'Error',
      [
        'ErrorCode',
        "'incompatible-type'",
        "'list<integer>'",
        "'vector<real^1>'",
      ],
      ['List', 1.5],
      ['ErrorTrace', ['ErrorFrame', "'h'", 1]],
    ]);
    expect(ce.box(['h', 'fits']).evaluate().json).toBe(4);
  });

  // CE-2321: the type of `Reverse([2, 1.5])` is `vector<real^2>`, which
  // overlaps `list<integer>`, so the call is admitted when it is boxed. When
  // it is evaluated, the elements of the view decide.
  test('a lazy view of such a list is refused when the call is evaluated', () => {
    const ce = engine(INTEGERS);
    const refused = (arg: unknown) =>
      ce
        .box(['h', arg] as never)
        .evaluate()
        .toString();
    expect(refused(['Reverse', ['List', 2, 1.5]])).toBe(
      'Error(ErrorCode("incompatible-type", "list<integer>", "vector<real^2>"), Reverse([2,1.5]))'
    );
    expect(refused(['Take', ['List', 1.5, 2], 1])).toContain(
      'incompatible-type'
    );
    expect(refused(['Range', 0.5, 2])).toContain('incompatible-type');
    ce.assign('held', ['List', 2, 1.5]);
    expect(refused(['Reverse', 'held'])).toContain('incompatible-type');
    // A view whose elements fit is bound.
    expect(ce.box(['h', ['Reverse', ['List', 2, 1]]]).evaluate().json).toBe(1);
    expect(ce.box(['h', ['Take', ['List', 3, 1.5], 1]]).evaluate().json).toBe(
      3
    );
    expect(ce.box(['h', ['Range', 1, 3]]).evaluate().json).toBe(1);
    // CE-2463: a view of more than 100 elements is read at its first, second
    // and last elements, which decide a view of a `Range`.
    expect(refused(['Reverse', ['Range', 0.5, 200]])).toBe(
      'Error(ErrorCode("incompatible-type", "list<integer>", "list<real>"), Reverse(Range(0.5, 200)))'
    );
    expect(refused(['Range', 1, 200, 0.5])).toContain('incompatible-type');
    expect(ce.box(['h', ['Reverse', ['Range', 1, 200]]]).evaluate().json).toBe(
      200
    );
  });

  // CE-2463: a view that computes its elements (`Map`, `Filter`) of at most
  // 100 source elements is read once at the call, and the body receives the
  // list of its elements.
  test('a computing view of such a list is refused when the call is evaluated', () => {
    const ce = engine(INTEGERS);
    const half = ['Function', ['Divide', 'y', 2], 'y'];
    const refused = (arg: unknown) =>
      ce
        .box(['h', arg] as never)
        .evaluate()
        .toString();
    expect(refused(['Map', half, ['List', 1, 2]])).toContain(
      'incompatible-type'
    );
    expect(
      refused(['Filter', ['List', 0.5, 1], ['Function', 'True', 'z']])
    ).toContain('incompatible-type');
    expect(refused(['Take', ['Map', half, ['List', 1, 2, 4]], 1])).toContain(
      'incompatible-type'
    );
    // A view whose elements fit is bound.
    expect(ce.box(['h', ['Map', half, ['List', 4, 2]]]).evaluate().json).toBe(
      2
    );
    expect(
      ce
        .box([
          'h',
          ['Filter', ['Range', 1, 50], ['Function', ['Greater', 'z', 10], 'z']],
        ])
        .evaluate().json
    ).toBe(11);
    // A view whose sources have more than 100 elements is not read.
    expect(
      ce.box(['h', ['Map', half, ['Range', 3, 300]]]).evaluate().json
    ).toEqual(['Rational', 3, 2]);
  });

  test('the body receives the list of the elements of a computing view', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('half', '(real) -> real');
    ce.assign('half', (args) => {
      calls += 1;
      return ce.number(args[0].re / 2);
    });
    ce.declare('id', '(list<integer>) -> list<integer>');
    ce.assign('id', ce.box(['Function', 'x', 'x']));
    ce.declare('twice', '(list<integer>) -> integer');
    ce.assign(
      'twice',
      ce.box(['Function', ['Add', ['At', 'x', 1], ['At', 'x', 1]], 'x'])
    );
    expect(
      ce.box(['id', ['Map', 'half', ['List', 2, 4]]]).evaluate().json
    ).toEqual(['List', 1, 2]);
    // Each element is computed once, at the call.
    calls = 0;
    expect(
      ce.box(['twice', ['Map', 'half', ['List', 2, 4, 6]]]).evaluate().json
    ).toBe(2);
    expect(calls).toBe(3);
    // Also when the parameter neither refuses nor admits the elements.
    ce.declare('q', 'real');
    ce.declare('tag', '(real) -> real');
    ce.assign('tag', (args) => {
      calls += 1;
      return ce.box(['Add', 'q', args[0]]);
    });
    ce.declare('first', '(list<integer>) -> any');
    ce.assign('first', ce.box(['Function', ['At', 'x', 1], 'x']));
    calls = 0;
    expect(
      ce
        .box(['first', ['Map', 'tag', ['List', 2, 4]]])
        .evaluate()
        .toString()
    ).toBe('q + 2');
    expect(calls).toBe(2);
  });

  test('the view held by a hold function is not read', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `hold f(xs: list<integer>) = 7
f(reverse([1.5, 2]))`
    );
    expect(r.value!.json).toBe(7);
    const mapped = executeEpsil(
      new ComputeEngine(),
      `hold f(xs: list<integer>) = 7
f(map((y) => y / 2, [1, 2]))`
    );
    expect(mapped.value!.json).toBe(7);
  });

  test('a function that holds one parameter reads a computing view at another', () => {
    const call = (list: string) =>
      executeEpsil(
        new ComputeEngine(),
        `function f(hold e, xs: list<integer>) { xs[1] }
f(0, map((y) => y / 2, ${list}))`
      ).value!.toString();
    expect(call('[1, 2]')).toContain('incompatible-type');
    expect(call('[2, 4]')).toBe('1');
  });

  test('a computing view at a held parameter does not evaluate its source', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('src', '() -> list<integer>');
    ce.assign('src', () => {
      calls += 1;
      return ce.box(['List', 1, 2]);
    });
    const r = executeEpsil(
      ce,
      `function f(hold xs: list<integer>, y) { 7 }
f(map((x) => x / 2, src()), 1)`
    );
    expect(r.value!.json).toBe(7);
    expect(calls).toBe(0);
  });

  test('a long view is judged with its own shape at a union parameter', () => {
    const ce = new ComputeEngine();
    ce.declare('u', '(list<integer> | vector<real^200>) -> real');
    ce.assign('u', ce.box(['Function', ['At', 'x', 1], 'x']));
    expect(ce.box(['u', ['Range', 0.5, 199.5]]).evaluate().json).toBe(0.5);
    expect(
      ce.box(['u', ['Reverse', ['Range', 0.5, 199.5]]]).evaluate().json
    ).toBe(199.5);
  });

  test('a filter whose predicate is undecided is not read', () => {
    const ce = new ComputeEngine();
    ce.declare('w', 'real');
    ce.declare('len', '(list<integer>) -> integer');
    ce.assign('len', ce.box(['Function', ['Length', 'x'], 'x']));
    expect(
      ce
        .box([
          'len',
          ['Filter', ['List', 2, 1], ['Function', ['Greater', 'y', 'w'], 'y']],
        ])
        .evaluate()
        .toString()
    ).toBe('Length(Filter([2,1], (y) => w < y))');
  });

  test('the Epsil call of a function on a reversed list is refused', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `function f(xs: list<integer>) -> integer { xs[1] }
f(reverse([2, 1.5]))`
    );
    expect(r.value!.toString()).toContain('incompatible-type');
    expect(
      executeEpsil(
        new ComputeEngine(),
        `function f(xs: list<integer>) -> integer { xs[1] }
f(reverse([2, 1]))`
      ).value!.json
    ).toBe(1);
  });

  test('a call boxed while the symbol holds such a list reads its new value', () => {
    const ce = engine(INTEGERS);
    ce.assign('held', ['List', 1.5]);
    const e = ce.box(['h', 'held']);
    expect(e.evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "list<integer>", "vector<real^1>"), [1.5])'
    );
    ce.assign('held', ['List', 2]);
    expect(e.evaluate().json).toBe(2);
  });

  test('an argument whose value is such a list is refused when the call is evaluated', () => {
    const ce = engine(INTEGERS);
    ce.declare('g', '() -> list');
    ce.assign('g', ce.box(['Function', ['List', 1.5]]));
    ce.declare('ok', '() -> list');
    ce.assign('ok', ce.box(['Function', ['List', 8]]));
    const refused = ce.box(['h', ['g']]);
    expect(refused.isValid).toBe(true);
    expect(refused.evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "list<integer>", "vector<real^1>"), [1.5])'
    );
    expect(ce.box(['h', ['ok']]).evaluate().json).toBe(8);
  });

  test('each level of a nested list is checked', () => {
    const rows = ['List', ['List', 1, 2], ['List', 3, 4.5]];
    expect(valid('(list<list<integer>>) -> unknown', rows)).toBe(false);
    expect(valid('(matrix<integer>) -> unknown', rows)).toBe(false);
    expect(valid('(tensor<integer>) -> unknown', rows)).toBe(false);
    expect(valid('(tensor<integer>) -> unknown', ['List', 1.5])).toBe(false);
    expect(valid('(matrix<real>) -> unknown', rows)).toBe(true);
    expect(
      valid('(list<tuple<integer, integer>>) -> unknown', [
        'List',
        ['Tuple', 1, 2.5],
      ])
    ).toBe(false);
  });

  test('the other collection types that state an element type', () => {
    expect(
      valid('(indexed_collection<integer>) -> unknown', ['List', 1.5])
    ).toBe(false);
    expect(valid('(collection<integer>) -> unknown', ['List', 1.5])).toBe(
      false
    );
    expect(valid('(vector<integer>) -> unknown', ['List', 1.5])).toBe(false);
    expect(valid('(list<integer<0..5>>) -> unknown', ['List', 7])).toBe(false);
    expect(valid('(list<integer<0..5>>) -> unknown', ['List', 3])).toBe(true);
    // A bare `list` states no element type.
    expect(valid('(list) -> unknown', ['List', 1.5, str('a')])).toBe(true);
  });

  test('a union parameter refuses the list only when each arm refuses it', () => {
    expect(valid('(list<integer> | string) -> unknown', ['List', 1.5])).toBe(
      false
    );
    expect(
      valid('(list<integer> | list<string>) -> unknown', ['List', 1.5])
    ).toBe(false);
    expect(
      valid('(list<integer> | list<string>) -> unknown', ['List', str('a')])
    ).toBe(true);
    expect(
      valid('(list<integer> | list<real>) -> unknown', ['List', 1.5])
    ).toBe(true);
  });

  test('an arm whose length excludes the list does not hold it', () => {
    const either = '(vector<real^2> | list<integer>) -> unknown';
    expect(valid(either, ['List', 1, 2, 3.5])).toBe(false);
    expect(valid(either, ['List', 1.5])).toBe(false);
    expect(valid(either, ['List', 1, 2.5])).toBe(true);
    expect(valid(either, ['List', 1, 2, 3])).toBe(true);
    expect(valid(either, ['List', 'Missing', 'Missing', 1])).toBe(true);
    const matrices = '(matrix<real^(2x2)> | list<list<integer>>) -> unknown';
    expect(valid(matrices, ['List', ['List', 1, 2], ['List', 3, 4.5]])).toBe(
      true
    );
    expect(
      valid(matrices, ['List', ['List', 1, 2, 3], ['List', 3, 4.5, 6]])
    ).toBe(false);
  });

  test('a tuple element with an absent coordinate is judged by its other coordinates', () => {
    const points = '(list<tuple<integer, integer>>) -> unknown';
    const point = ['Tuple', 1, 2];
    expect(
      valid(points, ['List', point, ['Tuple', 'Missing', 'Missing']])
    ).toBe(true);
    expect(valid(points, ['List', point, ['Tuple', 'Missing', 3]])).toBe(true);
    // Alone, the same tuple is refused: the type of the list then does not
    // overlap the parameter, and a valid call would be typed `error`.
    expect(valid(points, ['List', ['Tuple', 'Missing', 3]])).toBe(false);
    expect(valid(points, ['List', ['Tuple', 'NaN', 'NaN']])).toBe(false);
    expect(
      call(points, ['List', point, ['Tuple', 'Missing', 3]]).type.toString()
    ).not.toBe('error');
    expect(valid(points, ['List', point, ['Tuple', 'Missing', 1.5]])).toBe(
      false
    );
    // A tuple of another length is not a pair, with or without an absent
    // coordinate.
    expect(valid(points, ['List', point, ['Tuple', 'Missing', 3, 4]])).toBe(
      false
    );
    const rows = '(list<list<tuple<integer, integer>>>) -> unknown';
    expect(
      valid(rows, ['List', ['List', ['Tuple', 'Missing', 3]], ['List', point]])
    ).toBe(true);
    expect(
      valid(rows, [
        'List',
        ['List', ['Tuple', 'Missing', 1.5]],
        ['List', point],
      ])
    ).toBe(false);
  });

  test('a nested list of absent elements is left to the body', () => {
    const rows = '(list<list<integer>>) -> unknown';
    expect(
      valid(rows, ['List', ['List', 'Missing', 'Missing'], ['List', 1, 2]])
    ).toBe(true);
    expect(
      valid(rows, ['List', ['List', 'Missing', 'Missing'], ['List', 1.5, 2]])
    ).toBe(false);
  });

  test('a NaN element fits where a NaN argument does, and an absent element is left to the body', () => {
    const REALS = '(list<real>) -> unknown';
    expect(valid(REALS, ['List', 1.5, 'NaN'])).toBe(true);
    expect(valid(REALS, ['List', 1, 'NaN'])).toBe(true);
    expect(call(REALS, ['List', 1, ['Divide', 0, 0]]).evaluate().json).toBe(1);
    expect(valid(INTEGERS, ['List', 1, 'NaN'])).toBe(true);
    expect(valid(INTEGERS, ['List', 1.5, 'NaN'])).toBe(false);
    // The admitted call has the type of a list, not `error`.
    expect(call(REALS, ['List', 1, 'NaN']).type.toString()).not.toBe('error');
    expect(call(INTEGERS, ['List', 1, 'NaN']).type.toString()).not.toBe(
      'error'
    );
    // A list of `NaN` elements only stays refused, as its type does.
    expect(valid(INTEGERS, ['List', 'NaN'])).toBe(false);
    // An absent element is skipped at any element type.
    expect(
      valid('(list<string>) -> unknown', ['List', str('a'), 'Missing', 'y'])
    ).toBe(true);
    expect(
      valid('(list<tuple<string, integer>>) -> unknown', [
        'List',
        ['Tuple', str('a'), 1],
        ['Tuple', 'Missing', 3],
        'Missing',
      ])
    ).toBe(true);
    // A nested list with a `NaN` element is refused: the type of the inner
    // list does not fit `list<real>`, so the call would be typed `error`.
    expect(
      valid('(list<list<real>>) -> unknown', ['List', ['List', 1, 'NaN']])
    ).toBe(false);
    expect(valid('(list<string>) -> unknown', ['List', str('a'), 'NaN'])).toBe(
      false
    );
    // A read past the end of a list of numbers is `NaN`.
    const ce = engine(REALS);
    ce.assign('L', ['List', 1, 2]);
    expect(
      ce.box(['h', ['List', ['At', 'L', 1], ['At', 'L', 5]]]).evaluate().json
    ).toBe(1);
    expect(valid('(list<number>) -> unknown', ['List', 1.5, 'NaN'])).toBe(true);
    expect(valid(INTEGERS, ['List', 1, 'Missing'])).toBe(true);
    expect(
      valid('(list<string>) -> unknown', ['List', str('a'), 'Missing'])
    ).toBe(true);
  });

  test('an optional and a variadic list parameter', () => {
    const ce = new ComputeEngine();
    ce.declare('q', '(integer, list<integer>?) -> integer');
    ce.declare('v', '(list<integer>+) -> integer');
    expect(ce.box(['q', 1, ['List', 1.5]]).isValid).toBe(false);
    expect(ce.box(['q', 1, ['List', 2]]).isValid).toBe(true);
    expect(ce.box(['v', ['List', 1], ['List', 1.5]]).isValid).toBe(false);
    expect(ce.box(['v', ['List', 1], ['List', 2]]).isValid).toBe(true);
  });

  test('an annotated parameter of a function literal refuses such a list', () => {
    const ce = new ComputeEngine();
    const literal = ['Function', 3, ['Typed', 'x', str('list<integer>')]];
    expect(
      ce
        .box(['Apply', literal, ['List', 1.5]] as never)
        .evaluate()
        .toString()
    ).toBe(
      'Error(ErrorCode("incompatible-type", "list<integer>", "vector<real^1>"), [1.5])'
    );
    expect(
      ce.box(['Apply', literal, ['List', 1, 2]] as never).evaluate().json
    ).toBe(3);
  });

  test('a function literal applied to its first argument only refuses such a list', () => {
    const ce = new ComputeEngine();
    const literal = ['Function', 3, ['Typed', 'x', str('list<integer>')], 'y'];
    expect(
      ce
        .box(['Apply', literal, ['List', 1.5]] as never)
        .evaluate()
        .toString()
    ).toBe(
      'Error(ErrorCode("incompatible-type", "list<integer>", "vector<real^1>"), [1.5])'
    );
    const partial = ce.box(['Apply', literal, ['List', 1]] as never).evaluate();
    expect(partial.isValid).toBe(true);
    expect(ce.box(['Apply', partial, 5] as never).evaluate().json).toBe(3);
  });

  test('an overloaded function takes the arm that holds the list', () => {
    const ce = new ComputeEngine();
    ce.declare('o', '((list<integer>) -> integer) & ((list<real>) -> real)');
    expect(ce.box(['o', ['List', 1.5]]).type.toString()).toBe('real');
    expect(ce.box(['o', ['List', 1]]).type.toString()).toBe('integer');
  });

  test('a library operator still checks the elements when it runs', () => {
    // `docs/ERROR-MODEL.md`, "Admission for the uncertain".
    const ce = new ComputeEngine();
    const sum = ce.box(['Sum', ['List', str('a'), str('b')]]);
    expect(sum.isValid).toBe(true);
    expect(sum.evaluate().toString()).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"))'
    );
  });

  test('the Epsil route reports the list, also through a parameter with no type', () => {
    const run = (source: string) => executeEpsil(new ComputeEngine(), source);
    const refused = run(
      `function f(xs: list<integer>) -> integer { xs[1] }
f([1.5])`
    );
    expect(refused.value!.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "list<integer>", "vector<real^1>"), [1.5])'
    );
    expect(
      refused.diagnostics.filter((d) => d.message[0] === 'static-type-error')
    ).toHaveLength(1);
    expect(
      run(
        `function f(xs: list<integer>) -> integer { xs[1] }
function g(ys) { f(ys) }
[g([1.5]), g([7])]`
      ).value!.toString()
    ).toBe(
      '[Error(ErrorCode("incompatible-type", "list<integer>", "vector<real^1>"), [1.5]),7]'
    );
  });
});

// A local whose first value is a list of characters is typed
// `list<character | string>` (`widenLocalType()`), and a callback that `map`
// applies to the chunks of that local has its parameter typed from it. A
// chunk that holds strings and characters
// (`test/epsil/corpus/exercism/atbash-cipher.epsil`) fits that type. A
// character is refused at an element type `string` (CE-2331).
describe('a list parameter typed from a local of characters admits the characters', () => {
  test('the local has the type list<character | string>', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `let kept = characters("ab")
type(kept)`
    );
    expect(result.value!.toString()).toBe(
      'TypeFrom("list<character | string>")'
    );
  });

  test('a chunk of characters of the local is joined', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `encode(s) = do {
  let kept = characters(s)
  stringJoin(map(g => stringJoin(g, ""), chunk(kept, 2)), " ")
}
encode("abcdefg")`
    );
    expect(result.value!.toString()).toBe('"abcd efg"');
  });

  test('a local of characters is refused at a list<string> parameter', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `function first(xs: list<string>) -> string { xs[1] }
let kept = characters("ab")
first(kept)`
    );
    expect(result.value!.toString()).toMatch(/incompatible-type/);
  });

  test('a list with a character is refused at a list<string> parameter', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `function first(xs: list<string>) -> string { xs[1] }
first(["x", "ab"[1]])`
    );
    expect(result.value!.toString()).toMatch(/incompatible-type/);
  });

  test('the characters converted to strings are accepted', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `function first(xs: list<string>) -> string { xs[1] }
let kept = characters("ab")
first(map(c => String(c), kept))`
    );
    expect(result.value!.toString()).toBe('"a"');
  });

  test('a chunk of strings and characters is joined', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `up(c) = String(c) if c == "a" else c
encode(s) = do {
  let kept = characters(s)
  stringJoin(map(g => stringJoin(g, ""), chunk(map(up, kept), 2)), " ")
}
encode("abca")`
    );
    expect(result.value!.toString()).toBe('"ab ca"');
  });

  test('a string element is still refused at a list of integers', () => {
    const ce = new ComputeEngine();
    const call = ce.box([
      'Apply',
      [
        'Function',
        ['Block', ['At', 'x', 1]],
        ['Typed', 'x', "'list<integer>'"],
      ],
      ['List', 1, { str: 'a' }],
    ]);
    expect(call.evaluate().toString()).toMatch(/incompatible-type/);
  });
});
