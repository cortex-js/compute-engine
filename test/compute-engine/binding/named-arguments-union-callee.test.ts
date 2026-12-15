import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

/**
 * Named arguments through a callee whose type is a UNION of function
 * signatures (CE-2952): a variable, a parameter or a record field that holds
 * one of several functions.
 *
 * The names are matched when every member of the union has the same
 * parameter list: the same names in the same order, the same split between
 * required and optional parameters, and the same default values
 * (`unionCalleeSignature`, `boxed-expression/named-arguments.ts`). The match
 * is then the same whichever function the value is. Members that disagree
 * keep the error `argument-names-unavailable`.
 *
 * An INFERRED type is not a contract: an assignment can give the variable a
 * function with other parameter names and leave the type as it was, because
 * subtyping ignores the names. The names of an inferred union are therefore
 * used only when the function held now has the same parameter list.
 */

const N = (name: string, value: unknown): any => [
  'NamedArgument',
  { str: name },
  value,
];

/** Every error code embedded anywhere in `expr`, outermost first. */
function errorCodes(expr: Expression): string[] {
  const out: string[] = [];
  const visit = (e: Expression | undefined): void => {
    if (!e) return;
    if (e.operator === 'Error') {
      const cause = e.ops?.[0];
      if (cause?.operator === 'ErrorCode')
        out.push(cause.ops?.[0]?.string ?? '');
      else if (cause?.string) out.push(cause.string);
    }
    for (const op of e.ops ?? []) visit(op);
  };
  visit(expr);
  return out;
}

/** The members agree: `(x, y)`, with two result types. */
const AGREE =
  '((x: number, y: number) -> integer) | ((x: number, y: number) -> string)';
/** The same names in another order. */
const OTHER_ORDER =
  '((x: number, y: number) -> integer) | ((y: number, x: number) -> integer)';

/** `sub_int(x, y)` is `x - y`; `sub_str(x, y)` is the string "a";
 * `rev_int(y, x)` is `x - y` too, with its parameters in the other order;
 * `opt_int` and `opt_str` have an optional parameter with the default 3. */
function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('sub_int', {
    signature: '(x: number, y: number) -> integer',
    evaluate: (ops, { engine }) => engine.number(ops[0].re - ops[1].re),
  });
  ce.declare('sub_str', {
    signature: '(x: number, y: number) -> string',
    evaluate: (_ops, { engine }) => engine.string('a'),
  });
  ce.declare('rev_int', {
    signature: '(y: number, x: number) -> integer',
    evaluate: (ops, { engine }) => engine.number(ops[1].re - ops[0].re),
  });
  ce.declare('opt_int', {
    signature: '(x: number, k: number = 3, y: number = 0) -> integer',
    evaluate: (ops, { engine }) =>
      engine.number(100 * ops[0].re + 10 * ops[1].re + ops[2].re),
  });
  ce.declare('opt_str', {
    signature: '(x: number, k: number = 3, y: number = 0) -> string',
    evaluate: (_ops, { engine }) => engine.string('a'),
  });
  return ce;
}

/** A record whose field `S` holds the operator `name`. */
const record = (ce: ComputeEngine, name: string): Expression =>
  ce.box(['Dictionary', ['Tuple', "'S'", name]] as any);

/** `r.S(x: 5, y: 1)`. */
const fieldCall = (ce: ComputeEngine): Expression =>
  ce.box(['Apply', ['Field', 'r', "'S'"], N('x', 5), N('y', 1)] as any);

describe('a variable declared with a union of signatures', () => {
  test('the members agree: the names are matched', () => {
    const ce = engine();
    ce.declare('f', AGREE);
    ce.assign('f', ce.symbol('sub_int'));
    const e = ce.box(['f', N('y', 1), N('x', 5)]);
    expect(errorCodes(e)).toEqual([]);
    expect(e.json).toEqual(['f', 5, 1]);
    expect(e.type.toString()).toBe('integer | string');
    expect(e.evaluate().toString()).toBe('4');
    ce.assign('f', ce.symbol('sub_str'));
    expect(e.evaluate().toString()).toBe('"a"');
  });

  test('a member that is an alias of a union gives its members', () => {
    const ce = engine();
    ce.declareType('F', AGREE, { alias: true });
    ce.declare('f', 'F | ((x: number, y: number) -> boolean)');
    ce.assign('f', ce.symbol('sub_int'));
    const e = ce.box(['f', N('y', 1), N('x', 5)]);
    expect(errorCodes(e)).toEqual([]);
    expect(e.evaluate().toString()).toBe('4');
    // A member of the alias with the names in another order.
    ce.declareType('G', OTHER_ORDER, { alias: true });
    ce.declare('g', 'G | ((x: number, y: number) -> boolean)');
    expect(errorCodes(ce.box(['g', N('y', 1), N('x', 5)]))).toEqual([
      'argument-names-unavailable',
    ]);
  });

  test('a name that no member has is unknown', () => {
    const ce = engine();
    ce.declare('f', AGREE);
    ce.assign('f', ce.symbol('sub_int'));
    const e = ce.box(['f', N('x', 5), N('z', 1)]);
    expect(errorCodes(e)).toEqual(['argument-name-unknown']);
  });

  test('members that are type aliases are followed', () => {
    const ce = engine();
    ce.declareType('Fi', '(x: number, y: number) -> integer', { alias: true });
    ce.declareType('Fs', '(x: number, y: number) -> string', { alias: true });
    ce.declare('f', 'Fi | Fs');
    ce.assign('f', ce.symbol('sub_int'));
    const e = ce.box(['f', N('y', 1), N('x', 5)]);
    expect(errorCodes(e)).toEqual([]);
    expect(e.evaluate().toString()).toBe('4');
  });

  test.each([
    ['the same names in another order', OTHER_ORDER],
    [
      'another name at a position',
      '((x: number, y: number) -> integer) | ((x: number, z: number) -> integer)',
    ],
    [
      'another number of parameters',
      '((x: number, y: number) -> integer) | ((x: number) -> integer)',
    ],
    [
      'a parameter that is optional in one member only',
      '((x: number, y: number) -> integer) | ((x: number, y: number?) -> integer)',
    ],
    [
      'a member that is not a function',
      '((x: number, y: number) -> integer) | nothing',
    ],
    [
      'no parameter names',
      '((number, number) -> integer) | ((number, number) -> string)',
    ],
  ])('%s: the names stay unavailable', (_label, type) => {
    const ce = engine();
    ce.declare('f', type);
    const e = ce.box(['f', N('x', 5), N('y', 1)]);
    expect(errorCodes(e)).toEqual(['argument-names-unavailable']);
    expect(JSON.stringify(e.json)).toContain(
      'the declared type of this variable gives no parameter names'
    );
  });

  test('a positional call is unchanged', () => {
    const ce = engine();
    ce.declare('f', OTHER_ORDER);
    ce.assign('f', ce.symbol('sub_int'));
    expect(ce.box(['f', 5, 1]).evaluate().toString()).toBe('4');
  });

  test('a parameter declared with the union', () => {
    const ce = engine();
    const call = (type: string): Expression =>
      ce.box([
        'Apply',
        [
          'Function',
          ['g', N('y', 1), N('x', 5)],
          ['Typed', 'g', { str: type }],
        ],
        'sub_int',
      ] as any);
    expect(call(AGREE).evaluate().toString()).toBe('4');
    expect(errorCodes(call(OTHER_ORDER).evaluate())).toContain(
      'argument-names-unavailable'
    );
  });
});

describe('a record field declared with a union of signatures', () => {
  test('the members agree: the names are matched', () => {
    const ce = engine();
    ce.declare('r', `record{S: ${AGREE}}`);
    ce.assign('r', record(ce, 'sub_int'));
    const e = ce.box([
      'Apply',
      ['Field', 'r', "'S'"],
      N('y', 1),
      N('x', 5),
    ] as any);
    expect(errorCodes(e)).toEqual([]);
    expect(e.toString()).toBe('Apply(Field(r, "S"), 5, 1)');
    expect(e.evaluate().toString()).toBe('4');
    ce.assign('r', record(ce, 'sub_str'));
    expect(e.evaluate().toString()).toBe('"a"');
  });

  test('the members disagree: the names stay unavailable', () => {
    const ce = engine();
    ce.declare('r', `record{S: ${OTHER_ORDER}}`);
    ce.assign('r', record(ce, 'sub_int'));
    expect(errorCodes(fieldCall(ce))).toEqual([
      'argument-names-unavailable',
      'argument-names-unavailable',
    ]);
  });
});

describe('a record field with an inferred union of signatures', () => {
  test('the witness of CE-2952', () => {
    const ce = engine();
    ce.assign('r', record(ce, 'sub_str'));
    ce.assign('r', record(ce, 'sub_int'));
    expect(ce.box('r').type.toString()).toBe(`record{S: ${AGREE}}`);
    const e = fieldCall(ce);
    expect(errorCodes(e)).toEqual([]);
    expect(e.evaluate().toString()).toBe('4');
  });

  test('a call made before the assignment follows it', () => {
    const ce = engine();
    ce.assign('r', record(ce, 'sub_str'));
    const e = fieldCall(ce);
    expect(e.evaluate().toString()).toBe('"a"');
    ce.assign('r', record(ce, 'sub_int'));
    // The type is read before the value: a type computation does not see
    // the value of `r` through `value`, and must give the same match.
    expect(e.type.toString()).toBe('integer | string');
    expect(e.evaluate().toString()).toBe('4');
  });

  test('a skipped optional parameter takes the default of the members', () => {
    const ce = engine();
    ce.assign('r', record(ce, 'opt_str'));
    ce.assign('r', record(ce, 'opt_int'));
    const e = fieldCall(ce);
    expect(e.toString()).toBe('Apply(Field(r, "S"), 5, 3, 1)');
    expect(e.evaluate().toString()).toBe('531');
  });

  test('members with another default value: unavailable', () => {
    // A declared union cannot have a default value: only a signature that
    // is the whole type can. An inferred one can.
    const ce = engine();
    ce.declare('opt_other', {
      signature: '(x: number, k: number = 4, y: number = 0) -> string',
      evaluate: (_ops, { engine }) => engine.string('a'),
    });
    ce.assign('r', record(ce, 'opt_other'));
    ce.assign('r', record(ce, 'opt_int'));
    expect(errorCodes(fieldCall(ce))).toEqual([
      'argument-names-unavailable',
      'argument-names-unavailable',
    ]);
  });

  test('a function with other names, of a type the union admits: unavailable', () => {
    // `rev_int` is `(y, x) -> integer`. Subtyping ignores the names, so the
    // type of `r` stays the union of the `(x, y)` signatures. Matching the
    // names against it would give -4, where `x: 5, y: 1` asks for 4.
    const ce = engine();
    ce.assign('r', record(ce, 'sub_str'));
    ce.assign('r', record(ce, 'sub_int'));
    const before = fieldCall(ce);
    expect(before.evaluate().toString()).toBe('4');
    ce.assign('r', record(ce, 'rev_int'));
    expect(ce.box('r').type.toString()).toBe(`record{S: ${AGREE}}`);
    expect(errorCodes(before.evaluate())).toContain(
      'argument-names-unavailable'
    );
    expect(errorCodes(fieldCall(ce))).toContain('argument-names-unavailable');
    // The same assignment in a block, after the call was boxed.
    ce.assign('r', record(ce, 'sub_int'));
    const block = ce.box([
      'Block',
      ['Assign', 'r', ['Dictionary', ['Tuple', "'S'", 'rev_int']]],
      ['Apply', ['Field', 'r', "'S'"], N('x', 5), N('y', 1)],
    ] as any);
    expect(errorCodes(block.evaluate())).toContain(
      'argument-names-unavailable'
    );
  });

  test('members with the names in another order: unavailable', () => {
    const ce = engine();
    ce.declare('rev_str', {
      signature: '(y: number, x: number) -> string',
      evaluate: (_ops, { engine }) => engine.string('a'),
    });
    ce.assign('r', record(ce, 'rev_str'));
    ce.assign('r', record(ce, 'sub_int'));
    expect(ce.box('r').type.toString()).toBe(
      'record{S: ((x: number, y: number) -> integer) | ((y: number, x: number) -> string)}'
    );
    expect(errorCodes(fieldCall(ce))).toEqual([
      'argument-names-unavailable',
      'argument-names-unavailable',
    ]);
    // A positional call is unchanged.
    expect(
      ce
        .box(['Apply', ['Field', 'r', "'S'"], 5, 1] as any)
        .evaluate()
        .toString()
    ).toBe('4');
  });
});

describe('a record field with an inferred signature', () => {
  /** `sub(x, y)` is `x - y`, of a wider result type than `rev_int`. */
  function withSub(): ComputeEngine {
    const ce = engine();
    ce.declare('sub', {
      signature: '(x: number, y: number) -> number',
      evaluate: (ops, { engine }) => engine.number(ops[0].re - ops[1].re),
    });
    return ce;
  }

  test('the witness of CE-3019: a function with the names in another order', () => {
    // `rev_int` is a subtype of `sub`, so the type of `r` keeps the names
    // `(x, y)` of `sub`. Matching them would give -4, where `x: 5, y: 1`
    // asks `rev_int` for 4.
    const ce = withSub();
    ce.assign('r', record(ce, 'sub'));
    const before = fieldCall(ce);
    expect(before.evaluate().toString()).toBe('4');
    ce.assign('r', record(ce, 'rev_int'));
    expect(ce.box('r').type.toString()).toBe(
      'record{S: (x: number, y: number) -> number}'
    );
    expect(errorCodes(fieldCall(ce))).toEqual([
      'argument-names-unavailable',
      'argument-names-unavailable',
    ]);
    expect(errorCodes(before.evaluate())).toContain(
      'argument-names-unavailable'
    );
    // A positional call is unchanged.
    expect(
      ce
        .box(['Apply', ['Field', 'r', "'S'"], 5, 1] as any)
        .evaluate()
        .toString()
    ).toBe('-4');
    // The function with the names of the type again: the names are matched.
    ce.assign('r', record(ce, 'sub'));
    expect(before.evaluate().toString()).toBe('4');
    expect(fieldCall(ce).evaluate().toString()).toBe('4');
    // The same assignment in a block, after the call was boxed.
    const block = ce.box([
      'Block',
      ['Assign', 'r', ['Dictionary', ['Tuple', "'S'", 'rev_int']]],
      ['Apply', ['Field', 'r', "'S'"], N('x', 5), N('y', 1)],
    ] as any);
    expect(errorCodes(block.evaluate())).toContain(
      'argument-names-unavailable'
    );
  });

  test('a function of a subtype with the same names: the names are matched', () => {
    const ce = withSub();
    ce.assign('r', record(ce, 'sub'));
    ce.assign('r', record(ce, 'sub_int'));
    expect(ce.box('r').type.toString()).toBe(
      'record{S: (x: number, y: number) -> number}'
    );
    const e = ce.box([
      'Apply',
      ['Field', 'r', "'S'"],
      N('y', 1),
      N('x', 5),
    ] as any);
    expect(errorCodes(e)).toEqual([]);
    expect(e.evaluate().toString()).toBe('4');
  });

  test('a declared signature is a contract: the names are matched', () => {
    const ce = withSub();
    ce.declare('r', 'record{S: (x: number, y: number) -> number}');
    ce.assign('r', record(ce, 'sub'));
    const e = fieldCall(ce);
    expect(errorCodes(e)).toEqual([]);
    expect(e.evaluate().toString()).toBe('4');
  });
});

describe('a variable with an inferred union of signatures', () => {
  test('a conditional of two functions: the names are matched', () => {
    const ce = engine();
    ce.declare('c', 'boolean');
    ce.assign('f', ce.box(['If', 'c', 'sub_int', 'sub_str']));
    expect(ce.box('f').type.toString()).toBe(AGREE);
    const e = ce.box(['f', N('y', 1), N('x', 5)]);
    expect(errorCodes(e)).toEqual([]);
    expect(e.json).toEqual(['f', 5, 1]);
    // The value is that of the positional call.
    expect(e.evaluate().isSame(ce.box(['f', 5, 1]).evaluate())).toBe(true);
  });

  test('a function with other names: the names follow the function held', () => {
    // The sibling of the record case above. The type of a variable that
    // holds the function itself follows each assignment, so the names of
    // `rev_int` are read: `x: 5, y: 1` gives 4, not -4.
    const ce = engine();
    ce.declare('c', 'boolean');
    ce.assign('f', ce.box(['If', 'c', 'sub_int', 'sub_str']));
    const before = ce.box(['f', N('x', 5), N('y', 1)]);
    expect(before.json).toEqual(['f', 5, 1]);
    ce.assign('f', ce.symbol('rev_int'));
    expect(ce.box('f').type.toString()).toBe(
      '(y: number, x: number) -> integer'
    );
    expect(before.evaluate().toString()).toBe('4');
    expect(
      ce
        .box(['f', N('x', 5), N('y', 1)])
        .evaluate()
        .toString()
    ).toBe('4');
    // A conditional with one arm in the other order: no single parameter
    // list, so the names are refused.
    ce.assign('f', ce.box(['If', 'c', 'rev_int', 'sub_str']));
    expect(errorCodes(before.evaluate())).toContain(
      'argument-names-unavailable'
    );
  });
});

describe('Epsil', () => {
  const DEFS =
    'function sub_int(x: number, y: number) -> integer { x - y }\n' +
    'function sub_str(x: number, y: number) -> string { "a" }\n';

  test('a `let` declared with the union', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      DEFS + `let f: ${AGREE} = sub_int\nf(y: 1, x: 5)`
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('4');
  });

  test('a parameter declared with the union', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      DEFS + `let g = (f: ${AGREE}) => f(y: 1, x: 5)\n[g(sub_int), g(sub_str)]`
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('[4,"a"]');
  });

  test('members in another order: the static check and the run refuse', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      DEFS + `let f: ${OTHER_ORDER} = sub_int\nf(y: 1, x: 5)`
    );
    expect(r.diagnostics.map((d) => (d.message as string[])[3])).toEqual([
      'argument-names-unavailable',
    ]);
    expect(errorCodes(r.value)).toEqual(['argument-names-unavailable']);
  });
});
