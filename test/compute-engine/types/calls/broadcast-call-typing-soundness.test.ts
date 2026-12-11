import { ComputeEngine } from '../../../../src/compute-engine';
import { isSubtype } from '../../../../src/common/type/subtype';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

// The static type of an application must hold its value. Each block below
// types an application whose value is a point, a list or a nested list, and
// checks that the type holds the evaluated value.

describe('a Map over an opaque tuple with an inferred callback', () => {
  // `g := x ↦ x + 10` has the inferred signature `(unknown) -> number`. The
  // parameter is not typed, and `g([1, 2])` is `[11, 12]`: an element that
  // may be a list binds whole, and the call is typed `any` (or `unknown`).
  // A tuple is not a collection: `Map` refuses it, and `ListFrom` is the
  // conversion (`docs/plans/2026-11-29-tuple-as-value.md`, item 7).
  for (const declared of [false, true])
    test(`g ${declared ? 'declared function' : 'undeclared'}`, () => {
      if (declared) ce.declare('g', 'function');
      ce.assign('g', ce.parse('x \\mapsto x + 10'));
      ce.declare('t', 'tuple');
      ce.assign('t', ce.box(['Tuple', ['List', 1, 2], 3]));
      expect(ce.box(['Map', 'g', 't']).isValid).toBe(false);
      const map = ce.box(['Map', 'g', ['ListFrom', 't']]);
      const value = map.evaluate();
      expect(value.toString()).toBe('[[11,12],13]');
      expect(map.type.toString()).toBe(
        declared ? 'list<unknown>' : 'list<any>'
      );
      expect(isSubtype(value.type.type, map.type.type)).toBe(true);
    });
});

test('a Map over a list<any> with an inferred callback', () => {
  // An element of `L` can be a list of any depth, and `g` binds it whole.
  ce.assign('g', ce.parse('x \\mapsto x + 10'));
  ce.declare('L', 'list<any>');
  const map = ce.box(['Map', 'g', 'L']);
  expect(map.type.toString()).toBe('list<any>');
  ce.assign('L', ce.box(['List', ['List', 1, 2], 3]));
  expect(map.evaluate().toString()).toBe('[[11,12],13]');
});

describe('a function literal over a list<any>', () => {
  // The parameter `x` is not typed, so it binds `A` whole: the MathJSON
  // `Tuple` is a pair of the list.
  test.each([
    [['Function', ['Tuple', 'x', 'x'], 'x'], 'tuple<list<any>, list<any>>'],
  ])('%j', (literal, expected) => {
    ce.declare('A', 'list<any>');
    ce.assign('A', ce.box(['List', ['List', 1, 2], 3]));
    const call = ce.box([literal, 'A'] as never);
    expect(call.type.toString()).toBe(expected);
    const value = call.evaluate();
    expect(value.toString()).toBe('([[1,2],3], [[1,2],3])');
    expect(isSubtype(value.type.type, call.type.type)).toBe(true);
  });

  test('an assigned literal with no signature', () => {
    // The LaTeX point `(x, x)` reads the untyped parameter, so it is a
    // `PointList`, which pairs the elements of `A`: an element of the
    // result is a pair of lists or a pair of numbers.
    ce.declare('A', 'list<any>');
    ce.assign('A', ce.box(['List', ['List', 1, 2], 3]));
    ce.assign('h', ce.parse('(x) \\mapsto (x, x)'));
    const call = ce.box(['h', 'A']);
    expect(call.type.toString()).toBe('list<tuple<any, any>>');
    const value = call.evaluate();
    expect(value.toString()).toBe('[([1,2], [1,2]),(3, 3)]');
    expect(value.type.matches(call.type)).toBe(true);
  });
});

describe('a point beside an operand whose number type is not stated', () => {
  // The other operand can hold a point with components of any number type,
  // so the components of the result are `number`. A number there has no
  // sum with a point, and adds no arm (CE-1319). Before, the integer
  // components of the point were kept (ROADMAP CE-373).
  test('a sum with an operand typed unknown', () => {
    ce.declare('q', 'unknown');
    const sum = ce.box(['Add', ['Tuple', 1, 2], 'q']);
    expect(sum.type.toString()).toBe('tuple<number, number>');
    ce.assign('q', ce.box(['Tuple', 0.5, 0.5]));
    const value = sum.evaluate();
    expect(value.toString()).toBe('(1.5, 2.5)');
    expect(isSubtype(value.type.type, sum.type.type)).toBe(true);
  });

  test('a sum of broadcastable operands', () => {
    ce.declare('p', 'broadcastable<tuple<integer, integer>>');
    ce.declare('u', 'broadcastable<unknown>');
    expect(ce.box(['Add', 'p', 'u']).type.toString()).toBe(
      'broadcastable<tuple<number, number>>'
    );
  });

  test('a product with an operand typed unknown', () => {
    ce.declare('q', 'unknown');
    const product = ce.box(['Multiply', ['Tuple', 1, 2], 'q']);
    expect(product.type.toString()).toBe('tuple<number, number>');
    ce.assign('q', 0.5);
    const value = product.evaluate();
    expect(value.toString()).toBe('(0.5, 1)');
    expect(isSubtype(value.type.type, product.type.type)).toBe(true);
  });
});

describe('a structural expression boxed from MathJSON', () => {
  // The structural route binds each symbol to its definition, so the type
  // handler reads the declared types, as on the `ce.function()` route.
  // Before, the symbols were unbound and typed `unknown` (ROADMAP CE-29).
  test.each([
    [['Add', 't', 't'], 'tuple<integer, integer>'],
    [['Multiply', 't', 2], 'tuple<integer, integer>'],
    // No function maps over a tuple: the call is refused.
    [['Sqrt', 't'], 'error'],
    [['Add', 'L', 'L'], 'list<integer>'],
    [['Multiply', 'L', 2], 'list<integer>'],
  ])('%j', (expr, expected) => {
    ce.declare('t', 'tuple<integer, integer>');
    ce.declare('L', 'list<integer>');
    const boxed = ce.box(expr as never, { form: 'structural' });
    expect(boxed.isStructural).toBe(true);
    expect(boxed.type.toString()).toBe(expected);
    const built = ce.function(
      expr[0] as string,
      (expr.slice(1) as never[]).map((x) => ce.box(x)),
      { form: 'structural' }
    );
    expect(boxed.type.toString()).toBe(built.type.toString());
  });

  test('an undeclared symbol is not declared', () => {
    ce.box(['Add', 'zz', 1], { form: 'structural' });
    expect(ce.lookupDefinition('zz')).toBeUndefined();
  });

  // The structural form keeps the written name of a symbol whose canonical
  // form is another expression (`i` is the complex literal `0 + 1i`, `e` the
  // symbol `ExponentialE`). A host reads `M(i) = i^2` as a definition with the
  // parameter `i`. Tycho row 448.
  test.each([
    [
      ['Equal', ['M', 'i'], ['Power', 'i', 2]],
      '["Equal",["M","i"],["Power","i",2]]',
    ],
    [['Add', ['Power', 'e', 'x'], 'e'], '["Add",["Power","e","x"],"e"]'],
    [['Add', 'ImaginaryUnit', 'Half'], '["Add","ImaginaryUnit","Half"]'],
    [{ sym: 'i' }, '"i"'],
  ])('keeps the written constant name in %j', (expr, expected) => {
    const boxed = ce.box(expr as never, { form: 'structural' });
    expect(JSON.stringify(boxed.json)).toBe(expected);
  });

  test('a name that is not in NFC binds to the definition of its NFC form', () => {
    // `\u212B` (ANGSTROM SIGN) normalizes to `\u00C5`: it is not a name that
    // resolved to another expression.
    ce.declare('\u00C5', 'integer');
    const boxed = ce.box({ sym: '\u212B' }, { form: 'structural' });
    expect(boxed.type.toString()).toBe('integer');
  });

  // A declared symbol of a structural expression is bound, and a bound
  // symbol reports `isCanonical`. Its replacement by `subs()` is still boxed
  // in the structural form, so a constant name in it is kept. Tycho row 449.
  test.each(['real', 'unknown', undefined])(
    'subs() keeps a constant name in the replacement of x: %s',
    (type) => {
      if (type !== undefined) ce.declare('x', type);
      const body = ce.box(['Add', 'x', 1], { form: 'structural' });
      const arg = ce.box(['Add', 'X', 'i'], { form: 'structural' });
      const result = body.subs({ x: arg });
      expect(JSON.stringify(result.json)).toBe('["Add",["Add","X","i"],1]');
      expect(result.isStructural).toBe(true);
    }
  );

  // The same for a structural expression that is the lone symbol: the body of
  // `f(x) = x`. With `X = [1, 2, 3]`, `Σ_{i=1}^{3} f(X + i)` inlined this way
  // gave `[3+3i, 6+3i, 9+3i]`. Tycho row 451.
  test.each(['real', 'unknown', undefined])(
    'subs() on the lone structural x keeps a constant name: %s',
    (type) => {
      if (type !== undefined) ce.declare('x', type);
      const body = ce.box('x', { form: 'structural' });
      const arg = ce.box(['Add', 'X', 'i'], { form: 'structural' });
      expect(JSON.stringify(body.subs({ x: arg }).json)).toBe(
        '["Add","X","i"]'
      );
      // A requested form is still honored.
      expect(body.subs({ x: arg }, { canonical: true }).isCanonical).toBe(true);
    }
  );

  test('every route to a structural x keeps it, the canonical form drops it', () => {
    ce.declare('x', 'real');
    const arg = ce.box(['Add', 'X', 'i'], { form: 'structural' });
    const kept = '["Add","X","i"]';
    // A parse with diagnostics copies the result (`_unshared()`).
    const parsed = ce.parse('x', { form: 'structural', diagnostics: true });
    expect(JSON.stringify(parsed.subs({ x: arg }).json)).toBe(kept);
    // A symbol boxed before, then asked for in the structural form.
    const preboxed = ce.box(ce.symbol('x'), { form: 'structural' });
    expect(JSON.stringify(preboxed.subs({ x: arg }).json)).toBe(kept);
    // The canonical form of a structural symbol substitutes canonically.
    const canonical = ce.box('x', { form: 'structural' }).canonical;
    expect(canonical.subs({ x: ['Add', 1, 2] }).toString()).toBe('3');
    // The canonical symbol itself is not changed by the structural route.
    const plain = ce.symbol('x');
    expect(plain.subs({ x: ['Add', 1, 2] }).toString()).toBe('3');
  });

  test('the sum of an inlined identity over an index named i', () => {
    ce.declare('x', 'real');
    const inlined = ce
      .box('x', { form: 'structural' })
      .subs({ x: ce.box(['Add', 'X', 'i'], { form: 'structural' }) });
    ce.assign('X', ce.box(['List', 1, 2, 3]));
    const sum = ce.box(['Sum', inlined.json, ['Tuple', 'i', 1, 3]]);
    expect(sum.evaluate().toString()).toBe('[9,12,15]');
  });

  test('a library symbol boxed structurally is the shared instance', () => {
    // Code compares these by identity (`=== ce.Nothing`).
    for (const name of [
      'Pi',
      'True',
      'False',
      'Nothing',
      'Missing',
      'None',
      'ExponentialE',
    ])
      expect(ce.box(name, { form: 'structural' })).toBe(ce.symbol(name));
  });

  test('a kept constant name is still the constant once canonical', () => {
    const boxed = ce.box(['Power', 'i', 2], { form: 'structural' });
    expect(boxed.canonical.toString()).toBe('-1');
    expect(boxed.evaluate().toString()).toBe('-1');
  });
});

describe('an element-wise head over a union of a point and a vector', () => {
  // The value is a point or a vector. The application of a vector has the
  // shape of the vector, and the application of a point is an
  // `incompatible-type` error (no function maps over a tuple).
  test.each([
    [['Sin', 'tv']],
    [['Sqrt', 'tv']],
    [['Power', 'tv', 2]],
  ])('%j', (expr) => {
    for (const v of [
      ['Tuple', 1, 2],
      ['List', 1, 2],
    ]) {
      const ce = new ComputeEngine();
      ce.declare('tv', 'tuple<number, number> | vector<number^2>');
      const e = ce.box(expr as never);
      const type = e.type.type;
      ce.assign('tv', ce.box(v as never));
      const value = ce.box(expr as never).evaluate();
      if (v[0] === 'Tuple') {
        // No function maps over a tuple: its value is an error.
        expect(value.operator).toBe('Error');
        expect(value.toString()).toMatch(/incompatible-type/);
      } else expect(isSubtype(value.type.type, type)).toBe(true);
    }
  });

  test('the type of Sin', () => {
    // No function maps over a point: the point arm evaluates to an
    // `incompatible-type` error, and the type keeps a scalar arm for it.
    ce.declare('tv', 'tuple<number, number> | vector<number^2>');
    expect(ce.box(['Sin', 'tv']).type.toString()).toBe('number | vector<2>');
  });

  test('Abs is the norm of a point and maps over a vector', () => {
    // `|(1, 2)|` is `√5`, and `|[1, 2]|` is `[1, 2]`.
    ce.declare('tv', 'tuple<number, number> | vector<number^2>');
    expect(ce.box(['Abs', 'tv']).type.toString()).toBe(
      'list<real<0..> | signed_infinity^2> | real<0..> | signed_infinity'
    );
  });
});
