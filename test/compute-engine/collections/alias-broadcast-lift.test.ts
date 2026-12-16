import { ComputeEngine } from '../../../src/compute-engine';
import {
  broadcastCellType,
  broadcastElementType,
  widenNumericCellsWithNan,
} from '../../../src/common/type/utils';
import { typeToString } from '../../../src/common/type/serialize';

//
// THE ALIAS POLICY OF THE BROADCAST LIFT (ruled 2026-09-02).
//
// A transparent alias (`ce.declareType(name, body, { alias: true })`) IS its
// definition. A symbol declared with an alias of a collection must therefore
// be a broadcast trigger exactly like a symbol declared with the body, and
// the lifted result is typed by the STRUCTURE it builds — `list<number>`,
// `vector<3>`, `tuple<real, real>` — never by the operand's alias name. The
// evaluated value carries the structure and no name either.
//
// Before the fix the lift read the raw reference node at every seam: a
// valueless `L: nums` made `Sin(L)` type the scalar `number` while the same
// expression evaluated to a list once `L` held one; a valued `L` made
// `Multiply(2, L)` type `list<nums>` (a list of lists the value contradicts);
// and `0.5 · L` for an alias of `list<integer>` typed the alias although its
// cells are reals.
//
// Each row below is stated against the DIRECT spelling as its control (the
// symbol `D`, declared with the body): the alias must type exactly like the
// type it names, valueless and valued alike. The explicit strings pin the
// answer itself so the pair cannot drift together. A NOMINAL type keeps
// refusing at the operand gate (nominal-types design D3).
//

type Row = [label: string, expr: any, type: string];

function survey(body: string, value: any, rows: Row[]) {
  for (const valued of [false, true]) {
    describe(`alias of ${body}, ${valued ? 'valued' : 'valueless'}`, () => {
      const ce = new ComputeEngine();
      ce.declareType('al', body, { alias: true });
      ce.declare('L', 'al');
      ce.declare('D', body);
      ce.assign('f', ce.parse('x \\mapsto x^2'));
      if (valued) {
        ce.assign('L', value);
        ce.assign('D', value);
      }
      for (const [label, expr, type] of rows) {
        test(`${label} types \`${type}\``, () => {
          const alias = ce.box(expr);
          const control = ce.box(
            JSON.parse(JSON.stringify(expr).replace(/"L"/g, '"D"'))
          );
          expect(alias.errors).toHaveLength(0);
          expect(alias.type.toString()).toBe(type);
          expect(alias.type.toString()).toBe(control.type.toString());
        });
      }
      test('the symbol itself keeps the alias name', () => {
        expect(ce.box('L').type.toString()).toBe('al');
      });
    });
  }
}

survey(
  'list<number>',
  ['List', 3, 4, 5],
  [
    ['Sin(L)', ['Sin', 'L'], 'list<number>'],
    ['Mod(L, 2)', ['Mod', 'L', 2], 'list<nan | real>'],
    ['Multiply(2, L)', ['Multiply', 2, 'L'], 'list<number>'],
    ['Add([1,2], L)', ['Add', ['List', 1, 2], 'L'], 'list<number>'],
    ['Negate(L)', ['Negate', 'L'], 'list<number>'],
    ['f(L)', ['f', 'L'], 'list<number>'],
  ]
);

survey(
  'vector<3>',
  ['List', 3, 4, 5],
  [
    ['Sin(L)', ['Sin', 'L'], 'vector<3>'],
    ['Mod(L, 2)', ['Mod', 'L', 2], 'list<nan | real^3>'],
    ['Multiply(2, L)', ['Multiply', 2, 'L'], 'vector<3>'],
    ['Add([1,2,3], L)', ['Add', ['List', 1, 2, 3], 'L'], 'vector<3>'],
    ['Negate(L)', ['Negate', 'L'], 'vector<3>'],
    ['f(L)', ['f', 'L'], 'vector<3>'],
  ]
);

// A length mismatch is the `incompatible-dimensions` error when the sum is
// built, for the alias exactly as for the direct spelling (CE-1915).
test('Add([1,2], L) of an alias of vector<3> is an incompatible-dimensions error', () => {
  const ce = new ComputeEngine();
  ce.declareType('al', 'vector<3>', { alias: true });
  ce.declare('L', 'al');
  ce.declare('D', 'vector<3>');
  for (const name of ['L', 'D']) {
    const sum = ce.box(['Add', ['List', 1, 2], name]);
    expect(sum.json).toEqual([
      'Error',
      "'incompatible-dimensions'",
      "'3 vs 2'",
    ]);
    expect(sum.type.toString()).toBe('error');
  }
});

survey(
  'matrix<2x2>',
  ['List', ['List', 1, 2], ['List', 3, 4]],
  [
    ['Sin(L)', ['Sin', 'L'], 'matrix<2x2>'],
    ['Mod(L, 2)', ['Mod', 'L', 2], 'matrix<nan | real^(2x2)>'],
    ['Multiply(2, L)', ['Multiply', 2, 'L'], 'matrix<2x2>'],
    // A vector plus a matrix adds element `i` of the vector to row `i` of
    // the matrix (ROADMAP CE-399): the sum has the shape of the matrix.
    ['Add([1,2], L)', ['Add', ['List', 1, 2], 'L'], 'matrix<2x2>'],
    ['Negate(L)', ['Negate', 'L'], 'matrix<2x2>'],
    ['f(L)', ['f', 'L'], 'matrix<2x2>'],
  ]
);

survey(
  'indexed_collection<integer>',
  ['Range', 3, 5],
  [
    // A tuple is not an indexed collection, so `L` never holds a point, and
    // an application that maps `L` types a list (CE-1583, CE-3051). The sum
    // with a list joins the types of its operands, and keeps the kind
    // `indexed_collection`. A user
    // function binds its argument whole (parameter-binding model, P1), so
    // `f(L)` is typed from the body `x^2`, as `Power(L, 2)` is.
    ['Sin(L)', ['Sin', 'L'], 'list<number>'],
    ['Mod(L, 2)', ['Mod', 'L', 2], 'list<integer>'],
    ['Multiply(2, L)', ['Multiply', 2, 'L'], 'list<integer>'],
    [
      'Add([1,2], L)',
      ['Add', ['List', 1, 2], 'L'],
      'indexed_collection<integer>',
    ],
    ['Negate(L)', ['Negate', 'L'], 'list<integer>'],
    ['f(L)', ['f', 'L'], 'list<number>'],
  ]
);

describe('alias lift: the value agrees with the static claim', () => {
  const ce = new ComputeEngine();
  ce.declareType('nums', 'list<number>', { alias: true });
  ce.declare('L', 'nums');
  ce.assign('L', ['List', 3, 4, 5]);
  ce.assign('f', ce.parse('x \\mapsto x^2'));

  test.each([
    [['Sin', 'L'], '[sin(3),sin(4),sin(5)]'],
    [['Mod', 'L', 2], '[1,0,1]'],
    [['Multiply', 2, 'L'], '[6,8,10]'],
    [['Add', ['List', 1, 2, 3], 'L'], '[4,6,8]'],
    [['Negate', 'L'], '[-3,-4,-5]'],
    [['f', 'L'], '[9,16,25]'],
  ])('%j evaluates to %s', (expr, value) => {
    const e = ce.box(expr as any);
    const v = e.evaluate();
    expect(v.toString()).toBe(value);
    // The evaluated value is a list, as the static `list<…>` claim says.
    expect(v.type.matches('list<number>')).toBe(true);
  });
});

describe('alias lift: cell-scaling handlers type the structure they build', () => {
  const ce = new ComputeEngine();
  ce.declareType('myints', 'list<integer>', { alias: true });
  ce.declare('L', 'myints');
  ce.declare('D', 'list<integer>');
  ce.declareType('ipt', 'tuple<integer, integer>', { alias: true });
  ce.declare('p', 'ipt');
  ce.declare('q', 'tuple<integer, integer>');

  test.each([
    // The cells change kind, so the alias name no longer describes them.
    [['Multiply', 0.5, 'L'], 'list<real>'],
    [['Divide', 'L', 2], 'list<rational>'],
    [['Subtract', 'L', 1], 'list<integer>'],
    [['Add', 'L', 'L'], 'list<integer>'],
    // The cells keep their kind; the result is still the structure.
    [['Multiply', 2, 'L'], 'list<integer>'],
    [['Negate', 'L'], 'list<integer>'],
    // Tuples: component-wise scaling (no function maps over a tuple).
    [['Multiply', 0.5, 'p'], 'tuple<real, real>'],
    [['Multiply', 2, 'p'], 'tuple<integer, integer>'],
    [['Negate', 'p'], 'tuple<integer, integer>'],
    // Element access reads the alias body's element type.
    [['At', 'L', 1], 'integer'],
    [['First', 'L'], 'integer'],
    // Other lifted heads.
    [['Abs', 'L'], 'list<integer<0..>>'],
    [['Sqrt', 'L'], 'list<number>'],
  ])('%j', (expr, type) => {
    const alias = ce.box(expr as any);
    const control = ce.box(
      JSON.parse(
        JSON.stringify(expr).replace(/"L"/g, '"D"').replace(/"p"/g, '"q"')
      )
    );
    expect(alias.errors).toHaveLength(0);
    expect(alias.type.toString()).toBe(type);
    expect(control.type.toString()).toBe(type);
  });
});

describe('alias lift: no function maps over a tuple', () => {
  const ce = new ComputeEngine();
  ce.declareType('ipt', 'tuple<integer, integer>', { alias: true });
  ce.declare('p', 'ipt');
  ce.declare('q', 'tuple<integer, integer>');

  test.each([['p'], ['q']])('Sin(%s) is an incompatible-type error', (name) => {
    const e = ce.box(['Sin', name]);
    expect(e.isValid).toBe(false);
    expect(e.type.toString()).toBe('error');
    expect(e.errors[0].toString()).toContain('incompatible-type');
  });
});

describe('alias lift: a scalar alias is not a lift and keeps its name', () => {
  const ce = new ComputeEngine();
  ce.declareType('meters', 'number', { alias: true });
  ce.declare('m', 'meters');

  test('scalar arithmetic echoes the alias as before', () => {
    expect(ce.box(['Add', 'm', 1]).type.toString()).toBe('meters');
    expect(ce.box(['Negate', 'm']).type.toString()).toBe('meters');
  });
});

//
// The negation of a scalar alias whose definition carries a range reflects
// the range, as the definition written in full does: `-b` for `b: Byte`, an
// alias of `integer<0..255>`, is `integer<-255..0>`. The alias keeps its name
// only when the reflection is its definition again. Each row is stated
// against the control `c`, declared with the body.
//
describe('alias negation: a ranged scalar alias reflects its range', () => {
  const ce = new ComputeEngine();
  ce.declareType('Byte', 'integer<0..255>', { alias: true });
  ce.declareType('Unit', 'real<0..1>', { alias: true });
  ce.declareType('Sym', 'integer<-5..5>', { alias: true });
  ce.declareType('Len', 'real', { alias: true });
  ce.declare('b', 'Byte');
  ce.declare('c', 'integer<0..255>');
  ce.declare('u', 'Unit');
  ce.declare('v', 'real<0..1>');
  ce.declare('s', 'Sym');
  ce.declare('r', 'Len');
  ce.declare('cond', 'boolean');

  const sub = (e: unknown, from: string, to: string): unknown =>
    e === from ? to : Array.isArray(e) ? e.map((x) => sub(x, from, to)) : e;

  test.each([
    [['Negate', 'b'], 'integer<-255..0>'],
    [['Subtract', 255, 'b'], 'integer<0..255>'],
    [['Subtract', 'b', 1], 'integer<-1..254>'],
    [['Add', 'b', 1], 'integer<1..256>'],
    [['Multiply', 2, 'b'], 'integer<0..510>'],
    [['Multiply', -1, 'b'], 'integer<-255..0>'],
    [['Abs', 'b'], 'integer<0..255>'],
    [['Abs', ['Negate', 'b']], 'integer<0..255>'],
    [['Min', 'b', 10], 'integer<0..10>'],
    [['If', 'cond', 'b', ['Negate', 'b']], 'integer'],
  ])('%j for b: Byte is %s', (expr, type) => {
    expect(ce.box(expr as any).type.toString()).toBe(type);
    expect(ce.box(sub(expr, 'b', 'c') as any).type.toString()).toBe(type);
  });

  test.each([
    [['Negate', 'u'], 'real<-1..0>'],
    [['Subtract', 1, 'u'], 'real<0..1>'],
  ])('%j for u: Unit is %s', (expr, type) => {
    expect(ce.box(expr as any).type.toString()).toBe(type);
    expect(ce.box(sub(expr, 'u', 'v') as any).type.toString()).toBe(type);
  });

  test('an alias whose negation is its definition keeps its name', () => {
    expect(ce.box(['Negate', 'r']).type.toString()).toBe('Len');
    expect(ce.box(['Negate', 's']).type.toString()).toBe('Sym');
  });
});

describe('alias lift: a NOMINAL collection type still refuses', () => {
  const ce = new ComputeEngine();
  ce.declareType('nlist', 'list<integer>');
  ce.declare('N', 'nlist');

  test.each([[['Sin', 'N']], [['Multiply', 2, 'N']], [['Negate', 'N']]])(
    '%j',
    (expr) => {
      const errors = ce.box(expr as any).errors;
      expect(errors).toHaveLength(1);
      expect(errors[0].toString()).toContain('incompatible-type');
    }
  );
});

//
// SELF-REFERENTIAL ALIASES. Unfolding an alias at every seam of the lift path
// made a self-referential alias (`type alias nest = list<nest>`, reached
// through a constructor; `type alias cyc = cyc | 0`, through a bare union
// arm) recurse forever in every structural walker — and the COULD-family
// admission predicates already did so before the fix (`2a` for `a: nest`
// overflowed the stack at HEAD). Every walker now runs under one descent
// guard (`unfoldAliasOnDescent`, `common/type/utils.ts`): a declaration may
// be unfolded twice on a path, so the non-recursive arms decide (the least
// fixed point), and the third occurrence contributes no members.
//

describe('alias lift: self-referential aliases terminate', () => {
  const ce = new ComputeEngine();
  ce.declareType('nest', 'list<nest>', { alias: true });
  ce.declare('a', 'nest');
  ce.declareType('json', 'list<json> | integer', { alias: true });
  ce.declare('j', 'json');
  ce.declareType('nz', '0 | list<nz>', { alias: true });
  ce.declare('z', 'nz');
  // The direct spelling of `json`'s shape, as the control.
  ce.declare('sl', 'number | list<number>');

  test('an alias with no numeric member is refused, not overflowed', () => {
    for (const expr of [
      ['Sin', 'a'],
      ['Multiply', 2, 'a'],
      ['Negate', 'a'],
    ]) {
      const errors = ce.box(expr as any).errors;
      expect(errors).toHaveLength(1);
      expect(errors[0].toString()).toContain('incompatible-type');
    }
  });

  test('a recursive alias with a scalar arm is admitted and lifted soundly', () => {
    // The `integer` arm is what makes `json` numeric; the element walk meets
    // it on the second unfold. A `json` value can nest lists to any depth
    // (`[1, [2, 3]]`), and a plain list type is read by its elements, so the
    // result is NOT the type of the one-level spelling `number | list<number>`:
    // that type does not hold `[sin(1), [sin(2), sin(3)]]`. The result type
    // keeps the nesting it can see and ends in `list<any>`, which holds the
    // deeper levels.
    expect(ce.box(['Sin', 'j']).errors).toHaveLength(0);
    expect(ce.box(['Sin', 'j']).type.toString()).toBe(
      'list<list<list<any> | number> | number> | number'
    );
    expect(ce.box(['Multiply', 2, 'j']).type.toString()).toBe(
      'list<list<list<any> | number> | number> | number'
    );
    expect(ce.box(['Sin', 'sl']).type.toString()).toBe('list<number> | number');
    expect(ce.box(['Sin', 'z']).errors).toHaveLength(0);
    expect(ce.box(['Multiply', 2, 'z']).errors).toHaveLength(0);

    const ce2 = new ComputeEngine();
    ce2.declareType('json', 'list<json> | integer', { alias: true });
    ce2.declare('j', 'json');
    ce2.assign('j', ['List', 1, ['List', 2, 3]]);
    for (const op of [
      ['Sin', 'j'],
      ['Multiply', 2, 'j'],
    ] as const) {
      const e = ce2.box(op as any);
      expect(e.evaluate().type.matches(e.type)).toBe(true);
    }
  });

  test('a recursive alias evaluates through the lift', () => {
    const ce2 = new ComputeEngine();
    ce2.declareType('json', 'list<json> | integer', { alias: true });
    ce2.declare('j', 'json');
    ce2.assign('j', ['List', 1, ['List', 2, 3]]);
    expect(ce2.box(['Multiply', 2, 'j']).evaluate().toString()).toBe(
      '[2,[4,6]]'
    );
    expect(ce2.box(['Negate', 'j']).evaluate().toString()).toBe('[-1,[-2,-3]]');
  });

  test('the cell readers terminate on a recursive alias', () => {
    const json = ce.type('json').type;
    expect(typeToString(broadcastCellType(json))).toBe('json');
    expect(broadcastElementType(ce.type('nest').type)).toBeDefined();
    expect(widenNumericCellsWithNan(json)).toBeDefined();
  });
});

describe('alias lift: a scalar alias survives the cell readers', () => {
  const ce = new ComputeEngine();
  ce.declareType('meters', 'number', { alias: true });
  ce.declareType('len', 'real', { alias: true });

  test('broadcastElementType hands a scalar alias back by reference', () => {
    const m = ce.type('meters').type;
    expect(broadcastElementType(m)).toBe(m);
    expect(typeToString(broadcastCellType(ce.type('list<meters>').type))).toBe(
      'meters'
    );
  });

  test('widenNumericCellsWithNan keeps the alias name in the cells', () => {
    // `meters` names `number`, which admits `nan` already, so it is unchanged;
    // `len` names `real`, which does not, so the cell becomes `len | nan`.
    expect(typeToString(widenNumericCellsWithNan(ce.type('meters').type))).toBe(
      'meters'
    );
    expect(
      typeToString(widenNumericCellsWithNan(ce.type('list<len>').type))
    ).toBe('list<len | nan>');
  });
});

//
// A generic call over an `indexed_collection` or a `broadcastable` of a
// self-referential alias. The runtime maps such an operand at its leaves, as
// it maps a list, so the type solver reads the leaves through the alias
// (`expandAliasesForLift` and `liftedElementTypeOf`,
// `common/type/instantiate.ts`), and the call-site typing counts the same
// levels (`genericLiftLevels`, `boxed-function.ts`). Before 2026-10-22 the
// solver entered the element of a list only, bound `T` to `lcyc`, and the
// call over `[[1, 2], [3]]` was typed `list<tuple<lcyc, lcyc>>`, which does
// not hold `[[(1, 1), (2, 2)], [(3, 3)]]`.
//

describe('alias lift: a generic call reads the leaves of an abstract collection', () => {
  const typed = (decl: string, value: any): string => {
    const ce = new ComputeEngine();
    ce.declareType('lcyc', 'lcyc | list<integer>', { alias: true });
    // `x` is declared `broadcastable<T>` with `T` bounded by `number`, which
    // cannot hold a list, so the call maps over the leaves.
    ce.declare('g', '(x: broadcastable<T>) -> tuple<T, T> where T: number');
    ce.assign('g', ce.box(['Function', ['Tuple', 'x', 'x'], 'x'] as any));
    ce.declare('v', decl);
    ce.assign('v', ce.box(value));
    const e = ce.box(['g', 'v'] as any);
    expect(e.evaluate().type.matches(e.type)).toBe(true);
    return e.type.toString();
  };
  const ragged = ['List', ['List', 1, 2], ['List', 3]];
  const matrix = ['List', ['List', 1, 2], ['List', 3, 4]];

  // A tuple is not an indexed collection, and no function maps over it.
  test('an indexed collection of an alias of lists', () => {
    for (const value of [ragged, matrix])
      expect(typed('indexed_collection<lcyc>', value)).toBe(
        'list<list<tuple<integer, integer>>>'
      );
  });

  // A static type does not read the value of `v` (decision D16): the call
  // is typed from the declaration `broadcastable<lcyc>`. The value is an
  // `lcyc` (a list of integers) or a list of them, so the depth is 1 or 2
  // and the rows can differ in length: the type is a list of any depth and
  // shape (CE-1290).
  test('a broadcastable of an alias of lists', () => {
    for (const value of [ragged, matrix, ['List', 1, 2]])
      expect(typed('broadcastable<lcyc>', value)).toBe(
        'list<list<any> | tuple<integer, integer>> | tuple<integer, integer>'
      );
  });
});
