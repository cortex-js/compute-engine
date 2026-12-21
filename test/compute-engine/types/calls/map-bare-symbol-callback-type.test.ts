import { ComputeEngine, compile } from '../../../../src/compute-engine';
import { deriveApplicationType } from '../../../../src/compute-engine/boxed-expression/derive-application-type';
import { describe as describeOperand } from '../../../../src/compute-engine/boxed-expression/operand-descriptor';
import { typeToString } from '../../../../src/common/type/serialize';
import {
  executeEpsil,
  parseEpsil,
  resolveLibraryNames,
} from '../../../../src/epsil';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

/**
 * The type of `Map` when its callback is a BARE SYMBOL.
 *
 * A declared callback is bound during canonicalization, so subsequent type
 * reads use its lexical contract. Descriptor derivation also accepts a raw
 * symbol and reads its declaration without binding it. The source type is
 * retained for an undeclared symbol. A parameter or a local with no known
 * type gives elements of type `unknown`.
 *
 * Before the decision, `Map(\sin, [-1, 2])` was typed `vector<integer^2>`
 * while its values are reals.
 */

/** The type of `Map(f, [-1, 2])` on the three typing routes: the parse route,
 * the box route, and the descriptor route (`deriveApplicationType`, which a
 * type handler reaches as `context.derive`). The three must agree. */
function mapTypes(
  ce: ComputeEngine,
  latexCallback: string,
  name: string
): string[] {
  const parsed = ce
    .parse(`\\operatorname{Map}(${latexCallback}, [-1, 2])`)
    .type.toString();
  const derived = deriveApplicationType(ce, 'Map', [
    describeOperand(ce.box(name, { form: 'raw' })),
    describeOperand(ce.box(['List', -1, 2])),
  ]);
  const boxed = ce.box(['Map', name, ['List', -1, 2]]).type.toString();
  return [parsed, boxed, derived === undefined ? '' : typeToString(derived)];
}

describe('Map with a bare symbol callback', () => {
  test('a library function is typed by its own type handler', () => {
    // `Sin` is declared `(number) -> number`, but its type handler gives
    // `real` for an integer argument. The element type comes from the
    // handler, as for `x ↦ Sin(x)` (user decision 2026-10-25, ROADMAP
    // CE-45.2). It was the declared result, `vector<2>`.
    expect(mapTypes(ce, '\\sin', 'Sin')).toEqual([
      'vector<real^2>',
      'vector<real^2>',
      'vector<real^2>',
    ]);
    expect(mapTypes(ce, '\\operatorname{Abs}', 'Abs')).toEqual([
      'list<integer<0..>^2>',
      'list<integer<0..>^2>',
      'list<integer<0..>^2>',
    ]);
  });

  test('a declared user function uses its declared result type', () => {
    ce.declare('W', '(number) -> real');
    expect(mapTypes(ce, 'W', 'W')).toEqual([
      'vector<real^2>',
      'vector<real^2>',
      'vector<real^2>',
    ]);
  });

  test('an assigned lambda uses the result type of its inferred signature', () => {
    ce.assign('W', ce.parse('x \\mapsto \\sin x'));
    expect(mapTypes(ce, 'W', 'W')).toEqual([
      'vector<2>',
      'vector<2>',
      'vector<2>',
    ]);

    // The same through an assigned source list.
    ce.assign('G', ce.parse('[-1, 0, 1]'));
    expect(ce.parse('\\operatorname{Map}(W, G)').type.toString()).toBe(
      'vector<3>'
    );
  });

  test('an undeclared symbol keeps the copied source type', () => {
    // Nothing is known about `h`: the handler copies the source type, element
    // type included. The descriptor route is read first, so `h` has not been
    // declared by the box route yet.
    const derived = deriveApplicationType(ce, 'Map', [
      describeOperand(ce.box('h', { form: 'raw' })),
      describeOperand(ce.box(['List', -1, 2])),
    ]);
    expect(derived === undefined ? '' : typeToString(derived)).toBe(
      'vector<integer^2>'
    );
    expect(ce.parse('\\operatorname{Map}(f, [-1, 2])').type.toString()).toBe(
      'vector<integer^2>'
    );
    expect(ce.box(['Map', 'h', ['List', -1, 2]]).type.toString()).toBe(
      'vector<integer^2>'
    );
  });

  test('evaluate() keeps the exact sines; N() gives floats', () => {
    for (const expr of [
      ce.parse('\\operatorname{Map}(\\sin, [-1, 2])'),
      ce.box(['Map', 'Sin', ['List', -1, 2]]),
    ]) {
      expect(expr.evaluate().toString()).toBe('[sin(-1),sin(2)]');
      // `.N()` of a bare-symbol callback rewraps it as `_1 ↦ N(Sin(_1))`
      // (`lazyMapNumericApproximation`), as it does for a function literal.
      for (const n of [expr.N(), expr.evaluate().N()]) {
        const floats = [...n.each()].map((x) => x.re);
        expect(floats).toHaveLength(2);
        expect(floats[0]).toBeCloseTo(Math.sin(-1), 12);
        expect(floats[1]).toBeCloseTo(Math.sin(2), 12);
        expect(n.toString()).not.toContain('sin');
      }
    }
  });

  test('N() of the zip form applies the callback to one element of each source', () => {
    const add = ce.box(['Map', 'Add', ['List', 1, 2], ['List', 3, 4]]);
    expect(add.N().toString()).toBe('[4,6]');
    // An exact quotient becomes a float under `N()` only.
    const div = ce.box(['Map', 'Divide', ['List', 1, 2], ['List', 3, 4]]);
    expect(div.evaluate().toString()).toBe('[1/3,1/2]');
    const floats = [...div.N().each()].map((x) => x.re);
    expect(floats[0]).toBeCloseTo(1 / 3, 15);
    expect(floats[1]).toBeCloseTo(0.5, 15);
    expect(div.N().toString()).not.toContain('/');
  });
});

describe('Map callback types follow lexical bindings', () => {
  test.each(['h', 'Sqrt', 'First', 'fresh', 'scalar'])(
    'a parameter named %s retains its own callback contract',
    (name) => {
      for (const [contract, result] of [
        ['(real) -> any', 'list<any^2>'],
        ['(real) -> real', 'vector<real^2>'],
        ['function', 'list<unknown^2>'],
      ]) {
        const ce = new ComputeEngine();
        if (name === 'h') ce.assign(name, ce.box(['Function', 7, 'u']));
        if (name === 'scalar') ce.assign(name, 7);
        const fn = ce.box([
          'Function',
          ['Map', name, ['List', 1, 2]],
          ['Typed', name, contract],
        ]);
        const map = fn.op1.op1;
        expect(map.type.toString()).toBe(result);
        expect(fn.type.toString()).toBe(`(${name}: ${contract}) -> ${result}`);
        const derived = deriveApplicationType(ce, 'Map', [
          describeOperand(map.op1),
          describeOperand(map.op2),
        ]);
        expect(derived === undefined ? '' : typeToString(derived)).toBe(result);
        // Re-reading after an unrelated global update must keep the binding.
        ce.assign('unrelated', 1);
        expect(map.type.toString()).toBe(result);
      }
    }
  );

  test.each(['(string) -> real', '(real, real) -> real'])(
    'a global %s contract does not validate a shadowing parameter',
    (globalType) => {
      ce.declare('h', globalType);
      const fn = ce.box([
        'Function',
        ['Map', 'h', ['List', 1, 2]],
        ['Typed', 'h', '(real) -> real'],
      ]);
      expect(fn.isValid).toBe(true);
      expect(fn.type.toString()).toBe('(h: (real) -> real) -> vector<real^2>');
    }
  );

  test('a non-callable parameter cannot borrow a global function contract', () => {
    ce.assign('h', ce.box(['Function', 7, 'u']));
    const fn = ce.box([
      'Function',
      ['Map', 'h', ['List', 1, 2]],
      ['Typed', 'h', 'integer'],
    ]);
    expect(fn.isValid).toBe(false);
    expect(fn.errors.length).toBeGreaterThan(0);
  });

  test('a callback parameter does not borrow library missing-cell behavior', () => {
    // A declared type cannot name `missing`: `L` is typed from a value that
    // holds an absent cell.
    ce.assign('L', ce.box(['List', 1, 'Missing']));
    const fn = ce.box([
      'Function',
      ['Map', 'IsPrime', 'L'],
      ['Typed', 'IsPrime', '(integer) -> boolean'],
    ]);
    expect(fn.isValid).toBe(true);
    expect(fn.op1.op1.type.toString()).toBe('list<boolean^2>');
  });

  test('a reducer parameter does not borrow the built-in arithmetic result', () => {
    const fn = ce.box([
      'Function',
      ['Reduce', ['List', 1, 2], 'Add', 0],
      ['Typed', 'Add', '(integer, integer) -> string'],
    ]);
    expect(fn.isValid).toBe(true);
    expect(fn.op1.op1.type.toString()).toBe('string');
    const derived = ce._inScope(fn.op1.localScope!, () =>
      deriveApplicationType(
        ce,
        'Reduce',
        fn.op1.op1.ops.map((x) => describeOperand(x))
      )
    );
    expect(derived === undefined ? '' : typeToString(derived)).toBe('string');
  });

  test('a parsed callback parameter does not borrow a global result', () => {
    ce.assign('h', ce.box(['Function', 7, 'u']));
    const source = '(h: (real) -> any) ↦ map(h, [1, 2])';
    const [program, diagnostics] = parseEpsil(source);
    expect(diagnostics).toEqual([]);
    const parsed = ce.box(resolveLibraryNames(program, source, ce));
    expect(parsed.type.toString()).toBe('(h: (real) -> any) -> list<any^2>');
  });

  test('a shadowed global returning Nothing cannot add omission to a local contract', () => {
    ce.assign('h', ce.box(['Function', 'Nothing', 'u']));
    const fn = ce.box([
      'Function',
      ['Map', 'h', ['List', 1, 2]],
      ['Typed', 'h', '(real) -> real'],
    ]);
    expect(fn.op1.op1.type.toString()).toBe('vector<real^2>');
  });

  test('an unshadowed named callback still specializes its result from source elements', () => {
    ce.assign('h', ce.box(['Function', 'u', 'u']));
    expect(ce.box(['Map', 'h', ['List', 1, 2]]).type.toString()).toBe(
      'vector<integer^2>'
    );
  });
});

describe('CE-3350: a callback that is a parameter or a local with no known type', () => {
  const run = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value.toString();

  test('sort accepts a comparator of two values of the mapped list (the witness)', () => {
    expect(
      run(`function order(f, xs: list) {
  let values = map(f, [xs, ...[xs + 1]])
  sort(1..2, (i, j) => values[i] < values[j])
}
order(p => p[1], [3, 1])`)
    ).toBe('[1,2]');
  });

  test('the comparator sorts by the mapped values', () => {
    expect(
      run(`function order(f, xs: list<list<number>>) {
  let values = map(f, xs)
  sort(1..3, (i, j) => values[i] < values[j])
}
order(p => p[1], [[3, 1], [1, 2], [2, 5]])`)
    ).toBe('[2,3,1]');
  });

  test('Map and Scan do not copy the element type of the source', () => {
    const strings = ['List', { str: 'a' }, { str: 'b' }];
    for (const param of ['f', ['Typed', 'f', 'any']]) {
      const ce = new ComputeEngine();
      const body = (e: unknown) =>
        ce.box(['Function', e, param] as any).op1.op1.type.toString();
      expect(body(['Map', 'f', strings])).toBe('list<unknown^2>');
      expect(body(['Scan', strings, 'f'])).toBe('list<unknown^2>');
      expect(body(['Scan', strings, 'f', 0])).toBe('list<unknown^2>');
    }
  });

  test('a captured parameter and a local are read the same way', () => {
    expect(
      run(`function g(f, xs: list<string>) {
  let h = f(1)
  let inner = () => type(map(f, xs))
  [type(map(h, xs)), inner()]
}
g(p => (q => 1), ["a"])`)
    ).toBe('[TypeFrom("list<unknown>"),TypeFrom("list<unknown>")]');
  });

  test.each([
    ['fs[1]', '[p => p[1]]'],
    ['fs.f', '{f: p => p[1]}'],
  ])('a callback read from a parameter: %s', (callback, argument) => {
    expect(
      run(`function order(fs, xs: list<list<number>>) {
  let values = map(${callback}, xs)
  sort(1..2, (i, j) => values[i] < values[j])
}
order(${argument}, [[3, 1], [1, 2]])`)
    ).toBe('[2,1]');
  });

  test('an element of a scan can be used as the reducer returns it', () => {
    expect(
      run(`function g(f, xs: list<string>) {
  let v = scan(xs, f, 0)
  v[2] + 1
}
g((a, b) => a + 1, ["a", "b"])`)
    ).toBe('3');
  });

  test('a scan of a string is a list, as with a function literal', () => {
    const literal = run('scan("abc", (a, b) => b)');
    expect(literal).toBe('["a","b","c"]');
    expect(run(`g(f, s: string) = scan(s, f)\ng((a, b) => b, "abc")`)).toBe(
      literal
    );
  });

  test('an undeclared reducer, and a reducer that returns its argument, keep the source type', () => {
    const ce = new ComputeEngine();
    const strings = ['List', { str: 'a' }, { str: 'b' }];
    expect(ce.box(['Scan', strings, 'h'] as any).type.toString()).toBe(
      'list<string^2>'
    );
    expect(
      ce
        .box(['Scan', strings, ['Function', 'b', 'a', 'b']] as any)
        .type.toString()
    ).toBe('list<string^2>');
  });
});

describe('CE-3461: a scan whose reducer is a function with no known result', () => {
  const run = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value.toString();

  test('an element can be used as the literal returns it (the first witness)', () => {
    expect(
      run(`function g(f, xs: list<string>) {
  let v = scan(xs, (a, b) => f(a, b), 0)
  v[2] + 1
}
g((a, b) => a + 1, ["a", "b"])`)
    ).toBe('3');
  });

  test('a named reducer over a string gives a list (the second witness)', () => {
    expect(run(`function last(a, b) { b }\nscan("abc", last)`)).toBe(
      '["a","b","c"]'
    );
    expect(run('scan("abc", (a, b) => b)')).toBe('["a","b","c"]');
  });

  const typeOfScan = (
    definition: string,
    source: unknown,
    reducer: unknown,
    ...initial: unknown[]
  ) => {
    const ce = new ComputeEngine();
    if (definition) executeEpsil(ce, definition);
    ce.declare('xs', 'list<string>');
    ce.declare('ns', 'vector<integer^3>');
    return ce.box(['Scan', source, reducer, ...initial] as any).type.toString();
  };

  // The exact type is the contract of these tests: a claim that the elements
  // are those of the source is correct only for a reducer that returns its
  // parameters.
  test.each([
    ['a computed value', 'function r(a, b) { b if a == b else [a] }'],
    ['a local', 'function r(a, b) { let c = b\n c }'],
    ['an assigned parameter', 'function r(a, b) { b = [b]\n b }'],
  ])('a named reducer that returns %s gives unknown elements', (_, def) => {
    expect(typeOfScan(def, 'xs', 'r')).toBe('list<unknown>');
  });

  test('a reducer declared to return any gives elements of type any', () => {
    expect(
      typeOfScan('function r(a, b) -> any { b }', ['List', 1, 2], 'r')
    ).toBe('list<any^2>');
  });

  test('a running maximum keeps the type of the source, and compiles', () => {
    const max = 'function r(a, b) { a if a > b else b }';
    expect(typeOfScan(max, 'xs', 'r')).toBe('list<string>');
    expect(typeOfScan(max, 'ns', 'r')).toBe('vector<integer^3>');
    const literal = ['Function', ['If', ['Greater', 'a', 'b'], 'a', 'b']];
    for (const reducer of ['r', [...literal, 'a', 'b']]) {
      const ce = new ComputeEngine();
      executeEpsil(ce, max);
      ce.declare('ns', 'vector<integer^3>');
      const compiled = compile(ce.box(['Scan', 'ns', reducer] as any), {
        fallback: false,
      });
      expect(compiled.run!({ ns: [1, 3, 2] })).toEqual([1, 3, 3]);
    }
  });

  test('a scan of a range is not typed as a range', () => {
    const min = 'function r(a, b) { a if a < b else b }';
    expect(run(`${min}\nscan(1..3, r)`)).toBe('[1,1,1]');
    const range = ['Range', 1, 3];
    expect(typeOfScan(min, range, 'r')).toBe('indexed_collection<integer>');
    expect(typeOfScan(min, range, 'r', 0)).toBe('indexed_collection<integer>');
    expect(typeOfScan('', range, 'undeclared')).toBe('list');
  });

  test('a reducer that returns its accumulator gives the initial value too', () => {
    const max = 'function r(a, b) { a if a > b else b }';
    expect(typeOfScan(max, 'xs', 'r', 0)).toBe('list<integer | string>');
    expect(typeOfScan(max, 'ns', 'r', 0)).toBe('vector<integer^3>');
    expect(typeOfScan('function r(a, b) { b }', 'xs', 'r', 0)).toBe(
      'list<string>'
    );
  });
});

describe('Map over a union source, and the zip form of Add', () => {
  test('a union of vectors is mapped arm by arm', () => {
    // Before, `Map(Sqrt, x)` was typed
    // `collection<complex | indexed_collection<any> | infinity>`.
    ce.declare('x', 'vector<integer^1> | vector<integer^2>');
    const m = ce.box(['Map', 'Sqrt', 'x']);
    // The `Sqrt` type handler gives `complex` for an integer argument (it
    // was the declared result `complex | infinity`).
    expect(m.type.toString()).toBe('vector<complex^1> | vector<complex^2>');
    ce.assign('x', ce.box(['List', 4, 9]));
    const v = m.evaluate({ materialization: true });
    expect(v.toString()).toBe('[2,3]');
    expect(v.type.matches(m.type)).toBe(true);
  });

  test('a union source with a callback of unknown result holds each value', () => {
    // The join of the arm results does not drop an arm whose elements are
    // `unknown`: the value of each arm is in the type of the `Map`.
    // A tuple is not a collection (`docs/plans/2026-11-29-tuple-as-value.md`),
    // so the second arm is a set.
    ce.declare('u', 'list<integer> | set<string>');
    const m = ce.box(['Map', ['Function', ['h', 'x'], 'x'], 'u']);
    expect(m.type.toString()).toBe('list<unknown> | set<unknown>');
    for (const value of [
      ['List', 1, 2],
      ['Set', { str: 'a' }],
    ]) {
      ce.assign('u', ce.box(value as any));
      const v = m.evaluate({ materialization: true });
      expect(v.type.matches(m.type)).toBe(true);
    }
  });

  test('the zip Map(Add, xs, ys) is typed by the type handler of Add', () => {
    // `Add` is declared `(value+) -> value`, which says nothing about the
    // result. Before, the zip was typed `list<value>`.
    ce.declare('xs', 'list<integer>');
    ce.declare('ys', 'list<integer>');
    expect(ce.box(['Map', 'Add', 'xs', 'ys']).type.toString()).toBe(
      'list<integer>'
    );
    const lit = ce.box(['Map', 'Add', ['List', 1, 2], ['List', 3, 4]]);
    expect(lit.type.toString()).toBe('vector<integer^2>');
    const v = lit.evaluate({ materialization: true });
    expect(v.toString()).toBe('[4,6]');
    expect(v.type.matches(lit.type)).toBe(true);
  });
});
