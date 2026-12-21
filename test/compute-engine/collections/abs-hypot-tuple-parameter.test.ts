import { ComputeEngine } from '../../../src/compute-engine';
import { deriveApplicationType } from '../../../src/compute-engine/boxed-expression/derive-application-type';
import { describeType } from '../../../src/compute-engine/boxed-expression/operand-descriptor';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import { parameterNamesTupleBesideNumbers } from '../../../src/compute-engine/boxed-expression/broadcast-lift-type';

/**
 * `Abs` and `Hypot` name `tuple` in their signatures: a point is one operand,
 * its norm, not a source of one result per coordinate
 * (`parameterNamesTupleBesideNumbers`, `broadcast-lift-type.ts`). The
 * readers that ask whether a parameter is numeric skip the tuple arm as they
 * skip a kind arm (`numericPartOfParameter`, `src/common/type/utils.ts`), so inference,
 * differentiation and the validation of a mapped operand read the numeric
 * arms only.
 */

const ce = new ComputeEngine();

const evalStr = (json: any) => ce.box(json).evaluate().toString();

/** The type of the call of `op` on operands of the types `types`, derived
 * from the types alone (`deriveApplicationType`). */
function derived(op: string, types: string[]): string {
  const t = deriveApplicationType(
    ce,
    op,
    types.map((x) => describeType(parseType(x)))
  );
  return t === undefined ? 'undefined' : typeToString(t);
}

describe('ABS AND HYPOT: the signature names `tuple`', () => {
  test('the signatures', () => {
    expect(ce.lookupDefinition('Abs')!.operator!.signature.toString()).toBe(
      '(complex | infinity | quantity | tuple) -> number'
    );
    expect(ce.lookupDefinition('Hypot')!.operator!.signature.toString()).toBe(
      '(infinity | real | tuple, infinity | real | tuple) -> +oo | nan | real'
    );
  });

  test('a free name at `Abs` is inferred from the numeric arms only', () => {
    const ce2 = new ComputeEngine();
    const abs = ce2.box(['Abs', 'x']);
    abs.evaluate();
    expect(abs.op1.type.toString()).toBe('complex | infinity');
  });

  test('a free name at `Hypot` is inferred from the numeric arms only', () => {
    const ce2 = new ComputeEngine();
    const hypot = ce2.box(['Hypot', 'y', 1]);
    hypot.evaluate();
    expect(hypot.op1.type.toString()).toBe('infinity | real');
  });

  test('the derivative of `|x|` is `Sign(x)`', () => {
    const ce2 = new ComputeEngine();
    expect(ce2.box(['D', ['Abs', 'x'], 'x']).evaluate().json).toEqual([
      'Sign',
      'x',
    ]);
  });

  test('`Abs` of a list of strings is refused', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('ss', 'list<string>');
    const e = ce2.box(['Abs', 'ss']);
    expect(e.isValid).toBe(false);
    expect(e.type.toString()).toBe('error');
  });

  test('a point is one operand: its norm', () => {
    expect(evalStr(['Abs', ['Tuple', 3, 4]])).toBe('5');
    expect(ce.box(['Abs', ['Tuple', 3, 4]]).type.toString()).toBe('real');
    expect(evalStr(['Hypot', ['Tuple', 3, 4], 12])).toBe('13');
  });

  test('a list of points maps one norm per point', () => {
    expect(evalStr(['Abs', ['List', ['Tuple', 3, 4], ['Tuple', 6, 8]]])).toBe(
      '[5,10]'
    );
  });

  test('a point beside a list is one leg in each cell', () => {
    expect(evalStr(['Hypot', ['Tuple', 3, 4], ['List', 1, 2]])).toBe(
      '[sqrt(26),sqrt(29)]'
    );
  });

  test('a list of numbers still maps; a point at a scalar parameter is refused', () => {
    expect(evalStr(['Abs', ['List', 3, -4]])).toBe('[3,4]');
    expect(evalStr(['Sin', ['Tuple', 1, 2]])).toMatch(
      /^Error\(ErrorCode\("incompatible-type", /
    );
  });
});

describe('ABS AND HYPOT: a declared operator with a `tuple` arm', () => {
  /** Declares `F` with `signature`, and records the operands its handler
   * sees: 100 for a point, 1 for anything else. */
  function declared(signature: string) {
    const ce2 = new ComputeEngine();
    const seen: string[] = [];
    ce2.declare('F', {
      signature,
      evaluate: (ops) => {
        seen.push(ops.map((x) => x.toString()).join(';'));
        return ce2.number(ops[0].operator === 'Tuple' ? 100 : 1);
      },
    });
    return { ce: ce2, seen };
  }

  test('a parameter that names `tuple` binds a point whole', () => {
    const { ce: ce2, seen } = declared(
      '(broadcastable<number | tuple>) -> number'
    );
    expect(
      ce2
        .box(['F', ['Tuple', 3, 4]])
        .evaluate()
        .toString()
    ).toBe('100');
    expect(seen).toEqual(['(3, 4)']);
  });

  test('a parameter without a `tuple` arm refuses a point', () => {
    const { ce: ce2, seen } = declared('(broadcastable<number>) -> number');
    expect(
      ce2
        .box(['F', ['Tuple', 3, 4]])
        .evaluate()
        .toString()
    ).toBe(
      'Error(ErrorCode("incompatible-type", "broadcastable<number>", "tuple<integer, integer>"), (3, 4))'
    );
    expect(seen).toEqual([]);
  });
});

describe('ABS AND HYPOT: types derived from operand types', () => {
  // A `NaN` leg is a number at the numeric part of the parameter: the
  // operator answers for it (`Hypot(NaN, +oo)` is `+oo`).
  test.each([
    ['Hypot', ['nan', '+oo'], 'number'],
    ['Hypot', ['nan', 'real'], 'number'],
    ['Hypot', ['+oo', 'real'], 'real | signed_infinity'],
    ['Hypot', ['string', 'real'], 'error'],
    ['Abs', ['tuple<real, real>'], 'number'],
    ['Hypot', ['tuple<real, real>', 'real'], 'number'],
    [
      'Abs',
      ['list<tuple<real, real>> | tuple<real, real>'],
      'list<real<0..> | signed_infinity> | real<0..> | signed_infinity',
    ],
    // An indexed collection never holds a point, so the result has no
    // scalar arm (CE-3051).
    ['Hypot', ['indexed_collection<number>', 'real'], 'list<number>'],
  ])('%s(%j) is typed %s', (op, types, expected) => {
    expect(derived(op, types)).toBe(expected);
  });

  test('`Hypot(NaN, +oo)` evaluates to `+oo`', () => {
    expect(evalStr(['Hypot', 'NaN', 'PositiveInfinity'])).toBe('+oo');
  });
});

describe('ABS AND HYPOT: a tuple arm beside other types is not a norm', () => {
  // `AsRgb` names `color | string | tuple`: a tuple there is a colour, and
  // the types are the ones the arm-by-arm typing gives.
  test.each([
    [
      'AsRgb',
      'list<tuple<real, real, real>> | tuple<real, real, real>',
      'color | list<color>',
    ],
    [
      'AsHsl',
      'list<tuple<real, real, real>> | tuple<real, real, real>',
      'color | list<color>',
    ],
    ['AsRgb', 'list<tuple<real, real, real>>', 'list<color>'],
    ['AsRgb', 'indexed_collection<number>', 'list<color>'],
    ['AsRgb', 'list<number> | tuple<real, real, real>', 'color | list<color>'],
  ])('%s(%s) is typed %s', (op, type, expected) => {
    expect(derived(op, [type])).toBe(expected);
  });

  test.each([
    [
      'AsRgb',
      'list<tuple<real, real, real>> | tuple<real, real, real>',
      'color | list<color>',
    ],
    [
      'AsOklch',
      'list<tuple<real, real, real>> | tuple<real, real, real>',
      'color | list<color>',
    ],
    ['AsRgb', 'indexed_collection<number>', 'list<color>'],
    ['AsRgb', 'list<any>', 'list<color | list<any>>'],
    [
      'Abs',
      'indexed_collection<number>',
      'list<nan | real<0..> | signed_infinity>',
    ],
  ])('%s(u) with u: %s is typed %s', (op, decl, expected) => {
    const ce2 = new ComputeEngine();
    ce2.declare('u', decl);
    expect(ce2.box([op, 'u']).type.toString()).toBe(expected);
  });
});

describe('ABS AND HYPOT: an extended signature', () => {
  test('`Abs` with an added overload still takes a point whole', () => {
    const ce2 = new ComputeEngine();
    ce2.declare(
      'Abs',
      { addSignature: '(string) -> string' },
      { extend: true }
    );
    expect(
      ce2
        .box(['Abs', ['Tuple', 3, 4]])
        .evaluate()
        .toString()
    ).toBe('5');
    expect(ce2.box(['Abs', ['Tuple', 3, 4]]).type.toString()).toBe('real');
    expect(
      ce2
        .box(['Abs', ['List', ['Tuple', 3, 4], ['Tuple', 6, 8]]])
        .evaluate()
        .toString()
    ).toBe('[5,10]');
  });
});

describe('A TUPLE ARM IN A USER SIGNATURE', () => {
  /** `F` declared with `signature` and a handler that answers 7. */
  function declaredF(signature: string) {
    const ce2 = new ComputeEngine();
    ce2.declare('F', { signature, evaluate: () => ce2.number(7) });
    return ce2;
  }

  // The tuple arm does not make the parameter less numeric, as a kind arm
  // does not: `(real | tuple)` reads as `(real | quantity)` does.
  test.each(['(real | tuple) -> real', '(real | quantity) -> real'])(
    'with %s, an absent operand gives `Missing`',
    (sig) => {
      const ce2 = declaredF(sig);
      expect(ce2.box(['F', 'Missing']).evaluate().toString()).toBe('"Missing"');
      expect(ce2.box(['F', ['First', ['List']]]).type.toString()).toBe(
        'missing'
      );
    }
  );

  test.each(['(real | tuple) -> real', '(real | quantity) -> real'])(
    'with %s, a free name is inferred `real`',
    (sig) => {
      const ce2 = declaredF(sig);
      const e = ce2.box(['F', 'x']);
      e.evaluate();
      expect(e.op1.type.toString()).toBe('real');
    }
  );

  test('a point is still admitted whole', () => {
    const ce2 = declaredF('(real | tuple) -> real');
    expect(
      ce2
        .box(['F', ['Tuple', 3, 4]])
        .evaluate()
        .toString()
    ).toBe('7');
    expect(ce2.box(['F', ['List', 1, 2]]).type.toString()).toBe('error');
  });

  test('a transparent alias of a tuple is a tuple arm; a nominal type is not', () => {
    const alias = new ComputeEngine();
    alias.declareType('Pt', 'tuple<real, real>', { alias: true });
    alias.declare('G', {
      signature: '(real | Pt) -> real',
      evaluate: () => alias.number(7),
    });
    const a = alias.box(['G', 'x']);
    a.evaluate();
    expect(a.op1.type.toString()).toBe('real');

    const nominal = new ComputeEngine();
    nominal.declareType('Pt', 'tuple<real, real>');
    nominal.declare('G', {
      signature: '(real | Pt) -> real',
      evaluate: () => nominal.number(7),
    });
    const n = nominal.box(['G', 'x']);
    n.evaluate();
    expect(n.op1.type.toString()).toBe('Pt | real');
  });
});

describe('A TUPLE ARM IN A USER SIGNATURE: broadcastable, aliases, variadic tails', () => {
  /** The type that `F(x)` gives a free `x`, with `F` declared `signature`. */
  function inferred(signature: string, setup?: (ce: ComputeEngine) => void) {
    const ce2 = new ComputeEngine();
    setup?.(ce2);
    ce2.declare('F', { signature, evaluate: () => ce2.number(7) });
    const e = ce2.box(['F', 'x']);
    e.evaluate();
    return e.op1.type.toString();
  }

  // A library signature is stored with `broadcastable<T>` unwrapped, a user
  // one is not: both routes read `T` as a parameter.
  test.each([
    ['(broadcastable<real | tuple>) -> real', 'real'],
    ['(real | tuple) -> real', 'real'],
    ['(broadcastable<real | quantity>) -> real', 'real'],
    ['(broadcastable<number>) -> number', 'number'],
  ])('with %s, a free name is inferred %s', (sig, expected) => {
    expect(inferred(sig)).toBe(expected);
  });

  test('an alias of a union with kind and tuple arms reads as the union', () => {
    const alias = (ce2: ComputeEngine) =>
      ce2.declareType('Arg', 'real | quantity | tuple', { alias: true });
    expect(inferred('(Arg) -> real', alias)).toBe('real');
    expect(inferred('(real | quantity | tuple) -> real')).toBe('real');
    const ce2 = new ComputeEngine();
    alias(ce2);
    ce2.declare('G', {
      signature: '(Arg) -> real',
      evaluate: () => ce2.number(7),
    });
    expect(ce2.box(['G', 'Missing']).evaluate().toString()).toBe('"Missing"');
  });

  test('an alias of a number is kept', () => {
    expect(
      inferred('(R) -> real', (ce2) =>
        ce2.declareType('R', 'real', { alias: true })
      )
    ).toBe('R');
  });

  test('a fixed parameter before a variadic tail with a tuple arm is not flagged', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('H', {
      signature: '(real, (real | tuple)+) -> real',
      evaluate: () => ce2.number(7),
    });
    const def = ce2.lookupDefinition('H')!.operator!;
    expect(
      [0, 1, 2, 3].map((i) => parameterNamesTupleBesideNumbers(def, i))
    ).toEqual([false, true, true, true]);
    const hypot = ce2.lookupDefinition('Hypot')!.operator!;
    expect(
      [0, 1, 2].map((i) => parameterNamesTupleBesideNumbers(hypot, i))
    ).toEqual([true, true, false]);
  });
});
