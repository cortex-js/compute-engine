import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';

//
// ELEMENT-WISE ARITHMETIC OVER LISTS OF MACHINE NUMBERS, COMPUTED ON DOUBLES
//
// Above a hundred elements a broadcast answers a lazy `Map`, whose elements
// are computed by the interpreter one function application at a time. When
// the operands are lists of machine numbers and the engine is at machine
// precision, `Add`, `Multiply` and `Negate` are computed at once on doubles
// (`machineBroadcast`, `boxed-expression/machine-broadcast.ts`) and answered
// as a list that holds its numbers unboxed. `Sum`, `Max` and `Min` fold the
// doubles of such a list.
//
// The contract these tests hold: the VALUES are the ones the interpreter
// computes element by element. Each value is compared with the same
// operation applied to the scalar elements, which never takes the new route.
// Every case where the doubles could differ from the interpreter must
// DECLINE, that is, take the route it took before.
//

const N = 300;
let seed = 987654321;
function random(): number {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
const FLOATS = Array.from({ length: N }, () => (random() - 0.5) * 200);
const FLOATS2 = Array.from({ length: N }, () => (random() - 0.5) * 0.002);
const INTEGERS = Array.from({ length: N }, () =>
  Math.floor((random() - 0.5) * 2000)
);

function machineEngine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.precision = 'machine';
  ce.declare('L', { value: ce.box(['List', ...FLOATS]) });
  ce.declare('M', { value: ce.box(['List', ...FLOATS2]) });
  ce.declare('K', { value: ce.box(['List', ...INTEGERS]) });
  return ce;
}

/** Does this list hold its numbers unboxed, which is how the new route
 * answers? */
function isUnboxedList(x: Expression): boolean {
  return (
    x.operator === 'List' &&
    (x as unknown as { _numericStore?: unknown })._numericStore !== undefined
  );
}

/** The elements of a finite collection, as MathJSON. */
function elements(x: Expression): unknown[] {
  return [...x.each()].map((el) => el.json);
}

describe('element-wise arithmetic on doubles: values', () => {
  const ce = machineEngine();
  const scalar = (json: unknown[]) => ce.box(json as never).evaluate().json;

  test.each([
    ['2·L', ['Multiply', 2, 'L'], (x: number) => ['Multiply', 2, x]],
    ['L·2.5', ['Multiply', 'L', 2.5], (x: number) => ['Multiply', x, 2.5]],
    ['L + 1', ['Add', 'L', 1], (x: number) => ['Add', x, 1]],
    ['L + 0.1', ['Add', 'L', 0.1], (x: number) => ['Add', x, 0.1]],
    ['-L', ['Negate', 'L'], (x: number) => ['Negate', x]],
    [
      '2 - 2·L',
      ['Subtract', 2, ['Multiply', 2, 'L']],
      (x: number) => ['Subtract', 2, ['Multiply', 2, x]],
    ],
  ])('%s is the scalar operation on every element', (_l, json, perElement) => {
    for (const route of ['evaluate', 'N'] as const) {
      const expr = ce.box(json as never);
      const result = route === 'N' ? expr.N() : expr.evaluate();
      expect(isUnboxedList(result)).toBe(true);
      expect(elements(result)).toEqual(
        FLOATS.map((x) => scalar(perElement(x)))
      );
    }
  });

  test('two lists: L + M and L·M', () => {
    const sum = ce.box(['Add', 'L', 'M']).evaluate();
    const product = ce.box(['Multiply', 'L', 'M']).evaluate();
    expect(isUnboxedList(sum)).toBe(true);
    expect(isUnboxedList(product)).toBe(true);
    expect(elements(sum)).toEqual(
      FLOATS.map((x, i) => scalar(['Add', x, FLOATS2[i]]))
    );
    expect(elements(product)).toEqual(
      FLOATS.map((x, i) => scalar(['Multiply', x, FLOATS2[i]]))
    );
  });

  test('the parse route and the box route agree', () => {
    const parsed = ce.parse('2-2L').evaluate();
    const boxed = ce.box(['Subtract', 2, ['Multiply', 2, 'L']]).evaluate();
    expect(isUnboxedList(parsed)).toBe(true);
    expect(elements(parsed)).toEqual(elements(boxed));
  });

  test('integers stay exact', () => {
    const result = ce.box(['Add', ['Multiply', 3, 'K'], 1]).evaluate();
    expect(isUnboxedList(result)).toBe(true);
    expect(elements(result)).toEqual(INTEGERS.map((k) => 3 * k + 1));
    expect([...result.each()].every((el) => el.isInteger === true)).toBe(true);
  });

  test('the answer is a value: a later assignment does not change it', () => {
    const local = machineEngine();
    const result = local.box(['Multiply', 2, 'L']).evaluate();
    const before = elements(result);
    local.assign('L', local.box(['List', ...FLOATS2]));
    expect(elements(result)).toEqual(before);
  });
});

describe('element-wise arithmetic on doubles: declined cases', () => {
  // Each case takes the route it took before. The value is pinned against the
  // scalar operation, and the answer is NOT a list of unboxed doubles.
  const ce = machineEngine();
  const scalar = (json: unknown[]) => ce.box(json as never).evaluate().json;

  test('an exact rational scalar keeps exact products of the integers', () => {
    const result = ce.box(['Multiply', ['Rational', 1, 3], 'K']).evaluate();
    expect(isUnboxedList(result)).toBe(false);
    expect(elements(result)).toEqual(
      INTEGERS.map((k) => scalar(['Multiply', ['Rational', 1, 3], k]))
    );
  });

  test('a list with an exact rational element', () => {
    ce.declare('Q', {
      value: ce.box(['List', ...INTEGERS.map((k) => ['Rational', k, 7])]),
    });
    const result = ce.box(['Multiply', 2, 'Q']).evaluate();
    expect(isUnboxedList(result)).toBe(false);
    expect(elements(result)).toEqual(
      INTEGERS.map((k) => scalar(['Multiply', 2, ['Rational', k, 7]]))
    );
  });

  test('a list with a symbolic element', () => {
    ce.declare('W', {
      value: ce.box(['List', ...FLOATS.map((x, i) => (i === 17 ? 'x' : x))]),
    });
    const result = ce.box(['Add', 'W', 1]).evaluate();
    expect(isUnboxedList(result)).toBe(false);
    expect(elements(result)[17]).toEqual(['Add', 'x', 1]);
  });

  test('a NaN or an infinite element', () => {
    ce.declare('Wnan', {
      value: ce.box(['List', ...FLOATS.map((x, i) => (i === 17 ? 'NaN' : x))]),
    });
    ce.declare('Winf', {
      value: ce.box([
        'List',
        ...FLOATS.map((x, i) => (i === 17 ? 'PositiveInfinity' : x)),
      ]),
    });
    const nan = ce.box(['Multiply', 0, 'Wnan']).evaluate();
    const inf = ce.box(['Multiply', 0, 'Winf']).evaluate();
    expect(isUnboxedList(nan)).toBe(false);
    expect(isUnboxedList(inf)).toBe(false);
    expect(elements(nan)[17]).toEqual(scalar(['Multiply', 0, 'NaN']));
    expect(elements(inf)[17]).toEqual(
      scalar(['Multiply', 0, 'PositiveInfinity'])
    );
  });

  test('a product that overflows a double', () => {
    const result = ce.box(['Multiply', 1e308, 'L']).evaluate();
    expect(isUnboxedList(result)).toBe(false);
    expect(elements(result)).toEqual(
      FLOATS.map((x) => scalar(['Multiply', 1e308, x]))
    );
  });

  // A double as large as `9e307` has an integer value, and `ce.number()` of
  // it is an exact integer of 308 digits. The interpreter holds the float.
  test('a huge float product stays a float on the tensor route', () => {
    const result = ce
      .box(['Multiply', 1e308, ['List', ...FLOATS.map((x) => x / 200)]])
      .evaluate();
    const reference = ce.box(['Multiply', 1e308, FLOATS[0] / 200]).evaluate();
    const first = [...result.each()][0];
    expect(first.json).toEqual(reference.json);
    expect(first.type.toString()).toBe(reference.type.toString());
    expect(first.type.toString().startsWith('integer')).toBe(false);
  });

  test('an integer result past the safe range', () => {
    const result = ce.box(['Multiply', 9007199254740993, 'K']).evaluate();
    expect(isUnboxedList(result)).toBe(false);
    expect(elements(result)).toEqual(
      INTEGERS.map((k) => scalar(['Multiply', 9007199254740993, k]))
    );
  });

  // Three or more operands are folded left to right on doubles. The
  // interpreter adds the exact operands apart from the floats, so the last
  // digit of a cell can differ from the element-by-element value; that
  // change is accepted for the performance. An all-integer cell is exact on
  // both routes.
  test('three or more operands: the integers first, then the floats', () => {
    const sum = ce.box(['Add', 'L', 'M', 0.1]).evaluate();
    expect(isUnboxedList(sum)).toBe(true);
    expect(elements(sum)).toEqual(FLOATS.map((x, i) => x + FLOATS2[i] + 0.1));
    const product = ce.box(['Multiply', 2, 'L', 'M', 'L']).N();
    expect(isUnboxedList(product)).toBe(true);
    expect(elements(product)).toEqual(
      FLOATS.map((x, i) => 2 * x * FLOATS2[i] * x)
    );
    // The integers are combined first, exactly: a cancellation among them
    // does not lose the float. `1e15 + 1e-5 − 1e15` is `1e-5`, as the scalar
    // route answers, and not `0`.
    ce.declare('Big', { value: ce.box(['List', ...FLOATS.map(() => 1e15)]) });
    ce.declare('Tiny', { value: ce.box(['List', ...FLOATS.map(() => 1e-5)]) });
    ce.declare('NegBig', {
      value: ce.box(['List', ...FLOATS.map(() => -1e15)]),
    });
    const cancelled = ce.box(['Add', 'Big', 'Tiny', 'NegBig']).evaluate();
    expect(isUnboxedList(cancelled)).toBe(true);
    expect(elements(cancelled)).toEqual(FLOATS.map(() => 1e-5));
    expect(ce.box(['Add', 1e15, 1e-5, -1e15]).evaluate().re).toBe(1e-5);
    const integers = ce.box(['Add', 'K', 'K', 5]).evaluate();
    expect(isUnboxedList(integers)).toBe(true);
    expect(elements(integers)).toEqual(INTEGERS.map((k) => 2 * k + 5));
    expect([...integers.each()].every((el) => el.isInteger === true)).toBe(
      true
    );
  });

  // Above machine precision a broadcast of integers over a symbol keeps the
  // lazy `Map` whose source is the symbol: the exact compiled tier reads that
  // form (`map-exact-compile.test.ts`).
  test('integers above machine precision keep the lazy form', () => {
    const big = new ComputeEngine();
    big.declare('K', { value: big.box(['List', ...INTEGERS]) });
    const result = big.box(['Add', 'K', 1]).evaluate();
    expect(result.operator).toBe('Map');
    expect(elements(result)).toEqual(INTEGERS.map((k) => k + 1));
  });

  test('floats above machine precision', () => {
    const big = new ComputeEngine();
    big.declare('L', { value: big.box(['List', ...FLOATS]) });
    const result = big.box(['Multiply', 0.1, 'L']).evaluate();
    expect(isUnboxedList(result)).toBe(false);
    expect(elements(result)).toEqual(
      FLOATS.map((x) => big.box(['Multiply', 0.1, x]).evaluate().json)
    );
  });

  test('a float made above machine precision keeps its decimal digits', () => {
    // `0.1` made at 30 digits is a decimal value. At machine precision the
    // interpreter still multiplies its digits: `0.1 · 3` is `0.3`, where the
    // doubles give `0.30000000000000004`.
    const local = new ComputeEngine();
    local.precision = 30;
    const tenth = local.number(0.1);
    local.declare('K', { value: local.box(['List', ...INTEGERS]) });
    local.precision = 'machine';
    const result = local.function('Multiply', [tenth, local.symbol('K')]);
    const value = result.evaluate();
    expect(isUnboxedList(value)).toBe(false);
    expect(elements(value)).toEqual(
      INTEGERS.map(
        (k) =>
          local.function('Multiply', [tenth, local.number(k)]).evaluate().json
      )
    );
  });

  test('at or below the eager threshold nothing changes', () => {
    ce.declare('S', { value: ce.box(['List', ...FLOATS.slice(0, 40)]) });
    const result = ce.box(['Add', 'S', 1]).evaluate();
    expect(result.operator).toBe('List');
    expect(elements(result)).toEqual(
      FLOATS.slice(0, 40).map((x) => scalar(['Add', x, 1]))
    );
  });
});

describe('functions of one machine number on doubles', () => {
  // Each kernel is the primitive the scalar route computes; the test is the
  // scalar route itself, element by element, under both routes.
  const ce = machineEngine();
  const POSITIVE = FLOATS.map((x) => Math.abs(x) + 0.001);
  const SMALL = FLOATS.map((x) => x / 25);
  const UNIT = FLOATS.map((x) => x / 200);
  ce.declare('P', { value: ce.box(['List', ...POSITIVE]) });
  ce.declare('S', { value: ce.box(['List', ...SMALL]) });
  ce.declare('U', { value: ce.box(['List', ...UNIT]) });

  const sameAsScalar = (
    json: unknown[],
    source: number[],
    route: 'evaluate' | 'N',
    scalarOf: (x: number) => unknown[]
  ) => {
    const expr = ce.box(json as never);
    const result = route === 'N' ? expr.N() : expr.evaluate();
    expect(isUnboxedList(result)).toBe(true);
    const expected = source.map((x) => {
      const e = ce.box(scalarOf(x) as never);
      return (route === 'N' ? e.N() : e.evaluate()).json;
    });
    expect(elements(result)).toEqual(expected);
  };

  test.each([
    ['Sin', 'L', FLOATS],
    ['Cos', 'L', FLOATS],
    ['Tan', 'L', FLOATS],
    ['Cot', 'L', FLOATS],
    ['Sec', 'L', FLOATS],
    ['Csc', 'L', FLOATS],
    ['Sinh', 'S', SMALL],
    ['Cosh', 'S', SMALL],
    ['Tanh', 'L', FLOATS],
    ['Ln', 'P', POSITIVE],
    ['Sqrt', 'P', POSITIVE],
    ['Abs', 'L', FLOATS],
    ['Floor', 'L', FLOATS],
    ['Ceil', 'L', FLOATS],
    ['Round', 'L', FLOATS],
  ] as const)('%s under both routes', (head, symbol, source) => {
    for (const route of ['evaluate', 'N'] as const)
      sameAsScalar([head, symbol], source, route, (x) => [head, x]);
  });

  // `Math.log10` and `Math.log2` are the primitives of the `N()` route, of
  // the compiled code, and of `evaluate()` of a machine float. The list
  // answers the primitive on both routes, so a long list and a scalar agree
  // to the last digit.
  test('Log and Lb compute the base-10 and base-2 primitives', () => {
    for (const route of ['evaluate', 'N'] as const) {
      // `Lb(x)` is canonically `Log(x, 2)`.
      const log = ce.box(['Log', 'P']);
      const lb = ce.box(['Lb', 'P']);
      const logResult = route === 'N' ? log.N() : log.evaluate();
      const lbResult = route === 'N' ? lb.N() : lb.evaluate();
      expect(isUnboxedList(logResult)).toBe(true);
      expect(isUnboxedList(lbResult)).toBe(true);
      expect(elements(logResult)).toEqual(POSITIVE.map(Math.log10));
      expect(elements(lbResult)).toEqual(POSITIVE.map(Math.log2));
    }
    sameAsScalar(['Log', 'P'], POSITIVE, 'N', (x) => ['Log', x]);
    sameAsScalar(['Log', 'P', 10], POSITIVE, 'N', (x) => ['Log', x, 10]);
    sameAsScalar(['Log', 'P'], POSITIVE, 'evaluate', (x) => ['Log', x]);
    sameAsScalar(['Log', 'P', 10], POSITIVE, 'evaluate', (x) => ['Log', x, 10]);
    sameAsScalar(['Lb', 'P'], POSITIVE, 'evaluate', (x) => ['Lb', x]);
    // Another base is a quotient of two logarithms; a negative argument has a
    // complex logarithm.
    expect(isUnboxedList(ce.box(['Log', 'P', 3]).evaluate())).toBe(false);
    expect(isUnboxedList(ce.box(['Log', 'L']).evaluate())).toBe(false);
  });

  test.each([
    ['Arctan', 'L', FLOATS],
    ['Arcsin', 'U', UNIT],
    ['Arccos', 'U', UNIT],
    ['Exp', 'S', SMALL],
  ] as const)('%s under N() and under evaluate()', (head, symbol, source) => {
    sameAsScalar([head, symbol], source, 'N', (x) => [head, x]);
    // Under evaluate() too. The one argument that evaluate() answers exactly
    // (`Exp(0.5)` is `√e`) is declined (`avoid`), and these lists do not hold
    // it. A float argument of an inverse trigonometric function is never
    // special (`Arcsin(0.5)` is a float, not `π/6`).
    sameAsScalar([head, symbol], source, 'evaluate', (x) => [head, x]);
  });

  test.each([2, 3, 7, -2, -5, 1.5])('a power with the exponent %s', (k) => {
    const source = k === 1.5 ? POSITIVE : FLOATS;
    const symbol = k === 1.5 ? 'P' : 'L';
    for (const route of ['evaluate', 'N'] as const)
      sameAsScalar(['Power', symbol, k], source, route, (x) => ['Power', x, k]);
  });

  // `Round` rounds a tie AWAY FROM ZERO at every precision: `Round(-0.5)` is
  // `-1` (user decision, 2026-09-21). The kernel must answer what the scalar
  // route answers at this precision.
  test('Round at the ties', () => {
    const ties = [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5];
    ce.declare('Ties', { value: ce.box(['List', ...FLOATS, ...ties]) });
    for (const route of ['evaluate', 'N'] as const)
      sameAsScalar(['Round', 'Ties'], [...FLOATS, ...ties], route, (x) => [
        'Round',
        x,
      ]);
  });

  test('integers stay exact under evaluate(), and float under N()', () => {
    expect(ce.box(['Sin', 'K']).evaluate().operator).toBe('Map');
    expect(ce.box(['Sqrt', 'K']).evaluate().operator).toBe('Map');
    sameAsScalar(['Sin', 'K'], INTEGERS, 'N', (x) => ['Sin', x]);
    sameAsScalar(['Abs', 'K'], INTEGERS, 'evaluate', (x) => ['Abs', x]);
    sameAsScalar(['Power', 'K', 2], INTEGERS, 'evaluate', (x) => [
      'Power',
      x,
      2,
    ]);
    expect(
      [...ce.box(['Power', 'K', 2]).evaluate().each()].every(
        (el) => el.isInteger === true
      )
    ).toBe(true);
    // A negative exponent on an integer is an exact rational.
    expect(ce.box(['Power', 'K', -2]).evaluate().operator).toBe('Map');
  });

  // A float is never a special angle: `evaluate()` answers an exact value
  // only for an exact rational multiple of π. `Sin(3.141592653589793)` is the
  // float `Math.sin` gives, and `Sin(1e-300)` is `1e-300`, so a list that
  // holds them computes on doubles under both routes.
  test('a float near a special angle computes on doubles', () => {
    for (const angle of [Math.PI, Math.PI / 3 + 1e-13, 1e-300]) {
      ce.declare('A', { value: ce.box(['List', ...FLOATS, angle]) });
      for (const route of ['evaluate', 'N'] as const)
        sameAsScalar(['Sin', 'A'], [...FLOATS, angle], route, (x) => [
          'Sin',
          x,
        ]);
      const last = [...ce.box(['Sin', 'A']).evaluate().each()].pop()!;
      expect(last.re).toBe(Math.sin(angle));
      ce.forget('A');
    }
  });

  test('declined arguments: out of the domain, at a pole, in degrees', () => {
    // A negative argument of `Sqrt` and `Ln` has a complex value.
    expect(ce.box(['Sqrt', 'L']).evaluate().operator).toBe('Map');
    expect(ce.box(['Ln', 'L']).N().operator).toBe('Map');
    expect(ce.box(['Arcsin', 'L']).N().operator).toBe('Map');
    // An argument within its rounding error of a pole gives the pole `~oo`
    // (`isMachineTrigPole`): the double nearest to `π/2` is one.
    ce.declare('Pole', {
      value: ce.box(['List', ...FLOATS, Math.PI / 2]),
    });
    expect(ce.box(['Tan', 'Pole']).N().operator).toBe('Map');
    // The allowed error is relative to the argument: the double nearest to
    // `1000π` is a pole of `Cot` too.
    ce.declare('FarPole', {
      value: ce.box(['List', ...FLOATS, 1000 * Math.PI]),
    });
    expect(ce.box(['Cot', 'FarPole']).N().operator).toBe('Map');
    // A huge argument is not a pole: `Cot(10²²)` is about `−0.61`.
    ce.declare('Huge', { value: ce.box(['List', ...FLOATS, 1e22]) });
    const huge = ce.box(['Cot', 'Huge']).N();
    expect(huge.operator).toBe('List');
    expect(huge.ops!.at(-1)!.re).toBe(1 / Math.tan(1e22));
    // `π/2 + 10⁻⁹` is far from the pole relative to its rounding error: its
    // value, about `−10⁹`, is the double, and the kernel answers it.
    ce.declare('NearPole', {
      value: ce.box(['List', ...FLOATS, Math.PI / 2 + 1e-9]),
    });
    const near = ce.box(['Tan', 'NearPole']).N();
    expect(near.operator).toBe('List');
    expect(near.ops!.at(-1)!.re).toBe(Math.tan(Math.PI / 2 + 1e-9));
    // A zero base with a negative exponent.
    ce.declare('Zero', { value: ce.box(['List', ...FLOATS, 0]) });
    expect(ce.box(['Power', 'Zero', -2]).evaluate().operator).toBe('Map');
    // Another angular unit converts the argument first.
    const degrees = machineEngine();
    degrees.angularUnit = 'deg';
    expect(degrees.box(['Sin', 'L']).N().operator).toBe('Map');
    expect(isUnboxedList(degrees.box(['Sqrt', 'L']).N())).toBe(false);
    // A head with no kernel.
    expect(ce.box(['Gamma', 'P']).N().operator).toBe('Map');
  });

  test('a reduction over a function of a list', () => {
    let total = 0;
    for (const x of FLOATS) total += Math.sin(x);
    expect(ce.box(['Sum', ['Sin', 'L']]).evaluate().re).toBe(total);
    expect(ce.box(['Sum', ['Sin', 'L']]).N().re).toBe(total);
    let integers = 0;
    for (const k of INTEGERS) integers += Math.sin(k);
    // `Sum` evaluates its body on the route of the sum: under `N()` the
    // integers are numericized and the kernel sums the doubles.
    expect(ce.box(['Sum', ['Sin', 'K']]).N().re).toBe(integers);
    // A kernel that works under `N()` only is reached by `Sum(…).N()`.
    let exps = 0;
    for (const x of FLOATS) exps += Math.exp(x * 0.01);
    expect(ce.box(['Sum', ['Exp', ['Divide', 'L', 100]]]).N().re).toBe(exps);
    // The numeric route is used only when it gives a finite list of machine
    // numbers. `10^308 · K` overflows the doubles to infinities, and the sum
    // of the infinities is NaN. The result is then the float of the exact
    // sum: `.N()` gives a machine float, and a value above the largest double
    // is ±∞. `1/X` with a zero in `X` has the pole `~oo` in the exact route.
    // (`10^308` is written as a string of digits: the JavaScript number
    // `1e308` is past the safe integers, so it boxes as a float and the sum
    // is a float.)
    const hugeSum = ce.box(['Sum', ['Multiply', { num: '1e308' }, 'K']]);
    const huge = hugeSum.N();
    expect(huge.isNaN).toBe(false);
    expect(huge.json).toEqual(hugeSum.evaluate().N().json);
    ce.declare('X0', { value: ce.box(['List', ...FLOATS, 0]) });
    expect(ce.box(['Sum', ['Divide', 1, 'X0']]).N().json).toEqual(
      ce
        .box(['Sum', ['Divide', 1, 'X0']])
        .evaluate()
        .N().json
    );
    // Under `evaluate()` the sines of integers stay exact, and so does the sum.
    expect(
      JSON.stringify(ce.box(['Sum', ['Sin', 'K']]).evaluate().json)
    ).toContain('"Sin"');
    expect(ce.box(['Max', ['Sqrt', 'P']]).evaluate().re).toBe(
      Math.max(...POSITIVE.map(Math.sqrt))
    );
  });
});

describe('reductions of a list of machine numbers fold its doubles', () => {
  const ce = machineEngine();

  test('Sum adds in order', () => {
    let total = 0;
    for (const x of FLOATS) total += x;
    expect(ce.box(['Sum', 'L']).evaluate().re).toBe(total);
    expect(ce.box(['Sum', 'L']).N().re).toBe(total);
    let scaled = 0;
    for (const x of FLOATS) scaled += 2 * x;
    expect(ce.box(['Sum', ['Multiply', 2, 'L']]).evaluate().re).toBe(scaled);
  });

  test('Sum of integers is an exact integer', () => {
    const total = INTEGERS.reduce((a, b) => a + b, 0);
    const result = ce.box(['Sum', 'K']).evaluate();
    expect(result.re).toBe(total);
    expect(result.isInteger).toBe(true);
  });

  test('Sum of integers past the safe range is exact', () => {
    ce.declare('Big', {
      value: ce.box(['List', ...INTEGERS.map(() => 9007199254740991)]),
    });
    expect(ce.box(['Sum', 'Big']).evaluate().json).toEqual({
      num: (9007199254740991n * BigInt(N)).toString(),
    });
  });

  // A partial sum of floats is a float, even when its value is an integer
  // (`0.5 + 0.5` is the float `1`; user decision of 2026-09-27: the spelling
  // rule holds at machine precision too). The element-by-element fold then
  // adds the exact `2^53` to a double, which loses the `1`. `2^53` is written
  // as a string of digits, which boxes as an exact integer; the JavaScript
  // number `2^53` is past the safe integers and boxes as a float, so that sum
  // is a sum of floats and loses the `1` too.
  test('Sum of a float partial sum past the safe range is a float', () => {
    const big = { num: '9007199254740992' };
    const negBig = { num: '-9007199254740992' };
    const sum = ce.box(['Sum', ['List', 0.5, 0.5, big, negBig]]).evaluate();
    expect(sum.json).toEqual({ num: '0.0' });
    expect(sum.isExact).toBe(false);
    expect(
      ce.box(['Sum', ['List', 0.5, 0.5, big, negBig, 0.25]]).evaluate().json
    ).toEqual(0.25);
    expect(
      ce
        .box(['Sum', ['List', 0.5, 0.5, 9007199254740992, -9007199254740992]])
        .evaluate().json
    ).toEqual({ num: '0.0' });
  });

  test('a symbol that does not hold a list of machine numbers', () => {
    const local = machineEngine();
    local.declare('R', { value: local.box(['Range', 1, 300]) });
    expect(local.box(['Sum', 'R']).evaluate().re).toBe(45150);
    const lazy = local.box(['Add', 'R', 1]).evaluate();
    expect(lazy.operator).toBe('Map');
    expect(local.box(['Sum', ['Add', 'R', 1]]).evaluate().re).toBe(45450);
    // A symbol that holds a symbol that holds the list.
    local.declare('L2', { value: local.symbol('L') });
    expect(isUnboxedList(local.box(['Multiply', 2, 'L2']).evaluate())).toBe(
      true
    );
  });

  test('Max and Min are the extrema', () => {
    expect(ce.box(['Max', 'L']).evaluate().re).toBe(Math.max(...FLOATS));
    expect(ce.box(['Min', 'L']).evaluate().re).toBe(Math.min(...FLOATS));
    expect(ce.box(['Min', 1, ['Multiply', 2, 'L']]).evaluate().re).toBe(
      Math.min(1, ...FLOATS.map((x) => 2 * x))
    );
  });

  // The comparison of two numbers is tolerance-aware: a value replaces the
  // extremum so far only when it differs from it by more than the tolerance
  // of the engine, except against `0`, whose comparison reads the sign. The
  // scalar operands below take the element-by-element fold; the list takes
  // the scan of doubles. The two must agree.
  test.each([
    ['close values keep the first', [5, 5 + 1e-12, 5 + 2e-12]],
    ['against zero the sign decides', [0, 1e-12, -1e-12]],
    ['a value past the tolerance wins', [5, 5 + 1e-12, 5 + 1e-6]],
    ['infinities', [1, Infinity, -Infinity, 2]],
  ])('%s', (_label, values) => {
    const json = values.map((v) =>
      v === Infinity
        ? 'PositiveInfinity'
        : v === -Infinity
          ? 'NegativeInfinity'
          : v
    );
    for (const head of ['Max', 'Min']) {
      const folded = ce.box([head, ...json] as never).evaluate().json;
      const scanned = ce.box([head, ['List', ...json]] as never).evaluate();
      expect(scanned.json).toEqual(folded);
    }
  });

  // A difference EQUAL to the tolerance is a tie between two integers, and
  // is not a tie when one value is a float.
  test('a difference equal to the tolerance', () => {
    const local = new ComputeEngine();
    local.precision = 'machine';
    local.tolerance = 0.5;
    for (const values of [
      [0.5, 1],
      [1, 0.5],
      [0.25, 0.75, 1.25],
    ])
      for (const head of ['Max', 'Min']) {
        const folded = local.box([head, ...values] as never).evaluate().json;
        const scanned = local.box([head, ['List', ...values]] as never);
        expect(scanned.evaluate().json).toEqual(folded);
      }
    local.tolerance = 1;
    for (const head of ['Max', 'Min']) {
      const folded = local.box([head, 1, 2, 4] as never).evaluate().json;
      const scanned = local.box([head, ['List', 1, 2, 4]] as never);
      expect(scanned.evaluate().json).toEqual(folded);
    }
  });

  test('a NaN element absorbs', () => {
    expect(ce.box(['Max', ['List', 1, 'NaN', 3]]).evaluate().isNaN).toBe(true);
    expect(ce.box(['Min', 0, ['List', 1, 'NaN', 3]]).evaluate().isNaN).toBe(
      true
    );
  });
});

describe('a coordinate of a large written-out list of points', () => {
  const ce = new ComputeEngine();
  ce.precision = 'machine';
  const points = FLOATS.map((x, i) => ['Tuple', x, INTEGERS[i], FLOATS2[i]]);
  ce.declare('C', { value: ce.box(['List', ...points]) });

  test('is a list of unboxed doubles, with the same coordinates', () => {
    const z = ce.box(['PointZ', 'C']).evaluate();
    expect(isUnboxedList(z)).toBe(true);
    expect(elements(z)).toEqual(FLOATS2);
    expect(elements(ce.box(['PointY', 'C']).evaluate())).toEqual(INTEGERS);
  });

  test('a coordinate that is not a machine number keeps the ordinary list', () => {
    ce.declare('D', {
      value: ce.box([
        'List',
        ...points.map((p, i) => (i === 3 ? ['Tuple', 1, 2, 'x'] : p)),
      ]),
    });
    const z = ce.box(['PointZ', 'D']).evaluate();
    expect(isUnboxedList(z)).toBe(false);
    expect(elements(z)[3]).toBe('x');
  });

  // `PointX(C)` is not a collection before it is evaluated, so `Sum` takes
  // its form with a body and no indexing set, which evaluates the body and
  // folds the value. A value that is a list of machine numbers is summed on
  // its doubles there too.
  test('Sum of a coordinate', () => {
    let total = 0;
    for (const x of FLOATS) total += x;
    expect(ce.box(['Sum', ['PointX', 'C']]).evaluate().re).toBe(total);
    expect(ce.box(['Sum', ['PointX', 'C']]).N().re).toBe(total);
    let integers = 0;
    for (const k of INTEGERS) integers += k;
    const sumY = ce.box(['Sum', ['PointY', 'C']]).evaluate();
    expect(sumY.re).toBe(integers);
    expect(sumY.isInteger).toBe(true);
  });

  test('the reduction of coordinate arithmetic', () => {
    const expected = Math.min(1, ...FLOATS2.map((z) => 2 - 2 * z));
    expect(
      ce
        .box(['Min', 1, ['Subtract', 2, ['Multiply', 2, ['PointZ', 'C']]]])
        .evaluate().re
    ).toBe(expected);
  });
});

describe('the doubles of a list (`array`)', () => {
  // A machine float holds its value as a double, which is read directly. A
  // big-number float is admitted only when a double holds the same value,
  // which is decided by boxing the double and comparing.
  test('machine floats, also those that arithmetic produced', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    expect(ce.box(['List', 0.1, 2.5, -3]).array).toEqual([0.1, 2.5, -3]);
    const computed = ce.box(['List', ['Add', 0.1, 0.2], 1]).evaluate();
    expect(computed.array).toEqual([0.1 + 0.2, 1]);
    expect(computed.isMachineNumeric).toBe(true);
  });

  test('a big-number float with more digits than a double is not admitted', () => {
    const ce = new ComputeEngine();
    ce.precision = 30;
    const third = ce.box(['Divide', 1, 3]).N();
    const list = ce.function('List', [third, ce.number(1)]);
    expect(list.array).toBeUndefined();
    expect(list.isMachineNumeric).toBe(false);
  });
});

describe('the asynchronous Sum answers as the synchronous one', () => {
  test('a body that the numeric route computes on doubles', async () => {
    const ce = machineEngine();
    const sync = ce.box(['Sum', ['Exp', ['Divide', 'L', 100]]]).N();
    const async = await ce
      .box(['Sum', ['Exp', ['Divide', 'L', 100]]])
      .evaluateAsync({ numericApproximation: true });
    expect(async.json).toEqual(sync.json);
  });
});

describe('an exact rational scalar, a power of e and the inverse trigonometric functions', () => {
  // Each value is compared with the same operation on the scalar element,
  // which never takes the eager route.
  const same = (
    ce: ComputeEngine,
    list: Expression,
    scalar: (x: number) => unknown
  ) => {
    const els = [...list.each()];
    FLOATS.forEach((x, i) =>
      expect(els[i].isSame(ce.box(scalar(x) as any).evaluate())).toBe(true)
    );
  };

  test('L / 3 and L + 1/3 compute on doubles', () => {
    const ce = machineEngine();
    const div = ce.box(['Divide', 'L', 3]).evaluate();
    expect(isUnboxedList(div)).toBe(true);
    same(ce, div, (x) => ['Divide', x, 3]);
    const add = ce.box(['Add', 'L', ['Rational', 1, 3]]).evaluate();
    expect(isUnboxedList(add)).toBe(true);
    same(ce, add, (x) => ['Add', x, ['Rational', 1, 3]]);
  });

  test('an exact rational with an integer element declines', () => {
    // `(1/3)·2` is the exact `2/3`, which a double does not hold.
    const ce = machineEngine();
    expect(ce.box(['Divide', 'K', 3]).evaluate().operator).toBe('Map');
    // One integer among floats is enough.
    ce.declare('F', { value: ce.box(['List', ...FLOATS, 2]) });
    expect(ce.box(['Divide', 'F', 3]).evaluate().operator).toBe('Map');
    // A radical is exact too, and declines.
    expect(ce.box(['Multiply', ['Sqrt', 2], 'L']).evaluate().operator).toBe(
      'Map'
    );
  });

  test('Exp and the inverse trigonometric functions under evaluate()', () => {
    const ce = machineEngine();
    ce.declare('U', {
      value: ce.box(['List', ...FLOATS.map((x) => x / 101)]),
    });
    for (const [head, source] of [
      ['Exp', 'M'],
      ['Arctan', 'L'],
      ['Arcsin', 'U'],
      ['Arccos', 'U'],
    ] as const) {
      const r = ce.box([head, source]).evaluate();
      expect([head, isUnboxedList(r)]).toEqual([head, true]);
      const values =
        source === 'L'
          ? FLOATS
          : source === 'M'
            ? FLOATS2
            : FLOATS.map((x) => x / 101);
      const els = [...r.each()];
      values.forEach((x, i) =>
        expect(els[i].isSame(ce.box([head, x]).evaluate())).toBe(true)
      );
    }
  });

  test('a value evaluate() answers exactly keeps the lazy form', () => {
    const ce = machineEngine();
    // `Exp(0.5)` is `√e`.
    ce.declare('S', { value: ce.box(['List', ...FLOATS2, 0.5]) });
    const lazy = ce.box(['Exp', 'S']).evaluate();
    expect(lazy.operator).toBe('Map');
    expect([...lazy.each()].pop()!.json).toEqual(
      ce.box(['Exp', 0.5]).evaluate().json
    );
    ce.forget('S');
  });

  test('a float argument of an inverse trigonometric function is not special', () => {
    // `Arcsin(0.5)` is the float `Math.asin` gives, not `π/6`: the list
    // computes on doubles, and each value is the scalar route's.
    const ce = machineEngine();
    for (const [head, special] of [
      ['Arcsin', 0.5],
      ['Arccos', Math.SQRT1_2],
      ['Arctan', 1 - 1e-12],
      ['Arcsin', 1 - 1e-11],
      ['Arccos', -1 + 1e-11],
    ] as const) {
      ce.declare('S', { value: ce.box(['List', ...FLOATS2, special]) });
      const r = ce.box([head, 'S']).evaluate();
      expect([head, isUnboxedList(r)]).toEqual([head, true]);
      const els = [...r.each()];
      [...FLOATS2, special].forEach((x, i) =>
        expect(els[i].isSame(ce.box([head, x]).evaluate())).toBe(true)
      );
      ce.forget('S');
    }
  });
});

describe('Norm of a lazy collection', () => {
  test('the answer does not depend on the size of the list', () => {
    for (const n of [50, 1000]) {
      const ce = new ComputeEngine();
      const xs = Array.from({ length: n }, (_, i) => (i % 7) * 0.3 + 0.1);
      ce.declare('W', { value: ce.box(['List', ...xs]) });
      const expected = Math.sqrt(xs.reduce((a, x) => a + Math.sin(x) ** 2, 0));
      const r = ce.box(['Norm', ['Sin', 'W']]).N();
      expect(r.isNumberLiteral).toBe(true);
      expect(r.re).toBeCloseTo(expected, 10);
    }
  });

  test('a lazy collection of rows is read as a matrix, at any size', () => {
    for (const n of [50, 150]) {
      const ce = new ComputeEngine();
      ce.declare('R', {
        value: ce.box([
          'List',
          ...Array.from({ length: n }, (_, i) => ['List', i, 1]),
        ]),
      });
      // Σ (2i)² + 2² over the rows, the Frobenius norm of 2·R.
      let sumSq = 0;
      for (let i = 0; i < n; i++) sumSq += 4 * i * i + 4;
      const r = ce.box(['Norm', ['Multiply', 2, 'R']]).N();
      expect(r.re).toBeCloseTo(Math.sqrt(sumSq), 8);
    }
  });

  test('a collection past the limit stays symbolic; below it, no overflow', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Norm', ['Range', 1, 200000]]).evaluate().operator).toBe(
      'Norm'
    );
    const n = 50000;
    expect(ce.box(['Norm', ['Range', 1, n]]).N().re).toBeCloseTo(
      Math.sqrt((n * (n + 1) * (2 * n + 1)) / 6),
      4
    );
  });
});

describe('the engine tolerance does not make a float special', () => {
  test('a wider tolerance does not change the inverse trigonometric values', () => {
    // A special value is recognized from an exact argument only, never within
    // `ce.tolerance`: with 1e-6, `Arcsin(0.5000001)` is still a float, and
    // the list computes on doubles.
    const ce = machineEngine();
    ce.tolerance = 1e-6;
    ce.declare('T', { value: ce.box(['List', ...FLOATS2, 0.5000001]) });
    const r = ce.box(['Arcsin', 'T']).evaluate();
    expect(isUnboxedList(r)).toBe(true);
    expect([...r.each()].pop()!.re).toBe(Math.asin(0.5000001));
    expect(
      [...r.each()].pop()!.isSame(ce.box(['Arcsin', 0.5000001]).evaluate())
    ).toBe(true);
  });
});

describe('a list and a short list answer the same logarithm', () => {
  // A list of more than a hundred elements is computed on doubles, a shorter
  // one element by element by the interpreter. At machine precision both
  // routes compute a base-10 or base-2 logarithm with `Math.log10` or
  // `Math.log2`: `Log(3.0, 10)` is `0.47712125471966244` on both, and not
  // `Math.log(3) / Math.log(10) = 0.4771212547196623` on one of them.
  const ce = new ComputeEngine();
  ce.precision = 'machine';
  const VALUES = ['3.0', '7.0', '1000.0', '0.3', '3.5', '123.456'];
  const latexList = (n: number) =>
    `[${Array.from({ length: n }, (_, i) => VALUES[i % VALUES.length]).join(',')}]`;

  test.each([10, 2])('base %i', (base) => {
    const short = ce.parse(`\\log_{${base}}(${latexList(6)})`).evaluate();
    const long = ce.parse(`\\log_{${base}}(${latexList(200)})`).evaluate();
    expect(isUnboxedList(short)).toBe(false);
    expect(isUnboxedList(long)).toBe(true);
    const primitive = base === 10 ? Math.log10 : Math.log2;
    const expected = VALUES.map((v) => primitive(Number.parseFloat(v)));
    expect([...short.each()].map((x) => x.re)).toEqual(expected);
    expect([...long.each()].slice(0, 6).map((x) => x.re)).toEqual(expected);
    for (const x of [...short.each(), ...[...long.each()].slice(0, 6)])
      expect(x.isExact).toBe(false);
  });

  test('an exact argument with a float base of 10', () => {
    // `Math.log(1000) / Math.log(10)` is `2.9999999999999996`.
    const r = ce.box(['Log', 1000, { num: '10.0' }]).evaluate();
    expect(r.re).toBe(3);
    expect(r.isExact).toBe(false);
  });
});

describe('a float scalar operand over a list of exact integers', () => {
  // A float exponent or base makes every cell a float, so a list of exact
  // integers is computed on doubles too (it answered a lazy `Map` before).
  // Each cell is compared with the same cell of a short list, which the
  // interpreter computes element by element.
  const ce = new ComputeEngine();
  ce.precision = 'machine';
  const INTS = Array.from({ length: 20000 }, (_, i) => i + 1);
  ce.declare('I', { value: ce.box(['List', ...INTS]) });
  const SAMPLE = [1, 2, 3, 4, 100, 1000, 12345, 20000];

  test.each([
    ['Power', { num: '0.5' }],
    ['Log', { num: '10.0' }],
    ['Log', { num: '2.0' }],
  ] as const)('%s with a float %j', (head, scalar) => {
    const r = ce.box([head, 'I', scalar] as never).evaluate();
    expect(isUnboxedList(r)).toBe(true);
    expect(r.count).toBe(INTS.length);
    const short = ce
      .box([head, ['List', ...SAMPLE], scalar] as never)
      .evaluate();
    expect(isUnboxedList(short)).toBe(false);
    const expected = [...short.each()];
    SAMPLE.forEach((x, i) => {
      const cell = r.at(x)!;
      expect(cell.isExact).toBe(false);
      expect(expected[i].isExact).toBe(false);
      expect(cell.re).toBe(expected[i].re);
    });
  });
});
